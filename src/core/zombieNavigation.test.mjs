import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASYLUM_NAV_NODES,
  computeZombieWaypoint,
  isPointBlocked,
  isSegmentClear,
  moveBotWithCollisions,
  safeKnockbackBot,
  separateBotFromColliders,
} from './zombieNavigation.ts';

// Exact solid walls, beds, desks, fountain, cabinets, and shock chair from asylumWorld.ts
const FULL_ASYLUM_COLLIDERS = [
  // Courtyard fountain & crates & barrel stoves
  { minX: -2.1, minY: 0, minZ: 19.9, maxX: 2.1, maxY: 1.15, maxZ: 24.1, enabled: true },
  { minX: -10.1, minY: 0, minZ: 24.9, maxX: -8.9, maxY: 1.15, maxZ: 26.1, enabled: true },
  { minX: 9.6, minY: 0, minZ: 18.4, maxX: 10.8, maxY: 1.15, maxZ: 19.6, enabled: true },
  { minX: 6.0, minY: 0, minZ: 28.2, maxX: 7.6, maxY: 1.1, maxZ: 29.8, enabled: true },
  { minX: -8.0, minY: 0, minZ: 14.2, maxX: -6.4, maxY: 1.1, maxZ: 15.8, enabled: true },
  // Exterior South Asylum Front Facade (opening x in [-2.4, 2.4] + overhead lintel y in [3.8, 5.2])
  { minX: -56, minY: 0, minZ: 1.5, maxX: -2.4, maxY: 5.2, maxZ: 2.7, enabled: true },
  { minX: 2.4, minY: 0, minZ: 1.5, maxX: 56, maxY: 5.2, maxZ: 2.7, enabled: true },
  { minX: -2.4, minY: 3.8, minZ: 1.5, maxX: 2.4, maxY: 5.2, maxZ: 2.7, enabled: true },
  // Interior ceiling slabs across Foyer, Ward B, Surgery, and Morgue (y in [4.22, 4.52])
  { minX: -16, minY: 4.22, minZ: -27.4, maxX: 16, maxY: 4.52, maxZ: 1.5, enabled: true },
  { minX: 16.05, minY: 4.22, minZ: -27.4, maxX: 55.2, maxY: 4.52, maxZ: 1.5, enabled: true },
  { minX: -55.2, minY: 4.22, minZ: -27.4, maxX: -16.05, maxY: 4.52, maxZ: 1.5, enabled: true },
  { minX: -16.5, minY: 4.22, minZ: -51.4, maxX: 16.5, maxY: 4.52, maxZ: -28.6, enabled: true },
  // North Wall separating Foyer from Morgue (opening x in [-2.2, 2.2] + overhead lintel y in [3.8, 4.6])
  { minX: -56, minY: 0, minZ: -28.6, maxX: -2.2, maxY: 4.6, maxZ: -27.4, enabled: true },
  { minX: 2.2, minY: 0, minZ: -28.6, maxX: 56, maxY: 4.6, maxZ: -27.4, enabled: true },
  { minX: -2.2, minY: 3.8, minZ: -28.6, maxX: 2.2, maxY: 4.6, maxZ: -27.4, enabled: true },
  // Foyer reception desk & cabinets
  { minX: -6.5, minY: 0, minZ: -15.5, maxX: -1.8, maxY: 1.15, maxZ: -13.8, enabled: true },
  { minX: -11.4, minY: 0, minZ: -4.3, maxX: -9.6, maxY: 2.2, maxZ: -2.7, enabled: true },
  { minX: 9.6, minY: 0, minZ: -4.3, maxX: 11.4, maxY: 2.2, maxZ: -2.7, enabled: true },
  // Foyer / Ward B divider (opening at z in [-14, -9.8])
  { minX: 15.6, minY: 0, minZ: -27.4, maxX: 16.4, maxY: 4.2, maxZ: -14.0, enabled: true },
  { minX: 15.6, minY: 0, minZ: -9.8, maxX: 16.4, maxY: 4.2, maxZ: 1.5, enabled: true },
  // Ward B east wall & cell divider walls
  { minX: 55.2, minY: 0, minZ: -27.4, maxX: 56.5, maxY: 4.5, maxZ: 1.5, enabled: true },
  { minX: 22, minY: 0, minZ: -18.5, maxX: 36, maxY: 4.2, maxZ: -17.8, enabled: true },
  { minX: 40, minY: 0, minZ: -18.5, maxX: 48.2, maxY: 4.2, maxZ: -17.8, enabled: true },
  { minX: 30, minY: 0, minZ: -27.4, maxX: 30.7, maxY: 4.2, maxZ: -18.5, enabled: true },
  { minX: 44, minY: 0, minZ: -27.4, maxX: 44.7, maxY: 4.2, maxZ: -18.5, enabled: true },
  { minX: 22, minY: 0, minZ: -5.2, maxX: 34, maxY: 4.2, maxZ: -4.5, enabled: true },
  { minX: 38.5, minY: 0, minZ: -5.2, maxX: 55, maxY: 4.2, maxZ: -4.5, enabled: true },
  { minX: 32, minY: 0, minZ: -4.5, maxX: 32.7, maxY: 4.2, maxZ: 1.5, enabled: true },
  // Ward B beds, cabinet, Breaker A
  { minX: 24.4, minY: 0, minZ: -25.35, maxX: 26.6, maxY: 1.25, maxZ: -23.65, enabled: true },
  { minX: 35.9, minY: 0, minZ: -25.35, maxX: 38.1, maxY: 1.25, maxZ: -23.65, enabled: true },
  { minX: 48.4, minY: 0, minZ: -24.85, maxX: 50.6, maxY: 1.25, maxZ: -23.15, enabled: true },
  { minX: 25.9, minY: 0, minZ: -2.35, maxX: 28.1, maxY: 1.25, maxZ: -0.65, enabled: true },
  { minX: 52.6, minY: 0, minZ: -14.0, maxX: 54.4, maxY: 2.2, maxZ: -12.0, enabled: true },
  { minX: 48.5, minY: 0, minZ: -2.4, maxX: 49.5, maxY: 1.65, maxZ: -1.6, enabled: true },
  // Surgery / Foyer divider (opening at z in [-14, -9.8])
  { minX: -16.4, minY: 0, minZ: -27.4, maxX: -15.6, maxY: 4.2, maxZ: -14.0, enabled: true },
  { minX: -16.4, minY: 0, minZ: -9.8, maxX: -15.6, maxY: 4.2, maxZ: 1.5, enabled: true },
  // Surgery west wall & room dividers
  { minX: -56.5, minY: 0, minZ: -27.4, maxX: -55.2, maxY: 4.5, maxZ: 1.5, enabled: true },
  { minX: -55, minY: 0, minZ: -18.5, maxX: -40, maxY: 4.2, maxZ: -17.8, enabled: true },
  { minX: -35.8, minY: 0, minZ: -18.5, maxX: -22, maxY: 4.2, maxZ: -17.8, enabled: true },
  { minX: -38, minY: 0, minZ: -5.2, maxX: -22, maxY: 4.2, maxZ: -4.5, enabled: true },
  { minX: -55, minY: 0, minZ: -5.2, maxX: -42.5, maxY: 4.2, maxZ: -4.5, enabled: true },
  // Surgery shock chair, bed, shelf, Breaker B
  { minX: -32.8, minY: 0, minZ: -24.3, maxX: -31.2, maxY: 1.4, maxZ: -22.7, enabled: true },
  { minX: -48.6, minY: 0, minZ: -24.3, maxX: -46.4, maxY: 1.25, maxZ: -22.7, enabled: true },
  { minX: -53.0, minY: 0, minZ: -13.2, maxX: -51.0, maxY: 2.2, maxZ: -10.8, enabled: true },
  { minX: -49.5, minY: 0, minZ: -2.4, maxX: -48.5, maxY: 1.65, maxZ: -1.6, enabled: true },
];

const BARRELS = [
  { x: 0.0, z: 14.5, radius: 0.46, active: true },
  { x: -5.4, z: -10.5, radius: 0.46, active: true },
  { x: 29.5, z: -12.5, radius: 0.46, active: true },
  { x: -34.0, z: -12.5, radius: 0.46, active: true },
];

function simulateChase(startX, startZ, targetX, targetZ, maxSec = 28) {
  let x = startX;
  let z = startZ;
  const dt = 0.04;
  const speed = 3.0;
  let phased = false;
  for (let t = 0; t < maxSec; t += dt) {
    const d = Math.hypot(targetX - x, targetZ - z);
    if (d < 1.65 && isSegmentClear(x, z, targetX, targetZ, FULL_ASYLUM_COLLIDERS, 0.2)) {
      return { reached: true, x, z, dist: d, elapsed: t, phased };
    }
    const wp = computeZombieWaypoint(x, z, targetX, targetZ, FULL_ASYLUM_COLLIDERS, BARRELS, 0.35);
    const dx = wp.x - x;
    const dz = wp.z - z;
    const len = Math.hypot(dx, dz) || 1;
    const res = moveBotWithCollisions(
      x,
      z,
      dx / len,
      dz / len,
      speed * dt,
      0.35,
      FULL_ASYLUM_COLLIDERS,
      BARRELS
    );
    x = res.x;
    z = res.z;
    if (isPointBlocked(x, z, FULL_ASYLUM_COLLIDERS, 0.32, BARRELS)) {
      phased = true;
    }
  }
  return { reached: false, x, z, dist: Math.hypot(targetX - x, targetZ - z), elapsed: maxSec, phased };
}

test('Every ASYLUM_NAV_NODES point and corridor edge is clear of solid walls, beds, desk, and fountain', () => {
  const byId = new Map(ASYLUM_NAV_NODES.map((n) => [n.id, n]));
  for (const n of ASYLUM_NAV_NODES) {
    assert.equal(
      isPointBlocked(n.x, n.z, FULL_ASYLUM_COLLIDERS, 0.35),
      false,
      `Nav node ${n.id} (${n.name}) at (${n.x}, ${n.z}) is blocked by a collider`
    );
    for (const nbId of n.neighbors) {
      const nb = byId.get(nbId);
      assert.ok(nb, `Missing neighbor ${nbId} from node ${n.id}`);
      assert.equal(
        isSegmentClear(n.x, n.z, nb.x, nb.z, FULL_ASYLUM_COLLIDERS, 0.28),
        true,
        `Nav edge ${n.id}(${n.name}) -> ${nb.id}(${nb.name}) clips a solid collider!`
      );
    }
  }
});

test('Ward B zombies in NW, NC, NE cells and SE breaker room all exit doorways cleanly without phasing', () => {
  const starts = [
    ['Ward B NW cell', 28.0, -21.5, 26.0, -11.9],
    ['Ward B NC cell', 40.8, -21.5, 26.0, -11.9],
    ['Ward B NE cell', 51.5, -21.2, 36.8, -11.9],
    ['Ward B SE breaker room', 40.5, -2.0, 8.0, -11.9],
  ];
  for (const [label, sx, sz, tx, tz] of starts) {
    const res = simulateChase(sx, sz, tx, tz, 26);
    assert.equal(
      res.reached,
      true,
      `${label} zombie failed to reach (${tx}, ${tz}), stopped at (${res.x.toFixed(1)}, ${res.z.toFixed(1)})`
    );
    assert.equal(res.phased, false, `${label} zombie phased into a wall or object`);
  }
});

test('Surgery Wing zombies in north & south rooms exit doorways around shock chair/beds cleanly', () => {
  const starts = [
    ['Surgery NE room', -26.5, -20.6, -24.0, -11.9],
    ['Surgery NW room', -43.5, -21.2, -24.0, -11.9],
    ['Surgery SW breaker room', -45.0, -2.0, -10.0, -11.9],
  ];
  for (const [label, sx, sz, tx, tz] of starts) {
    const res = simulateChase(sx, sz, tx, tz, 26);
    assert.equal(
      res.reached,
      true,
      `${label} zombie failed to reach (${tx}, ${tz}), stopped at (${res.x.toFixed(1)}, ${res.z.toFixed(1)})`
    );
    assert.equal(res.phased, false, `${label} zombie phased into a wall or object`);
  }
});

test('Courtyard zombie navigates around gothic statue fountain and fuel barrel without phasing', () => {
  const res = simulateChase(0.0, 32.0, 0.0, 10.0, 18);
  assert.equal(res.reached, true, `Courtyard zombie stopped at (${res.x.toFixed(1)}, ${res.z.toFixed(1)})`);
  assert.equal(res.phased, false, 'Courtyard zombie phased through fountain or barrel');
});

test('Swept movement and knockback never push a zombie through a thin wall or barrel', () => {
  // Attempt to drive straight into Ward B 0.7m north cell wall at z = -18.5..-17.8
  let x = 28.0;
  let z = -16.8;
  for (let i = 0; i < 40; i++) {
    const res = moveBotWithCollisions(x, z, 0, -1, 0.15, 0.35, FULL_ASYLUM_COLLIDERS, BARRELS);
    x = res.x;
    z = res.z;
    assert.ok(z >= -17.8 + 0.34, `Zombie clipped into/through thin wall at z=${z}`);
  }
  // Heavy shotgun knockback straight into thin wall must stop cleanly outside wall
  const kb = safeKnockbackBot(28.0, -17.3, 0, -1, 1.5, 0.35, FULL_ASYLUM_COLLIDERS, BARRELS);
  assert.ok(kb.z >= -17.8 + 0.34, `Knockback shoved zombie through wall to z=${kb.z}`);
});

test('separateBotFromColliders frees a zombie clipped into a wall margin', () => {
  const sep = separateBotFromColliders(22.1, -18.1, FULL_ASYLUM_COLLIDERS, 0.35);
  assert.equal(sep.pushed, true);
  assert.equal(isPointBlocked(sep.x, sep.z, FULL_ASYLUM_COLLIDERS, 0.34), false);
});
