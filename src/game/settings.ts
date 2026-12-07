import type { GraphicsPreset } from '../engine/presets.ts';
import { detectInitialPreset } from '../engine/presets.ts';

export interface PlayerSettings {
  sensitivity: number; // multiplier around default (1.0 = 0.0021)
  adsMult: number;
  baseFov: number;
  distortion: number; // 0..1
  grain: boolean;
  masterVol: number; // 0..1
  sfxVol: number; // 0..1
  ambienceVol: number; // 0..1
  preset: GraphicsPreset;
  weaponKind: 0 | 1 | 2;
  matchGoal: 40 | 100;
}

const STORAGE_KEY = 'axon_bodycam_settings_v1';

export function getDefaultSettings(): PlayerSettings {
  return {
    sensitivity: 1.0,
    adsMult: 0.65,
    baseFov: 78,
    distortion: 0.85,
    grain: true,
    masterVol: 0.88,
    sfxVol: 1.0,
    ambienceVol: 0.9,
    preset: detectInitialPreset(),
    weaponKind: 0,
    matchGoal: 40,
  };
}

export function loadSettings(): PlayerSettings {
  const def = getDefaultSettings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PlayerSettings>;
    return {
      ...def,
      ...parsed,
      weaponKind: parsed.weaponKind === 1 || parsed.weaponKind === 2 ? parsed.weaponKind : 0,
      matchGoal: parsed.matchGoal === 100 ? 100 : 40,
    };
  } catch {
    return def;
  }
}

export function saveSettings(s: PlayerSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Ignore storage quota errors
  }
}
