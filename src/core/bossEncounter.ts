/**
 * Pure deterministic logic for Phase 5:
 *   1. Climactic North Morgue Boss ("SUBJECT ZERO — MORGUE WARDEN") multi-phase state & HUD math
 *   2. Shootable High-Voltage Arc Relay Traps (ray-sphere hit check, discharge damage/stun, recharge timer)
 *
 * Zero DOM / Three.js / Web Audio dependencies for fast Node unit testing.
 */

export const BOSS_MAX_HP = 1150;
export const BOSS_PHASE2_THRESHOLD = 0.55;
export const BOSS_SLAM_MIN_DIST = 1.6;
export const BOSS_SLAM_MAX_DIST = 4.9;
export const BOSS_SLAM_RADIUS = 5.4;
export const BOSS_SLAM_DAMAGE = 30;
export const BOSS_SLAM_COOLDOWN_SEC = 6.2;

export const ARC_TRAP_RADIUS = 5.8;
export const ARC_TRAP_BASE_DAMAGE = 165;
export const ARC_TRAP_BOSS_DAMAGE = 210;
export const ARC_TRAP_STUN_SEC = 3.8;
export const ARC_TRAP_RECHARGE_SEC = 18.0;
export const ARC_TRAP_CRIT_MULT = 2.0;
export const ARC_TRAP_HIT_RADIUS = 0.62;

export interface ArcTrapSpec {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * 5 strategic St. Jude High-Voltage Arc Relays placed on open corridor/arena pillars & walls:
 *   - 2 flanking the North Morgue / Generator Yard Boss Arena so players can lure Subject Zero
 *   - 1 in Main Foyer Atrium, 1 in Isolation Ward B, 1 in Surgery Wing
 */
export const ARC_TRAP_SPECS: readonly ArcTrapSpec[] = [
  { id: 'arc_morgue_w', label: 'MORGUE RELAY WEST', x: -6.2, y: 1.55, z: -44.2 },
  { id: 'arc_morgue_e', label: 'MORGUE RELAY EAST', x: 6.2, y: 1.55, z: -44.2 },
  { id: 'arc_foyer', label: 'ATRIUM RELAY', x: 5.6, y: 1.55, z: -13.2 },
  { id: 'arc_wardb', label: 'WARD B RELAY', x: 34.5, y: 1.55, z: -10.8 },
  { id: 'arc_surgery', label: 'SURGERY RELAY', x: -34.5, y: 1.55, z: -10.8 },
];

export interface BossHudState {
  visible: boolean;
  name: string;
  subtitle: string;
  hpRatio: number;
  phase: 1 | 2;
  isEnraged: boolean;
  isStunned: boolean;
}

/** Returns 2 once Subject Zero drops to or below 55% HP, else 1. */
export function computeBossPhase(hp: number, maxHp: number): 1 | 2 {
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0) return 1;
  return hp / maxHp <= BOSS_PHASE2_THRESHOLD ? 2 : 1;
}

/** Computes clean HUD state for the St. Jude Morgue Boss health bar. */
export function computeBossHudState(opts: {
  alive: boolean;
  engaged: boolean;
  hp: number;
  maxHp: number;
  stunned: boolean;
}): BossHudState {
  const safeMax = Math.max(1, Number.isFinite(opts.maxHp) ? opts.maxHp : BOSS_MAX_HP);
  const safeHp = Math.max(0, Math.min(safeMax, Number.isFinite(opts.hp) ? opts.hp : 0));
  const hpRatio = safeHp / safeMax;
  const phase = computeBossPhase(safeHp, safeMax);
  const isEnraged = phase === 2;
  const visible = Boolean(opts.alive && opts.engaged && safeHp > 0);
  const subtitle = opts.stunned
    ? 'ELECTRO-STUNNED — 2.0X CRITICAL WINDOW'
    : isEnraged
      ? 'MORGUE WARDEN · PHASE II — OVERDRIVE'
      : 'MORGUE WARDEN · PHASE I';

  return {
    visible,
    name: 'SUBJECT ZERO',
    subtitle,
    hpRatio,
    phase,
    isEnraged,
    isStunned: Boolean(opts.stunned),
  };
}

/**
 * Ray-sphere hit intersection for shooting a charged High-Voltage Arc Relay box.
 * Returns ray hit distance `t` (> 0 and <= maxDist) or null on miss.
 */
export function intersectRayArcTrap(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  tx: number,
  ty: number,
  tz: number,
  hitRadius = ARC_TRAP_HIT_RADIUS,
  maxDist = 42.0
): number | null {
  const ocx = ox - tx;
  const ocy = oy - ty;
  const ocz = oz - tz;
  const b = ocx * dx + ocy * dy + ocz * dz;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - hitRadius * hitRadius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t > 0.15 && t <= maxDist) return t;
  const t2 = -b + Math.sqrt(disc);
  if (t2 > 0.15 && t2 <= maxDist) return t2;
  return null;
}

/**
 * Computes arc shock damage and stun duration for a target at `dist` from a triggered relay.
 * Respects Hard Rule #1: never one-shots a healthy full-HP infected!
 */
export function computeArcShockImpact(
  dist: number,
  isBossOrBrute: boolean,
  currentHp: number,
  maxHp: number
): { damage: number; stunSec: number } {
  if (!Number.isFinite(dist) || dist > ARC_TRAP_RADIUS) {
    return { damage: 0, stunSec: 0 };
  }
  const falloff = Math.max(0.45, 1.0 - (dist / ARC_TRAP_RADIUS) * 0.55);
  const base = isBossOrBrute ? ARC_TRAP_BOSS_DAMAGE : ARC_TRAP_BASE_DAMAGE;
  let damage = Math.round(base * falloff);
  // Hard Rule #1: never one-hit kill a healthy full-HP infected from a single discharge
  if (currentHp >= maxHp * 0.98 && damage >= currentHp) {
    damage = Math.max(1, Math.floor(currentHp * 0.82));
  }
  const stunSec = isBossOrBrute ? ARC_TRAP_STUN_SEC : ARC_TRAP_STUN_SEC * 0.72;
  return { damage, stunSec };
}

/**
 * Determines whether an enraged Phase II Subject Zero should trigger his Shockwave Cleaver Slam.
 */
export function shouldBossTriggerSlam(
  phase: 1 | 2,
  distToPlayer: number,
  slamCooldown: number,
  hasClearLine: boolean
): boolean {
  if (phase < 2 || slamCooldown > 0 || !hasClearLine) return false;
  return distToPlayer >= BOSS_SLAM_MIN_DIST && distToPlayer <= BOSS_SLAM_MAX_DIST;
}
