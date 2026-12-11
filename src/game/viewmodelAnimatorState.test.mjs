import test from 'node:test';
import assert from 'node:assert/strict';
import { ViewmodelAnimatorState } from './viewmodelAnimatorState.ts';

test('ViewmodelAnimatorState plays Draw on equip and settles to ready', () => {
  const vm = new ViewmodelAnimatorState();
  const cmd = vm.onInitialEquip(0);
  assert.equal(cmd.clip, 'Draw');
  assert.equal(vm.mode, 'draw');
  assert.equal(vm.activeKind, 0);

  for (let i = 0; i < 12; i++) {
    vm.step(0.08, false);
  }
  assert.equal(vm.mode, 'ready');
});

test('ViewmodelAnimatorState distinguishes tactical Reload vs Reload_Empty', () => {
  const vm = new ViewmodelAnimatorState();
  const tac = vm.onReload(false, 2.0);
  assert.equal(tac.clip, 'Reload');
  assert.equal(vm.mode, 'reload');

  const empty = vm.onReload(true, 2.4);
  assert.equal(empty.clip, 'Reload_Empty');
  assert.equal(vm.mode, 'reload');

  // Remains in reload while sim reports reloading
  for (let i = 0; i < 35; i++) {
    vm.step(0.08, true);
  }
  assert.equal(vm.mode, 'reload');

  // Exits reload once sim clears reloading flag
  vm.step(0.08, false);
  assert.equal(vm.mode, 'ready');
});

test('ViewmodelAnimatorState sequences Holster -> swap weapon visual -> Draw cleanly', () => {
  const vm = new ViewmodelAnimatorState();
  vm.onInitialEquip(0);

  // Switching to same weapon is a no-op
  assert.equal(vm.onWeaponSwitch(0), null);

  // Switching to Makarov (slot 1) plays Holster first
  const holsterCmd = vm.onWeaponSwitch(1);
  assert.ok(holsterCmd);
  assert.equal(holsterCmd.clip, 'Holster');
  assert.equal(vm.mode, 'holster');
  assert.equal(vm.activeKind, 0);
  assert.equal(vm.pendingKind, 1);

  // Step through holster until swap triggers
  let swapKind = null;
  let drawCmd = null;
  for (let i = 0; i < 6; i++) {
    const res = vm.step(0.05, false);
    if (res.swapVisualKindTo !== null) {
      swapKind = res.swapVisualKindTo;
      drawCmd = res.command;
      break;
    }
  }
  assert.equal(swapKind, 1);
  assert.ok(drawCmd && drawCmd.clip === 'Draw');
  assert.equal(vm.activeKind, 1);
  assert.equal(vm.pendingKind, null);
  assert.equal(vm.mode, 'draw');
});

test('ViewmodelAnimatorState restarts Fire clip immediately on shot events', () => {
  const vm = new ViewmodelAnimatorState();
  const fireCmd = vm.onShot(2);
  assert.equal(fireCmd.clip, 'Fire');
  assert.equal(fireCmd.restart, true);
  assert.equal(vm.activeKind, 2);
  assert.equal(vm.mode, 'fire');
});
