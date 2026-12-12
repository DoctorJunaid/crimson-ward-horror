import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAdsPresentation, getWeaponAdsPose } from './adsAlignment.ts';

test('Every weapon ADS pose seats forward (-Z) and avoids blocking screen center', () => {
  for (const kind of [0, 1, 2]) {
    const pose = getWeaponAdsPose(kind);
    assert.ok(pose.adsZ < pose.hipZ, `weapon ${kind} should seat forward (-Z) on ADS rather than ramming into camera`);
    assert.ok(pose.adsY <= 0.01, `weapon ${kind} adsY (${pose.adsY}) must stay below upper center viewport`);
    assert.ok(pose.fovZoomDeg >= 12 && pose.fovZoomDeg <= 22);
  }
});

test('computeAdsPresentation crossfades cleanly from hip crosshair to tactical ADS reticle', () => {
  const hip = computeAdsPresentation(0, 0);
  assert.equal(hip.smoothAds, 0);
  assert.equal(hip.hipCrosshairOpacity, 1);
  assert.equal(hip.adsReticleOpacity, 0);
  assert.equal(hip.reticleStyle, 'reflex');

  const full = computeAdsPresentation(0, 1);
  assert.equal(full.smoothAds, 1);
  assert.equal(full.hipCrosshairOpacity, 0);
  assert.equal(full.adsReticleOpacity, 1);
  assert.ok(full.fovZoomDeg === 18);
  assert.ok(full.recoilScale < 0.6);
  assert.ok(full.vmFillBoost > 0.2);

  // Makarov uses tritium style and Model 12 uses bead ring style
  assert.equal(computeAdsPresentation(1, 1).reticleStyle, 'tritium');
  assert.equal(computeAdsPresentation(2, 1).reticleStyle, 'bead');
});
