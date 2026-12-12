import type { SimEngineHandle } from '../engine/wasmBridge.ts';

/**
 * Single packed Float32Array snapshot copied from Rust/WASM once per frame.
 * Replaces 200+ scalar WASM boundary crossings/frame with 1 bulk copy.
 */
export class SimSnapshot {
  private readonly buf = new Float32Array(40);

  update(sim: SimEngineHandle): void {
    sim.fill_frame_snapshot(this.buf);
  }

  get camX(): number { return this.buf[0]; }
  get camY(): number { return this.buf[1]; }
  get camZ(): number { return this.buf[2]; }
  get camYaw(): number { return this.buf[3]; }
  get camPitch(): number { return this.buf[4]; }
  get aimPunchPitch(): number { return this.buf[5]; }
  get aimPunchYaw(): number { return this.buf[6]; }
  get walkPhase(): number { return this.buf[7]; }
  get breathPhase(): number { return this.buf[8]; }
  get playerSpeed(): number { return this.buf[9]; }
  get adsBlend(): number { return this.buf[10]; }
  setAdsBlendOverride(value: number): void { this.buf[10] = value; }
  get tacSprintBlend(): number { return this.buf[11]; }
  get slideBlend(): number { return this.buf[12]; }
  get vaultBlend(): number { return this.buf[13]; }
  get leanAmount(): number { return this.buf[14]; }
  get landingImpulse(): number { return this.buf[15]; }
  get stridePitchNod(): number { return this.buf[16]; }
  get hurtRoll(): number { return this.buf[17]; }
  get cameraShake(): number { return this.buf[18]; }
  get fovImpulse(): number { return this.buf[19]; }
  get deadzoneYaw(): number { return this.buf[20]; }
  get deadzonePitch(): number { return this.buf[21]; }
  get recoilKickback(): number { return this.buf[22]; }
  get recoilRoll(): number { return this.buf[23]; }
  get reloadProgress(): number { return this.buf[24]; }
  get isReloading(): boolean { return this.buf[25] > 0.5; }
  get plateProgress(): number { return this.buf[26]; }
  get isPlating(): boolean { return this.buf[27] > 0.5; }
  get meleeProgress(): number { return this.buf[28]; }
  get drawProgress(): number { return this.buf[29]; }
  get muzzleFlash(): number { return this.buf[30]; }
  get exposureSpike(): number { return this.buf[31]; }
  get damageFlash(): number { return this.buf[32]; }
  get suppression(): number { return this.buf[33]; }
  get wallObstruction(): number { return this.buf[34]; }
  get playerHp(): number { return this.buf[35]; }
  get playerArmor(): number { return this.buf[36]; }
  get armorPlates(): number { return this.buf[37]; }
  get ammo(): number { return this.buf[38]; }
  get reserveAmmo(): number { return this.buf[39]; }
}
