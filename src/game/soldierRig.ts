import * as THREE from 'three';

let sharedShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedShadowTex) return sharedShadowTex;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sharedShadowTex = new THREE.CanvasTexture(c);
  sharedShadowTex.needsUpdate = true;
  return sharedShadowTex;
}

function buildCompactThirdPersonRifle(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e23,
    roughness: 0.44,
    metalness: 0.75,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x26292d,
    roughness: 0.7,
    metalness: 0.15,
  });
  // Total length ~0.78m along +Z (forward from handgrip)
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.068, 0.34), bodyMat);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.088, 0.20), polymerMat);
  stock.position.set(0, -0.01, -0.25);
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.046, 0.22), polymerMat);
  handguard.position.set(0, 0.008, 0.26);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.22, 6), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.012, 0.45);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.135, 0.045), bodyMat);
  mag.position.set(0, -0.085, 0.08);
  mag.rotation.x = 0.24;
  g.add(receiver, stock, handguard, barrel, mag);
  return g;
}

function buildCompactThirdPersonMp7(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e23,
    roughness: 0.44,
    metalness: 0.72,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x26292d,
    roughness: 0.68,
    metalness: 0.18,
  });
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.072, 0.24), bodyMat);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.055, 0.14), polymerMat);
  stock.position.set(0, -0.005, -0.17);
  const foregrip = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.09, 0.032), polymerMat);
  foregrip.position.set(0, -0.075, 0.09);
  const suppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.19, 8), bodyMat);
  suppressor.rotation.x = Math.PI / 2;
  suppressor.position.set(0, 0.012, 0.21);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.15, 0.036), polymerMat);
  mag.position.set(0, -0.09, 0.01);
  mag.rotation.x = 0.08;
  g.add(receiver, stock, foregrip, suppressor, mag);
  return g;
}

function buildCompactThirdPersonM870(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e2126,
    roughness: 0.4,
    metalness: 0.78,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x222529,
    roughness: 0.74,
    metalness: 0.12,
  });
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.26), bodyMat);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.095, 0.24), polymerMat);
  stock.position.set(0, -0.022, -0.23);
  stock.rotation.x = 0.14;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.44, 8), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.018, 0.34);
  const tubeMag = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.36, 7), bodyMat);
  tubeMag.rotation.x = Math.PI / 2;
  tubeMag.position.set(0, -0.008, 0.3);
  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.044, 0.17), polymerMat);
  pump.position.set(0, -0.012, 0.24);
  g.add(receiver, stock, barrel, tubeMag, pump);
  return g;
}

export class SoldierRigController {
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  readonly contactShadow: THREE.Mesh;
  readonly weaponHoldGroup: THREE.Group;
  private readonly weaponMeshes: THREE.Group[] = [];
  private currentWeaponKind = 0;

  private readonly idleAction: THREE.AnimationAction | null;
  private readonly walkAction: THREE.AnimationAction | null;
  private readonly runAction: THREE.AnimationAction | null;
  private activeClip: 'idle' | 'walk' | 'run' = 'idle';

  private readonly hips: THREE.Bone | null = null;
  private readonly spine: THREE.Bone | null = null;
  private readonly spine1: THREE.Bone | null = null;
  private readonly spine2: THREE.Bone | null = null;
  private readonly head: THREE.Bone | null = null;
  private readonly leftArm: THREE.Bone | null = null;
  private readonly rightArm: THREE.Bone | null = null;
  private readonly rightHand: THREE.Bone | null = null;
  private readonly leftUpLeg: THREE.Bone | null = null;
  private readonly leftLeg: THREE.Bone | null = null;
  private readonly rightUpLeg: THREE.Bone | null = null;
  private readonly rightLeg: THREE.Bone | null = null;

  private readonly baseHipsHeight: number = 106.0;
  private readonly hipsAxisZ: boolean = true;
  private crouchBlend = 0;
  private hurtDir = 0;
  private hurtZoneHead = false;
  private flinchTimer = 0;
  private fireKickTimer = 0;
  private deathFallBack = false;

  constructor(
    model: THREE.Object3D,
    animations: THREE.AnimationClip[],
    rootGroup: THREE.Group,
    weaponProto: THREE.Object3D | null
  ) {
    this.model = model;
    this.model.rotation.y = Math.PI;
    rootGroup.add(this.model);

    // Grounded blob contact shadow so characters never look floaty on Fast preset
    const shadowGeo = new THREE.PlaneGeometry(1.05, 1.05);
    shadowGeo.rotateX(-Math.PI / 2);
    this.contactShadow = new THREE.Mesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({
        map: getContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );
    this.contactShadow.position.y = 0.014;
    rootGroup.add(this.contactShadow);

    const findBone = (name: string): THREE.Bone | null => {
      let found: THREE.Bone | null = null;
      this.model.traverse((o) => {
        if (!found && o instanceof THREE.Bone && o.name === name) found = o;
      });
      return found;
    };

    this.hips = findBone('mixamorig:Hips') ?? findBone('Hips');
    this.spine = findBone('mixamorig:Spine') ?? findBone('Spine');
    this.spine1 = findBone('mixamorig:Spine1') ?? findBone('Spine1');
    this.spine2 = findBone('mixamorig:Spine2') ?? findBone('Spine2');
    this.head = findBone('mixamorig:Head') ?? findBone('Head');
    this.leftArm = findBone('mixamorig:LeftArm') ?? findBone('LeftArm');
    this.rightArm = findBone('mixamorig:RightArm') ?? findBone('RightArm');
    this.rightHand = findBone('mixamorig:RightHand') ?? findBone('RightHand');
    this.leftUpLeg = findBone('mixamorig:LeftUpLeg') ?? findBone('LeftUpLeg');
    this.leftLeg = findBone('mixamorig:LeftLeg') ?? findBone('LeftLeg');
    this.rightUpLeg = findBone('mixamorig:RightUpLeg') ?? findBone('RightUpLeg');
    this.rightLeg = findBone('mixamorig:RightLeg') ?? findBone('RightLeg');

    if (this.hips) {
      this.hipsAxisZ = Math.abs(this.hips.position.z) > Math.abs(this.hips.position.y);
      this.baseHipsHeight = this.hipsAxisZ ? this.hips.position.z : this.hips.position.y;
    }

    // Mount 3rd-person weapon directly to RightHand bone (compensating Mixamo 0.01 Character scale)
    this.weaponHoldGroup = new THREE.Group();
    if (weaponProto) {
      const wp = weaponProto.clone();
      const box = new THREE.Box3().setFromObject(wp);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const maxDim = Math.max(sz.x, sz.y, sz.z, 0.01);
      wp.scale.multiplyScalar(0.76 / maxDim);
      this.weaponHoldGroup.add(wp);
    } else {
      const mk18 = buildCompactThirdPersonRifle();
      const mp7 = buildCompactThirdPersonMp7();
      const m870 = buildCompactThirdPersonM870();
      mp7.visible = false;
      m870.visible = false;
      this.weaponMeshes.push(mk18, mp7, m870);
      this.weaponHoldGroup.add(mk18, mp7, m870);
    }
    this.weaponHoldGroup.scale.setScalar(100.0);
    this.weaponHoldGroup.position.set(2.0, 12.0, 4.0);
    this.weaponHoldGroup.rotation.set(Math.PI * 0.48, 0.08, -0.1);
    if (this.rightHand) {
      this.rightHand.add(this.weaponHoldGroup);
    } else {
      this.weaponHoldGroup.scale.setScalar(1.0);
      this.weaponHoldGroup.position.set(0.18, 1.32, 0.25);
      rootGroup.add(this.weaponHoldGroup);
    }

    this.mixer = new THREE.AnimationMixer(this.model);
    const idleClip = THREE.AnimationClip.findByName(animations, 'Idle') ?? animations[0] ?? null;
    const walkClip = THREE.AnimationClip.findByName(animations, 'Walk') ?? null;
    const runClip = THREE.AnimationClip.findByName(animations, 'Run') ?? null;

    this.idleAction = idleClip ? this.mixer.clipAction(idleClip) : null;
    this.walkAction = walkClip ? this.mixer.clipAction(walkClip) : null;
    this.runAction = runClip ? this.mixer.clipAction(runClip) : null;
    this.idleAction?.play();
  }

  setWeaponKind(kind: number): void {
    const k = kind === 1 || kind === 2 ? kind : 0;
    if (k === this.currentWeaponKind || this.weaponMeshes.length === 0) return;
    this.currentWeaponKind = k;
    for (let i = 0; i < this.weaponMeshes.length; i++) {
      this.weaponMeshes[i].visible = i === k;
    }
  }

  triggerFireRecoil(): void {
    this.fireKickTimer = 0.11;
  }

  triggerDeath(fallBack = true, twistSide = 1): void {
    this.deathFallBack = fallBack;
    this.hurtDir = twistSide;
  }

  triggerHit(isHeadshot = false, side: number = Math.random() > 0.5 ? 1 : -1): void {
    this.flinchTimer = 0.26;
    this.hurtDir = side;
    this.hurtZoneHead = isHeadshot;
  }

  resetPose(): void {
    this.flinchTimer = 0;
    this.fireKickTimer = 0;
    this.deathFallBack = false;
    this.crouchBlend = 0;
    this.model.rotation.set(0, Math.PI, 0);
    this.model.position.set(0, 0, 0);
    this.weaponHoldGroup.rotation.set(Math.PI * 0.48, 0.08, -0.1);
    this.contactShadow.scale.set(1, 1, 1);
  }

  update(params: {
    dt: number;
    speed: number;
    crouch: boolean;
    aimPitch: number;
    lean: number;
    alive: boolean;
    deathProgress: number;
    externalFlinch?: number;
  }): void {
    const dt = params.dt;

    if (params.alive) {
      this.model.rotation.x = 0;
      this.model.position.y = 0;
      this.mixer.timeScale = 1.0;

      const targetClip: 'idle' | 'walk' | 'run' =
        params.speed > 2.2 ? 'run' : params.speed > 0.25 ? 'walk' : 'idle';
      if (targetClip !== this.activeClip) {
        const prev =
          this.activeClip === 'run'
            ? this.runAction
            : this.activeClip === 'walk'
              ? this.walkAction
              : this.idleAction;
        const next =
          targetClip === 'run'
            ? this.runAction
            : targetClip === 'walk'
              ? this.walkAction
              : this.idleAction;
        if (next) {
          next.reset().fadeIn(0.14).play();
          prev?.fadeOut(0.14);
        }
        this.activeClip = targetClip;
      }
      this.mixer.update(dt);
    } else {
      this.mixer.timeScale = 0.08;
      this.mixer.update(dt);
    }

    if (this.flinchTimer > 0) {
      this.flinchTimer = Math.max(0, this.flinchTimer - dt);
    }
    if (this.fireKickTimer > 0) {
      this.fireKickTimer = Math.max(0, this.fireKickTimer - dt);
    }
    const fireKick = this.fireKickTimer / 0.11;
    const flinch = Math.max(
      this.flinchTimer > 0 ? this.flinchTimer / 0.26 : 0,
      params.externalFlinch ?? 0
    );

    const crouchTarget = params.crouch && params.alive ? 1 : 0;
    this.crouchBlend += (crouchTarget - this.crouchBlend) * Math.min(1, dt * 14);

    if (params.alive) {
      // Real skeletal knee-bend crouch keeping feet planted on y = 0 (no underground sink!)
      if (this.hips) {
        const drop = this.baseHipsHeight - this.crouchBlend * 34.0;
        if (this.hipsAxisZ) this.hips.position.z = drop;
        else this.hips.position.y = drop;
      }
      if (this.leftUpLeg) this.leftUpLeg.rotation.x -= this.crouchBlend * 0.78;
      if (this.rightUpLeg) this.rightUpLeg.rotation.x -= this.crouchBlend * 0.78;
      if (this.leftLeg) this.leftLeg.rotation.x += this.crouchBlend * 1.42;
      if (this.rightLeg) this.rightLeg.rotation.x += this.crouchBlend * 1.42;

      // Upper-body look pitch + Q/E lean + directional hit stagger
      const pitchClamp = THREE.MathUtils.clamp(params.aimPitch, -0.75, 0.75);
      const leanClamp = THREE.MathUtils.clamp(params.lean, -1, 1);

      if (this.spine) {
        this.spine.rotation.x += this.crouchBlend * 0.32;
        this.spine.rotation.z -= leanClamp * 0.24;
      }
      if (this.spine1) {
        this.spine1.rotation.x -= pitchClamp * 0.35 + (this.hurtZoneHead ? 0 : flinch * 0.25);
        this.spine1.rotation.y += flinch * this.hurtDir * 0.34;
      }
      if (this.spine2) {
        this.spine2.rotation.x -= pitchClamp * 0.4 + fireKick * 0.14;
        this.spine2.rotation.z -= leanClamp * 0.16;
      }
      if (this.head) {
        this.head.rotation.x -= pitchClamp * 0.3 + (this.hurtZoneHead ? flinch * 0.65 : 0);
        this.head.rotation.z += flinch * this.hurtDir * 0.25;
      }
      if (this.rightArm) {
        this.rightArm.rotation.x -= pitchClamp * 0.25 + fireKick * 0.22;
      }
      if (this.leftArm) {
        this.leftArm.rotation.x -= pitchClamp * 0.25 + fireKick * 0.16;
      }
      this.weaponHoldGroup.rotation.x = Math.PI * 0.48 - fireKick * 0.18;
      this.contactShadow.scale.set(1 + this.crouchBlend * 0.2, 1 + this.crouchBlend * 0.2, 1);
    } else {
      // Multi-bone knee-buckle + directional torso crumple
      const d = THREE.MathUtils.clamp(params.deathProgress, 0, 1);
      const ease = d * (2 - d);
      if (this.hips) {
        const collapsed = THREE.MathUtils.lerp(this.baseHipsHeight, this.baseHipsHeight * 0.16, ease);
        if (this.hipsAxisZ) this.hips.position.z = collapsed;
        else this.hips.position.y = collapsed;
      }
      if (this.leftUpLeg) this.leftUpLeg.rotation.x -= ease * 1.05;
      if (this.rightUpLeg) this.rightUpLeg.rotation.x -= ease * 0.65;
      if (this.leftLeg) this.leftLeg.rotation.x += ease * 1.45;
      if (this.rightLeg) this.rightLeg.rotation.x += ease * 1.25;
      if (this.spine) {
        this.spine.rotation.x += this.deathFallBack ? -ease * 0.35 : ease * 0.68;
        this.spine.rotation.y += ease * 0.35 * (this.hurtDir || 1);
      }
      if (this.head) {
        this.head.rotation.x += this.deathFallBack ? -ease * 0.35 : ease * 0.55;
      }
      if (this.leftArm) this.leftArm.rotation.z += ease * 0.72;
      if (this.rightArm) this.rightArm.rotation.z -= ease * 0.65;
      this.model.rotation.x = this.deathFallBack ? ease * (Math.PI * 0.44) : -ease * (Math.PI * 0.36);
      this.model.position.y = ease * 0.08;
      this.contactShadow.scale.set(1 + ease * 0.65, 1 + ease * 0.9, 1);
    }
  }
}
