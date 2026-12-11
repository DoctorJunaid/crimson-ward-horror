import { getEnemyArchetype } from './enemyArchetypes.ts';

export interface StealthPlayerState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  crouchBlend: number;
  sprintBlend: number;
  flashlightOn: boolean;
}

export interface StealthBotSnapshot {
  id: number;
  kind: number;
  x: number;
  z: number;
  yaw: number;
  alive: boolean;
  alerted: boolean;
  suspicion: number;
}

export interface BotDetectionUpdate {
  suspicion: number;
  alerted: boolean;
  investigating: boolean;
  spottedNow: boolean;
}

export interface StealthTakedownCandidate {
  botId: number;
  botKind: number;
  archetypeName: string;
  dist: number;
  isOneShot: boolean;
  damage: number;
}

export type StealthEyeState = 'hidden' | 'caution' | 'spotted';

/**
 * Computes the player's current acoustic footstep detection radius in meters.
 * Crouching makes movement nearly silent (only point-blank breathing range),
 * while sprinting echoes down corridors.
 */
export function computePlayerNoiseRadius(
  speed: number,
  crouchBlend: number,
  sprintBlend: number,
  isNightmare: boolean
): number {
  const diffMult = isNightmare ? 1.18 : 1.0;
  if (crouchBlend > 0.5) {
    // Silent crouch-walk: enemies only sense you if you literally bump into them
    return (speed > 0.25 ? 1.55 : 1.05) * diffMult;
  }
  if (sprintBlend > 0.35 || speed > 4.6) {
    return 18.5 * diffMult;
  }
  if (speed > 1.2) {
    return 8.5 * diffMult;
  }
  return 2.2 * diffMult;
}

/**
 * Computes how far an unalerted infected can see the player inside its forward vision cone.
 * Turning off the tactical flashlight and crouching in darkness slashes detection range dramatically.
 */
export function computePlayerSightRange(
  crouchBlend: number,
  flashlightOn: boolean,
  isNightmare: boolean
): number {
  const diffMult = isNightmare ? 1.18 : 1.0;
  if (crouchBlend > 0.5) {
    return (flashlightOn ? 14.5 : 6.8) * diffMult;
  }
  return (flashlightOn ? 25.0 : 14.0) * diffMult;
}

/**
 * Evaluates directional vision cone + acoustic hearing + gradual suspicion build-up
 * for an unalerted infected enemy.
 */
export function evaluateBotDetection(
  bot: StealthBotSnapshot,
  player: StealthPlayerState,
  hasClearLine: boolean,
  isNightmare: boolean,
  dt: number
): BotDetectionUpdate {
  if (!bot.alive) {
    return { suspicion: 0, alerted: false, investigating: false, spottedNow: false };
  }
  if (bot.alerted) {
    return { suspicion: 1, alerted: true, investigating: false, spottedNow: false };
  }

  const dx = player.x - bot.x;
  const dz = player.z - bot.z;
  const dist = Math.hypot(dx, dz);

  // Bot forward vector in Three.js yaw convention: (+sin(yaw), +cos(yaw))
  const fwdX = Math.sin(bot.yaw);
  const fwdZ = Math.cos(bot.yaw);
  const toPlayerDot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;

  const noiseRadius = computePlayerNoiseRadius(
    player.speed,
    player.crouchBlend,
    player.sprintBlend,
    isNightmare
  );
  const sightRange = computePlayerSightRange(
    player.crouchBlend,
    player.flashlightOn,
    isNightmare
  );

  // 116-degree forward vision cone (half-angle 58 deg => cos ~ 0.53)
  const inVisionCone = toPlayerDot >= 0.53;
  // Peripheral vision at very close frontal range (< 4.5m, ~150 deg cone)
  const inClosePeripheral = dist < 4.5 && toPlayerDot >= 0.25;

  let suspicionGain = 0;

  // Acoustic sensing (omnidirectional, but blocked at far distances unless sprinting)
  if (dist <= noiseRadius) {
    const closeness = 1 - dist / Math.max(0.5, noiseRadius);
    // Point-blank bump (< 1.15m) or loud sprint nearby triggers fast alert
    if (dist < 1.15 || (player.sprintBlend > 0.35 && dist < 8.0)) {
      suspicionGain = Math.max(suspicionGain, 2.8);
    } else {
      suspicionGain = Math.max(suspicionGain, 0.75 + closeness * 1.35);
    }
  }

  // Visual sensing (requires unobstructed LOS and forward/peripheral facing)
  if (hasClearLine && dist <= sightRange && (inVisionCone || inClosePeripheral)) {
    const closeness = 1 - dist / Math.max(1.0, sightRange);
    const lightBonus = player.flashlightOn ? 1.45 : 0.85;
    const stanceBonus = player.crouchBlend > 0.5 ? 0.65 : 1.25;
    // Standing right in front of an enemy (< 7m) alerts almost immediately
    if (dist < 6.5 && toPlayerDot >= 0.55 && player.crouchBlend <= 0.5) {
      suspicionGain = Math.max(suspicionGain, 4.0);
    } else {
      suspicionGain = Math.max(
        suspicionGain,
        (0.55 + closeness * 1.95) * lightBonus * stanceBonus
      );
    }
  }

  let nextSusp = bot.suspicion;
  if (suspicionGain > 0) {
    nextSusp = Math.min(1, nextSusp + suspicionGain * dt);
  } else {
    // Calmly fades back down once player slips back into darkness
    nextSusp = Math.max(0, nextSusp - 0.38 * dt);
  }

  const alertedNow = nextSusp >= 1;
  return {
    suspicion: nextSusp,
    alerted: alertedNow,
    investigating: !alertedNow && nextSusp >= 0.24,
    spottedNow: alertedNow,
  };
}

/**
 * Finds the best eligible unaware enemy within close rear-arc range for a silent Evil Within
 * stealth takedown (or heavy rear ambush strike on Brutes).
 */
export function findStealthTakedownTarget(
  player: StealthPlayerState,
  bots: readonly StealthBotSnapshot[],
  hasClearLineFn: (bx: number, bz: number) => boolean
): StealthTakedownCandidate | null {
  // Player forward in world coordinates: (-sin(yaw), -cos(yaw))
  const pFwdX = -Math.sin(player.yaw);
  const pFwdZ = -Math.cos(player.yaw);

  let best: StealthTakedownCandidate | null = null;
  const maxRange = 2.35;

  for (let i = 0; i < bots.length; i++) {
    const b = bots[i];
    if (!b.alive || b.alerted) continue;

    const dx = b.x - player.x;
    const dz = b.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxRange || dist < 0.25) continue;

    // Player must be roughly facing the target
    const playerAimDot = (dx * pFwdX + dz * pFwdZ) / dist;
    if (playerAimDot < 0.45) continue;

    // Player must be behind or flanking-rear of the enemy (not straight in front of its eyes)
    const botFwdX = Math.sin(b.yaw);
    const botFwdZ = Math.cos(b.yaw);
    const toPlayerX = -dx / dist;
    const toPlayerZ = -dz / dist;
    const botFacingPlayerDot = botFwdX * toPlayerX + botFwdZ * toPlayerZ;
    if (botFacingPlayerDot > 0.35) continue;

    if (!hasClearLineFn(b.x, b.z)) continue;

    if (!best || dist < best.dist) {
      const arch = getEnemyArchetype(b.kind);
      best = {
        botId: b.id,
        botKind: b.kind,
        archetypeName: arch.name,
        dist,
        isOneShot: arch.stealthOneShot,
        damage: arch.stealthAmbushDamage,
      };
    }
  }

  return best;
}

export function deriveStealthEyeState(
  anyAlertedClose: boolean,
  maxSuspicion: number
): StealthEyeState {
  if (anyAlertedClose) return 'spotted';
  if (maxSuspicion >= 0.18) return 'caution';
  return 'hidden';
}
