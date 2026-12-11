import * as THREE from 'three';

export type SurfaceKind = 'concrete' | 'brick' | 'metal' | 'wood' | 'armor' | 'flesh';

interface CasingSlot {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  life: number;
  bounces: number;
  active: boolean;
  isShotgunHull: boolean;
}

interface MagSlot {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  life: number;
  bounces: number;
  active: boolean;
}

interface TracerSlot {
  life: number;
  active: boolean;
}

interface DustPuff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

interface SparkBurst {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
}

const MAX_CASINGS = 32;
const MAX_MAGS = 10;
const MAX_TRACERS = 16;
const MAX_DECALS = 64;
const MAX_BLOOD_DECALS = 32;
const MAX_SCORCHES = 16;
const MAX_PUFFS = 24;
const MAX_IMPACT_SPARKS = 80;

function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 28);
  g.addColorStop(0, 'rgba(4, 4, 5, 0.98)');
  g.addColorStop(0.32, 'rgba(22, 20, 18, 0.85)');
  g.addColorStop(0.62, 'rgba(40, 38, 36, 0.35)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createBloodSplatterTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 6; i++) {
    const ox = 20 + Math.random() * 24;
    const oy = 20 + Math.random() * 24;
    const rad = 8 + Math.random() * 14;
    const g = ctx.createRadialGradient(ox, oy, 1, ox, oy, rad);
    g.addColorStop(0, 'rgba(110, 8, 10, 0.9)');
    g.addColorStop(0.65, 'rgba(72, 4, 6, 0.55)');
    g.addColorStop(1, 'rgba(50, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createDustPuffTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(210, 205, 195, 0.72)');
  g.addColorStop(1, 'rgba(160, 155, 148, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createScorchTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0, 'rgba(8, 8, 9, 0.92)');
  g.addColorStop(0.45, 'rgba(20, 18, 16, 0.65)');
  g.addColorStop(0.78, 'rgba(34, 30, 28, 0.25)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
    const dist = 16 + Math.random() * 10;
    const rad = 4 + Math.random() * 6;
    const sx = 32 + Math.cos(a) * dist;
    const sy = 32 + Math.sin(a) * dist;
    const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad);
    sg.addColorStop(0, 'rgba(14, 12, 10, 0.55)');
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class BallisticsFxManager {
  private readonly casingMesh: THREE.InstancedMesh;
  private readonly casings: CasingSlot[] = [];
  private casingCursor = 0;

  private readonly magMesh: THREE.InstancedMesh;
  private readonly mags: MagSlot[] = [];
  private magCursor = 0;

  private readonly tracerMesh: THREE.InstancedMesh;
  private readonly tracers: TracerSlot[] = [];
  private tracerCursor = 0;

  private readonly decalMesh: THREE.InstancedMesh;
  private decalCursor = 0;

  private readonly bloodDecalMesh: THREE.InstancedMesh;
  private bloodCursor = 0;

  private readonly scorchMesh: THREE.InstancedMesh;
  private scorchCursor = 0;

  private readonly puffs: DustPuff[] = [];
  private puffCursor = 0;

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkBurst[] = [];
  private sparkCursor = 0;

  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();

    // 1. Brass casings & red 12G shotgun hulls (per-instance colored)
    this.casingMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.005, 0.005, 0.036, 6),
      new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.72, roughness: 0.32 }),
      MAX_CASINGS
    );
    this.casingMesh.frustumCulled = false;
    this.casingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpColor.setHex(0xd4a448);
    for (let i = 0; i < MAX_CASINGS; i++) {
      this.casingMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.casingMesh.setColorAt(i, this.tmpColor);
      this.casings.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        life: 0,
        bounces: 0,
        active: false,
        isShotgunHull: false,
      });
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;
    if (this.casingMesh.instanceColor) this.casingMesh.instanceColor.needsUpdate = true;
    scene.add(this.casingMesh);

    // 2. Dropped tactical magazines
    this.magMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.028, 0.145, 0.062),
      new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.55, metalness: 0.5 }),
      MAX_MAGS
    );
    this.magMesh.frustumCulled = false;
    this.magMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_MAGS; i++) {
      this.magMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.mags.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        life: 0,
        bounces: 0,
        active: false,
      });
    }
    this.magMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.magMesh);

    // 3. Tracers
    const tracerGeo = new THREE.CylinderGeometry(0.004, 0.004, 1.0, 5);
    tracerGeo.rotateX(Math.PI / 2);
    this.tracerMesh = new THREE.InstancedMesh(
      tracerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd07a,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      MAX_TRACERS
    );
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracerMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.tracers.push({ life: 0, active: false });
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.tracerMesh);

    // 4. Bullet hole decals + Blood splatters
    this.decalMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.09, 0.09),
      new THREE.MeshBasicMaterial({
        map: createBulletHoleTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      }),
      MAX_DECALS
    );
    this.decalMesh.frustumCulled = false;
    for (let i = 0; i < MAX_DECALS; i++) {
      this.decalMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.decalMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.decalMesh);

    this.bloodDecalMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.36, 0.36),
      new THREE.MeshBasicMaterial({
        map: createBloodSplatterTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      MAX_BLOOD_DECALS
    );
    this.bloodDecalMesh.frustumCulled = false;
    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      this.bloodDecalMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.bloodDecalMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.bloodDecalMesh);

    this.scorchMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: createScorchTexture(),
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

    // 5. Colored material sparks / chips / armor shards
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.022, 0.022, 0.048),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      MAX_IMPACT_SPARKS
    );
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpColor.setHex(0xffb347);
    for (let i = 0; i < MAX_IMPACT_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.sparkMesh.setColorAt(i, this.tmpColor);
      this.sparks.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    scene.add(this.sparkMesh);

    // 6. Surface dust / mist puffs
    const puffTex = createDustPuffTexture();
    for (let i = 0; i < MAX_PUFFS; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: puffTex,
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      );
      sprite.visible = false;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.puffs.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        active: false,
      });
    }
  }

  setWarmupVisible(visible: boolean): void {
    for (const p of this.puffs) {
      if (!p.active) {
        p.sprite.visible = visible;
        if (visible) p.sprite.position.set(0, -40, 0);
      }
    }
  }

  spawnShellCasing(
    pos: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    forward: THREE.Vector3,
    isShotgunHull = false
  ): void {
    const idx = this.casingCursor;
    const c = this.casings[idx];
    this.casingCursor = (this.casingCursor + 1) % MAX_CASINGS;
    c.active = true;
    c.isShotgunHull = isShotgunHull;
    c.life = isShotgunHull ? 3.2 : 2.1;
    c.bounces = 0;
    c.pos.copy(pos);
    c.rot.set(0, 0, 0);
    c.vel
      .set(0, 0, 0)
      .addScaledVector(right, (isShotgunHull ? 1.85 : 2.3) + Math.random() * 0.75)
      .addScaledVector(up, (isShotgunHull ? 1.25 : 1.4) + Math.random() * 0.55)
      .addScaledVector(forward, -0.45 + Math.random() * 0.35);
    c.angVel.set(14 + Math.random() * 12, 10, -14);
    this.tmpColor.setHex(isShotgunHull ? 0xa6161b : 0xd4a448);
    this.casingMesh.setColorAt(idx, this.tmpColor);
    if (this.casingMesh.instanceColor) this.casingMesh.instanceColor.needsUpdate = true;
  }

  spawnDroppedMag(pos: THREE.Vector3): void {
    const m = this.mags[this.magCursor];
    this.magCursor = (this.magCursor + 1) % MAX_MAGS;
    m.active = true;
    m.life = 8.0;
    m.bounces = 0;
    m.pos.copy(pos);
    m.rot.set(Math.random(), Math.random(), Math.random());
    m.vel.set((Math.random() - 0.5) * 0.8, -0.4, (Math.random() - 0.5) * 0.8);
    m.angVel.set(6 + Math.random() * 6, 4, -5);
  }

  spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const dist = from.distanceTo(to);
    if (dist < 0.3) return;
    const len = Math.min(dist, 5.5);
    const idx = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    this.tracers[idx].active = true;
    this.tracers[idx].life = 0.045;

    this.tmpMid.lerpVectors(from, to, 0.35);
    this.tmpDummy.position.copy(this.tmpMid);
    this.tmpDummy.lookAt(to);
    this.tmpDummy.scale.set(1, 1, len);
    this.tmpDummy.updateMatrix();
    this.tracerMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.tracerMesh.instanceMatrix.needsUpdate = true;
  }

  spawnSurfaceImpact(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    surface: SurfaceKind = 'concrete'
  ): void {
    if (surface !== 'armor' && surface !== 'flesh') {
      const idx = this.decalCursor;
      this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
      this.tmpDummy.position.set(x + nx * 0.008, y + ny * 0.008, z + nz * 0.008);
      this.tmpDummy.lookAt(x + nx, y + ny, z + nz);
      this.tmpDummy.rotateZ(Math.random() * Math.PI * 2);
      this.tmpDummy.scale.set(1, 1, 1);
      this.tmpDummy.updateMatrix();
      this.decalMesh.setMatrixAt(idx, this.tmpDummy.matrix);
      this.decalMesh.instanceMatrix.needsUpdate = true;
    } else if (surface === 'flesh' && Math.abs(ny) < 0.8) {
      // Wall/floor blood splatter behind target
      const bIdx = this.bloodCursor;
      this.bloodCursor = (this.bloodCursor + 1) % MAX_BLOOD_DECALS;
      this.tmpDummy.position.set(x + nx * 0.012, Math.max(0.02, y - 0.15), z + nz * 0.012);
      this.tmpDummy.lookAt(x + nx, this.tmpDummy.position.y, z + nz);
      this.tmpDummy.rotateZ(Math.random() * Math.PI * 2);
      this.tmpDummy.scale.setScalar(0.85 + Math.random() * 0.65);
      this.tmpDummy.updateMatrix();
      this.bloodDecalMesh.setMatrixAt(bIdx, this.tmpDummy.matrix);
      this.bloodDecalMesh.instanceMatrix.needsUpdate = true;
    }

    const puffHex =
      surface === 'brick'
        ? 0xb56c54
        : surface === 'wood'
          ? 0xc4a16e
          : surface === 'metal'
            ? 0xfff0c2
            : surface === 'armor'
              ? 0x4ae8ff
              : surface === 'flesh'
                ? 0xb5191f
                : 0xbcb8b0;

    const puffCount = surface === 'metal' ? 1 : 3;
    for (let i = 0; i < puffCount; i++) {
      const p = this.puffs[this.puffCursor];
      this.puffCursor = (this.puffCursor + 1) % MAX_PUFFS;
      p.active = true;
      p.age = 0;
      p.maxAge = surface === 'flesh' ? 0.32 : 0.42 + Math.random() * 0.25;
      p.sprite.position.set(x + nx * 0.04, y + ny * 0.04, z + nz * 0.04);
      p.sprite.scale.set(0.14, 0.14, 1);
      p.sprite.material.color.setHex(puffHex);
      p.sprite.material.opacity = surface === 'flesh' ? 0.72 : 0.52;
      p.sprite.visible = true;
      p.vel.set(
        nx * 1.1 + (Math.random() - 0.5) * 0.85,
        ny * 0.7 + 0.35 + Math.random() * 0.45,
        nz * 1.1 + (Math.random() - 0.5) * 0.85
      );
    }

    // Spark / ceramic shard / splinter burst
    const sparkCount = surface === 'metal' || surface === 'armor' ? 9 : surface === 'wood' ? 5 : 4;
    const sparkHex =
      surface === 'metal'
        ? 0xffbd4a
        : surface === 'armor'
          ? 0x56e9ff
          : surface === 'wood'
            ? 0xb88b52
            : surface === 'brick'
              ? 0x9e5946
              : surface === 'flesh'
                ? 0x9c1118
                : 0x95999e;
    this.tmpColor.setHex(sparkHex);
    for (let i = 0; i < sparkCount; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_IMPACT_SPARKS;
      const s = this.sparks[idx];
      s.active = true;
      s.life = surface === 'metal' || surface === 'armor' ? 0.28 + Math.random() * 0.16 : 0.20;
      s.pos.set(x + nx * 0.03, y + ny * 0.03, z + nz * 0.03);
      const spd = surface === 'metal' ? 6.2 : 3.8;
      s.vel.set(
        nx * spd * 0.7 + (Math.random() - 0.5) * spd,
        ny * spd * 0.5 + 1.2 + Math.random() * 2.4,
        nz * spd * 0.7 + (Math.random() - 0.5) * spd
      );
      this.sparkMesh.setColorAt(idx, this.tmpColor);
    }
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  spawnWorldImpact(x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    this.spawnSurfaceImpact(x, y, z, nx, ny, nz, 'concrete');
  }

  spawnScorchMark(x: number, y: number, z: number, radius = 1.6): void {
    const idx = this.scorchCursor;
    this.scorchCursor = (this.scorchCursor + 1) % MAX_SCORCHES;
    this.tmpDummy.position.set(x, Math.max(0.014, y), z);
    this.tmpDummy.rotation.set(-Math.PI * 0.5, 0, Math.random() * Math.PI * 2);
    this.tmpDummy.scale.setScalar(radius * 1.15);
    this.tmpDummy.updateMatrix();
    this.scorchMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.scorchMesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_DECALS; i++) {
      this.decalMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalCursor = 0;

    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      this.bloodDecalMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.bloodDecalMesh.instanceMatrix.needsUpdate = true;
    this.bloodCursor = 0;

    for (let i = 0; i < MAX_SCORCHES; i++) {
      this.scorchMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    this.scorchCursor = 0;

    for (let i = 0; i < MAX_MAGS; i++) {
      this.mags[i].active = false;
      this.magMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.magMesh.instanceMatrix.needsUpdate = true;
  }

  update(
    dt: number,
    callbacks?: {
      onCasingBounce?: (x: number, y: number, z: number, intensity: number) => void;
      onMagBounce?: (x: number, y: number, z: number) => void;
    }
  ): void {
    let casingsDirty = false;
    for (let i = 0; i < MAX_CASINGS; i++) {
      const c = this.casings[i];
      if (!c.active) continue;
      casingsDirty = true;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.casingMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        c.vel.y -= 14.0 * dt;
        c.pos.addScaledVector(c.vel, dt);
        c.rot.x += c.angVel.x * dt;
        c.rot.y += c.angVel.y * dt;
        c.rot.z += c.angVel.z * dt;
        if (c.pos.y < 0.015) {
          c.pos.y = 0.015;
          if (c.bounces < 2 && Math.abs(c.vel.y) > 0.65) {
            callbacks?.onCasingBounce?.(
              c.pos.x,
              c.pos.y,
              c.pos.z,
              Math.min(1, Math.abs(c.vel.y) / 3.2)
            );
          }
          c.bounces += 1;
          c.vel.y = Math.abs(c.vel.y) * 0.38;
          c.vel.x *= 0.65;
          c.vel.z *= 0.65;
          c.angVel.multiplyScalar(0.65);
        }
        this.tmpDummy.position.copy(c.pos);
        this.tmpDummy.rotation.copy(c.rot);
        if (c.isShotgunHull) {
          this.tmpDummy.scale.set(1.9, 1.65, 1.9);
        } else {
          this.tmpDummy.scale.set(1, 1, 1);
        }
        this.tmpDummy.updateMatrix();
        this.casingMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (casingsDirty) this.casingMesh.instanceMatrix.needsUpdate = true;

    let magsDirty = false;
    for (let i = 0; i < MAX_MAGS; i++) {
      const m = this.mags[i];
      if (!m.active) continue;
      magsDirty = true;
      m.life -= dt;
      if (m.life <= 0) {
        m.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.magMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        m.vel.y -= 15.0 * dt;
        m.pos.addScaledVector(m.vel, dt);
        m.rot.x += m.angVel.x * dt;
        m.rot.y += m.angVel.y * dt;
        m.rot.z += m.angVel.z * dt;
        if (m.pos.y < 0.032) {
          m.pos.y = 0.032;
          if (m.bounces === 0 && Math.abs(m.vel.y) > 0.5) {
            callbacks?.onMagBounce?.(m.pos.x, m.pos.y, m.pos.z);
          }
          m.bounces += 1;
          m.vel.y = Math.abs(m.vel.y) * 0.25;
          m.vel.x *= 0.5;
          m.vel.z *= 0.5;
          m.angVel.multiplyScalar(0.45);
        }
        this.tmpDummy.position.copy(m.pos);
        this.tmpDummy.rotation.copy(m.rot);
        this.tmpDummy.scale.set(1, 1, 1);
        this.tmpDummy.updateMatrix();
        this.magMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (magsDirty) this.magMesh.instanceMatrix.needsUpdate = true;

    let tracersDirty = false;
    for (let i = 0; i < MAX_TRACERS; i++) {
      const tr = this.tracers[i];
      if (!tr.active) continue;
      tr.life -= dt;
      if (tr.life <= 0) {
        tr.active = false;
        tracersDirty = true;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.tracerMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (tracersDirty) this.tracerMesh.instanceMatrix.needsUpdate = true;

    let sparksDirty = false;
    for (let i = 0; i < MAX_IMPACT_SPARKS; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      sparksDirty = true;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        s.vel.y -= 13.5 * dt;
        s.pos.addScaledVector(s.vel, dt);
        this.tmpDummy.position.copy(s.pos);
        this.tmpLook.copy(s.pos).add(s.vel);
        this.tmpDummy.lookAt(this.tmpLook);
        this.tmpDummy.scale.setScalar(Math.min(1, s.life * 4.5));
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (sparksDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_PUFFS; i++) {
      const p = this.puffs[i];
      if (!p.active) continue;
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        p.active = false;
        p.sprite.visible = false;
      } else {
        p.sprite.position.addScaledVector(p.vel, dt);
        const s = 0.14 + t * 0.42;
        p.sprite.scale.set(s, s, 1);
        p.sprite.material.opacity = (1 - t) * 0.5;
      }
    }
  }
}
