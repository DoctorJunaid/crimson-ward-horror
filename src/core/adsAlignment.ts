/**
 * Pure per-weapon ADS (Aim Down Sights) alignment, optical FOV zoom,
 * and reticle crossfade curves.
 *
 * Designed so every weapon seats cleanly below the center sightline (never
 * ramming opaque carry-handles or receivers into screen center) while giving
 * crisp optical zoom, tactical peripheral focus, and recoil stabilization.
 */

export interface WeaponAdsPose {
  hipX: number;
  hipY: number;
  hipZ: number;
  adsX: number;
  adsY: number;
  adsZ: number;
  adsPitchRad: number;
  adsRollRad: number;
  fovZoomDeg: number;
  reticleStyle: 'reflex' | 'tritium' | 'bead';
}

export interface AdsPresentationState {
  smoothAds: number;
  px: number;
  py: number;
  pz: number;
  pitchRad: number;
  rollRad: number;
  fovZoomDeg: number;
  hipCrosshairOpacity: number;
  adsReticleOpacity: number;
  vignetteOpacity: number;
  vmFillBoost: number;
  recoilScale: number;
  reticleStyle: 'reflex' | 'tritium' | 'bead';
}

const WEAPON_ADS_POSES: Record<0 | 1 | 2 | 3, WeaponAdsPose> = {
  // M4A1 5.56 Carbine: forward-seated cheek-weld + slight CQB cant so opaque carry-handle never blocks center target
  0: {
    hipX: 0.024,
    hipY: -0.018,
    hipZ: -0.02,
    adsX: -0.044,
    adsY: -0.028,
    adsZ: -0.074,
    adsPitchRad: -0.014,
    adsRollRad: -0.055,
    fovZoomDeg: 18,
    reticleStyle: 'reflex',
  },
  // Makarov 9x18 PM Sidearm: forward two-handed alignment with unobstructed center sight picture
  1: {
    hipX: 0.01,
    hipY: -0.012,
    hipZ: -0.018,
    adsX: -0.048,
    adsY: 0.004,
    adsZ: -0.058,
    adsPitchRad: -0.005,
    adsRollRad: 0.0,
    fovZoomDeg: 14,
    reticleStyle: 'tritium',
  },
  // Model 12 12-Gauge Trench Shotgun: aligned cleanly below brass-bead sightline for clear CQB tracking
  2: {
    hipX: 0.024,
    hipY: -0.018,
    hipZ: -0.02,
    adsX: -0.046,
    adsY: -0.024,
    adsZ: -0.066,
    adsPitchRad: -0.01,
    adsRollRad: -0.025,
    fovZoomDeg: 13,
    reticleStyle: 'bead',
  },
  // M357 Magnum Revolver: high-precision heavy two-handed stance with deep optical focus & clean sightline
  3: {
    hipX: 0.012,
    hipY: -0.014,
    hipZ: -0.022,
    adsX: -0.048,
    adsY: 0.002,
    adsZ: -0.062,
    adsPitchRad: -0.006,
    adsRollRad: 0.0,
    fovZoomDeg: 17,
    reticleStyle: 'tritium',
  },
};

export function getWeaponAdsPose(weaponKind: number): WeaponAdsPose {
  if (weaponKind === 1) return WEAPON_ADS_POSES[1];
  if (weaponKind === 2) return WEAPON_ADS_POSES[2];
  if (weaponKind === 3) return WEAPON_ADS_POSES[3];
  return WEAPON_ADS_POSES[0];
}

export function computeAdsPresentation(
  weaponKind: number,
  rawAdsBlend: number
): AdsPresentationState {
  const pose = getWeaponAdsPose(weaponKind);
  const t = Math.max(0, Math.min(1, Number.isFinite(rawAdsBlend) ? rawAdsBlend : 0));
  const smoothAds = t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

  return {
    smoothAds,
    px: lerp(pose.hipX, pose.adsX, smoothAds),
    py: lerp(pose.hipY, pose.adsY, smoothAds),
    pz: lerp(pose.hipZ, pose.adsZ, smoothAds),
    pitchRad: pose.adsPitchRad * smoothAds,
    rollRad: pose.adsRollRad * smoothAds,
    fovZoomDeg: pose.fovZoomDeg * smoothAds,
    hipCrosshairOpacity: Math.max(0, Math.min(1, 1 - smoothAds * 2.2)),
    adsReticleOpacity: Math.max(0, Math.min(1, (smoothAds - 0.22) / 0.56)),
    vignetteOpacity: smoothAds * 0.42,
    vmFillBoost: smoothAds * 0.34,
    recoilScale: lerp(1.0, 0.52, smoothAds),
    reticleStyle: pose.reticleStyle,
  };
}
