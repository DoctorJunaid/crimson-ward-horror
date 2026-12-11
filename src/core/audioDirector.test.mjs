import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHETYPE_VOCAL_PROFILES,
  buildVocalDistortionCurve,
  computeSpatialDistanceGain,
  computeSuppressionCutoff,
  getArchetypeVocalProfile,
  sanitizeAudioParam,
  selectPanningModel,
} from './audioDirector.ts';

test('sanitizeAudioParam blocks NaN, Infinity, and out-of-range values', () => {
  assert.equal(sanitizeAudioParam(Number.NaN, 18000, 950, 18000), 18000);
  assert.equal(sanitizeAudioParam(Number.POSITIVE_INFINITY, 1000, 20, 20000), 1000);
  assert.equal(sanitizeAudioParam(Number.NEGATIVE_INFINITY, 0.5, 0, 1), 0.5);
  assert.equal(sanitizeAudioParam(-50, 0.5, 0, 1), 0);
  assert.equal(sanitizeAudioParam(999, 0.5, 0, 1), 1);
  assert.equal(sanitizeAudioParam(0.42, 0.5, 0, 1), 0.42);
});

test('computeSuppressionCutoff always returns finite bounded Hz even with NaN inputs', () => {
  assert.equal(computeSuppressionCutoff(0, 0, 0), 18000);
  assert.equal(computeSuppressionCutoff(1, 1, 1), 950);
  const mid = computeSuppressionCutoff(0.5, 0, 0);
  assert.ok(mid > 950 && mid < 18000);
  assert.equal(computeSuppressionCutoff(Number.NaN, Number.NaN, Number.NaN), 18000);
});

test('all five enemy archetypes including Subject Zero Boss have distinct vocal signatures', () => {
  assert.equal(ARCHETYPE_VOCAL_PROFILES.length, 5);
  const shambler = getArchetypeVocalProfile(0);
  const stalker = getArchetypeVocalProfile(1);
  const brute = getArchetypeVocalProfile(2);
  const howler = getArchetypeVocalProfile(3);
  const boss = getArchetypeVocalProfile(4);

  // Subject Zero deepest, Brute below Shambler, Howler highest peak shriek, Stalker sharper than Shambler
  assert.ok(boss.groanPitchStart < brute.groanPitchStart);
  assert.ok(brute.groanPitchStart < shambler.groanPitchStart);
  assert.ok(shambler.groanPitchStart < stalker.groanPitchStart);
  assert.ok(stalker.screamPitchPeak < howler.screamPitchPeak);
  assert.ok(boss.formant1Hz <= brute.formant1Hz);
  assert.ok(brute.formant1Hz < shambler.formant1Hz);
  assert.ok(howler.formant2Hz > shambler.formant2Hz);

  // Invalid archetype falls back cleanly to Shambler
  assert.equal(getArchetypeVocalProfile(-1).id, 0);
  assert.equal(getArchetypeVocalProfile(99).id, 0);
  assert.equal(getArchetypeVocalProfile(Number.NaN).id, 0);
});

test('selectPanningModel uses equalpower on mobile to avoid HRTF silence bugs', () => {
  assert.equal(selectPanningModel(true), 'equalpower');
  assert.equal(selectPanningModel(false), 'HRTF');
});

test('computeSpatialDistanceGain preserves close punch and eerie distant floor', () => {
  assert.equal(computeSpatialDistanceGain(0), 1.0);
  assert.equal(computeSpatialDistanceGain(4.0), 1.0);
  const mid = computeSpatialDistanceGain(20);
  assert.ok(mid > 0.2 && mid < 0.9);
  assert.equal(computeSpatialDistanceGain(200), 0.08);
  assert.equal(computeSpatialDistanceGain(Number.NaN), 1.0);
});

test('buildVocalDistortionCurve outputs symmetric bounded tanh curve', () => {
  const curve = buildVocalDistortionCurve(7.5, 129);
  assert.equal(curve.length, 129);
  assert.ok(Math.abs(curve[0] + 1) < 1e-4);
  assert.ok(Math.abs(curve[64]) < 1e-4);
  assert.ok(Math.abs(curve[128] - 1) < 1e-4);
});
