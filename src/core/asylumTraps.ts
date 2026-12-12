/**
 * Pure deterministic state & geometry logic for interactive St. Jude Asylum traps:
 *  1. Shootable overhead fluorescent light tubes (shattering creates stealth-cover darkness)
 *  2. Breakable ward observation glass panes (shattered by gunfire, grenades, or charging Brutes)
 *  3. Slam-shut steel security shutters (seal doorways for 14s to buy reload/heal breathing room)
 */

export interface ShootableLightState {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  darkRadius: number;
  shattered: boolean;
}

export interface BreakableGlassState {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfH: number;
  halfD: number;
  colliderId: number;
  broken: boolean;
}

export interface SecurityShutterState {
  id: string;
  label: string;
  x: number;
  z: number;
  switchX: number;
  switchZ: number;
  halfW: number;
  halfD: number;
  colliderId: number;
  /** 0 = fully raised/open, 1 = fully slammed shut */
  closedRatio: number;
  state: 'open' | 'closed' | 'cooldown';
  timerSec: number;
}

export const SHUTTER_HOLD_SEC = 14.0;
export const SHUTTER_COOLDOWN_SEC = 18.0;
export const LIGHT_DARKNESS_STEALTH_MULT = 0.56;

export const INITIAL_SHOOTABLE_LIGHTS: readonly Omit<ShootableLightState, 'shattered'>[] = [
  { id: 'light_foyer_e', label: 'FOYER EAST FLUORESCENT', x: 10.5, y: 3.45, z: -8.5, darkRadius: 8.5 },
  { id: 'light_foyer_w', label: 'FOYER WEST FLUORESCENT', x: -10.5, y: 3.45, z: -8.5, darkRadius: 8.5 },
  { id: 'light_wardb_mid', label: 'WARD B CORRIDOR TUBE', x: 32.0, y: 3.35, z: -12.0, darkRadius: 9.0 },
  { id: 'light_wardb_far', label: 'WARD B BREAKER TUBE', x: 45.0, y: 3.35, z: -12.0, darkRadius: 8.5 },
  { id: 'light_surg_mid', label: 'SURGERY CORRIDOR TUBE', x: -32.0, y: 3.35, z: -12.0, darkRadius: 9.0 },
  { id: 'light_morgue_n', label: 'MORGUE APPROACH TUBE', x: 0.0, y: 3.45, z: -24.5, darkRadius: 8.5 },
];

export const INITIAL_BREAKABLE_GLASS: readonly Omit<BreakableGlassState, 'colliderId' | 'broken'>[] = [
  { id: 'glass_wardb_1', label: 'WARD B OBSERVATION GLASS', x: 25.0, y: 1.55, z: -16.8, halfW: 1.75, halfH: 1.15, halfD: 0.14 },
  { id: 'glass_wardb_2', label: 'ISOLATION CELL WINDOW', x: 37.5, y: 1.55, z: -16.8, halfW: 1.75, halfH: 1.15, halfD: 0.14 },
  { id: 'glass_surg_1', label: 'SURGERY VIEWING PANE', x: -26.5, y: 1.55, z: -16.8, halfW: 1.85, halfH: 1.15, halfD: 0.14 },
  { id: 'glass_foyer_booth', label: 'INTAKE BOOTH GLASS', x: 4.8, y: 1.5, z: 40.2, halfW: 1.5, halfH: 1.0, halfD: 0.14 },
];

export const INITIAL_SECURITY_SHUTTERS: readonly Omit<
  SecurityShutterState,
  'colliderId' | 'closedRatio' | 'state' | 'timerSec'
>[] = [
  {
    id: 'shutter_wardb',
    label: 'WARD B SECURITY SHUTTER',
    x: 16.5,
    z: -12.0,
    switchX: 15.2,
    switchZ: -9.8,
    halfW: 0.28,
    halfD: 2.35,
  },
  {
    id: 'shutter_surgery',
    label: 'SURGERY SECURITY SHUTTER',
    x: -16.5,
    z: -12.0,
    switchX: -15.2,
    switchZ: -9.8,
    halfW: 0.28,
    halfD: 2.35,
  },
  {
    id: 'shutter_courtyard',
    label: 'ATRIUM ENTRY SHUTTER',
    x: 0.0,
    z: 1.4,
    switchX: 2.8,
    switchZ: -0.4,
    halfW: 2.35,
    halfD: 0.28,
  },
];

function rayIntersectsBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  maxDist: number
): number {
  let tMin = 0.15;
  let tMax = maxDist;
  const axes: [number, number, number, number][] = [
    [ox, dx, cx - hx, cx + hx],
    [oy, dy, cy - hy, cy + hy],
    [oz, dz, cz - hz, cz + hz],
  ];
  for (let i = 0; i < 3; i++) {
    const [o, d, minB, maxB] = axes[i];
    if (Math.abs(d) < 1e-6) {
      if (o < minB || o > maxB) return -1;
    } else {
      let t1 = (minB - o) / d;
      let t2 = (maxB - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return -1;
    }
  }
  return tMin <= maxDist ? tMin : -1;
}

export class AsylumTrapsState {
  readonly lights: ShootableLightState[];
  readonly glasses: BreakableGlassState[];
  readonly shutters: SecurityShutterState[];

  constructor() {
    this.lights = INITIAL_SHOOTABLE_LIGHTS.map((l) => ({ ...l, shattered: false }));
    this.glasses = INITIAL_BREAKABLE_GLASS.map((g) => ({ ...g, colliderId: -1, broken: false }));
    this.shutters = INITIAL_SECURITY_SHUTTERS.map((s) => ({
      ...s,
      colliderId: -1,
      closedRatio: 0,
      state: 'open',
      timerSec: 0,
    }));
  }

  reset(): void {
    for (const l of this.lights) l.shattered = false;
    for (const g of this.glasses) g.broken = false;
    for (const s of this.shutters) {
      s.closedRatio = 0;
      s.state = 'open';
      s.timerSec = 0;
    }
  }

  tryShootLight(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 40
  ): ShootableLightState | null {
    let best: ShootableLightState | null = null;
    let bestT = maxDist;
    for (const l of this.lights) {
      if (l.shattered) continue;
      const t = rayIntersectsBox(ox, oy, oz, dx, dy, dz, l.x, l.y, l.z, 0.85, 0.32, 0.45, bestT);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = l;
      }
    }
    if (best) best.shattered = true;
    return best;
  }

  tryShootGlass(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 36
  ): BreakableGlassState | null {
    let best: BreakableGlassState | null = null;
    let bestT = maxDist;
    for (const g of this.glasses) {
      if (g.broken) continue;
      const t = rayIntersectsBox(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        g.x,
        g.y,
        g.z,
        g.halfW,
        g.halfH,
        Math.max(0.22, g.halfD),
        bestT
      );
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = g;
      }
    }
    if (best) best.broken = true;
    return best;
  }

  shatterGlassInRadius(x: number, z: number, radius: number): BreakableGlassState[] {
    const brokenNow: BreakableGlassState[] = [];
    const r2 = radius * radius;
    for (const g of this.glasses) {
      if (g.broken) continue;
      const dx = g.x - x;
      const dz = g.z - z;
      if (dx * dx + dz * dz <= r2) {
        g.broken = true;
        brokenNow.push(g);
      }
    }
    return brokenNow;
  }

  /**
   * Returns a stealth visibility multiplier (< 1.0 when standing inside a shattered light's dark zone).
   */
  getDarknessStealthMultiplier(px: number, pz: number, blackoutActive: boolean): number {
    if (blackoutActive) return LIGHT_DARKNESS_STEALTH_MULT;
    for (const l of this.lights) {
      if (!l.shattered) continue;
      const dx = px - l.x;
      const dz = pz - l.z;
      if (dx * dx + dz * dz <= l.darkRadius * l.darkRadius) {
        return LIGHT_DARKNESS_STEALTH_MULT;
      }
    }
    return 1.0;
  }

  getNearestShutterPrompt(px: number, pz: number): { shutter: SecurityShutterState; prompt: string } | null {
    let best: SecurityShutterState | null = null;
    let bestD2 = 3.2 * 3.2;
    for (const s of this.shutters) {
      const dx = px - s.switchX;
      const dz = pz - s.switchZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    if (!best) return null;
    if (best.state === 'open') {
      return { shutter: best, prompt: `[E] SLAM ${best.label} (14S LOCKDOWN)` };
    }
    if (best.state === 'closed') {
      return { shutter: best, prompt: `${best.label} SEALED (${Math.ceil(best.timerSec)}S)` };
    }
    return {
      shutter: best,
      prompt: `${best.label} HYDRAULICS RECHARGING (${Math.ceil(best.timerSec)}S)`,
    };
  }

  tryActivateShutter(px: number, pz: number): SecurityShutterState | null {
    const found = this.getNearestShutterPrompt(px, pz);
    if (!found || found.shutter.state !== 'open') return null;
    // Prevent sealing if player is standing right inside the shutter gate doorway itself
    const s = found.shutter;
    if (Math.abs(px - s.x) < s.halfW + 0.55 && Math.abs(pz - s.z) < s.halfD + 0.35) {
      return null;
    }
    s.state = 'closed';
    s.timerSec = SHUTTER_HOLD_SEC;
    return s;
  }

  update(dt: number): { openedShutters: SecurityShutterState[] } {
    const openedShutters: SecurityShutterState[] = [];
    for (const s of this.shutters) {
      if (s.state === 'closed') {
        s.closedRatio = Math.min(1, s.closedRatio + dt * 5.8);
        s.timerSec -= dt;
        if (s.timerSec <= 0) {
          s.state = 'cooldown';
          s.timerSec = SHUTTER_COOLDOWN_SEC;
          openedShutters.push(s);
        }
      } else {
        s.closedRatio = Math.max(0, s.closedRatio - dt * 2.1);
        if (s.state === 'cooldown') {
          s.timerSec -= dt;
          if (s.timerSec <= 0) {
            s.state = 'open';
            s.timerSec = 0;
          }
        }
      }
    }
    return { openedShutters };
  }

  getShatteredLightCount(): number {
    let n = 0;
    for (const l of this.lights) if (l.shattered) n++;
    return n;
  }

  getBrokenGlassCount(): number {
    let n = 0;
    for (const g of this.glasses) if (g.broken) n++;
    return n;
  }
}
