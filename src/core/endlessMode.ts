/**
 * Pure deterministic Endless "Ward Survival" arcade mode controller.
 * Features escalating waves (with Subject Zero every 4th wave), kill-streak 1x..5x
 * combo multipliers, timed supply crate drops, and stackable challenge modifiers.
 */

export type EndlessModifierId = 'blackout' | 'sidearm_only' | 'glass_cannon';

export interface EndlessModifierDef {
  id: EndlessModifierId;
  label: string;
  shortDesc: string;
  scoreBonus: number;
}

export const ENDLESS_MODIFIERS: readonly EndlessModifierDef[] = [
  {
    id: 'blackout',
    label: 'BLACKOUT',
    shortDesc: 'Compound power dead — flashlight & fire only',
    scoreBonus: 0.35,
  },
  {
    id: 'sidearm_only',
    label: 'SIDEARM ONLY',
    shortDesc: 'Makarov 9x18 & .357 Magnum only',
    scoreBonus: 0.3,
  },
  {
    id: 'glass_cannon',
    label: 'GLASS CANNON',
    shortDesc: '2x weapon damage dealt & 2x incoming damage',
    scoreBonus: 0.4,
  },
];

export interface EndlessSupplyDrop {
  active: boolean;
  x: number;
  z: number;
  label: string;
}

export interface WaveSpawnSpec {
  wave: number;
  enemies: { kind: 0 | 1 | 2 | 3 | 4; x: number; z: number }[];
  isBossWave: boolean;
}

const ARENA_SPAWN_RING: readonly { x: number; z: number }[] = [
  { x: 14.5, z: -12.0 },
  { x: -14.5, z: -12.0 },
  { x: 0.0, z: -24.5 },
  { x: 8.5, z: 14.5 },
  { x: -8.5, z: 14.5 },
  { x: 24.0, z: -12.0 },
  { x: -24.0, z: -12.0 },
  { x: 0.0, z: 22.0 },
];

const SUPPLY_DROP_SPOTS: readonly { x: number; z: number; label: string }[] = [
  { x: 0.0, z: -8.5, label: 'FOYER CENTER SUPPLY CRATE' },
  { x: 0.0, z: 12.0, label: 'COURTYARD SUPPLY CRATE' },
  { x: 22.0, z: -12.0, label: 'WARD B SUPPLY CRATE' },
  { x: -22.0, z: -12.0, label: 'SURGERY SUPPLY CRATE' },
];

export const COMBO_DECAY_SEC = 5.5;
export const INTERMISSION_SEC = 6.0;

export class EndlessModeController {
  active = false;
  wave = 0;
  score = 0;
  kills = 0;
  combo = 1;
  maxCombo = 1;
  comboTimerSec = 0;
  intermissionSec = 0;
  waveActive = false;
  readonly modifiers = new Set<EndlessModifierId>();
  readonly supplyDrop: EndlessSupplyDrop = {
    active: false,
    x: 0,
    z: -8.5,
    label: 'SUPPLY CRATE',
  };

  setModifier(id: EndlessModifierId, enabled: boolean): void {
    if (enabled) this.modifiers.add(id);
    else this.modifiers.delete(id);
  }

  hasModifier(id: EndlessModifierId): boolean {
    return this.modifiers.has(id);
  }

  getModifierScoreMultiplier(): number {
    let mult = 1.0;
    for (const def of ENDLESS_MODIFIERS) {
      if (this.modifiers.has(def.id)) mult += def.scoreBonus;
    }
    return Number(mult.toFixed(2));
  }

  start(): void {
    this.active = true;
    this.wave = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboTimerSec = 0;
    this.waveActive = false;
    this.intermissionSec = 1.6;
    this.supplyDrop.active = false;
  }

  stop(): void {
    this.active = false;
    this.waveActive = false;
    this.supplyDrop.active = false;
  }

  recordKill(kind: number, wasHeadshot: boolean, wasFinisher: boolean): { pointsAwarded: number; combo: number } {
    if (!this.active) return { pointsAwarded: 0, combo: 1 };
    this.kills++;
    if (this.comboTimerSec > 0) {
      this.combo = Math.min(5, this.combo + 1);
    } else {
      this.combo = 1;
    }
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboTimerSec = COMBO_DECAY_SEC;

    const base =
      kind === 4 ? 750 : kind === 2 ? 260 : kind === 3 ? 200 : kind === 1 ? 160 : 100;
    const styleBonus = (wasHeadshot ? 45 : 0) + (wasFinisher ? 65 : 0);
    const pointsAwarded = Math.round(
      (base + styleBonus) * this.combo * this.getModifierScoreMultiplier()
    );
    this.score += pointsAwarded;
    return { pointsAwarded, combo: this.combo };
  }

  tryCollectSupplyDrop(px: number, pz: number): boolean {
    if (!this.active || !this.supplyDrop.active) return false;
    const dx = px - this.supplyDrop.x;
    const dz = pz - this.supplyDrop.z;
    if (dx * dx + dz * dz <= 2.3 * 2.3) {
      this.supplyDrop.active = false;
      return true;
    }
    return false;
  }

  update(
    dt: number,
    aliveBotsCount: number,
    playerX: number,
    playerZ: number
  ): { spawnWave: WaveSpawnSpec | null; waveClearedBonus: number; supplySpawned: boolean } {
    if (!this.active) {
      return { spawnWave: null, waveClearedBonus: 0, supplySpawned: false };
    }

    if (this.comboTimerSec > 0) {
      this.comboTimerSec = Math.max(0, this.comboTimerSec - dt);
      if (this.comboTimerSec <= 0) {
        this.combo = 1;
      }
    }

    let waveClearedBonus = 0;
    let supplySpawned = false;

    if (this.waveActive && aliveBotsCount === 0) {
      this.waveActive = false;
      this.intermissionSec = INTERMISSION_SEC;
      waveClearedBonus = Math.round(250 * this.wave * this.getModifierScoreMultiplier());
      this.score += waveClearedBonus;

      // Drop an emergency supply crate on every cleared wave
      const spot = SUPPLY_DROP_SPOTS[this.wave % SUPPLY_DROP_SPOTS.length];
      this.supplyDrop.active = true;
      this.supplyDrop.x = spot.x;
      this.supplyDrop.z = spot.z;
      this.supplyDrop.label = spot.label;
      supplySpawned = true;
    }

    if (!this.waveActive) {
      this.intermissionSec = Math.max(0, this.intermissionSec - dt);
      if (this.intermissionSec <= 0) {
        this.wave++;
        this.waveActive = true;
        return {
          spawnWave: this.buildWaveSpec(this.wave, playerX, playerZ),
          waveClearedBonus,
          supplySpawned,
        };
      }
    }

    return { spawnWave: null, waveClearedBonus, supplySpawned };
  }

  private buildWaveSpec(wave: number, playerX: number, playerZ: number): WaveSpawnSpec {
    const isBossWave = wave % 4 === 0;
    const totalCount = Math.min(18, 4 + wave * 2);
    const enemies: { kind: 0 | 1 | 2 | 3 | 4; x: number; z: number }[] = [];

    // Filter spawn anchors at least 9m from the player so enemies never pop on top of them
    const validAnchors = ARENA_SPAWN_RING.filter(
      (a) => Math.hypot(a.x - playerX, a.z - playerZ) >= 9.0
    );
    const anchors = validAnchors.length > 0 ? validAnchors : ARENA_SPAWN_RING;

    for (let i = 0; i < totalCount; i++) {
      const a = anchors[(i + wave) % anchors.length];
      const jitterX = (((i * 37 + wave * 13) % 7) - 3) * 0.45;
      const jitterZ = (((i * 29 + wave * 17) % 7) - 3) * 0.45;
      let kind: 0 | 1 | 2 | 3 | 4 = 0;
      if (isBossWave && i === 0) {
        kind = 4; // Subject Zero boss wave!
      } else if (wave >= 3 && i % 5 === 1) {
        kind = 2; // Warden Brute
      } else if (wave >= 2 && i % 4 === 2) {
        kind = 3; // Bio-Howler
      } else if (i % 3 === 0) {
        kind = 1; // Feral Stalker
      }
      enemies.push({ kind, x: a.x + jitterX, z: a.z + jitterZ });
    }

    return { wave, enemies, isBossWave };
  }
}
