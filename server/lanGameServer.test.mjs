import test from 'node:test';
import assert from 'node:assert/strict';
import { interpolateRewoundPose, validateHitEnvelope } from './lanGameServer.mjs';

test('interpolateRewoundPose returns fallback on empty history', () => {
  const fb = { x: 1, y: 0, z: 2, crouch: false };
  assert.deepEqual(interpolateRewoundPose([], 1000, fb), fb);
});

test('interpolateRewoundPose clamps before oldest and after newest sample', () => {
  const hist = [
    { t: 100, x: 0, y: 0, z: 0, crouch: false },
    { t: 200, x: 4, y: 2, z: -4, crouch: true },
  ];
  assert.deepEqual(interpolateRewoundPose(hist, 50, hist[0]), hist[0]);
  assert.deepEqual(interpolateRewoundPose(hist, 250, hist[0]), hist[1]);
});

test('interpolateRewoundPose interpolates position and crouch across bracketing snapshots', () => {
  const hist = [
    { t: 100, x: 0, y: 0, z: 0, crouch: false },
    { t: 200, x: 10, y: 2, z: -6, crouch: true },
  ];
  const mid = interpolateRewoundPose(hist, 150, hist[0]);
  assert.equal(mid.t, 150);
  assert.equal(mid.x, 5);
  assert.equal(mid.y, 1);
  assert.equal(mid.z, -3);
  assert.equal(mid.crouch, true);

  const early = interpolateRewoundPose(hist, 125, hist[0]);
  assert.equal(early.x, 2.5);
  assert.equal(early.crouch, false);
});

test('validateHitEnvelope accepts valid standing and crouched hits', () => {
  const standing = { x: 2, y: 0, z: -3, crouch: false };
  assert.equal(validateHitEnvelope(standing, 2.1, 1.65, -2.9), true); // Head
  assert.equal(validateHitEnvelope(standing, 2.2, 0.25, -3.1), true); // Lower body

  const crouched = { x: 2, y: 0.4, z: -3, crouch: true };
  assert.equal(validateHitEnvelope(crouched, 2.0, 1.35, -3.0), true); // Crouched head
});

test('validateHitEnvelope rejects horizontal and vertical out-of-bounds claims', () => {
  const standing = { x: 0, y: 0, z: 0, crouch: false };
  assert.equal(validateHitEnvelope(standing, 2.5, 1.1, 0), false); // Horizontal > 2.2m
  assert.equal(validateHitEnvelope(standing, 0, -0.5, 0), false); // Below feet
  assert.equal(validateHitEnvelope(standing, 0, 2.3, 0), false); // Above standing cap

  const crouched = { x: 0, y: 0, z: 0, crouch: true };
  assert.equal(validateHitEnvelope(crouched, 0, 1.85, 0), false); // Above crouched cap
});
