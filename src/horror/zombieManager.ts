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
  pustuleMat: THREE.MeshStandardMaterial | null;
  specialHalo: THREE.Sprite | null;
  specialHaloMat: THREE.SpriteMaterial | null;
}

let sharedSpecialHaloTex: THREE.CanvasTexture | null = null;
function getSpecialHaloTexture(): THREE.CanvasTexture {
  if (sharedSpecialHaloTex) return sharedSpecialHaloTex;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 224, 150, 1.0)');
  g.addColorStop(0.32, 'rgba(235, 92, 28, 0.8)');
  g.addColorStop(0.68, 'rgba(155, 18, 22, 0.28)');
  g.addColorStop(1, 'rgba(80, 6, 8, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sharedSpecialHaloTex = new THREE.CanvasTexture(c);
  sharedSpecialHaloTex.needsUpdate = true;
  return sharedSpecialHaloTex;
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

  // Deep bruised necrotic base palette per archetype (0 Shambler, 1 Stalker, 2 Brute, 3 Howler, 4 Subject Zero Boss)
  const baseHex =
    kind === 4 ? '#221414' : kind === 3 ? '#3b2b20' : kind === 2 ? '#312321' : kind === 1 ? '#363235' : '#433b35';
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

function findHipsPosition(root: THREE.Object3D): THREE.Vector3 | null {
  const hips = findBoneBySub(root, 'hips');
  return hips ? hips.position.clone() : null;
}

function collectNodeNames(root: THREE.Object3D): Set<string> {
  const names = new Set<string>();
  root.traverse((o) => {
    if (o.name) {
      names.add(o.name);
      names.add(THREE.PropertyBinding.sanitizeNodeName(o.name));
    }
  });
  return names;
}

function retargetMixamoClips(
  srcClips: THREE.AnimationClip[],
  srcHipsRest: THREE.Vector3 | null,
  dstHipsRest: THREE.Vector3 | null,
  targetScene: THREE.Object3D
): THREE.AnimationClip[] {
  const validNodes = collectNodeNames(targetScene);
  const dx = srcHipsRest && dstHipsRest ? dstHipsRest.x - srcHipsRest.x : 0;
  const dy = srcHipsRest && dstHipsRest ? dstHipsRest.y - srcHipsRest.y : 0;
  const dz = srcHipsRest && dstHipsRest ? dstHipsRest.z - srcHipsRest.z : 0;
  const hasOffset = Math.abs(dx) >= 0.01 || Math.abs(dy) >= 0.01 || Math.abs(dz) >= 0.01;

  return srcClips.map((clip) => {
    const cloned = clip.clone();
    cloned.tracks = cloned.tracks.filter((track) => {
      const parsed = THREE.PropertyBinding.parseTrackName(track.name);
      if (!parsed.nodeName) return true;
      return (
        validNodes.has(parsed.nodeName) ||
        validNodes.has(THREE.PropertyBinding.sanitizeNodeName(parsed.nodeName))
      );
    });
    if (hasOffset) {
      for (const track of cloned.tracks) {
        if (track.name.toLowerCase().includes('hips') && track.name.endsWith('.position')) {
          const vals = track.values;
          for (let i = 0; i < vals.length; i += 3) {
            vals[i] += dx;
            vals[i + 1] += dy;
            vals[i + 2] += dz;
          }
        }
      }
    }
    return cloned;
  });
}

function buildSkinVariant(
  id: string,
  asset: CharacterAsset,
  sharedAnims?: THREE.AnimationClip[],
  sharedHipsRest?: THREE.Vector3 | null
): SkinVariant {
  const box = new THREE.Box3().setFromObject(asset.scene);
  const sz = new THREE.Vector3();
  box.getSize(sz);
  let baseMat: THREE.MeshStandardMaterial | null = null;
  asset.scene.traverse((o) => {
    if (!baseMat && o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
      baseMat = o.material;
    }
  });
  const anims =
    asset.animations.length > 0
      ? asset.animations
      : sharedAnims
        ? retargetMixamoClips(
            sharedAnims,
            sharedHipsRest ?? null,
            findHipsPosition(asset.scene),
            asset.scene
          )
        : [];
  return {
    id,
    scene: asset.scene,
    library: buildZombieClipLibrary(anims),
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
  private shadowCandidateCount = 0;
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
    // copzombie.glb carries the single shared Mixamo animation library (~1.36 MB);
    // zombiegirl, parasite, and pumpkinhulk are ultra-light skin-only GLBs (~245-279 KB each)!
    const [copAsset, girlAsset, parasiteAsset, bruteAsset] = await Promise.all([
      assets.loadCharacter('copzombie.glb'),
      assets.tryLoadCharacter('zombiegirl.glb'),
      assets.tryLoadCharacter('parasite.glb'),
      assets.tryLoadCharacter('pumpkinhulk.glb'),
    ]);
    const sharedAnims = copAsset.animations;
    const sharedHipsRest = findHipsPosition(copAsset.scene);
    const copSkin = buildSkinVariant('copzombie', copAsset);
    return new ZombieManager(scene, copSkin, {
      cop: copSkin,
      girl: girlAsset ? buildSkinVariant('zombiegirl', girlAsset, sharedAnims, sharedHipsRest) : null,
      parasite: parasiteAsset
        ? buildSkinVariant('parasite', parasiteAsset, sharedAnims, sharedHipsRest)
        : null,
      brute: bruteAsset
        ? buildSkinVariant('pumpkinhulk', bruteAsset, sharedAnims, sharedHipsRest)
        : null,
    });
  }

  private pickSkin(kind: number, index: number): SkinVariant {
    if ((kind === 2 || kind === 4) && this.bruteSkin) return this.bruteSkin;
    if (kind === 3 && this.girlSkin) return this.girlSkin;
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
    // Preserve native Mixamo skin/clothing albedo detail with subtle gritty desaturation
    // (only fall back to heavy tinting on the untextured placeholder mesh)
    const tintHexes = [0xf2ece6, 0xeae6f2, 0xf2ded6, 0xf0e4d8, 0xe6d0d0];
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
      m.roughness = Math.max(0.54, m.roughness);
      m.metalness = Math.min(0.1, m.metalness);
      m.envMapIntensity = 0.65;
      if (!m.normalMap && !m.bumpMap) {
        m.bumpMap = bumpMap;
        m.bumpScale = 0.06;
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
      color: 0x5c524a,
      map: getHauntedSkinAlbedo(kind),
      bumpMap,
      bumpScale: 0.072,
      roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.14,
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
      new THREE.MeshBasicMaterial({ color: 0xffb33a }),
      new THREE.MeshBasicMaterial({ color: 0xff281c }),
    ];
    const pustuleGeo = new THREE.SphereGeometry(0.055, 8, 6);
    const ironPlateGeo = new THREE.BoxGeometry(0.24, 0.14, 0.16);
    const ironSpikeGeo = new THREE.ConeGeometry(0.028, 0.16, 6);
    const bruteIronMat = new THREE.MeshStandardMaterial({
      color: 0x26282a,
      roughness: 0.55,
      metalness: 0.78,
    });
    const cleaverBladeMat = new THREE.MeshStandardMaterial({
      color: 0x6f7478,
      roughness: 0.32,
      metalness: 0.88,
    });
    const cleaverBloodMat = new THREE.MeshStandardMaterial({
      color: 0x5c0e11,
      roughness: 0.35,
      metalness: 0.35,
    });
    const cleaverWrapMat = new THREE.MeshStandardMaterial({
      color: 0x2c221b,
      roughness: 0.88,
      metalness: 0.08,
    });
    const haloTex = getSpecialHaloTexture();

    for (let i = 0; i < total; i++) {
      const kind = sim.bot_kind(i);
      const skin = this.pickSkin(kind, i);
      const scaleMult = kind === 4 ? 1.54 : kind === 2 ? 1.32 : kind === 1 ? 0.92 : kind === 3 ? 0.97 : 1.0;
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

      // Update world matrices so Mixamo 0.01-scaled skeleton bones report true world scale
      root.updateMatrixWorld(true);
      const boneScaleVec = new THREE.Vector3(1, 1, 1);

      let pustuleMat: THREE.MeshStandardMaterial | null = null;
      let specialHalo: THREE.Sprite | null = null;
      let specialHaloMat: THREE.SpriteMaterial | null = null;

      // Eerie Haunted eye glint inside dark corridors
      if (head) {
        head.getWorldScale(boneScaleVec);
        const headInv = 1 / Math.max(0.0005, Math.abs(boneScaleVec.y));
        const eyeMat = eyeMats[kind] ?? eyeMats[0];
        const eyeScale = headInv * (kind === 4 ? 1.65 : kind === 2 ? 1.3 : kind === 3 ? 1.15 : kind === 1 ? 0.92 : 0.72);
        for (const sx of [-0.034, 0.034]) {
          const eye = new THREE.Mesh(eyeGeo, eyeMat);
          eye.scale.setScalar(eyeScale);
          eye.position.set(sx * headInv, 0.072 * headInv, 0.105 * headInv);
          head.add(eye);
        }
        // Subject Zero barbed forged-iron restraint crown spikes
        if (kind === 4) {
          const crownRing = new THREE.Mesh(
            new THREE.TorusGeometry(0.14, 0.02, 6, 12),
            bruteIronMat
          );
          crownRing.scale.setScalar(headInv);
          crownRing.rotation.x = Math.PI / 2;
          crownRing.position.set(0, 0.16 * headInv, 0.01 * headInv);
          head.add(crownRing);
          for (let sIdx = 0; sIdx < 6; sIdx++) {
            const ang = (sIdx / 6) * Math.PI * 2;
            const cSpike = new THREE.Mesh(ironSpikeGeo, bruteIronMat);
            cSpike.scale.setScalar(headInv * 1.15);
            cSpike.position.set(Math.cos(ang) * 0.14 * headInv, 0.24 * headInv, Math.sin(ang) * 0.14 * headInv);
            cSpike.rotation.z = -Math.cos(ang) * 0.35;
            cSpike.rotation.x = Math.sin(ang) * 0.35;
            head.add(cSpike);
          }
        }
      }

      // Unmistakable Archetype Silhouettes (true world-scale compensated for Mixamo bone hierarchy):
      // - Brute (kind 2): weathered barbed-iron shoulder/dorsal restraint plates + spikes + rage halo
      // - Howler (kind 3): bioluminescent amber-crimson vocal blight pustules on shoulders/back/throat + shriek windup flare
      const anchorBone = spine1 ?? head;
      if (anchorBone && kind === 2) {
        anchorBone.getWorldScale(boneScaleVec);
        const inv = 1 / Math.max(0.0005, Math.abs(boneScaleVec.y));
        for (const side of [-1, 1]) {
          const plate = new THREE.Mesh(ironPlateGeo, bruteIronMat);
          plate.scale.setScalar(inv);
          plate.position.set(side * 0.25 * inv, 0.22 * inv, -0.02 * inv);
          plate.rotation.z = -side * 0.25;
          anchorBone.add(plate);

          const spike = new THREE.Mesh(ironSpikeGeo, bruteIronMat);
          spike.scale.setScalar(inv);
          spike.position.set(side * 0.29 * inv, 0.36 * inv, -0.04 * inv);
          spike.rotation.z = -side * 0.38;
          anchorBone.add(spike);
        }
        specialHaloMat = new THREE.SpriteMaterial({
          map: haloTex,
          color: 0xff3624,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        specialHalo = new THREE.Sprite(specialHaloMat);
        specialHalo.position.set(0, 1.95, 0);
        specialHalo.scale.set(0.85, 0.85, 1);
        specialHalo.visible = false;
        root.add(specialHalo);
      } else if (anchorBone && kind === 3) {
        anchorBone.getWorldScale(boneScaleVec);
        const inv = 1 / Math.max(0.0005, Math.abs(boneScaleVec.y));
        pustuleMat = new THREE.MeshStandardMaterial({
          color: 0xd87b22,
          emissive: new THREE.Color(0xd94f14),
          emissiveIntensity: 1.45,
          roughness: 0.34,
          metalness: 0.06,
        });
        // Clustered dorsal, neck-ridge, and throat blight pustules unmistakable from both behind & front
        const sacs: [number, number, number, number][] = [
          [0.0, 0.24, -0.14, 1.35],
          [-0.12, 0.19, -0.12, 1.05],
          [0.12, 0.20, -0.11, 1.12],
          [0.03, 0.11, -0.15, 0.92],
          [0.0, 0.23, 0.14, 1.25],
          [-0.09, 0.18, 0.11, 0.95],
        ];
        for (const [ox, oy, oz, sc] of sacs) {
          const sac = new THREE.Mesh(pustuleGeo, pustuleMat);
          sac.scale.setScalar(inv * sc);
          sac.position.set(ox * inv, oy * inv, oz * inv);
          anchorBone.add(sac);
        }
        specialHaloMat = new THREE.SpriteMaterial({
          map: haloTex,
          color: 0xffa63a,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        specialHalo = new THREE.Sprite(specialHaloMat);
        specialHalo.position.set(0, 1.48, 0);
        specialHalo.scale.set(0.68, 0.68, 1);
        root.add(specialHalo);
      } else if (anchorBone && kind === 4) {
        // SUBJECT ZERO — MORGUE WARDEN BOSS: Heavy iron restraint pauldrons + glowing arterial sternum bio-core + Surgical Bone-Cleaver
        anchorBone.getWorldScale(boneScaleVec);
        const inv = 1 / Math.max(0.0005, Math.abs(boneScaleVec.y));
        for (const side of [-1, 1]) {
          const plate = new THREE.Mesh(ironPlateGeo, bruteIronMat);
          plate.scale.set(inv * 1.45, inv * 1.35, inv * 1.35);
          plate.position.set(side * 0.34 * inv, 0.28 * inv, -0.02 * inv);
          plate.rotation.z = -side * 0.28;
          anchorBone.add(plate);

          for (const zOff of [-0.05, 0.05]) {
            const spike = new THREE.Mesh(ironSpikeGeo, bruteIronMat);
            spike.scale.setScalar(inv * 1.45);
            spike.position.set(side * 0.40 * inv, 0.46 * inv, zOff * inv);
            spike.rotation.z = -side * 0.42;
            anchorBone.add(spike);
          }
        }
        // Sternum arterial crimson bio-core weakpoint (intensifies in Phase II Overdrive)
        pustuleMat = new THREE.MeshStandardMaterial({
          color: 0xa8161a,
          emissive: new THREE.Color(0xc41c1c),
          emissiveIntensity: 1.6,
          roughness: 0.28,
          metalness: 0.12,
        });
        const coreFrame = new THREE.Mesh(
          new THREE.TorusGeometry(0.13, 0.022, 8, 16),
          bruteIronMat
        );
        coreFrame.scale.setScalar(inv);
        coreFrame.position.set(0, 0.16 * inv, 0.21 * inv);
        anchorBone.add(coreFrame);

        const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), pustuleMat);
        coreOrb.scale.setScalar(inv);
        coreOrb.position.set(0, 0.16 * inv, 0.20 * inv);
        anchorBone.add(coreOrb);

        // Composite Multi-Part Surgical Bone-Cleaver attached to right hand/forearm
        const rHand =
          findBoneBySub(model, 'righthand') ??
          findBoneBySub(model, 'rightforearm') ??
          findBoneBySub(model, 'hand_r') ??
          anchorBone;
        if (rHand) {
          rHand.getWorldScale(boneScaleVec);
          const hInv = 1 / Math.max(0.0005, Math.abs(boneScaleVec.y));
          const cleaverGroup = new THREE.Group();
          cleaverGroup.scale.setScalar(hInv);
          cleaverGroup.position.set(0, 0.08 * hInv, 0.06 * hInv);
          cleaverGroup.rotation.set(Math.PI * 0.42, 0.18, -0.12);

          const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.34, 8), cleaverWrapMat);
          cleaverGroup.add(grip);
          const guard = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.20), bruteIronMat);
          guard.position.set(0, 0.18, 0.02);
          cleaverGroup.add(guard);
          const spine = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.92, 0.055), bruteIronMat);
          spine.position.set(0, 0.64, -0.04);
          cleaverGroup.add(spine);
          const blade = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.88, 0.21), cleaverBladeMat);
          blade.position.set(0, 0.63, 0.06);
          cleaverGroup.add(blade);
          const bloodEdge = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.84, 0.06), cleaverBloodMat);
          bloodEdge.position.set(0, 0.62, 0.145);
          cleaverGroup.add(bloodEdge);

          rHand.add(cleaverGroup);
        }

        specialHaloMat = new THREE.SpriteMaterial({
          map: haloTex,
          color: 0xd92420,
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        specialHalo = new THREE.Sprite(specialHaloMat);
        specialHalo.position.set(0, 1.95, 0);
        specialHalo.scale.set(1.35, 1.35, 1);
        root.add(specialHalo);
      } else {
        // Subtle reusable stun halo for Shamblers & Stalkers when electro-stunned by an Arc Relay
        specialHaloMat = new THREE.SpriteMaterial({
          map: haloTex,
          color: 0xffe4a8,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        specialHalo = new THREE.Sprite(specialHaloMat);
        specialHalo.position.set(0, 1.35, 0);
        specialHalo.scale.set(0.75, 0.75, 1);
        specialHalo.visible = false;
        root.add(specialHalo);
      }

      const animator = new ZombieAnimator(
        model,
        skin.library,
        kind === 4 ? 2 : kind === 3 ? 0 : kind,
        i * 0.63,
        spine1,
        head
      );

      const initAlive = sim.bot_state(i) !== 4;
      root.visible = initAlive;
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
        wasAlive: initAlive,
        spawnedPool: !initAlive,
        strideAccum: 0,
        nextGroanAt: 2.5 + (i % 7) * 1.4,
        lastYaw: sim.bot_yaw(i),
        pustuleMat,
        specialHalo,
        specialHaloMat,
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
    },
    mobileFast = false,
    camFwdX = 0,
    camFwdZ = -1,
    maxShadowCasters = 2
  ): void {
    const px = sim.cam_x();
    const pz = sim.cam_z();
    const count = Math.min(this.slots.length, sim.bot_count());
    this.shadowCandidateCount = 0;
    this.frameTick = (this.frameTick + 1) & 1023;
    const maxVisibleDist = mobileFast ? 36.0 : 72.0;
    const maxVisibleDistSq = maxVisibleDist * maxVisibleDist;

    for (let i = 0; i < count; i++) {
      const s = this.slots[i];

      // Decay arterial hit-flash smoothly
      if (s.hitFlash > 0) {
        s.hitFlash = Math.max(0, s.hitFlash - dt * 9.5);
        for (const mat of s.hitMats) {
          mat.emissive.setHex(s.hitFlash > 0.01 ? 0x6a0e10 : 0x000000);
          mat.emissiveIntensity = s.hitFlash * 0.62;
        }
      } else if (s.hitMats.length > 0 && s.hitMats[0].emissiveIntensity > 0) {
        for (const mat of s.hitMats) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }

      const bx = sim.bot_x(i);
      const by = sim.bot_y(i);
      const bz = sim.bot_z(i);

      // Hide dormant ambush reserve slots parked below floor until deployed
      if (by < -5.0) {
        s.root.visible = false;
        s.wasAlive = false;
        s.spawnedPool = true;
        if (s.castingShadow) {
          s.castingShadow = false;
          for (const m of s.meshes) m.castShadow = false;
        }
        continue;
      }

      const dx = bx - px;
      const dz = bz - pz;
      const distSq = dx * dx + dz * dz;

      // Cull zombies deep inside distant opaque fog BEFORE computing sqrt (36m mobile Fast, 72m desktop)
      if (distSq > maxVisibleDistSq) {
        s.root.visible = false;
        if (s.castingShadow) {
          s.castingShadow = false;
          for (const m of s.meshes) m.castShadow = false;
        }
        continue;
      }
      const dist = Math.sqrt(distSq);
      s.root.visible = true;
      if (!mobileFast && maxShadowCasters > 0 && distSq <= 16.0 * 16.0) {
        const idx = this.shadowCandidateCount++;
        if (idx < this.shadowCandidates.length) {
          this.shadowCandidates[idx].slot = s;
          this.shadowCandidates[idx].distSq = distSq;
        } else {
          this.shadowCandidates.push({ slot: s, distSq });
        }
      } else if (s.castingShadow) {
        s.castingShadow = false;
        for (const m of s.meshes) m.castShadow = false;
      }

      const yaw = sim.bot_yaw(i);
      const state = sim.bot_state(i);
      const speed = sim.bot_move_speed(i);
      const deathProg = sim.bot_death_progress(i);
      const crippled = sim.bot_crippled(i);
      const specialPhase = sim.bot_special_phase?.(i) ?? 0;
      const alive = state !== 4;
      s.lastYaw = yaw;

      // Fast path for fully settled corpses (deathProg >= 1): no skeletal update or redundant transforms
      if (!alive && !s.wasAlive && deathProg >= 0.995) {
        if (s.specialHalo && s.specialHalo.visible) s.specialHalo.visible = false;
        continue;
      }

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

      // Distance + frustum-aware animation LOD (slash skeletal CPU skinning cost when behind camera or far)
      const behindCam = distSq > 25 && dx * camFwdX + dz * camFwdZ < -0.25 * dist;
      const animStride = behindCam
        ? mobileFast
          ? 6
          : 4
        : mobileFast
          ? dist <= 13.0
            ? 1
            : dist <= 23.0
              ? 2
              : 4
          : dist <= 24.0
            ? 1
            : dist <= 38.0
              ? 2
              : 4;
      if (animStride === 1 || (this.frameTick + i) % animStride === 0) {
        const animOut = s.animator.update(dt * animStride, speed, alive, crippled);
        s.root.rotation.y = yaw + animOut.deathYawOffset;
      } else {
        s.root.rotation.y = yaw;
      }
      s.model.rotation.set(0, 0, 0);
      s.model.position.set(0, 0, 0);

      // Archetype Special Visual Telegraphs (Electro-Stun 2x Crit, Subject Zero Phase II Overdrive, Howler shriek, Brute rage)
      if (alive && specialPhase === 6) {
        // High-Voltage Arc Relay Electro-Stun: rapid spasm jitter + blazing tungsten-amber/white arc flash!
        const jitterX = Math.sin(elapsedSec * 72.0 + i * 3.1) * 0.055;
        const jitterZ = Math.cos(elapsedSec * 65.0 + i * 2.3) * 0.055;
        s.model.position.set(jitterX, 0, jitterZ);
        s.model.rotation.x = 0.24;
        if (s.specialHalo && s.specialHaloMat) {
          const arcPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 36.0);
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(arcPulse > 0.5 ? 0xfff0c2 : 0xc98a3b);
          s.specialHaloMat.opacity = 0.62 + arcPulse * 0.34;
          const sc = (s.kind === 4 ? 1.85 : 1.1) + arcPulse * 0.35;
          s.specialHalo.scale.set(sc, sc, 1);
        }
        for (const mat of s.hitMats) {
          mat.emissive.setHex(0xc98a3b);
          mat.emissiveIntensity = 0.34 + 0.28 * Math.sin(elapsedSec * 42.0);
        }
      } else if (s.kind === 4 && s.pustuleMat && s.specialHalo && s.specialHaloMat) {
        if (!alive) {
          s.pustuleMat.emissiveIntensity = 0.06;
          s.specialHalo.visible = false;
        } else {
          const enraged = sim.boss_enraged?.() ?? false;
          const speedMult = enraged ? 16.0 : 4.2;
          const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * speedMult);
          s.pustuleMat.emissive.setHex(enraged ? 0xff2818 : 0xb81c1e);
          s.pustuleMat.emissiveIntensity = enraged ? 2.4 + pulse * 1.9 : 1.15 + pulse * 0.65;
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(specialPhase === 3 ? 0xc98a3b : enraged ? 0xff3020 : 0xa8161a);
          s.specialHaloMat.opacity = enraged ? 0.58 + pulse * 0.34 : 0.28 + pulse * 0.16;
          const sc = (enraged ? 1.65 : 1.15) + pulse * 0.32;
          s.specialHalo.scale.set(sc, sc, 1);
          if (specialPhase === 2) {
            s.model.rotation.x = 0.26;
          } else if (specialPhase === 3) {
            s.model.rotation.x = 0.34;
          }
        }
      } else if (s.kind === 3 && s.pustuleMat && s.specialHalo && s.specialHaloMat) {
        if (!alive) {
          s.pustuleMat.emissiveIntensity = 0.08;
          s.specialHalo.visible = false;
        } else if (specialPhase === 4) {
          // Howler Shriek Windup: blazing amber-crimson throat flare (headshot interrupt cue!)
          const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 28.0);
          s.pustuleMat.emissive.setHex(0xff5218);
          s.pustuleMat.emissiveIntensity = 2.4 + pulse * 1.8;
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(0xff5e22);
          s.specialHaloMat.opacity = 0.72 + pulse * 0.28;
          const sc = 1.15 + pulse * 0.55;
          s.specialHalo.scale.set(sc, sc, 1);
        } else {
          const idlePulse = 0.5 + 0.5 * Math.sin(elapsedSec * 3.4 + i);
          s.pustuleMat.emissive.setHex(0xc95218);
          s.pustuleMat.emissiveIntensity = 0.85 + idlePulse * 0.55;
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(0xffa63a);
          s.specialHaloMat.opacity = 0.24 + idlePulse * 0.16;
          const sc = 0.54 + idlePulse * 0.12;
          s.specialHalo.scale.set(sc, sc, 1);
        }
      } else if (s.kind === 2 && s.specialHalo && s.specialHaloMat) {
        if (!alive || specialPhase === 0) {
          s.specialHalo.visible = false;
        } else if (specialPhase === 1 || specialPhase === 2) {
          // Brute Charge Windup / Bull-Rush rage glow
          const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 22.0);
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(0xd62420);
          s.specialHaloMat.opacity = 0.55 + pulse * 0.35;
          const sc = specialPhase === 2 ? 1.25 : 0.95 + pulse * 0.3;
          s.specialHalo.scale.set(sc, sc, 1);
          if (specialPhase === 2) {
            // Lean forward aggressively during bull-rush
            s.model.rotation.x = 0.24;
          }
        } else if (specialPhase === 3) {
          // Brute Wall-Stunned: hunched vulnerable window (amber shimmer)
          const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 12.0);
          s.specialHalo.visible = true;
          s.specialHaloMat.color.setHex(0xc98a3b);
          s.specialHaloMat.opacity = 0.45 + pulse * 0.25;
          s.specialHalo.scale.set(0.95, 0.95, 1);
          s.model.rotation.x = 0.32;
        }
      } else if (s.specialHalo) {
        s.specialHalo.visible = false;
      }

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

    // Keep at most maxShadowCasters nearest zombies within 16m casting skinned shadows (0 on Fast, 2 High, 4 Photoreal)
    const candCount = this.shadowCandidateCount;
    for (let i = 0; i < candCount; i++) {
      let best = i;
      for (let j = i + 1; j < candCount; j++) {
        if (this.shadowCandidates[j].distSq < this.shadowCandidates[best].distSq) best = j;
      }
      if (best !== i) {
        const tmpSlot = this.shadowCandidates[i].slot;
        const tmpDist = this.shadowCandidates[i].distSq;
        this.shadowCandidates[i].slot = this.shadowCandidates[best].slot;
        this.shadowCandidates[i].distSq = this.shadowCandidates[best].distSq;
        this.shadowCandidates[best].slot = tmpSlot;
        this.shadowCandidates[best].distSq = tmpDist;
      }
      const wantShadow = i < maxShadowCasters;
      const s = this.shadowCandidates[i].slot;
      if (s.castingShadow !== wantShadow) {
        s.castingShadow = wantShadow;
        for (const m of s.meshes) m.castShadow = wantShadow;
      }
    }
  }
}
