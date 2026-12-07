import * as THREE from 'three';
import { AssetStore } from '../engine/assets.ts';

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
    float fresnel = pow(abs(dot(normalize(vNormalView), viewDir)), 1.75);
    float fade = pow(1.0 - vAlong, 1.8) * smoothstep(0.0, 0.14, vAlong);
    float alpha = fresnel * fade * 0.085 * uIntensity;
    gl_FragColor = vec4(1.0, 0.94, 0.84, alpha);
  }
`;

function createFlashTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 253, 240, 1.0)');
  grad.addColorStop(0.25, 'rgba(255, 195, 95, 0.9)');
  grad.addColorStop(0.62, 'rgba(255, 115, 35, 0.28)');
  grad.addColorStop(1, 'rgba(255, 80, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

interface ArmRig {
  root: THREE.Group;
  forearm: THREE.Group;
  hand: THREE.Group;
}

function buildTacticalArm(isLeft: boolean): ArmRig {
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x242823,
    roughness: 0.9,
    metalness: 0.05,
  });
  const cuffMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d19,
    roughness: 0.82,
    metalness: 0.12,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x181a1e,
    roughness: 0.72,
    metalness: 0.18,
  });
  const knuckleMat = new THREE.MeshStandardMaterial({
    color: 0x101215,
    roughness: 0.35,
    metalness: 0.65,
  });

  const root = new THREE.Group();
  const forearm = new THREE.Group();
  root.add(forearm);

  // Slim forearm sleeve
  const sleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.043, 0.34, 12),
    sleeveMat
  );
  sleeve.rotation.x = Math.PI / 2;
  sleeve.position.set(0, 0, 0.18);
  sleeve.castShadow = false;
  sleeve.receiveShadow = true;
  forearm.add(sleeve);

  // Velcro tactical cuff
  const cuff = new THREE.Mesh(
    new THREE.CylinderGeometry(0.030, 0.033, 0.04, 12),
    cuffMat
  );
  cuff.rotation.x = Math.PI / 2;
  cuff.position.set(0, 0, 0.02);
  forearm.add(cuff);

  // Left wrist AXON telemetry watch display
  if (isLeft) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.072, 0.048, 0.032),
      knuckleMat
    );
    strap.position.set(0, 0.022, 0.048);
    forearm.add(strap);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.032, 0.02),
      new THREE.MeshBasicMaterial({ color: 0x38e8ff })
    );
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, 0.047, 0.048);
    forearm.add(screen);
  }

  // Gloved hand + thumb + armored knuckles
  const hand = new THREE.Group();
  hand.position.set(0, -0.004, -0.025);
  forearm.add(hand);

  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.046, 0.088), gloveMat);
  palm.receiveShadow = true;
  hand.add(palm);

  const knuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.016, 0.032), knuckleMat);
  knuckleGuard.position.set(0, 0.022, -0.022);
  hand.add(knuckleGuard);

  const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.034, 0.048), gloveMat);
  fingers.position.set(0, -0.014, -0.056);
  fingers.rotation.x = 0.55;
  hand.add(fingers);

  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.052), gloveMat);
  thumb.position.set(isLeft ? 0.038 : -0.038, 0.012, -0.025);
  thumb.rotation.y = isLeft ? -0.35 : 0.35;
  hand.add(thumb);

  return { root, forearm, hand };
}

function buildMp7Model(): { group: THREE.Group; muzzleZ: number; sightY: number } {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x22262b,
    roughness: 0.48,
    metalness: 0.52,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x16191e,
    roughness: 0.34,
    metalness: 0.85,
  });
  const opticMat = new THREE.MeshBasicMaterial({ color: 0x45ff82 });

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.082, 0.34), bodyMat);
  g.add(receiver);

  const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.012, 0.28), steelMat);
  topRail.position.set(0, 0.047, -0.02);
  g.add(topRail);

  // Micro reflex optic
  const opticHousing = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.032, 0.052), steelMat);
  opticHousing.position.set(0, 0.068, 0.02);
  g.add(opticHousing);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), opticMat);
  dot.position.set(0, 0.072, 0.02);
  g.add(dot);

  // Suppressor
  const suppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.19, 12), steelMat);
  suppressor.rotation.x = Math.PI / 2;
  suppressor.position.set(0, 0.008, -0.255);
  g.add(suppressor);

  // Grip & Extended Stick Mag
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.115, 0.042), bodyMat);
  grip.position.set(0, -0.085, 0.055);
  grip.rotation.x = -0.14;
  g.add(grip);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.135, 0.034), steelMat);
  mag.position.set(0, -0.155, 0.064);
  mag.rotation.x = -0.14;
  g.add(mag);

  const foregrip = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.075, 0.032), bodyMat);
  foregrip.position.set(0, -0.068, -0.11);
  g.add(foregrip);

  return { group: g, muzzleZ: -0.355, sightY: 0.072 };
}

function buildM870Model(): {
  group: THREE.Group;
  pumpMesh: THREE.Group;
  muzzleZ: number;
  sightY: number;
} {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x20242a,
    roughness: 0.36,
    metalness: 0.86,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x26292c,
    roughness: 0.68,
    metalness: 0.15,
  });
  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xb82924,
    roughness: 0.45,
    metalness: 0.15,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a448,
    roughness: 0.3,
    metalness: 0.9,
  });

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.074, 0.25), steelMat);
  g.add(receiver);

  // Heavy barrel + underbarrel tube magazine
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.014, 0.48, 12), steelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.018, -0.36);
  g.add(barrel);

  const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 10), steelMat);
  magTube.rotation.x = Math.PI / 2;
  magTube.position.set(0, -0.012, -0.33);
  g.add(magTube);

  // Sliding pump forend
  const pumpMesh = new THREE.Group();
  const pumpBody = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.16, 10), polymerMat);
  pumpBody.rotation.x = Math.PI / 2;
  pumpMesh.add(pumpBody);
  pumpMesh.position.set(0, -0.014, -0.25);
  g.add(pumpMesh);

  // Stock grip + ghost ring rear sight
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.12, 0.065), polymerMat);
  grip.position.set(0, -0.062, 0.13);
  grip.rotation.x = -0.45;
  g.add(grip);

  const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.02, 0.024), steelMat);
  rearSight.position.set(0, 0.044, 0.06);
  g.add(rearSight);
  const frontBead = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.016, 0.01), brassMat);
  frontBead.position.set(0, 0.038, -0.57);
  g.add(frontBead);

  // 4-shell side saddle on left side
  for (let i = 0; i < 4; i++) {
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.044, 8), shellMat);
    sh.position.set(-0.028, 0.002, -0.05 + i * 0.024);
    g.add(sh);
  }

  return { group: g, pumpMesh, muzzleZ: -0.60, sightY: 0.046 };
}

export class RifleViewmodel {
  readonly rootPivot = new THREE.Group();
  readonly weaponGroup = new THREE.Group();
  readonly flashlight: THREE.SpotLight;
  readonly flashlightTarget = new THREE.Object3D();
  readonly muzzleLight: THREE.PointLight;
  readonly laserDot: THREE.Mesh;

  private readonly muzzleAnchor = new THREE.Object3D();
  private readonly ejectionAnchor = new THREE.Object3D();
  private readonly beamMesh: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly muzzleSprite: THREE.Group;
  private readonly muzzleMat: THREE.MeshBasicMaterial;
  private readonly weaponModels: [THREE.Group, THREE.Group, THREE.Group];
  private readonly sightYs: [number, number, number];
  private readonly m870Pump: THREE.Group;

  private readonly leftArm: ArmRig;
  private readonly rightArm: ArmRig;
  private readonly plateMesh: THREE.Group;
  private readonly fragMesh: THREE.Group;

  private flashlightEnabled = false;
  private activeKind = 0;
  private magDroppedThisReload = false;
  private grenadeAnimTimer = 0;
  private inspectTimer = 0;
  private pumpAnimTimer = 0;

  // Second-order weapon sway inertia state
  private swayYaw = 0;
  private swayPitch = 0;
  private swayVelYaw = 0;
  private swayVelPitch = 0;

  private constructor(
    scene: THREE.Scene,
    mk18Mesh: THREE.Group,
    muzzleLocal: THREE.Vector3,
    ejectionLocal: THREE.Vector3,
    mk18SightY: number
  ) {
    this.rootPivot.add(this.weaponGroup);

    const mp7 = buildMp7Model();
    const m870 = buildM870Model();
    mp7.group.visible = false;
    m870.group.visible = false;
    this.m870Pump = m870.pumpMesh;

    this.weaponModels = [mk18Mesh, mp7.group, m870.group];
    this.sightYs = [mk18SightY, mp7.sightY, m870.sightY];

    this.weaponGroup.add(mk18Mesh, mp7.group, m870.group);
    this.weaponGroup.position.set(0.20, -0.19, -0.44);

    // Articulated FPS arms + gloved hands tucked naturally under receiver/handguard
    this.leftArm = buildTacticalArm(true);
    this.rightArm = buildTacticalArm(false);
    this.leftArm.root.position.set(-0.088, -0.095, 0.04);
    this.leftArm.root.rotation.set(0.22, -0.24, 0.44);
    this.rightArm.root.position.set(0.036, -0.095, 0.14);
    this.rightArm.root.rotation.set(0.06, 0.06, -0.14);
    this.weaponGroup.add(this.leftArm.root, this.rightArm.root);

    // Ceramic SAPI plate held in left hand during [V] armor plating
    this.plateMesh = new THREE.Group();
    const plateBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.17, 0.022),
      new THREE.MeshStandardMaterial({ color: 0x1b3048, roughness: 0.42, metalness: 0.25 })
    );
    const plateStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.142, 0.022, 0.024),
      new THREE.MeshStandardMaterial({ color: 0x38e8ff, emissive: 0x186e88, emissiveIntensity: 0.5 })
    );
    plateStripe.position.y = 0.045;
    this.plateMesh.add(plateBody, plateStripe);
    this.plateMesh.position.set(0, 0.03, -0.06);
    this.plateMesh.visible = false;
    this.leftArm.hand.add(this.plateMesh);

    // M67 Frag grenade held in left hand during [G] throw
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
    this.fragMesh.position.set(0, 0.01, -0.05);
    this.fragMesh.visible = false;
    this.leftArm.hand.add(this.fragMesh);

    // Subtle viewmodel fill light
    const vmFill = new THREE.PointLight(0xc8d2dc, 0.18, 1.6, 1.5);
    vmFill.position.set(-0.14, 0.24, 0.08);
    this.rootPivot.add(vmFill);

    this.muzzleAnchor.position.copy(muzzleLocal);
    this.weaponGroup.add(this.muzzleAnchor);

    this.ejectionAnchor.position.copy(ejectionLocal);
    this.weaponGroup.add(this.ejectionAnchor);

    // Tactical weapon-mounted flashlight (off by default in daylight; F toggles)
    this.flashlight = new THREE.SpotLight(
      0xfff1d9,
      0,
      30.0,
      Math.PI * 0.14,
      0.56,
      1.42
    );
    this.flashlight.visible = false;
    this.flashlight.position.set(
      muzzleLocal.x + 0.035,
      muzzleLocal.y - 0.02,
      muzzleLocal.z + 0.16
    );
    this.flashlight.castShadow = true;
    this.flashlight.shadow.bias = -0.00035;
    this.flashlightTarget.position.set(0, 0, -10);
    this.weaponGroup.add(this.flashlight);
    this.weaponGroup.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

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
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), this.muzzleMat);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), this.muzzleMat);
    p2.rotation.z = Math.PI / 4;
    const p3 = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.22), this.muzzleMat);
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
  }

  static async create(scene: THREE.Scene, assets: AssetStore): Promise<RifleViewmodel> {
    const glb = await assets.tryLoadOptionalModel('/assets/weapons/rifle.glb');
    if (glb) {
      glb.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.frustumCulled = false;
          obj.castShadow = false;
          obj.receiveShadow = true;
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
                m.roughness = Math.max(0.32, m.roughness);
                if (m.color.r + m.color.g + m.color.b > 1.8) {
                  m.color.multiplyScalar(0.42);
                }
              }
            }
          }
        }
      });

      const holder = new THREE.Group();
      const rawBox = new THREE.Box3().setFromObject(glb);
      const rawSize = new THREE.Vector3();
      rawBox.getSize(rawSize);

      const scale = 0.78 / Math.max(rawSize.x, rawSize.y, rawSize.z, 0.01);
      glb.scale.setScalar(scale);

      holder.add(glb);
      holder.rotation.y = -Math.PI / 2;
      holder.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(holder);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      holder.position.sub(scaledCenter);
      holder.updateMatrixWorld(true);

      const orientedBox = new THREE.Box3().setFromObject(holder);
      const muzzleZ = orientedBox.min.z - 0.02;
      const sightTopY = orientedBox.max.y - 0.016;

      return new RifleViewmodel(
        scene,
        holder,
        new THREE.Vector3(0, orientedBox.max.y * 0.25, muzzleZ),
        new THREE.Vector3(0.032, orientedBox.max.y * 0.35, -0.02),
        sightTopY
      );
    }

    const gunmetal = await assets.loadPbrMaterial('rusty_metal', 1, 1, {
      color: 0x262a30,
      roughness: 0.45,
      metalness: 0.88,
      normalScale: 0.35,
    });
    const g = new THREE.Group();
    const rec = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.07, 0.55), gunmetal);
    g.add(rec);
    return new RifleViewmodel(
      scene,
      g,
      new THREE.Vector3(0, 0.02, -0.45),
      new THREE.Vector3(0.03, 0.02, -0.02),
      0.035
    );
  }

  setWeaponKind(kind: number): void {
    const idx = Math.max(0, Math.min(2, kind | 0));
    if (this.activeKind === idx) return;
    this.activeKind = idx;
    this.inspectTimer = 0;
    for (let i = 0; i < this.weaponModels.length; i++) {
      this.weaponModels[i].visible = i === idx;
    }
    const muzzleZ = idx === 0 ? -0.41 : idx === 1 ? -0.355 : -0.60;
    this.muzzleAnchor.position.set(0, 0.02, muzzleZ);
    this.muzzleSprite.position.copy(this.muzzleAnchor.position);
    this.muzzleLight.position.copy(this.muzzleAnchor.position);
    this.flashlight.position.set(0.035, 0.0, muzzleZ + 0.16);
    this.beamMesh.position.set(0.035, 0.0, muzzleZ + 0.16 - 4.5);
  }

  triggerPump(): void {
    if (this.activeKind === 2) {
      this.pumpAnimTimer = 0.42;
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

  getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.muzzleAnchor.updateWorldMatrix(true, false);
    return this.muzzleAnchor.getWorldPosition(out);
  }

  getEjectionWorldTransform(): { pos: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; forward: THREE.Vector3 } {
    this.ejectionAnchor.updateWorldMatrix(true, false);
    const pos = new THREE.Vector3();
    this.ejectionAnchor.getWorldPosition(pos);
    const q = new THREE.Quaternion();
    this.ejectionAnchor.getWorldQuaternion(q);
    return {
      pos,
      right: new THREE.Vector3(1, 0, 0).applyQuaternion(q),
      up: new THREE.Vector3(0, 1, 0).applyQuaternion(q),
      forward: new THREE.Vector3(0, 0, -1).applyQuaternion(q),
    };
  }

  toggleFlashlight(force?: boolean): boolean {
    this.flashlightEnabled = typeof force === 'boolean' ? force : !this.flashlightEnabled;
    this.flashlight.visible = this.flashlightEnabled;
    this.beamMesh.visible = this.flashlightEnabled;
    return this.flashlightEnabled;
  }

  isFlashlightEnabled(): boolean {
    return this.flashlightEnabled;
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
  }): void {
    this.rootPivot.position.copy(params.camera.position);
    this.rootPivot.quaternion.copy(params.camera.quaternion);

    const subDt = Math.min(params.dt, 0.033);
    if (this.grenadeAnimTimer > 0) this.grenadeAnimTimer = Math.max(0, this.grenadeAnimTimer - subDt);
    if (this.inspectTimer > 0) {
      if (params.adsBlend > 0.25 || params.isReloading || params.kickback > 0.015) {
        this.inspectTimer = 0;
      } else {
        this.inspectTimer = Math.max(0, this.inspectTimer - subDt);
      }
    }
    if (this.pumpAnimTimer > 0) {
      this.pumpAnimTimer = Math.max(0, this.pumpAnimTimer - subDt);
      const u = 1.0 - this.pumpAnimTimer / 0.42;
      const stroke = Math.sin(u * Math.PI) * 0.075;
      this.m870Pump.position.z = -0.25 + stroke;
    } else {
      this.m870Pump.position.z = -0.25;
    }

    // Second-order spring damper for weighty rifle inertia
    const stiffness = 175.0;
    const damping = 18.0;
    const accYaw = (params.deadzoneYaw - this.swayYaw) * stiffness - this.swayVelYaw * damping;
    const accPitch = (params.deadzonePitch - this.swayPitch) * stiffness - this.swayVelPitch * damping;
    this.swayVelYaw += accYaw * subDt;
    this.swayVelPitch += accPitch * subDt;
    this.swayYaw += this.swayVelYaw * subDt;
    this.swayPitch += this.swayVelPitch * subDt;

    // Weighty figure-8 walk bob (attenuated sharply during ADS)
    const speedNorm = Math.min(1.3, params.playerSpeed / 3.25);
    const bobScale = (1.0 - params.adsBlend * 0.78) * speedNorm;
    const bobX = Math.cos(params.walkPhase) * 0.011 * bobScale;
    const bobY = -Math.abs(Math.sin(params.walkPhase)) * 0.012 * bobScale;
    const breathY = Math.sin(params.breathPhase) * 0.0024 * (1.0 - params.adsBlend * 0.6);

    const hipX = 0.20;
    const hipY = -0.19;
    const hipZ = -0.44;
    const adsX = 0.0;
    const adsY = -this.sightYs[this.activeKind];
    const adsZ = -0.32;

    let px = THREE.MathUtils.lerp(hipX, adsX, params.adsBlend) + bobX;
    let py = THREE.MathUtils.lerp(hipY, adsY, params.adsBlend) + bobY + breathY - params.landingImpulse * 0.45;
    let pz = THREE.MathUtils.lerp(hipZ, adsZ, params.adsBlend) + params.kickback;

    // Draw/equip curve
    if (params.drawProgress < 1.0) {
      const dCurve = Math.sin((1.0 - params.drawProgress) * Math.PI * 0.5);
      py -= dCurve * 0.16;
      pz += dCurve * 0.10;
    }

    // COD MW4 high-ready tactical sprint cant + slide cant + vault dip
    const sprintAmt = params.tacSprintBlend * (1.0 - params.adsBlend);
    px += sprintAmt * -0.05;
    py += sprintAmt * 0.04;
    pz += sprintAmt * 0.05;

    let rx = this.swayPitch + params.kickback * 1.1 + sprintAmt * 0.38;
    let ry = this.swayYaw + sprintAmt * 0.52;
    let rz = -this.swayYaw * 0.45 + params.recoilRoll + sprintAmt * 0.22;

    // CQB Wall-Obstruction High-Ready Compression (prevents muzzle clipping into cover)
    if (params.wallObstruction > 0.01) {
      const obs = params.wallObstruction * (1.0 - params.adsBlend * 0.45);
      pz += obs * 0.16;
      py -= obs * 0.08;
      rx += obs * 0.58;
      ry += obs * 0.42;
    }

    // Tactical slide viewmodel cant
    if (params.slideBlend > 0.01) {
      pz -= params.slideBlend * 0.03;
      rz += params.slideBlend * 0.46;
      py -= params.slideBlend * 0.025;
    }

    // Vault / mantle brace
    if (params.vaultBlend > 0.01) {
      py -= params.vaultBlend * 0.09;
      rx -= params.vaultBlend * 0.28;
      rz += params.vaultBlend * 0.24;
    }

    // Directional hurt stagger on viewmodel
    if (Math.abs(params.hurtRoll) > 0.001) {
      rz += params.hurtRoll * 1.35;
      py -= Math.abs(params.hurtRoll) * 0.25;
    }

    // Inspect [I] tilt
    if (this.inspectTimer > 0) {
      const iu = 1.0 - this.inspectTimer / 2.15;
      const env = Math.sin(iu * Math.PI);
      px -= env * 0.08;
      py += env * 0.03;
      ry -= env * 0.85;
      rz -= env * 0.52;
    }

    // Left arm default foregrip target
    let lArmX = -0.088;
    let lArmY = -0.095;
    let lArmZ = 0.04;
    let lArmRx = 0.22;
    let lArmRy = -0.24;
    let lArmRz = 0.44;

    // Multi-stage tactical reload animation with magazine drop
    if (!params.isReloading) {
      this.magDroppedThisReload = false;
    } else {
      const p = params.reloadProgress;
      const curve = Math.sin(p * Math.PI);
      py -= curve * 0.14;
      rx -= curve * 0.38;
      rz += curve * 0.55;

      // Left arm detaches mag, drops down out of sight, slaps fresh mag in, racks bolt
      if (p < 0.45) {
        const pull = Math.sin((p / 0.45) * Math.PI * 0.5);
        lArmY -= pull * 0.14;
        lArmZ += pull * 0.08;
        lArmRx -= pull * 0.5;
        if (p >= 0.18 && !this.magDroppedThisReload) {
          this.magDroppedThisReload = true;
          if (params.onDropMagazine) {
            const magPos = new THREE.Vector3(0, -0.08, 0.02);
            this.weaponGroup.localToWorld(magPos);
            params.onDropMagazine(magPos);
          }
        }
      } else if (p < 0.72) {
        const insert = Math.sin(((p - 0.45) / 0.27) * Math.PI);
        lArmY -= (1 - insert) * 0.08;
        lArmZ += insert * 0.05;
      } else {
        // Bolt rack snap
        const bolt = Math.sin(((p - 0.72) / 0.28) * Math.PI);
        pz += bolt * 0.04;
        lArmX += bolt * 0.05;
        lArmY += bolt * 0.04;
        lArmZ += bolt * 0.10;
      }
    }

    // Armor plate insertion [V]
    this.plateMesh.visible = false;
    if (params.isPlating && params.plateProgress > 0) {
      const u = params.plateProgress;
      const env = Math.sin(u * Math.PI);
      px += env * 0.14;
      py -= env * 0.18;
      ry += env * 0.55;
      rz -= env * 0.42;

      this.plateMesh.visible = true;
      lArmX = THREE.MathUtils.lerp(-0.075, -0.22, env);
      lArmY = THREE.MathUtils.lerp(-0.05, 0.08, env);
      lArmZ = THREE.MathUtils.lerp(-0.02, 0.16, env);
      lArmRx = -0.25 * env;
      lArmRy = 0.45 * env;
      lArmRz = -0.35 * env;
    }

    // Grenade pull & whip [G]
    this.fragMesh.visible = false;
    if (this.grenadeAnimTimer > 0) {
      const u = 1.0 - this.grenadeAnimTimer / 0.56;
      const env = Math.sin(u * Math.PI);
      px += env * 0.12;
      py -= env * 0.15;
      rz -= env * 0.35;

      this.fragMesh.visible = u < 0.78;
      lArmX = -0.18 * env;
      lArmY = u < 0.55 ? 0.08 * env : 0.12 * (1 - u);
      lArmZ = u < 0.55 ? 0.02 : -0.26 * (u - 0.55);
      lArmRx = u < 0.55 ? 0.35 : -0.95 * (u - 0.55);
    }

    // Close-quarters melee stock smash [T / MMB]
    if (params.meleeProgress > 0 && params.meleeProgress < 1) {
      const m = params.meleeProgress;
      if (m < 0.25) {
        const w = m / 0.25;
        px += w * 0.11;
        ry -= w * 0.55;
        pz += w * 0.08;
      } else {
        const s = Math.sin(((m - 0.25) / 0.75) * Math.PI);
        px -= s * 0.26;
        py += s * 0.04;
        pz -= s * 0.28;
        ry += s * 1.15;
        rz += s * 0.75;
      }
    }

    this.leftArm.root.position.set(lArmX, lArmY, lArmZ);
    this.leftArm.root.rotation.set(lArmRx, lArmRy, lArmRz);

    this.weaponGroup.position.set(px, py, pz);
    this.weaponGroup.rotation.set(rx, ry, rz);

    this.beamMat.uniforms.uIntensity.value = params.postFxActive ? 1.0 : 0.7;

    if (params.muzzleFlash > 0.02) {
      this.muzzleLight.intensity = params.muzzleFlash * 52.0;
      this.muzzleSprite.visible = true;
      this.muzzleSprite.rotation.z += 0.85;
      this.muzzleMat.opacity = params.muzzleFlash;
    } else {
      this.muzzleLight.intensity = 0;
      this.muzzleSprite.visible = false;
    }

    // Laser dot sits at exact WASM raycast surface hit distance
    const aimYaw = params.camYaw + params.deadzoneYaw;
    const aimPitch = params.camPitch + params.deadzonePitch;
    const cosP = Math.cos(aimPitch);
    const dirX = -Math.sin(aimYaw) * cosP;
    const dirY = Math.sin(aimPitch);
    const dirZ = -Math.cos(aimYaw) * cosP;
    const d = Math.max(0.5, params.aimRayDistance - 0.04);

    this.laserDot.visible = params.adsBlend < 0.85;
    this.laserDot.position.set(
      params.camera.position.x + dirX * d,
      params.camera.position.y + dirY * d,
      params.camera.position.z + dirZ * d
    );
  }
}
