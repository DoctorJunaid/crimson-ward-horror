import * as THREE from 'three';
import type { SimSnapshot } from './simSnapshot.ts';

/**
 * First-person bodycam CameraRig handling stride/lean/recoil/FOV spring dynamics
 * and the live foggy St. Jude Iron Gate title vista.
 */
export class CameraRig {
  private fovCur: number;
  private fovVel = 0;

  constructor(initialFov: number) {
    this.fovCur = initialFov;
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

    if (!isLocked && !matchEnded && !isCountdown) {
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
