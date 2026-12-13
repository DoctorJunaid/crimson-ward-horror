import * as THREE from 'three';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';

interface PooledSprite {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  kind: 'fire' | 'smoke';
  active: boolean;
}

interface PooledBlast {
  shockMesh: THREE.Mesh;
  shockMat: THREE.MeshBasicMaterial;
  x: number;
  y: number;
  z: number;
  peakIntensity: number;
  age: number;
  radius: number;
  active: boolean;
}

interface EmberSlot {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
}

interface GrenadeVisual {
  group: THREE.Group;
  ledMat: THREE.MeshBasicMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  prevPos: THREE.Vector3;
  hasPrev: boolean;
  trailAccum: number;
}

function createFuseHaloTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 190, 150, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 42, 24, 0.82)');
  g.addColorStop(0.65, 'rgba(165, 18, 18, 0.25)');
  g.addColorStop(1, 'rgba(90, 8, 8, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createNoiseCloudTexture(warmTint: boolean): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = i === 0 ? 0 : 12 + (i % 4) * 7;
    const cx = 64 + Math.cos(a) * r;
    const cy = 64 + Math.sin(a) * r;
    const rad = 26 + (i % 3) * 10;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    if (warmTint) {
      g.addColorStop(0, 'rgba(255, 240, 190, 0.85)');
      g.addColorStop(0.45, 'rgba(255, 115, 25, 0.45)');
      g.addColorStop(1, 'rgba(80, 18, 5, 0)');
    } else {
      g.addColorStop(0, 'rgba(38, 36, 34, 0.72)');
      g.addColorStop(0.55, 'rgba(24, 24, 24, 0.36)');
      g.addColorStop(1, 'rgba(10, 10, 10, 0)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createScorchTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  g.addColorStop(0, 'rgba(8, 7, 6, 0.92)');
  g.addColorStop(0.5, 'rgba(14, 12, 10, 0.65)');
  g.addColorStop(1, 'rgba(10, 10, 10, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const MAX_BLASTS = 4;
const MAX_FIRE_SPRITES = 56;
const MAX_SMOKE_SPRITES = 56;
const MAX_EMBERS = 240;
const MAX_SCORCHES = 36;
const MAX_GRENADES = 24;

export class ExplosionManager {
  private readonly barrelMeshes: THREE.Group[] = [];
  private readonly barrelMaterials: THREE.MeshStandardMaterial[][] = [];
  private readonly barrelScorched = new Set<number>();
  private readonly grenadeVisuals: GrenadeVisual[] = [];
  private readonly fxLight: THREE.PointLight;
  private elapsedClock = 0;

  private readonly blasts: PooledBlast[] = [];
  private blastCursor = 0;

  private readonly firePool: PooledSprite[] = [];
  private fireCursor = 0;

  private readonly smokePool: PooledSprite[] = [];
  private smokeCursor = 0;

  private readonly emberMesh: THREE.InstancedMesh;
  private readonly embers: EmberSlot[] = [];
  private emberCursor = 0;

  private readonly scorchMesh: THREE.InstancedMesh;
  private scorchCursor = 0;

  // Scratch math objects for zero-GC updates
  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpTarget = new THREE.Vector3();

  private constructor(scene: THREE.Scene) {
    const fireTex = createNoiseCloudTexture(true);
    const smokeTex = createNoiseCloudTexture(false);
    const scorchTex = createScorchTexture();
    const fuseHaloTex = createFuseHaloTexture();
    const shockGeo = new THREE.SphereGeometry(1, 16, 12);

    // Pre-allocate 1 shared transient FX PointLight (replaces 5 permanent lights -> lighter PBR shaders!)
    this.fxLight = new THREE.PointLight(0xff9b3a, 0, 32.0, 1.45);
    this.fxLight.position.set(0, -50, 0);
    scene.add(this.fxLight);

    for (let i = 0; i < MAX_BLASTS; i++) {
      const shockMat = new THREE.MeshBasicMaterial({
        color: 0xffd7a8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const shockMesh = new THREE.Mesh(shockGeo, shockMat);
      shockMesh.visible = false;
      shockMesh.frustumCulled = false;
      scene.add(shockMesh);

      this.blasts.push({
        shockMesh,
        shockMat,
        x: 0,
        y: -50,
        z: 0,
        peakIntensity: 220,
        age: 0,
        radius: 6,
        active: false,
      });
    }

    // Pre-allocate fireball & smoke sprite pools
    for (let i = 0; i < MAX_FIRE_SPRITES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: fireTex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        rotation: Math.random() * Math.PI * 2,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.firePool.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        startScale: 1,
        endScale: 3,
        kind: 'fire',
        active: false,
      });
    }

    for (let i = 0; i < MAX_SMOKE_SPRITES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        rotation: Math.random() * Math.PI * 2,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.smokePool.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.0,
        startScale: 1.4,
        endScale: 5.0,
        kind: 'smoke',
        active: false,
      });
    }

    // Single-draw-call InstancedMesh for flying shrapnel embers
    this.emberMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.04, 0.04, 0.09),
      new THREE.MeshBasicMaterial({ color: 0xffaa33 }),
      MAX_EMBERS
    );
    this.emberMesh.frustumCulled = false;
    this.emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_EMBERS; i++) {
      this.emberMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.embers.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }
    this.emberMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.emberMesh);

    // Single-draw-call InstancedMesh for permanent blast scorch decals
    const scorchGeo = new THREE.PlaneGeometry(1, 1);
    scorchGeo.rotateX(-Math.PI / 2);
    this.scorchMesh = new THREE.InstancedMesh(
      scorchGeo,
      new THREE.MeshBasicMaterial({
        map: scorchTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      MAX_SCORCHES
    );
    this.scorchMesh.frustumCulled = false;
    for (let i = 0; i < MAX_SCORCHES; i++) {
      this.scorchMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.scorchMesh);

    // Pre-allocated M67 frag grenade pool (body + fuse collar + bent spoon + blinking crimson LED + halo)
    const grenadeBodyGeo = new THREE.SphereGeometry(0.064, 14, 10);
    const grenadeCollarGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.036, 10);
    const grenadeCapGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.018, 10);
    const grenadeSpoonGeo = new THREE.BoxGeometry(0.018, 0.072, 0.008);
    const grenadeLedGeo = new THREE.SphereGeometry(0.012, 8, 6);
    const grenadeBodyMat = new THREE.MeshStandardMaterial({
      color: 0x262e20,
      roughness: 0.8,
      metalness: 0.24,
    });
    const grenadeMetalMat = new THREE.MeshStandardMaterial({
      color: 0x5c605e,
      roughness: 0.52,
      metalness: 0.72,
    });
    const grenadeBandMat = new THREE.MeshStandardMaterial({
      color: 0xb87a2e,
      roughness: 0.62,
      metalness: 0.25,
    });
    const grenadeBandGeo = new THREE.TorusGeometry(0.063, 0.0055, 6, 14);

    for (let i = 0; i < MAX_GRENADES; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(grenadeBodyGeo, grenadeBodyMat);
      body.scale.set(1.0, 1.12, 1.0);
      body.castShadow = true;
      group.add(body);

      const band = new THREE.Mesh(grenadeBandGeo, grenadeBandMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.018;
      group.add(band);

      const collar = new THREE.Mesh(grenadeCollarGeo, grenadeMetalMat);
      collar.position.y = 0.074;
      group.add(collar);

      const cap = new THREE.Mesh(grenadeCapGeo, grenadeMetalMat);
      cap.position.y = 0.095;
      group.add(cap);

      const spoon = new THREE.Mesh(grenadeSpoonGeo, grenadeMetalMat);
      spoon.position.set(0.056, 0.044, 0);
      spoon.rotation.z = -0.34;
      group.add(spoon);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0xff2618 });
      const led = new THREE.Mesh(grenadeLedGeo, ledMat);
      led.position.y = 0.106;
      group.add(led);

      const haloMat = new THREE.SpriteMaterial({
        map: fuseHaloTex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.y = 0.106;
      halo.scale.set(0.32, 0.32, 1);
      group.add(halo);

      group.visible = false;
      group.frustumCulled = false;
      scene.add(group);
      this.grenadeVisuals.push({
        group,
        ledMat,
        halo,
        haloMat,
        prevPos: new THREE.Vector3(),
        hasPrev: false,
        trailAccum: 0,
      });
    }

  }

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    barrelSpawns: [number, number, number][]
  ): Promise<ExplosionManager> {
    const mgr = new ExplosionManager(scene);
    const barrelSrc = await assets.loadProp('barrel_01.glb');

    for (const [x, y, z] of barrelSpawns) {
      const b = barrelSrc.clone();
      const mats: THREE.MeshStandardMaterial[] = [];
      // Pre-clone barrel materials at load time so detonation never triggers shader recompile
      b.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
          const cloned = obj.material.clone();
          obj.material = cloned;
          mats.push(cloned);
        }
      });
      b.position.set(x, y, z);
      scene.add(b);
      mgr.barrelMeshes.push(b);
      mgr.barrelMaterials.push(mats);
    }

    return mgr;
  }

  /** Makes all pooled FX visible off-screen so boot compileAsync compiles every shader ahead of time. */
  setWarmupVisible(visible: boolean): void {
    for (const b of this.blasts) {
      if (!b.active) {
        b.shockMesh.visible = visible;
        b.shockMesh.position.set(0, -40, 0);
      }
    }
    for (const f of this.firePool) {
      if (!f.active) {
        f.sprite.visible = visible;
        f.sprite.position.set(0, -40, 0);
      }
    }
    for (const s of this.smokePool) {
      if (!s.active) {
        s.sprite.visible = visible;
        s.sprite.position.set(0, -40, 0);
      }
    }
    for (const g of this.grenadeVisuals) {
      g.group.visible = visible;
      if (visible) g.group.position.set(0, -40, 0);
    }
  }

  resetBarrel(index: number): void {
    this.barrelScorched.delete(index);
    const mats = this.barrelMaterials[index];
    if (mats) {
      for (const m of mats) {
        m.color.setHex(0xffffff);
      }
    }
  }

  reset(): void {
    this.barrelScorched.clear();
    for (const mats of this.barrelMaterials) {
      for (const m of mats) {
        m.color.setHex(0xffffff);
      }
    }
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_SCORCHES; i++) {
      this.scorchMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    this.scorchCursor = 0;
    this.fxLight.intensity = 0;
    this.fxLight.position.set(0, -50, 0);
    for (const g of this.grenadeVisuals) {
      g.group.visible = false;
      g.hasPrev = false;
      g.trailAccum = 0;
    }
  }

  spawnExplosion(x: number, y: number, z: number, radius: number): void {
    // 1. Reuse permanent PointLight + Shockwave slot (0 shader compiles)
    const blast = this.blasts[this.blastCursor];
    this.blastCursor = (this.blastCursor + 1) % MAX_BLASTS;
    blast.active = true;
    blast.age = 0;
    blast.radius = radius;
    blast.x = x;
    blast.y = y + 0.45;
    blast.z = z;
    blast.peakIntensity = 220.0;
    blast.shockMesh.position.set(x, y + 0.3, z);
    blast.shockMesh.scale.setScalar(0.4);
    blast.shockMat.opacity = 0.45;
    blast.shockMesh.visible = true;

    // 2. Stamp permanent scorch mark in InstancedMesh ring buffer
    this.tmpDummy.position.set(x, 0.015, z);
    this.tmpDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    const scSize = radius * 0.88;
    this.tmpDummy.scale.set(scSize, 1, scSize);
    this.tmpDummy.updateMatrix();
    this.scorchMesh.setMatrixAt(this.scorchCursor, this.tmpDummy.matrix);
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    this.scorchCursor = (this.scorchCursor + 1) % MAX_SCORCHES;

    // 3. Fireball sprites from pool
    for (let i = 0; i < 10; i++) {
      const f = this.firePool[this.fireCursor];
      this.fireCursor = (this.fireCursor + 1) % MAX_FIRE_SPRITES;
      f.active = true;
      f.age = 0;
      f.maxAge = 0.4 + Math.random() * 0.25;
      f.startScale = 0.9 + Math.random() * 0.7;
      f.endScale = 3.2 + Math.random() * 1.4;
      f.vel.set(
        (Math.random() - 0.5) * 4.2,
        2.2 + Math.random() * 4.2,
        (Math.random() - 0.5) * 4.2
      );
      f.sprite.position.set(
        x + (Math.random() - 0.5) * 0.75,
        y + 0.25 + Math.random() * 0.55,
        z + (Math.random() - 0.5) * 0.75
      );
      f.sprite.scale.set(f.startScale, f.startScale, 1);
      f.sprite.material.opacity = 0.95;
      f.sprite.visible = true;
    }

    // 4. Smoke sprites from pool
    for (let i = 0; i < 12; i++) {
      const s = this.smokePool[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_SPRITES;
      s.active = true;
      s.age = 0;
      s.maxAge = 1.8 + Math.random() * 1.0;
      s.startScale = 1.3 + Math.random() * 0.6;
      s.endScale = 4.6 + Math.random() * 2.0;
      s.vel.set(
        (Math.random() - 0.5) * 2.2,
        1.4 + Math.random() * 2.2,
        (Math.random() - 0.5) * 2.2
      );
      s.sprite.position.set(
        x + (Math.random() - 0.5) * 1.3,
        y + 0.35 + Math.random() * 0.7,
        z + (Math.random() - 0.5) * 1.3
      );
      s.sprite.scale.set(s.startScale, s.startScale, 1);
      s.sprite.material.opacity = 0.72;
      s.sprite.visible = true;
    }

    // 5. Shrapnel embers in single InstancedMesh
    for (let i = 0; i < 32; i++) {
      const e = this.embers[this.emberCursor];
      this.emberCursor = (this.emberCursor + 1) % MAX_EMBERS;
      e.active = true;
      e.life = 0.55 + Math.random() * 0.75;
      e.pos.set(x, y + 0.4, z);
      e.vel.set(
        (Math.random() - 0.5) * 15.5,
        3.0 + Math.random() * 10.0,
        (Math.random() - 0.5) * 15.5
      );
    }
  }

  /** Fast concussive HE bullet detonation using pre-allocated zero-GC pools. */
  spawnMicroExplosion(x: number, y: number, z: number, radius: number): void {
    const blast = this.blasts[this.blastCursor];
    this.blastCursor = (this.blastCursor + 1) % MAX_BLASTS;
    blast.active = true;
    blast.age = 0.16;
    blast.radius = radius;
    blast.x = x;
    blast.y = y + 0.15;
    blast.z = z;
    blast.peakIntensity = 95.0;
    blast.shockMesh.position.set(x, y + 0.1, z);
    blast.shockMesh.scale.setScalar(0.25);
    blast.shockMat.opacity = 0.35;
    blast.shockMesh.visible = true;

    this.tmpDummy.position.set(x, 0.014, z);
    this.tmpDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    const scSize = radius * 0.42;
    if (y < 0.45) {
      this.tmpDummy.scale.set(scSize, 1, scSize);
      this.tmpDummy.updateMatrix();
      this.scorchMesh.setMatrixAt(this.scorchCursor, this.tmpDummy.matrix);
      this.scorchMesh.instanceMatrix.needsUpdate = true;
      this.scorchCursor = (this.scorchCursor + 1) % MAX_SCORCHES;
    }

    for (let i = 0; i < 3; i++) {
      const f = this.firePool[this.fireCursor];
      this.fireCursor = (this.fireCursor + 1) % MAX_FIRE_SPRITES;
      f.active = true;
      f.age = 0;
      f.maxAge = 0.18 + Math.random() * 0.1;
      f.startScale = 0.45 + Math.random() * 0.35;
      f.endScale = 1.45 + Math.random() * 0.55;
      f.vel.set(
        (Math.random() - 0.5) * 2.4,
        1.0 + Math.random() * 2.2,
        (Math.random() - 0.5) * 2.4
      );
      f.sprite.position.set(x, y + 0.08, z);
      f.sprite.scale.set(f.startScale, f.startScale, 1);
      f.sprite.material.opacity = 0.95;
      f.sprite.visible = true;
    }

    for (let i = 0; i < 3; i++) {
      const s = this.smokePool[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_SPRITES;
      s.active = true;
      s.age = 0;
      s.maxAge = 0.65 + Math.random() * 0.35;
      s.startScale = 0.55;
      s.endScale = 1.85;
      s.vel.set(
        (Math.random() - 0.5) * 1.4,
        0.9 + Math.random() * 1.2,
        (Math.random() - 0.5) * 1.4
      );
      s.sprite.position.set(x, y + 0.1, z);
      s.sprite.scale.set(s.startScale, s.startScale, 1);
      s.sprite.material.opacity = 0.55;
      s.sprite.visible = true;
    }

    for (let i = 0; i < 10; i++) {
      const e = this.embers[this.emberCursor];
      this.emberCursor = (this.emberCursor + 1) % MAX_EMBERS;
      e.active = true;
      e.life = 0.25 + Math.random() * 0.35;
      e.pos.set(x, y + 0.08, z);
      e.vel.set(
        (Math.random() - 0.5) * 11.0,
        2.0 + Math.random() * 6.5,
        (Math.random() - 0.5) * 11.0
      );
    }
  }

  private stepSpritePool(pool: PooledSprite[], dt: number): void {
    const drag = 1 - Math.min(0.9, dt * 1.8);
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        p.active = false;
        p.sprite.visible = false;
      } else {
        p.sprite.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(drag);
        const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.sqrt(t));
        p.sprite.scale.set(sc, sc, 1);
        p.sprite.material.opacity =
          p.kind === 'fire' ? (1 - t) * 0.95 : Math.sin(t * Math.PI) * 0.62;
      }
    }
  }

  update(sim: SimEngineHandle, dt: number): void {
    this.elapsedClock += dt;

    // Sync rigid-body barrels
    const bCount = Math.min(this.barrelMeshes.length, sim.barrel_count());
    for (let i = 0; i < bCount; i++) {
      const mesh = this.barrelMeshes[i];
      mesh.position.set(sim.barrel_x(i), sim.barrel_y(i), sim.barrel_z(i));
      mesh.rotation.set(sim.barrel_rx(i), sim.barrel_ry(i), sim.barrel_rz(i));

      if (sim.barrel_state(i) === 2 && !this.barrelScorched.has(i)) {
        this.barrelScorched.add(i);
        for (const mat of this.barrelMaterials[i]) {
          mat.color.setHex(0x282625);
        }
      }
    }

    // Sync active M67 frag grenades, accelerating crimson fuse pulse, & flight smoke trail
    const gCount = Math.min(MAX_GRENADES, sim.active_grenade_count());
    let hottestFuse = 2.0;
    let hottestX = 0;
    let hottestY = -50;
    let hottestZ = 0;
    let hottestPulse = 0;

    for (let i = 0; i < MAX_GRENADES; i++) {
      const gv = this.grenadeVisuals[i];
      if (i < gCount) {
        const gx = sim.grenade_x(i);
        const gy = sim.grenade_y(i);
        const gz = sim.grenade_z(i);
        gv.group.visible = true;
        gv.group.position.set(gx, gy, gz);
        gv.group.rotation.set(sim.grenade_rx(i), sim.grenade_ry(i), sim.grenade_rz(i));

        // Accelerating red fuse pulse as fuse counts down (4 Hz -> 22 Hz)
        const fuseRatio = Math.max(0, Math.min(1, sim.grenade_fuse_ratio?.(i) ?? 0.5));
        const freq = 4.0 + (1.0 - fuseRatio) * 18.0;
        const pulse = 0.5 + 0.5 * Math.sin(this.elapsedClock * freq * Math.PI * 2);
        const hotBoost = 0.35 + (1.0 - fuseRatio) * 0.65;
        const glow = Math.pow(pulse, 1.6) * hotBoost;

        gv.ledMat.color.setRGB(
          0.45 + 0.55 * glow,
          0.06 + 0.24 * glow * (1.0 - fuseRatio),
          0.04
        );
        gv.haloMat.opacity = 0.2 + 0.8 * glow;
        const haloScale = 0.22 + glow * (0.28 + (1.0 - fuseRatio) * 0.24);
        gv.halo.scale.set(haloScale, haloScale, 1);

        if (fuseRatio < hottestFuse) {
          hottestFuse = fuseRatio;
          hottestX = gx;
          hottestY = gy + 0.14;
          hottestZ = gz;
          hottestPulse = glow;
        }

        // Subtle wispy smoke trail while flying fast through corridors
        if (gv.hasPrev && dt > 0.0001) {
          const distMoved = Math.hypot(
            gx - gv.prevPos.x,
            gy - gv.prevPos.y,
            gz - gv.prevPos.z
          );
          const approxSpeed = distMoved / dt;
          gv.trailAccum += dt;
          if (approxSpeed > 1.35 && gv.trailAccum >= 0.042) {
            gv.trailAccum = 0;
            const s = this.smokePool[this.smokeCursor];
            this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_SPRITES;
            s.active = true;
            s.age = 0;
            s.maxAge = 0.38 + Math.random() * 0.16;
            s.startScale = 0.11;
            s.endScale = 0.42;
            s.vel.set(
              (Math.random() - 0.5) * 0.25,
              0.28 + Math.random() * 0.22,
              (Math.random() - 0.5) * 0.25
            );
            s.sprite.position.set(gx, gy + 0.04, gz);
            s.sprite.scale.set(s.startScale, s.startScale, 1);
            s.sprite.material.opacity = 0.34;
            s.sprite.visible = true;
          }
        }
        gv.prevPos.set(gx, gy, gz);
        gv.hasPrev = true;
      } else {
        gv.group.visible = false;
        gv.hasPrev = false;
        gv.trailAccum = 0;
      }
    }

    // Update shockwave rings and drive the single shared fxLight (brightest blast > hottest grenade fuse)
    let bestBlastIntensity = 0;
    let bestBlastX = 0;
    let bestBlastY = -50;
    let bestBlastZ = 0;
    for (let i = 0; i < MAX_BLASTS; i++) {
      const b = this.blasts[i];
      if (!b.active) continue;
      b.age += dt;
      const t = b.age / 0.38;
      if (t >= 1) {
        b.active = false;
        b.shockMesh.visible = false;
      } else {
        const curInt = b.peakIntensity * Math.pow(1 - t, 3.2);
        if (curInt > bestBlastIntensity) {
          bestBlastIntensity = curInt;
          bestBlastX = b.x;
          bestBlastY = b.y;
          bestBlastZ = b.z;
        }
        b.shockMesh.scale.setScalar(0.4 + t * b.radius * 1.1);
        b.shockMat.opacity = 0.42 * (1 - t);
      }
    }

    if (bestBlastIntensity > 0.05) {
      this.fxLight.color.setHex(0xff9b3a);
      this.fxLight.distance = 32.0;
      this.fxLight.decay = 1.45;
      this.fxLight.position.set(bestBlastX, bestBlastY, bestBlastZ);
      this.fxLight.intensity = bestBlastIntensity;
    } else if (gCount > 0) {
      this.fxLight.color.setHex(0xff2a1a);
      this.fxLight.distance = 5.2;
      this.fxLight.decay = 2.0;
      this.fxLight.position.set(hottestX, hottestY, hottestZ);
      this.fxLight.intensity = 0.4 + hottestPulse * (4.8 + (1.0 - hottestFuse) * 5.2);
    } else {
      this.fxLight.intensity = 0;
    }

    this.stepSpritePool(this.firePool, dt);
    this.stepSpritePool(this.smokePool, dt);

    // Update instanced shrapnel embers
    let embersDirty = false;
    for (let i = 0; i < MAX_EMBERS; i++) {
      const e = this.embers[i];
      if (!e.active) continue;
      embersDirty = true;
      e.life -= dt;
      if (e.life <= 0) {
        e.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.emberMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        e.vel.y -= 18.0 * dt;
        e.pos.addScaledVector(e.vel, dt);
        if (e.pos.y < 0.02) {
          e.pos.y = 0.02;
          e.vel.y = Math.abs(e.vel.y) * 0.42;
          e.vel.x *= 0.7;
          e.vel.z *= 0.7;
        }
        this.tmpDummy.position.copy(e.pos);
        this.tmpTarget.copy(e.pos).add(e.vel);
        this.tmpDummy.lookAt(this.tmpTarget);
        this.tmpDummy.scale.set(1, 1, 1);
        this.tmpDummy.updateMatrix();
        this.emberMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (embersDirty) {
      this.emberMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
