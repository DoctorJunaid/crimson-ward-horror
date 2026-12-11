import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTRACTION_DURATION_NIGHTMARE_SEC,
  EXTRACTION_DURATION_SURVIVAL_SEC,
  ScareDirector,
  formatExtractionCountdown,
  pickAmbushSpawnPoints,
} from './scareDirector.ts';
import { ASYLUM_NAV_NODES } from './zombieNavigation.ts';

test('Breaker A/B triggers wing blackout, EMI sputter, and hallway flank ambush wave', () => {
  const dir = new ScareDirector();
  const cmds = dir.onBreakerActivated('A', 49.0, -2.0, false);

  assert.ok(cmds.some((c) => c.type === 'blackout' && c.reason === 'breaker' && c.durationSec >= 2.5));
  assert.ok(cmds.some((c) => c.type === 'flashlight_sputter'));
  const wave = cmds.find((c) => c.type === 'ambush_wave');
  assert.ok(wave && wave.type === 'ambush_wave');
  assert.ok(wave.kinds.length >= 3);
  assert.equal(dir.extractionActive, false);
});

test('Breaker C activates Containment Lockdown countdown, klaxon, and vanguard pursuit', () => {
  const dir = new ScareDirector();
  const cmds = dir.onBreakerActivated('C', 0, -67.5, false);

  assert.equal(dir.extractionActive, true);
  assert.equal(dir.extractionRemainingSec, EXTRACTION_DURATION_SURVIVAL_SEC);
  assert.ok(cmds.some((c) => c.type === 'blackout' && c.reason === 'breaker'));
  assert.ok(cmds.some((c) => c.type === 'klaxon_pulse'));
  const wave = cmds.find((c) => c.type === 'ambush_wave');
  assert.ok(wave && wave.type === 'ambush_wave');
  assert.ok(wave.kinds.includes(2), 'Vanguard wave should include a Brute');

  const nmDir = new ScareDirector();
  nmDir.onBreakerActivated('C', 0, -67.5, true);
  assert.equal(nmDir.extractionRemainingSec, EXTRACTION_DURATION_NIGHTMARE_SEC);
});

test('Extraction countdown ticks down, spawns timed pursuit waves, and fails at 0:00', () => {
  const dir = new ScareDirector();
  dir.onBreakerActivated('C', 0, -67.5, false);

  let klaxons = 0;
  let pursuitWaves = 0;
  let failed = false;

  // Simulate 96 seconds in 0.2s steps
  for (let i = 0; i < 480; i++) {
    const cmds = dir.update({
      dt: 0.2,
      playerHp: 85,
      flashlightBattery: 70,
      flashlightOn: true,
      indoors: true,
      stealthState: 2,
      nearestThreatDist: 12,
      playerX: 0,
      playerZ: -40,
      isNightmare: false,
      extracted: false,
    });
    for (const c of cmds) {
      if (c.type === 'klaxon_pulse') klaxons++;
      if (c.type === 'ambush_wave') pursuitWaves++;
      if (c.type === 'extraction_failed') failed = true;
    }
  }

  assert.ok(klaxons >= 10, `Expected periodic klaxons, got ${klaxons}`);
  assert.ok(pursuitWaves >= 4, `Expected timed pursuit waves, got ${pursuitWaves}`);
  assert.equal(failed, true);
  assert.equal(dir.extractionExpired, true);
  assert.equal(dir.extractionRemainingSec, 0);
});

test('Ambient micro-scares respect cooldown gating and never spam every frame', () => {
  const dir = new ScareDirector();
  let scareCount = 0;

  // Simulate 45 seconds indoors in quiet stealth exploration
  for (let i = 0; i < 225; i++) {
    const cmds = dir.update({
      dt: 0.2,
      playerHp: 60,
      flashlightBattery: 50,
      flashlightOn: true,
      indoors: true,
      stealthState: 0,
      nearestThreatDist: 18,
      playerX: 25,
      playerZ: -12,
      isNightmare: false,
      extracted: false,
    });
    if (cmds.length > 0) scareCount++;
  }

  assert.ok(scareCount >= 1 && scareCount <= 3, `Expected 1..3 spaced scares in 45s, got ${scareCount}`);
});

test('pickAmbushSpawnPoints selects nav-clear nodes at safe ambush distance biased along escape route', () => {
  // Player at North Genyard (-67.5) fleeing South toward Extraction Gate (+72.5)
  const pts = pickAmbushSpawnPoints(0, -65.5, 0, 72.5, ASYLUM_NAV_NODES, 3);
  assert.equal(pts.length, 3);
  for (const p of pts) {
    const dist = Math.hypot(p.x - 0, p.z - -65.5);
    assert.ok(dist >= 12.9, `Spawn ${p.name} too close (${dist.toFixed(1)}m)`);
    assert.ok(p.z > -65.5, `Spawn ${p.name} should be south along escape path`);
  }
});

test('formatExtractionCountdown renders crisp MM:SS.d tabular strings', () => {
  assert.equal(formatExtractionCountdown(95.0), '01:35.0');
  assert.equal(formatExtractionCountdown(19.48), '00:19.4');
  assert.equal(formatExtractionCountdown(-2), '00:00.0');
});
