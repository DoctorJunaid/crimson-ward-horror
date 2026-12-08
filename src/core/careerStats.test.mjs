import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBestTime,
  getDefaultCareerStats,
  loadCareerStats,
  recordSoloRun,
} from './careerStatsCore.mjs';

test('loadCareerStats falls back safely in non-browser environment', () => {
  assert.deepEqual(loadCareerStats(), getDefaultCareerStats());
});

test('recordSoloRun updates kills, clears, bestSoloClearSec, and bestStreak', () => {
  const s0 = getDefaultCareerStats();
  const s1 = recordSoloRun(s0, {
    cleared: true,
    kills: 20,
    headshots: 7,
    breaches: 4,
    elapsedSec: 52.4,
    maxStreak: 6,
  });
  assert.equal(s1.totalKills, 20);
  assert.equal(s1.totalHeadshots, 7);
  assert.equal(s1.totalBreaches, 4);
  assert.equal(s1.soloClears, 1);
  assert.equal(s1.bestSoloClearSec, 52.4);
  assert.equal(s1.bestStreak, 6);

  const s2 = recordSoloRun(s1, {
    cleared: true,
    kills: 20,
    headshots: 5,
    breaches: 2,
    elapsedSec: 68.9,
    maxStreak: 4,
  });
  assert.equal(s2.bestSoloClearSec, 52.4);
  assert.equal(s2.soloClears, 2);

  const s3 = recordSoloRun(s2, {
    cleared: true,
    kills: 20,
    headshots: 9,
    breaches: 3,
    elapsedSec: 39.2,
    maxStreak: 9,
  });
  assert.equal(s3.bestSoloClearSec, 39.2);
  assert.equal(s3.bestStreak, 9);
});

test('formatBestTime formats seconds cleanly and handles null', () => {
  assert.equal(formatBestTime(null), '--:--');
  assert.equal(formatBestTime(0), '--:--');
  assert.equal(formatBestTime(9.44), '00:09.4');
  assert.equal(formatBestTime(72.3), '01:12.3');
});
