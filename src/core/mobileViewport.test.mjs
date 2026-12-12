import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeViewportMetrics,
  computeMobileJoystickAxes,
  computeMobileTouchLookDelta,
  shouldShowRotatePrompt,
} from './mobileViewport.ts';

test('computeViewportMetrics preserves exact widescreen aspect ratio and caps mobile GPU pixel budget cleanly at HD', () => {
  // High-DPR modern Android phone in landscape (e.g. 915x412 @ 3x DPR)
  const m = computeViewportMetrics(915, 412, 3.0, 1.5, true);
  assert.equal(m.isLandscape, true);
  assert.ok(Math.abs(m.aspect - 915 / 412) < 1e-6, 'aspect ratio must exactly match CSS viewport');
  assert.ok(
    Math.abs(m.bufferWidth / m.bufferHeight - m.aspect) < 0.02,
    'render buffer aspect must match CSS viewport without stretching'
  );
  assert.ok(
    m.effectiveDpr >= 1.0,
    `mobile effective DPR must stay >= 1.0 for crisp visuals, got ${m.effectiveDpr}`
  );
  assert.ok(
    m.bufferWidth * m.bufferHeight <= 1_450_000,
    `mobile Fast pixel budget should stay capped below 4K over-shading, got ${m.bufferWidth}x${m.bufferHeight}`
  );
});

test('computeMobileJoystickAxes applies low deadzone, curved walk precision, and upward sprint lock', () => {
  const dead = computeMobileJoystickAxes(1.5, -1.0, 40);
  assert.equal(dead.forward, 0);
  assert.equal(dead.strafe, 0);
  assert.equal(dead.sprinting, false);

  const creep = computeMobileJoystickAxes(0, -14, 40);
  assert.ok(creep.forward > 0.2 && creep.forward < 0.55, 'partial tilt should allow controlled walk');
  assert.equal(creep.sprinting, false);

  const sprint = computeMobileJoystickAxes(2, -40, 40);
  assert.ok(sprint.forward >= 0.95, 'full forward tilt should hit max forward speed');
  assert.equal(sprint.sprinting, true, 'full forward tilt should engage auto-sprint');
});

test('computeMobileTouchLookDelta keeps micro-aim precise and accelerates fast 180-degree swipes', () => {
  const slow = computeMobileTouchLookDelta(2, 1, 844);
  const fast = computeMobileTouchLookDelta(28, 2, 844);
  const slowGain = slow.outDx / 2;
  const fastGain = fast.outDx / 28;
  assert.ok(fastGain > slowGain * 1.25, 'fast thumb flick should accelerate smoothly over micro aim');
  assert.ok(slow.outDx > 0 && slow.outDy > 0);
});

test('shouldShowRotatePrompt activates in mobile portrait and hides in landscape or when dismissed', () => {
  assert.equal(shouldShowRotatePrompt(true, 390, 844, false), true);
  assert.equal(shouldShowRotatePrompt(true, 844, 390, false), false);
  assert.equal(shouldShowRotatePrompt(true, 390, 844, true), false);
  assert.equal(shouldShowRotatePrompt(false, 390, 844, false), false);
});
