import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GRENADE_BLAST_RADIUS,
  GRENADE_FUSE_SEC,
  GRENADE_RADIUS,
  computeBlastDamage,
  createThrownGrenade,
  hasBlastLineOfSight,
  stepGrenades,
} from './grenadePhysics.ts';

test('overhand throw arcs, bounces on concrete floor, and rolls to rest before detonation', () => {
  const g = createThrownGrenade(1, 0, 1.65, 0, 0, 0, -1, 0, 0, []);
  assert.ok(g.vy > 2.0, 'overhand throw should add upward lob velocity');
  assert.ok(g.vz < -10.0, 'throw should launch forward along -Z');

  const active = [g];
  const dt = 1 / 128;
  let bounceEvents = 0;
  let detonated = [];
  let minY = Infinity;

  for (let i = 0; i < Math.ceil((GRENADE_FUSE_SEC + 0.1) / dt); i++) {
    const res = stepGrenades(active, dt, []);
    if (res.bounced) bounceEvents++;
    if (active[0]) minY = Math.min(minY, active[0].y);
    if (res.detonated.length > 0) {
      detonated = res.detonated;
      break;
    }
  }

  assert.equal(detonated.length, 1, 'grenade must detonate when fuse expires');
  assert.equal(active.length, 0, 'detonated grenade must be removed from active list');
  assert.ok(bounceEvents >= 1, `expected at least 1 audible floor bounce, got ${bounceEvents}`);
  assert.ok(minY >= GRENADE_RADIUS - 1e-4, 'grenade must never sink below floor radius');
  assert.ok(detonated[0].z < -6 && detonated[0].z > -26, `expected realistic throw distance, got z=${detonated[0].z.toFixed(2)}`);
  assert.ok(Math.hypot(detonated[0].vx, detonated[0].vz) < 2.0, 'grenade should slow significantly on concrete');
});

test('swept physics banks cleanly off a thin corridor wall without tunneling', () => {
  // Thin 0.4m concrete wall at z = -4.2 blocking -Z throw
  const wall = { minX: -6, minY: 0, minZ: -4.4, maxX: 6, maxY: 4.2, maxZ: -4.0, enabled: true };
  const g = createThrownGrenade(2, 0, 1.5, 0, 0.22, 0.05, -0.97, 0, 0, [wall], 1.2);
  const active = [g];
  const dt = 1 / 128;
  let bouncedOffWall = false;

  for (let i = 0; i < 120; i++) {
    const res = stepGrenades(active, dt, [wall]);
    if (res.bounced && res.bouncePos && Math.abs(res.bouncePos.z - (-4.0)) < 0.25) {
      bouncedOffWall = true;
    }
    assert.ok(
      active[0].z >= -4.0 + GRENADE_RADIUS - 0.02,
      `grenade tunneled through wall: z=${active[0].z.toFixed(3)}`
    );
  }

  assert.ok(bouncedOffWall, 'expected audible wall bank-shot bounce');
  assert.ok(active[0].vz > 0, `expected reflected +Z velocity after hitting wall, got vz=${active[0].vz.toFixed(2)}`);
});

test('close-to-wall throw never spawns grenade inside or behind the wall', () => {
  const wall = { minX: -5, minY: 0, minZ: -1.0, maxX: 5, maxY: 4.2, maxZ: -0.6, enabled: true };
  // Player eye is just 0.25m south of the wall facing straight into it (-Z)
  const g = createThrownGrenade(3, 0, 1.6, -0.35, 0, 0, -1, 0, 0, [wall]);
  assert.ok(
    g.z >= -0.6 + GRENADE_RADIUS - 0.01,
    `grenade spawned inside/behind wall: z=${g.z.toFixed(3)}`
  );
});

test('blast LOS is blocked by concrete walls (>=1.8m) but clears low cover (<1.8m) and open halls', () => {
  const solidWall = { minX: -4, minY: 0, minZ: -5.2, maxX: 4, maxY: 4.2, maxZ: -4.8, enabled: true };
  const lowDesk = { minX: -2, minY: 0, minZ: -5.2, maxX: 2, maxY: 1.15, maxZ: -4.8, enabled: true };

  assert.equal(
    hasBlastLineOfSight(0, 0.35, -3.0, 0, 1.0, -7.0, [solidWall]),
    false,
    'full-height concrete wall must shield blast shrapnel'
  );
  assert.equal(
    hasBlastLineOfSight(0, 0.35, -3.0, 0, 1.0, -7.0, [{ ...solidWall, enabled: false }]),
    true,
    'disabled wall (e.g. unsealed bulkhead) must not block shrapnel'
  );
  assert.equal(
    hasBlastLineOfSight(0, 0.35, -3.0, 0, 1.0, -7.0, [lowDesk]),
    true,
    'low prop (<1.8m) should not shield overhead shrapnel'
  );
  assert.equal(
    hasBlastLineOfSight(0, 0.35, -3.0, 2.5, 1.0, -3.0, [solidWall]),
    true,
    'unobstructed corridor target must take full blast LOS'
  );
});

test('shrapnel blast damage delivers lethal core and monotonic falloff to blast edge', () => {
  const maxDmg = 295;
  const r = GRENADE_BLAST_RADIUS;
  const dCore = computeBlastDamage(1.2, r, maxDmg);
  const dMid = computeBlastDamage(4.5, r, maxDmg);
  const dEdge = computeBlastDamage(r - 0.15, r, maxDmg);
  const dOut = computeBlastDamage(r + 0.01, r, maxDmg);

  assert.equal(dCore, maxDmg, 'targets inside core radius take full blast damage');
  assert.ok(dMid > 0 && dMid < maxDmg, `mid-range target should take partial damage, got ${dMid}`);
  assert.ok(dEdge > 0 && dEdge < dMid, `near-edge target should take less than mid-range, got ${dEdge}`);
  assert.equal(dOut, 0, 'targets outside blast radius take zero damage');
});
