import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveResolutionGovernor,
  computeFrameStep,
  computeSpringSubsteps,
  MAX_HITSTOP_DURATION,
  MAX_REALTIME_DT,
  tryArmHitstop,
} from './framePacer.ts';

test('computeFrameStep preserves 1:1 real-time speed down to 10 FPS without slow motion', () => {
  // At 12 FPS (~83.3ms), game time must advance a full 83.3ms instead of clamping at 50ms
  const r = computeFrameStep(1 / 12, 0, 0);
  assert.ok(Math.abs(r.dt - 1 / 12) < 1e-5);
  assert.ok(Math.abs(r.simDt - 1 / 12) < 1e-5);

  // At 8 FPS (125ms) or a brief 350ms hitch, dt clamps to MAX_REALTIME_DT (never resets to 16ms)
  const r8 = computeFrameStep(0.125, 0, 0);
  assert.equal(r8.dt, MAX_REALTIME_DT);
  const rHitch = computeFrameStep(0.35, 0, 0);
  assert.equal(rHitch.dt, MAX_REALTIME_DT);

  // After a multi-second tab switch (> 0.75s), safely resets to a single 1/60s step
  const rTab = computeFrameStep(3.5, 0, 0);
  assert.ok(Math.abs(rTab.dt - 1 / 60) < 1e-5);
});

test('tryArmHitstop enforces cooldown so rapid kills never chain into prolonged slow motion', () => {
  const first = tryArmHitstop(0.05, 0, 0);
  assert.equal(first.triggered, true);
  assert.equal(first.hitstopTimer, MAX_HITSTOP_DURATION);
  assert.ok(first.hitstopCooldown >= 0.4);

  // Immediate follow-up kill during cooldown must be rejected
  const second = tryArmHitstop(0.05, 0, first.hitstopCooldown);
  assert.equal(second.triggered, false);
  assert.equal(second.hitstopTimer, 0);
});

test('computeSpringSubsteps divides heavy frames into stable <= 20ms steps', () => {
  const fast = computeSpringSubsteps(1 / 60);
  assert.equal(fast.count, 1);

  const slow = computeSpringSubsteps(0.1);
  assert.equal(slow.count, 5);
  assert.ok(slow.stepDt <= 0.02 + 1e-6);
});

test('AdaptiveResolutionGovernor scales down smoothly under sustained heavy load and recovers at 60 FPS', () => {
  const gov = new AdaptiveResolutionGovernor({
    minScale: 0.78,
    maxScale: 1.0,
    downHoldSec: 1.0,
    upHoldSec: 1.0,
  });
  assert.equal(gov.getScale(), 1.0);

  let changedDown = false;
  for (let i = 0; i < 80; i++) {
    if (gov.sample(33.3)) changedDown = true; // 30 FPS sustained
  }
  assert.equal(changedDown, true);
  assert.ok(gov.getScale() < 1.0 && gov.getScale() >= 0.78);

  let changedUp = false;
  for (let i = 0; i < 240; i++) {
    if (gov.sample(15.0)) changedUp = true; // > 60 FPS sustained
  }
  assert.equal(changedUp, true);
  assert.equal(gov.getScale(), 1.0);
});
