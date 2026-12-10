import type { GraphicsPreset } from '../engine/presets.ts';
import { detectInitialPreset } from '../engine/presets.ts';

export interface PlayerSettings {
  sensitivity: number; // multiplier around default (1.0 = 0.0021)
  adsMult: number;
  baseFov: number;
  cameraMotion: number; // 0..1 accessibility scale for bob/shake/roll
  distortion: number; // 0..1
  grain: boolean;
  masterVol: number; // 0..1
  sfxVol: number; // 0..1
  ambienceVol: number; // 0..1
  preset: GraphicsPreset;
  weaponKind: 0 | 1 | 2;
  adsToggle: boolean;
  crouchToggle: boolean;
  invertY: boolean;
  voiceSynth: boolean;
  letterbox: boolean;
}

const STORAGE_KEY = 'crimson_ward_settings_v2';

export function getDefaultSettings(): PlayerSettings {
  return {
    sensitivity: 1.0,
    adsMult: 0.65,
    baseFov: 74,
    cameraMotion: 1.0,
    distortion: 0.78,
    grain: true,
    masterVol: 0.88,
    sfxVol: 1.0,
    ambienceVol: 0.92,
    preset: detectInitialPreset(),
    weaponKind: 0,
    adsToggle: false,
    crouchToggle: false,
    invertY: false,
    voiceSynth: true,
    letterbox: true,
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
      cameraMotion:
        typeof parsed.cameraMotion === 'number'
          ? Math.max(0, Math.min(1, parsed.cameraMotion))
          : def.cameraMotion,
      adsToggle: Boolean(parsed.adsToggle),
      crouchToggle: Boolean(parsed.crouchToggle),
      invertY: Boolean(parsed.invertY),
      voiceSynth: parsed.voiceSynth !== false,
      letterbox: parsed.letterbox !== false,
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
