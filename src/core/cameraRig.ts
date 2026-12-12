import * as THREE from 'three';
import { computeAdsPresentation } from './adsAlignment.ts';
import { FEEL_CONFIG } from './feelConfig.ts';
import { noise3D } from './noise.ts';
import type { SimSnapshot } from './simSnapshot.ts';

/**
 * First-person bodycam CameraRig handling trauma² noise shake, stride-synced
 * head-bob, landing compression spring, low-HP limp/breathing, FOV spring,
 * and the live foggy St. Jude Iron Gate title vista.
 */
export class CameraRig {
  private fovCur: number;
  private fovVel = 0;
  private trauma = 0;
  private landDip = 0;
  private landDipVel = 0;

  constructor(initialFov: number) {
    this.fovCur = initialFov;
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + Math.max(0, amount));
  }

  addLandingDip(mag: number): void {
    this.landDipVel -= Math.max(0, mag) * 1.45;
  }

  resetFeel(): void {
    this.trauma = 0;
    this.landDip = 0;
    this.landDipVel = 0;
  }

  update(params: {
    camera: THREE.PerspectiveCamera;
    snap: SimSnapshot;
    dt: number;
    elapsedSec: number;
    baseFov: number;
    cameraMotion?: number;
    isLocked: boolean;
    matchEnded: boolean;
    isCountdown: boolean;
    weaponKind?: number;
  }): { showViewmodel: boolean } {
    const { camera, snap, dt, elapsedSec, baseFov, isLocked, matchEnded, isCountdown } = params;
    const motion = THREE.MathUtils.clamp(params.cameraMotion ?? 1.0, 0, 1);
    const subDt = Math.min(dt, 0.05);

    this.trauma = Math.max(0, this.trauma - FEEL_CONFIG.camera.traumaDecayPerSec * subDt);
    // Landing compression spring
    const landAcc =
      -this.landDip * FEEL_CONFIG.camera.landSpringStiffness -
      this.landDipVel * FEEL_CONFIG.camera.landSpringDamping;
    this.landDipVel += landAcc * subDt;
    this.landDip = THREE.MathUtils.clamp(this.landDip + this.landDipVel * subDt, -0.22, 0.08);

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
      const adsScale = THREE.MathUtils.lerp(1.0, FEEL_CONFIG.camera.bobAdsScale, adsBlend);

      // Low-HP breathing & slight limp bias
      const lowHpRatio =
        snap.playerHp > 0 && snap.playerHp < FEEL_CONFIG.camera.lowHpThreshold
          ? 1.0 - snap.playerHp / FEEL_CONFIG.camera.lowHpThreshold
          : 0.0;

      // Deterministic 3D simplex trauma² shake
      const simShakeTrauma = Math.min(0.6, snap.cameraShake * 0.35);
      const totalTrauma = Math.min(1.0, Math.max(this.trauma, simShakeTrauma));
      const shake = totalTrauma * totalTrauma * motion;
      const t = elapsedSec * FEEL_CONFIG.camera.traumaFreqHz;
      const shakePitch =
        shake > 0.0005 ? noise3D(t, 0.31, 0.71) * FEEL_CONFIG.camera.maxShakePitchRad * shake : 0;
      const shakeYaw =
        shake > 0.0005 ? noise3D(t, 17.3, 4.13) * FEEL_CONFIG.camera.maxShakeYawRad * shake : 0;
      const shakeRoll =
        shake > 0.0005 ? noise3D(t, 41.7, 9.21) * FEEL_CONFIG.camera.maxShakeRollRad * shake : 0;

      // Stride-synced chest/bodycam bob + breathing sway (silky smooth at high sprint speeds)
      const bobSpeedScale = Math.min(1.15, speed / 4.2);
      const bobVert =
        Math.sin(snap.walkPhase * 2.0) * FEEL_CONFIG.camera.bobVertAmp * 0.85 * bobSpeedScale * adsScale * motion;
      const bobLat =
        Math.sin(snap.walkPhase) * FEEL_CONFIG.camera.bobHorizAmp * 0.85 * bobSpeedScale * adsScale * motion;
      const limpDip =
        lowHpRatio > 0
          ? Math.max(0, Math.sin(snap.walkPhase)) * 0.022 * lowHpRatio * bobSpeedScale * motion
          : 0;
      const breathPitch =
        Math.sin(snap.breathPhase) * (0.0028 + lowHpRatio * 0.005) * adsScale * motion;
      const breathRoll =
        Math.cos(snap.breathPhase * 0.5) * (0.0016 + lowHpRatio * 0.0035) * adsScale * motion;

      const rollSway =
        (Math.sin(snap.walkPhase) * 0.011 * Math.min(1, speed / 4.2) * (1 - adsBlend * 0.7) +
          snap.slideBlend * 0.105 +
          breathRoll) *
          motion -
        snap.leanAmount * 0.14 +
        snap.hurtRoll;

      const rightX = Math.cos(snap.camYaw);
      const rightZ = -Math.sin(snap.camYaw);
      const dipY = this.landDip * FEEL_CONFIG.camera.landDipScale * motion * 5.0;

      camera.rotation.order = 'YXZ';
      camera.position.set(
        snap.camX + rightX * bobLat,
        snap.camY + bobVert - limpDip + dipY,
        snap.camZ + rightZ * bobLat
      );
      camera.rotation.set(
        snap.camPitch +
          snap.aimPunchPitch +
          shakePitch +
          breathPitch +
          snap.stridePitchNod * motion -
          snap.vaultBlend * 0.09,
        snap.camYaw + snap.aimPunchYaw + shakeYaw,
        rollSway + shakeRoll + snap.vaultBlend * 0.065
      );
    }

    const adsZoom = computeAdsPresentation(params.weaponKind ?? 0, snap.adsBlend).fovZoomDeg;
    const targetFov =
      baseFov -
      adsZoom +
      Math.min(7.5, Math.max(0, snap.playerSpeed - 1.5) * 1.45) * (1 - snap.adsBlend * 0.85) +
      snap.slideBlend * 4.8 +
      snap.fovImpulse;
    const fovAccel = (targetFov - this.fovCur) * 165.0 - this.fovVel * 23.0;
    this.fovVel += fovAccel * subDt;
    this.fovCur = THREE.MathUtils.clamp(this.fovCur + this.fovVel * subDt, 44, 114);
    if (Math.abs(camera.fov - this.fovCur) > 0.03) {
      camera.fov = this.fovCur;
      camera.updateProjectionMatrix();
    }

    return { showViewmodel };
  }
}
