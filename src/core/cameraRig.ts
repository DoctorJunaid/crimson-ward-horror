import * as THREE from 'three';
import type { SimSnapshot } from './simSnapshot.ts';

export interface KillcamFrame {
  t: number;
  rx: number;
  ry: number;
  rz: number;
  px: number;
  py: number;
  pz: number;
}

/**
 * Modular bodycam CameraRig handling 1st-person stride/lean/recoil/FOV spring dynamics,
 * live 3D lobby orbit camera, and 3.5s Killcam ring-buffer playback.
 */
export class CameraRig {
  private fovCur: number;
  private fovVel = 0;

  private readonly killcamRing: KillcamFrame[] = [];
  private killcamReplayFrames: KillcamFrame[] = [];
  private lastKillcamSample = 0;
  private killcamPlaying = false;
  private killcamTimer = 0;

  constructor(initialFov: number) {
    this.fovCur = initialFov;
  }

  isKillcamActive(): boolean {
    return this.killcamPlaying;
  }

  recordKillcamSample(
    elapsedSec: number,
    rivalX: number,
    rivalEyeY: number,
    rivalZ: number,
    snap: SimSnapshot
  ): void {
    if (elapsedSec - this.lastKillcamSample < 0.025) return;
    this.lastKillcamSample = elapsedSec;
    this.killcamRing.push({
      t: elapsedSec,
      rx: rivalX,
      ry: rivalEyeY,
      rz: rivalZ,
      px: snap.camX,
      py: snap.camY,
      pz: snap.camZ,
    });
    while (this.killcamRing.length > 140) {
      this.killcamRing.shift();
    }
  }

  startKillcam(): boolean {
    if (this.killcamRing.length < 6) return false;
    this.killcamReplayFrames = this.killcamRing.slice();
    this.killcamPlaying = true;
    this.killcamTimer = 0;
    return true;
  }

  stopKillcam(): void {
    this.killcamPlaying = false;
    this.killcamTimer = 0;
  }

  update(params: {
    camera: THREE.PerspectiveCamera;
    snap: SimSnapshot;
    dt: number;
    elapsedSec: number;
    baseFov: number;
    isLocked: boolean;
    matchEnded: boolean;
    isCountdown: boolean;
  }): { showViewmodel: boolean } {
    const { camera, snap, dt, elapsedSec, baseFov, isLocked, matchEnded, isCountdown } = params;

    let showViewmodel = true;

    if (this.killcamPlaying && this.killcamReplayFrames.length > 0) {
      this.killcamTimer += dt;
      const u = Math.min(1, this.killcamTimer / 3.2);
      const idx = Math.min(
        this.killcamReplayFrames.length - 1,
        Math.floor(u * this.killcamReplayFrames.length)
      );
      const kf = this.killcamReplayFrames[idx];
      camera.position.set(kf.rx, kf.ry + 0.12, kf.rz);
      camera.lookAt(kf.px, kf.py - 0.15, kf.pz);
      showViewmodel = false;
    } else if (!isLocked && !matchEnded && !isCountdown) {
      const swayX = Math.sin(elapsedSec * 0.25) * 1.15;
      const swayY = Math.sin(elapsedSec * 0.42) * 0.12;
      camera.position.set(-1.2 + swayX, 2.2 + swayY, 57.5 + Math.cos(elapsedSec * 0.2) * 0.9);
      camera.lookAt(0.2, 2.5, 22.0);
      showViewmodel = false;
    } else {
      const speed = snap.playerSpeed;
      const adsBlend = snap.adsBlend;
      const shake = snap.cameraShake;

      const rollSway =
        Math.sin(snap.walkPhase) * 0.015 * Math.min(1, speed / 3.2) * (1 - adsBlend * 0.65) -
        snap.leanAmount * 0.14 +
        snap.slideBlend * 0.105 +
        snap.hurtRoll;
      const shakePitch = shake > 0.01 ? (Math.random() - 0.5) * 0.055 * shake : 0;
      const shakeYaw = shake > 0.01 ? (Math.random() - 0.5) * 0.055 * shake : 0;
      const shakeRoll = shake > 0.01 ? (Math.random() - 0.5) * 0.075 * shake : 0;

      camera.rotation.order = 'YXZ';
      camera.position.set(snap.camX, snap.camY, snap.camZ);
      camera.rotation.set(
        snap.camPitch + snap.aimPunchPitch + shakePitch + snap.stridePitchNod - snap.vaultBlend * 0.09,
        snap.camYaw + snap.aimPunchYaw + shakeYaw,
        rollSway + shakeRoll + snap.vaultBlend * 0.065
      );
    }

    const targetFov =
      THREE.MathUtils.lerp(baseFov, baseFov - 24, snap.adsBlend) +
      Math.min(8.5, snap.playerSpeed * 1.35) * (1 - snap.adsBlend * 0.85) +
      snap.slideBlend * 4.8 +
      snap.fovImpulse;
    const fovAccel = (targetFov - this.fovCur) * 145.0 - this.fovVel * 20.0;
    this.fovVel += fovAccel * dt;
    this.fovCur = THREE.MathUtils.clamp(this.fovCur + this.fovVel * dt, 42, 114);
    if (Math.abs(camera.fov - this.fovCur) > 0.03) {
      camera.fov = this.fovCur;
      camera.updateProjectionMatrix();
    }

    return { showViewmodel };
  }
}
