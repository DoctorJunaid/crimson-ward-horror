import * as THREE from 'three';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';

export type DestructibleKind =
  | 'concrete_wall'
  | 'brick_wall'
  | 'crate'
  | 'barrier'
  | 'light_stand'
  | 'shelf';

export const DESTRUCTIBLE_KIND_ID: Record<DestructibleKind, number> = {
  concrete_wall: 0,
  brick_wall: 1,
  crate: 2,
  barrier: 3,
  light_stand: 4,
  shelf: 5,
};

export interface DestructibleSpawnDef {
  kind: DestructibleKind;
  /** Center position `[x, y, z]` for walls; base-center `[x, 0, z]` for props. */
  pos: [number, number, number];
  /** Box dimensions `[width, height, depth]` for `concrete_wall` / `brick_wall`. */
  size?: [number, number, number];
  /** Y rotation in radians (axis-aligned multiples of `Math.PI / 2` for props). */
  rotY?: number;
  maxHp: number;
  blocksMovement: boolean;
}

export interface RegisteredDestructible {
  kindId: number;
  min: [number, number, number];
  max: [number, number, number];
  maxHp: number;
  blocksMovement: boolean;
}

interface DestructibleEntry {
  kind: DestructibleKind;
  kindId: number;
  mesh: THREE.Object3D;
  halo?: THREE.Sprite;
  basePos: THREE.Vector3;
  baseRotY: number;
  lastStage: number;
  isWall: boolean;
}

interface DebrisSlot {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  settled: boolean;
  active: boolean;
}

interface BreachPuff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  active: boolean;
}

const MAX_DEBRIS = 320;
const MAX_BREACH_PUFFS = 28;
const ARENA_CLAMP_X = 23.7;
const ARENA_CLAMP_Z = 17.7;

const KIND_COLORS: Record<number, number[]> = {
  0: [0x8b9096, 0x767c82, 0xa0a4a8], // concrete wall chunks
  1: [0x9e5946, 0x874b3b, 0x7a6d66], // brick & mortar chunks
  2: [0x7e6443, 0x624d34, 0x4b5342], // military crate wood/olive
  3: [0x92969c, 0x7a7e84, 0xb0a99f], // road barrier concrete
  4: [0xd4a428, 0x2c3036, 0xc9ced4], // floodlight stand yellow/steel
  5: [0x4c545e, 0x676f78, 0x3b4046], // industrial shelf steel
};

function ensureUv2(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geo.attributes.uv && !geo.attributes.uv2) {
    geo.setAttribute('uv2', geo.attributes.uv);
  }
  return geo;
}

function createBreachDustTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const r = i === 0 ? 0 : 14 + (i % 3) * 8;
    const cx = 64 + Math.cos(a) * r;
    const cy = 64 + Math.sin(a) * r;
    const rad = 28 + (i % 3) * 8;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    g.addColorStop(0, 'rgba(210, 206, 198, 0.72)');
    g.addColorStop(0.5, 'rgba(170, 166, 158, 0.36)');
    g.addColorStop(1, 'rgba(140, 138, 132, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Bakes fracture lines onto a clone of the base diffuse texture for stage 1/2 structural damage. */
function buildCrackedWallMaterial(
  baseMat: THREE.MeshStandardMaterial,
  severity: 1 | 2
): THREE.MeshStandardMaterial {
  const cloned = baseMat.clone();
  const baseImg = baseMat.map?.image as CanvasImageSource | undefined;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  if (baseImg) {
    ctx.drawImage(baseImg, 0, 0, size, size);
  } else {
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(0, 0, size, size);
  }

  // Dark fracture veins
  const crackCount = severity === 1 ? 8 : 16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < crackCount; i++) {
    let x = ((i * 97 + 53) % 420) + 46;
    let y = ((i * 131 + 29) % 420) + 46;
    const segs = severity === 1 ? 5 : 8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < segs; s++) {
      const ang = Math.sin(i * 3.1 + s * 1.9) * Math.PI;
      x += Math.cos(ang) * (24 + (s % 3) * 14);
      y += Math.sin(ang) * (24 + (s % 2) * 18);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = severity === 1 ? 'rgba(18, 16, 15, 0.72)' : 'rgba(10, 8, 8, 0.92)';
    ctx.lineWidth = severity === 1 ? 2.5 : 4.5;
    ctx.stroke();

    // Lighter concrete spalling edge next to major crack
    ctx.strokeStyle = 'rgba(218, 214, 206, 0.25)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Blast soot patches on critical stage
  if (severity === 2) {
    const g = ctx.createRadialGradient(256, 256, 18, 256, 256, 190);
    g.addColorStop(0, 'rgba(14, 12, 10, 0.52)');
    g.addColorStop(1, 'rgba(14, 12, 10, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (baseMat.map) {
    tex.repeat.copy(baseMat.map.repeat);
  }
  tex.needsUpdate = true;

  cloned.map = tex;
  cloned.roughness = Math.min(1.0, (cloned.roughness ?? 0.95) + 0.04);
  if (severity === 2) {
    cloned.color = cloned.color.clone().multiplyScalar(0.84);
  }
  cloned.needsUpdate = true;
  return cloned;
}

export class DestructibleManager {
  readonly registeredDefs: RegisteredDestructible[] = [];

  private readonly entries: DestructibleEntry[] = [];
  private readonly concreteStages: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];
  private readonly brickStages: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];

  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisSlots: DebrisSlot[] = [];
  private debrisCursor = 0;

  private readonly puffs: BreachPuff[] = [];
  private puffCursor = 0;

  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  private constructor(
    scene: THREE.Scene,
    concreteMat: THREE.MeshStandardMaterial,
    brickMat: THREE.MeshStandardMaterial
  ) {
    this.concreteStages = [
      concreteMat,
      buildCrackedWallMaterial(concreteMat, 1),
      buildCrackedWallMaterial(concreteMat, 2),
    ];
    this.brickStages = [
      brickMat,
      buildCrackedWallMaterial(brickMat, 1),
      buildCrackedWallMaterial(brickMat, 2),
    ];

    // Jagged multi-faceted rubble geometry rendered in 1 InstancedMesh draw call
    const chunkGeo = new THREE.DodecahedronGeometry(0.14, 0);
    const chunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.1,
    });
    this.debrisMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, MAX_DEBRIS);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = true;
    this.debrisMesh.receiveShadow = true;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    this.tmpColor.setHex(0x8e9398);
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.debrisMesh.setColorAt(i, this.tmpColor);
      this.debrisSlots.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        settled: true,
        active: false,
      });
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
    scene.add(this.debrisMesh);

    const dustTex = createBreachDustTexture();
    for (let i = 0; i < MAX_BREACH_PUFFS; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: dustTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          rotation: Math.random() * Math.PI * 2,
        })
      );
      sprite.visible = false;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.puffs.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        startScale: 1.0,
        endScale: 4.0,
        active: false,
      });
    }
  }

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    spawns: DestructibleSpawnDef[],
    wallMats: {
      concreteMat: THREE.MeshStandardMaterial;
      brickMat: THREE.MeshStandardMaterial;
    }
  ): Promise<DestructibleManager> {
    const mgr = new DestructibleManager(scene, wallMats.concreteMat, wallMats.brickMat);

    const [crateSrc, barrierSrc, lightSrc, shelfSrc] = await Promise.all([
      assets.loadProp('old_military_crate.glb'),
      assets.loadProp('concrete_road_barrier.glb'),
      assets.loadProp('flood_lights.glb'),
      assets.loadProp('industrial_shelf.glb'),
    ]);

    const propTemplates: Record<'crate' | 'barrier' | 'light_stand' | 'shelf', THREE.Group> = {
      crate: crateSrc,
      barrier: barrierSrc,
      light_stand: lightSrc,
      shelf: shelfSrc,
    };

    for (const sp of spawns) {
      const kindId = DESTRUCTIBLE_KIND_ID[sp.kind];
      const rotY = sp.rotY ?? 0;

      if (sp.kind === 'concrete_wall' || sp.kind === 'brick_wall') {
        const [sx, sy, sz] = sp.size ?? [2.0, 3.2, 0.42];
        const [cx, cy, cz] = sp.pos;
        const geo = ensureUv2(new THREE.BoxGeometry(sx, sy, sz));
        const mat = sp.kind === 'concrete_wall' ? mgr.concreteStages[0] : mgr.brickStages[0];
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(cx, cy, cz);
        mesh.rotation.y = rotY;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);

        // Support rotated axis-aligned panels cleanly if rotY ≈ ±PI/2
        const rotated90 = Math.abs(Math.sin(rotY)) > 0.7;
        const hx = (rotated90 ? sz : sx) * 0.5;
        const hz = (rotated90 ? sx : sz) * 0.5;
        const hy = sy * 0.5;

        mgr.entries.push({
          kind: sp.kind,
          kindId,
          mesh,
          basePos: new THREE.Vector3(cx, cy, cz),
          baseRotY: rotY,
          lastStage: 0,
          isWall: true,
        });
        mgr.registeredDefs.push({
          kindId,
          min: [cx - hx, cy - hy, cz - hz],
          max: [cx + hx, cy + hy, cz + hz],
          maxHp: sp.maxHp,
          blocksMovement: sp.blocksMovement,
        });
      } else {
        const template = propTemplates[sp.kind];
        const mesh = template.clone();
        const [px, py, pz] = sp.pos;
        mesh.position.set(px, py, pz);
        mesh.rotation.y = rotY;
        mesh.updateMatrixWorld(true);
        scene.add(mesh);

        let min: [number, number, number];
        let max: [number, number, number];
        let halo: THREE.Sprite | undefined;

        if (sp.kind === 'light_stand') {
          const box = new THREE.Box3().setFromObject(mesh);
          if (!box.isEmpty()) {
            mesh.position.y -= box.min.y;
          }
          // Tight tripod-only raycast hitbox; blocksMovement=false guarantees zero invisible wall from cables
          min = [px - 0.48, 0, pz - 0.48];
          max = [px + 0.48, 2.05, pz + 0.48];

          halo = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: mgr.puffs[0]?.sprite.material.map ?? null,
              color: 0xffe4ad,
              transparent: true,
              opacity: 0.48,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          halo.position.set(0, 1.56, 0.14);
          halo.scale.set(1.45, 1.45, 1);
          mesh.add(halo);
        } else {
          const box = new THREE.Box3().setFromObject(mesh);
          // Inset 0.03m on XZ so tight GLB bounds never snag player shoulders
          min = [box.min.x + 0.03, Math.max(0, box.min.y), box.min.z + 0.03];
          max = [box.max.x - 0.03, box.max.y, box.max.z - 0.03];
        }

        mgr.entries.push({
          kind: sp.kind,
          kindId,
          mesh,
          halo,
          basePos: mesh.position.clone(),
          baseRotY: rotY,
          lastStage: 0,
          isWall: false,
        });
        mgr.registeredDefs.push({
          kindId,
          min,
          max,
          maxHp: sp.maxHp,
          blocksMovement: sp.blocksMovement,
        });
      }
    }

    return mgr;
  }

  getEntriesMeta(): { id: number; kind: DestructibleKind; min: [number, number, number]; max: [number, number, number] }[] {
    return this.registeredDefs.map((d, id) => ({
      id,
      kind: this.entries[id]?.kind ?? 'concrete_wall',
      min: d.min,
      max: d.max,
    }));
  }

  /** Pre-warms cracked wall materials and debris pools before first shot. */
  setWarmupVisible(visible: boolean): void {
    for (const p of this.puffs) {
      if (!p.active) {
        p.sprite.visible = visible;
        if (visible) p.sprite.position.set(0, -40, 0);
      }
    }
    if (visible && this.entries.length > 0) {
      // Touch all stage materials on frame 0 off-camera/warmup
      this.concreteStages[1].visible = true;
      this.concreteStages[2].visible = true;
      this.brickStages[1].visible = true;
      this.brickStages[2].visible = true;
    }
  }

  reset(): void {
    for (const entry of this.entries) {
      entry.lastStage = 0;
      entry.mesh.visible = true;
      if (entry.halo) entry.halo.visible = true;
      entry.mesh.position.copy(entry.basePos);
      entry.mesh.rotation.set(0, entry.baseRotY, 0);
      if (entry.isWall && entry.mesh instanceof THREE.Mesh) {
        entry.mesh.material =
          entry.kind === 'concrete_wall' ? this.concreteStages[0] : this.brickStages[0];
      }
    }

    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisSlots[i].active = false;
      this.debrisSlots[i].settled = true;
      this.debrisMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.debrisCursor = 0;

    for (const p of this.puffs) {
      p.active = false;
      p.sprite.visible = false;
    }
  }

  spawnBreach(
    id: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    kind: number,
    ix: number,
    iy: number,
    iz: number
  ): void {
    const entry = this.entries[id];
    if (entry) {
      entry.mesh.visible = false;
      if (entry.halo) entry.halo.visible = false;
      entry.lastStage = 3;
    }

    const palette = KIND_COLORS[kind] ?? KIND_COLORS[0];
    const isWall = kind === 0 || kind === 1 || kind === 3;
    const chunkCount = isWall ? 26 : 18;
    const baseSpeed = isWall ? 8.5 : 6.8;

    let colorDirty = false;
    for (let i = 0; i < chunkCount; i++) {
      const slot = this.debrisSlots[this.debrisCursor];
      const idx = this.debrisCursor;
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;

      slot.active = true;
      slot.settled = false;
      slot.pos.set(
        x + (Math.random() - 0.5) * Math.max(0.4, sx * 0.85),
        Math.max(0.15, y + (Math.random() - 0.5) * Math.max(0.4, sy * 0.85)),
        z + (Math.random() - 0.5) * Math.max(0.4, sz * 0.85)
      );

      const spread = isWall ? 5.5 : 4.2;
      slot.vel.set(
        ix * baseSpeed + (Math.random() - 0.5) * spread,
        iy * baseSpeed * 0.45 + 2.2 + Math.random() * 5.2,
        iz * baseSpeed + (Math.random() - 0.5) * spread
      );
      slot.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      slot.angVel.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );

      const sBase = isWall ? 0.75 + Math.random() * 1.15 : 0.55 + Math.random() * 0.75;
      slot.scale.set(
        sBase * (0.7 + Math.random() * 0.6),
        sBase * (0.45 + Math.random() * 0.5),
        sBase * (0.7 + Math.random() * 0.6)
      );

      const hex = palette[i % palette.length];
      this.tmpColor.setHex(hex);
      this.debrisMesh.setColorAt(idx, this.tmpColor);
      colorDirty = true;
    }
    if (colorDirty && this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }

    // Billowing concrete / wood dust clouds on shatter
    const puffCount = isWall ? 6 : 3;
    for (let i = 0; i < puffCount; i++) {
      const p = this.puffs[this.puffCursor];
      this.puffCursor = (this.puffCursor + 1) % MAX_BREACH_PUFFS;
      p.active = true;
      p.age = 0;
      p.maxAge = 1.15 + Math.random() * 0.75;
      p.startScale = isWall ? 1.4 : 0.9;
      p.endScale = isWall ? 4.4 : 2.6;
      p.vel.set(
        ix * 1.6 + (Math.random() - 0.5) * 1.8,
        0.9 + Math.random() * 1.4,
        iz * 1.6 + (Math.random() - 0.5) * 1.8
      );
      p.sprite.position.set(
        x + (Math.random() - 0.5) * sx * 0.6,
        Math.max(0.35, y + (Math.random() - 0.5) * sy * 0.5),
        z + (Math.random() - 0.5) * sz * 0.6
      );
      p.sprite.scale.set(p.startScale, p.startScale, 1);
      p.sprite.material.opacity = 0.62;
      p.sprite.visible = true;
    }
  }

  update(sim: SimEngineHandle, dt: number): void {
    // 1. Sync damage stages (0 -> 1 cracked -> 2 critical -> 3 breached)
    const count = Math.min(this.entries.length, sim.destructible_count());
    for (let i = 0; i < count; i++) {
      const stage = sim.destructible_stage(i);
      const entry = this.entries[i];
      if (stage === entry.lastStage) continue;
      entry.lastStage = stage;

      if (stage >= 3) {
        entry.mesh.visible = false;
      } else if (entry.isWall && entry.mesh instanceof THREE.Mesh) {
        entry.mesh.material =
          entry.kind === 'concrete_wall'
            ? this.concreteStages[stage]
            : this.brickStages[stage];
      } else {
        // Tactile structural knock/tilt when crate/barrier/shelf/stand takes heavy damage
        const tilt = stage === 1 ? 0.035 : 0.085;
        const seed = (i % 2 === 0 ? 1 : -1) * tilt;
        entry.mesh.rotation.x = seed * 0.7;
        entry.mesh.rotation.z = -seed;
        entry.mesh.position.y = entry.basePos.y - stage * 0.015;
      }
    }

    // 2. Step physical 3D flying & settling rubble
    let debrisDirty = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = this.debrisSlots[i];
      if (!d.active || d.settled) continue;

      d.vel.y -= 18.5 * dt;
      d.pos.addScaledVector(d.vel, dt);
      d.rot.x += d.angVel.x * dt;
      d.rot.y += d.angVel.y * dt;
      d.rot.z += d.angVel.z * dt;

      const floorY = 0.075 * d.scale.y;
      if (d.pos.y <= floorY) {
        d.pos.y = floorY;
        if (d.vel.y < -1.1) {
          d.vel.y = -d.vel.y * 0.32;
        } else {
          d.vel.y = 0;
        }
        d.vel.x *= 0.78;
        d.vel.z *= 0.78;
        d.angVel.multiplyScalar(0.72);
      }

      if (d.pos.x < -ARENA_CLAMP_X || d.pos.x > ARENA_CLAMP_X) {
        d.pos.x = THREE.MathUtils.clamp(d.pos.x, -ARENA_CLAMP_X, ARENA_CLAMP_X);
        d.vel.x = -d.vel.x * 0.4;
      }
      if (d.pos.z < -ARENA_CLAMP_Z || d.pos.z > ARENA_CLAMP_Z) {
        d.pos.z = THREE.MathUtils.clamp(d.pos.z, -ARENA_CLAMP_Z, ARENA_CLAMP_Z);
        d.vel.z = -d.vel.z * 0.4;
      }

      this.tmpDummy.position.copy(d.pos);
      this.tmpDummy.rotation.copy(d.rot);
      this.tmpDummy.scale.copy(d.scale);
      this.tmpDummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.tmpDummy.matrix);
      debrisDirty = true;

      if (d.pos.y <= floorY + 0.005 && d.vel.lengthSq() < 0.04) {
        d.settled = true;
      }
    }
    if (debrisDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Step breaching dust clouds
    for (const p of this.puffs) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const u = p.age / p.maxAge;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(0.96);
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, u);
      p.sprite.scale.set(sc, sc, 1);
      p.sprite.material.opacity = 0.58 * (1 - u);
    }
  }
}
