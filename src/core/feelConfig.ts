/**
 * Centralized feel tuning parameters for camera trauma, bob, landing dip,
 * hurt reactions, and viewmodel recoil springs.
 */
export const FEEL_CONFIG = {
  camera: {
    traumaDecayPerSec: 1.5,
    traumaFreqHz: 32,
    maxShakePitchRad: (3.0 * Math.PI) / 180,
    maxShakeYawRad: (3.0 * Math.PI) / 180,
    maxShakeRollRad: (5.0 * Math.PI) / 180,
    shotTrauma: [0.12, 0.09, 0.34, 0.28] as const, // M4A1, Makarov, Model 12 12G, .357 Magnum
    hurtTraumaScale: 0.42,
    explosionTraumaDist: 10.5,
    landDipScale: 0.14,
    landSpringStiffness: 185,
    landSpringDamping: 18,
    bobVertAmp: 0.022,
    bobHorizAmp: 0.014,
    bobAdsScale: 0.28,
    lowHpThreshold: 35,
  },
  viewmodel: {
    recoilStiffness: 265,
    recoilDamping: 21,
    kickBackZ: [0.048, 0.032, 0.108, 0.088] as const, // M4A1, Makarov, Model 12 12G, .357 Magnum
    kickPitchRad: [0.068, 0.056, 0.165, 0.175] as const,
    kickRollRad: 0.028,
    hurtShoveScale: 0.085,
  },
  audio: {
    heavyHitRingThreshold: 0.85,
  },
} as const;
