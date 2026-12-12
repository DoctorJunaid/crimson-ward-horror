/**
 * Pure deterministic oil-slick & fire-pool hazard mechanics.
 * Shooting an oil pool with Dragon's Breath 12G incendiary shells or detonating
 * a fuel barrel / frag grenade near it ignites a roaring 10-second flame trap
 * that sets traversing infected ablaze.
 */

export interface OilSlickState {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
  burning: boolean;
  burnTimerSec: number;
  consumed: boolean;
}

export const OIL_SLICK_BURN_DURATION = 10.5;
export const OIL_SLICK_BURN_DPS = 28.0;

export const INITIAL_OIL_SLICKS: readonly Omit<
  OilSlickState,
  'burning' | 'burnTimerSec' | 'consumed'
>[] = [
  { id: 'oil_courtyard', label: 'COURTYARD OIL SPILL', x: 0.0, z: 16.5, radius: 2.85 },
  { id: 'oil_foyer', label: 'FOYER FLOOR OIL SLICK', x: 0.0, z: -12.8, radius: 2.95 },
  { id: 'oil_wardb', label: 'WARD B CORRIDOR SLICK', x: 30.5, z: -12.0, radius: 2.65 },
  { id: 'oil_surgery', label: 'SURGERY CORRIDOR SLICK', x: -30.5, z: -12.0, radius: 2.65 },
  { id: 'oil_morgue', label: 'MORGUE DRAINAGE SLICK', x: 0.0, z: -41.5, radius: 3.1 },
];

export class OilSlicksState {
  readonly slicks: OilSlickState[];

  constructor() {
    this.slicks = INITIAL_OIL_SLICKS.map((s) => ({
      ...s,
      burning: false,
      burnTimerSec: 0,
      consumed: false,
    }));
  }

  reset(): void {
    for (const s of this.slicks) {
      s.burning = false;
      s.burnTimerSec = 0;
      s.consumed = false;
    }
  }

  igniteAtPoint(x: number, z: number, extraRadius = 1.6): OilSlickState[] {
    const lit: OilSlickState[] = [];
    for (const s of this.slicks) {
      if (s.consumed || s.burning) continue;
      const dist = Math.hypot(s.x - x, s.z - z);
      if (dist <= s.radius + extraRadius) {
        s.burning = true;
        s.burnTimerSec = OIL_SLICK_BURN_DURATION;
        lit.push(s);
      }
    }
    return lit;
  }

  /**
   * Checks if a ray from the player's incendiary shot hits the ground plane (y=0) inside an oil slick.
   */
  tryIgniteByRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 30
  ): OilSlickState[] {
    // Check ground plane intersection if aiming downward
    if (dy < -0.02) {
      const t = (0.04 - oy) / dy;
      if (t > 0.3 && t <= maxDist) {
        const gx = ox + dx * t;
        const gz = oz + dz * t;
        return this.igniteAtPoint(gx, gz, 1.15);
      }
    }
    // Also ignite if the ray passes directly over an oil slick close to the floor
    for (const s of this.slicks) {
      if (s.consumed || s.burning) continue;
      const vx = s.x - ox;
      const vz = s.z - oz;
      const proj = vx * dx + vz * dz;
      if (proj < 0.5 || proj > maxDist) continue;
      const px = ox + dx * proj;
      const py = oy + dy * proj;
      const pz = oz + dz * proj;
      if (py <= 1.35 && Math.hypot(px - s.x, pz - s.z) <= s.radius + 0.65) {
        return this.igniteAtPoint(s.x, s.z, 0.5);
      }
    }
    return [];
  }

  update(dt: number): OilSlickState[] {
    const activeBurning: OilSlickState[] = [];
    for (const s of this.slicks) {
      if (!s.burning) continue;
      s.burnTimerSec -= dt;
      if (s.burnTimerSec <= 0) {
        s.burning = false;
        s.burnTimerSec = 0;
        s.consumed = true;
      } else {
        activeBurning.push(s);
      }
    }
    return activeBurning;
  }
}
