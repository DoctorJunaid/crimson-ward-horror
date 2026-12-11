export type ScarePhantomKind = 'door_slam' | 'metal_scrape' | 'whisper';

export type ScareCommand =
  | {
      type: 'blackout';
      durationSec: number;
      reason: 'ambient' | 'breaker';
    }
  | {
      type: 'phantom_audio';
      kind: ScarePhantomKind;
      /** Radians relative to player's look direction (typically flanking/behind +/- 1.4..2.8 rad). */
      offsetAngleRad: number;
      dist: number;
    }
  | {
      type: 'flashlight_sputter';
      durationSec: number;
    }
  | {
      type: 'ambush_wave';
      label: string;
      /** Archetype kinds to deploy (0 Shambler, 1 Stalker, 2 Brute, 3 Howler). */
      kinds: number[];
      anchorX: number;
      anchorZ: number;
      biasTargetX: number;
      biasTargetZ: number;
    }
  | {
      type: 'klaxon_pulse';
    }
  | {
      type: 'extraction_failed';
    };

export interface ScareFrameInput {
  dt: number;
  playerHp: number;
  flashlightBattery: number;
  flashlightOn: boolean;
  indoors: boolean;
  stealthState: number; // 0 hidden, 1 caution, 2 spotted
  nearestThreatDist: number;
  playerX: number;
  playerZ: number;
  isNightmare: boolean;
  extracted: boolean;
}

export interface NavNodePoint {
  id: number;
  name: string;
  x: number;
  z: number;
}

export const EXTRACTION_DURATION_SURVIVAL_SEC = 95.0;
export const EXTRACTION_DURATION_NIGHTMARE_SEC = 75.0;
export const EXTRACTION_GATE_X = 0.0;
export const EXTRACTION_GATE_Z = 72.5;

const MIN_AMBIENT_SCARE_COOLDOWN = 15.5;
const MAX_AMBIENT_SCARE_COOLDOWN = 23.0;
const PURSUIT_WAVE_INTERVAL_SURVIVAL = 19.0;
const PURSUIT_WAVE_INTERVAL_NIGHTMARE = 14.5;
const KLAXON_INTERVAL_SEC = 7.5;

/**
 * Pure, deterministic Horror Scare Director & Extraction Climax controller.
 * Tracks player dread tension, prevents scare fatigue via strict cooldowns,
 * orchestrates Breaker A/B blackout ambushes, and drives the Breaker C
 * Containment Lockdown extraction countdown & timed pursuit waves.
 */
export class ScareDirector {
  tension = 0.15;
  scareCooldownSec = 12.0;
  blackoutTimer = 0;
  flashlightSputterTimer = 0;

  extractionActive = false;
  extractionRemainingSec = 0;
  extractionExpired = false;
  private klaxonTimer = 0;
  private nextPursuitWaveSec = 0;
  private pursuitWaveIndex = 0;
  private microScareSeq = 0;

  reset(): void {
    this.tension = 0.15;
    this.scareCooldownSec = 12.0;
    this.blackoutTimer = 0;
    this.flashlightSputterTimer = 0;
    this.extractionActive = false;
    this.extractionRemainingSec = 0;
    this.extractionExpired = false;
    this.klaxonTimer = 0;
    this.nextPursuitWaveSec = 0;
    this.pursuitWaveIndex = 0;
    this.microScareSeq = 0;
  }

  /**
   * Called immediately when the player throws Breaker A, B, or C.
   * Returns sim & audio/world commands for the dramatic set-piece.
   */
  onBreakerActivated(
    key: 'A' | 'B' | 'C',
    playerX: number,
    playerZ: number,
    isNightmare: boolean
  ): ScareCommand[] {
    const cmds: ScareCommand[] = [];

    if (key === 'A' || key === 'B') {
      // Wing Blackout + Stalker/Shambler hallway flank ambush cutting off the wing exit!
      const blackoutDur = 2.75;
      this.blackoutTimer = Math.max(this.blackoutTimer, blackoutDur);
      this.flashlightSputterTimer = Math.max(this.flashlightSputterTimer, 1.15);
      this.scareCooldownSec = Math.max(this.scareCooldownSec, 18.0);
      this.tension = Math.min(1.0, this.tension + 0.42);

      cmds.push({ type: 'blackout', durationSec: blackoutDur, reason: 'breaker' });
      cmds.push({ type: 'flashlight_sputter', durationSec: 1.15 });
      cmds.push({
        type: 'ambush_wave',
        label: key === 'A' ? 'WARD B POWER SURGE AMBUSH' : 'SURGERY WING BLACKOUT AMBUSH',
        kinds: isNightmare ? [1, 1, 0, 3] : [1, 1, 0],
        anchorX: playerX,
        anchorZ: playerZ,
        // Bias ambush spawns toward the main Foyer exit so player has to fight out of the wing
        biasTargetX: 0.0,
        biasTargetZ: -11.9,
      });
      return cmds;
    }

    // Breaker C: Containment Lockdown Climax!
    this.extractionActive = true;
    this.extractionExpired = false;
    this.extractionRemainingSec = isNightmare
      ? EXTRACTION_DURATION_NIGHTMARE_SEC
      : EXTRACTION_DURATION_SURVIVAL_SEC;
    this.klaxonTimer = KLAXON_INTERVAL_SEC;
    this.nextPursuitWaveSec = isNightmare
      ? PURSUIT_WAVE_INTERVAL_NIGHTMARE
      : PURSUIT_WAVE_INTERVAL_SURVIVAL;
    this.pursuitWaveIndex = 1;

    const blackoutDur = 2.35;
    this.blackoutTimer = Math.max(this.blackoutTimer, blackoutDur);
    this.flashlightSputterTimer = Math.max(this.flashlightSputterTimer, 1.35);
    this.scareCooldownSec = 24.0;
    this.tension = 1.0;

    cmds.push({ type: 'blackout', durationSec: blackoutDur, reason: 'breaker' });
    cmds.push({ type: 'flashlight_sputter', durationSec: 1.35 });
    cmds.push({ type: 'klaxon_pulse' });
    cmds.push({
      type: 'ambush_wave',
      label: 'CONTAINMENT BREACH — VANGUARD PURSUIT',
      kinds: isNightmare ? [2, 1, 1, 3] : [2, 1, 1],
      anchorX: playerX,
      anchorZ: playerZ,
      biasTargetX: EXTRACTION_GATE_X,
      biasTargetZ: EXTRACTION_GATE_Z,
    });

    return cmds;
  }

  /**
   * Advances tension, scare cooldowns, blackout/EMI decay, and extraction countdown.
   */
  update(input: ScareFrameInput): ScareCommand[] {
    const cmds: ScareCommand[] = [];
    const dt = Math.max(0, Math.min(0.25, input.dt));

    if (this.blackoutTimer > 0) {
      this.blackoutTimer = Math.max(0, this.blackoutTimer - dt);
    }
    if (this.flashlightSputterTimer > 0) {
      this.flashlightSputterTimer = Math.max(0, this.flashlightSputterTimer - dt);
    }

    // 1. Extraction Containment Lockdown Climax
    if (this.extractionActive && !input.extracted && !this.extractionExpired) {
      this.extractionRemainingSec = Math.max(0, this.extractionRemainingSec - dt);
      this.tension = 1.0;

      if (this.extractionRemainingSec <= 0) {
        this.extractionExpired = true;
        cmds.push({ type: 'extraction_failed' });
        return cmds;
      }

      // Periodic St. Jude containment klaxon
      this.klaxonTimer -= dt;
      if (this.klaxonTimer <= 0) {
        this.klaxonTimer = this.extractionRemainingSec < 20 ? 4.2 : KLAXON_INTERVAL_SEC;
        cmds.push({ type: 'klaxon_pulse' });
      }

      // Timed pursuit ambush waves along the player's escape corridor toward South Gate
      this.nextPursuitWaveSec -= dt;
      if (this.nextPursuitWaveSec <= 0) {
        this.pursuitWaveIndex++;
        this.nextPursuitWaveSec = input.isNightmare
          ? PURSUIT_WAVE_INTERVAL_NIGHTMARE
          : PURSUIT_WAVE_INTERVAL_SURVIVAL;
        const kinds =
          this.pursuitWaveIndex % 2 === 0
            ? [1, 1, 0]
            : input.isNightmare
              ? [2, 1, 3]
              : [1, 0, 3];
        cmds.push({
          type: 'ambush_wave',
          label: `LOCKDOWN PURSUIT WAVE ${this.pursuitWaveIndex}`,
          kinds,
          anchorX: input.playerX,
          anchorZ: input.playerZ,
          biasTargetX: EXTRACTION_GATE_X,
          biasTargetZ: EXTRACTION_GATE_Z,
        });
      }
      return cmds;
    }

    // 2. Psychological Dread Tension Model (during exploration / stealth / low resources)
    const lowHpPressure = input.playerHp < 45 ? 0.25 : 0;
    const lowBatPressure = input.flashlightBattery < 28 ? 0.18 : 0;
    const indoorDread = input.indoors ? 0.26 : 0.08;
    const threatPressure =
      input.nearestThreatDist < 12
        ? 0.32
        : input.nearestThreatDist < 22
          ? 0.16
          : 0.0;
    const targetTension = Math.min(
      1.0,
      indoorDread + lowHpPressure + lowBatPressure + threatPressure + (input.stealthState === 1 ? 0.14 : 0)
    );

    const rate = targetTension > this.tension ? 0.065 : 0.045;
    this.tension += (targetTension - this.tension) * Math.min(1, dt * rate * 10);
    // Passive dread creep indoors during quiet exploration so micro-scares happen organically
    if (input.indoors && input.stealthState < 2) {
      this.tension = Math.min(1.0, this.tension + dt * 0.022);
    }

    // 3. Cooldown-Gated Ambient Micro-Scares (only when not actively swarmed in full combat)
    if (this.scareCooldownSec > 0) {
      this.scareCooldownSec = Math.max(0, this.scareCooldownSec - dt);
    }

    const quietEnough = input.stealthState < 2 || input.nearestThreatDist > 10.0;
    if (
      this.scareCooldownSec <= 0 &&
      this.tension >= 0.42 &&
      quietEnough &&
      !input.extracted
    ) {
      this.microScareSeq++;
      const roll = this.microScareSeq % 3;
      const spread = MAX_AMBIENT_SCARE_COOLDOWN - MIN_AMBIENT_SCARE_COOLDOWN;
      this.scareCooldownSec =
        MIN_AMBIENT_SCARE_COOLDOWN + ((this.microScareSeq * 3.7) % spread);

      if (roll === 1) {
        // Phantom off-axis directional sound behind/flanking the player
        const kinds: ScarePhantomKind[] = ['door_slam', 'metal_scrape', 'whisper'];
        const kind = kinds[(this.microScareSeq >> 1) % kinds.length];
        const side = this.microScareSeq % 2 === 0 ? 1 : -1;
        cmds.push({
          type: 'phantom_audio',
          kind,
          offsetAngleRad: side * (1.75 + ((this.microScareSeq * 0.37) % 0.95)),
          dist: kind === 'whisper' ? 4.2 : 8.5,
        });
      } else if (roll === 2 && input.indoors) {
        // Sudden corridor lamp blackout (brief 2.5s darkness spike!)
        const dur = 2.45;
        this.blackoutTimer = Math.max(this.blackoutTimer, dur);
        cmds.push({ type: 'blackout', durationSec: dur, reason: 'ambient' });
      } else {
        // Electromagnetic flashlight sputter + flanking whisper
        const sputterDur = 1.1;
        this.flashlightSputterTimer = Math.max(this.flashlightSputterTimer, sputterDur);
        cmds.push({ type: 'flashlight_sputter', durationSec: sputterDur });
        cmds.push({
          type: 'phantom_audio',
          kind: 'metal_scrape',
          offsetAngleRad: -2.15,
          dist: 7.4,
        });
      }

      // Release tension slightly after a scare fires (classic horror pacing sine wave)
      this.tension = Math.max(0.18, this.tension - 0.24);
    }

    return cmds;
  }

  /**
   * Computes a multiplicative flashlight flicker factor (`0.12..1.0`) when EMI sputter is active.
   */
  getFlashlightEmiFactor(elapsedSec: number): number {
    if (this.flashlightSputterTimer <= 0) return 1.0;
    const wave = Math.sin(elapsedSec * 46.0) * Math.cos(elapsedSec * 29.0);
    return wave > 0.12 ? 0.14 : 0.72;
  }
}

/**
 * Formats seconds as `MM:SS.d` for the Containment Lockdown Extraction HUD.
 */
export function formatExtractionCountdown(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const wholeSec = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSec) * 10);
  return `${String(mins).padStart(2, '0')}:${String(wholeSec).padStart(2, '0')}.${tenths}`;
}

/**
 * Selects valid, nav-clear ambush spawn points (`minDist..maxDist` from player) biased
 * along the direction from the player toward `(biasTargetX, biasTargetZ)` so ambushes
 * cut off retreat corridors rather than spawning unfairly right on top of the player.
 */
export function pickAmbushSpawnPoints(
  playerX: number,
  playerZ: number,
  biasTargetX: number,
  biasTargetZ: number,
  nodes: readonly NavNodePoint[],
  count: number,
  minDist = 13.0,
  maxDist = 34.0
): NavNodePoint[] {
  if (count <= 0 || nodes.length === 0) return [];
  const bdx = biasTargetX - playerX;
  const bdz = biasTargetZ - playerZ;
  const bLen = Math.hypot(bdx, bdz);
  const dirX = bLen > 0.01 ? bdx / bLen : 0;
  const dirZ = bLen > 0.01 ? bdz / bLen : 1;

  const scored: { node: NavNodePoint; score: number }[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const dx = n.x - playerX;
    const dz = n.z - playerZ;
    const dist = Math.hypot(dx, dz);
    if (dist < minDist || dist > maxDist) continue;
    const dot = (dx / dist) * dirX + (dz / dist) * dirZ;
    // Prefer nodes ahead along retreat route (dot > 0) and right around ideal ambush range (18-24m)
    const idealDistScore = 1.0 - Math.min(1.0, Math.abs(dist - 20.0) / 18.0);
    const score = dot * 1.45 + idealDistScore * 0.9;
    scored.push({ node: n, score });
  }

  // Fallback if player is in an extreme corner: relax maxDist
  if (scored.length < count) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const dist = Math.hypot(n.x - playerX, n.z - playerZ);
      if (dist >= 10.0 && !scored.some((s) => s.node.id === n.id)) {
        scored.push({ node: n, score: -dist * 0.05 });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const chosen: NavNodePoint[] = [];
  for (const item of scored) {
    if (chosen.length >= count) break;
    // Keep spawned ambushers spaced at least 2.6m apart so they don't overlap on the same node
    const tooClose = chosen.some(
      (c) => (c.x - item.node.x) ** 2 + (c.z - item.node.z) ** 2 < 2.6 * 2.6
    );
    if (!tooClose) chosen.push(item.node);
  }
  return chosen;
}
