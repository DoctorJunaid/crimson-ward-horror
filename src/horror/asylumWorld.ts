import * as THREE from 'three';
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
  update: (
    dt: number,
    elapsed: number,
    camPos: THREE.Vector3,
    breakers: { a: boolean; b: boolean; c: boolean },
    morgueDoorOpen: boolean
  ) => void;
  getZoneName: (x: number, z: number) => string;
}

const POOL_LIGHT_COUNT = 4;

/**
 * Creates a BoxGeometry with world-space UVs scaled per face in meters
 * so bricks, plaster, and tiles remain crisp across walls of any dimension.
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
  return m;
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
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(size, size, 1);
  group.add(sp);
  return sp;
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
  bloodFx: BloodFxManager
): Promise<AsylumWorldHandle> {
  sim.clear_colliders();
  sim.clear_barrels();

  // Keep moonlit HDRI strictly for specular reflections; use dark overcast sky dome for background
  const hdr = await assets.loadHdri('/assets/hdri/courtyard_night_1k.hdr');
  scene.environment = hdr;
  scene.environmentIntensity = 0.62;
  scene.background = new THREE.Color(0x0b121c);
  scene.fog = new THREE.FogExp2(0x111a26, 0.0165);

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
        vec3 horizon = vec3(0.067, 0.102, 0.149);
        vec3 zenith = vec3(0.020, 0.039, 0.071);
        vec3 col = mix(horizon, zenith, pow(h, 0.58));
        vec2 cloudUv = d.xz / (d.y + 0.18) * 1.4 + vec2(uTime * 0.008, uTime * 0.004);
        float c = noise(cloudUv * 1.8) * 0.65 + noise(cloudUv * 4.1) * 0.35;
        float cloudBand = smoothstep(0.04, 0.45, h) * smoothstep(0.32, 0.85, c);
        col = mix(col, vec3(0.11, 0.15, 0.21), cloudBand * 0.48);
        vec3 moonDir = normalize(vec3(-0.48, 0.58, 0.65));
        float mDot = max(0.0, dot(d, moonDir));
        col += vec3(0.55, 0.68, 0.88) * pow(mDot, 22.0) * 0.24;
        col += vec3(0.86, 0.92, 1.0) * smoothstep(0.9982, 0.9994, mDot) * 0.95;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(145, 24, 16), skyMat);
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // Crisp silver-blue moonlight casting deep gothic shadows
  const moonLight = new THREE.DirectionalLight(0x9ebce2, 2.2);
  moonLight.position.set(-32, 46, 38);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(1024, 1024);
  moonLight.shadow.camera.near = 4;
  moonLight.shadow.camera.far = 165;
  const dCam = 56;
  moonLight.shadow.camera.left = -dCam;
  moonLight.shadow.camera.right = dCam;
  moonLight.shadow.camera.top = dCam;
  moonLight.shadow.camera.bottom = -dCam;
  moonLight.shadow.bias = -0.0004;
  moonLight.shadow.normalBias = 0.04;
  scene.add(moonLight);

  const hemi = new THREE.HemisphereLight(0x546e8e, 0x1e2228, 1.08);
  scene.add(hemi);

  // PBR surface materials (world-scaled boxes use repeat 1x1; metalness 0 on dielectric masonry/plaster)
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
    assets.loadPbrMaterial('old_linoleum_flooring_01', 26, 14, {
      color: 0xc2b8a8,
      roughness: 0.72,
      metalness: 0.0,
      normalScale: 0.95,
    }),
    assets.loadPbrMaterial('peeling_painted_wall', 1, 1, {
      color: 0xcbc2b5,
      roughness: 0.88,
      metalness: 0.0,
      normalScale: 1.15,
    }),
    assets.loadPbrMaterial('dirty_tiles', 1, 1, {
      color: 0xc6c1b8,
      roughness: 0.52,
      metalness: 0.0,
      normalScale: 1.05,
    }),
    assets.loadPbrMaterial('dark_brick_wall', 1, 1, {
      color: 0xc4b8b0,
      roughness: 0.9,
      metalness: 0.0,
      normalScale: 1.35,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 1, 1, {
      color: 0x7a7670,
      roughness: 0.94,
      metalness: 0.0,
      normalScale: 0.85,
    }),
    assets.loadPbrMaterial('rusty_metal', 1, 1, {
      color: 0x6b6059,
      roughness: 0.58,
      metalness: 0.78,
      normalScale: 0.85,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 1, 1, {
      color: 0x9c9890,
      roughness: 0.82,
      metalness: 0.0,
      normalScale: 1.0,
    }),
  ]);

  const surgeryFloorMat = await assets.loadPbrMaterial('dirty_tiles', 10, 7, {
    color: 0xcac5bc,
    roughness: 0.45,
    metalness: 0.0,
    normalScale: 1.05,
  });

  const ironFenceMat = new THREE.MeshStandardMaterial({
    color: 0x202226,
    roughness: 0.55,
    metalness: 0.85,
  });
  const warmWindowMat = new THREE.MeshBasicMaterial({ color: 0xe09348 });
  const coldWindowMat = new THREE.MeshBasicMaterial({ color: 0x6e9cb8 });
  const darkWindowMat = new THREE.MeshStandardMaterial({
    color: 0x0b0e12,
    roughness: 0.2,
    metalness: 0.1,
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
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(164, 164), wetCobbleMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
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
    tileMeters = 2.6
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
      true,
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

  // Perimeter boundary walls around 160x160 estate (X, Z in [-78, 78])
  const perimeterGroup = new THREE.Group();
  scene.add(perimeterGroup);
  addWall(perimeterGroup, darkBrickMat, -79, 0, -79, 79, 5.5, -77.5, 3.2);
  addWall(perimeterGroup, darkBrickMat, -79, 0, 77.5, 79, 5.5, 79, 3.2);
  addWall(perimeterGroup, darkBrickMat, -79, 0, -77.5, -77.5, 5.5, 77.5, 3.2);
  addWall(perimeterGroup, darkBrickMat, 77.5, 0, -77.5, 79, 5.5, 77.5, 3.2);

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

  // Ajar iron gate wings swung wide open along driveway
  const gateLeft = fitPropToGround(ironGateSrc, 3.9, -3.3, 46.1, 0.42);
  zArrival.add(gateLeft);
  const gateRight = fitPropToGround(ironGateSrc, 3.9, 3.3, 46.1, Math.PI - 0.36);
  zArrival.add(gateRight);

  // Stone arrival driveway curbs (x = +/-5.0, z = 47..74)
  addDecorBox(zArrival, stoneTrimMat, -5.0, 0.14, 60.5, 0.45, 0.28, 27.0, false, 2.4);
  addDecorBox(zArrival, stoneTrimMat, 5.0, 0.14, 60.5, 0.45, 0.28, 27.0, false, 2.4);

  // Guard booth right of iron gate
  addWall(zArrival, darkBrickMat, 4.8, 0, 39.2, 9.4, 3.2, 44.2, 2.2);
  addWall(zArrival, ceilMat, 4.5, 3.2, 38.9, 9.7, 3.55, 44.5, 2.4);
  addDecorBox(zArrival, warmWindowMat, 4.78, 1.85, 41.8, 0.12, 1.05, 1.9, false);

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

  for (const [bx, bz, ry] of [
    [-2.5, 51.0, 0.2],
    [4.4, 52.5, -0.35],
    [-4.8, 69.0, 0.1],
    [4.8, 69.0, -0.1],
  ] as [number, number, number][]) {
    zArrival.add(fitPropToGround(roadBarrierSrc, 1.05, bx, bz, ry));
    sim.add_collider(bx - 1.0, 0, bz - 0.5, bx + 1.0, 1.05, bz + 0.5);
  }

  // Gatehouse lanterns with warm glowing flame cores + halos
  for (const lx of [-3.9, 3.9]) {
    zArrival.add(fitPropToGround(lanternSrc, 0.68, lx, 46.1, 0, 4.68, false));
    const h = addGlowHalo(zArrival, lx, 4.98, 46.1, 0xffa84c, 3.4, 0.78);
    flickeringHalos.push({ sprite: h, baseOpacity: 0.78, phase: lx });
  }
  const guardHalo = addGlowHalo(zArrival, 4.1, 2.75, 42.5, 0xffa84c, 2.4, 0.55);
  flickeringHalos.push({ sprite: guardHalo, baseOpacity: 0.55, phase: 2.1 });

  lightAnchors.push(
    { x: -4.1, y: 0.6, z: 57.6, color: 0xff3b28, baseIntensity: 24, distance: 18, flicker: true },
    { x: 3.9, y: 4.8, z: 45.6, color: 0xffa44a, baseIntensity: 56, distance: 30, flicker: true },
    { x: -3.9, y: 4.8, z: 45.6, color: 0xffa44a, baseIntensity: 52, distance: 28, flicker: true },
    { x: 3.8, y: 2.6, z: 42.5, color: 0xffaa52, baseIntensity: 32, distance: 18, flicker: false },
    { x: 0, y: 3.2, z: 72.5, color: 0x4fb87a, baseIntensity: 38, distance: 24, flicker: false, requiresBreaker: 'C' }
  );

  // Upright dead horror trees framing the driveway cleanly outside +/- 11.5m sightlines
  for (const [tx, tz, tall] of [
    [-12.5, 65, 7.6],
    [12.5, 63, 7.2],
    [-14.5, 53, 8.2],
    [15.0, 52, 7.4],
    [-21.0, 60, 8.8],
    [21.0, 58, 8.0],
    [-13.0, 72, 7.0],
    [13.0, 72, 7.4],
  ] as [number, number, number][]) {
    zArrival.add(fitPropToGround(firTreeSrc, tall, tx, tz, tx * 0.4, 0, true));
  }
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

  // Smoking burning barrel stoves + fire halos for dramatic rim shadows
  for (const [bx, bz, ry] of [
    [-9.5, 25.5, 0.4],
    [10.2, 19.0, -0.5],
  ] as [number, number, number][]) {
    zCourtyard.add(fitPropToGround(barrelStoveSrc, 1.15, bx, bz, ry));
    sim.add_collider(bx - 0.6, 0, bz - 0.6, bx + 0.6, 1.15, bz + 0.6);
    const fireHalo = addGlowHalo(zCourtyard, bx, 1.28, bz, 0xff7b29, 2.8, 0.72);
    flickeringHalos.push({ sprite: fireHalo, baseOpacity: 0.72, phase: bx });
  }
  zCourtyard.add(fitPropToGround(crateSrc, 1.1, 6.8, 29.0, 0.2));
  sim.add_collider(6.0, 0, 28.2, 7.6, 1.1, 29.8);
  zCourtyard.add(fitPropToGround(crateSrc, 1.1, -7.2, 15.0, -0.3));
  sim.add_collider(-8.0, 0, 14.2, -6.4, 1.1, 15.8);

  lightAnchors.push(
    { x: -9.5, y: 1.7, z: 25.5, color: 0xff7b29, baseIntensity: 48, distance: 28, flicker: true },
    { x: 10.2, y: 1.7, z: 19.0, color: 0xff8a36, baseIntensity: 44, distance: 26, flicker: true },
    { x: 0, y: 4.1, z: 22.0, color: 0x8eaad0, baseIntensity: 26, distance: 24, flicker: false }
  );

  for (const [tx, tz, tall] of [
    [-18, 35, 8.4],
    [18, 34, 8.0],
    [-22, 16, 7.8],
    [22, 15, 8.2],
  ] as [number, number, number][]) {
    zCourtyard.add(fitPropToGround(firTreeSrc, tall, tx, tz, tx * 0.7, 0, false));
  }
  zCourtyard.add(fitPropByMaxDim(deadTreeSrc, 5.4, 16.5, 29.0, -0.6, 0, false));

  // ============================================================================
  // ZONE 3: ST. JUDE FOYER / MAIN ATRIUM & TWO-STORY GOTHIC FACADE (z = 2 .. -28)
  // ============================================================================
  const interiorFloor = new THREE.Mesh(new THREE.PlaneGeometry(112, 54), linoleumMat);
  interiorFloor.rotation.x = -Math.PI / 2;
  interiorFloor.position.set(0, 0.004, -25);
  interiorFloor.receiveShadow = true;
  zFoyer.add(interiorFloor);

  // Exterior South Asylum Front Facade along z = 2 (4.8m center grand entrance at x in [-2.4, 2.4])
  addWall(zFoyer, darkBrickMat, -56, 0, 1.5, -2.4, 5.2, 2.7, 2.6);
  addWall(zFoyer, darkBrickMat, 2.4, 0, 1.5, 56, 5.2, 2.7, 2.6);
  addWall(zFoyer, darkBrickMat, -2.4, 3.8, 1.5, 2.4, 5.2, 2.7, 2.6);

  // Two-Story Architectural Facade Superstructure, Cornices, Portico & Glowing Windows
  addDecorBox(zFoyer, darkBrickMat, -35, 6.1, 2.1, 42, 1.8, 1.2, true, 2.8);
  addDecorBox(zFoyer, darkBrickMat, 35, 6.1, 2.1, 42, 1.8, 1.2, true, 2.8);
  addDecorBox(zFoyer, darkBrickMat, 0, 7.4, 2.1, 28, 4.4, 1.3, true, 2.8);
  // Central gothic roofline pediment + horizontal stone cornice trims
  addDecorBox(zFoyer, stoneTrimMat, 0, 10.3, 2.15, 16, 1.5, 1.5, true, 2.2);
  addDecorBox(zFoyer, stoneTrimMat, 0, 4.2, 2.25, 112, 0.32, 1.45, false, 2.6);
  addDecorBox(zFoyer, stoneTrimMat, 0, 7.0, 2.25, 112, 0.34, 1.45, false, 2.6);
  addDecorBox(zFoyer, stoneTrimMat, 0, 9.6, 2.2, 28.5, 0.38, 1.55, false, 2.4);

  // Entrance portico columns & overhang canopy
  addDecorBox(zFoyer, stoneTrimMat, -3.1, 2.2, 3.3, 0.72, 4.4, 0.72, true, 1.8);
  addDecorBox(zFoyer, stoneTrimMat, 3.1, 2.2, 3.3, 0.72, 4.4, 0.72, true, 1.8);
  addDecorBox(zFoyer, stoneTrimMat, 0, 4.45, 3.1, 7.4, 0.45, 2.0, true, 2.2);
  zFoyer.add(fitPropToGround(cagedLightSrc, 0.55, 0, 3.3, 0, 3.65, false));
  const porchHalo = addGlowHalo(zFoyer, 0, 3.85, 3.3, 0xffaa4d, 3.2, 0.65);
  flickeringHalos.push({ sprite: porchHalo, baseOpacity: 0.65, phase: 1.7 });

  // Vertical stone pilasters & glowing/darkened gothic windows across facade
  for (let px = -52; px <= 52; px += 8) {
    if (Math.abs(px) < 4) continue;
    addDecorBox(zFoyer, stoneTrimMat, px, 3.5, 2.78, 0.65, 7.0, 0.32, false, 2.0);
  }
  const winXs = [-48, -40, -32, -24, -18, -10, -6, 6, 10, 18, 24, 32, 40, 48];
  winXs.forEach((wx, idx) => {
    const isUpper = Math.abs(wx) <= 12;
    const wY = isUpper ? 6.0 : 2.55;
    const mat =
      idx % 5 === 1 ? warmWindowMat : idx % 4 === 2 ? coldWindowMat : darkWindowMat;
    addDecorBox(zFoyer, stoneTrimMat, wx, wY, 2.72, 1.85, 2.2, 0.14, false, 1.6);
    addDecorBox(zFoyer, mat, wx, wY, 2.8, 1.45, 1.85, 0.08, false, 1.6);
    if (Math.abs(wx) <= 12) {
      addDecorBox(zFoyer, stoneTrimMat, wx, 2.55, 2.72, 1.85, 2.2, 0.14, false, 1.6);
      addDecorBox(
        zFoyer,
        idx % 2 === 0 ? warmWindowMat : darkWindowMat,
        wx,
        2.55,
        2.8,
        1.45,
        1.85,
        0.08,
        false,
        1.6
      );
    }
  });

  // Foyer ceiling
  addWall(zFoyer, ceilMat, -16, 4.2, -28, 16, 4.5, 2, 3.0);

  // Divider wall between Foyer and Ward B (x = 16): wide 4.2m hallway opening at z in [-14, -9.8]
  addWall(zFoyer, peelingWallMat, 15.6, 0, -28, 16.4, 4.2, -14.0, 2.5);
  addWall(zFoyer, peelingWallMat, 15.6, 0, -9.8, 16.4, 4.2, 1.5, 2.5);

  // Divider wall between Foyer and Surgery Wing (x = -16): wide 4.2m hallway opening at z in [-14, -9.8]
  addWall(zFoyer, peelingWallMat, -16.4, 0, -28, -15.6, 4.2, -14.0, 2.5);
  addWall(zFoyer, peelingWallMat, -16.4, 0, -9.8, -15.6, 4.2, 1.5, 2.5);

  // North Wall at z = -28 separating Foyer from Locked Morgue (opening x in [-2.2, 2.2] = 4.4m wide)
  addWall(zFoyer, darkBrickMat, -56, 0, -28.6, -2.2, 4.6, -27.4, 2.6);
  addWall(zFoyer, darkBrickMat, 2.2, 0, -28.6, 56, 4.6, -27.4, 2.6);
  addWall(zFoyer, darkBrickMat, -2.2, 3.8, -28.6, 2.2, 4.6, -27.4, 2.6);

  // LOCKED NORTH MORGUE CASTLE DOOR at x in [-2.2, 2.2], z = -28
  const morgueDoorColliderId = sim.add_collider(-2.2, 0, -28.4, 2.2, 3.8, -27.6);
  const morgueDoorGroup = new THREE.Group();
  morgueDoorGroup.position.set(-2.2, 0, -28.0);
  const castleDoorMesh = fitPropToGround(castleDoorSrc, 3.8, 2.2, 0, 0);
  morgueDoorGroup.add(castleDoorMesh);
  zFoyer.add(morgueDoorGroup);

  // Foyer reception desk, pillars & sagging chandelier
  addWall(zFoyer, peelingWallMat, -6.5, 0, -15.5, -1.8, 1.15, -13.8, 2.0);
  zFoyer.add(fitPropToGround(gothicCabinetSrc, 2.2, -10.5, -3.5, 0.2));
  sim.add_collider(-11.4, 0, -4.3, -9.6, 2.2, -2.7);
  zFoyer.add(fitPropToGround(gothicCabinetSrc, 2.2, 10.5, -3.5, -0.3));
  sim.add_collider(9.6, 0, -4.3, 11.4, 2.2, -2.7);
  zFoyer.add(fitPropToGround(chandelierSrc, 1.6, 0, -11.0, 0.15, 2.55, false));
  const foyerHalo = addGlowHalo(zFoyer, 0, 3.1, -11.0, 0xffa850, 3.4, 0.65);
  flickeringHalos.push({ sprite: foyerHalo, baseOpacity: 0.65, phase: 3.1 });
  bloodFx.placeStaticSmear(-4.0, 1.6, -15.55, 0, 0, 1, 1.2, 0.3);
  bloodFx.placeBloodTrail(12.5, -11.8, 2.5, -11.8, 7);

  lightAnchors.push(
    { x: 0, y: 3.5, z: 3.3, color: 0xffa44a, baseIntensity: 44, distance: 24, flicker: true },
    { x: 0, y: 3.1, z: -11.0, color: 0xffa04a, baseIntensity: 48, distance: 28, flicker: true },
    { x: 0, y: 2.6, z: -26.0, color: 0xd84834, baseIntensity: 26, distance: 18, flicker: false }
  );

  // ============================================================================
  // ZONE 4: EAST WING — ISOLATION WARD B (x in [16, 56], z in [-28, 2])
  // ============================================================================
  addWall(zWardB, ceilMat, 16, 4.2, -28, 56, 4.5, 2, 3.2);
  addWall(zWardB, darkBrickMat, 55.2, 0, -28, 56.5, 4.5, 2.7, 2.6);

  // Patient cell partitions along North & South sides with wide >= 3.6m doorways
  addWall(zWardB, peelingWallMat, 22, 0, -18.5, 36, 4.2, -17.8, 2.5);
  addWall(zWardB, peelingWallMat, 40, 0, -18.5, 48.2, 4.2, -17.8, 2.5);
  addWall(zWardB, peelingWallMat, 30, 0, -28, 30.7, 4.2, -18.5, 2.5);
  addWall(zWardB, peelingWallMat, 44, 0, -28, 44.7, 4.2, -18.5, 2.5);

  addWall(zWardB, peelingWallMat, 22, 0, -5.2, 34, 4.2, -4.5, 2.5);
  addWall(zWardB, peelingWallMat, 38.5, 0, -5.2, 55, 4.2, -4.5, 2.5);
  addWall(zWardB, peelingWallMat, 32, 0, -4.5, 32.7, 4.2, 1.5, 2.5);

  // Isolation beds, creepy rocking chair, cabinets, candles, hanging cage lamp
  for (const [bx, bz, ry] of [
    [25.5, -24.5, 0],
    [37.0, -24.5, 0.12],
    [49.5, -24.0, -0.25],
    [27.0, -1.5, Math.PI],
  ] as [number, number, number][]) {
    zWardB.add(fitPropToGround(gothicBedSrc, 1.25, bx, bz, ry));
    sim.add_collider(bx - 1.1, 0, bz - 0.85, bx + 1.1, 1.25, bz + 0.85);
  }
  const rockingChair = fitPropToGround(rockingChairSrc, 1.12, 42.5, -1.8, -0.75);
  zWardB.add(rockingChair);
  zWardB.add(fitPropToGround(candleholdersSrc, 0.72, 35.0, -24.0, 0, 0.9, false));
  zWardB.add(fitPropToGround(gothicCabinetSrc, 2.2, 53.5, -13.0, -Math.PI / 2));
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
    { x: 49.0, y: 2.0, z: -2.0, color: 0x56a35e, baseIntensity: 26, distance: 18, flicker: false, requiresBreaker: 'A' },
    { x: 34.0, y: 3.3, z: -12.0, color: 0xe8a65a, baseIntensity: 42, distance: 28, flicker: true }
  );

  // ============================================================================
  // ZONE 5: WEST WING — SURGERY & HYDROTHERAPY (x in [-56, -16], z in [-28, 2])
  // ============================================================================
  addWall(zSurgery, ceilMat, -56, 4.2, -28, -16, 4.5, 2, 3.2);
  addWall(zSurgery, darkBrickMat, -56.5, 0, -28, -55.2, 4.5, 2.7, 2.6);

  const surgeryFloor = new THREE.Mesh(new THREE.PlaneGeometry(39, 29), surgeryFloorMat);
  surgeryFloor.rotation.x = -Math.PI / 2;
  surgeryFloor.position.set(-36, 0.008, -13);
  surgeryFloor.receiveShadow = true;
  zSurgery.add(surgeryFloor);

  addWall(zSurgery, dirtyTileMat, -55, 0, -18.5, -40, 4.2, -17.8, 2.4);
  addWall(zSurgery, dirtyTileMat, -35.8, 0, -18.5, -22, 4.2, -17.8, 2.4);
  addWall(zSurgery, dirtyTileMat, -38, 0, -5.2, -22, 4.2, -4.5, 2.4);
  addWall(zSurgery, dirtyTileMat, -55, 0, -5.2, -42.5, 4.2, -4.5, 2.4);

  // Shock chair + properly scaled surgical tools + fluorescent tube fixture
  zSurgery.add(fitPropToGround(shockChairSrc, 1.38, -32.0, -23.5, 0.4));
  sim.add_collider(-32.8, 0, -24.3, -31.2, 1.4, -22.7);
  zSurgery.add(fitPropToGround(gothicBedSrc, 1.22, -47.5, -23.5, -0.15));
  sim.add_collider(-48.6, 0, -24.3, -46.4, 1.25, -22.7);
  zSurgery.add(fitPropByMaxDim(handsawSrc, 0.58, -46.8, -23.0, 0.7, 0.88, false));
  const crowbarProp = fitPropByMaxDim(crowbarSrc, 0.78, -28.0, -9.0, 1.1, 0.02, false);
  crowbarProp.rotation.z = Math.PI / 2;
  zSurgery.add(crowbarProp);
  zSurgery.add(fitPropToGround(shelfSrc, 2.2, -52.0, -12.0, Math.PI / 2));
  sim.add_collider(-53.0, 0, -13.2, -51.0, 2.2, -10.8);
  zSurgery.add(fitPropByMaxDim(fluorescentLightSrc, 1.6, -32.0, -23.0, 0, 3.95, false));
  const surgHalo = addGlowHalo(zSurgery, -32.0, 3.7, -23.0, 0xa8d4ee, 2.8, 0.55);
  flickeringHalos.push({ sprite: surgHalo, baseOpacity: 0.55, phase: 5.9 });

  // Breaker B Pedestal at (-49.0, 0, -2.0)
  addWall(zSurgery, darkSteelMat, -49.5, 0, -2.4, -48.5, 1.65, -1.6, 1.6);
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
    { x: -32.0, y: 3.3, z: -23.0, color: 0xaed2e8, baseIntensity: 44, distance: 26, flicker: true },
    { x: -49.0, y: 2.0, z: -2.0, color: 0x56a35e, baseIntensity: 26, distance: 18, flicker: false, requiresBreaker: 'B' }
  );

  // ============================================================================
  // ZONE 6: NORTH MORGUE & BASEMENT GENERATOR YARD (z in [-74, -28])
  // ============================================================================
  const morgueFloor = new THREE.Mesh(new THREE.PlaneGeometry(34, 24), surgeryFloorMat);
  morgueFloor.rotation.x = -Math.PI / 2;
  morgueFloor.position.set(0, 0.008, -40);
  morgueFloor.receiveShadow = true;
  zMorgue.add(morgueFloor);

  addWall(zMorgue, darkBrickMat, -17.5, 0, -52, -16.5, 4.5, -28, 2.6);
  addWall(zMorgue, darkBrickMat, 16.5, 0, -52, 17.5, 4.5, -28, 2.6);
  addWall(zMorgue, darkBrickMat, -17.5, 0, -52.6, -2.6, 4.5, -51.4, 2.6);
  addWall(zMorgue, darkBrickMat, 2.6, 0, -52.6, 17.5, 4.5, -51.4, 2.6);
  addWall(zMorgue, darkBrickMat, -2.6, 3.8, -52.6, 2.6, 4.5, -51.4, 2.6);
  addWall(zMorgue, ceilMat, -17, 4.2, -52, 17, 4.5, -28, 3.2);

  for (const [ax, az] of [
    [-8.5, -39.0],
    [8.5, -39.0],
    [-8.5, -46.0],
    [8.5, -46.0],
  ] as [number, number][]) {
    zMorgue.add(fitPropToGround(gothicBedSrc, 1.18, ax, az, 0));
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
  zMorgue.add(fitPropToGround(firTreeSrc, 8.2, -24.0, -64.0, 1.2, 0, false));
  zMorgue.add(fitPropToGround(firTreeSrc, 8.6, 24.0, -64.0, -0.8, 0, false));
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
    { x: 0, y: 3.1, z: -41.0, color: 0xd45848, baseIntensity: 40, distance: 26, flicker: true },
    { x: 0, y: 2.5, z: -67.5, color: 0xc98a3b, baseIntensity: 40, distance: 26, flicker: false, requiresBreaker: 'C' }
  );

  // ============================================================================
  // POOLED 4 POINT LIGHTS (dynamically reassigned with zero per-frame allocations)
  // ============================================================================
  const poolLights: THREE.PointLight[] = [];
  for (let i = 0; i < POOL_LIGHT_COUNT; i++) {
    const l = new THREE.PointLight(0xff9a44, 0, 28, 1.4);
    l.position.set(0, -40, 0);
    scene.add(l);
    poolLights.push(l);
  }
  const rankedAnchors = lightAnchors.map((anchor) => ({ anchor, distSq: Infinity }));

  // ============================================================================
  // FALLING RAIN PARTICLES (480 crisp moonlit rain streaks)
  // ============================================================================
  const rainCount = 480;
  const rainPos = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPos[i * 3] = (Math.random() - 0.5) * 44;
    rainPos[i * 3 + 1] = Math.random() * 14;
    rainPos[i * 3 + 2] = (Math.random() - 0.5) * 44;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.PointsMaterial({
    map: createRainTexture(),
    color: 0xb8cfe6,
    size: 0.36,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.frustumCulled = false;
  scene.add(rainPoints);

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
  // INFECTED ENEMY ROSTER (30 Balanced Survival Horror Enemies; no 1-hit kills)
  // ============================================================================
  const enemyRoster: [number, number, number, number, number][] = [
    [0, -4.5, 0, 32.0, 0.2],
    [0, 5.2, 0, 24.5, -0.4],
    [1, -10.0, 0, 12.0, 0.8],
    [0, 9.0, 0, 10.5, -0.7],
    [0, -7.5, 0, -7.0, 0.1],
    [0, 8.2, 0, -8.5, -0.3],
    [1, 0.0, 0, -20.5, 0.0],
    [0, -11.0, 0, -18.5, 0.9],
    [0, 23.0, 0, -12.0, -1.5],
    [1, 29.0, 0, -23.0, 0.4],
    [0, 36.5, 0, -11.5, -1.2],
    [1, 41.5, 0, -23.5, 1.0],
    [0, 48.0, 0, -13.0, 0.2],
    [0, 38.0, 0, -1.5, 2.2],
    [2, 46.5, 0, -7.0, -0.8],
    [1, 25.0, 0, -1.5, 1.4],
    [0, -23.5, 0, -12.0, 1.5],
    [1, -30.0, 0, -22.5, -0.5],
    [0, -37.0, 0, -11.0, 1.2],
    [1, -44.0, 0, -22.0, -1.0],
    [0, -48.5, 0, -13.0, 0.2],
    [0, -35.0, 0, -1.5, -2.0],
    [2, -45.5, 0, -7.0, 0.8],
    [1, -24.5, 0, -1.5, -1.2],
    [0, -6.0, 0, -35.0, 0.3],
    [0, 6.0, 0, -35.0, -0.3],
    [1, -11.0, 0, -45.0, 0.6],
    [1, 11.0, 0, -45.0, -0.6],
    [2, 0.0, 0, -58.5, 0.0],
    [1, 8.5, 0, -64.0, -1.5],
  ];

  const spawnEnemies = (targetSim: SimEngineHandle) => {
    targetSim.clear_bots();
    for (const [kind, x, y, z, yaw] of enemyRoster) {
      targetSim.add_enemy(kind, x, y, z, yaw);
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

  const setWarmupVisible = (visible: boolean) => {
    if (visible) {
      for (const z of zones) z.group.visible = true;
      rainPoints.visible = true;
      for (let i = 0; i < POOL_LIGHT_COUNT; i++) {
        const a = lightAnchors[i % lightAnchors.length];
        poolLights[i].position.set(a.x, a.y, a.z);
        poolLights[i].color.setHex(a.color);
        poolLights[i].distance = a.distance;
        poolLights[i].intensity = a.baseIntensity;
      }
    }
  };

  const update = (
    dt: number,
    elapsed: number,
    camPos: THREE.Vector3,
    breakers: { a: boolean; b: boolean; c: boolean },
    morgueDoorOpen: boolean
  ) => {
    skyDome.position.copy(camPos);
    skyMat.uniforms.uTime.value = elapsed;

    // 1. Distance-based zone culling (58m + radius)
    for (const z of zones) {
      const dx = camPos.x - z.centerX;
      const dz = camPos.z - z.centerZ;
      const maxD = 58 + z.radius;
      z.group.visible = dx * dx + dz * dz <= maxD * maxD;
    }

    // 2. Swing open North Morgue door smoothly once unlocked
    const targetAngle = morgueDoorOpen ? -1.45 : 0;
    doorOpenAngle = THREE.MathUtils.lerp(doorOpenAngle, targetAngle, Math.min(1, dt * 3.5));
    morgueDoorGroup.rotation.y = doorOpenAngle;

    // 3. Creaking rocking chair in Ward B
    if (zones[3].group.visible) {
      rockingChair.rotation.x = Math.sin(elapsed * 1.15) * 0.075;
    }

    // 4. Flicker practical light halos smoothly
    for (const h of flickeringHalos) {
      h.sprite.material.opacity =
        h.baseOpacity * (0.82 + Math.sin(elapsed * 12.5 + h.phase) * 0.12 + Math.sin(elapsed * 29.0) * 0.06);
    }

    // 5. Breaker LED colors
    (breakerALed.material as THREE.MeshBasicMaterial).color.setHex(breakers.a ? 0x56a35e : 0xb82424);
    (breakerBLed.material as THREE.MeshBasicMaterial).color.setHex(breakers.b ? 0x56a35e : 0xb82424);
    (breakerCLed.material as THREE.MeshBasicMaterial).color.setHex(breakers.c ? 0x56a35e : 0xb82424);

    // 6. Assign nearest 4 active light anchors to pooled PointLights (zero GC)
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

    for (let i = 0; i < POOL_LIGHT_COUNT; i++) {
      const slot = poolLights[i];
      const item = rankedAnchors[i];
      if (!item || item.distSq > 54 * 54) {
        slot.intensity = 0;
        continue;
      }
      const a = item.anchor;
      slot.position.set(a.x, a.y, a.z);
      slot.color.setHex(a.color);
      slot.distance = a.distance;
      const flicker = a.flicker
        ? 0.78 + Math.sin(elapsed * 13.7 + i * 2.1) * 0.14 + Math.sin(elapsed * 37.3) * 0.08
        : 1.0;
      slot.intensity = a.baseIntensity * flicker;
    }

    // 7. Rain falls around camera only when outdoors
    const indoors =
      (Math.abs(camPos.x) < 56 && camPos.z <= 2 && camPos.z >= -28) ||
      (Math.abs(camPos.x) < 17 && camPos.z < -28 && camPos.z >= -52);
    rainPoints.visible = !indoors;
    if (rainPoints.visible) {
      const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < rainCount; i++) {
        const idx = i * 3;
        arr[idx + 1] -= dt * 16.5;
        arr[idx] -= dt * 1.4;
        if (arr[idx + 1] < 0) {
          arr[idx] = camPos.x + (Math.random() - 0.5) * 42;
          arr[idx + 1] = 11 + Math.random() * 4;
          arr[idx + 2] = camPos.z + (Math.random() - 0.5) * 42;
        }
      }
      attr.needsUpdate = true;
    }
  };

  return {
    morgueDoorColliderId,
    barrelSpawns,
    spawnEnemies,
    setWarmupVisible,
    update,
    getZoneName,
  };
}
