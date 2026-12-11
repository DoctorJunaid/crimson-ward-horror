/**
 * Pure data & behavioral math for the 4 distinct St. Jude infected archetypes:
 *   0 — SHAMBLER (Haunted Orderly): relentless pack infector, knee-cripplable
 *   1 — STALKER  (Feral Runner):    fast serpentine weaver + mid-range leap pounce
 *   2 — BRUTE    (The Warden):      armored juggernaut with telegraphed bull-rush charge & wall-stun
 *   3 — HOWLER   (Blight Screamer): ranged bio-shriek disruptor that wakes entire wings if not interrupted
 */

export const EnemyKind = {
  Shambler: 0,
  Stalker: 1,
  Brute: 2,
  Howler: 3,
  Boss: 4,
} as const;
export type EnemyKind = (typeof EnemyKind)[keyof typeof EnemyKind];

export interface EnemyArchetypeConfig {
  kind: EnemyKind;
  name: string;
  maxHp: number;
  legHp: number;
  radius: number;
  scaleMult: number;
  chaseSpeed: number;
  patrolSpeed: number;
  lungeReach: number;
  meleeDamage: number;
  attackWindupSec: number;
  attackCooldownSec: number;
  packAlertRadius: number;
  knockbackResist: number;
  /** True if a silent rear stealth takedown instantly kills this archetype (Brutes/Boss take heavy ambush stun instead). */
  stealthOneShot: boolean;
  stealthAmbushDamage: number;
}

export const ENEMY_ARCHETYPES: Record<EnemyKind, EnemyArchetypeConfig> = {
  [EnemyKind.Shambler]: {
    kind: EnemyKind.Shambler,
    name: 'SHAMBLER',
    maxHp: 135,
    legHp: 38,
    radius: 0.35,
    scaleMult: 1.0,
    chaseSpeed: 2.95,
    patrolSpeed: 1.55,
    lungeReach: 1.72,
    meleeDamage: 18,
    attackWindupSec: 0.42,
    attackCooldownSec: 1.25,
    packAlertRadius: 11.5,
    knockbackResist: 1.0,
    stealthOneShot: true,
    stealthAmbushDamage: 200,
  },
  [EnemyKind.Stalker]: {
    kind: EnemyKind.Stalker,
    name: 'STALKER',
    maxHp: 95,
    legHp: 26,
    radius: 0.33,
    scaleMult: 0.92,
    chaseSpeed: 4.45,
    patrolSpeed: 2.1,
    lungeReach: 1.65,
    meleeDamage: 15,
    attackWindupSec: 0.31,
    attackCooldownSec: 0.95,
    packAlertRadius: 12.5,
    knockbackResist: 1.15,
    stealthOneShot: true,
    stealthAmbushDamage: 160,
  },
  [EnemyKind.Brute]: {
    kind: EnemyKind.Brute,
    name: 'BRUTE',
    maxHp: 340,
    legHp: 115,
    radius: 0.43,
    scaleMult: 1.32,
    chaseSpeed: 2.48,
    patrolSpeed: 1.3,
    lungeReach: 2.2,
    meleeDamage: 34,
    attackWindupSec: 0.54,
    attackCooldownSec: 1.45,
    packAlertRadius: 14.0,
    knockbackResist: 0.42,
    stealthOneShot: false,
    stealthAmbushDamage: 140,
  },
  [EnemyKind.Howler]: {
    kind: EnemyKind.Howler,
    name: 'HOWLER',
    maxHp: 105,
    legHp: 32,
    radius: 0.35,
    scaleMult: 0.97,
    chaseSpeed: 2.4,
    patrolSpeed: 1.45,
    lungeReach: 1.65,
    meleeDamage: 14,
    attackWindupSec: 0.44,
    attackCooldownSec: 1.3,
    packAlertRadius: 32.0,
    knockbackResist: 1.05,
    stealthOneShot: true,
    stealthAmbushDamage: 175,
  },
  [EnemyKind.Boss]: {
    kind: EnemyKind.Boss,
    name: 'SUBJECT ZERO',
    maxHp: 1150,
    legHp: 460,
    radius: 0.48,
    scaleMult: 1.54,
    chaseSpeed: 2.72,
    patrolSpeed: 1.45,
    lungeReach: 2.55,
    meleeDamage: 36,
    attackWindupSec: 0.5,
    attackCooldownSec: 1.25,
    packAlertRadius: 28.0,
    knockbackResist: 0.16,
    stealthOneShot: false,
    stealthAmbushDamage: 185,
  },
};

export function getEnemyArchetype(kind: number): EnemyArchetypeConfig {
  if (kind === EnemyKind.Stalker) return ENEMY_ARCHETYPES[EnemyKind.Stalker];
  if (kind === EnemyKind.Brute) return ENEMY_ARCHETYPES[EnemyKind.Brute];
  if (kind === EnemyKind.Howler) return ENEMY_ARCHETYPES[EnemyKind.Howler];
  if (kind === EnemyKind.Boss) return ENEMY_ARCHETYPES[EnemyKind.Boss];
  return ENEMY_ARCHETYPES[EnemyKind.Shambler];
}

/**
 * Special active combat phase per enemy (exposed to renderer for unmistakable visual telegraphs).
 *   0 = None
 *   1 = Brute / Boss Charge Windup (roaring & bracing)
 *   2 = Brute / Boss Bull-Rush Charge (high-speed corridor slam)
 *   3 = Brute / Boss Wall-Stunned (vulnerable 1.5x critical window)
 *   4 = Howler Shriek Windup (flaring crimson-amber vocal pustules — headshot to interrupt!)
 *   5 = Stalker Leap Pounce Burst
 *   6 = Electro-Stunned by High-Voltage Arc Relay (2.0x critical window!)
 */
export const EnemySpecialPhase = {
  None: 0,
  BruteChargeWindup: 1,
  BruteCharging: 2,
  BruteStunned: 3,
  HowlerShriekWindup: 4,
  StalkerLeap: 5,
  ElectroStunned: 6,
} as const;
export type EnemySpecialPhase = (typeof EnemySpecialPhase)[keyof typeof EnemySpecialPhase];

export const BRUTE_CHARGE_MIN_DIST = 4.6;
export const BRUTE_CHARGE_MAX_DIST = 15.5;
export const BRUTE_CHARGE_WINDUP_SEC = 0.85;
export const BRUTE_CHARGE_DURATION_SEC = 1.15;
export const BRUTE_CHARGE_SPEED = 6.9;
export const BRUTE_CHARGE_COOLDOWN_SEC = 7.5;
export const BRUTE_WALL_STUN_SEC = 2.1;
export const BRUTE_STUN_DMG_MULT = 1.5;

export const HOWLER_SHRIEK_MIN_DIST = 3.2;
export const HOWLER_SHRIEK_MAX_DIST = 18.5;
export const HOWLER_SHRIEK_WINDUP_SEC = 1.15;
export const HOWLER_SHRIEK_COOLDOWN_SEC = 9.5;
export const HOWLER_SHRIEK_ALERT_RADIUS = 32.0;

export const STALKER_LEAP_MIN_DIST = 2.5;
export const STALKER_LEAP_MAX_DIST = 5.0;
export const STALKER_LEAP_DURATION_SEC = 0.36;
export const STALKER_LEAP_SPEED_MULT = 1.55;
export const STALKER_LEAP_COOLDOWN_SEC = 4.2;

/**
 * Computes lateral serpentine weave vector for agile Stalkers closing mid-range distance,
 * making them genuinely terrifying and distinct from straight-line Shamblers.
 */
export function computeStalkerWeaveDir(
  baseDirX: number,
  baseDirZ: number,
  distToPlayer: number,
  elapsedSec: number,
  botId: number,
  crippled: boolean
): { x: number; z: number } {
  if (crippled || distToPlayer < 2.6 || distToPlayer > 14.5) {
    return { x: baseDirX, z: baseDirZ };
  }
  // Smooth bell curve strongest around 6..10m
  const band = Math.min(1, (distToPlayer - 2.6) / 3.0) * Math.min(1, (14.5 - distToPlayer) / 3.5);
  const lateral = Math.sin(elapsedSec * 4.4 + botId * 1.9) * 0.44 * band;
  const perpX = -baseDirZ;
  const perpZ = baseDirX;
  const rx = baseDirX + perpX * lateral;
  const rz = baseDirZ + perpZ * lateral;
  const len = Math.hypot(rx, rz) || 1;
  return { x: rx / len, z: rz / len };
}

/**
 * Determines whether a Brute should initiate its telegraphed corridor Bull-Rush.
 */
export function shouldBruteStartCharge(
  distToPlayer: number,
  hasClearLine: boolean,
  chargeCooldown: number,
  crippled: boolean
): boolean {
  if (crippled || chargeCooldown > 0 || !hasClearLine) return false;
  return distToPlayer >= BRUTE_CHARGE_MIN_DIST && distToPlayer <= BRUTE_CHARGE_MAX_DIST;
}

/**
 * Determines whether a Howler should begin its telegraphed Bio-Shriek alarm.
 */
export function shouldHowlerStartShriek(
  distToPlayer: number,
  hasClearLine: boolean,
  shriekCooldown: number
): boolean {
  if (shriekCooldown > 0 || !hasClearLine) return false;
  return distToPlayer >= HOWLER_SHRIEK_MIN_DIST && distToPlayer <= HOWLER_SHRIEK_MAX_DIST;
}
