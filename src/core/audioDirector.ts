/**
 * Pure deterministic audio safety, mixing, and archetype vocalization specs
 * for CRIMSON WARD's procedural + sampled Web Audio horror engine.
 *
 * Zero DOM / Web Audio dependencies so every curve and guard is unit-tested in Node.
 */

export interface ArchetypeVocalProfile {
  readonly id: number;
  readonly name: string;
  /** Playback rate multiplier when layering decoded sample pools. */
  readonly sampleRateMin: number;
  readonly sampleRateMax: number;
  /** Fundamental vocal cord pitch (Hz) for idle/prowl groans. */
  readonly groanPitchStart: number;
  readonly groanPitchEnd: number;
  /** Fundamental pitch (Hz) for ferocious attack/spot screams. */
  readonly screamPitchStart: number;
  readonly screamPitchPeak: number;
  readonly screamPitchEnd: number;
  /** Dual vocal tract formants (throat F1, mouth/snarl F2) in Hz. */
  readonly formant1Hz: number;
  readonly formant2Hz: number;
  /** High-frequency rasp/shriek sibilance bandpass center in Hz. */
  readonly raspHz: number;
  /** Gain multipliers (0..1.4) balanced for clarity before the master limiter. */
  readonly groanGain: number;
  readonly screamGain: number;
  /** Distortion drive intensity (1..12) for organic ragged vocal cords. */
  readonly drive: number;
  /** Duration in seconds for groan vs attack scream. */
  readonly groanDurationSec: number;
  readonly screamDurationSec: number;
}

export const ARCHETYPE_VOCAL_PROFILES: readonly ArchetypeVocalProfile[] = [
  // 0: SHAMBLER — wet necrotic guttural groan, ragged rabid lunge snarl
  {
    id: 0,
    name: 'Shambler',
    sampleRateMin: 0.9,
    sampleRateMax: 1.06,
    groanPitchStart: 108,
    groanPitchEnd: 68,
    screamPitchStart: 195,
    screamPitchPeak: 310,
    screamPitchEnd: 118,
    formant1Hz: 460,
    formant2Hz: 1180,
    raspHz: 2100,
    groanGain: 0.56,
    screamGain: 0.78,
    drive: 5.5,
    groanDurationSec: 0.85,
    screamDurationSec: 0.68,
  },
  // 1: STALKER — rapid feral chitter-hiss & piercing banshee ambush shriek
  {
    id: 1,
    name: 'Stalker',
    sampleRateMin: 1.18,
    sampleRateMax: 1.36,
    groanPitchStart: 245,
    groanPitchEnd: 165,
    screamPitchStart: 420,
    screamPitchPeak: 860,
    screamPitchEnd: 340,
    formant1Hz: 780,
    formant2Hz: 2150,
    raspHz: 3350,
    groanGain: 0.54,
    screamGain: 0.84,
    drive: 7.5,
    groanDurationSec: 0.55,
    screamDurationSec: 0.72,
  },
  // 2: WARD BRUTE — booming sub-bass demonic bellow & cavern throat rumble
  {
    id: 2,
    name: 'Ward Brute',
    sampleRateMin: 0.62,
    sampleRateMax: 0.74,
    groanPitchStart: 72,
    groanPitchEnd: 46,
    screamPitchStart: 124,
    screamPitchPeak: 168,
    screamPitchEnd: 58,
    formant1Hz: 290,
    formant2Hz: 760,
    raspHz: 1350,
    groanGain: 0.78,
    screamGain: 0.98,
    drive: 8.5,
    groanDurationSec: 1.15,
    screamDurationSec: 0.96,
  },
  // 3: HOWLER — chilling eerie asylum wail & ear-splitting resonant bio-shriek
  {
    id: 3,
    name: 'Howler',
    sampleRateMin: 1.24,
    sampleRateMax: 1.44,
    groanPitchStart: 320,
    groanPitchEnd: 235,
    screamPitchStart: 560,
    screamPitchPeak: 1380,
    screamPitchEnd: 520,
    formant1Hz: 940,
    formant2Hz: 2480,
    raspHz: 3900,
    groanGain: 0.62,
    screamGain: 0.92,
    drive: 9.0,
    groanDurationSec: 1.05,
    screamDurationSec: 1.15,
  },
  // 4: SUBJECT ZERO (MORGUE BOSS) — tectonic subterranean demonic roar
  {
    id: 4,
    name: 'Subject Zero',
    sampleRateMin: 0.48,
    sampleRateMax: 0.58,
    groanPitchStart: 56,
    groanPitchEnd: 36,
    screamPitchStart: 96,
    screamPitchPeak: 142,
    screamPitchEnd: 42,
    formant1Hz: 225,
    formant2Hz: 620,
    raspHz: 1180,
    groanGain: 0.92,
    screamGain: 1.12,
    drive: 10.5,
    groanDurationSec: 1.35,
    screamDurationSec: 1.25,
  },
];

/**
 * Guarantees that NaN, Infinity, or out-of-range values can NEVER poison
 * a Web Audio AudioParam (which silently mutes filters/panners in browsers).
 */
export function sanitizeAudioParam(
  value: number,
  fallback: number,
  min: number,
  max: number
): number {
  const safeFallback = Number.isFinite(fallback) ? fallback : min;
  const clampedFallback = Math.min(max, Math.max(min, safeFallback));
  if (!Number.isFinite(value)) return clampedFallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes a guaranteed-finite lowpass cutoff frequency (950 Hz .. 18000 Hz)
 * for combat suppression, explosion shockwave, and ear-ringing muffling.
 */
export function computeSuppressionCutoff(
  suppression: number,
  shockwave: number,
  earRingRatio: number
): number {
  const s = sanitizeAudioParam(suppression, 0, 0, 1);
  const sh = sanitizeAudioParam(shockwave, 0, 0, 1);
  const er = sanitizeAudioParam(earRingRatio, 0, 0, 1);
  const stress = sanitizeAudioParam(s * 0.85 + sh * 0.9 + er * 0.75, 0, 0, 1);
  const target = 18000 + (950 - 18000) * (stress * stress);
  return sanitizeAudioParam(target, 18000, 950, 18000);
}

/**
 * Returns the archetype vocal profile for Shambler (0), Stalker (1),
 * Ward Brute (2), or Howler (3), safely defaulting to Shambler for invalid kinds.
 */
export function getArchetypeVocalProfile(kind: number): ArchetypeVocalProfile {
  const idx = Number.isFinite(kind) ? Math.floor(kind) : 0;
  if (idx >= 0 && idx < ARCHETYPE_VOCAL_PROFILES.length) {
    return ARCHETYPE_VOCAL_PROFILES[idx];
  }
  return ARCHETYPE_VOCAL_PROFILES[0];
}

/**
 * Picks a spatial panning model that avoids mobile Chromium/WebView HRTF silence bugs
 * while preserving crisp directional stereo imaging.
 */
export function selectPanningModel(isMobile: boolean): 'equalpower' | 'HRTF' {
  return isMobile ? 'equalpower' : 'HRTF';
}

/**
 * Computes safe bounded distance attenuation for distant spatial events
 * so close threats feel visceral and corridor screams still carry through the asylum.
 */
export function computeSpatialDistanceGain(
  distance: number,
  refDistance = 4.2,
  maxDistance = 72.0
): number {
  const d = sanitizeAudioParam(distance, refDistance, 0, maxDistance * 2);
  const ref = sanitizeAudioParam(refDistance, 4.2, 0.5, 20);
  const max = sanitizeAudioParam(maxDistance, 72.0, ref + 1, 200);
  if (d <= ref) return 1.0;
  if (d >= max) return 0.08;
  const t = (d - ref) / (max - ref);
  // Smooth inverse-like rolloff with an audible eerie distant floor
  return sanitizeAudioParam(1 / (1 + t * 5.2), 0.15, 0.08, 1.0);
}

/**
 * Builds a smooth tanh soft-clipping curve for organic distorted horror screams
 * without harsh digital aliasing.
 */
export function buildVocalDistortionCurve(drive = 6.0, samples = 256): Float32Array {
  const safeDrive = sanitizeAudioParam(drive, 6.0, 1.0, 20.0);
  const n = Math.max(16, Math.floor(sanitizeAudioParam(samples, 256, 16, 4096)));
  const curve = new Float32Array(n);
  const norm = Math.tanh(safeDrive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * safeDrive) / norm;
  }
  return curve;
}
