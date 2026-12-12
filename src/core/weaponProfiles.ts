export type WeaponId = 0 | 1 | 2 | 3;
export type ReticleStyle = 'carbine' | 'sidearm' | 'shotgun';
export type FireMode = 'auto' | 'semi' | 'pump';

export interface WeaponProfile {
  id: WeaponId;
  name: string;
  roleTag: string;
  fireMode: FireMode;
  reticle: ReticleStyle;
  magSize: number;
  startReserve: number;
  rpm: number;
  reloadSec: number;
  pelletCount: number;
  baseDamage: number;
  headMult: number;
  legMult: number;
  alertRadius: number;
  knockbackMax: number;
  /** Tightest focused standing spread in degrees */
  stillSpreadDeg: number;
  /** Crouched focused spread multiplier */
  crouchMult: number;
  /** ADS spread multiplier */
  adsMult: number;
  /** Additional spread degrees at full walk speed */
  walkSpreadDeg: number;
  /** Additional spread degrees at full tactical sprint */
  sprintSpreadDeg: number;
  /** Additional spread degrees while airborne */
  airSpreadDeg: number;
  /** Per-shot bloom kick in degrees */
  shotBloomDeg: number;
  /** Maximum dynamic spread cap in degrees */
  maxSpreadDeg: number;
  /** Recovery speed (deg/sec) back toward stance baseline */
  recoveryDegPerSec: number;
  /** Base visual reticle gap/radius in px when focused still */
  reticleMinPx: number;
  /** Pixels of reticle expansion per degree of dynamic spread */
  reticlePxPerDeg: number;
  /** Camera vertical recoil pitch kick in radians */
  recoilPitchRad: number;
  /** Viewmodel kickback impulse */
  recoilKick: number;
  /** Camera shake impulse */
  shakeImpulse: number;
  /** Muzzle flash intensity multiplier */
  muzzleFlashScale: number;
}

export const WEAPON_PROFILES: readonly [
  WeaponProfile,
  WeaponProfile,
  WeaponProfile,
  WeaponProfile,
] = [
  {
    id: 0,
    name: 'M4A1 5.56',
    roleTag: 'FULL-AUTO CARBINE',
    fireMode: 'auto',
    reticle: 'carbine',
    magSize: 30,
    startReserve: 150,
    rpm: 720,
    reloadSec: 1.95,
    pelletCount: 1,
    baseDamage: 26,
    headMult: 2.25,
    legMult: 0.92,
    alertRadius: 24,
    knockbackMax: 0.16,
    stillSpreadDeg: 0.22,
    crouchMult: 0.72,
    adsMult: 0.25,
    walkSpreadDeg: 1.75,
    sprintSpreadDeg: 4.1,
    airSpreadDeg: 3.4,
    shotBloomDeg: 0.62,
    maxSpreadDeg: 5.8,
    recoveryDegPerSec: 9.5,
    reticleMinPx: 7,
    reticlePxPerDeg: 6.2,
    recoilPitchRad: 0.0125,
    recoilKick: 0.032,
    shakeImpulse: 0.042,
    muzzleFlashScale: 1.0,
  },
  {
    id: 1,
    name: 'MAKAROV 9x18',
    roleTag: 'PRECISION SEMI-AUTO',
    fireMode: 'semi',
    reticle: 'sidearm',
    magSize: 15,
    startReserve: 120,
    rpm: 440,
    reloadSec: 1.18,
    pelletCount: 1,
    baseDamage: 22,
    headMult: 2.85,
    legMult: 1.25,
    alertRadius: 13,
    knockbackMax: 0.1,
    stillSpreadDeg: 0.1,
    crouchMult: 0.65,
    adsMult: 0.2,
    walkSpreadDeg: 0.95,
    sprintSpreadDeg: 2.7,
    airSpreadDeg: 2.2,
    shotBloomDeg: 0.42,
    maxSpreadDeg: 3.8,
    recoveryDegPerSec: 13.5,
    reticleMinPx: 5,
    reticlePxPerDeg: 5.8,
    recoilPitchRad: 0.0095,
    recoilKick: 0.024,
    shakeImpulse: 0.026,
    muzzleFlashScale: 0.72,
  },
  {
    id: 2,
    name: 'MODEL 12 12G',
    roleTag: 'PUMP BUCKSHOT',
    fireMode: 'pump',
    reticle: 'shotgun',
    magSize: 8,
    startReserve: 48,
    rpm: 60,
    reloadSec: 2.3,
    pelletCount: 10,
    baseDamage: 22,
    headMult: 1.75,
    legMult: 1.05,
    alertRadius: 38,
    knockbackMax: 1.45,
    stillSpreadDeg: 2.65,
    crouchMult: 0.85,
    adsMult: 0.68,
    walkSpreadDeg: 1.55,
    sprintSpreadDeg: 3.6,
    airSpreadDeg: 2.8,
    shotBloomDeg: 2.65,
    maxSpreadDeg: 8.2,
    recoveryDegPerSec: 5.2,
    reticleMinPx: 22,
    reticlePxPerDeg: 6.4,
    recoilPitchRad: 0.072,
    recoilKick: 0.125,
    shakeImpulse: 0.28,
    muzzleFlashScale: 1.5,
  },
  {
    id: 3,
    name: 'M357 MAGNUM',
    roleTag: 'HEAVY .357 REVOLVER',
    fireMode: 'semi',
    reticle: 'sidearm',
    magSize: 6,
    startReserve: 24,
    rpm: 145,
    reloadSec: 2.15,
    pelletCount: 1,
    baseDamage: 72,
    headMult: 3.1,
    legMult: 1.55,
    alertRadius: 36,
    knockbackMax: 1.1,
    stillSpreadDeg: 0.08,
    crouchMult: 0.6,
    adsMult: 0.16,
    walkSpreadDeg: 1.25,
    sprintSpreadDeg: 3.4,
    airSpreadDeg: 2.8,
    shotBloomDeg: 2.2,
    maxSpreadDeg: 6.2,
    recoveryDegPerSec: 8.2,
    reticleMinPx: 6,
    reticlePxPerDeg: 6.0,
    recoilPitchRad: 0.056,
    recoilKick: 0.092,
    shakeImpulse: 0.21,
    muzzleFlashScale: 1.4,
  },
];

export function getWeaponProfile(kind: number): WeaponProfile {
  if (kind === 1) return WEAPON_PROFILES[1];
  if (kind === 2) return WEAPON_PROFILES[2];
  if (kind === 3) return WEAPON_PROFILES[3];
  return WEAPON_PROFILES[0];
}
