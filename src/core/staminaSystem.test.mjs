import test from 'node:test';
import assert from 'node:assert/strict';
import { StaminaController, DEFAULT_STAMINA_CONFIG } from './staminaSystem.ts';

test('StaminaController drains during sprint and triggers exhaustion at zero', () => {
  const ctrl = new StaminaController();
  let exhaustedTriggered = false;
  for (let i = 0; i < 600; i++) {
    const res = ctrl.step({ wantsSprint: true, isMoving: true, dt: 1 / 60 });
    if (res.justExhausted) {
      exhaustedTriggered = true;
      break;
    }
  }
  assert.equal(exhaustedTriggered, true);
  assert.equal(ctrl.isExhausted(), true);
  assert.equal(ctrl.getRatio(), 0);

  // While exhausted, sprint intent must be gated off until threshold recovery
  const blocked = ctrl.step({ wantsSprint: true, isMoving: true, dt: 0.05 });
  assert.equal(blocked.canSprint, false);
});

test('StaminaController regenerates faster when standing still and clears exhaustion at threshold', () => {
  const ctrl = new StaminaController();
  ctrl.consumeBurst(100);
  assert.equal(ctrl.isExhausted(), true);

  // Wait out recovery delay + partial regen
  for (let i = 0; i < 90; i++) {
    ctrl.step({ wantsSprint: false, isMoving: false, dt: 1 / 60 });
  }
  assert.equal(ctrl.isExhausted(), false);
  assert.ok(ctrl.getValue() >= DEFAULT_STAMINA_CONFIG.exhaustedClearThreshold);
});

test('StaminaController burst costs for melee and jump reduce stamina predictably', () => {
  const ctrl = new StaminaController();
  ctrl.consumeMelee();
  assert.equal(ctrl.getValue(), 100 - DEFAULT_STAMINA_CONFIG.meleeCost);
  ctrl.consumeJump();
  assert.equal(ctrl.getValue(), 100 - DEFAULT_STAMINA_CONFIG.meleeCost - DEFAULT_STAMINA_CONFIG.jumpCost);
  ctrl.reset();
  assert.equal(ctrl.getValue(), 100);
  assert.equal(ctrl.isExhausted(), false);
});
