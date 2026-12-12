import type { GraphicsPreset } from '../engine/presets.ts';
import { detectInitialPreset } from '../engine/presets.ts';

export type DifficultyMode = 'survival' | 'nightmare';

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  return coarse || mobileUa;
}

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
  weaponKind: 0 | 1 | 2 | 3;
  difficulty: DifficultyMode;
  adsToggle: boolean;
  crouchToggle: boolean;
  invertY: boolean;
  voiceSynth: boolean;
  letterbox: boolean;
  touchControls: boolean;
}

const STORAGE_KEY = 'crimson_ward_settings_v2';

export function getDefaultSettings(): PlayerSettings {
  const isTouch = detectTouchDevice();
  return {
    sensitivity: 1.0,
    adsMult: 0.65,
    baseFov: isTouch ? 76 : 74,
    cameraMotion: isTouch ? 0.8 : 1.0,
    distortion: isTouch ? 0.45 : 0.78,
    grain: !isTouch,
    masterVol: 0.88,
    sfxVol: 1.0,
    ambienceVol: 0.92,
    preset: isTouch ? 'Fast' : detectInitialPreset(),
    weaponKind: 0,
    difficulty: 'survival',
    adsToggle: false,
    crouchToggle: true,
    invertY: false,
    voiceSynth: true,
    letterbox: !isTouch,
    touchControls: isTouch,
  };
}

export function loadSettings(): PlayerSettings {
  const def = getDefaultSettings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PlayerSettings> & {
      mobileOptV2?: boolean;
      resCrispV3?: boolean;
    };
    const isTouch = def.touchControls;
    const needsMobileUpgrade = isTouch && !parsed.mobileOptV2;
    const needsDesktopCrispRestore = !isTouch && !parsed.resCrispV3;
    return {
      ...def,
      ...parsed,
      preset: needsMobileUpgrade
        ? 'Fast'
        : needsDesktopCrispRestore
          ? 'High'
          : parsed.preset ?? def.preset,
      weaponKind:
        parsed.weaponKind === 1 || parsed.weaponKind === 2 || parsed.weaponKind === 3
          ? parsed.weaponKind
          : 0,
      difficulty: parsed.difficulty === 'nightmare' ? 'nightmare' : 'survival',
      cameraMotion:
        typeof parsed.cameraMotion === 'number'
          ? Math.max(0, Math.min(1, parsed.cameraMotion))
          : def.cameraMotion,
      adsToggle: Boolean(parsed.adsToggle),
      crouchToggle:
        typeof parsed.crouchToggle === 'boolean' ? parsed.crouchToggle : def.crouchToggle,
      invertY: Boolean(parsed.invertY),
      voiceSynth: parsed.voiceSynth !== false,
      letterbox: needsMobileUpgrade ? false : parsed.letterbox !== false,
      grain: needsMobileUpgrade ? false : Boolean(parsed.grain),
      touchControls: needsDesktopCrispRestore
        ? false
        : typeof parsed.touchControls === 'boolean'
          ? parsed.touchControls
          : def.touchControls,
    };
  } catch {
    return def;
  }
}

export function saveSettings(s: PlayerSettings): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...s, mobileOptV2: true, resCrispV3: true })
    );
  } catch {
    // Ignore storage quota errors
  }
}
