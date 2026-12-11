import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASYLUM_SAFE_WAYPOINTS,
  DEFAULT_COLLISION_CONFIG,
  findNearestSafePoint,
  isPositionOverlapping,
  resolvePlayerCollision,
} from './playerCollision.ts';
import {
  SHOTGUN_CYCLE_SEC,
  SHOTGUN_PELLET_COUNT,
  buildBuckshotSpreadRays,
  computeShotgunDamage,
} from './shotgunBallistics.ts';

test('resolvePlayerCollision slides smoothly around T-junction corners without wedging', () => {
  // Simulate Room 3 (St. Jude Foyer) east wall meeting north wall + reception desk
  const colliders = [
    { minX: 15.6, minY: 0, minZ: -27.4, maxX: 16.4, maxY: 4.2, maxZ: -14.0, enabled: true },
    { minX: 2.2, minY: 0, minZ: -28.6, maxX: 56.0, maxY: 4.6, maxZ: -27.4, enabled: true },
    { minX: -6.5, minY: 0, minZ: -15.5, maxX: -1.8, maxY: 1.15, maxZ: -13.8, enabled: true },
  ];

  const state = {
    x: 15.1,
    y: 0,
    z: -26.8,
    vx: 4.0,
    vy: 0,
    vz: -4.0,
    grounded: true,
    lastSafeX: 14.0,
    lastSafeY: 0,
    lastSafeZ: -25.0,
    stuckTimer: 0,
  };

  // Push diagonally into the T-junction corner for 60 ticks
  for (let i = 0; i < 60; i++) {
    state.x += 0.04;
    state.z -= 0.04;
    resolvePlayerCollision(state, state.y, 1 / 128, true, colliders);
  }

  assert.equal(
    isPositionOverlapping(state.x, state.y, state.z, DEFAULT_COLLISION_CONFIG.radius - 0.02, 1.75, colliders),
    false,
    'player must never remain trapped inside corner colliders'
  );
  assert.ok(state.x <= 15.6 - DEFAULT_COLLISION_CONFIG.radius + 0.02, 'player pushed cleanly west of wall');
  assert.ok(state.z >= -27.4 + DEFAULT_COLLISION_CONFIG.radius - 0.02, 'player pushed cleanly south of wall');
});

test('resolvePlayerCollision lands cleanly on top of jumped props instead of falling inside', () => {
  const desk = { minX: -6.5, minY: 0, minZ: -15.5, maxX: -1.8, maxY: 1.15, maxZ: -13.8, enabled: true };
  const state = {
    x: -4.0,
    y: 1.14,
    z: -14.6,
    vx: 0,
    vy: -1.5,
    vz: 0,
    grounded: false,
    lastSafeX: -4.0,
    lastSafeY: 0,
    lastSafeZ: -12.5,
    stuckTimer: 0,
  };

  resolvePlayerCollision(state, 1.22, 1 / 128, true, [desk]);
  assert.equal(state.grounded, true);
  assert.ok(state.y >= 1.15, 'player stands on top of reception desk rather than clipping inside');
});

test('auto-recovery and [U] manual unstuck free a player wedged inside overlapping colliders', () => {
  const trapColliders = [
    { minX: 20, minY: 0, minZ: -20, maxX: 24, maxY: 4, maxZ: -16, enabled: true },
    { minX: 21, minY: 0, minZ: -19, maxX: 25, maxY: 4, maxZ: -15, enabled: true },
  ];

  const safe = findNearestSafePoint(22.5, -17.5, 19.0, 0, -11.8, trapColliders, ASYLUM_SAFE_WAYPOINTS);
  assert.equal(
    isPositionOverlapping(safe.x, safe.y, safe.z, DEFAULT_COLLISION_CONFIG.radius, 1.75, trapColliders),
    false,
    'findNearestSafePoint must always return an overlap-free coordinate'
  );
});

test('Model 12 shotgun uses slow deliberate pump cadence and 8-pellet buckshot spread', () => {
  assert.ok(SHOTGUN_CYCLE_SEC >= 0.9, 'shotgun pump cycle must be >= 0.90s (never rapid-fire)');
  assert.equal(SHOTGUN_PELLET_COUNT, 8);

  const hipRays = buildBuckshotSpreadRays(0, 0, -1, 0, 0);
  const adsRays = buildBuckshotSpreadRays(0, 0, -1, 0, 1);
  assert.equal(hipRays.length, 8);
  assert.equal(adsRays.length, 8);

  // Center pellet points dead-straight; outer pellets spread strictly wider at hip than ADS
  assert.ok(Math.abs(hipRays[0].dz + 1) < 1e-6);
  const hipMaxAngle = Math.max(...hipRays.slice(1).map((r) => Math.acos(Math.min(1, -r.dz))));
  const adsMaxAngle = Math.max(...adsRays.slice(1).map((r) => Math.acos(Math.min(1, -r.dz))));
  assert.ok(hipMaxAngle > adsMaxAngle, 'ADS tightens buckshot spread choke');
  assert.ok(hipMaxAngle > 0.025 && hipMaxAngle < 0.08, 'buckshot cone is realistic close-quarters spread');
});

test('shotgun buckshot preserves Hard Rule #1 (no 1-hit kills on healthy full-HP infected)', () => {
  const dmgHealthy = computeShotgunDamage(210, 135, 135);
  assert.equal(dmgHealthy, 134, 'healthy infected survives initial point-blank blast with 1 HP');

  const dmgWounded = computeShotgunDamage(210, 90, 135);
  assert.equal(dmgWounded, 210, 'already-wounded infected takes full devastating buckshot damage');
});
