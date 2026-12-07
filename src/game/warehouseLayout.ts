import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AssetStore } from '../engine/assets.ts';
import type { DestructibleSpawnDef } from './destructibleManager.ts';
import type { DynamicPropSpawnDef } from './physicsPropManager.ts';

export interface AabbDef {
  min: [number, number, number];
  max: [number, number, number];
}

export interface BotSpawnDef {
  pos: [number, number, number];
  peek: [number, number];
  yaw: number;
}

export interface SkylightDef {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface WarehouseSceneHandle {
  arenaHalfX: number;
  arenaHalfZ: number;
  pillars: [number, number][];
  skylights: SkylightDef[];
  colliders: AabbDef[];
  destructibleSpawns: DestructibleSpawnDef[];
  wallMats: {
    concreteMat: THREE.MeshStandardMaterial;
    brickMat: THREE.MeshStandardMaterial;
  };
  botSpawns: BotSpawnDef[];
  barrelSpawns: [number, number, number][];
  dynamicPropSpawns: DynamicPropSpawnDef[];
  sunLight: THREE.DirectionalLight;
  setBlackout(active: boolean): void;
  updateLights(elapsedSec: number, overheadShadows: boolean, shadowMapSize: number): void;
}

const GODRAY_VERT = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vFadeY;
  void main() {
    vFadeY = clamp((position.y + 2.8) / 5.6, 0.0, 1.0);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GODRAY_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vFadeY;
  void main() {
    vec3 viewDir = normalize(vViewPos);
    float fresnel = pow(abs(dot(normalize(vNormalView), viewDir)), 1.85);
    float vert = pow(vFadeY, 1.2) * smoothstep(0.0, 0.25, vFadeY);
    float alpha = fresnel * vert * 0.052 * uStrength;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function ensureUv2(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geo.attributes.uv && !geo.attributes.uv2) {
    geo.setAttribute('uv2', geo.attributes.uv);
  }
  return geo;
}

function pushTightBoxCollider(mesh: THREE.Object3D, out: AabbDef[]): void {
  mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(mesh);
  if (!box.isEmpty()) {
    out.push({
      min: [box.min.x + 0.03, Math.max(0, box.min.y), box.min.z + 0.03],
      max: [box.max.x - 0.03, box.max.y, box.max.z - 0.03],
    });
  }
}

export async function buildWarehouseLevel(
  scene: THREE.Scene,
  assets: AssetStore
): Promise<WarehouseSceneHandle> {
  const [
    floorMat,
    wallMat,
    pillarMat,
    partitionMat,
    brickLongMat,
    brickShortMat,
    rustMat,
    cagedLightSrc,
    fluorLightSrc,
    generatorSrc,
    pipesSrc,
  ] = await Promise.all([
    assets.createWetConcreteFloorMaterial(),
    assets.loadPbrMaterial('concrete_wall_001', 11, 3.2, {
      roughness: 0.94,
      metalness: 0.04,
      normalScale: 1.0,
      color: 0xb6bcc2,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 0.75, 2.8, {
      roughness: 0.93,
      metalness: 0.05,
      normalScale: 1.05,
      color: 0x9ea5ac,
    }),
    assets.loadPbrMaterial('concrete_wall_001', 1.2, 1.9, {
      roughness: 0.95,
      metalness: 0.04,
      normalScale: 1.08,
      color: 0x8a9096,
    }),
    assets.loadPbrMaterial('brick_wall_001', 14.0, 2.5, {
      roughness: 0.94,
      metalness: 0.04,
      normalScale: 1.12,
      color: 0xc8c0b8,
    }),
    assets.loadPbrMaterial('brick_wall_001', 10.5, 2.5, {
      roughness: 0.94,
      metalness: 0.04,
      normalScale: 1.12,
      color: 0xc8c0b8,
    }),
    assets.loadPbrMaterial('rusty_metal', 4, 1, {
      roughness: 0.82,
      metalness: 0.85,
      normalScale: 1.0,
    }),
    assets.loadProp('caged_hanging_light.glb'),
    assets.loadProp('fluorescent_light.glb'),
    assets.loadProp('generator.glb'),
    assets.loadProp('industrial_pipes.glb'),
  ]);

  const destructibleBrickMat = brickLongMat.clone();
  if (destructibleBrickMat.map) {
    destructibleBrickMat.map = destructibleBrickMat.map.clone();
    destructibleBrickMat.map.repeat.set(1.5, 1.9);
    destructibleBrickMat.map.needsUpdate = true;
  }

  const colliders: AabbDef[] = [];
  const destructibleSpawns: DestructibleSpawnDef[] = [];
  const bay = new THREE.Group();

  const arenaHalfX = 24;
  const arenaHalfZ = 18;
  const wallH = 6.0;

  // 1. Floor (48m x 36m)
  const floor = new THREE.Mesh(ensureUv2(new THREE.PlaneGeometry(48, 36)), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  bay.add(floor);

  // 2. Skylight Roof Deck at y = 6.0m (4 large 10m x 4.4m skylights along central corridor)
  const skylights: SkylightDef[] = [
    { x: 0, z: 10.2, w: 10, d: 4.4 },
    { x: 0, z: 3.4, w: 10, d: 4.4 },
    { x: 0, z: -3.4, w: 10, d: 4.4 },
    { x: 0, z: -10.2, w: 10, d: 4.4 },
  ];

  const ceilingGeos: THREE.BufferGeometry[] = [];
  const addCeilingStrip = (w: number, d: number, cx: number, cz: number) => {
    const g = ensureUv2(new THREE.PlaneGeometry(w, d));
    g.rotateX(Math.PI / 2);
    g.translate(cx, wallH, cz);
    ceilingGeos.push(g);
  };
  // West (x=-24..-5) & East (x=5..24) roof decks
  addCeilingStrip(19, 36, -14.5, 0);
  addCeilingStrip(19, 36, 14.5, 0);
  // Central spans between skylight wells (wells: 8.0..12.4, 1.2..5.6, -5.6..-1.2, -12.4..-8.0)
  addCeilingStrip(10, 5.6, 0, 15.2);
  addCeilingStrip(10, 2.4, 0, 6.8);
  addCeilingStrip(10, 2.4, 0, 0.0);
  addCeilingStrip(10, 2.4, 0, -6.8);
  addCeilingStrip(10, 5.6, 0, -15.2);

  const mergedCeiling = new THREE.Mesh(mergeGeometries(ceilingGeos), wallMat);
  mergedCeiling.castShadow = true;
  mergedCeiling.receiveShadow = true;
  bay.add(mergedCeiling);

  // 3. Perimeter Walls (48m x 36m x 6.0m)
  const northWall = new THREE.Mesh(ensureUv2(new THREE.PlaneGeometry(48, wallH)), brickLongMat);
  northWall.position.set(0, wallH * 0.5, -arenaHalfZ);
  northWall.receiveShadow = true;
  bay.add(northWall);

  const southWall = new THREE.Mesh(ensureUv2(new THREE.PlaneGeometry(48, wallH)), brickLongMat);
  southWall.position.set(0, wallH * 0.5, arenaHalfZ);
  southWall.rotation.y = Math.PI;
  southWall.receiveShadow = true;
  bay.add(southWall);

  // East & West Clerestory Side Walls (6 open daylight windows per side at y = 4.0..5.4)
  const sideWallGeos: THREE.BufferGeometry[] = [];
  const addSidePanel = (d: number, h: number, x: number, y: number, z: number, rotY: number) => {
    const g = ensureUv2(new THREE.PlaneGeometry(d, h));
    g.rotateY(rotY);
    g.translate(x, y, z);
    sideWallGeos.push(g);
  };
  for (const [xPos, rotY] of [
    [-arenaHalfX, Math.PI / 2],
    [arenaHalfX, -Math.PI / 2],
  ] as [number, number][]) {
    addSidePanel(36, 4.0, xPos, 2.0, 0, rotY);
    addSidePanel(36, 0.6, xPos, 5.7, 0, rotY);
    for (const mz of [-15, -10, -5, 0, 5, 10, 15]) {
      addSidePanel(1.1, 1.4, xPos, 4.7, mz, rotY);
    }
  }
  const mergedSideWalls = new THREE.Mesh(mergeGeometries(sideWallGeos), brickShortMat);
  mergedSideWalls.receiveShadow = true;
  mergedSideWalls.castShadow = true;
  bay.add(mergedSideWalls);

  // 4. Symmetrical Concrete Structural Pillars (12 pillars -> 1 draw call)
  const pillars: [number, number][] = [
    [-11.5, 11.5],
    [11.5, 11.5],
    [-11.5, 4.0],
    [11.5, 4.0],
    [-11.5, -4.0],
    [11.5, -4.0],
    [-11.5, -11.5],
    [11.5, -11.5],
    [-5.2, 11.5],
    [5.2, 11.5],
    [-5.2, -11.5],
    [5.2, -11.5],
  ];
  const pillarGeos: THREE.BufferGeometry[] = [];
  for (const [px, pz] of pillars) {
    const g = ensureUv2(new THREE.BoxGeometry(0.7, wallH, 0.7));
    g.translate(px, wallH * 0.5, pz);
    pillarGeos.push(g);
    colliders.push({
      min: [px - 0.35, 0, pz - 0.35],
      max: [px + 0.35, wallH, pz + 0.35],
    });
  }
  const mergedPillars = new THREE.Mesh(mergeGeometries(pillarGeos), pillarMat);
  mergedPillars.castShadow = true;
  mergedPillars.receiveShadow = true;
  bay.add(mergedPillars);

  // Overhead non-colliding concrete breach lintels (so blowing walls leaves clean breach portals!)
  const headerGeos: THREE.BufferGeometry[] = [];
  const addHeader = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = ensureUv2(new THREE.BoxGeometry(w, h, d));
    g.translate(x, y, z);
    headerGeos.push(g);
  };
  // Alpha & Bravo breach headers
  addHeader(22.0, 2.3, 0.44, 0, 4.85, 10.5);
  addHeader(22.0, 2.3, 0.44, 0, 4.85, -10.5);
  // Central Killhouse crown ring (above y = 3.5..6.0)
  addHeader(8.8, 2.5, 0.44, 0, 4.75, 4.2);
  addHeader(8.8, 2.5, 0.44, 0, 4.75, -4.2);
  addHeader(0.44, 2.5, 8.8, -4.2, 4.75, 0);
  addHeader(0.44, 2.5, 8.8, 4.2, 4.75, 0);

  const mergedHeaders = new THREE.Mesh(mergeGeometries(headerGeos), partitionMat);
  mergedHeaders.castShadow = true;
  mergedHeaders.receiveShadow = true;
  bay.add(mergedHeaders);

  // 5. Rusted Steel Roof I-Beams, Skylight Curbs & Symmetrical Roll-up Bay Doors (1 draw call)
  const rustGeos: THREE.BufferGeometry[] = [];
  for (const bz of [-15.0, -10.0, -5.0, 0.0, 5.0, 10.0, 15.0]) {
    const beam = ensureUv2(new THREE.BoxGeometry(48, 0.3, 0.26));
    beam.translate(0, 5.85, bz);
    rustGeos.push(beam);
  }
  for (const sx of [-5.0, 5.0]) {
    const curb = ensureUv2(new THREE.BoxGeometry(0.2, 0.36, 36));
    curb.translate(sx, 5.86, 0);
    rustGeos.push(curb);
  }
  // North & South cargo shutter bay doors (visual landmarks for Bravo vs Alpha spawn)
  for (const [dx, dz] of [
    [-8.5, -17.92],
    [8.5, -17.92],
    [-8.5, 17.92],
    [8.5, 17.92],
  ] as [number, number][]) {
    const door = ensureUv2(new THREE.BoxGeometry(5.2, 4.2, 0.16));
    door.translate(dx, 2.1, dz);
    rustGeos.push(door);
  }

  // Sunlit Volumetric Skylight Shafts + Suspended Warehouse Lights
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xf4f8ff,
    emissive: 0xffe4be,
    emissiveIntensity: 1.7,
  });
  const sunRayMat = new THREE.ShaderMaterial({
    vertexShader: GODRAY_VERT,
    fragmentShader: GODRAY_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xfff0d4) },
      uStrength: { value: 1.0 },
    },
  });
  const shaftGeo = new THREE.CylinderGeometry(1.9, 4.2, 5.8, 20, 1, true);

  for (const sk of skylights) {
    const shaft = new THREE.Mesh(shaftGeo, sunRayMat);
    shaft.position.set(sk.x - 0.7, 3.0, sk.z - 0.3);
    shaft.rotation.z = -0.14;
    shaft.rotation.x = 0.08;
    bay.add(shaft);
  }

  const addAnchoredFluorLight = (x: number, y: number, z: number) => {
    const fixture = fluorLightSrc.clone();
    fixture.position.set(x, y, z);
    bay.add(fixture);

    const dropLen = Math.max(0.2, 5.85 - y);
    for (const dx of [-0.45, 0.45]) {
      const rod = ensureUv2(new THREE.CylinderGeometry(0.025, 0.025, dropLen, 8));
      rod.translate(x + dx, y + dropLen * 0.5, z);
      rustGeos.push(rod);
    }

    const strip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 0.12), bulbMat);
    strip.position.set(x, y - 0.04, z);
    bay.add(strip);
  };

  for (const [lx, lz] of [
    [-15, 7],
    [15, 7],
    [-15, -7],
    [15, -7],
    [-15, 0],
    [15, 0],
  ] as [number, number][]) {
    addAnchoredFluorLight(lx, 4.95, lz);
  }

  for (const [cx, cz] of [
    [-6.5, -14.0],
    [6.5, 14.0],
  ] as [number, number][]) {
    const caged = cagedLightSrc.clone();
    caged.position.set(cx, 5.05, cz);
    bay.add(caged);
    const conduit = ensureUv2(new THREE.CylinderGeometry(0.025, 0.025, 0.9, 8));
    conduit.translate(cx, 5.5, cz);
    rustGeos.push(conduit);
  }

  const mergedRust = new THREE.Mesh(mergeGeometries(rustGeos), rustMat);
  mergedRust.castShadow = true;
  bay.add(mergedRust);

  // Static West Generators (against West perimeter wall, tight collider)
  for (const gz of [-5.5, 5.5]) {
    const gen = generatorSrc.clone();
    gen.position.set(-22.2, 0, gz);
    gen.rotation.y = Math.PI / 2;
    bay.add(gen);
    pushTightBoxCollider(gen, colliders);
  }

  // High Industrial Wall Piping (non-colliding perimeter detail)
  for (const pz of [-13.5, -7.0, 0.0, 7.0, 13.5]) {
    const pipeL = pipesSrc.clone();
    pipeL.position.set(-23.85, 3.1, pz);
    pipeL.rotation.y = Math.PI / 2;
    bay.add(pipeL);

    const pipeR = pipesSrc.clone();
    pipeR.position.set(23.85, 3.1, pz);
    pipeR.rotation.y = -Math.PI / 2;
    bay.add(pipeR);
  }

  // 6. Symmetrical Destructible Walls & Central Concrete Killhouse (46+ destructibles total!)
  // A) Alpha South Forward Breach Wall (z = 10.5) & Bravo North Forward Breach Wall (z = -10.5)
  for (const zLine of [10.5, -10.5]) {
    // Concrete wing flanks (leaving open center 4.4m arch x=-2.2..2.2 and outer lane arches)
    for (const wx of [-8.0, -3.2, 3.2, 8.0]) {
      destructibleSpawns.push({
        kind: 'concrete_wall',
        pos: [wx, 1.75, zLine],
        size: [2.0, 3.5, 0.44],
        maxHp: 145,
        blocksMovement: true,
      });
    }
    // Brick outer corridor walls
    for (const wx of [-19.0, -14.5, 14.5, 19.0]) {
      destructibleSpawns.push({
        kind: 'brick_wall',
        pos: [wx, 1.75, zLine],
        size: [2.2, 3.5, 0.44],
        maxHp: 135,
        blocksMovement: true,
      });
    }
  }

  // B) Central Killhouse Fortress (x ∈ [-4.2, 4.2], z ∈ [-4.2, 4.2]) — 12 blowable walls!
  // South & North faces (1.8m central doors at x=-0.9..0.9)
  for (const kz of [4.2, -4.2]) {
    for (const kx of [-2.4, 2.4]) {
      destructibleSpawns.push({
        kind: 'concrete_wall',
        pos: [kx, 1.75, kz],
        size: [2.6, 3.5, 0.44],
        maxHp: 155,
        blocksMovement: true,
      });
    }
  }
  // West & East faces (1.8m side doors at z=-0.9..0.9)
  for (const kx of [-4.2, 4.2]) {
    for (const kz of [-2.4, 2.4]) {
      destructibleSpawns.push({
        kind: 'brick_wall',
        pos: [kx, 1.75, kz],
        size: [0.44, 3.5, 2.6],
        maxHp: 145,
        blocksMovement: true,
      });
    }
  }
  // Mid Cross-Lanes Flanking Baffles (x = ±9.2, z = 0)
  for (const mx of [-9.2, 9.2]) {
    destructibleSpawns.push({
      kind: 'brick_wall',
      pos: [mx, 1.75, 0],
      size: [0.44, 3.5, 2.6],
      maxHp: 140,
      blocksMovement: true,
    });
  }

  // 7. Destructible Cover Props Across Alpha/Mid/Bravo & Flank Corridors
  // Concrete Road Barriers (axis-aligned, tight hitboxes)
  for (const [bx, bz] of [
    [-3.2, 13.6],
    [3.2, 13.6],
    [-3.2, -13.6],
    [3.2, -13.6],
    [-14.5, 4.5],
    [14.5, 4.5],
    [-14.5, -4.5],
    [14.5, -4.5],
  ] as [number, number][]) {
    destructibleSpawns.push({
      kind: 'barrier',
      pos: [bx, 0, bz],
      rotY: 0,
      maxHp: 115,
      blocksMovement: true,
    });
  }

  // Old Military Crates (break open cleanly for rush lanes)
  for (const [cx, cz, ry] of [
    [0.0, 1.8, 0],
    [0.0, -1.8, 0],
    [-18.0, 2.6, Math.PI / 2],
    [-18.0, -2.6, Math.PI / 2],
    [18.0, 2.6, Math.PI / 2],
    [18.0, -2.6, Math.PI / 2],
    [-6.5, 7.2, 0],
    [6.5, -7.2, 0],
  ] as [number, number, number][]) {
    destructibleSpawns.push({
      kind: 'crate',
      pos: [cx, 0, cz],
      rotY: ry,
      maxHp: 65,
      blocksMovement: true,
    });
  }

  // Industrial Steel Shelving along East Bay & West Corridor
  for (const [sx, sz, ry] of [
    [22.4, -5.5, -Math.PI / 2],
    [22.4, -1.8, -Math.PI / 2],
    [22.4, 2.2, -Math.PI / 2],
    [22.4, 6.0, -Math.PI / 2],
    [-22.4, -13.5, Math.PI / 2],
    [-22.4, 13.5, Math.PI / 2],
  ] as [number, number, number][]) {
    destructibleSpawns.push({
      kind: 'shelf',
      pos: [sx, 0, sz],
      rotY: ry,
      maxHp: 85,
      blocksMovement: true,
    });
  }

  // Worksite Floodlight Stands — destructible, ZERO invisible wall (blocksMovement: false)
  for (const [lx, lz, ry] of [
    [-7.5, 13.0, 0.65],
    [7.5, 13.0, -0.65],
    [-7.5, -13.0, 2.5],
    [7.5, -13.0, -2.5],
  ] as [number, number, number][]) {
    destructibleSpawns.push({
      kind: 'light_stand',
      pos: [lx, 0, lz],
      rotY: ry,
      maxHp: 30,
      blocksMovement: false,
    });
  }

  scene.add(bay);

  // 8. Procedural Equirectangular Daylight Sky Dome + Distant Industrial Skyline + Lighting Rig
  const skyGeo = new THREE.SphereGeometry(105, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uBlackout: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uBlackout;
      varying vec3 vDir;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 dayZenith = vec3(0.32, 0.49, 0.68);
        vec3 dayHorizon = vec3(0.76, 0.81, 0.86);
        vec3 nightZenith = vec3(0.03, 0.04, 0.06);
        vec3 nightHorizon = vec3(0.08, 0.09, 0.11);

        vec3 zen = mix(dayZenith, nightZenith, uBlackout);
        vec3 hor = mix(dayHorizon, nightHorizon, uBlackout);
        vec3 col = mix(hor, zen, pow(clamp(vDir.y, 0.0, 1.0), 0.55));

        vec2 cloudUv = vDir.xz / max(0.18, abs(vDir.y) + 0.18) * 1.4;
        float c = noise(cloudUv) * 0.65 + noise(cloudUv * 2.3) * 0.35;
        float cloudMask = smoothstep(0.45, 0.78, c) * smoothstep(0.02, 0.35, vDir.y);
        col = mix(col, mix(vec3(0.95, 0.96, 0.98), vec3(0.14, 0.16, 0.2), uBlackout), cloudMask * 0.55);

        vec3 sunDir = normalize(vec3(0.45, 0.78, 0.35));
        float sunAmt = max(0.0, dot(normalize(vDir), sunDir));
        col += vec3(1.0, 0.9, 0.74) * pow(sunAmt, 24.0) * 0.45 * (1.0 - uBlackout);
        col += vec3(1.0, 0.96, 0.88) * pow(sunAmt, 220.0) * 1.1 * (1.0 - uBlackout);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  // Distant industrial factory silhouettes & gantry cranes visible through skylights/windows
  const horizonGeos: THREE.BufferGeometry[] = [];
  const horizonBuildings: [number, number, number, number, number][] = [
    [-46, -42, 16, 18, 12],
    [-22, -48, 22, 14, 10],
    [18, -46, 18, 20, 12],
    [46, -38, 14, 15, 14],
    [-48, 0, 12, 16, 26],
    [48, 4, 12, 22, 24],
    [-44, 42, 18, 15, 12],
    [22, 46, 24, 18, 12],
  ];
  for (const [hx, hz, hw, hh, hd] of horizonBuildings) {
    const b = new THREE.BoxGeometry(hw, hh, hd);
    b.translate(hx, hh * 0.5 - 2.0, hz);
    horizonGeos.push(b);
  }
  const mergedHorizon = new THREE.Mesh(
    mergeGeometries(horizonGeos),
    new THREE.MeshBasicMaterial({ color: 0x5c6672 })
  );
  scene.add(mergedHorizon);

  const hemiLight = new THREE.HemisphereLight(0xdceeff, 0x766e63, 1.2);
  scene.add(hemiLight);

  const sunTarget = new THREE.Object3D();
  sunTarget.position.set(0, 0, 0);
  scene.add(sunTarget);

  const sunLight = new THREE.DirectionalLight(0xfff1dc, 2.85);
  sunLight.position.set(14.0, 24.0, 10.0);
  sunLight.target = sunTarget;
  sunLight.castShadow = true;
  sunLight.shadow.camera.left = -26;
  sunLight.shadow.camera.right = 26;
  sunLight.shadow.camera.top = 20;
  sunLight.shadow.camera.bottom = -20;
  sunLight.shadow.camera.near = 2.0;
  sunLight.shadow.camera.far = 56.0;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  const westFill = new THREE.PointLight(0xd6e6f5, 6.0, 28, 1.35);
  westFill.position.set(-16.0, 4.8, 0.0);
  scene.add(westFill);

  const eastFill = new THREE.PointLight(0xffe7cb, 6.0, 28, 1.35);
  eastFill.position.set(16.0, 4.8, 0.0);
  scene.add(eastFill);

  // 9. 32 Dynamic 128Hz Physics Props
  const dynamicPropSpawns: DynamicPropSpawnDef[] = [
    { kind: 'wet_floor_sign', pos: [-1.4, 0, 12.2], rotY: 0.3 },
    { kind: 'wet_floor_sign', pos: [1.4, 0, -12.2], rotY: -2.8 },
    { kind: 'wet_floor_sign', pos: [-6.5, 0, 1.0], rotY: 0.5 },
    { kind: 'wet_floor_sign', pos: [6.5, 0, -1.0], rotY: -0.7 },
    { kind: 'jerrycan', pos: [-20.0, 0, -4.5], rotY: 0.2 },
    { kind: 'jerrycan', pos: [-20.0, 0, 4.5], rotY: -0.4 },
    { kind: 'jerrycan', pos: [19.8, 0, -4.5], rotY: 0.7 },
    { kind: 'jerrycan', pos: [19.8, 0, 4.5], rotY: 1.4 },
    { kind: 'jerrycan', pos: [-1.8, 0, 0.0], rotY: -0.2 },
    { kind: 'jerrycan', pos: [1.8, 0, 0.0], rotY: 0.8 },
    { kind: 'old_tyre', pos: [-10.2, 0, 8.5], rotY: 0.1 },
    { kind: 'old_tyre', pos: [10.2, 0, 8.5], rotY: 1.2 },
    { kind: 'old_tyre', pos: [-10.2, 0, -8.5], rotY: 0.8 },
    { kind: 'old_tyre', pos: [10.2, 0, -8.5], rotY: 0.4 },
    { kind: 'old_tyre', pos: [20.2, 0, 0.0], rotY: 0.6 },
    { kind: 'old_tyre', pos: [-20.2, 0, 0.0], rotY: 1.5 },
    { kind: 'cardboard_box', pos: [-1.6, 0, 6.2], rotY: 0.4 },
    { kind: 'cardboard_box', pos: [1.6, 0, -6.2], rotY: -0.4 },
    { kind: 'cardboard_box', pos: [-13.5, 0, 13.0], rotY: 0.25 },
    { kind: 'cardboard_box', pos: [13.5, 0, -13.0], rotY: -0.35 },
    { kind: 'cardboard_box', pos: [13.5, 0, 13.0], rotY: -0.2 },
    { kind: 'cardboard_box', pos: [-13.5, 0, -13.0], rotY: 0.6 },
    { kind: 'cardboard_box', pos: [-6.8, 0, -3.0], rotY: 0.5 },
    { kind: 'cardboard_box', pos: [6.8, 0, 3.0], rotY: -0.5 },
    { kind: 'ammo_box', pos: [1.2, 0, 12.6], rotY: 0.25 },
    { kind: 'ammo_box', pos: [-1.2, 0, -12.6], rotY: -0.3 },
    { kind: 'ammo_box', pos: [-2.4, 0, 2.4], rotY: 0.1 },
    { kind: 'ammo_box', pos: [2.4, 0, -2.4], rotY: 0.7 },
    { kind: 'ammo_box', pos: [16.5, 0, -1.2], rotY: -0.6 },
    { kind: 'ammo_box', pos: [-16.5, 0, 1.2], rotY: 0.35 },
    { kind: 'ammo_box', pos: [-8.5, 0, 14.5], rotY: 0.5 },
    { kind: 'ammo_box', pos: [8.5, 0, -14.5], rotY: -0.5 },
  ];

  // 10. 24 Symmetrical Explosive Red Barrels (Respawn in 1v1 TDM)
  const barrelSpawns: [number, number, number][] = [
    [-6.6, 0, 11.4],
    [6.6, 0, 11.4],
    [-16.2, 0, 11.4],
    [16.2, 0, 11.4],
    [-6.6, 0, -11.4],
    [6.6, 0, -11.4],
    [-16.2, 0, -11.4],
    [16.2, 0, -11.4],
    [-3.2, 0, 5.4],
    [3.2, 0, 5.4],
    [-3.2, 0, -5.4],
    [3.2, 0, -5.4],
    [-5.4, 0, 2.2],
    [-5.4, 0, -2.2],
    [5.4, 0, 2.2],
    [5.4, 0, -2.2],
    [-10.4, 0, 1.6],
    [10.4, 0, -1.6],
    [-17.5, 0, 6.5],
    [17.5, 0, 6.5],
    [-17.5, 0, -6.5],
    [17.5, 0, -6.5],
    [0.0, 0, 7.6],
    [0.0, 0, -7.6],
  ];

  // 11. 20 Hostile Bot Spawns (Active in Solo Warmup, auto-hidden in 1v1 TDM)
  const botSpawns: BotSpawnDef[] = [
    { pos: [-1.4, 0, 7.6], peek: [1.3, 0.3], yaw: 0 },
    { pos: [1.4, 0, 7.2], peek: [-1.3, 0.3], yaw: 0 },
    { pos: [-7.2, 0, 7.8], peek: [1.2, 0.4], yaw: 0 },
    { pos: [7.2, 0, 7.8], peek: [-1.2, 0.4], yaw: 0 },
    { pos: [-16.5, 0, 7.0], peek: [1.2, 0.5], yaw: 0 },
    { pos: [16.5, 0, 7.0], peek: [-1.2, 0.5], yaw: 0 },
    { pos: [-2.2, 0, 1.4], peek: [1.1, 0.3], yaw: 0 },
    { pos: [2.2, 0, -1.4], peek: [-1.1, 0.3], yaw: 0 },
    { pos: [-7.4, 0, 0.4], peek: [1.2, 0.4], yaw: 0 },
    { pos: [7.4, 0, -0.4], peek: [-1.2, 0.4], yaw: 0 },
    { pos: [-16.0, 0, 0.0], peek: [1.3, 0.5], yaw: 0 },
    { pos: [16.0, 0, 0.0], peek: [-1.3, 0.5], yaw: 0 },
    { pos: [-6.5, 0, -6.2], peek: [1.2, 0.4], yaw: 0 },
    { pos: [6.5, 0, -6.2], peek: [-1.2, 0.4], yaw: 0 },
    { pos: [-16.2, 0, -7.0], peek: [1.2, 0.4], yaw: 0 },
    { pos: [16.2, 0, -7.0], peek: [-1.2, 0.4], yaw: 0 },
    { pos: [-3.2, 0, -14.0], peek: [1.2, 0.3], yaw: 0 },
    { pos: [3.2, 0, -14.0], peek: [-1.2, 0.3], yaw: 0 },
    { pos: [-14.2, 0, -13.5], peek: [1.1, 0.4], yaw: 0 },
    { pos: [14.2, 0, -13.5], peek: [-1.1, 0.4], yaw: 0 },
  ];

  let prevShadowSize = 0;
  let blackoutActive = false;

  return {
    arenaHalfX,
    arenaHalfZ,
    pillars,
    skylights,
    colliders,
    destructibleSpawns,
    wallMats: {
      concreteMat: partitionMat,
      brickMat: destructibleBrickMat,
    },
    botSpawns,
    barrelSpawns,
    dynamicPropSpawns,
    sunLight,
    setBlackout(active: boolean) {
      blackoutActive = active;
      skyMat.uniforms.uBlackout.value = active ? 1.0 : 0.0;
      (mergedHorizon.material as THREE.MeshBasicMaterial).color.setHex(active ? 0x161a20 : 0x5c6672);
      if (active) {
        sunLight.intensity = 0.25;
        hemiLight.intensity = 0.26;
        westFill.color.setHex(0xff8c32);
        westFill.intensity = 3.2;
        eastFill.color.setHex(0xff7728);
        eastFill.intensity = 3.2;
        bulbMat.emissiveIntensity = 0.08;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.setHex(0x16191e);
          scene.fog.density = 0.022;
        }
      } else {
        sunLight.intensity = 2.85;
        hemiLight.intensity = 1.2;
        westFill.color.setHex(0xd6e6f5);
        westFill.intensity = 6.0;
        eastFill.color.setHex(0xffe7cb);
        eastFill.intensity = 6.0;
        bulbMat.emissiveIntensity = 1.7;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.setHex(0xb8c5d0);
          scene.fog.density = 0.012;
        }
      }
    },
    updateLights(elapsedSec: number, overheadShadows: boolean, shadowMapSize: number) {
      if (sunLight.castShadow !== overheadShadows) {
        sunLight.castShadow = overheadShadows;
      }
      if (overheadShadows && prevShadowSize !== shadowMapSize) {
        prevShadowSize = shadowMapSize;
        sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
        sunLight.shadow.map?.dispose();
        sunLight.shadow.map = null;
      }
      sunRayMat.uniforms.uStrength.value = blackoutActive
        ? 0.08
        : 0.94 + Math.sin(elapsedSec * 0.7) * 0.06;
    },
  };
}
