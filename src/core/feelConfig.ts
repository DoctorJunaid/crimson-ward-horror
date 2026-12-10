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
    shotTrauma: [0.12, 0.08, 0.22] as const, // Mk18, Mp7, M870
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
    recoilStiffness: 280,
    recoilDamping: 22,
    kickBackZ: [0.048, 0.036, 0.072] as const, // Mk18, Mp7, M870
    kickPitchRad: [0.068, 0.052, 0.115] as const,
    kickRollRad: 0.026,
    hurtShoveScale: 0.085,
  },
  audio: {
    heavyHitRingThreshold: 0.85,
  },
} as const;
