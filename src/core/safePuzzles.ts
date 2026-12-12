/**
 * Pure deterministic state for St. Jude Asylum combination safes & clue discovery.
 * Players find 3-digit codes via notes, whiteboards, and cassette logs, then crack
 * lockboxes via the tactile keypad modal to unlock the .357 Magnum, Dragon's Breath
 * incendiary shells, syringes, and rare salvage caches.
 */

export interface SafeReward {
  unlockMagnum?: boolean;
  magnumAmmo?: number;
  incendiaryShells?: number;
  ammo556?: number;
  syringes?: number;
  frags?: number;
  scrap?: number;
  summary: string;
}

export interface SafePuzzleDef {
  id: string;
  label: string;
  location: string;
  code: string;
  clueTitle: string;
  clueHint: string;
  /** World coordinates of the safe */
  x: number;
  y: number;
  z: number;
  rotY: number;
  /** World coordinates of a nearby physical whiteboard/note plaque revealing the clue */
  clueX: number;
  clueZ: number;
  reward: SafeReward;
}

export interface SafeRuntimeState extends SafePuzzleDef {
  opened: boolean;
  clueFound: boolean;
}

export const SAFE_PUZZLE_DEFS: readonly SafePuzzleDef[] = [
  {
    id: 'safe_foyer',
    label: 'EVIDENCE LOCKER SAFE',
    location: 'ST. JUDE FOYER DESK',
    code: '419',
    clueTitle: 'RECEPTION LOGBOOK',
    clueHint: '“Intake desk evidence safe reset to 4-1-9. Service .357 Magnum locked inside after Ward B riot.”',
    x: -5.4,
    y: 0.45,
    z: -12.6,
    rotY: Math.PI * 0.25,
    clueX: 6.4,
    clueZ: -11.8,
    reward: {
      unlockMagnum: true,
      magnumAmmo: 18,
      scrap: 4,
      summary: '.357 MAGNUM UNLOCKED (+18 RDS · +4 SCRAP)',
    },
  },
  {
    id: 'safe_wardb',
    label: 'PHARMACY LOCKBOX',
    location: 'ISOLATION WARD B',
    code: '702',
    clueTitle: 'WARD B WHITEBOARD',
    clueHint: '“Emergency burn-clearance shells moved to Ward B Pharmacy box — combo 7-0-2 (check Tape #03).”',
    x: 28.4,
    y: 0.45,
    z: -21.2,
    rotY: 0,
    clueX: 21.8,
    clueZ: -14.2,
    reward: {
      incendiaryShells: 8,
      syringes: 2,
      scrap: 5,
      summary: '8x DRAGON’S BREATH 12G · +2 SYRINGES · +5 SCRAP',
    },
  },
  {
    id: 'safe_surgery',
    label: 'SURGERY CHIEF VAULT',
    location: 'SURGERY WING',
    code: '831',
    clueTitle: 'SURGERY SCHEDULE PLAQUE',
    clueHint: '“Chief Surgeon’s vault re-keyed 8-3-1 prior to 02:14 quarantine. Salvage & ordinance inside.”',
    x: -36.5,
    y: 0.45,
    z: -22.2,
    rotY: 0,
    clueX: -24.5,
    clueZ: -14.5,
    reward: {
      scrap: 12,
      frags: 2,
      magnumAmmo: 12,
      ammo556: 30,
      summary: '+12 SCRAP · +2 FRAGS · +12 .357 · +30 5.56MM',
    },
  },
];

export class SafePuzzlesState {
  readonly safes: SafeRuntimeState[];

  constructor() {
    this.safes = SAFE_PUZZLE_DEFS.map((d) => ({
      ...d,
      opened: false,
      clueFound: false,
    }));
  }

  reset(): void {
    for (const s of this.safes) {
      s.opened = false;
      s.clueFound = false;
    }
  }

  getSafe(id: string): SafeRuntimeState | null {
    return this.safes.find((s) => s.id === id) ?? null;
  }

  /**
   * Automatically discovers a safe clue when walking near its whiteboard/logbook plaque
   * or collecting the linked cassette tape.
   */
  checkClueProximity(px: number, pz: number): SafeRuntimeState | null {
    for (const s of this.safes) {
      if (s.clueFound || s.opened) continue;
      const dx = px - s.clueX;
      const dz = pz - s.clueZ;
      if (dx * dx + dz * dz <= 3.0 * 3.0) {
        s.clueFound = true;
        return s;
      }
    }
    return null;
  }

  revealClueForTape(tapeId: string): SafeRuntimeState | null {
    const map: Record<string, string> = {
      log_02: 'safe_foyer',
      log_03: 'safe_wardb',
      log_04: 'safe_surgery',
    };
    const safeId = map[tapeId];
    if (!safeId) return null;
    const s = this.getSafe(safeId);
    if (s && !s.clueFound) {
      s.clueFound = true;
      return s;
    }
    return null;
  }

  getNearestSafePrompt(px: number, pz: number): { safe: SafeRuntimeState; prompt: string } | null {
    let best: SafeRuntimeState | null = null;
    let bestD2 = 2.8 * 2.8;
    for (const s of this.safes) {
      if (s.opened) continue;
      const dx = px - s.x;
      const dz = pz - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    if (!best) return null;
    const clueSuffix = best.clueFound ? ` (CLUE: ${best.code})` : '';
    return {
      safe: best,
      prompt: `[E] CRACK ${best.label}${clueSuffix}`,
    };
  }

  trySubmitCode(safeId: string, enteredCode: string): { ok: boolean; safe: SafeRuntimeState | null } {
    const s = this.getSafe(safeId);
    if (!s || s.opened) return { ok: false, safe: s };
    const clean = enteredCode.replace(/\D/g, '').slice(0, 3);
    if (clean === s.code) {
      s.opened = true;
      s.clueFound = true;
      return { ok: true, safe: s };
    }
    return { ok: false, safe: s };
  }

  getOpenedCount(): number {
    let n = 0;
    for (const s of this.safes) if (s.opened) n++;
    return n;
  }
}
