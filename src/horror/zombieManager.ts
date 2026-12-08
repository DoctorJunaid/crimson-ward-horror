import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';
import type { BloodFxManager } from './bloodFx.ts';

interface ZombieSlot {
  root: THREE.Group;
  model: THREE.Object3D;
  meshes: THREE.Mesh[];
  castingShadow: boolean;
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction | null;
  contactShadow: THREE.Mesh;
  hips: THREE.Bone | null;
  spine: THREE.Bone | null;
  spine1: THREE.Bone | null;
  spine2: THREE.Bone | null;
  head: THREE.Bone | null;
  leftArm: THREE.Bone | null;
  rightArm: THREE.Bone | null;
  baseHipsY: number;
  baseHipsZ: boolean;
  kind: number;
  targetScale: number;
  wasAlive: boolean;
  spawnedPool: boolean;
  flinchSide: number;
  strideAccum: number;
  nextGroanAt: number;
}

let sharedShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedShadowTex) return sharedShadowTex;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sharedShadowTex = new THREE.CanvasTexture(c);
  sharedShadowTex.needsUpdate = true;
  return sharedShadowTex;
}

function findBoneBySub(root: THREE.Object3D, token: string): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  root.traverse((o) => {
    if (!found && o instanceof THREE.Bone && o.name.toLowerCase().includes(token)) {
      found = o;
    }
  });
  return found;
}

export class ZombieManager {
  private readonly slots: ZombieSlot[] = [];
  private readonly scene: THREE.Scene;
  private readonly baseScene: THREE.Group;
  private readonly animations: THREE.AnimationClip[];
  private readonly baseHeight: number;
  private readonly archetypeMats: THREE.MeshStandardMaterial[] = [];
  private readonly shadowCandidates: { slot: ZombieSlot; distSq: number }[] = [];

  private constructor(
    scene: THREE.Scene,
    baseScene: THREE.Group,
    animations: THREE.AnimationClip[],
    baseHeight: number
  ) {
    this.scene = scene;
    this.baseScene = baseScene;
    this.animations = animations;
    this.baseHeight = Math.max(0.2, baseHeight);

    // Distinct necrotic materials per infected archetype
    this.archetypeMats = [
      new THREE.MeshStandardMaterial({ color: 0xb8aca4, roughness: 0.72, metalness: 0.04 }),
      new THREE.MeshStandardMaterial({ color: 0x766c6c, roughness: 0.62, metalness: 0.08 }),
      new THREE.MeshStandardMaterial({ color: 0x5c2e2e, roughness: 0.54, metalness: 0.12 }),
    ];
  }

  static async create(scene: THREE.Scene, assets: AssetStore): Promise<ZombieManager> {
    const zAsset = await assets.loadCharacter('zombie.glb');
    // Measure exact native height of zombie.glb so all clones plant feet cleanly at y=0
    const box = new THREE.Box3().setFromObject(zAsset.scene);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const mgr = new ZombieManager(scene, zAsset.scene, zAsset.animations, sz.y || 3.08);
    return mgr;
  }

  syncWithSim(sim: SimEngineHandle): void {
    // Remove excess slots if sim was rebuilt
    for (const s of this.slots) {
      this.scene.remove(s.root);
    }
    this.slots.length = 0;

    const total = sim.bot_count();
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffc878 });
    const eyeGeo = new THREE.SphereGeometry(0.016, 6, 6);

    // Pre-build one shared material per archetype from restored zombie PBR base material
    const sharedMats: (THREE.MeshStandardMaterial | null)[] = [null, null, null];
    const tintHexes = [0xf2ebe4, 0xc4ccd6, 0xc7928c];
    let srcStdMat: THREE.MeshStandardMaterial | null = null;
    this.baseScene.traverse((o) => {
      if (!srcStdMat && o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
        srcStdMat = o.material;
      }
    });
    for (let k = 0; k < 3; k++) {
      if (srcStdMat) {
        const cloned = (srcStdMat as THREE.MeshStandardMaterial).clone();
        cloned.color.setHex(tintHexes[k]);
        cloned.roughness = Math.max(0.45, cloned.roughness * 0.88);
        sharedMats[k] = cloned;
      }
    }

    for (let i = 0; i < total; i++) {
      const kind = sim.bot_kind(i);
      const scaleMult = kind === 2 ? 1.28 : kind === 1 ? 0.92 : 1.0;
      const desiredHeight = 1.82 * scaleMult;
      const rootScale = desiredHeight / this.baseHeight;

      const root = new THREE.Group();
      root.position.set(sim.bot_x(i), sim.bot_y(i), sim.bot_z(i));

      const model = SkeletonUtils.clone(this.baseScene);
      model.scale.multiplyScalar(rootScale);

      const meshes: THREE.Mesh[] = [];
      const sharedMat = sharedMats[kind] ?? this.archetypeMats[kind] ?? this.archetypeMats[0];
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = false;
          obj.receiveShadow = true;
          obj.material = sharedMat;
          meshes.push(obj);
        }
      });
      root.add(model);

      // Ground contact shadow
      const shGeo = new THREE.PlaneGeometry(1.1 * scaleMult, 1.1 * scaleMult);
      shGeo.rotateX(-Math.PI / 2);
      const contactShadow = new THREE.Mesh(
        shGeo,
        new THREE.MeshBasicMaterial({
          map: getContactShadowTexture(),
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );
      contactShadow.position.y = 0.015;
      root.add(contactShadow);

      const hips = findBoneBySub(model, 'hips');
      const spine = findBoneBySub(model, 'spine_02') ?? findBoneBySub(model, 'spine');
      const spine1 = findBoneBySub(model, 'spine1');
      const spine2 = findBoneBySub(model, 'spine2');
      const head = findBoneBySub(model, 'head_06') ?? findBoneBySub(model, 'head');
      const leftArm = findBoneBySub(model, 'leftarm');
      const rightArm = findBoneBySub(model, 'rightarm');

      // Subtle eerie eye glint for Brute & Stalkers inside dense night fog
      if (head && (kind === 2 || kind === 1)) {
        const inv = 1 / Math.max(0.01, rootScale);
        for (const sx of [-0.036, 0.036]) {
          const eye = new THREE.Mesh(eyeGeo, eyeMat);
          eye.scale.setScalar(inv * (kind === 2 ? 1.25 : 0.85));
          eye.position.set(sx * inv, 0.07 * inv, 0.11 * inv);
          head.add(eye);
        }
      }

      const mixer = new THREE.AnimationMixer(model);
      const clip = this.animations[0] ?? null;
      const action = clip ? mixer.clipAction(clip) : null;
      if (action) {
        action.play();
        action.time = (i * 0.63) % Math.max(0.5, clip.duration);
      }

      const baseHipsZ = hips ? Math.abs(hips.position.z) > Math.abs(hips.position.y) : false;
      const baseHipsY = hips ? (baseHipsZ ? hips.position.z : hips.position.y) : 100;

      this.scene.add(root);
      this.slots.push({
        root,
        model,
        meshes,
        castingShadow: false,
        mixer,
        action,
        contactShadow,
        hips,
        spine,
        spine1,
        spine2,
        head,
        leftArm,
        rightArm,
        baseHipsY,
        baseHipsZ,
        kind,
        targetScale: rootScale,
        wasAlive: true,
        spawnedPool: false,
        flinchSide: i % 2 === 0 ? 1 : -1,
        strideAccum: 0,
        nextGroanAt: 2.5 + (i % 7) * 1.4,
      });
    }
  }

  setWarmupVisible(visible: boolean): void {
    const seenKinds = new Set<number>();
    for (const s of this.slots) {
      if (visible) {
        if (!seenKinds.has(s.kind)) {
          seenKinds.add(s.kind);
          s.root.visible = true;
          for (const m of s.meshes) m.castShadow = true;
        }
      } else {
        for (const m of s.meshes) m.castShadow = s.castingShadow;
      }
    }
  }

  update(
    sim: SimEngineHandle,
    bloodFx: BloodFxManager,
    dt: number,
    elapsedSec: number,
    callbacks?: {
      onZombieAttack?: (x: number, y: number, z: number, kind: number) => void;
      onZombieFootstep?: (x: number, y: number, z: number, kind: number) => void;
      onZombieGroan?: (x: number, y: number, z: number, kind: number) => void;
    }
  ): void {
    const px = sim.cam_x();
    const pz = sim.cam_z();
    const count = Math.min(this.slots.length, sim.bot_count());
    this.shadowCandidates.length = 0;

    for (let i = 0; i < count; i++) {
      const s = this.slots[i];
      const bx = sim.bot_x(i);
      const by = sim.bot_y(i);
      const bz = sim.bot_z(i);
      const dx = bx - px;
      const dz = bz - pz;
      const distSq = dx * dx + dz * dz;
      const dist = Math.sqrt(distSq);

      // Cull zombies deep inside opaque fog
      if (dist > 58.0) {
        s.root.visible = false;
        if (s.castingShadow) {
          s.castingShadow = false;
          for (const m of s.meshes) m.castShadow = false;
        }
        continue;
      }
      s.root.visible = true;
      if (distSq <= 16.0 * 16.0) {
        this.shadowCandidates.push({ slot: s, distSq });
      } else if (s.castingShadow) {
        s.castingShadow = false;
        for (const m of s.meshes) m.castShadow = false;
      }

      const yaw = sim.bot_yaw(i);
      const state = sim.bot_state(i);
      const speed = sim.bot_move_speed(i);
      const flinch = sim.bot_flinch(i);
      const deathProg = sim.bot_death_progress(i);
      const crippled = sim.bot_crippled(i);
      const lastZone = sim.bot_last_hit_zone(i);
      const windup = sim.bot_attack_windup(i);
      const alive = state !== 4;

      s.root.position.set(bx, by, bz);
      s.root.rotation.y = yaw;

      if (s.wasAlive && !alive && !s.spawnedPool) {
        s.spawnedPool = true;
        bloodFx.spawnExpandingPool(bx, by, bz, s.kind === 2 ? 1.85 : 1.38);
      } else if (!s.wasAlive && alive) {
        s.spawnedPool = false;
        s.model.rotation.set(0, 0, 0);
        s.model.position.set(0, 0, 0);
        s.contactShadow.scale.set(1, 1, 1);
      }
      s.wasAlive = alive;

      if (alive) {
        s.model.rotation.set(0, 0, 0);
        s.model.position.y = 0;
        if (s.action) {
          const speedRatio =
            speed > 0.25
              ? Math.max(0.5, speed / 1.45) * (s.kind === 1 ? 1.25 : 1.0)
              : 0.22;
          s.action.timeScale = crippled ? speedRatio * 0.55 : speedRatio;
        }
        s.mixer.update(dt);

        // Procedural horror skeletal overlays on top of animation clip
        if (s.hips && crippled) {
          const limpDrop = s.baseHipsY * 0.74;
          if (s.baseHipsZ) s.hips.position.z = limpDrop;
          else s.hips.position.y = limpDrop;
        }

        const hunch = s.kind === 1 ? 0.32 : crippled ? 0.36 : 0.14;
        if (s.spine) {
          s.spine.rotation.x += hunch;
          if (crippled) s.spine.rotation.z += Math.sin(elapsedSec * 6.0 + i) * 0.16;
        }
        if (s.spine1) {
          s.spine1.rotation.x += flinch * (lastZone === 1 ? 0.38 : -0.12) - windup * 0.35;
          s.spine1.rotation.y += flinch * s.flinchSide * 0.28;
        }
        if (s.head) {
          // Headshot jerks skull violently back; Stalker tilts eerily
          s.head.rotation.x += flinch * (lastZone === 2 ? -0.78 : -0.18);
          s.head.rotation.z +=
            (s.kind === 1 ? 0.22 : 0.08 * s.flinchSide) + flinch * s.flinchSide * 0.24;
        }
        if (s.leftArm && s.rightArm) {
          const reach = windup > 0 ? Math.min(1, windup * 3.0) * 0.72 : 0;
          s.leftArm.rotation.x -= reach;
          s.rightArm.rotation.x -= reach;
        }

        if (speed > 0.45 && dist < 24) {
          s.strideAccum += speed * dt;
          if (s.strideAccum >= 1.65) {
            s.strideAccum = 0;
            callbacks?.onZombieFootstep?.(bx, by, bz, s.kind);
          }
        }

        if (elapsedSec >= s.nextGroanAt && dist < 28) {
          s.nextGroanAt = elapsedSec + 5.5 + Math.random() * 6.5;
          callbacks?.onZombieGroan?.(bx, by + 1.5, bz, s.kind);
        }

        if (sim.take_bot_fired(i)) {
          callbacks?.onZombieAttack?.(bx, by + 1.4, bz, s.kind);
        }
      } else {
        // Ragdoll-like multi-bone knee-buckle + collapse
        s.mixer.update(dt * 0.05);
        const d = THREE.MathUtils.clamp(deathProg, 0, 1);
        const ease = d * (2 - d);
        if (s.hips) {
          const drop = THREE.MathUtils.lerp(s.baseHipsY, s.baseHipsY * 0.15, ease);
          if (s.baseHipsZ) s.hips.position.z = drop;
          else s.hips.position.y = drop;
        }
        if (s.spine) {
          s.spine.rotation.x -= ease * 0.38;
          s.spine.rotation.y += ease * 0.35 * s.flinchSide;
        }
        if (s.leftArm) s.leftArm.rotation.z += ease * 0.65;
        if (s.rightArm) s.rightArm.rotation.z -= ease * 0.65;
        s.model.rotation.x = -ease * (Math.PI * 0.45);
        s.model.rotation.z = ease * 0.22 * s.flinchSide;
        s.model.position.y = ease * 0.08;
        s.contactShadow.scale.set(1 + ease * 0.6, 1 + ease * 0.85, 1);
      }
    }

    // Keep at most 4 nearest zombies within 16m casting skinned shadows
    if (this.shadowCandidates.length > 4) {
      this.shadowCandidates.sort((a, b) => a.distSq - b.distSq);
    }
    for (let i = 0; i < this.shadowCandidates.length; i++) {
      const wantShadow = i < 4;
      const s = this.shadowCandidates[i].slot;
      if (s.castingShadow !== wantShadow) {
        s.castingShadow = wantShadow;
        for (const m of s.meshes) m.castShadow = wantShadow;
      }
    }
  }
}
