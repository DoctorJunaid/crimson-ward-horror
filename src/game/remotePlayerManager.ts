import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { AssetStore } from '../engine/assets.ts';
import type { TeamId } from '../net/lanClient.ts';
import { SoldierRigController } from './soldierRig.ts';

function createRivalFlashTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 240, 190, 1.0)');
  g.addColorStop(0.45, 'rgba(255, 130, 35, 0.75)');
  g.addColorStop(1, 'rgba(255, 80, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

interface SnapshotSample {
  timeMs: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  speed: number;
  lean: number;
  weaponKind: number;
}

const INTERP_DELAY_MS = 85;

function lerpAngle(a: number, b: number, t: number): number {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class RemotePlayerManager {
  readonly root = new THREE.Group();
  private readonly rig: SoldierRigController;
  private readonly muzzleSprite: THREE.Sprite;
  private readonly muzzleLight: THREE.PointLight;
  private readonly iffBeacon: THREE.Mesh;
  private readonly iffMat: THREE.MeshBasicMaterial;

  private readonly snapshots: SnapshotSample[] = [];
  private visible = false;
  private alive = true;
  private deathProgress = 0;
  private flashTimer = 0;

  private readonly curPos = new THREE.Vector3(0, 0, -15.2);
  private curYaw = Math.PI;
  private curPitch = 0;
  private curCrouch = false;
  private curSpeed = 0;
  private curLean = 0;
  private curWeaponKind = 0;

  private readonly ray = new THREE.Ray();
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpHit = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private strideAccum = 0;

  private constructor(
    scene: THREE.Scene,
    model: THREE.Object3D,
    animations: THREE.AnimationClip[],
    weaponProto: THREE.Object3D | null
  ) {
    this.rig = new SoldierRigController(model, animations, this.root, weaponProto);

    // Shoulder/helmet IFF strobe so rival reads clearly against concrete
    this.iffMat = new THREE.MeshBasicMaterial({ color: 0xe64b3c });
    this.iffBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), this.iffMat);
    this.iffBeacon.position.set(0, 1.92, 0);
    this.root.add(this.iffBeacon);

    this.muzzleSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createRivalFlashTexture(),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.muzzleSprite.position.set(0.16, 1.38, 0.52);
    this.muzzleSprite.scale.set(0.42, 0.42, 1);
    this.muzzleSprite.visible = false;
    this.root.add(this.muzzleSprite);

    this.muzzleLight = new THREE.PointLight(0xff9c3b, 0, 11, 1.75);
    this.muzzleLight.position.set(0, -50, 0);
    scene.add(this.muzzleLight);

    this.root.visible = false;
    scene.add(this.root);
  }

  static async create(scene: THREE.Scene, assets: AssetStore): Promise<RemotePlayerManager> {
    const charAsset = await assets.loadCharacter('soldier.glb');
    const cloned = SkeletonUtils.clone(charAsset.scene);
    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        obj.material = obj.material.clone();
        obj.material.color.setHex(0x6e5e58);
        obj.material.roughness = Math.min(1, obj.material.roughness * 1.1);
      }
    });
    return new RemotePlayerManager(scene, cloned, charAsset.animations, null);
  }

  setWarmupVisible(visible: boolean): void {
    if (!this.visible) {
      this.muzzleSprite.visible = visible;
      this.root.visible = visible;
      if (visible) this.root.position.set(0, -40, 0);
      else this.root.position.copy(this.curPos);
    }
  }

  setActive(active: boolean, team: TeamId = 'bravo'): void {
    this.visible = active;
    this.root.visible = active;
    this.iffMat.color.setHex(team === 'alpha' ? 0x45d8e6 : 0xe84a3c);
    this.alive = true;
    this.deathProgress = 0;
    this.strideAccum = 0;
    this.snapshots.length = 0;
    this.rig.resetPose();
  }

  snapTo(x: number, y: number, z: number, yaw: number): void {
    this.curPos.set(x, y, z);
    this.curYaw = yaw;
    this.curPitch = 0;
    this.curCrouch = false;
    this.curSpeed = 0;
    this.curLean = 0;
    this.curWeaponKind = 0;
    this.snapshots.length = 0;
    this.snapshots.push({
      timeMs: performance.now(),
      x,
      y,
      z,
      yaw,
      pitch: 0,
      crouch: false,
      speed: 0,
      lean: 0,
      weaponKind: 0,
    });
    this.alive = true;
    this.deathProgress = 0;
    this.strideAccum = 0;
    this.rig.resetPose();
    this.root.position.copy(this.curPos);
    this.root.rotation.y = this.curYaw + Math.PI;
  }

  pushSnapshot(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    crouch: boolean,
    speed: number,
    lean = 0,
    weaponKind = 0
  ): void {
    const footY = Math.max(0, y - 1.66);
    const now = performance.now();
    this.snapshots.push({
      timeMs: now,
      x,
      y: footY,
      z,
      yaw,
      pitch,
      crouch,
      speed,
      lean,
      weaponKind,
    });
    while (this.snapshots.length > 24) {
      this.snapshots.shift();
    }
  }

  triggerFire(): void {
    this.flashTimer = 0.06;
    this.muzzleSprite.visible = true;
    this.muzzleLight.position.set(this.curPos.x, this.curPos.y + 1.45, this.curPos.z);
    this.muzzleLight.intensity = 18.0;
    this.rig.triggerFireRecoil();
  }

  triggerFlinch(headshot = false): void {
    this.rig.triggerHit(headshot);
  }

  markDead(): void {
    this.alive = false;
    this.rig.triggerDeath(true, Math.random() > 0.5 ? 1 : -1);
  }

  getWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.curPos);
  }

  /** Accurate head/body AABB raycast for 1v1 PvP hit detection. */
  raycastHit(
    origin: THREE.Vector3,
    dir: THREE.Vector3
  ): { zone: 'head' | 'body'; dist: number; point: THREE.Vector3 } | null {
    if (!this.visible || !this.alive) return null;

    this.ray.set(origin, dir);
    const crouchDrop = this.curCrouch ? 0.38 : 0.0;

    this.tmpBox.min.set(
      this.curPos.x - 0.19,
      this.curPos.y + 1.42 - crouchDrop,
      this.curPos.z - 0.19
    );
    this.tmpBox.max.set(
      this.curPos.x + 0.19,
      this.curPos.y + 1.82 - crouchDrop,
      this.curPos.z + 0.19
    );
    const headHit = this.ray.intersectBox(this.tmpBox, this.tmpHit);
    if (headHit) {
      const d = origin.distanceTo(headHit);
      if (d > 0.15) {
        return { zone: 'head', dist: d, point: headHit.clone() };
      }
    }

    this.tmpBox.min.set(this.curPos.x - 0.32, this.curPos.y, this.curPos.z - 0.30);
    this.tmpBox.max.set(
      this.curPos.x + 0.32,
      this.curPos.y + 1.42 - crouchDrop,
      this.curPos.z + 0.30
    );
    const bodyHit = this.ray.intersectBox(this.tmpBox, this.tmpHit);
    if (bodyHit) {
      const d = origin.distanceTo(bodyHit);
      if (d > 0.15) {
        return { zone: 'body', dist: d, point: bodyHit.clone() };
      }
    }
    return null;
  }

  update(
    dt: number,
    onFootstep?: (x: number, y: number, z: number, crouched: boolean) => void
  ): void {
    if (!this.visible) return;

    // 85ms Snapshot Interpolation Buffer (jitter-free Wi-Fi / LAN playback)
    if (this.snapshots.length >= 2) {
      const renderTime = performance.now() - INTERP_DELAY_MS;
      let a = this.snapshots[0];
      let b = this.snapshots[this.snapshots.length - 1];
      for (let i = 0; i < this.snapshots.length - 1; i++) {
        if (this.snapshots[i].timeMs <= renderTime && this.snapshots[i + 1].timeMs >= renderTime) {
          a = this.snapshots[i];
          b = this.snapshots[i + 1];
          break;
        }
      }
      if (renderTime >= b.timeMs) {
        const prev = this.snapshots[this.snapshots.length - 2];
        const spanMs = b.timeMs - prev.timeMs;
        let vx = 0;
        let vz = 0;
        if (spanMs >= 8 && spanMs <= 250) {
          const dtSec = spanMs / 1000;
          vx = (b.x - prev.x) / dtSec;
          vz = (b.z - prev.z) / dtSec;
          const spd = Math.hypot(vx, vz);
          if (spd > 9.0) {
            const scale = 9.0 / spd;
            vx *= scale;
            vz *= scale;
          }
        }
        const extrapSec = Math.min(0.12, (renderTime - b.timeMs) / 1000);
        this.tmpTargetPos.set(b.x + vx * extrapSec, b.y, b.z + vz * extrapSec);
        this.curPos.lerp(this.tmpTargetPos, Math.min(1, dt * 18));
        this.curYaw = lerpAngle(this.curYaw, b.yaw, Math.min(1, dt * 18));
        this.curPitch += (b.pitch - this.curPitch) * Math.min(1, dt * 18);
        this.curLean += (b.lean - this.curLean) * Math.min(1, dt * 18);
        this.curCrouch = b.crouch;
        this.curSpeed = b.speed;
        this.curWeaponKind = b.weaponKind;
      } else {
        const span = Math.max(1, b.timeMs - a.timeMs);
        const t = THREE.MathUtils.clamp((renderTime - a.timeMs) / span, 0, 1);
        this.curPos.set(
          THREE.MathUtils.lerp(a.x, b.x, t),
          THREE.MathUtils.lerp(a.y, b.y, t),
          THREE.MathUtils.lerp(a.z, b.z, t)
        );
        this.curYaw = lerpAngle(a.yaw, b.yaw, t);
        this.curPitch = THREE.MathUtils.lerp(a.pitch, b.pitch, t);
        this.curLean = THREE.MathUtils.lerp(a.lean, b.lean, t);
        this.curCrouch = t > 0.5 ? b.crouch : a.crouch;
        this.curSpeed = THREE.MathUtils.lerp(a.speed, b.speed, t);
        this.curWeaponKind = t > 0.5 ? b.weaponKind : a.weaponKind;
      }
    }
    this.rig.setWeaponKind(this.curWeaponKind);

    if (this.alive && this.curSpeed > 0.65) {
      this.strideAccum += this.curSpeed * dt;
      const stepLen = this.curCrouch ? 1.55 : 2.15;
      if (this.strideAccum >= stepLen) {
        this.strideAccum = 0;
        onFootstep?.(this.curPos.x, this.curPos.y, this.curPos.z, this.curCrouch);
      }
    }

    this.root.position.copy(this.curPos);
    this.root.rotation.y = this.curYaw + Math.PI;
    this.iffBeacon.position.y = this.curCrouch ? 1.48 : 1.92;

    if (!this.alive) {
      this.deathProgress = Math.min(1, this.deathProgress + dt * 2.6);
    } else {
      this.deathProgress = 0;
    }

    this.rig.update({
      dt,
      speed: this.curSpeed,
      crouch: this.curCrouch,
      aimPitch: this.curPitch,
      lean: this.curLean,
      alive: this.alive,
      deathProgress: this.deathProgress,
    });

    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
      this.muzzleLight.intensity = (this.flashTimer / 0.06) * 18.0;
      if (this.flashTimer <= 0) {
        this.muzzleSprite.visible = false;
      }
    } else {
      this.muzzleLight.intensity = 0;
    }
  }
}
