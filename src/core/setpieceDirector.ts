/**
 * Pure deterministic director for scripted survival-horror setpieces:
 *  1. Breaker A Thunder & Compound Blackout Surge (7.5s darkness + emergency strobe + stalker ambush)
 *  2. North Morgue 20-Second Hydraulic Bulkhead Holdout (survive 2 defense waves while blast door grinds open)
 *  3. Corridor Phantom Silhouettes (eerie standing figure in dark corridors that vanishes in static when illuminated)
 */

export const BREAKER_BLACKOUT_DURATION = 7.5;
export const MORGUE_HOLDOUT_DURATION = 20.0;

export interface PhantomSighting {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  lifeSec: number;
  vanishFlash: number;
}

export type SetpieceEvent =
  | { type: 'blackout_start'; durationSec: number }
  | { type: 'blackout_end' }
  | { type: 'holdout_start'; durationSec: number }
  | { type: 'holdout_wave'; waveIndex: number; spawnCount: number }
  | { type: 'holdout_complete' }
  | { type: 'phantom_spawn'; x: number; y: number; z: number; yaw: number }
  | { type: 'phantom_vanish'; x: number; y: number; z: number };

const PHANTOM_ANCHORS: readonly { x: number; z: number }[] = [
  { x: 0.0, z: -22.0 },
  { x: 26.0, z: -12.0 },
  { x: 40.0, z: -12.0 },
  { x: -26.0, z: -12.0 },
  { x: -40.0, z: -12.0 },
  { x: 0.0, z: 16.0 },
  { x: 0.0, z: -42.0 },
];

export class SetpieceDirector {
  blackoutTimer = 0;
  permanentBlackout = false;
  lightningFlash = 0;

  holdoutActive = false;
  holdoutCompleted = false;
  holdoutRemainingSec = 0;
  private holdoutWave1Sent = false;
  private holdoutWave2Sent = false;

  readonly phantom: PhantomSighting = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    lifeSec: 0,
    vanishFlash: 0,
  };
  private phantomCooldown = 14.0;

  reset(permanentBlackout = false): void {
    this.blackoutTimer = 0;
    this.permanentBlackout = permanentBlackout;
    this.lightningFlash = 0;
    this.holdoutActive = false;
    this.holdoutCompleted = false;
    this.holdoutRemainingSec = 0;
    this.holdoutWave1Sent = false;
    this.holdoutWave2Sent = false;
    this.phantom.active = false;
    this.phantom.lifeSec = 0;
    this.phantom.vanishFlash = 0;
    this.phantomCooldown = 14.0;
  }

  isBlackoutActive(): boolean {
    return this.permanentBlackout || this.blackoutTimer > 0;
  }

  /**
   * Returns 0..1 progress of the Morgue hydraulic bulkhead opening.
   * When holdout is active, the door grinds open linearly from 0 -> 1 over 20s.
   */
  getHoldoutDoorProgress(): number {
    if (this.holdoutCompleted) return 1.0;
    if (!this.holdoutActive) return 0.0;
    return Math.max(0, Math.min(1, 1 - this.holdoutRemainingSec / MORGUE_HOLDOUT_DURATION));
  }

  triggerBreakerABlackout(): SetpieceEvent[] {
    this.blackoutTimer = BREAKER_BLACKOUT_DURATION;
    this.lightningFlash = 1.0;
    return [{ type: 'blackout_start', durationSec: BREAKER_BLACKOUT_DURATION }];
  }

  triggerMorgueHoldout(): SetpieceEvent[] {
    if (this.holdoutActive || this.holdoutCompleted) return [];
    this.holdoutActive = true;
    this.holdoutRemainingSec = MORGUE_HOLDOUT_DURATION;
    this.holdoutWave1Sent = false;
    this.holdoutWave2Sent = false;
    return [{ type: 'holdout_start', durationSec: MORGUE_HOLDOUT_DURATION }];
  }

  update(params: {
    dt: number;
    playerX: number;
    playerZ: number;
    camDirX: number;
    camDirZ: number;
    flashlightOn: boolean;
    adsBlend: number;
    allowPhantoms: boolean;
  }): SetpieceEvent[] {
    const dt = Math.max(0, Math.min(0.2, params.dt));
    const events: SetpieceEvent[] = [];

    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.4);
    }

    if (this.blackoutTimer > 0) {
      this.blackoutTimer = Math.max(0, this.blackoutTimer - dt);
      if (this.blackoutTimer <= 0 && !this.permanentBlackout) {
        events.push({ type: 'blackout_end' });
      }
    }

    if (this.holdoutActive) {
      this.holdoutRemainingSec = Math.max(0, this.holdoutRemainingSec - dt);
      const elapsed = MORGUE_HOLDOUT_DURATION - this.holdoutRemainingSec;
      if (!this.holdoutWave1Sent && elapsed >= 1.8) {
        this.holdoutWave1Sent = true;
        events.push({ type: 'holdout_wave', waveIndex: 1, spawnCount: 3 });
      }
      if (!this.holdoutWave2Sent && elapsed >= 10.5) {
        this.holdoutWave2Sent = true;
        events.push({ type: 'holdout_wave', waveIndex: 2, spawnCount: 4 });
      }
      if (this.holdoutRemainingSec <= 0) {
        this.holdoutActive = false;
        this.holdoutCompleted = true;
        events.push({ type: 'holdout_complete' });
      }
    }

    // Phantom silhouette vanish decay
    if (this.phantom.vanishFlash > 0) {
      this.phantom.vanishFlash = Math.max(0, this.phantom.vanishFlash - dt * 3.8);
    }

    if (this.phantom.active) {
      this.phantom.lifeSec -= dt;
      const dx = this.phantom.x - params.playerX;
      const dz = this.phantom.z - params.playerZ;
      const dist = Math.hypot(dx, dz) || 1;
      const dot = (dx * params.camDirX + dz * params.camDirZ) / dist;
      const illuminated = (params.flashlightOn && dot > 0.92 && dist < 24) || (params.adsBlend > 0.5 && dot > 0.94);
      if (illuminated || dist < 6.5 || this.phantom.lifeSec <= 0) {
        this.phantom.active = false;
        this.phantom.vanishFlash = 1.0;
        this.phantomCooldown = 26.0;
        events.push({
          type: 'phantom_vanish',
          x: this.phantom.x,
          y: this.phantom.y,
          z: this.phantom.z,
        });
      }
    } else if (params.allowPhantoms) {
      this.phantomCooldown -= dt;
      if (this.phantomCooldown <= 0) {
        // Pick an anchor 11..24m ahead of the player's general forward cone
        let chosen: { x: number; z: number } | null = null;
        for (const a of PHANTOM_ANCHORS) {
          const dx = a.x - params.playerX;
          const dz = a.z - params.playerZ;
          const dist = Math.hypot(dx, dz);
          if (dist < 11.5 || dist > 25.0) continue;
          const dot = (dx * params.camDirX + dz * params.camDirZ) / dist;
          if (dot > 0.45 && dot < 0.91) {
            chosen = a;
            break;
          }
        }
        if (chosen) {
          const yaw = Math.atan2(params.playerX - chosen.x, params.playerZ - chosen.z);
          this.phantom.active = true;
          this.phantom.x = chosen.x;
          this.phantom.y = 0;
          this.phantom.z = chosen.z;
          this.phantom.yaw = yaw;
          this.phantom.lifeSec = 7.5;
          events.push({
            type: 'phantom_spawn',
            x: chosen.x,
            y: 0,
            z: chosen.z,
            yaw,
          });
        } else {
          this.phantomCooldown = 5.0;
        }
      }
    }

    return events;
  }
}
