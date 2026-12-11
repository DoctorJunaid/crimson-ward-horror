import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARC_TRAP_RADIUS,
  ARC_TRAP_SPECS,
  ARC_TRAP_STUN_SEC,
  BOSS_MAX_HP,
  computeArcShockImpact,
  computeBossHudState,
  computeBossPhase,
  intersectRayArcTrap,
  shouldBossTriggerSlam,
} from './bossEncounter.ts';

test('computeBossPhase transitions cleanly to Phase II at 55% HP threshold', () => {
  assert.equal(computeBossPhase(BOSS_MAX_HP, BOSS_MAX_HP), 1);
  assert.equal(computeBossPhase(BOSS_MAX_HP * 0.56, BOSS_MAX_HP), 1);
  assert.equal(computeBossPhase(BOSS_MAX_HP * 0.55, BOSS_MAX_HP), 2);
  assert.equal(computeBossPhase(120, BOSS_MAX_HP), 2);
});

test('computeBossHudState reports visibility, phase overdrive, and electro-stun status accurately', () => {
  const hidden = computeBossHudState({
    alive: true,
    engaged: false,
    hp: BOSS_MAX_HP,
    maxHp: BOSS_MAX_HP,
    stunned: false,
  });
  assert.equal(hidden.visible, false);

  const p1 = computeBossHudState({
    alive: true,
    engaged: true,
    hp: 900,
    maxHp: BOSS_MAX_HP,
    stunned: false,
  });
  assert.equal(p1.visible, true);
  assert.equal(p1.phase, 1);
  assert.equal(p1.isEnraged, false);
  assert.match(p1.subtitle, /PHASE I/);

  const p2Stun = computeBossHudState({
    alive: true,
    engaged: true,
    hp: 450,
    maxHp: BOSS_MAX_HP,
    stunned: true,
  });
  assert.equal(p2Stun.phase, 2);
  assert.equal(p2Stun.isEnraged, true);
  assert.equal(p2Stun.isStunned, true);
  assert.match(p2Stun.subtitle, /ELECTRO-STUNNED/);
});

test('intersectRayArcTrap hits aimed relay and misses off-axis shots', () => {
  const hitT = intersectRayArcTrap(0, 1.55, -36, 0, 0, -1, 0, 1.55, -44);
  assert.ok(hitT !== null && hitT > 7 && hitT < 8.1);

  const miss = intersectRayArcTrap(0, 1.55, -36, 1, 0, 0, 0, 1.55, -44);
  assert.equal(miss, null);
});

test('computeArcShockImpact stuns Boss and enforces Hard Rule #1 on healthy regular infected', () => {
  const bossHit = computeArcShockImpact(1.5, true, BOSS_MAX_HP, BOSS_MAX_HP);
  assert.ok(bossHit.damage >= 160 && bossHit.damage <= 210);
  assert.equal(bossHit.stunSec, ARC_TRAP_STUN_SEC);

  // Full-HP Shambler (135 HP) must NOT be 1-hit killed even point-blank
  const shamblerHit = computeArcShockImpact(0.5, false, 135, 135);
  assert.ok(shamblerHit.damage < 135 && shamblerHit.damage > 80);
  assert.ok(shamblerHit.stunSec > 2.0);

  // Out-of-radius enemy takes zero shock
  const out = computeArcShockImpact(ARC_TRAP_RADIUS + 0.5, true, BOSS_MAX_HP, BOSS_MAX_HP);
  assert.equal(out.damage, 0);
  assert.equal(out.stunSec, 0);
});

test('shouldBossTriggerSlam only activates in Phase II within slam band', () => {
  assert.equal(shouldBossTriggerSlam(1, 3.2, 0, true), false);
  assert.equal(shouldBossTriggerSlam(2, 3.2, 0, true), true);
  assert.equal(shouldBossTriggerSlam(2, 3.2, 1.5, true), false);
  assert.equal(shouldBossTriggerSlam(2, 9.0, 0, true), false);
  assert.equal(ARC_TRAP_SPECS.length, 5);
});
