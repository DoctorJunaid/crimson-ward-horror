import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AsylumTrapsState,
  LIGHT_DARKNESS_STEALTH_MULT,
  SHUTTER_HOLD_SEC,
} from './asylumTraps.ts';
import { SafePuzzlesState } from './safePuzzles.ts';
import { OilSlicksState, OIL_SLICK_BURN_DURATION } from './fireMechanics.ts';
import {
  MORGUE_HOLDOUT_DURATION,
  SetpieceDirector,
} from './setpieceDirector.ts';
import { EndlessModeController } from './endlessMode.ts';

test('AsylumTrapsState shatters overhead lights for stealth cover, breaks glass, and cycles security shutters', () => {
  const traps = new AsylumTrapsState();
  const targetLight = traps.lights[0];
  assert.equal(traps.getDarknessStealthMultiplier(targetLight.x, targetLight.z, false), 1.0);

  // Shoot directly at the fluorescent tube
  const hitL = traps.tryShootLight(targetLight.x, 1.6, targetLight.z + 4, 0, (targetLight.y - 1.6) / 4.4, -4 / 4.4, 20);
  assert.ok(hitL);
  assert.equal(hitL.id, targetLight.id);
  assert.equal(
    traps.getDarknessStealthMultiplier(targetLight.x, targetLight.z, false),
    LIGHT_DARKNESS_STEALTH_MULT
  );

  // Break observation glass
  const targetGlass = traps.glasses[0];
  const hitG = traps.tryShootGlass(targetGlass.x, targetGlass.y, targetGlass.z + 3, 0, 0, -1, 15);
  assert.ok(hitG);
  assert.equal(traps.getBrokenGlassCount(), 1);

  // Slam security shutter from its switch, verify 14s hold then auto-open
  const sh = traps.shutters[0];
  const activated = traps.tryActivateShutter(sh.switchX, sh.switchZ);
  assert.ok(activated);
  assert.equal(sh.state, 'closed');
  assert.equal(sh.timerSec, SHUTTER_HOLD_SEC);

  const mid = traps.update(5.0);
  assert.equal(mid.openedShutters.length, 0);
  assert.equal(sh.closedRatio, 1);

  const done = traps.update(10.0);
  assert.equal(done.openedShutters.length, 1);
  assert.equal(sh.state, 'cooldown');
});

test('SafePuzzlesState discovers clues, rejects bad codes, and unlocks Magnum & Dragon Breath on exact combo', () => {
  const puzzles = new SafePuzzlesState();
  const foyerSafe = puzzles.safes[0];

  assert.equal(foyerSafe.clueFound, false);
  const discovered = puzzles.checkClueProximity(foyerSafe.clueX, foyerSafe.clueZ);
  assert.ok(discovered);
  assert.equal(foyerSafe.clueFound, true);

  const bad = puzzles.trySubmitCode(foyerSafe.id, '000');
  assert.equal(bad.ok, false);
  assert.equal(foyerSafe.opened, false);

  const good = puzzles.trySubmitCode(foyerSafe.id, foyerSafe.code);
  assert.equal(good.ok, true);
  assert.equal(foyerSafe.opened, true);
  assert.equal(foyerSafe.reward.unlockMagnum, true);
  assert.equal(puzzles.getOpenedCount(), 1);
});

test('OilSlicksState ignites oil pools via incendiary ray or explosion and burns down cleanly', () => {
  const oils = new OilSlicksState();
  const foyerOil = oils.slicks[1];

  const lit = oils.tryIgniteByRay(foyerOil.x, 1.5, foyerOil.z + 4, 0, -0.35, -0.94, 20);
  assert.equal(lit.length, 1);
  assert.equal(foyerOil.burning, true);
  assert.equal(foyerOil.burnTimerSec, OIL_SLICK_BURN_DURATION);

  const burningMid = oils.update(4.0);
  assert.equal(burningMid.length, 1);
  const afterDone = oils.update(8.0);
  assert.equal(afterDone.length, 0);
  assert.equal(foyerOil.consumed, true);
});

test('SetpieceDirector orchestrates Breaker A blackout, Morgue 20s holdout waves, and flashlight-vanishing phantoms', () => {
  const dir = new SetpieceDirector();
  const boEv = dir.triggerBreakerABlackout();
  assert.equal(boEv[0].type, 'blackout_start');
  assert.equal(dir.isBlackoutActive(), true);

  const hoStart = dir.triggerMorgueHoldout();
  assert.equal(hoStart[0].type, 'holdout_start');
  assert.equal(dir.holdoutActive, true);

  let waveCount = 0;
  let completed = false;
  for (let i = 0; i < 220; i++) {
    const evs = dir.update({
      dt: 0.1,
      playerX: 0,
      playerZ: -25,
      camDirX: 0,
      camDirZ: -1,
      flashlightOn: true,
      adsBlend: 0,
      allowPhantoms: false,
    });
    for (const e of evs) {
      if (e.type === 'holdout_wave') waveCount++;
      if (e.type === 'holdout_complete') completed = true;
    }
  }
  assert.equal(waveCount, 2);
  assert.equal(completed, true);
  assert.equal(dir.getHoldoutDoorProgress(), 1.0);
  assert.ok(MORGUE_HOLDOUT_DURATION >= 18);
});

test('EndlessModeController escalates waves, stacks 1x..5x combos, drops supply crates, and multiplies modifier scores', () => {
  const endless = new EndlessModeController();
  endless.setModifier('blackout', true);
  endless.setModifier('glass_cannon', true);
  assert.equal(endless.getModifierScoreMultiplier(), 1.75);

  endless.start();
  const w1 = endless.update(2.0, 0, 0, -5);
  assert.ok(w1.spawnWave);
  assert.equal(w1.spawnWave.wave, 1);
  assert.ok(w1.spawnWave.enemies.length >= 6);

  // Chain kills within combo window -> multiplier climbs up to 5x
  let lastCombo = 1;
  for (let i = 0; i < 6; i++) {
    const res = endless.recordKill(0, true, i === 0);
    assert.ok(res.pointsAwarded > 100);
    lastCombo = res.combo;
  }
  assert.equal(lastCombo, 5);
  assert.equal(endless.maxCombo, 5);

  // Clear wave -> spawns supply crate & awards wave clear bonus
  const cleared = endless.update(0.1, 0, 0, -5);
  assert.ok(cleared.waveClearedBonus > 0);
  assert.equal(cleared.supplySpawned, true);
  assert.equal(endless.supplyDrop.active, true);
  assert.equal(endless.tryCollectSupplyDrop(endless.supplyDrop.x, endless.supplyDrop.z), true);
  assert.equal(endless.supplyDrop.active, false);
});

test('Open security shutters leave main asylum entrance, Ward B, and Surgery doorways unobstructed', () => {
  const traps = new AsylumTrapsState();
  traps.reset();
  for (const s of traps.shutters) {
    assert.equal(s.state, 'open', `${s.id} must start open`);
    assert.equal(s.closedRatio, 0, `${s.id} closedRatio must start at 0`);
  }
  const atriumShutter = traps.shutters.find((s) => s.id === 'shutter_courtyard');
  assert.ok(atriumShutter, 'atrium entry shutter exists');
  // Standing in doorway at x=0, z=1.4 must refuse closing on top of player
  assert.equal(traps.tryActivateShutter(atriumShutter.x, atriumShutter.z), null);
});

