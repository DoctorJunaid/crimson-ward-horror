import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetStore, CharacterAsset } from '../engine/assets.ts';
import type { SimEngineHandle, SimEvent } from '../engine/wasmBridge.ts';
import type { BloodFxManager } from './bloodFx.ts';
import {
  buildZombieClipLibrary,
  ZombieAnimator,
  type ZombieClipLibrary,
} from './zombieAnimator.ts';

interface SkinVariant {
  id: string;
  scene: THREE.Group;
  library: ZombieClipLibrary;
  baseHeight: number;
  baseMat: THREE.MeshStandardMaterial | null;
}

interface ZombieSlot {
  root: THREE.Group;
  model: THREE.Object3D;
  meshes: THREE.Mesh[];
  hitMats: THREE.MeshStandardMaterial[];
  hitFlash: number;
  castingShadow: boolean;
  animator: ZombieAnimator;
  contactShadow: THREE.Mesh;
  kind: number;
  wasAlive: boolean;
  spawnedPool: boolean;
  strideAccum: number;
  nextGroanAt: number;
  lastYaw: number;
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
  g.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sharedShadowTex = new THREE.CanvasTexture(c);
  sharedShadowTex.needsUpdate = true;
  return sharedShadowTex;
}

let sharedGrimeBumpTex: THREE.CanvasTexture | null = null;
let sharedGrimeRoughTex: THREE.CanvasTexture | null = null;
const hauntedAlbedoCache = new Map<number, THREE.CanvasTexture>();

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return ((s >>> 0) & 0xffff) / 0xffff;
  };
}

function getHauntedMicroMaps(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  if (sharedGrimeBumpTex && sharedGrimeRoughTex) {
    return { bumpMap: sharedGrimeBumpTex, roughnessMap: sharedGrimeRoughTex };
  }
  const size = 256;
  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bctx = bc.getContext('2d')!;
  bctx.fillStyle = '#787878';
  bctx.fillRect(0, 0, size, size);

  const rc = document.createElement('canvas');
  rc.width = size;
  rc.height = size;
  const rctx = rc.getContext('2d')!;
  // Mostly matte crusty flesh/fabric (0xd6 = ~0.84) with glossy wet arterial patches (0x5a = ~0.35)
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, size, size);

  const rand = seededRand(19981031);
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 3 + rand() * 14;
    const v = Math.floor(70 + rand() * 115);
    bctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    bctx.beginPath();
    bctx.arc(x, y, r, 0, Math.PI * 2);
    bctx.fill();
  }
  // Scars, ribbed fabric creases & wet blood streaks
  for (let i = 0; i < 64; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 54;
    bctx.strokeStyle = i % 2 === 0 ? 'rgba(32,32,32,0.52)' : 'rgba(185,185,185,0.34)';
    bctx.lineWidth = 1.2 + rand() * 2.4;
    bctx.beginPath();
    bctx.moveTo(x, y);
    bctx.lineTo(x + (rand() - 0.5) * 18, y + len);
    bctx.stroke();

    if (i % 3 === 0) {
      rctx.fillStyle = 'rgba(72,72,72,0.72)';
      rctx.beginPath();
      rctx.ellipse(x, y + len * 0.35, 6 + rand() * 12, 12 + rand() * 22, (rand() - 0.5) * 0.6, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  sharedGrimeBumpTex = new THREE.CanvasTexture(bc);
  sharedGrimeBumpTex.wrapS = THREE.RepeatWrapping;
  sharedGrimeBumpTex.wrapT = THREE.RepeatWrapping;
  sharedGrimeBumpTex.needsUpdate = true;

  sharedGrimeRoughTex = new THREE.CanvasTexture(rc);
  sharedGrimeRoughTex.wrapS = THREE.RepeatWrapping;
  sharedGrimeRoughTex.wrapT = THREE.RepeatWrapping;
  sharedGrimeRoughTex.needsUpdate = true;

  return { bumpMap: sharedGrimeBumpTex, roughnessMap: sharedGrimeRoughTex };
}

/**
 * Procedural Evil Within "Haunted" necrotic flesh + blood-soaked asylum grime albedo
 * so infected never render as pale/chalky clay under bright halogen flashlights.
 */
function getHauntedSkinAlbedo(kind: number): THREE.CanvasTexture {
  const cached = hauntedAlbedoCache.get(kind);
  if (cached) return cached;

  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(kind * 7919 + 4129);

  // Deep bruised necrotic base palette per archetype
  const baseHex = kind === 2 ? '#312321' : kind === 1 ? '#363235' : '#433b35';
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Mottled livor-mortis bruising & decayed asylum fabric grime
  for (let i = 0; i < 260; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 26;
    const roll = rand();
    if (roll < 0.45) {
      ctx.fillStyle = 'rgba(24, 21, 19, 0.38)';
    } else if (roll < 0.78) {
      ctx.fillStyle = kind === 1 ? 'rgba(54, 48, 56, 0.34)' : 'rgba(72, 63, 52, 0.32)';
    } else {
      ctx.fillStyle = 'rgba(92, 18, 20, 0.32)';
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Coagulated arterial blood drips & torn wound streaks
  for (let i = 0; i < 55; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 3 + rand() * 10;
    const h = 14 + rand() * 52;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(112, 16, 18, 0.62)' : 'rgba(58, 10, 12, 0.54)';
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  hauntedAlbedoCache.set(kind, tex);
  return tex;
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

function buildSkinVariant(id: string, asset: CharacterAsset): SkinVariant {
  const box = new THREE.Box3().setFromObject(asset.scene);
  const sz = new THREE.Vector3();
  box.getSize(sz);
  let baseMat: THREE.MeshStandardMaterial | null = null;
  asset.scene.traverse((o) => {
    if (!baseMat && o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
      baseMat = o.material;
    }
  });
  return {
    id,
    scene: asset.scene,
    library: buildZombieClipLibrary(asset.animations),
    baseHeight: Math.max(0.2, sz.y || 1.8),
    baseMat,
  };
}

export class ZombieManager {
  private readonly slots: ZombieSlot[] = [];
  private readonly scene: THREE.Scene;
  private readonly defaultSkin: SkinVariant;
  private readonly copSkin: SkinVariant | null;
  private readonly girlSkin: SkinVariant | null;
  private readonly parasiteSkin: SkinVariant | null;
  private readonly bruteSkin: SkinVariant | null;
  private readonly shadowCandidates: { slot: ZombieSlot; distSq: number }[] = [];
  private frameTick = 0;

  private constructor(
    scene: THREE.Scene,
    defaultSkin: SkinVariant,
    optionalSkins: {
      cop: SkinVariant | null;
      girl: SkinVariant | null;
      parasite: SkinVariant | null;
      brute: SkinVariant | null;
    }
  ) {
    this.scene = scene;
    this.defaultSkin = defaultSkin;
    this.copSkin = optionalSkins.cop;
    this.girlSkin = optionalSkins.girl;
    this.parasiteSkin = optionalSkins.parasite;
    this.bruteSkin = optionalSkins.brute;
  }

  static async create(scene: THREE.Scene, assets: AssetStore): Promise<ZombieManager> {
    const [baseAsset, copAsset, girlAsset, parasiteAsset, bruteAsset] = await Promise.all([
      assets.loadCharacter('zombie.glb'),
      assets.tryLoadCharacter('copzombie.glb'),
      assets.tryLoadCharacter('zombiegirl.glb'),
      assets.tryLoadCharacter('parasite.glb'),
      assets.tryLoadCharacter('pumpkinhulk.glb'),
    ]);

    return new ZombieManager(scene, buildSkinVariant('zombie', baseAsset), {
      cop: copAsset ? buildSkinVariant('copzombie', copAsset) : null,
      girl: girlAsset ? buildSkinVariant('zombiegirl', girlAsset) : null,
      parasite: parasiteAsset ? buildSkinVariant('parasite', parasiteAsset) : null,
      brute: bruteAsset ? buildSkinVariant('pumpkinhulk', bruteAsset) : null,
    });
  }

  private pickSkin(kind: number, index: number): SkinVariant {
    if (kind === 2 && this.bruteSkin) return this.bruteSkin;
    if (kind === 1 && this.parasiteSkin) return this.parasiteSkin;
    if (kind === 0) {
      if (index % 2 === 0 && this.copSkin) return this.copSkin;
      if (index % 2 === 1 && this.girlSkin) return this.girlSkin;
      if (this.copSkin) return this.copSkin;
      if (this.girlSkin) return this.girlSkin;
    }
    return this.defaultSkin;
  }

  private buildHauntedMaterial(
    srcMat: THREE.Material | null,
    kind: number
  ): THREE.MeshStandardMaterial {
    const { bumpMap, roughnessMap } = getHauntedMicroMaps();
    // Low-albedo necrotic grading prevents close-range halogen flashlight blowout into chalky white
    const tintHexes = [0x3d332d, 0x332d35, 0x452621];
    const tint = tintHexes[kind] ?? tintHexes[0];

    // Always use our blood-grime necrotic albedo on default zombie.glb (whose native texture is pale grey)
    // and only preserve source diffuse maps for dedicated multi-textured Mixamo skins
    const keepSourceMap =
      srcMat instanceof THREE.MeshStandardMaterial &&
      srcMat.map !== null &&
      srcMat.name !== 'Scene_-_Root';

    if (keepSourceMap && srcMat instanceof THREE.MeshStandardMaterial) {
      const m = srcMat.clone();
      if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      m.color.setHex(tint);
      m.roughness = Math.max(0.84, m.roughness);
      m.metalness = Math.min(0.06, m.metalness);
      m.envMapIntensity = 0.16;
      if (!m.normalMap && !m.bumpMap) {
        m.bumpMap = bumpMap;
        m.bumpScale = 0.055;
      }
      if (!m.roughnessMap) {
        m.roughnessMap = roughnessMap;
      }
      m.emissive.setHex(0x000000);
      m.emissiveIntensity = 0;
      return m;
    }

    // Apply full procedural Haunted blood-grime necrotic PBR set
    return new THREE.MeshStandardMaterial({
      color: 0x7a7068,
      map: getHauntedSkinAlbedo(kind),
      bumpMap,
      bumpScale: 0.065,
      roughnessMap,
      roughness: 0.90,
      metalness: 0.04,
      envMapIntensity: 0.16,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
    });
  }

  syncWithSim(sim: SimEngineHandle): void {
    for (const s of this.slots) {
      this.scene.remove(s.root);
    }
    this.slots.length = 0;

    const total = sim.bot_count();
    const eyeGeo = new THREE.SphereGeometry(0.015, 6, 6);
    const eyeMats = [
      new THREE.MeshBasicMaterial({ color: 0x9c8664 }),
      new THREE.MeshBasicMaterial({ color: 0xe68b46 }),
      new THREE.MeshBasicMaterial({ color: 0xd93828 }),
    ];

    for (let i = 0; i < total; i++) {
      const kind = sim.bot_kind(i);
      const skin = this.pickSkin(kind, i);
      const scaleMult = kind === 2 ? 1.3 : kind === 1 ? 0.92 : 1.0;
      const desiredHeight = 1.82 * scaleMult;
      const rootScale = desiredHeight / skin.baseHeight;

      const root = new THREE.Group();
      root.position.set(sim.bot_x(i), sim.bot_y(i), sim.bot_z(i));

      const model = SkeletonUtils.clone(skin.scene);
      model.scale.multiplyScalar(rootScale);

      const meshes: THREE.Mesh[] = [];
      const hitMats: THREE.MeshStandardMaterial[] = [];

      // Create per-slot Haunted material so hit-flashes glow individually without tinting neighbors
      const slotPrimaryMat = this.buildHauntedMaterial(skin.baseMat, kind);
      hitMats.push(slotPrimaryMat);

      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = false;
          obj.receiveShadow = true;
          obj.frustumCulled = false;
          if (skin === this.defaultSkin) {
            obj.material = slotPrimaryMat;
          } else {
            const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
            const graded = this.buildHauntedMaterial(origMat, kind);
            obj.material = graded;
            hitMats.push(graded);
          }
          meshes.push(obj);
        }
      });
      root.add(model);

      // Ground contact shadow
      const shGeo = new THREE.PlaneGeometry(1.18 * scaleMult, 1.18 * scaleMult);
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

      const spine1 = findBoneBySub(model, 'spine1') ?? findBoneBySub(model, 'spine');
      const head = findBoneBySub(model, 'head_06') ?? findBoneBySub(model, 'head');

      // Eerie Haunted eye glint inside dark corridors (subtle on orderlies, brighter on stalkers/brutes)
      if (head) {
        const inv = 1 / Math.max(0.01, rootScale);
        const eyeMat = eyeMats[kind] ?? eyeMats[0];
        const eyeScale = inv * (kind === 2 ? 1.25 : kind === 1 ? 0.92 : 0.72);
        for (const sx of [-0.034, 0.034]) {
          const eye = new THREE.Mesh(eyeGeo, eyeMat);
          eye.scale.setScalar(eyeScale);
          eye.position.set(sx * inv, 0.072 * inv, 0.105 * inv);
          head.add(eye);
        }
      }

      const animator = new ZombieAnimator(
        model,
        skin.library,
        kind,
        i * 0.63,
        spine1,
        head
      );

      this.scene.add(root);
      this.slots.push({
        root,
        model,
        meshes,
        hitMats,
        hitFlash: 0,
        castingShadow: false,
        animator,
        contactShadow,
        kind,
        wasAlive: true,
        spawnedPool: false,
        strideAccum: 0,
        nextGroanAt: 2.5 + (i % 7) * 1.4,
        lastYaw: sim.bot_yaw(i),
      });
    }
  }

  /**
   * Sim-driven event handlers invoked by FeelDirector.
   */
  handleBotAttackStart(ev: SimEvent): void {
    const slot = this.slots[ev.id | 0];
    if (!slot) return;
    slot.animator.triggerAttackStart();
  }

  handleBotHit(ev: SimEvent): void {
    const slot = this.slots[ev.id | 0];
    if (!slot) return;
    slot.animator.triggerHit(ev.zone, ev.dx, ev.dz, slot.lastYaw, ev.mag);
    slot.hitFlash = 1.0;
  }

  handleBotCrippled(ev: SimEvent): void {
    const slot = this.slots[ev.id | 0];
    if (!slot) return;
    slot.animator.triggerCrippled();
    slot.hitFlash = 1.0;
  }

  handleBotKilled(ev: SimEvent, bloodFx?: BloodFxManager): void {
    const slot = this.slots[ev.id | 0];
    if (!slot) return;
    slot.animator.triggerKilled(ev.zone, ev.dx, ev.dz, slot.lastYaw);
    slot.hitFlash = 1.0;
    if (bloodFx && !slot.spawnedPool) {
      slot.spawnedPool = true;
      bloodFx.spawnExpandingPool(ev.x, 0, ev.z, slot.kind === 2 ? 1.85 : 1.38);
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

  getActiveClipSummary(): string[] {
    return this.slots.map((s) => `${s.kind}:${s.animator.state.baseClip}`);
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
    this.frameTick = (this.frameTick + 1) & 1023;

    for (let i = 0; i < count; i++) {
      const s = this.slots[i];

      // Decay arterial hit-flash smoothly
      if (s.hitFlash > 0) {
        s.hitFlash = Math.max(0, s.hitFlash - dt * 9.5);
        for (const mat of s.hitMats) {
          mat.emissive.setHex(s.hitFlash > 0.01 ? 0x6a0e10 : 0x000000);
          mat.emissiveIntensity = s.hitFlash * 0.62;
        }
      }

      const bx = sim.bot_x(i);
      const by = sim.bot_y(i);
      const bz = sim.bot_z(i);
      const dx = bx - px;
      const dz = bz - pz;
      const distSq = dx * dx + dz * dz;
      const dist = Math.sqrt(distSq);

      // Cull zombies deep inside distant opaque fog
      if (dist > 72.0) {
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
      const deathProg = sim.bot_death_progress(i);
      const crippled = sim.bot_crippled(i);
      const alive = state !== 4;
      s.lastYaw = yaw;

      s.root.position.set(bx, by, bz);

      if (s.wasAlive && !alive && !s.spawnedPool) {
        s.spawnedPool = true;
        bloodFx.spawnExpandingPool(bx, by, bz, s.kind === 2 ? 1.85 : 1.38);
      } else if (!s.wasAlive && alive) {
        s.spawnedPool = false;
        s.model.rotation.set(0, 0, 0);
        s.model.position.set(0, 0, 0);
        s.contactShadow.scale.set(1, 1, 1);
        s.animator.reset();
      }
      s.wasAlive = alive;

      // Distance-tiered animation LOD: full rate <= 24m, half rate 24..38m, quarter rate > 38m
      const animStride = dist <= 24.0 ? 1 : dist <= 38.0 ? 2 : 4;
      if (animStride === 1 || (this.frameTick + i) % animStride === 0) {
        const animOut = s.animator.update(dt * animStride, speed, alive, crippled);
        s.root.rotation.y = yaw + animOut.deathYawOffset;
      } else {
        s.root.rotation.y = yaw;
      }
      s.model.rotation.set(0, 0, 0);
      s.model.position.set(0, 0, 0);

      if (alive) {
        s.contactShadow.scale.set(1, 1, 1);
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
        const d = THREE.MathUtils.clamp(deathProg, 0, 1);
        const ease = d * (2 - d);
        s.contactShadow.scale.set(1 + ease * 0.65, 1 + ease * 0.9, 1);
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
