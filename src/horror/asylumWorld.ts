import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';
import { BloodFxManager } from './bloodFx.ts';

export interface ZoneVolume {
  name: string;
  group: THREE.Group;
  centerX: number;
  centerZ: number;
  radius: number;
}

export interface PointLightAnchor {
  x: number;
  y: number;
  z: number;
  color: number;
  baseIntensity: number;
  distance: number;
  flicker: boolean;
  requiresBreaker?: 'A' | 'B' | 'C';
}

export interface AsylumWorldHandle {
  morgueDoorColliderId: number;
  barrelSpawns: [number, number, number][];
  spawnEnemies: (sim: SimEngineHandle) => void;
  setWarmupVisible: (visible: boolean) => void;
  triggerPowerSurge: () => void;
  triggerBlackout: (durationSec: number) => void;
  setExtractionAlert: (active: boolean) => void;
  update: (
    dt: number,
    elapsed: number,
    camPos: THREE.Vector3,
    breakers: { a: boolean; b: boolean; c: boolean },
    morgueDoorOpen: boolean,
    mobileFast?: boolean,
    allowOverheadShadows?: boolean,
    permanentBlackout?: boolean,
    holdoutDoorProgress?: number
  ) => void;
  getZoneName: (x: number, z: number) => string;
}

const POOL_LIGHT_COUNT = 3;

function ensureAoUv1(geo: THREE.BufferGeometry): void {
  if (geo.attributes.uv && !geo.attributes.uv1) {
    geo.setAttribute('uv1', geo.attributes.uv);
  }
}

/**
 * Creates a BoxGeometry with world-space UVs scaled per face in meters
 * and uv1 copied from uv so Three.js 0.187 renders baked PolyHaven AO maps.
 */
function createTiledBox(sx: number, sy: number, sz: number, tileMeters = 2.6): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const uv = geo.attributes.uv;
  const dims: [number, number][] = [
    [sz, sy], // +X
    [sz, sy], // -X
    [sx, sz], // +Y
    [sx, sz], // -Y
    [sx, sy], // +Z
    [sx, sy], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [w, h] = dims[f];
    const rx = Math.max(0.2, w / tileMeters);
    const ry = Math.max(0.2, h / tileMeters);
    for (let v = 0; v < 4; v++) {
      const idx = f * 4 + v;
      uv.setXY(idx, uv.getX(idx) * rx, uv.getY(idx) * ry);
    }
  }
  uv.needsUpdate = true;
  ensureAoUv1(geo);
  return geo;
}

function buildBoxMesh(
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  castShadow = true,
  receiveShadow = true,
  tileMeters = 2.6
): THREE.Mesh {
  const m = new THREE.Mesh(createTiledBox(sx, sy, sz, tileMeters), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  m.userData.mergeable = true;
  m.updateMatrix();
  m.matrixAutoUpdate = false;
  return m;
}

/**
 * Merges direct child architectural BoxGeometry meshes inside a group by (material, castShadow),
 * slashing ~150+ static wall/facade/cornice draw calls down to ~16 batched meshes.
 */
function mergeStaticBoxMeshes(group: THREE.Group): void {
  const buckets = new Map<
    string,
    { mat: THREE.Material; castShadow: boolean; receiveShadow: boolean; meshes: THREE.Mesh[] }
  >();
  for (const child of group.children) {
    if (
      child instanceof THREE.Mesh &&
      child.userData.mergeable === true &&
      !Array.isArray(child.material) &&
      child.geometry instanceof THREE.BoxGeometry
    ) {
      const key = `${child.material.uuid}_${child.castShadow ? 1 : 0}_${child.receiveShadow ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          mat: child.material,
          castShadow: child.castShadow,
          receiveShadow: child.receiveShadow,
          meshes: [],
        };
        buckets.set(key, b);
      }
      b.meshes.push(child);
    }
  }

  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) continue;
    const geos: THREE.BufferGeometry[] = [];
    for (const mesh of bucket.meshes) {
      mesh.updateMatrix();
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrix);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    ensureAoUv1(merged);
    merged.computeBoundingSphere();

    for (const mesh of bucket.meshes) {
      group.remove(mesh);
      mesh.geometry.dispose();
    }
    const batched = new THREE.Mesh(merged, bucket.mat);
    batched.castShadow = bucket.castShadow;
    batched.receiveShadow = bucket.receiveShadow;
    batched.updateMatrix();
    batched.matrixAutoUpdate = false;
    group.add(batched);
  }
}

function createDistressedSignMesh(title: string, subtitle: string, accentHex = '#8c1419'): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#18191b';
  ctx.fillRect(0, 0, 512, 160);
  // Grime & water-stain streaks
  for (let i = 0; i < 48; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(8, 7, 6, 0.35)' : 'rgba(65, 42, 24, 0.14)';
    ctx.fillRect((i * 37) % 512, (i * 19) % 140, 14 + (i % 18), 35 + (i % 60));
  }
  ctx.strokeStyle = '#6c655c';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 496, 144);
  ctx.fillStyle = accentHex;
  ctx.fillRect(14, 14, 10, 132);

  ctx.fillStyle = '#cfc8ba';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.fillText(title, 38, 72);
  ctx.fillStyle = '#9a9083';
  ctx.font = '600 21px monospace';
  ctx.fillText(subtitle, 38, 118);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.76,
    metalness: 0.18,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.72, 0.045), mat);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

function createRainTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(8, 0, 8, 64);
  grad.addColorStop(0, 'rgba(200, 218, 238, 0.0)');
  grad.addColorStop(0.5, 'rgba(205, 224, 245, 0.56)');
  grad.addColorStop(1, 'rgba(180, 204, 228, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(6, 0, 3, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createDustMoteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(235, 224, 204, 0.95)');
  g.addColorStop(0.45, 'rgba(208, 192, 166, 0.35)');
  g.addColorStop(1, 'rgba(208, 192, 166, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

let sharedHaloTex: THREE.CanvasTexture | null = null;
function getHaloTexture(): THREE.CanvasTexture {
  if (sharedHaloTex) return sharedHaloTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 235, 200, 0.55)');
  g.addColorStop(0.65, 'rgba(255, 180, 110, 0.14)');
  g.addColorStop(1, 'rgba(255, 140, 60, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sharedHaloTex = new THREE.CanvasTexture(c);
  sharedHaloTex.needsUpdate = true;
  return sharedHaloTex;
}

function addGlowHalo(
  group: THREE.Group,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  size: number,
  opacity: number
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getHaloTexture(),
    color: colorHex,
    transparent: true,
    opacity: opacity * 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(size * 0.38, size * 0.38, 1);
  group.add(sp);
  return sp;
}

function addInstancedProp(
  group: THREE.Group,
  src: THREE.Group,
  placements: Array<{ x: number; z: number; targetHeight: number; rotY: number; baseY?: number }>,
  castShadow = true
): void {
  if (placements.length === 0) return;
  src.updateMatrixWorld(true);
  const srcInvRoot = src.matrixWorld.clone().invert();
  const box = new THREE.Box3().setFromObject(src);
  const size = new THREE.Vector3();
  box.getSize(size);
  const srcH = Math.max(size.y, 0.01);
  const baseMinY = box.min.y;

  const parentMat = new THREE.Matrix4();
  const posVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const finalMat = new THREE.Matrix4();

  src.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const localMat = srcInvRoot.clone().multiply(obj.matrixWorld);
    const inst = new THREE.InstancedMesh(obj.geometry, obj.material, placements.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = obj.receiveShadow;
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      const s = p.targetHeight / srcH;
      const y = (p.baseY ?? 0) - baseMinY * s;
      posVec.set(p.x, y, p.z);
      quat.setFromAxisAngle(yAxis, p.rotY);
      scaleVec.set(s, s, s);
      parentMat.compose(posVec, quat, scaleVec);
      finalMat.multiplyMatrices(parentMat, localMat);
      inst.setMatrixAt(i, finalMat);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.updateMatrix();
    inst.matrixAutoUpdate = false;
    group.add(inst);
  });
}

function fitPropToGround(
  src: THREE.Group,
  targetHeight: number,
  x: number,
  z: number,
  rotY = 0,
  baseY = 0,
  castShadow = true
): THREE.Group {
  const clone = src.clone();
  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  box.getSize(size);
  const scale = targetHeight / Math.max(size.y, 0.01);
  clone.scale.multiplyScalar(scale);
  clone.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(clone);
  clone.position.set(x, baseY - scaledBox.min.y, z);
  clone.rotation.y = rotY;
  if (!castShadow) {
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
  }
  return clone;
}

function fitPropByMaxDim(
  src: THREE.Group,
  targetMaxDim: number,
  x: number,
  z: number,
  rotY = 0,
  baseY = 0,
  castShadow = true
): THREE.Group {
  const clone = src.clone();
  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 0.01);
  const scale = targetMaxDim / maxDim;
  clone.scale.multiplyScalar(scale);
  clone.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(clone);
  clone.position.set(x, baseY - scaledBox.min.y, z);
  clone.rotation.y = rotY;
  if (!castShadow) {
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
  }
  return clone;
}

export async function buildAsylumWorld(
  scene: THREE.Scene,
  sim: SimEngineHandle,
  assets: AssetStore,
  bloodFx: BloodFxManager,
  isMobileGpu = false
): Promise<AsylumWorldHandle> {
  sim.clear_colliders();
  sim.clear_barrels();

  // Keep moonlit HDRI strictly for subtle wet speculars; oppressive dead-of-night fog & sky
  const hdr = await assets.loadHdri('/assets/hdri/courtyard_night_1k.hdr');
  scene.environment = hdr;
  scene.environmentIntensity = 0.11;
  scene.background = new THREE.Color(0x030507);
  const nightFog = new THREE.FogExp2(0x040609, 0.022);
  scene.fog = nightFog;

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDir;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 horizon = vec3(0.012, 0.017, 0.025);
        vec3 zenith = vec3(0.003, 0.005, 0.009);
        vec3 col = mix(horizon, zenith, pow(h, 0.62));
        vec2 cloudUv = d.xz / (d.y + 0.18) * 1.4 + vec2(uTime * 0.008, uTime * 0.004);
        float c = noise(cloudUv * 1.8) * 0.65 + noise(cloudUv * 4.1) * 0.35;
        float cloudBand = smoothstep(0.04, 0.45, h) * smoothstep(0.35, 0.85, c);
        col = mix(col, vec3(0.026, 0.036, 0.052), cloudBand * 0.42);
        vec3 moonDir = normalize(vec3(-0.48, 0.58, 0.65));
        float mDot = max(0.0, dot(d, moonDir));
        col += vec3(0.28, 0.36, 0.48) * pow(mDot, 28.0) * 0.14;
        col += vec3(0.58, 0.65, 0.74) * smoothstep(0.9984, 0.9995, mDot) * 0.55;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(88, 24, 16), skyMat);
  skyDome.renderOrder = -1;
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // Faint cold moonlit rim (just enough to silhouette rooftops & iron gates outdoors; fades out indoors)
  const moonLight = new THREE.DirectionalLight(0x5c7596, 0.24);
  moonLight.position.set(-32, 46, 38);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(isMobileGpu ? 512 : 1024, isMobileGpu ? 512 : 1024);
  moonLight.shadow.camera.near = 4;
  moonLight.shadow.camera.far = 165;
  const dCam = 38;
  moonLight.shadow.camera.left = -dCam;
  moonLight.shadow.camera.right = dCam;
  moonLight.shadow.camera.top = dCam;
  moonLight.shadow.camera.bottom = -dCam;
  moonLight.shadow.bias = -0.0004;
  moonLight.shadow.normalBias = 0.04;
  moonLight.shadow.autoUpdate = false;
  moonLight.shadow.needsUpdate = true;
  scene.add(moonLight);
  scene.add(moonLight.target);

  const hemi = new THREE.HemisphereLight(0x3a526e, 0x12151a, 0.36);
  scene.add(hemi);

  // PBR surface materials with Evil Within wet grime contrast, deep normal relief, and active uv1 AO
  const [
    wetCobbleMat,
    linoleumMat,
    peelingWallMat,
    dirtyTileMat,
    darkBrickMat,
    ceilMat,
    darkSteelMat,
    stoneTrimMat,
  ] = await Promise.all([
    assets.createWetCobbleMaterial(36, 36),
    assets.createWetInteriorFloorMaterial('old_linoleum_flooring_01', 26, 14, {
      color: 0x7c7468,
      normalScale: 1.9,
      aoIntensity: 1.35,
    }),
    assets.loadPbrMaterial('peeling_painted_wall', 1, 1, {
      color: 0x7d756b,
      roughness: 0.9,
      metalness: 0.0,
      normalScale: 2.15,
      aoIntensity: 1.35,
    }),
    assets.loadPbrMaterial('dirty_tiles', 1, 1, {
      color: 0x7b7770,
      roughness: 0.52,
      metalness: 0.02,
      normalScale: 2.0,
      aoIntensity: 1.32,
    }),
    assets.loadPbrMaterial('dark_brick_wall', 1, 1, {
      color: 0x746b64,
      roughness: 0.92,
      metalness: 0.0,
      normalScale: 2.2,
      aoIntensity: 1.35,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 1, 1, {
      color: 0x45423f,
      roughness: 0.95,
      metalness: 0.0,
      normalScale: 1.35,
      aoIntensity: 1.25,
    }),
    assets.loadPbrMaterial('rusty_metal', 1, 1, {
      color: 0x4a403a,
      roughness: 0.58,
      metalness: 0.82,
      normalScale: 1.35,
      aoIntensity: 1.25,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 1, 1, {
      color: 0x5c5750,
      roughness: 0.86,
      metalness: 0.0,
      normalScale: 1.65,
      aoIntensity: 1.28,
    }),
  ]);

  const surgeryFloorMat = await assets.createWetInteriorFloorMaterial('dirty_tiles', 12, 8, {
    color: 0x7e7a72,
    normalScale: 2.05,
    aoIntensity: 1.38,
  });

  const ironFenceMat = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.55,
    metalness: 0.85,
  });
  // Grimy soot-darkened glass panes — faint dying embers rather than flat bright rectangles
  const warmWindowMat = new THREE.MeshStandardMaterial({
    color: 0x1a120b,
    emissive: 0x6b3a12,
    emissiveIntensity: 0.42,
    roughness: 0.35,
    metalness: 0.1,
  });
  const coldWindowMat = new THREE.MeshStandardMaterial({
    color: 0x0c1319,
    emissive: 0x182b38,
    emissiveIntensity: 0.32,
    roughness: 0.28,
    metalness: 0.15,
  });
  const darkWindowMat = new THREE.MeshStandardMaterial({
    color: 0x050709,
    roughness: 0.18,
    metalness: 0.12,
  });

  // Load curated horror GLBs
  const [
    ironGateSrc,
    castleDoorSrc,
    gothicStatueSrc,
    gothicBedSrc,
    gothicCabinetSrc,
    shockChairSrc,
    rockingChairSrc,
    lanternSrc,
    chandelierSrc,
    candleholdersSrc,
    coveredCarSrc,
    deadTreeSrc,
    firTreeSrc,
    barrelStoveSrc,
    handsawSrc,
    crowbarSrc,
    roadBarrierSrc,
    generatorSrc,
    pipesSrc,
    shelfSrc,
    crateSrc,
    cagedLightSrc,
    fluorescentLightSrc,
  ] = await Promise.all([
    assets.loadProp('large_iron_gate.glb'),
    assets.loadProp('large_castle_door.glb'),
    assets.loadProp('gothic_statue.glb'),
    assets.loadProp('gothic_bed.glb'),
    assets.loadProp('gothic_cabinet.glb'),
    assets.loadProp('shock_chair.glb'),
    assets.loadProp('rocking_chair.glb'),
    assets.loadProp('lantern.glb'),
    assets.loadProp('chandelier.glb'),
    assets.loadProp('candleholders.glb'),
    assets.loadProp('covered_car.glb'),
    assets.loadProp('dead_tree.glb'),
    assets.loadProp('fir_tree.glb'),
    assets.loadProp('barrel_stove.glb'),
    assets.loadProp('handsaw.glb'),
    assets.loadProp('crowbar.glb'),
    assets.loadProp('concrete_road_barrier.glb'),
    assets.loadProp('generator.glb'),
    assets.loadProp('industrial_pipes.glb'),
    assets.loadProp('industrial_shelf.glb'),
    assets.loadProp('old_military_crate.glb'),
    assets.loadProp('caged_hanging_light.glb'),
    assets.loadProp('fluorescent_light.glb'),
  ]);

  // Darken bleached tree bark so flashlight beams do not blow out trunks white
  const darkenBark = (root: THREE.Group, hex: number) => {
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.color.setHex(hex);
            m.roughness = 0.94;
            m.metalness = 0.0;
          }
        }
      }
    });
  };
  darkenBark(firTreeSrc, 0x4b423b);
  darkenBark(deadTreeSrc, 0x524840);

  // Exterior 164x164 wet rain-puddle cobblestone ground base (always rendered)
  const groundGeo = new THREE.PlaneGeometry(164, 164);
  ensureAoUv1(groundGeo);
  const groundMesh = new THREE.Mesh(groundGeo, wetCobbleMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  groundMesh.updateMatrix();
  groundMesh.matrixAutoUpdate = false;
  scene.add(groundMesh);

  // Helper to add a tiled box wall/pillar to a zone group + register physics collider
  const addWall = (
    group: THREE.Group,
    mat: THREE.Material,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    tileMeters = 2.6,
    castShadow = true
  ): number => {
    const sx = maxX - minX;
    const sy = maxY - minY;
    const sz = maxZ - minZ;
    const m = buildBoxMesh(
      mat,
      minX + sx * 0.5,
      minY + sy * 0.5,
      minZ + sz * 0.5,
      sx,
      sy,
      sz,
      castShadow,
      true,
      tileMeters
    );
    group.add(m);
    return sim.add_collider(minX, minY, minZ, maxX, maxY, maxZ);
  };

  // Visual-only architectural relief box (no collider)
  const addDecorBox = (
    group: THREE.Group,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    castShadow = true,
    tileMeters = 2.4
  ) => {
    group.add(buildBoxMesh(mat, x, y, z, sx, sy, sz, castShadow, true, tileMeters));
  };

  // Perimeter boundary walls around 160x160 estate (X, Z in [-78, 78]; shadow-casting off for perf)
  const perimeterGroup = new THREE.Group();
  scene.add(perimeterGroup);
  addWall(perimeterGroup, darkBrickMat, -79, 0, -79, 79, 5.5, -77.5, 3.2, false);
  addWall(perimeterGroup, darkBrickMat, -79, 0, 77.5, 79, 5.5, 79, 3.2, false);
  addWall(perimeterGroup, darkBrickMat, -79, 0, -77.5, -77.5, 5.5, 77.5, 3.2, false);
  addWall(perimeterGroup, darkBrickMat, 77.5, 0, -77.5, 79, 5.5, 77.5, 3.2, false);

  // Create 6 Zone Groups
  const zones: ZoneVolume[] = [
    { name: 'ARRIVAL ROAD', group: new THREE.Group(), centerX: 0, centerZ: 58, radius: 34 },
    { name: 'COURTYARD SQUARE', group: new THREE.Group(), centerX: 0, centerZ: 20, radius: 34 },
    { name: 'ST. JUDE FOYER', group: new THREE.Group(), centerX: 0, centerZ: -14, radius: 32 },
    { name: 'ISOLATION WARD B', group: new THREE.Group(), centerX: 38, centerZ: -12, radius: 36 },
    { name: 'SURGERY WING', group: new THREE.Group(), centerX: -38, centerZ: -12, radius: 36 },
    { name: 'NORTH MORGUE & GENYARD', group: new THREE.Group(), centerX: 0, centerZ: -52, radius: 38 },
  ];
  for (const z of zones) scene.add(z.group);

  const [zArrival, zCourtyard, zFoyer, zWardB, zSurgery, zMorgue] = zones.map((z) => z.group);

  // Light anchors dynamically allocated to the 6 nearest pooled PointLights
  const lightAnchors: PointLightAnchor[] = [];
  const flickeringHalos: { sprite: THREE.Sprite; baseOpacity: number; phase: number }[] = [];

  // ============================================================================
  // ZONE 1: ARRIVAL ROAD & GOTHIC IRON GATE (z = 36 .. 76)
  // ============================================================================
  // Low brick plinths + wrought-iron spear fence so players see the lantern-lit courtyard beyond
  addWall(zArrival, darkBrickMat, -32, 0, 45.4, -3.6, 1.35, 46.8, 2.2);
  addWall(zArrival, darkBrickMat, 3.6, 0, 45.4, 32, 1.35, 46.8, 2.2);
  // Invisible upper fence colliders so players cannot vault through the iron bars
  sim.add_collider(-32, 1.35, 45.6, -3.6, 4.4, 46.6);
  sim.add_collider(3.6, 1.35, 45.6, 32, 4.4, 46.6);

  // Stone gatehouse piers + coping caps framing 7.2m driveway opening
  for (const px of [-3.9, 3.9, -18.0, 18.0]) {
    addDecorBox(zArrival, stoneTrimMat, px, 2.2, 46.1, 1.35, 4.4, 1.55, true, 1.8);
    addDecorBox(zArrival, stoneTrimMat, px, 4.5, 46.1, 1.65, 0.35, 1.85, true, 1.8);
  }

  // Instanced wrought-iron spear bars & rails on left and right plinths
  const spearXs: number[] = [];
  for (let x = -31.5; x <= -4.8; x += 0.48) spearXs.push(x);
  for (let x = 4.8; x <= 31.5; x += 0.48) spearXs.push(x);
  const spearGeo = new THREE.CylinderGeometry(0.025, 0.028, 2.85, 6);
  const spearInst = new THREE.InstancedMesh(spearGeo, ironFenceMat, spearXs.length);
  const dummy = new THREE.Object3D();
  spearXs.forEach((sx, idx) => {
    dummy.position.set(sx, 2.75, 46.1);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spearInst.setMatrixAt(idx, dummy.matrix);
  });
  spearInst.instanceMatrix.needsUpdate = true;
  zArrival.add(spearInst);
  addDecorBox(zArrival, ironFenceMat, -18.0, 3.85, 46.1, 27.6, 0.09, 0.09, false);
  addDecorBox(zArrival, ironFenceMat, 18.0, 3.85, 46.1, 27.6, 0.09, 0.09, false);

  // Ajar iron gate wings swung wide open along driveway (instanced)
  addInstancedProp(
    zArrival,
    ironGateSrc,
    [
      { x: -3.3, z: 46.1, targetHeight: 3.9, rotY: 0.42 },
      { x: 3.3, z: 46.1, targetHeight: 3.9, rotY: Math.PI - 0.36 },
    ],
    true
  );

  // Stone arrival driveway curbs (x = +/-5.0, z = 47..74)
  addDecorBox(zArrival, stoneTrimMat, -5.0, 0.14, 60.5, 0.45, 0.28, 27.0, false, 2.4);
  addDecorBox(zArrival, stoneTrimMat, 5.0, 0.14, 60.5, 0.45, 0.28, 27.0, false, 2.4);

  // Guard booth right of iron gate
  addWall(zArrival, darkBrickMat, 4.8, 0, 39.2, 9.4, 3.2, 44.2, 2.2);
  addWall(zArrival, ceilMat, 4.5, 3.2, 38.9, 9.7, 3.55, 44.5, 2.4);
  addDecorBox(zArrival, warmWindowMat, 4.74, 1.85, 41.8, 0.08, 1.05, 1.9, false);

  // Covered patrol car + crimson emergency flare pulsing onto wet rain puddles
  const carProp = fitPropToGround(coveredCarSrc, 1.55, -5.8, 56.0, 0.42);
  zArrival.add(carProp);
  sim.add_collider(-7.4, 0, 53.8, -4.2, 1.6, 58.4);

  const flareHalo = addGlowHalo(zArrival, -4.1, 0.35, 57.6, 0xff3224, 2.8, 0.72);
  flickeringHalos.push({ sprite: flareHalo, baseOpacity: 0.72, phase: 0.4 });
  const flareTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff5a42 })
  );
  flareTip.position.set(-4.1, 0.12, 57.6);
  zArrival.add(flareTip);

  const arrivalBarriers: [number, number, number][] = [
    [-2.5, 51.0, 0.2],
    [4.4, 52.5, -0.35],
    [-4.8, 69.0, 0.1],
    [4.8, 69.0, -0.1],
  ];
  addInstancedProp(
    zArrival,
    roadBarrierSrc,
    arrivalBarriers.map(([bx, bz, ry]) => ({ x: bx, z: bz, targetHeight: 1.05, rotY: ry })),
    true
  );
  for (const [bx, bz] of arrivalBarriers) {
    sim.add_collider(bx - 1.0, 0, bz - 0.5, bx + 1.0, 1.05, bz + 0.5);
  }

  // Gatehouse lanterns with warm glowing flame cores + halos (instanced)
  addInstancedProp(
    zArrival,
    lanternSrc,
    [
      { x: -3.9, z: 46.1, targetHeight: 0.68, rotY: 0, baseY: 4.68 },
      { x: 3.9, z: 46.1, targetHeight: 0.68, rotY: 0, baseY: 4.68 },
    ],
    false
  );
  for (const lx of [-3.9, 3.9]) {
    const h = addGlowHalo(zArrival, lx, 4.98, 46.1, 0xffa84c, 3.4, 0.78);
    flickeringHalos.push({ sprite: h, baseOpacity: 0.78, phase: lx });
  }
  const guardHalo = addGlowHalo(zArrival, 4.1, 2.75, 42.5, 0xffa84c, 2.4, 0.55);
  flickeringHalos.push({ sprite: guardHalo, baseOpacity: 0.55, phase: 2.1 });

  lightAnchors.push(
    { x: -4.1, y: 0.6, z: 57.6, color: 0xd9261c, baseIntensity: 13, distance: 12, flicker: true },
    { x: 3.9, y: 4.8, z: 45.6, color: 0xd47d32, baseIntensity: 18, distance: 15, flicker: true },
    { x: -3.9, y: 4.8, z: 45.6, color: 0xd47d32, baseIntensity: 16, distance: 14, flicker: true },
    { x: 3.8, y: 2.6, z: 42.5, color: 0xc97e38, baseIntensity: 9, distance: 10, flicker: false },
    { x: 0, y: 3.2, z: 72.5, color: 0x3b9662, baseIntensity: 18, distance: 16, flicker: false, requiresBreaker: 'C' }
  );

  // Upright dead horror trees framing the driveway cleanly outside +/- 11.5m sightlines (instanced)
  addInstancedProp(
    zArrival,
    firTreeSrc,
    [
      [-12.5, 65, 7.6],
      [12.5, 63, 7.2],
      [-14.5, 53, 8.2],
      [15.0, 52, 7.4],
      [-21.0, 60, 8.8],
      [21.0, 58, 8.0],
      [-13.0, 72, 7.0],
      [13.0, 72, 7.4],
    ].map(([tx, tz, tall]) => ({ x: tx, z: tz, targetHeight: tall, rotY: tx * 0.4 })),
    true
  );
  // Fallen twisted log well off the road on left verge
  zArrival.add(fitPropByMaxDim(deadTreeSrc, 5.2, -16.5, 56.0, 0.85, 0, false));

  // ============================================================================
  // ZONE 2: COURTYARD SQUARE & BARREL STOVES (z = 2 .. 45)
  // ============================================================================
  // Gothic weeping statue fountain centerpiece at (0, 0, 22)
  addWall(zCourtyard, darkBrickMat, -2.1, 0, 19.9, 2.1, 1.15, 24.1, 1.8);
  addDecorBox(zCourtyard, stoneTrimMat, 0, 1.18, 22.0, 4.45, 0.22, 4.45, true, 1.8);
  zCourtyard.add(fitPropToGround(gothicStatueSrc, 3.6, 0, 22.0, 0, 1.29));
  bloodFx.placeStaticPool(0, 19.2, 1.85);
  bloodFx.placeBloodTrail(0, 18.8, 0.2, 12.2, 5);

  // Smoking burning barrel stoves + fire halos for dramatic rim shadows (instanced)
  const stoveSpecs: [number, number, number][] = [
    [-9.5, 25.5, 0.4],
    [10.2, 19.0, -0.5],
  ];
  addInstancedProp(
    zCourtyard,
    barrelStoveSrc,
    stoveSpecs.map(([bx, bz, ry]) => ({ x: bx, z: bz, targetHeight: 1.15, rotY: ry })),
    true
  );
  for (const [bx, bz] of stoveSpecs) {
    sim.add_collider(bx - 0.6, 0, bz - 0.6, bx + 0.6, 1.15, bz + 0.6);
    const fireHalo = addGlowHalo(zCourtyard, bx, 1.28, bz, 0xff7b29, 2.8, 0.72);
    flickeringHalos.push({ sprite: fireHalo, baseOpacity: 0.72, phase: bx });
  }
  addInstancedProp(
    zCourtyard,
    crateSrc,
    [
      { x: 6.8, z: 29.0, targetHeight: 1.1, rotY: 0.2 },
      { x: -7.2, z: 15.0, targetHeight: 1.1, rotY: -0.3 },
    ],
    true
  );
  sim.add_collider(6.0, 0, 28.2, 7.6, 1.1, 29.8);
  sim.add_collider(-8.0, 0, 14.2, -6.4, 1.1, 15.8);

  lightAnchors.push(
    { x: -9.5, y: 1.7, z: 25.5, color: 0xd95f1e, baseIntensity: 14, distance: 12, flicker: true },
    { x: 10.2, y: 1.7, z: 19.0, color: 0xd96622, baseIntensity: 13, distance: 11, flicker: true }
  );

  addInstancedProp(
    zCourtyard,
    firTreeSrc,
    [
      [-18, 35, 8.4],
      [18, 34, 8.0],
      [-22, 16, 7.8],
      [22, 15, 8.2],
    ].map(([tx, tz, tall]) => ({ x: tx, z: tz, targetHeight: tall, rotY: tx * 0.7 })),
    false
  );
  zCourtyard.add(fitPropByMaxDim(deadTreeSrc, 5.4, 16.5, 29.0, -0.6, 0, false));

  // ============================================================================
  // ZONE 3: ST. JUDE FOYER / MAIN ATRIUM & TWO-STORY GOTHIC FACADE (z = 2 .. -28)
  // ============================================================================
  // Disjoint Foyer + Ward B floor slab (x in [-16, 56], z in [-28, 2]) raised 24mm above cobble (zero overlap with Surgery/Morgue)
  const interiorFloorGeo = new THREE.PlaneGeometry(72, 30);
  ensureAoUv1(interiorFloorGeo);
  const interiorFloor = new THREE.Mesh(interiorFloorGeo, linoleumMat);
  interiorFloor.rotation.x = -Math.PI / 2;
  interiorFloor.position.set(20, 0.024, -13);
  interiorFloor.receiveShadow = true;
  interiorFloor.updateMatrix();
  interiorFloor.matrixAutoUpdate = false;
  zFoyer.add(interiorFloor);

  // Exterior South Asylum Front Facade along z = 2 (4.8m center grand entrance at x in [-2.4, 2.4])
  addWall(zFoyer, darkBrickMat, -56, 0, 1.5, -2.4, 5.2, 2.7, 2.6);
  addWall(zFoyer, darkBrickMat, 2.4, 0, 1.5, 56, 5.2, 2.7, 2.6);
  addWall(zFoyer, darkBrickMat, -2.4, 3.8, 1.5, 2.4, 5.2, 2.7, 2.6);

  // Two-Story Architectural Facade Superstructure, Cornices, Portico & Glowing Windows
  addDecorBox(zFoyer, darkBrickMat, -35, 6.1, 2.1, 42, 1.8, 1.18, false, 2.8);
  addDecorBox(zFoyer, darkBrickMat, 35, 6.1, 2.1, 42, 1.8, 1.18, false, 2.8);
  addDecorBox(zFoyer, darkBrickMat, 0, 7.4, 2.1, 28, 4.4, 1.22, false, 2.8);
  // Central gothic roofline pediment + horizontal stone cornice trims proud of z = 2.70 brick face (zero Z-fighting)
  addDecorBox(zFoyer, stoneTrimMat, 0, 10.35, 2.15, 16, 1.45, 1.48, false, 2.2);
  addDecorBox(zFoyer, stoneTrimMat, 0, 4.2, 2.82, 112, 0.3, 0.22, false, 2.6);
  addDecorBox(zFoyer, stoneTrimMat, 0, 7.0, 2.82, 112, 0.32, 0.22, false, 2.6);
  addDecorBox(zFoyer, stoneTrimMat, 0, 9.6, 2.82, 28.5, 0.36, 0.26, false, 2.4);

  // Entrance portico columns & overhang canopy
  addDecorBox(zFoyer, stoneTrimMat, -3.1, 2.2, 3.3, 0.72, 4.4, 0.72, true, 1.8);
  addDecorBox(zFoyer, stoneTrimMat, 3.1, 2.2, 3.3, 0.72, 4.4, 0.72, true, 1.8);
  addDecorBox(zFoyer, stoneTrimMat, 0, 4.48, 3.35, 7.4, 0.42, 1.45, true, 2.2);
  zFoyer.add(fitPropToGround(cagedLightSrc, 0.55, 0, 3.3, 0, 3.65, false));
  const porchHalo = addGlowHalo(zFoyer, 0, 3.85, 3.3, 0xffaa4d, 3.2, 0.65);
  flickeringHalos.push({ sprite: porchHalo, baseOpacity: 0.65, phase: 1.7 });

  // Vertical stone pilasters & glowing/darkened gothic windows cleanly proud of z = 2.70
  for (let px = -52; px <= 52; px += 8) {
    if (Math.abs(px) < 4) continue;
    addDecorBox(zFoyer, stoneTrimMat, px, 3.5, 2.82, 0.65, 6.9, 0.2, false, 2.0);
  }
  const winXs = [-48, -40, -32, -24, -18, -10, -6, 6, 10, 18, 24, 32, 40, 48];
  winXs.forEach((wx, idx) => {
    const isUpper = Math.abs(wx) <= 12;
    const wY = isUpper ? 6.0 : 2.55;
    const mat =
      idx % 5 === 1 ? warmWindowMat : idx % 4 === 2 ? coldWindowMat : darkWindowMat;
    addDecorBox(zFoyer, stoneTrimMat, wx, wY, 2.78, 1.85, 2.2, 0.12, false, 1.6);
    addDecorBox(zFoyer, mat, wx, wY, 2.86, 1.45, 1.85, 0.04, false, 1.6);
    if (Math.abs(wx) <= 12) {
      addDecorBox(zFoyer, stoneTrimMat, wx, 2.55, 2.78, 1.85, 2.2, 0.12, false, 1.6);
      addDecorBox(
        zFoyer,
        idx % 2 === 0 ? warmWindowMat : darkWindowMat,
        wx,
        2.55,
        2.86,
        1.45,
        1.85,
        0.04,
        false,
        1.6
      );
    }
  });

  // Foyer ceiling raised 2cm above 4.20m partition tops (zero top-face Z-fighting)
  addWall(zFoyer, ceilMat, -16, 4.22, -27.4, 16, 4.52, 1.5, 3.0, false);

  // Divider wall between Foyer and Ward B (x = 16): wide 4.2m hallway opening at z in [-14, -9.8]
  // Trimmed to minZ = -27.4 so zero overlap with North Wall [-28.6, -27.4]
  addWall(zFoyer, peelingWallMat, 15.6, 0, -27.4, 16.4, 4.2, -14.0, 2.5);
  addWall(zFoyer, peelingWallMat, 15.6, 0, -9.8, 16.4, 4.2, 1.5, 2.5);

  // Divider wall between Foyer and Surgery Wing (x = -16): wide 4.2m hallway opening at z in [-14, -9.8]
  addWall(zFoyer, peelingWallMat, -16.4, 0, -27.4, -15.6, 4.2, -14.0, 2.5);
  addWall(zFoyer, peelingWallMat, -16.4, 0, -9.8, -15.6, 4.2, 1.5, 2.5);

  // North Wall at z = -28 separating Foyer from Locked Morgue (opening x in [-2.2, 2.2] = 4.4m wide)
  addWall(zFoyer, darkBrickMat, -56, 0, -28.6, -2.2, 4.6, -27.4, 2.6);
  addWall(zFoyer, darkBrickMat, 2.2, 0, -28.6, 56, 4.6, -27.4, 2.6);
  addWall(zFoyer, darkBrickMat, -2.2, 3.8, -28.6, 2.2, 4.6, -27.4, 2.6, false);

  // LOCKED NORTH MORGUE CASTLE DOOR at x in [-2.2, 2.2], z = -28
  const morgueDoorColliderId = sim.add_collider(-2.2, 0, -28.4, 2.2, 3.8, -27.6);
  const morgueDoorGroup = new THREE.Group();
  morgueDoorGroup.position.set(-2.2, 0, -28.05);
  const castleDoorMesh = fitPropToGround(castleDoorSrc, 3.8, 2.2, 0, 0);
  morgueDoorGroup.add(castleDoorMesh);
  zFoyer.add(morgueDoorGroup);

  // Foyer reception desk, pillars, distressed St. Jude wing signage mounted flush on solid walls beside doorways
  addWall(zFoyer, peelingWallMat, -6.5, 0, -15.5, -1.8, 1.15, -13.8, 2.0);
  const signWardB = createDistressedSignMesh('ISOLATION WARD B →', 'BREAKER CIRCUIT A // EAST WING', '#8c1419');
  signWardB.position.set(15.52, 2.65, -7.6);
  signWardB.rotation.y = -Math.PI / 2;
  zFoyer.add(signWardB);
  const signSurgery = createDistressedSignMesh('← SURGERY WING', 'BREAKER CIRCUIT B // WEST WING', '#3b6a7a');
  signSurgery.position.set(-15.52, 2.65, -7.6);
  signSurgery.rotation.y = Math.PI / 2;
  zFoyer.add(signSurgery);
  const signMorgue = createDistressedSignMesh('NORTH MORGUE', 'SEALED — RESTORE A & B', '#c98a3b');
  signMorgue.position.set(0, 4.02, -27.32);
  zFoyer.add(signMorgue);

  addInstancedProp(
    zFoyer,
    gothicCabinetSrc,
    [
      { x: -10.5, z: -3.5, targetHeight: 2.2, rotY: 0.2 },
      { x: 10.5, z: -3.5, targetHeight: 2.2, rotY: -0.3 },
    ],
    false
  );
  sim.add_collider(-11.4, 0, -4.3, -9.6, 2.2, -2.7);
  sim.add_collider(9.6, 0, -4.3, 11.4, 2.2, -2.7);
  zFoyer.add(fitPropToGround(chandelierSrc, 1.6, 0, -11.0, 0.15, 2.55, false));
  const foyerHalo = addGlowHalo(zFoyer, 0, 3.1, -11.0, 0xffa850, 3.4, 0.65);
  flickeringHalos.push({ sprite: foyerHalo, baseOpacity: 0.65, phase: 3.1 });
  bloodFx.placeStaticSmear(-4.0, 1.6, -15.55, 0, 0, 1, 1.2, 0.3);
  bloodFx.placeBloodTrail(12.5, -11.8, 2.5, -11.8, 7);

  lightAnchors.push(
    { x: 0, y: 3.5, z: 3.3, color: 0xcf7a30, baseIntensity: 13, distance: 12, flicker: true },
    { x: 0, y: 3.1, z: -11.0, color: 0xc9762e, baseIntensity: 11, distance: 13, flicker: true },
    { x: 0, y: 2.6, z: -26.0, color: 0xb0281c, baseIntensity: 9, distance: 10, flicker: false }
  );

  // ============================================================================
  // ZONE 4: EAST WING — ISOLATION WARD B (x in [16, 56], z in [-28, 2])
  // ============================================================================
  addWall(zWardB, ceilMat, 16.05, 4.22, -27.4, 55.2, 4.52, 1.5, 3.2, false);
  addWall(zWardB, darkBrickMat, 55.2, 0, -27.4, 56.5, 4.5, 1.5, 2.6);

  // Patient cell partitions along North & South sides with wide >= 3.6m doorways (no overlap with North Wall)
  addWall(zWardB, peelingWallMat, 22, 0, -18.5, 36, 4.2, -17.8, 2.5);
  addWall(zWardB, peelingWallMat, 40, 0, -18.5, 48.2, 4.2, -17.8, 2.5);
  addWall(zWardB, peelingWallMat, 30, 0, -27.4, 30.7, 4.2, -18.5, 2.5);
  addWall(zWardB, peelingWallMat, 44, 0, -27.4, 44.7, 4.2, -18.5, 2.5);

  addWall(zWardB, peelingWallMat, 22, 0, -5.2, 34, 4.2, -4.5, 2.5);
  addWall(zWardB, peelingWallMat, 38.5, 0, -5.2, 55, 4.2, -4.5, 2.5);
  addWall(zWardB, peelingWallMat, 32, 0, -4.5, 32.7, 4.2, 1.5, 2.5);

  // Isolation beds, creepy rocking chair, cabinets, grounded candelabra, hanging cage lamp
  const wardBeds: [number, number, number][] = [
    [25.5, -24.5, 0],
    [37.0, -24.5, 0.12],
    [49.5, -24.0, -0.25],
    [27.0, -1.5, Math.PI],
  ];
  addInstancedProp(
    zWardB,
    gothicBedSrc,
    wardBeds.map(([bx, bz, ry]) => ({
      x: bx,
      z: bz,
      targetHeight: 1.25,
      rotY: ry,
      baseY: 0.024,
    })),
    true
  );
  for (const [bx, bz] of wardBeds) {
    sim.add_collider(bx - 1.1, 0, bz - 0.85, bx + 1.1, 1.25, bz + 0.85);
  }
  const rockingChair = fitPropToGround(rockingChairSrc, 1.12, 42.5, -1.8, -0.75, 0.024);
  zWardB.add(rockingChair);
  zWardB.add(fitPropToGround(candleholdersSrc, 0.92, 35.4, -24.5, 0, 0.024, false));
  zWardB.add(fitPropToGround(gothicCabinetSrc, 2.2, 53.5, -13.0, -Math.PI / 2, 0.024));
  sim.add_collider(52.6, 0, -14.0, 54.4, 2.2, -12.0);
  zWardB.add(fitPropToGround(cagedLightSrc, 0.65, 34.0, -12.0, 0, 3.55, false));
  const wardHalo = addGlowHalo(zWardB, 34.0, 3.55, -12.0, 0xf2b068, 2.6, 0.58);
  flickeringHalos.push({ sprite: wardHalo, baseOpacity: 0.58, phase: 4.5 });

  // Breaker A Pedestal at (49.0, 0, -2.0)
  addWall(zWardB, darkSteelMat, 48.5, 0, -2.4, 49.5, 1.65, -1.6, 1.6);
  const breakerALed = buildBoxMesh(
    new THREE.MeshBasicMaterial({ color: 0xb82424 }),
    49.0,
    1.38,
    -2.44,
    0.16,
    0.16,
    0.06,
    false,
    false
  );
  zWardB.add(breakerALed);
  bloodFx.placeStaticPool(37.0, -22.8, 1.45);
  bloodFx.placeStaticSmear(30.72, 1.4, -22.0, 1, 0, 0, 1.1, -0.4);

  lightAnchors.push(
    { x: 49.0, y: 2.0, z: -2.0, color: 0x458c4d, baseIntensity: 10, distance: 10, flicker: false, requiresBreaker: 'A' },
    { x: 34.0, y: 3.3, z: -12.0, color: 0xb87638, baseIntensity: 11, distance: 13, flicker: true }
  );

  // ============================================================================
  // ZONE 5: WEST WING — SURGERY & HYDROTHERAPY (x in [-56, -16], z in [-28, 2])
  // ============================================================================
  addWall(zSurgery, ceilMat, -55.2, 4.22, -27.4, -16.05, 4.52, 1.5, 3.2, false);
  addWall(zSurgery, darkBrickMat, -56.5, 0, -27.4, -55.2, 4.5, 1.5, 2.6);

  // Disjoint Surgery Wing tile floor (x in [-56, -16], z in [-28, 2]) at y = 0.024
  const surgeryFloorGeo = new THREE.PlaneGeometry(40, 30);
  ensureAoUv1(surgeryFloorGeo);
  const surgeryFloor = new THREE.Mesh(surgeryFloorGeo, surgeryFloorMat);
  surgeryFloor.rotation.x = -Math.PI / 2;
  surgeryFloor.position.set(-36, 0.024, -13);
  surgeryFloor.receiveShadow = true;
  surgeryFloor.updateMatrix();
  surgeryFloor.matrixAutoUpdate = false;
  zSurgery.add(surgeryFloor);

  addWall(zSurgery, dirtyTileMat, -55, 0, -18.5, -40, 4.2, -17.8, 2.4);
  addWall(zSurgery, dirtyTileMat, -35.8, 0, -18.5, -22, 4.2, -17.8, 2.4);
  addWall(zSurgery, dirtyTileMat, -38, 0, -5.2, -22, 4.2, -4.5, 2.4);
  addWall(zSurgery, dirtyTileMat, -55, 0, -5.2, -42.5, 4.2, -4.5, 2.4);

  // Shock chair + properly grounded surgical tools + fluorescent tube fixture
  zSurgery.add(fitPropToGround(shockChairSrc, 1.38, -32.0, -23.5, 0.4, 0.024, false));
  sim.add_collider(-32.8, 0, -24.3, -31.2, 1.4, -22.7);
  zSurgery.add(fitPropToGround(gothicBedSrc, 1.22, -47.5, -23.5, -0.15, 0.024, false));
  sim.add_collider(-48.6, 0, -24.3, -46.4, 1.25, -22.7);
  zSurgery.add(fitPropByMaxDim(handsawSrc, 0.58, -47.2, -23.5, 0.7, 0.74, false));
  const crowbarProp = fitPropByMaxDim(crowbarSrc, 0.78, -28.0, -9.0, 1.1, 0.04, false);
  crowbarProp.rotation.z = Math.PI / 2;
  zSurgery.add(crowbarProp);
  zSurgery.add(fitPropToGround(shelfSrc, 2.2, -52.0, -12.0, Math.PI / 2, 0.024, false));
  sim.add_collider(-53.0, 0, -13.2, -51.0, 2.2, -10.8);
  zSurgery.add(fitPropByMaxDim(fluorescentLightSrc, 1.6, -32.0, -23.0, 0, 3.95, false));
  const surgHalo = addGlowHalo(zSurgery, -32.0, 3.7, -23.0, 0xa8d4ee, 2.8, 0.55);
  flickeringHalos.push({ sprite: surgHalo, baseOpacity: 0.55, phase: 5.9 });

  // Breaker B Pedestal at (-49.0, 0, -2.0)
  addWall(zSurgery, darkSteelMat, -49.5, 0, -2.4, -48.5, 1.65, -1.6, 1.6, false);
  const breakerBLed = buildBoxMesh(
    new THREE.MeshBasicMaterial({ color: 0xb82424 }),
    -49.0,
    1.38,
    -2.44,
    0.16,
    0.16,
    0.06,
    false,
    false
  );
  zSurgery.add(breakerBLed);
  bloodFx.placeStaticPool(-32.0, -22.0, 1.75);
  bloodFx.placeStaticSplatter(-38.0, 1.35, -17.75, 0, 0, 1, 1.35);

  lightAnchors.push(
    { x: -32.0, y: 3.3, z: -23.0, color: 0x7298b0, baseIntensity: 11, distance: 13, flicker: true },
    { x: -49.0, y: 2.0, z: -2.0, color: 0x458c4d, baseIntensity: 10, distance: 10, flicker: false, requiresBreaker: 'B' }
  );

  // ============================================================================
  // ZONE 6: NORTH MORGUE & BASEMENT GENERATOR YARD (z in [-74, -28])
  // ============================================================================
  // Disjoint Morgue floor slab (x in [-17, 17], z in [-52, -28]) at y = 0.024
  const morgueFloorGeo = new THREE.PlaneGeometry(34, 24);
  ensureAoUv1(morgueFloorGeo);
  const morgueFloor = new THREE.Mesh(morgueFloorGeo, surgeryFloorMat);
  morgueFloor.rotation.x = -Math.PI / 2;
  morgueFloor.position.set(0, 0.024, -40);
  morgueFloor.receiveShadow = true;
  morgueFloor.updateMatrix();
  morgueFloor.matrixAutoUpdate = false;
  zMorgue.add(morgueFloor);

  addWall(zMorgue, darkBrickMat, -17.5, 0, -52, -16.5, 4.5, -28.6, 2.6);
  addWall(zMorgue, darkBrickMat, 16.5, 0, -52, 17.5, 4.5, -28.6, 2.6);
  addWall(zMorgue, darkBrickMat, -17.5, 0, -52.6, -2.6, 4.5, -51.4, 2.6);
  addWall(zMorgue, darkBrickMat, 2.6, 0, -52.6, 17.5, 4.5, -51.4, 2.6);
  addWall(zMorgue, darkBrickMat, -2.6, 3.8, -52.6, 2.6, 4.5, -51.4, 2.6, false);
  addWall(zMorgue, ceilMat, -16.5, 4.22, -51.4, 16.5, 4.52, -28.6, 3.2, false);

  const morgueBeds: [number, number][] = [
    [-8.5, -39.0],
    [8.5, -39.0],
    [-8.5, -46.0],
    [8.5, -46.0],
  ];
  addInstancedProp(
    zMorgue,
    gothicBedSrc,
    morgueBeds.map(([ax, az]) => ({ x: ax, z: az, targetHeight: 1.18, rotY: 0 })),
    true
  );
  for (const [ax, az] of morgueBeds) {
    sim.add_collider(ax - 1.1, 0, az - 0.85, ax + 1.1, 1.2, az + 0.85);
  }
  zMorgue.add(fitPropToGround(candleholdersSrc, 0.8, 0, -39.0, 0.5, 0, false));
  zMorgue.add(fitPropByMaxDim(fluorescentLightSrc, 1.6, 0, -42.0, Math.PI / 2, 3.95, false));
  const morgueHalo = addGlowHalo(zMorgue, 0, 3.6, -42.0, 0xd45848, 2.8, 0.58);
  flickeringHalos.push({ sprite: morgueHalo, baseOpacity: 0.58, phase: 7.2 });
  bloodFx.placeStaticPool(0, -42.5, 2.3);
  bloodFx.placeBloodTrail(0, -43.0, 0.4, -50.5, 6);

  // North Generator Yard (z in [-75, -52])
  zMorgue.add(fitPropToGround(generatorSrc, 1.75, -4.5, -66.0, 0.3));
  sim.add_collider(-5.8, 0, -67.3, -3.2, 1.8, -64.7);
  zMorgue.add(fitPropToGround(pipesSrc, 2.2, 7.5, -66.5, 0));
  sim.add_collider(5.5, 0, -67.8, 9.5, 2.2, -65.2);
  addInstancedProp(
    zMorgue,
    firTreeSrc,
    [
      { x: -24.0, z: -64.0, targetHeight: 8.2, rotY: 1.2 },
      { x: 24.0, z: -64.0, targetHeight: 8.6, rotY: -0.8 },
    ],
    false
  );
  zMorgue.add(fitPropByMaxDim(deadTreeSrc, 5.4, -19.0, -61.0, 0.5, 0, false));

  // Breaker C Pedestal at (0, 0, -67.5)
  addWall(zMorgue, darkSteelMat, -0.6, 0, -68.0, 0.6, 1.65, -67.0, 1.6);
  const breakerCLed = buildBoxMesh(
    new THREE.MeshBasicMaterial({ color: 0xb82424 }),
    0,
    1.38,
    -66.96,
    0.16,
    0.16,
    0.06,
    false,
    false
  );
  zMorgue.add(breakerCLed);

  lightAnchors.push(
    { x: 0, y: 3.1, z: -41.0, color: 0xa82820, baseIntensity: 12, distance: 13, flicker: true },
    { x: 0, y: 2.5, z: -67.5, color: 0xb8762c, baseIntensity: 14, distance: 14, flicker: false, requiresBreaker: 'C' }
  );

  // ============================================================================
  // EVIL WITHIN ARCHITECTURAL RELIEF (INSTANCED CEILING I-BEAMS, BASEBOARDS, PILASTERS)
  // Zero extra draw calls per corridor — breaks up flat planes under grazing flashlight beams
  // ============================================================================
  const trimSpecs: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];

  // Overhead rusted steel ceiling I-beams across Foyer, Ward B, Surgery, and North Morgue
  for (const bz of [-2.0, -7.5, -13.0, -18.5, -24.0]) {
    trimSpecs.push({ x: 0, y: 4.04, z: bz, sx: 31.2, sy: 0.28, sz: 0.26 });
  }
  for (const bx of [21, 27, 33, 39, 45, 51]) {
    trimSpecs.push({ x: bx, y: 4.04, z: -11.8, sx: 0.28, sy: 0.28, sz: 13.4 });
  }
  for (const bx of [-21, -27, -33, -39, -45, -51]) {
    trimSpecs.push({ x: bx, y: 4.04, z: -11.8, sx: 0.28, sy: 0.28, sz: 13.4 });
  }
  for (const bz of [-32.0, -38.0, -44.0, -49.5]) {
    trimSpecs.push({ x: 0, y: 4.04, z: bz, sx: 33.0, sy: 0.28, sz: 0.26 });
  }

  // Heavy weathered baseboards & wainscoting chair-rails offset cleanly inward from walls (no pilaster overlap)
  for (const by of [0.13, 1.12]) {
    const h = by < 0.5 ? 0.22 : 0.08;
    // Foyer East/West walls
    trimSpecs.push({ x: 15.52, y: by, z: -20.8, sx: 0.08, sy: h, sz: 12.6 });
    trimSpecs.push({ x: 15.52, y: by, z: -4.15, sx: 0.08, sy: h, sz: 10.6 });
    trimSpecs.push({ x: -15.52, y: by, z: -20.8, sx: 0.08, sy: h, sz: 12.6 });
    trimSpecs.push({ x: -15.52, y: by, z: -4.15, sx: 0.08, sy: h, sz: 10.6 });
    // Foyer North wall flanking Morgue door
    trimSpecs.push({ x: -9.1, y: by, z: -27.32, sx: 12.4, sy: h, sz: 0.08 });
    trimSpecs.push({ x: 9.1, y: by, z: -27.32, sx: 12.4, sy: h, sz: 0.08 });
    // Ward B corridor walls
    trimSpecs.push({ x: 29.0, y: by, z: -17.72, sx: 13.4, sy: h, sz: 0.08 });
    trimSpecs.push({ x: 44.1, y: by, z: -17.72, sx: 7.6, sy: h, sz: 0.08 });
    trimSpecs.push({ x: 28.0, y: by, z: -5.28, sx: 11.4, sy: h, sz: 0.08 });
    trimSpecs.push({ x: 46.85, y: by, z: -5.28, sx: 15.8, sy: h, sz: 0.08 });
    // Surgery corridor walls
    trimSpecs.push({ x: -47.5, y: by, z: -17.72, sx: 14.4, sy: h, sz: 0.08 });
    trimSpecs.push({ x: -28.9, y: by, z: -17.72, sx: 13.2, sy: h, sz: 0.08 });
    trimSpecs.push({ x: -30.0, y: by, z: -5.28, sx: 15.4, sy: h, sz: 0.08 });
    trimSpecs.push({ x: -48.75, y: by, z: -5.28, sx: 11.8, sy: h, sz: 0.08 });
  }

  // Vertical interior iron pilasters & conduits framing doorways and corners
  for (const [px, pz] of [
    [-15.5, -14.05],
    [-15.5, -9.75],
    [15.5, -14.05],
    [15.5, -9.75],
    [-2.45, -27.3],
    [2.45, -27.3],
    [22.0, -17.72],
    [36.0, -17.72],
    [40.0, -17.72],
    [34.0, -5.28],
    [38.5, -5.28],
    [-22.0, -17.72],
    [-35.8, -17.72],
    [-40.0, -17.72],
    [-38.0, -5.28],
    [-42.5, -5.28],
  ] as [number, number][]) {
    trimSpecs.push({ x: px, y: 2.1, z: pz, sx: 0.24, sy: 4.2, sz: 0.24 });
  }

  const trimGeo = new THREE.BoxGeometry(1, 1, 1);
  ensureAoUv1(trimGeo);
  const trimInst = new THREE.InstancedMesh(trimGeo, darkSteelMat, trimSpecs.length);
  trimInst.castShadow = false;
  trimInst.receiveShadow = true;
  const trimDummy = new THREE.Object3D();
  trimSpecs.forEach((t, idx) => {
    trimDummy.position.set(t.x, t.y, t.z);
    trimDummy.rotation.set(0, 0, 0);
    trimDummy.scale.set(t.sx, t.sy, t.sz);
    trimDummy.updateMatrix();
    trimInst.setMatrixAt(idx, trimDummy.matrix);
  });
  trimInst.instanceMatrix.needsUpdate = true;
  trimInst.updateMatrix();
  trimInst.matrixAutoUpdate = false;
  scene.add(trimInst);

  // Merge static architectural boxes per group before freezing matrices (cuts ~140+ draw calls -> ~16)
  mergeStaticBoxMeshes(perimeterGroup);
  perimeterGroup.updateMatrixWorld(true);
  perimeterGroup.traverse((obj) => {
    if (obj !== perimeterGroup) obj.matrixAutoUpdate = false;
  });

  // Freeze world matrices on static zone meshes (walls, floors, pillars, static props) to avoid
  // hundreds of redundant matrixWorld recomputations per frame while keeping animated props live.
  const animatedSet = new Set<THREE.Object3D>([morgueDoorGroup, rockingChair]);
  for (const h of flickeringHalos) animatedSet.add(h.sprite);
  for (const z of zones) {
    mergeStaticBoxMeshes(z.group);
    z.group.updateMatrixWorld(true);
    z.group.traverse((obj) => {
      if (obj === z.group || animatedSet.has(obj)) return;
      // Keep children of animated parents (morgueDoorGroup / rockingChair) auto-updating
      let p = obj.parent;
      while (p) {
        if (animatedSet.has(p)) return;
        p = p.parent;
      }
      obj.matrixAutoUpdate = false;
    });
  }

  // ============================================================================
  // POOLED POINT LIGHTS (2 on Mobile GPU, 3 on Desktop; dynamically reassigned with zero allocations)
  // ============================================================================
  const poolLightCount = isMobileGpu ? 2 : POOL_LIGHT_COUNT;
  const poolLights: THREE.PointLight[] = [];
  for (let i = 0; i < poolLightCount; i++) {
    const l = new THREE.PointLight(0xff9a44, 0, 16, 1.9);
    l.position.set(0, -40, 0);
    scene.add(l);
    poolLights.push(l);
  }
  const rankedAnchors = lightAnchors.map((anchor) => ({ anchor, distSq: Infinity }));

  // ============================================================================
  // GPU VERTEX-SHADER RAIN PARTICLES (0 CPU loops & 0 GPU buffer uploads per frame)
  // ============================================================================
  const rainCount = 480;
  const rainSeeds = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainSeeds[i * 3] = Math.random() * 42.0;
    rainSeeds[i * 3 + 1] = Math.random() * 14.0;
    rainSeeds[i * 3 + 2] = Math.random() * 42.0;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainSeeds, 3));
  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uMap: { value: createRainTexture() },
      uColor: { value: new THREE.Color(0xb8cfe6) },
      uOpacity: { value: 0.36 },
      uSize: { value: 0.36 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: `
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uSize;
      uniform float uPixelRatio;
      void main() {
        float wx = mod(position.x - uTime * 1.4 - uCamPos.x + 21.0, 42.0) - 21.0 + uCamPos.x;
        float wy = mod(position.y - uTime * 16.5, 14.0);
        float wz = mod(position.z - uCamPos.z + 21.0, 42.0) - 21.0 + uCamPos.z;
        vec4 mvPos = modelViewMatrix * vec4(wx, wy, wz, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp((uSize * 320.0 * uPixelRatio) / max(-mvPos.z, 0.5), 1.0, 64.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(tex.rgb * uColor, a);
      }
    `,
  });
  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.frustumCulled = false;
  scene.add(rainPoints);

  // ============================================================================
  // GPU VERTEX-SHADER ASYLUM ASH & DUST MOTES (0 CPU loops per frame)
  // ============================================================================
  const dustCount = 240;
  const dustSeeds = new Float32Array(dustCount * 3);
  const dustPhase = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustSeeds[i * 3] = Math.random() * 20.0;
    dustSeeds[i * 3 + 1] = Math.random() * 3.6;
    dustSeeds[i * 3 + 2] = Math.random() * 20.0;
    dustPhase[i] = Math.random() * Math.PI * 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustSeeds, 3));
  dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));
  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uMap: { value: createDustMoteTexture() },
      uColor: { value: new THREE.Color(0xa8967c) },
      uOpacity: { value: 0.22 },
      uSize: { value: 0.032 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: `
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uSize;
      uniform float uPixelRatio;
      attribute float aPhase;
      void main() {
        float ox = position.x + sin(uTime * 0.35 + aPhase) * 0.75;
        float oy = 0.25 + mod(position.y + cos(uTime * 0.28 + aPhase * 1.3) * 0.45, 3.6);
        float oz = position.z + cos(uTime * 0.32 + aPhase * 0.7) * 0.75;
        float wx = mod(ox - uCamPos.x + 10.0, 20.0) - 10.0 + uCamPos.x;
        float wz = mod(oz - uCamPos.z + 10.0, 20.0) - 10.0 + uCamPos.z;
        vec4 mvPos = modelViewMatrix * vec4(wx, oy, wz, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp((uSize * 320.0 * uPixelRatio) / max(-mvPos.z, 0.35), 1.0, 20.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(tex.rgb * uColor, a);
      }
    `,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.frustumCulled = false;
  scene.add(dustPoints);

  // ============================================================================
  // EXPLOSIVE FUEL BARREL TRAPS (6 across choke points)
  // ============================================================================
  const barrelSpawns: [number, number, number][] = [
    [0.0, 0, 14.5],
    [-5.4, 0, -10.5],
    [29.5, 0, -12.5],
    [-34.0, 0, -12.5],
    [4.2, 0, -35.0],
    [-1.2, 0, -61.5],
  ];
  for (const [bx, by, bz] of barrelSpawns) {
    sim.add_barrel(bx, by, bz);
  }

  // ============================================================================
  // INFECTED ENEMY ROSTER (56 Balanced Outbreak Enemies across all 6 zones & rooms)
  // Every spawn point sits cleanly on open floor outside all wall/bed/prop colliders.
  // ============================================================================
  const enemyRoster: [number, number, number, number, number][] = [
    // Arrival Gate & Approach (4)
    [0, -1.8, 0, 48.0, 0.2],
    [0, 2.2, 0, 43.0, -0.25],
    [1, -6.2, 0, 39.5, 0.5],
    [0, 5.8, 0, 36.5, -0.4],

    // Courtyard Square (8 — includes 1 Howler near north trees & 1 Brute at main steps)
    [0, -4.8, 0, 32.0, 0.2],
    [0, 5.2, 0, 25.5, -0.4],
    [1, -5.8, 0, 21.5, 0.6],
    [0, 5.4, 0, 17.5, -0.5],
    [3, -10.0, 0, 12.0, 0.8],
    [0, 9.0, 0, 10.5, -0.7],
    [0, -3.2, 0, 11.5, 0.2],
    [2, 2.6, 0, 8.8, -0.3],

    // St. Jude Foyer / Main Atrium (9 — includes 1 Howler guarding center-north atrium)
    [0, -5.5, 0, -4.5, 0.15],
    [0, 5.8, 0, -5.0, -0.2],
    [1, -8.5, 0, -9.5, 0.4],
    [0, 8.2, 0, -8.5, -0.3],
    [0, 1.8, 0, -11.5, 0.0],
    [1, 11.5, 0, -12.5, -1.2],
    [1, -11.5, 0, -12.5, 1.2],
    [3, 0.0, 0, -21.0, 0.0],
    [0, -10.5, 0, -20.5, 0.9],

    // East Wing — Isolation Ward B Hallway & All 5 Rooms (13 — includes 2 Howlers & 1 Brute)
    [0, 21.5, 0, -12.0, -1.5],
    [1, 26.5, 0, -10.2, -1.4],
    [3, 32.5, 0, -13.5, -1.2],
    [0, 39.5, 0, -11.2, -1.5],
    [1, 45.5, 0, -13.2, -1.2],
    [0, 49.5, 0, -10.5, -1.6],
    [2, 46.5, 0, -7.2, -0.8],
    // Ward B North Cells (NW, NC, NE)
    [1, 23.0, 0, -21.2, 0.4],
    [0, 28.0, 0, -21.5, 0.2],
    [3, 40.8, 0, -21.5, 0.8],
    [0, 51.5, 0, -21.2, 0.3],
    // Ward B South Rooms (SW cell & SE breaker room)
    [1, 22.8, 0, -2.0, 1.4],
    [0, 40.5, 0, -2.0, 2.2],

    // West Wing — Surgery & Hydrotherapy Hallway & All 4 Rooms (12 — includes 1 Howler & 1 Brute)
    [0, -21.5, 0, -12.0, 1.5],
    [1, -27.0, 0, -10.2, 1.4],
    [3, -33.0, 0, -13.5, 1.2],
    [0, -39.5, 0, -11.2, 1.5],
    [1, -45.5, 0, -13.2, 1.2],
    [2, -45.5, 0, -7.2, 0.8],
    // Surgery North Rooms (NE & NW)
    [1, -26.5, 0, -20.6, -0.5],
    [0, -36.5, 0, -21.0, -0.3],
    [1, -43.5, 0, -21.2, -1.0],
    // Surgery South Rooms (SE & SW breaker room)
    [1, -24.5, 0, -2.0, -1.2],
    [0, -35.0, 0, -2.0, -2.0],
    [0, -45.0, 0, -2.0, -1.8],

    // North Morgue & Generator Yard (9 + SUBJECT ZERO BOSS at arena center between twin Arc Relays)
    [0, -9.5, 0, -34.5, 0.4],
    [0, 9.5, 0, -34.5, -0.4],
    [3, -11.5, 0, -40.5, 0.8],
    [0, 12.5, 0, -41.5, -0.6],
    [4, 0.0, 0, -45.5, 0.0], // SUBJECT ZERO — MORGUE WARDEN BOSS
    [1, -5.8, 0, -49.0, 0.3],
    [1, 5.8, 0, -49.0, -0.3],
    [2, 0.0, 0, -59.0, 0.0],
    [1, -8.5, 0, -61.5, 0.9],
    [1, 8.5, 0, -61.5, -1.1],
  ];

  const ambushReserveKinds = [1, 1, 1, 1, 0, 0, 2, 3];

  const spawnEnemies = (targetSim: SimEngineHandle) => {
    targetSim.clear_bots();
    for (const [kind, x, y, z, yaw] of enemyRoster) {
      targetSim.add_enemy(kind, x, y, z, yaw);
    }
    // Pre-allocate 8 dormant ambush reserves (zero runtime GLTF clone hitches on mobile)
    for (const kind of ambushReserveKinds) {
      targetSim.add_dormant_enemy?.(kind, 0, -25, 0, 0);
    }
  };
  spawnEnemies(sim);

  const getZoneName = (x: number, z: number): string => {
    if (z > 46) return 'ARRIVAL ROAD';
    if (z > 2) return 'COURTYARD SQUARE';
    if (z < -28) return 'NORTH MORGUE & GENYARD';
    if (x > 16) return 'ISOLATION WARD B';
    if (x < -16) return 'SURGERY WING';
    return 'ST. JUDE FOYER';
  };

  let doorOpenAngle = 0;
  let powerSurgeTimer = 0;
  let blackoutTimer = 0;
  let extractionAlert = false;
  let nextLightningAt = 9.5;
  let lightningTimer = 0;

  const triggerPowerSurge = () => {
    powerSurgeTimer = 0.95;
  };

  const triggerBlackout = (durationSec: number) => {
    blackoutTimer = Math.max(blackoutTimer, durationSec);
  };

  const setExtractionAlert = (active: boolean) => {
    extractionAlert = active;
    if (!active) {
      blackoutTimer = 0;
    }
  };

  const setWarmupVisible = (visible: boolean) => {
    if (visible) {
      for (const z of zones) z.group.visible = true;
      rainPoints.visible = true;
      dustPoints.visible = true;
      for (let i = 0; i < poolLights.length; i++) {
        const a = lightAnchors[i % lightAnchors.length];
        poolLights[i].position.set(a.x, a.y, a.z);
        poolLights[i].color.setHex(a.color);
        poolLights[i].distance = a.distance;
        poolLights[i].intensity = a.baseIntensity;
      }
    }
  };

  let lastLightRankX = 1e6;
  let lastLightRankZ = 1e6;
  let lastBrkMask = -1;
  let shadowFrame = 0;

  const update = (
    dt: number,
    elapsed: number,
    camPos: THREE.Vector3,
    breakers: { a: boolean; b: boolean; c: boolean },
    morgueDoorOpen: boolean,
    mobileFast = false,
    allowOverheadShadows = true,
    permanentBlackout = false,
    holdoutDoorProgress = 0
  ) => {
    skyDome.position.copy(camPos);
    skyMat.uniforms.uTime.value = elapsed;

    if (powerSurgeTimer > 0) {
      powerSurgeTimer = Math.max(0, powerSurgeTimer - dt);
    }
    if (blackoutTimer > 0) {
      blackoutTimer = Math.max(0, blackoutTimer - dt);
    }
    let blackoutScale = permanentBlackout ? 0.02 : 1.0;
    if (blackoutTimer > 0) {
      // Total darkness during blackout with violent electrical spark recovery in the last 0.55s
      blackoutScale =
        blackoutTimer < 0.55 && !permanentBlackout
          ? Math.sin(blackoutTimer * 52.0) > 0.25
            ? 0.85
            : 0.03
          : 0.02;
    }
    const surgeScale =
      (powerSurgeTimer > 0
        ? Math.sin(powerSurgeTimer * 48.0) > 0.1
          ? 2.15
          : 0.06
        : 1.0) * blackoutScale;
    const klaxonStrobe = extractionAlert
      ? 0.35 + Math.pow(0.5 + 0.5 * Math.sin(elapsed * 5.2), 2) * 1.55
      : 1.0;

    // 1. Zone-Adjacency Occlusion Culling (hides sealed asylum wings & far zones behind walls)
    let visibleMask = 0;
    if (camPos.z > 46) {
      // Arrival Road -> Arrival + Courtyard + Foyer exterior facade
      visibleMask = (1 << 0) | (1 << 1) | (1 << 2);
    } else if (camPos.z > 2) {
      // Courtyard Square -> Arrival + Courtyard + Foyer exterior facade
      visibleMask = (1 << 0) | (1 << 1) | (1 << 2);
    } else if (camPos.z < -28) {
      // North Morgue & Genyard -> Morgue + Foyer
      visibleMask = (1 << 2) | (1 << 5);
    } else if (camPos.x > 16) {
      // Isolation Ward B -> Ward B + Foyer (Foyer holds shared interior floor & entry)
      visibleMask = (1 << 2) | (1 << 3);
    } else if (camPos.x < -16) {
      // Surgery Wing -> Surgery + Foyer
      visibleMask = (1 << 2) | (1 << 4);
    } else {
      // St. Jude Foyer Hub -> Courtyard + Foyer + Wings + Morgue (+ Arrival if near south entrance)
      visibleMask =
        (camPos.z > -6 ? 1 << 0 : 0) |
        (1 << 1) |
        (1 << 2) |
        (1 << 3) |
        (1 << 4) |
        (1 << 5);
    }
    for (let zi = 0; zi < zones.length; zi++) {
      zones[zi].group.visible = (visibleMask & (1 << zi)) !== 0;
    }

    // 2. Swing open North Morgue door smoothly during 20s hydraulic holdout or once unlocked
    const targetAngle = morgueDoorOpen
      ? -1.45
      : holdoutDoorProgress > 0
        ? -1.45 * Math.max(0, Math.min(1, holdoutDoorProgress))
        : 0;
    if (Math.abs(doorOpenAngle - targetAngle) > 0.001) {
      doorOpenAngle = THREE.MathUtils.lerp(doorOpenAngle, targetAngle, Math.min(1, dt * 3.5));
      morgueDoorGroup.rotation.y = doorOpenAngle;
    }

    // 3. Creaking rocking chair in Ward B
    if (zones[3].group.visible) {
      rockingChair.rotation.x = Math.sin(elapsed * 1.15) * 0.075;
    }

    // 4. Flicker practical light halos smoothly (or pulse arterial crimson during extraction lockdown)
    for (const h of flickeringHalos) {
      if (extractionAlert && blackoutTimer <= 0) {
        h.sprite.material.color.setHex(0xd42222);
        h.sprite.material.opacity =
          h.baseOpacity * 0.52 * (0.45 + 0.75 * Math.max(0, Math.sin(elapsed * 5.2 + h.phase * 0.4)));
      } else {
        h.sprite.material.color.setHex(0xffffff);
        h.sprite.material.opacity =
          h.baseOpacity *
          0.52 *
          (0.82 + Math.sin(elapsed * 12.5 + h.phase) * 0.12 + Math.sin(elapsed * 29.0) * 0.06) *
          Math.min(1.4, surgeScale);
      }
    }

    // 5. Breaker LED colors (only update when breaker state changes)
    const brkMask = (breakers.a ? 1 : 0) | (breakers.b ? 2 : 0) | (breakers.c ? 4 : 0);
    if (brkMask !== lastBrkMask) {
      lastBrkMask = brkMask;
      (breakerALed.material as THREE.MeshBasicMaterial).color.setHex(breakers.a ? 0x56a35e : 0xb82424);
      (breakerBLed.material as THREE.MeshBasicMaterial).color.setHex(breakers.b ? 0x56a35e : 0xb82424);
      (breakerCLed.material as THREE.MeshBasicMaterial).color.setHex(breakers.c ? 0x56a35e : 0xb82424);
      lastLightRankX = 1e6; // force re-rank on breaker flip
    }

    // 6. Assign nearest active light anchors to pooled PointLights (re-rank only when player moves >0.35m)
    const activeLightBudget = Math.min(poolLights.length, mobileFast ? 2 : POOL_LIGHT_COUNT);
    const moveLightDx = camPos.x - lastLightRankX;
    const moveLightDz = camPos.z - lastLightRankZ;
    if (moveLightDx * moveLightDx + moveLightDz * moveLightDz > 0.1225) {
      lastLightRankX = camPos.x;
      lastLightRankZ = camPos.z;
      for (let i = 0; i < rankedAnchors.length; i++) {
        const item = rankedAnchors[i];
        const a = item.anchor;
        if (
          (a.requiresBreaker === 'A' && !breakers.a) ||
          (a.requiresBreaker === 'B' && !breakers.b) ||
          (a.requiresBreaker === 'C' && !breakers.c)
        ) {
          item.distSq = Infinity;
        } else {
          const dx = a.x - camPos.x;
          const dz = a.z - camPos.z;
          item.distSq = dx * dx + dz * dz;
        }
      }
      rankedAnchors.sort((u, v) => u.distSq - v.distSq);
    }

    const maxLightDistSq = mobileFast ? 34 * 34 : 54 * 54;
    for (let i = 0; i < poolLights.length; i++) {
      const slot = poolLights[i];
      const item = rankedAnchors[i];
      if (i >= activeLightBudget || !item || item.distSq > maxLightDistSq) {
        slot.intensity = 0;
        continue;
      }
      const a = item.anchor;
      slot.position.set(a.x, a.y, a.z);
      slot.color.setHex(extractionAlert && blackoutTimer <= 0 ? 0xc81c1e : a.color);
      slot.distance = extractionAlert ? Math.max(a.distance, 18.0) : a.distance;
      const flicker = a.flicker
        ? 0.78 + Math.sin(elapsed * 13.7 + i * 2.1) * 0.14 + Math.sin(elapsed * 37.3) * 0.08
        : 1.0;
      slot.intensity = a.baseIntensity * flicker * surgeScale * klaxonStrobe;
    }

    // 7. Rain & sheet-lightning outdoors; floating dust motes & oppressive darkness indoors
    const indoors =
      (Math.abs(camPos.x) < 56 && camPos.z <= 2 && camPos.z >= -28) ||
      (Math.abs(camPos.x) < 17 && camPos.z < -28 && camPos.z >= -52);
    skyDome.visible = !indoors;

    // Periodic cold blue-white outdoor sheet lightning illuminating the gothic asylum silhouette
    if (!indoors && elapsed >= nextLightningAt) {
      lightningTimer = 0.55;
      nextLightningAt = elapsed + 13.5 + ((Math.sin(elapsed * 7.3) * 0.5 + 0.5) * 9.0);
    }
    let lightningBoost = 0;
    if (lightningTimer > 0) {
      lightningTimer = Math.max(0, lightningTimer - dt);
      const u = 1.0 - lightningTimer / 0.55;
      // Realistic double-pulse sheet lightning envelope
      const p1 = Math.exp(-Math.pow((u - 0.14) / 0.07, 2));
      const p2 = 0.65 * Math.exp(-Math.pow((u - 0.42) / 0.11, 2));
      lightningBoost = Math.min(1.0, p1 + p2);
    }

    const blend = Math.min(1, dt * 4.5);
    const targetMoon = indoors ? 0.015 : 0.36 + lightningBoost * 1.45;
    const targetHemi = indoors ? 0.035 : 0.19 + lightningBoost * 0.42;
    moonLight.intensity = THREE.MathUtils.lerp(moonLight.intensity, targetMoon, lightningBoost > 0.05 ? 0.6 : blend);
    // Skip full-world directional shadow render pass indoors, snap frustum around player outdoors & update every 2nd frame
    const wantMoonShadow = allowOverheadShadows && !indoors && moonLight.intensity > 0.04;
    moonLight.castShadow = wantMoonShadow;
    if (wantMoonShadow) {
      const snapX = Math.round(camPos.x * 0.5) * 2;
      const snapZ = Math.round(camPos.z * 0.5) * 2;
      moonLight.target.position.set(snapX, 0, snapZ);
      moonLight.position.set(snapX - 32, 46, snapZ + 38);
      if ((shadowFrame++ & 1) === 0) {
        moonLight.shadow.needsUpdate = true;
      }
    }
    hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, targetHemi, lightningBoost > 0.05 ? 0.6 : blend);
    scene.environmentIntensity = THREE.MathUtils.lerp(
      scene.environmentIntensity,
      indoors ? 0.04 : 0.14 + lightningBoost * 0.14,
      blend
    );
    nightFog.density = THREE.MathUtils.lerp(nightFog.density, indoors ? 0.026 : 0.020, blend);

    // GPU-driven rain & dust: update only 2 uniforms (0 CPU loops & 0 GPU buffer uploads!)
    rainPoints.visible = !indoors;
    if (rainPoints.visible) {
      rainGeo.setDrawRange(0, mobileFast ? Math.floor(rainCount * 0.5) : rainCount);
      rainMat.uniforms.uTime.value = elapsed;
      (rainMat.uniforms.uCamPos.value as THREE.Vector3).copy(camPos);
    }

    dustPoints.visible = indoors;
    if (dustPoints.visible) {
      dustGeo.setDrawRange(0, mobileFast ? Math.floor(dustCount * 0.5) : dustCount);
      dustMat.uniforms.uTime.value = elapsed;
      (dustMat.uniforms.uCamPos.value as THREE.Vector3).copy(camPos);
    }
  };

  return {
    morgueDoorColliderId,
    barrelSpawns,
    spawnEnemies,
    setWarmupVisible,
    triggerPowerSurge,
    triggerBlackout,
    setExtractionAlert,
    update,
    getZoneName,
  };
}
