import * as THREE from 'three';
import { computeAdsPresentation } from '../core/adsAlignment.ts';
import { FEEL_CONFIG } from '../core/feelConfig.ts';
import { computeSpringSubsteps, MAX_REALTIME_DT } from '../core/framePacer.ts';
import { AssetStore, type CharacterAsset } from '../engine/assets.ts';
import {
  ViewmodelAnimatorState,
  type ViewmodelAnimCommand,
  type ViewmodelClipName,
} from './viewmodelAnimatorState.ts';

const VOLUMETRIC_VERT = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vAlong;
  void main() {
    vAlong = clamp((1.0 - (position.y + 4.5) / 9.0), 0.0, 1.0);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const VOLUMETRIC_FRAG = /* glsl */ `
  uniform float uIntensity;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vAlong;
  void main() {
    vec3 viewDir = normalize(vViewPos);
    float fresnel = pow(abs(dot(normalize(vNormalView), viewDir)), 1.9);
    float fade = pow(1.0 - vAlong, 1.85) * smoothstep(0.09, 0.30, vAlong);
    float alpha = fresnel * fade * 0.075 * uIntensity;
    gl_FragColor = vec4(1.0, 0.94, 0.84, alpha);
  }
`;

function createFlashTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Compact translucent warm core halo (no oversized orange disc)
  const halo = ctx.createRadialGradient(64, 64, 2, 64, 64, 34);
  halo.addColorStop(0, 'rgba(255, 252, 232, 0.92)');
  halo.addColorStop(0.35, 'rgba(255, 192, 92, 0.55)');
  halo.addColorStop(0.75, 'rgba(235, 110, 30, 0.14)');
  halo.addColorStop(1, 'rgba(220, 70, 10, 0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  // 6 asymmetric jagged flame tongues for realistic gunpowder blast silhouette
  const spikes = [
    { angle: 0.15, len: 56, width: 10 },
    { angle: 1.18, len: 46, width: 8 },
    { angle: 2.08, len: 54, width: 9 },
    { angle: 3.12, len: 48, width: 9 },
    { angle: 4.18, len: 52, width: 8 },
    { angle: 5.25, len: 44, width: 7 },
  ];
  ctx.save();
  ctx.translate(64, 64);
  for (const s of spikes) {
    ctx.save();
    ctx.rotate(s.angle);
    const g = ctx.createLinearGradient(0, 0, s.len, 0);
    g.addColorStop(0, 'rgba(255, 255, 240, 0.95)');
    g.addColorStop(0.4, 'rgba(255, 200, 96, 0.78)');
    g.addColorStop(0.8, 'rgba(240, 105, 24, 0.25)');
    g.addColorStop(1, 'rgba(220, 60, 10, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -s.width * 0.45);
    ctx.lineTo(s.len * 0.52, -s.width * 0.28);
    ctx.lineTo(s.len, 0);
    ctx.lineTo(s.len * 0.52, s.width * 0.28);
    ctx.lineTo(0, s.width * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWalnutTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#472816';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    const wave = Math.sin(y * 0.08) * 14 + Math.sin(y * 0.23) * 6;
    const tone = Math.floor(38 + (Math.sin(y * 0.14 + wave * 0.05) * 0.5 + 0.5) * 28);
    ctx.fillStyle = `rgb(${tone + 26}, ${Math.floor(tone * 0.58 + 10)}, ${Math.floor(tone * 0.32 + 5)})`;
    ctx.fillRect(0, y, 256, 2);
  }
  ctx.strokeStyle = 'rgba(18, 8, 4, 0.32)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 36; i++) {
    ctx.beginPath();
    const y0 = (i / 36) * 256;
    ctx.moveTo(0, y0);
    ctx.bezierCurveTo(85, y0 + Math.sin(i) * 10, 170, y0 - Math.cos(i) * 10, 256, y0 + Math.sin(i * 1.7) * 6);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createBakeliteGripTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5a2417';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle Soviet bakelite marbling + diamond checkering
  ctx.strokeStyle = 'rgba(32, 10, 6, 0.48)';
  ctx.lineWidth = 1;
  for (let i = -128; i < 256; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, 128);
    ctx.lineTo(i + 128, 0);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Multi-part composite Makarov 9x18 PM sidearm fallback (used when
 * `public/assets/weapons/makarov_pistol.glb` is not present).
 * Seated cleanly at `Trigger_j_054` with a support-hand IK anchor on the grip.
 */
function buildCompositeMakarov(steelMat: THREE.MeshStandardMaterial): {
  group: THREE.Group;
  slideMesh: THREE.Group;
  leftHandAnchor: THREE.Object3D;
} {
  const g = new THREE.Group();
  const bluedMat = steelMat.clone();
  bluedMat.color.setHex(0x262c34);
  bluedMat.roughness = 0.30;
  bluedMat.metalness = 0.88;

  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x181c21,
    roughness: 0.42,
    metalness: 0.85,
  });
  const bakeliteTex = createBakeliteGripTexture();
  const bakeliteMat = new THREE.MeshStandardMaterial({
    color: 0x6f2d1c,
    map: bakeliteTex,
    roughness: 0.62,
    metalness: 0.08,
  });
  const boreMat = new THREE.MeshStandardMaterial({
    color: 0x090a0c,
    roughness: 0.92,
    metalness: 0.1,
  });
  const tritiumMat = new THREE.MeshStandardMaterial({
    color: 0x9ef59e,
    emissive: 0x52cc58,
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });

  // Lower steel frame + dust cover + trigger guard
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.022, 0.158), bluedMat);
  frame.position.set(0, -0.008, -0.044);
  g.add(frame);

  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.0175, 0.0032, 6, 14, Math.PI * 1.15), darkSteelMat);
  guard.rotation.y = Math.PI / 2;
  guard.rotation.z = Math.PI;
  guard.position.set(0, -0.028, -0.039);
  g.add(guard);

  const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.019, 0.008), darkSteelMat);
  trigger.position.set(0, -0.025, -0.036);
  trigger.rotation.x = 0.32;
  g.add(trigger);

  // Reciprocating rounded slide + ejection port + rear serrations + 3-dot tritium sights
  const slideMesh = new THREE.Group();
  const slideBody = new THREE.Mesh(new THREE.BoxGeometry(0.0275, 0.027, 0.172), bluedMat);
  slideBody.position.set(0, 0.013, -0.048);
  slideMesh.add(slideBody);

  const slideTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0138, 0.0138, 0.172, 12), bluedMat);
  slideTop.rotation.x = Math.PI / 2;
  slideTop.position.set(0, 0.024, -0.048);
  slideMesh.add(slideTop);

  // Dark recessed ejection port on right side of slide
  const ejectionPort = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.014, 0.042), boreMat);
  ejectionPort.position.set(0.012, 0.019, -0.036);
  slideMesh.add(ejectionPort);

  // Rear slide serrations
  for (let i = 0; i < 6; i++) {
    const groove = new THREE.Mesh(new THREE.BoxGeometry(0.029, 0.018, 0.0022), darkSteelMat);
    groove.position.set(0, 0.013, 0.002 + i * 0.0052);
    slideMesh.add(groove);
  }

  // Rear notch sight with dual tritium dots
  const rearSightL = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0075, 0.009), darkSteelMat);
  rearSightL.position.set(-0.0062, 0.0385, 0.026);
  const rearSightR = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0075, 0.009), darkSteelMat);
  rearSightR.position.set(0.0062, 0.0385, 0.026);
  const rearDotL = new THREE.Mesh(new THREE.SphereGeometry(0.0014, 6, 6), tritiumMat);
  rearDotL.position.set(-0.0062, 0.0392, 0.0308);
  const rearDotR = new THREE.Mesh(new THREE.SphereGeometry(0.0014, 6, 6), tritiumMat);
  rearDotR.position.set(0.0062, 0.0392, 0.0308);
  slideMesh.add(rearSightL, rearSightR, rearDotL, rearDotR);

  // Front blade sight with center tritium dot
  const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.0038, 0.0085, 0.012), darkSteelMat);
  frontSight.position.set(0, 0.0385, -0.124);
  const frontDot = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 6, 6), tritiumMat);
  frontDot.position.set(0, 0.0402, -0.118);
  slideMesh.add(frontSight, frontDot);

  // Safety lever on left rear of slide
  const safety = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.007, 0.018), darkSteelMat);
  safety.position.set(-0.015, 0.016, 0.015);
  slideMesh.add(safety);

  g.add(slideMesh);

  // Fixed barrel + chamber breech + dark muzzle crown
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0072, 0.095, 12), bluedMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.012, -0.114);
  g.add(barrel);

  const muzzleCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.006, 8), boreMat);
  muzzleCrown.rotation.x = Math.PI / 2;
  muzzleCrown.position.set(0, 0.012, -0.161);
  g.add(muzzleCrown);

  // Classic Soviet reddish-brown bakelite wraparound grip + mag floorplate + spurred hammer
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.029, 0.096, 0.043), bakeliteMat);
  grip.position.set(0, -0.056, 0.013);
  grip.rotation.x = -0.24;
  g.add(grip);

  const magFloor = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.008, 0.042), darkSteelMat);
  magFloor.position.set(0, -0.104, 0.025);
  magFloor.rotation.x = -0.24;
  g.add(magFloor);

  const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.015, 0.017), darkSteelMat);
  hammer.position.set(0, 0.014, 0.041);
  hammer.rotation.x = -0.45;
  g.add(hammer);

  // Support-hand wrist IK target so LeftHand_028 clasps the grip cleanly in two-handed stance
  const leftHandAnchor = new THREE.Object3D();
  leftHandAnchor.position.set(-0.042, -0.072, 0.042);
  g.add(leftHandAnchor);

  return { group: g, slideMesh, leftHandAnchor };
}

/**
 * Multi-part composite Winchester Model 12 Trench Shotgun fallback (used when
 * `public/assets/weapons/shotgun_model12.glb` is not present).
 * Features walnut wood-grain furniture, parkerized steel barrel/heatshield,
 * exposed crimson 12G shell inside ejection window, and a pump-attached left-hand IK anchor.
 */
function buildCompositeModel12(steelMat: THREE.MeshStandardMaterial): {
  group: THREE.Group;
  pumpMesh: THREE.Group;
  leftHandAnchor: THREE.Object3D;
} {
  const g = new THREE.Group();
  const parkerizedMat = steelMat.clone();
  parkerizedMat.color.setHex(0x2a2f35);
  parkerizedMat.roughness = 0.40;
  parkerizedMat.metalness = 0.86;

  const darkIronMat = new THREE.MeshStandardMaterial({
    color: 0x171a1f,
    roughness: 0.48,
    metalness: 0.82,
  });
  const walnutTex = createWalnutTexture();
  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0x623b23,
    map: walnutTex,
    roughness: 0.64,
    metalness: 0.06,
  });
  const boltMat = new THREE.MeshStandardMaterial({
    color: 0x8a929b,
    roughness: 0.22,
    metalness: 0.94,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xb88f3e,
    roughness: 0.44,
    metalness: 0.78,
  });
  const shellHullMat = new THREE.MeshStandardMaterial({
    color: 0xa2181d,
    roughness: 0.42,
    metalness: 0.08,
  });
  const boreMat = new THREE.MeshStandardMaterial({
    color: 0x070809,
    roughness: 0.95,
  });

  // Rounded steel Model 12 receiver + recessed ejection window + exposed bolt/shell
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.225), parkerizedMat);
  receiver.position.set(0, 0.005, 0.0);
  g.add(receiver);

  const receiverCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.225, 12), parkerizedMat);
  receiverCrown.rotation.x = Math.PI / 2;
  receiverCrown.position.set(0, 0.036, 0.0);
  g.add(receiverCrown);

  const portRecess = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.024, 0.078), boreMat);
  portRecess.position.set(0.0215, 0.017, -0.012);
  g.add(portRecess);

  const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.020, 0.056), boltMat);
  bolt.position.set(0.0228, 0.017, -0.005);
  g.add(bolt);

  // Subtle glimpse of loaded crimson 12G shell inside receiver loading gate
  const chamberedShell = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.045, 8), shellHullMat);
  chamberedShell.rotation.x = Math.PI / 2;
  chamberedShell.position.set(0.015, 0.014, -0.022);
  g.add(chamberedShell);

  // Trigger guard + curved trigger at rear of receiver (seated in right hand)
  const triggerGuard = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0038, 6, 14, Math.PI * 1.1), darkIronMat);
  triggerGuard.rotation.y = Math.PI / 2;
  triggerGuard.rotation.z = Math.PI;
  triggerGuard.position.set(0, -0.035, 0.112);
  g.add(triggerGuard);

  const triggerBlade = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.022, 0.009), darkIronMat);
  triggerBlade.position.set(0, -0.033, 0.115);
  triggerBlade.rotation.x = 0.28;
  g.add(triggerBlade);

  // Heavy 12-gauge barrel + dark bore + perforated trench heatshield + underbarrel tube magazine
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.015, 0.56, 14), parkerizedMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.024, -0.39);
  g.add(barrel);

  const muzzleBore = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.01, 10), boreMat);
  muzzleBore.rotation.x = Math.PI / 2;
  muzzleBore.position.set(0, 0.024, -0.668);
  g.add(muzzleBore);

  const heatShield = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0185, 0.0195, 0.36, 14, 1, true, -Math.PI * 0.65, Math.PI * 1.3),
    darkIronMat
  );
  heatShield.rotation.x = Math.PI / 2;
  heatShield.position.set(0, 0.024, -0.43);
  g.add(heatShield);

  // Heatshield cooling vent accents along top ridge
  for (let i = 0; i < 8; i++) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.003, 0.016), boreMat);
    vent.position.set(0, 0.0415, -0.28 - i * 0.038);
    g.add(vent);
  }

  const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.46, 12), parkerizedMat);
  magTube.rotation.x = Math.PI / 2;
  magTube.position.set(0, -0.008, -0.34);
  g.add(magTube);

  const magCap = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.022, 12), darkIronMat);
  magCap.rotation.x = Math.PI / 2;
  magCap.position.set(0, -0.008, -0.575);
  g.add(magCap);

  // Dual heavy trench barrel/bayonet lug clamps
  const frontClamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.056, 0.028), darkIronMat);
  frontClamp.position.set(0, 0.008, -0.54);
  const midClamp = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.052, 0.018), darkIronMat);
  midClamp.position.set(0, 0.008, -0.42);
  g.add(frontClamp, midClamp);

  // Brass bead sight on raised pedestal
  const beadBase = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.006, 0.014), darkIronMat);
  beadBase.position.set(0, 0.040, -0.648);
  const brassBead = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 8, 8), brassMat);
  brassBead.position.set(0, 0.045, -0.648);
  g.add(beadBase, brassBead);

  // Corrugated walnut pump forend + steel action bar + left-hand IK anchor
  const pumpMesh = new THREE.Group();
  const forendCore = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.175, 12), walnutMat);
  forendCore.rotation.x = Math.PI / 2;
  pumpMesh.add(forendCore);
  for (let i = -3; i <= 3; i++) {
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.0258, 0.0258, 0.012, 12), walnutMat);
    rib.rotation.x = Math.PI / 2;
    rib.position.z = i * 0.0225;
    pumpMesh.add(rib);
  }
  const actionBar = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.009, 0.24), darkIronMat);
  actionBar.position.set(-0.018, 0.004, 0.12);
  pumpMesh.add(actionBar);

  // Left-hand IK anchor moves with pumpMesh during every pump rack!
  const leftHandAnchor = new THREE.Object3D();
  leftHandAnchor.position.set(-0.046, -0.046, 0.045);
  pumpMesh.add(leftHandAnchor);

  pumpMesh.position.set(0, -0.008, -0.26);
  g.add(pumpMesh);

  // Walnut pistol-grip wrist + buttstock + steel recoil buttplate
  const stockWrist = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.056, 0.165), walnutMat);
  stockWrist.position.set(0, -0.026, 0.18);
  stockWrist.rotation.x = 0.28;
  g.add(stockWrist);

  const stockBody = new THREE.Mesh(new THREE.BoxGeometry(0.041, 0.098, 0.23), walnutMat);
  stockBody.position.set(0, -0.054, 0.345);
  stockBody.rotation.x = 0.08;
  g.add(stockBody);

  const buttPlate = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.10, 0.014), darkIronMat);
  buttPlate.position.set(0, -0.062, 0.462);
  buttPlate.rotation.x = 0.08;
  g.add(buttPlate);

  return { group: g, pumpMesh, leftHandAnchor };
}

function normalizeWeaponAttachment(
  raw: THREE.Group,
  targetLengthMeters: number,
  rotY: number,
  rotZ = 0
): THREE.Group {
  raw.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.frustumCulled = false;
      obj.castShadow = false;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
          m.roughness = Math.max(0.28, m.roughness);
          m.envMapIntensity = Math.max(0.85, m.envMapIntensity);
        }
      }
    }
  });

  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const sz = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(sz);
  box.getCenter(center);
  const maxDim = Math.max(sz.x, sz.y, sz.z, 0.01);
  const scale = targetLengthMeters / maxDim;

  const pivot = new THREE.Group();
  raw.position.sub(center);
  pivot.add(raw);
  pivot.scale.setScalar(scale);

  const holder = new THREE.Group();
  holder.rotation.set(0, rotY, rotZ);
  holder.add(pivot);
  holder.updateMatrixWorld(true);
  return holder;
}

/**
 * Multi-part composite M357 Magnum 6-inch Revolver (Slot 4 unlockable):
 * brushed satin steel ventilated barrel, rotating 6-chamber fluted cylinder,
 * hammer spur, full underlug, and checkered walnut grip with left-hand IK anchor.
 */
function buildCompositeMagnum(): {
  group: THREE.Group;
  cylinder: THREE.Group;
  leftHandAnchor: THREE.Object3D;
} {
  const g = new THREE.Group();
  const brushedSteel = new THREE.MeshStandardMaterial({
    color: 0x9aa2ab,
    roughness: 0.28,
    metalness: 0.88,
  });
  const darkSteel = new THREE.MeshStandardMaterial({
    color: 0x262a30,
    roughness: 0.42,
    metalness: 0.82,
  });
  const walnut = new THREE.MeshStandardMaterial({
    map: createWalnutTexture(),
    color: 0x6b3e24,
    roughness: 0.68,
    metalness: 0.06,
  });
  const tritiumAmber = new THREE.MeshBasicMaterial({ color: 0xe8a445 });

  // Main frame + recoil shield
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.056, 0.115), brushedSteel);
  frame.position.set(0, 0.012, -0.025);
  g.add(frame);

  // Top strap over cylinder
  const topStrap = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.014, 0.095), brushedSteel);
  topStrap.position.set(0, 0.044, -0.048);
  g.add(topStrap);

  // Heavy 6-inch ventilated rib barrel + full underlug shroud
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.185, 14), brushedSteel);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.034, -0.175);
  g.add(barrel);

  const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.014, 10), darkSteel);
  bore.rotation.x = Math.PI / 2;
  bore.position.set(0, 0.034, -0.264);
  g.add(bore);

  const underlug = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.024, 0.176), brushedSteel);
  underlug.position.set(0, 0.017, -0.172);
  g.add(underlug);

  const topRib = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.012, 0.182), darkSteel);
  topRib.position.set(0, 0.048, -0.175);
  g.add(topRib);

  // Ventilated rib cutouts (3 dark vent slots)
  for (const vz of [-0.125, -0.172, -0.218]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.006, 0.028), darkSteel);
    vent.position.set(0, 0.044, vz);
    g.add(vent);
  }

  // Front ramp sight + glowing tritium amber pip & rear notch sight
  const frontRamp = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.016, 0.022), darkSteel);
  frontRamp.position.set(0, 0.058, -0.252);
  g.add(frontRamp);
  const frontPip = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.006, 0.004), tritiumAmber);
  frontPip.position.set(0, 0.062, -0.242);
  g.add(frontPip);

  const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.014), darkSteel);
  rearSight.position.set(0, 0.055, -0.012);
  g.add(rearSight);

  // Rotating 6-chamber fluted steel cylinder
  const cylinder = new THREE.Group();
  cylinder.position.set(0, 0.016, -0.052);
  const cylDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.0235, 0.0235, 0.054, 16), brushedSteel);
  cylDrum.rotation.x = Math.PI / 2;
  cylinder.add(cylDrum);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const flute = new THREE.Mesh(new THREE.CylinderGeometry(0.0052, 0.0052, 0.055, 8), darkSteel);
    flute.rotation.x = Math.PI / 2;
    flute.position.set(Math.cos(a) * 0.017, Math.sin(a) * 0.017, 0);
    cylinder.add(flute);
  }
  g.add(cylinder);

  // Exposed hammer spur
  const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.024, 0.018), darkSteel);
  hammer.position.set(0, 0.044, 0.036);
  hammer.rotation.x = -0.35;
  g.add(hammer);

  // Trigger guard & trigger
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0036, 8, 14), darkSteel);
  guard.rotation.y = Math.PI / 2;
  guard.position.set(0, -0.024, -0.032);
  g.add(guard);
  const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.022, 0.007), darkSteel);
  trigger.position.set(0, -0.022, -0.028);
  trigger.rotation.x = 0.25;
  g.add(trigger);

  // Heavy contoured walnut revolver grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.112, 0.052), walnut);
  grip.position.set(0, -0.052, 0.046);
  grip.rotation.x = -0.32;
  g.add(grip);

  const gripCap = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.055), brushedSteel);
  gripCap.position.set(0, -0.105, 0.064);
  gripCap.rotation.x = -0.32;
  g.add(gripCap);

  const leftHandAnchor = new THREE.Object3D();
  leftHandAnchor.position.set(-0.044, -0.072, 0.044);
  g.add(leftHandAnchor);

  g.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.frustumCulled = false;
      obj.castShadow = false;
      obj.receiveShadow = true;
    }
  });
  return { group: g, cylinder, leftHandAnchor };
}

export class RifleViewmodel {
  readonly rootPivot = new THREE.Group();
  readonly weaponGroup = new THREE.Group();
  readonly flashlight: THREE.SpotLight;
  private readonly flashlightSpill: THREE.SpotLight | null = null;
  private readonly vmFill: THREE.PointLight | null = null;
  readonly flashlightTarget = new THREE.Object3D();
  readonly muzzleLight: THREE.PointLight;
  readonly laserDot: THREE.Mesh;

  private readonly muzzleAnchor = new THREE.Object3D();
  private readonly ejectionAnchor = new THREE.Object3D();
  private readonly beamMesh: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly muzzleSprite: THREE.Group;
  private readonly muzzleMat: THREE.MeshBasicMaterial;

  // Rigged gloved FPS arms + M4 carbine AnimationMixer & clip table
  private readonly rigMount = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<ViewmodelClipName, THREE.AnimationAction>();
  private readonly animState: ViewmodelAnimatorState;
  private currentAction: THREE.AnimationAction | null = null;

  // Slot 0 = M4 meshes inside rigged Main_j_049; Slot 1 = Makarov; Slot 2 = Model 12 Shotgun; Slot 3 = .357 Magnum
  private readonly m4WeaponMeshes: THREE.Object3D[] = [];
  private readonly secondarySocket: THREE.Group;
  private makarovGroup: THREE.Group;
  private makarovSlide: THREE.Group | null = null;
  private makarovLeftHandAnchor: THREE.Object3D | null = null;
  private shotgunGroup: THREE.Group;
  private shotgunPump: THREE.Group | null = null;
  private shotgunLeftHandAnchor: THREE.Object3D | null = null;
  private readonly magnumGroup: THREE.Group;
  private readonly magnumCylinder: THREE.Group;
  private readonly magnumLeftHandAnchor: THREE.Object3D;

  // Rigged left-arm bones for analytic 2-bone IK (Makarov/Magnum two-handed grip & Model 12 pump forend)
  private readonly leftShoulderBone: THREE.Object3D | null = null;
  private readonly leftElbowBone: THREE.Object3D | null = null;
  private readonly leftWristBone: THREE.Object3D | null = null;
  private leftArmIkBlend = 0;

  // Syringe [V] and Frag [G] props attached to real rigged LeftHand bone
  private readonly plateMesh: THREE.Group;
  private readonly fragMesh: THREE.Group;

  private flashlightEnabled = false;
  private batteryScale = 1.0;
  private activeKind: 0 | 1 | 2 | 3 = 0;
  private magDroppedThisReload = false;
  private grenadeAnimTimer = 0;
  private inspectTimer = 0;
  private pumpAnimTimer = 0;
  private pumpShellEjected = false;
  private slideKickTimer = 0;
  private cylinderTargetAngle = 0;
  private cylinderAngle = 0;
  private incendiaryFlash = false;

  // Reusable scratch math objects for per-frame 2-bone left-arm IK & shot transforms (zero allocations)
  private readonly _ikS = new THREE.Vector3();
  private readonly _ikE = new THREE.Vector3();
  private readonly _ikW = new THREE.Vector3();
  private readonly _ikT = new THREE.Vector3();
  private readonly _ikDirST = new THREE.Vector3();
  private readonly _ikPole = new THREE.Vector3();
  private readonly _ikBend = new THREE.Vector3();
  private readonly _muzzleScratch = new THREE.Vector3();
  private readonly _ejPos = new THREE.Vector3();
  private readonly _ejQuat = new THREE.Quaternion();
  private readonly _ejRight = new THREE.Vector3();
  private readonly _ejUp = new THREE.Vector3();
  private readonly _ejFwd = new THREE.Vector3();
  private readonly _ikEDes = new THREE.Vector3();
  private readonly _ikV0 = new THREE.Vector3();
  private readonly _ikV1 = new THREE.Vector3();
  private readonly _ikQDelta = new THREE.Quaternion();
  private readonly _ikQWorld = new THREE.Quaternion();
  private readonly _ikQParentInv = new THREE.Quaternion();
  private readonly _ikQIdentity = new THREE.Quaternion();

  // Second-order weapon sway inertia state
  private swayYaw = 0;
  private swayPitch = 0;
  private swayVelYaw = 0;
  private swayVelPitch = 0;

  // Second-order recoil & hurt-shove spring state
  private recZ = 0;
  private recZVel = 0;
  private recPitch = 0;
  private recPitchVel = 0;
  private recRoll = 0;
  private recRollVel = 0;
  private dryFireTimer = 0;
  private shoveX = 0;
  private shoveXVel = 0;
  private shoveRoll = 0;
  private shoveRollVel = 0;
  private shotParity = 0;
  private boltLocked = false;
  private lastKnownAmmo = 18;

  private constructor(
    scene: THREE.Scene,
    m4Asset: CharacterAsset | null,
    makarovGlb: CharacterAsset | null,
    shotgunGlb: CharacterAsset | null,
    steelPbrMat: THREE.MeshStandardMaterial,
    isMobileGpu = false
  ) {
    this.rootPivot.add(this.weaponGroup);
    this.weaponGroup.add(this.rigMount);

    const clipDurations: Partial<Record<ViewmodelClipName, number>> = {};
    let weaponAttachJoint: THREE.Object3D = this.rigMount;
    let leftHandJoint: THREE.Object3D = this.rigMount;

    if (m4Asset) {
      const rigRoot = m4Asset.scene;
      rigRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.frustumCulled = false;
          obj.castShadow = false;
          obj.receiveShadow = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const isHandOrGlove =
            obj instanceof THREE.SkinnedMesh ||
            mats.some((m) => {
              const mn = (m?.name ?? '').toLowerCase();
              return mn.includes('hand') || mn.includes('glove');
            });
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
              const mn = (m.name ?? '').toLowerCase();
              if (mn.includes('hand')) {
                m.color.setHex(0x887264);
                m.roughness = 0.88;
                m.envMapIntensity = 0.5;
              } else {
                m.roughness = Math.max(0.28, m.roughness);
                m.envMapIntensity = 0.92;
              }
            }
          }
          // Separate M4 rifle meshes from rigged gloved FPS arm SkinnedMeshes
          if (!isHandOrGlove) {
            this.m4WeaponMeshes.push(obj);
          }
        }
      });

      // Align rigged FPS hands to FPS_Camera_j_01 native eye origin:
      // M4.fbx has scale 0.01 and FPS_Camera_j_01 at (1.093, 153.929, -10.057) looking +Z.
      // Rotating 180deg around Y aligns barrel down -Z and seats the hands at eye space.
      rigRoot.rotation.y = Math.PI;
      rigRoot.position.set(0.011, -1.539, -0.098);
      this.rigMount.add(rigRoot);

      const mainJoint = rigRoot.getObjectByName('Main_j_049');
      if (mainJoint) {
        weaponAttachJoint = mainJoint;
      }
      const lShoulder = rigRoot.getObjectByName('LeftArm_026');
      const lElbow = rigRoot.getObjectByName('LeftForeArm_027');
      const lHand = rigRoot.getObjectByName('LeftHand_028');
      if (lShoulder && lElbow && lHand) {
        this.leftShoulderBone = lShoulder;
        this.leftElbowBone = lElbow;
        this.leftWristBone = lHand;
      }
      if (lHand) {
        leftHandJoint = lHand;
      }

      this.mixer = new THREE.AnimationMixer(rigRoot);
      const knownNames: ViewmodelClipName[] = ['Draw', 'Fire', 'Reload', 'Reload_Empty', 'Holster'];
      for (const name of knownNames) {
        const clip = THREE.AnimationClip.findByName(m4Asset.animations, name);
        if (clip) {
          clipDurations[name] = clip.duration;
          const act = this.mixer.clipAction(clip);
          act.loop = THREE.LoopOnce;
          act.clampWhenFinished = true;
          this.actions.set(name, act);
        }
      }
    }

    this.animState = new ViewmodelAnimatorState(clipDurations);

    // Mount secondary weapons squarely at Trigger_j_054 inside Main_j_049 (cm scale -> 100x, +Z forward -> rotY PI)
    const inCmRigSpace = weaponAttachJoint !== this.rigMount;
    const secondarySocket = new THREE.Group();
    if (inCmRigSpace) {
      secondarySocket.scale.setScalar(100);
      secondarySocket.rotation.y = Math.PI;
      // Trigger_j_054 sits at (0.34, -3.38, -0.66) cm inside Main_j_049
      secondarySocket.position.set(0.34, -0.9, -0.66);
    }
    weaponAttachJoint.add(secondarySocket);
    this.secondarySocket = secondarySocket;

    // Slot 1: Makarov 9x18 Pistol (licensed GLB if present, else detailed composite Makarov)
    if (makarovGlb) {
      this.makarovGroup = normalizeWeaponAttachment(makarovGlb.scene, 0.22, 0, 0);
      const anchor = new THREE.Object3D();
      anchor.position.set(-0.042, -0.072, 0.042);
      this.makarovGroup.add(anchor);
      this.makarovLeftHandAnchor = anchor;
    } else {
      const built = buildCompositeMakarov(steelPbrMat);
      this.makarovGroup = built.group;
      this.makarovGroup.scale.setScalar(1.16);
      this.makarovSlide = built.slideMesh;
      this.makarovLeftHandAnchor = built.leftHandAnchor;
    }
    // Seats Makarov trigger at (0, -0.025, -0.036) directly inside right gloved hand on Trigger_j_054
    this.makarovGroup.position.set(0, 0.002, 0.036);
    this.makarovGroup.visible = false;
    secondarySocket.add(this.makarovGroup);

    // Slot 2: Winchester Model 12 Pump-Action Shotgun (licensed GLB if present, else detailed composite Model 12)
    if (shotgunGlb) {
      this.shotgunGroup = normalizeWeaponAttachment(shotgunGlb.scene, 0.92, 0, Math.PI);
      const anchor = new THREE.Object3D();
      anchor.position.set(-0.046, -0.046, -0.22);
      this.shotgunGroup.add(anchor);
      this.shotgunLeftHandAnchor = anchor;
    } else {
      const built = buildCompositeModel12(steelPbrMat);
      this.shotgunGroup = built.group;
      this.shotgunPump = built.pumpMesh;
      this.shotgunLeftHandAnchor = built.leftHandAnchor;
    }
    // Seats Model 12 trigger & walnut stock wrist inside right gloved hand while extending barrel forward
    this.shotgunGroup.position.set(0, 0.012, -0.115);
    this.shotgunGroup.visible = false;
    secondarySocket.add(this.shotgunGroup);

    // Slot 3: .357 Magnum Heavy Revolver (unlockable via Foyer Safe or Endless Mode)
    const builtMagnum = buildCompositeMagnum();
    this.magnumGroup = builtMagnum.group;
    this.magnumGroup.scale.setScalar(1.16);
    this.magnumGroup.position.set(0, 0.004, 0.032);
    this.magnumGroup.visible = false;
    this.magnumCylinder = builtMagnum.cylinder;
    this.magnumLeftHandAnchor = builtMagnum.leftHandAnchor;
    secondarySocket.add(this.magnumGroup);

    // Epinephrine medical syringe attached directly to real rigged LeftHand bone during [V] injection
    this.plateMesh = new THREE.Group();
    const barrelMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.105, 10),
      new THREE.MeshStandardMaterial({
        color: 0xd6dce2,
        roughness: 0.18,
        metalness: 0.1,
        transparent: true,
        opacity: 0.72,
      })
    );
    const serumMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0085, 0.0085, 0.072, 10),
      new THREE.MeshStandardMaterial({
        color: 0xa8161a,
        emissive: 0x54080a,
        emissiveIntensity: 0.6,
        roughness: 0.25,
      })
    );
    const plungerMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.045, 8),
      new THREE.MeshStandardMaterial({ color: 0x26282b, roughness: 0.65 })
    );
    plungerMesh.position.y = -0.068;
    const needleMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0014, 0.0018, 0.036, 6),
      new THREE.MeshStandardMaterial({ color: 0xbfc6ce, metalness: 0.9, roughness: 0.2 })
    );
    needleMesh.position.y = 0.068;
    this.plateMesh.add(barrelMesh, serumMesh, plungerMesh, needleMesh);
    if (leftHandJoint !== this.rigMount) {
      this.plateMesh.scale.setScalar(100);
      this.plateMesh.position.set(0, 6, 4);
    } else {
      this.plateMesh.position.set(-0.08, -0.08, -0.32);
    }
    this.plateMesh.visible = false;
    leftHandJoint.add(this.plateMesh);

    // M67 Frag grenade attached directly to real rigged LeftHand bone during [G] throw
    this.fragMesh = new THREE.Group();
    const fragBody = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0x3a4932, roughness: 0.65, metalness: 0.2 })
    );
    const fragSpoon = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.028, 0.018),
      new THREE.MeshStandardMaterial({ color: 0xb29848, metalness: 0.75, roughness: 0.3 })
    );
    fragSpoon.position.y = 0.032;
    this.fragMesh.add(fragBody, fragSpoon);
    if (leftHandJoint !== this.rigMount) {
      this.fragMesh.scale.setScalar(100);
      this.fragMesh.position.set(0, 5, 3);
    } else {
      this.fragMesh.position.set(-0.08, -0.08, -0.32);
    }
    this.fragMesh.visible = false;
    leftHandJoint.add(this.fragMesh);

    if (!isMobileGpu) {
      // Subtle tactical fill light so gloved hands, steel receivers, and walnut stock read crisply on desktop
      this.vmFill = new THREE.PointLight(0xb8c6d4, 0.22, 1.8, 1.6);
      this.vmFill.position.set(-0.14, 0.24, 0.14);
      this.rootPivot.add(this.vmFill);
    }

    const muzzleLocal = new THREE.Vector3(0.065, -0.085, -0.66);
    const ejectionLocal = new THREE.Vector3(0.10, -0.075, -0.28);
    this.muzzleAnchor.position.copy(muzzleLocal);
    this.weaponGroup.add(this.muzzleAnchor);
    this.ejectionAnchor.position.copy(ejectionLocal);
    this.weaponGroup.add(this.ejectionAnchor);

    // Flashlight mounted at z = -0.44m (just ahead of hands/M4 receiver so it never blows out the gun,
    // while still sitting behind melee-range zombies at 0.7m..1.5m so their faces/chests are lit!)
    this.flashlight = new THREE.SpotLight(
      0xfff1d2,
      0,
      44.0,
      isMobileGpu ? Math.PI * 0.27 : Math.PI * 0.23,
      isMobileGpu ? 0.78 : 0.64,
      1.35
    );
    this.flashlight.visible = false;
    this.flashlight.position.set(0.08, -0.04, -0.44);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.camera.near = 0.22;
    this.flashlight.shadow.camera.far = 36;
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.normalBias = 0.03;

    // Guarantee viewmodel arms/weapons never cast shadow blobs into the flashlight beam on High/Photoreal
    this.weaponGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = false;
      }
    });

    this.flashlightTarget.position.set(0, -0.04, -10);
    this.rootPivot.add(this.flashlight, this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    if (!isMobileGpu) {
      this.flashlightSpill = new THREE.SpotLight(0xb2c8e0, 0, 16.0, Math.PI * 0.36, 0.90, 1.50);
      this.flashlightSpill.castShadow = false;
      this.flashlightSpill.visible = false;
      this.flashlightSpill.position.set(0.05, -0.04, -0.42);
      this.rootPivot.add(this.flashlightSpill);
      this.flashlightSpill.target = this.flashlightTarget;
    }

    // Volumetric beam cone
    const coneGeo = new THREE.CylinderGeometry(0.03, 1.45, 9.0, 20, 1, true);
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: VOLUMETRIC_VERT,
      fragmentShader: VOLUMETRIC_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uIntensity: { value: 1.0 },
      },
    });
    this.beamMesh = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamMesh.rotation.x = Math.PI / 2;
    this.beamMesh.position.set(
      this.flashlight.position.x,
      this.flashlight.position.y,
      this.flashlight.position.z - 4.5
    );
    this.beamMesh.visible = false;
    this.weaponGroup.add(this.beamMesh);

    // Room-illuminating muzzle flash
    this.muzzleLight = new THREE.PointLight(0xffb454, 0, 16, 1.75);
    this.muzzleLight.position.copy(muzzleLocal);
    this.weaponGroup.add(this.muzzleLight);

    const flashTex = createFlashTexture();
    this.muzzleMat = new THREE.MeshBasicMaterial({
      map: flashTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.muzzleSprite = new THREE.Group();
    this.muzzleSprite.position.copy(muzzleLocal);
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.21), this.muzzleMat);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.19), this.muzzleMat);
    p2.rotation.z = Math.PI / 5;
    const p3 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.14), this.muzzleMat);
    p3.rotation.y = Math.PI / 2;
    this.muzzleSprite.add(p1, p2, p3);
    this.muzzleSprite.visible = false;
    this.weaponGroup.add(this.muzzleSprite);

    // Subtle red laser dot projected onto world hit surface
    this.laserDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.013, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff281c })
    );
    scene.add(this.laserDot);

    // Start in ready pose by playing Draw at initial frame
    const initialCmd = this.animState.onInitialEquip(0);
    this.applyAnimCommand(initialCmd);
    if (this.mixer) {
      this.mixer.update(0.95);
    }
  }

  private attachMakarovGlb(makarovGlb: CharacterAsset): void {
    const nextGroup = normalizeWeaponAttachment(makarovGlb.scene, 0.22, 0, 0);
    const anchor = new THREE.Object3D();
    anchor.position.set(-0.042, -0.072, 0.042);
    nextGroup.add(anchor);
    nextGroup.position.set(0, 0.002, 0.036);
    nextGroup.visible = this.activeKind === 1;
    nextGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
    this.secondarySocket.remove(this.makarovGroup);
    this.secondarySocket.add(nextGroup);
    this.makarovGroup = nextGroup;
    this.makarovSlide = null;
    this.makarovLeftHandAnchor = anchor;
  }

  private attachShotgunGlb(shotgunGlb: CharacterAsset): void {
    const nextGroup = normalizeWeaponAttachment(shotgunGlb.scene, 0.92, 0, Math.PI);
    const anchor = new THREE.Object3D();
    anchor.position.set(-0.046, -0.046, -0.22);
    nextGroup.add(anchor);
    nextGroup.position.set(0, 0.012, -0.115);
    nextGroup.visible = this.activeKind === 2;
    nextGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
    this.secondarySocket.remove(this.shotgunGroup);
    this.secondarySocket.add(nextGroup);
    this.shotgunGroup = nextGroup;
    this.shotgunPump = null;
    this.shotgunLeftHandAnchor = anchor;
  }

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    isMobileGpu = false
  ): Promise<RifleViewmodel> {
    // Await only the primary M4 rig before boot finishes; stream secondary weapon GLBs non-blocking
    const [steelPbrMat, m4Asset] = await Promise.all([
      assets.loadPbrMaterial('rusty_metal', 1, 1, {
        color: 0x35393f,
        roughness: 0.42,
        metalness: 0.82,
        normalScale: 0.65,
      }),
      assets.loadGlbAsset('/assets/weapons/m4_animations.glb'),
    ]);

    const vm = new RifleViewmodel(scene, m4Asset, null, null, steelPbrMat, isMobileGpu);

    // Background stream Makarov & Winchester Model 12 GLBs and hot-swap seamlessly on arrival
    void assets
      .loadGlbAsset('/assets/weapons/makarov_pistol.glb')
      .then((glb) => {
        if (glb) vm.attachMakarovGlb(glb);
      })
      .catch(() => {});
    void assets
      .loadGlbAsset('/assets/weapons/shotgun_model12.glb')
      .then((glb) => {
        if (glb) vm.attachShotgunGlb(glb);
      })
      .catch(() => {});

    return vm;
  }

  private applyAnimCommand(cmd: ViewmodelAnimCommand | null): void {
    if (!cmd || !this.mixer) return;
    const nextAction = this.actions.get(cmd.clip);
    if (!nextAction) return;

    nextAction.enabled = true;
    nextAction.loop = THREE.LoopOnce;
    nextAction.clampWhenFinished = cmd.holdAtEnd;
    nextAction.timeScale = cmd.timeScale;
    const startOffset = cmd.clip === 'Draw' ? 0.38 : 0;

    if (this.currentAction && this.currentAction !== nextAction) {
      if (cmd.restart) {
        nextAction.reset();
        nextAction.time = startOffset;
      }
      nextAction.play();
      this.currentAction.crossFadeTo(nextAction, cmd.fadeSec, false);
    } else {
      if (cmd.restart) {
        nextAction.reset();
        nextAction.time = startOffset;
      }
      nextAction.fadeIn(cmd.fadeSec).play();
    }
    this.currentAction = nextAction;
  }

  private applyVisualKind(idx: 0 | 1 | 2 | 3): void {
    this.activeKind = idx;
    for (const m of this.m4WeaponMeshes) {
      m.visible = idx === 0;
    }
    this.makarovGroup.visible = idx === 1;
    this.shotgunGroup.visible = idx === 2;
    this.magnumGroup.visible = idx === 3;

    const muzzleZ = idx === 0 ? -0.68 : idx === 1 ? -0.46 : idx === 3 ? -0.58 : -0.99;
    const muzzleX = idx === 0 ? 0.065 : idx === 1 || idx === 3 ? 0.055 : 0.065;
    const muzzleY = idx === 0 ? -0.085 : idx === 1 || idx === 3 ? -0.09 : -0.075;
    this.muzzleAnchor.position.set(muzzleX, muzzleY, muzzleZ);
    this.muzzleSprite.position.copy(this.muzzleAnchor.position);
    // Position muzzle flash light & halogen lamp cleanly ahead of the barrel crown so brass bead/barrel tip never catches a specular bloom star
    this.muzzleLight.position.set(muzzleX, muzzleY, muzzleZ - 0.38);
    this.beamMesh.position.set(muzzleX + 0.035, muzzleY + 0.012, muzzleZ - 4.75);
  }

  setWeaponKind(kind: number, immediate = false): void {
    const idx = Math.max(0, Math.min(3, kind | 0)) as 0 | 1 | 2 | 3;
    this.inspectTimer = 0;
    if (immediate) {
      this.applyVisualKind(idx);
      this.applyAnimCommand(this.animState.onInitialEquip(idx));
      return;
    }
    const cmd = this.animState.onWeaponSwitch(idx);
    if (cmd) {
      this.applyAnimCommand(cmd);
    } else {
      this.applyVisualKind(idx);
    }
  }

  triggerReloadAnim(weaponKind?: number): void {
    const wasEmpty = this.lastKnownAmmo <= 0;
    const kind = weaponKind ?? this.activeKind;
    const simReloadSec = kind === 2 ? 2.15 : kind === 3 ? 2.2 : kind === 1 ? 1.55 : 2.1;
    const cmd = this.animState.onReload(wasEmpty, simReloadSec);
    this.applyAnimCommand(cmd);
  }

  triggerPump(): void {
    if (this.activeKind === 2) {
      this.pumpAnimTimer = 0.66;
      this.pumpShellEjected = false;
    }
  }

  triggerGrenadeAnim(): void {
    this.grenadeAnimTimer = 0.56;
    this.inspectTimer = 0;
  }

  triggerInspect(): void {
    if (this.grenadeAnimTimer <= 0) {
      this.inspectTimer = 2.15;
    }
  }

  getMuzzleWorldPosition(out = this._muzzleScratch): THREE.Vector3 {
    this.muzzleAnchor.updateWorldMatrix(true, false);
    return this.muzzleAnchor.getWorldPosition(out);
  }

  getEjectionWorldTransform(): {
    pos: THREE.Vector3;
    right: THREE.Vector3;
    up: THREE.Vector3;
    forward: THREE.Vector3;
  } {
    this.ejectionAnchor.updateWorldMatrix(true, false);
    this.ejectionAnchor.getWorldPosition(this._ejPos);
    this.ejectionAnchor.getWorldQuaternion(this._ejQuat);
    return {
      pos: this._ejPos,
      right: this._ejRight.set(1, 0, 0).applyQuaternion(this._ejQuat),
      up: this._ejUp.set(0, 1, 0).applyQuaternion(this._ejQuat),
      forward: this._ejFwd.set(0, 0, -1).applyQuaternion(this._ejQuat),
    };
  }

  toggleFlashlight(force?: boolean): boolean {
    this.flashlightEnabled = typeof force === 'boolean' ? force : !this.flashlightEnabled;
    this.flashlight.visible = this.flashlightEnabled;
    if (this.flashlightSpill) {
      this.flashlightSpill.visible = this.flashlightEnabled;
      this.flashlightSpill.intensity = this.flashlightEnabled ? 11.0 * this.batteryScale : 0;
    }
    this.beamMesh.visible = this.flashlightEnabled;
    this.flashlight.intensity = this.flashlightEnabled ? 36.0 * this.batteryScale : 0;
    if (this.vmFill) {
      this.vmFill.intensity = this.flashlightEnabled ? 0.36 * Math.max(0.4, this.batteryScale) : 0.16;
    }
    return this.flashlightEnabled;
  }

  triggerShotImpulse(weaponKind: number, adsBlend: number, incendiary = false): void {
    const k = Math.max(0, Math.min(3, weaponKind | 0)) as 0 | 1 | 2 | 3;
    if (this.activeKind !== k) {
      this.applyVisualKind(k);
    }
    this.incendiaryFlash = incendiary;
    const adsScale = THREE.MathUtils.lerp(1.0, 0.58, adsBlend);
    this.recZVel += FEEL_CONFIG.viewmodel.kickBackZ[k] * 14.0 * adsScale;
    this.recPitchVel += FEEL_CONFIG.viewmodel.kickPitchRad[k] * 14.0 * adsScale;
    this.shotParity = (this.shotParity + 1) & 1;
    const rollSign = this.shotParity === 0 ? 1 : -1;
    this.recRollVel += rollSign * FEEL_CONFIG.viewmodel.kickRollRad * 14.0 * adsScale;

    if (k === 1) {
      this.slideKickTimer = 0.11;
    } else if (k === 2) {
      this.pumpAnimTimer = 0.66;
      this.pumpShellEjected = false;
    } else if (k === 3) {
      this.cylinderTargetAngle += Math.PI / 3;
    }
    this.applyAnimCommand(this.animState.onShot(k));
  }

  triggerDryFire(): void {
    this.dryFireTimer = 0.14;
  }

  triggerHurtShove(sideDot: number, mag: number): void {
    const dir = sideDot >= 0 ? 1 : -1;
    const s = FEEL_CONFIG.viewmodel.hurtShoveScale * Math.min(1.5, mag);
    this.shoveXVel += dir * s * 16.0;
    this.shoveRollVel -= dir * 0.42 * 14.0 * Math.min(1.4, mag);
  }

  setAmmoLockState(ammo: number, isReloading: boolean): void {
    if (!isReloading) {
      this.lastKnownAmmo = ammo;
    }
    this.boltLocked = ammo === 0 && !isReloading;
  }

  setFlashlightBatteryFactor(scale: number): void {
    this.batteryScale = Math.max(0, Math.min(1.2, scale));
    if (this.flashlightEnabled) {
      this.flashlight.intensity = 36.0 * this.batteryScale;
      if (this.flashlightSpill) this.flashlightSpill.intensity = 11.0 * this.batteryScale;
      if (this.vmFill) this.vmFill.intensity = 0.36 * Math.max(0.4, this.batteryScale);
    } else if (this.vmFill) {
      this.vmFill.intensity = 0.16;
    }
  }

  setVisible(visible: boolean): void {
    this.rootPivot.visible = visible;
    if (!visible) this.laserDot.visible = false;
  }

  setWarmupVisible(visible: boolean): void {
    if (visible) {
      this.rootPivot.visible = true;
      for (const m of this.m4WeaponMeshes) m.visible = true;
      this.makarovGroup.visible = true;
      this.shotgunGroup.visible = true;
      this.magnumGroup.visible = true;
      this.muzzleSprite.visible = true;
      this.muzzleMat.opacity = 0.4;
      this.muzzleLight.intensity = 10;
      this.beamMesh.visible = true;
      this.plateMesh.visible = true;
      this.fragMesh.visible = true;
      this.laserDot.visible = true;
      this.flashlight.visible = true;
      this.flashlight.intensity = 120;
      if (this.flashlightSpill) {
        this.flashlightSpill.visible = true;
        this.flashlightSpill.intensity = 28;
      }
    } else {
      this.applyVisualKind(this.activeKind);
      this.muzzleSprite.visible = false;
      this.muzzleLight.intensity = 0;
      this.plateMesh.visible = false;
      this.fragMesh.visible = false;
      this.toggleFlashlight(this.flashlightEnabled);
    }
  }

  isFlashlightEnabled(): boolean {
    return this.flashlightEnabled;
  }

  getActiveClipName(): ViewmodelClipName {
    return this.animState.activeClip;
  }

  setFlashlightQuality(castShadow: boolean, shadowMapSize: number): void {
    this.flashlight.castShadow = castShadow;
    if (
      this.flashlight.shadow.mapSize.x !== shadowMapSize ||
      this.flashlight.shadow.mapSize.y !== shadowMapSize
    ) {
      this.flashlight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      if (this.flashlight.shadow.map) {
        this.flashlight.shadow.map.dispose();
        this.flashlight.shadow.map = null;
      }
    }
  }

  /**
   * World-space 2-bone analytic IK locking the rigged left arm (`LeftArm_026` -> `LeftForeArm_027` -> `LeftHand_028`)
   * onto a weapon-mounted support grip anchor (Makarov grip or moving Model 12 pump forend).
   */
  private solveLeftArmTwoBoneIK(
    targetAnchor: THREE.Object3D,
    camera: THREE.PerspectiveCamera,
    blend: number
  ): void {
    const shoulder = this.leftShoulderBone;
    const elbow = this.leftElbowBone;
    const wrist = this.leftWristBone;
    if (!shoulder || !elbow || !wrist || blend <= 0.005) return;

    this.rootPivot.updateMatrixWorld(true);
    shoulder.getWorldPosition(this._ikS);
    elbow.getWorldPosition(this._ikE);
    wrist.getWorldPosition(this._ikW);
    targetAnchor.getWorldPosition(this._ikT);

    const l1 = this._ikS.distanceTo(this._ikE);
    const l2 = this._ikE.distanceTo(this._ikW);
    if (l1 < 0.01 || l2 < 0.01) return;

    this._ikDirST.subVectors(this._ikT, this._ikS);
    const rawDist = this._ikDirST.length();
    if (rawDist < 0.001) return;
    this._ikDirST.multiplyScalar(1 / rawDist);

    const minReach = Math.abs(l1 - l2) + 0.012;
    const maxReach = l1 + l2 - 0.006;
    const dist = Math.max(minReach, Math.min(maxReach, rawDist));

    const cosAlpha = Math.max(-1, Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist)));
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    // Pole vector points down & left in camera space so the left elbow hangs naturally
    this._ikPole.set(-0.62, -0.82, 0.12).applyQuaternion(camera.quaternion).normalize();
    const proj = this._ikPole.dot(this._ikDirST);
    this._ikBend.copy(this._ikPole).addScaledVector(this._ikDirST, -proj);
    if (this._ikBend.lengthSq() < 1e-5) {
      this._ikBend.set(0, -1, 0);
    } else {
      this._ikBend.normalize();
    }

    // Desired world elbow position
    this._ikEDes
      .copy(this._ikS)
      .addScaledVector(this._ikDirST, l1 * cosAlpha)
      .addScaledVector(this._ikBend, l1 * sinAlpha);

    // 1. Rotate shoulder to aim upper arm toward desired elbow
    this._ikV0.subVectors(this._ikE, this._ikS).normalize();
    this._ikV1.subVectors(this._ikEDes, this._ikS).normalize();
    this._ikQDelta.setFromUnitVectors(this._ikV0, this._ikV1);
    if (blend < 0.999) {
      this._ikQDelta.slerp(this._ikQIdentity, 1 - blend);
    }
    if (shoulder.parent) {
      shoulder.getWorldQuaternion(this._ikQWorld);
      shoulder.parent.getWorldQuaternion(this._ikQParentInv).invert();
      this._ikQWorld.premultiply(this._ikQDelta);
      shoulder.quaternion.copy(this._ikQParentInv).multiply(this._ikQWorld);
      shoulder.updateMatrixWorld(true);
    }

    // 2. Rotate elbow to aim forearm directly onto target wrist anchor
    elbow.getWorldPosition(this._ikE);
    wrist.getWorldPosition(this._ikW);
    this._ikV0.subVectors(this._ikW, this._ikE).normalize();
    this._ikV1.subVectors(this._ikT, this._ikE).normalize();
    this._ikQDelta.setFromUnitVectors(this._ikV0, this._ikV1);
    if (blend < 0.999) {
      this._ikQDelta.slerp(this._ikQIdentity, 1 - blend);
    }
    if (elbow.parent) {
      elbow.getWorldQuaternion(this._ikQWorld);
      elbow.parent.getWorldQuaternion(this._ikQParentInv).invert();
      this._ikQWorld.premultiply(this._ikQDelta);
      elbow.quaternion.copy(this._ikQParentInv).multiply(this._ikQWorld);
      elbow.updateMatrixWorld(true);
    }
  }

  update(params: {
    camera: THREE.PerspectiveCamera;
    dt: number;
    deadzoneYaw: number;
    deadzonePitch: number;
    kickback: number;
    recoilRoll: number;
    walkPhase: number;
    breathPhase: number;
    playerSpeed: number;
    adsBlend: number;
    tacSprintBlend: number;
    slideBlend: number;
    vaultBlend: number;
    hurtRoll: number;
    landingImpulse: number;
    reloadProgress: number;
    isReloading: boolean;
    plateProgress: number;
    isPlating: boolean;
    meleeProgress: number;
    drawProgress: number;
    wallObstruction: number;
    muzzleFlash: number;
    aimRayDistance: number;
    camYaw: number;
    camPitch: number;
    postFxActive: boolean;
    onDropMagazine?: (pos: THREE.Vector3) => void;
    onPumpEjectShell?: () => void;
  }): void {
    this.rootPivot.position.copy(params.camera.position);
    this.rootPivot.quaternion.copy(params.camera.quaternion);

    const subDt = Math.min(params.dt, MAX_REALTIME_DT);
    if (this.grenadeAnimTimer > 0) this.grenadeAnimTimer = Math.max(0, this.grenadeAnimTimer - subDt);
    if (this.dryFireTimer > 0) this.dryFireTimer = Math.max(0, this.dryFireTimer - subDt);

    // Step viewmodel skeletal state machine (Holster -> swap -> Draw, Fire, Reload/Reload_Empty)
    const stepRes = this.animState.step(subDt, params.isReloading);
    if (stepRes.swapVisualKindTo !== null) {
      this.applyVisualKind(stepRes.swapVisualKindTo);
    }
    if (stepRes.command) {
      this.applyAnimCommand(stepRes.command);
    }
    if (this.mixer) {
      this.mixer.update(subDt);
    }

    // Reciprocating Makarov slide & delayed Model 12 pump forend cycle (0.66s total)
    if (this.makarovSlide) {
      if (this.slideKickTimer > 0) {
        this.slideKickTimer = Math.max(0, this.slideKickTimer - subDt);
        const u = Math.sin((this.slideKickTimer / 0.11) * Math.PI);
        this.makarovSlide.position.z = u * 0.032;
      } else {
        this.makarovSlide.position.z = this.boltLocked && this.activeKind === 1 ? 0.024 : 0;
      }
    }
    if (Math.abs(this.cylinderTargetAngle - this.cylinderAngle) > 0.002) {
      this.cylinderAngle += (this.cylinderTargetAngle - this.cylinderAngle) * Math.min(1, subDt * 24);
      this.magnumCylinder.rotation.z = this.cylinderAngle;
    }
    let pumpTiltAmt = 0;
    if (this.shotgunPump) {
      if (this.pumpAnimTimer > 0) {
        this.pumpAnimTimer = Math.max(0, this.pumpAnimTimer - subDt);
        const elapsed = 0.66 - this.pumpAnimTimer;
        if (elapsed < 0.18) {
          // Hold forend forward during heavy 12G recoil kick
          this.shotgunPump.position.z = -0.26;
        } else if (elapsed < 0.40) {
          // Pull walnut forend rearward to extract spent 12G hull
          const t = (elapsed - 0.18) / 0.22;
          const ease = t * t * (3 - 2 * t);
          this.shotgunPump.position.z = -0.26 + ease * 0.095;
          pumpTiltAmt = ease;
          if (!this.pumpShellEjected && elapsed >= 0.35) {
            this.pumpShellEjected = true;
            params.onPumpEjectShell?.();
          }
        } else {
          // Slam forend forward into battery
          const t = (elapsed - 0.40) / 0.26;
          const ease = 1 - t * t * (3 - 2 * t);
          this.shotgunPump.position.z = -0.26 + ease * 0.095;
          pumpTiltAmt = ease;
        }
      } else {
        this.shotgunPump.position.z = -0.26;
      }
    }

    // 2nd-order viewmodel recoil, hurt-shove, and sway springs (sub-stepped <= 20ms for rock-solid stability at any FPS)
    const { count: springSteps, stepDt: sDt } = computeSpringSubsteps(subDt, 0.02);
    const rK = FEEL_CONFIG.viewmodel.recoilStiffness;
    const rD = FEEL_CONFIG.viewmodel.recoilDamping;
    const stiffness = 175.0;
    const damping = 18.0;
    for (let si = 0; si < springSteps; si++) {
      this.recZVel += (-this.recZ * rK - this.recZVel * rD) * sDt;
      this.recZ += this.recZVel * sDt;
      this.recPitchVel += (-this.recPitch * rK - this.recPitchVel * rD) * sDt;
      this.recPitch += this.recPitchVel * sDt;
      this.recRollVel += (-this.recRoll * rK - this.recRollVel * rD) * sDt;
      this.recRoll += this.recRollVel * sDt;

      this.shoveXVel += (-this.shoveX * 190 - this.shoveXVel * 18) * sDt;
      this.shoveX += this.shoveXVel * sDt;
      this.shoveRollVel += (-this.shoveRoll * 190 - this.shoveRollVel * 18) * sDt;
      this.shoveRoll += this.shoveRollVel * sDt;

      const accYaw = (params.deadzoneYaw - this.swayYaw) * stiffness - this.swayVelYaw * damping;
      const accPitch = (params.deadzonePitch - this.swayPitch) * stiffness - this.swayVelPitch * damping;
      this.swayVelYaw += accYaw * sDt;
      this.swayVelPitch += accPitch * sDt;
      this.swayYaw += this.swayVelYaw * sDt;
      this.swayPitch += this.swayVelPitch * sDt;
    }

    if (this.inspectTimer > 0) {
      if (params.adsBlend > 0.25 || params.isReloading || params.kickback > 0.015) {
        this.inspectTimer = 0;
      } else {
        this.inspectTimer = Math.max(0, this.inspectTimer - subDt);
      }
    }

    // Weighty figure-8 walk bob (attenuated sharply during ADS)
    const speedNorm = Math.min(1.3, params.playerSpeed / 3.25);
    const bobScale = (1.0 - params.adsBlend * 0.78) * speedNorm;
    const bobX = Math.cos(params.walkPhase) * 0.009 * bobScale;
    const bobY = -Math.abs(Math.sin(params.walkPhase)) * 0.01 * bobScale;
    const breathY = Math.sin(params.breathPhase) * 0.002 * (1.0 - params.adsBlend * 0.6);

    // Calibrated unobstructed hip vs ADS sight alignment (never rams opaque iron-sight blocks into center)
    const adsState = computeAdsPresentation(this.activeKind, params.adsBlend);
    const kickScale = adsState.recoilScale;

    let px = adsState.px + bobX + this.shoveX;
    let py = adsState.py + bobY + breathY - params.landingImpulse * 0.35;
    let pz = adsState.pz + (params.kickback * 0.55 + this.recZ * 0.65) * kickScale;

    // Gentle gunmetal highlight during ADS so weapon details stay crisp instead of a black silhouette
    if (this.vmFill) {
      const baseFill = this.flashlightEnabled ? 0.36 * Math.max(0.4, this.batteryScale) : 0.16;
      this.vmFill.intensity = baseFill + adsState.vmFillBoost;
    }

    if (this.dryFireTimer > 0) {
      const df = Math.sin((this.dryFireTimer / 0.14) * Math.PI);
      py -= df * 0.01;
      pz += df * 0.007;
    }

    // Grounded AAA low-ready cross-chest tactical sprint carry (no upward muzzle pitch)
    const sprintAmt = params.tacSprintBlend * (1.0 - params.adsBlend);
    const strideSwing = Math.sin(params.walkPhase) * sprintAmt;
    const strideBounce = Math.abs(Math.sin(params.walkPhase)) * sprintAmt;
    px += sprintAmt * (this.activeKind === 1 ? -0.032 : -0.056) + Math.cos(params.walkPhase) * 0.016 * sprintAmt;
    py += sprintAmt * (this.activeKind === 1 ? -0.054 : -0.074) - strideBounce * 0.02;
    pz += sprintAmt * -0.014;

    let rx =
      adsState.pitchRad +
      this.swayPitch * (1.0 - adsState.smoothAds * 0.55) +
      (params.kickback * 0.7 + this.recPitch * 0.65) * kickScale -
      sprintAmt * (this.activeKind === 1 ? 0.16 : 0.20) +
      pumpTiltAmt * 0.06;
    let ry =
      this.swayYaw * (1.0 - adsState.smoothAds * 0.55) +
      sprintAmt * (this.activeKind === 1 ? 0.28 : 0.46);
    let rz =
      adsState.rollRad -
      this.swayYaw * 0.4 * (1.0 - adsState.smoothAds * 0.55) +
      (params.recoilRoll + this.recRoll) * kickScale +
      this.shoveRoll -
      sprintAmt * (this.activeKind === 1 ? 0.12 : 0.22) +
      strideSwing * 0.048 -
      pumpTiltAmt * 0.14;

    if (this.boltLocked && params.adsBlend < 0.4) {
      rz -= 0.07;
    }

    // CQB Wall-Obstruction High-Ready Compression
    if (params.wallObstruction > 0.01) {
      const obs = params.wallObstruction * (1.0 - params.adsBlend * 0.45);
      pz += obs * 0.14;
      py -= obs * 0.07;
      rx += obs * 0.42;
      ry += obs * 0.36;
    }

    if (params.slideBlend > 0.01) {
      pz -= params.slideBlend * 0.03;
      rz += params.slideBlend * 0.42;
      py -= params.slideBlend * 0.02;
    }

    if (params.vaultBlend > 0.01) {
      py -= params.vaultBlend * 0.08;
      rx -= params.vaultBlend * 0.24;
      rz += params.vaultBlend * 0.2;
    }

    if (Math.abs(params.hurtRoll) > 0.001) {
      rz += params.hurtRoll * 1.15;
      py -= Math.abs(params.hurtRoll) * 0.2;
    }

    // Inspect [I] tilt
    if (this.inspectTimer > 0) {
      const iu = 1.0 - this.inspectTimer / 2.15;
      const env = Math.sin(iu * Math.PI);
      px -= env * 0.06;
      py += env * 0.025;
      ry -= env * 0.72;
      rz -= env * 0.44;
    }

    // Emit physical dropped magazine prop at magazine-pull phase of Reload clip
    if (!params.isReloading) {
      this.magDroppedThisReload = false;
    } else if (params.reloadProgress >= 0.22 && !this.magDroppedThisReload) {
      this.magDroppedThisReload = true;
      if (params.onDropMagazine && this.activeKind !== 2) {
        const magPos = new THREE.Vector3(0.05, -0.14, -0.32);
        this.weaponGroup.localToWorld(magPos);
        params.onDropMagazine(magPos);
      }
    }

    // Epinephrine syringe injection [V]
    this.plateMesh.visible = false;
    if (params.isPlating && params.plateProgress > 0) {
      const env = Math.sin(params.plateProgress * Math.PI);
      px += env * 0.12;
      py -= env * 0.16;
      ry += env * 0.48;
      rz -= env * 0.36;
      this.plateMesh.visible = true;
    }

    // Frag throw [G]
    this.fragMesh.visible = false;
    if (this.grenadeAnimTimer > 0) {
      const u = 1.0 - this.grenadeAnimTimer / 0.56;
      const env = Math.sin(u * Math.PI);
      px += env * 0.1;
      py -= env * 0.12;
      rz -= env * 0.3;
      this.fragMesh.visible = u < 0.78;
    }

    // Close-quarters melee stock smash [T / MMB]
    if (params.meleeProgress > 0 && params.meleeProgress < 1) {
      const m = params.meleeProgress;
      if (m < 0.25) {
        const w = m / 0.25;
        px += w * 0.09;
        ry -= w * 0.48;
        pz += w * 0.07;
      } else {
        const s = Math.sin(((m - 0.25) / 0.75) * Math.PI);
        px -= s * 0.22;
        py += s * 0.03;
        pz -= s * 0.24;
        ry += s * 0.98;
        rz += s * 0.65;
      }
    }

    this.weaponGroup.position.set(px, py, pz);
    this.weaponGroup.rotation.set(rx, ry, rz);

    // Apply analytic 2-bone left-arm IK so Makarov/Magnum have a solid two-handed grip and Model 12 left hand racks the moving forend
    const wantsLeftIk =
      (this.activeKind === 1 || this.activeKind === 2 || this.activeKind === 3) &&
      !params.isReloading &&
      !params.isPlating &&
      this.grenadeAnimTimer <= 0 &&
      params.meleeProgress <= 0 &&
      this.animState.activeClip !== 'Holster';
    const targetIk = wantsLeftIk ? 1.0 : 0.0;
    this.leftArmIkBlend += (targetIk - this.leftArmIkBlend) * Math.min(1, subDt * 18);
    if (this.leftArmIkBlend > 0.005) {
      const anchor =
        this.activeKind === 1
          ? this.makarovLeftHandAnchor
          : this.activeKind === 3
            ? this.magnumLeftHandAnchor
            : this.shotgunLeftHandAnchor;
      if (anchor) {
        this.solveLeftArmTwoBoneIK(anchor, params.camera, this.leftArmIkBlend);
      }
    }

    this.beamMat.uniforms.uIntensity.value =
      (params.postFxActive ? 0.38 : 0.30) * (this.flashlightEnabled ? this.batteryScale : 0);

    if (params.muzzleFlash > 0.02) {
      const isDragon = this.incendiaryFlash && this.activeKind === 2;
      this.muzzleLight.color.setHex(isDragon ? 0xff5a12 : 0xffb35c);
      this.muzzleMat.color.setHex(isDragon ? 0xff7020 : 0xffffff);
      this.muzzleLight.intensity =
        params.muzzleFlash * (isDragon ? 32.0 : this.activeKind === 2 || this.activeKind === 3 ? 21.0 : 14.0);
      this.muzzleSprite.visible = true;
      const flashScale = isDragon
        ? 1.55
        : this.activeKind === 2
          ? 1.12
          : this.activeKind === 3
            ? 1.05
            : this.activeKind === 1
              ? 0.62
              : 0.86;
      this.muzzleSprite.scale.setScalar(flashScale);
      this.muzzleSprite.rotation.z += 0.95;
      this.muzzleMat.opacity = Math.min(0.92, params.muzzleFlash * (isDragon ? 0.96 : 0.82));
    } else {
      this.muzzleLight.intensity = 0;
      this.muzzleSprite.visible = false;
    }

    // Laser dot sits at exact sim raycast surface hit distance
    const aimYaw = params.camYaw + params.deadzoneYaw;
    const aimPitch = params.camPitch + params.deadzonePitch;
    const cosP = Math.cos(aimPitch);
    const dirX = -Math.sin(aimYaw) * cosP;
    const dirY = Math.sin(aimPitch);
    const dirZ = -Math.cos(aimYaw) * cosP;
    const d = Math.max(0.5, params.aimRayDistance - 0.04);

    // Tactical laser sight belongs exclusively to the M4A1 carbine (stays active during ADS for instant target point-of-impact)
    this.laserDot.visible = this.activeKind === 0;
    this.laserDot.position.set(
      params.camera.position.x + dirX * d,
      params.camera.position.y + dirY * d,
      params.camera.position.z + dirZ * d
    );
  }
}
