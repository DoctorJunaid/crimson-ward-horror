import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSurvivalDebrief } from './survivalDebrief.ts';

test('evaluateSurvivalDebrief awards S rank for strong Boss-slaying extraction', () => {
  const res = evaluateSurvivalDebrief({
    extracted: true,
    elapsedSec: 320,
    kills: 28,
    headshots: 16,
    tapesRecovered: 4,
    totalTapes: 5,
    bossDefeated: true,
    nightmareMode: false,
  });
  assert.equal(res.rank, 'S');
  assert.match(res.title, /WARDEN SLAYER/);
  assert.match(res.accuracyTag, /57% CRANIAL/);
});

test('evaluateSurvivalDebrief grants Nightmare apex title and higher score on Nightmare mode', () => {
  const base = evaluateSurvivalDebrief({
    extracted: true,
    elapsedSec: 360,
    kills: 24,
    headshots: 12,
    tapesRecovered: 3,
    totalTapes: 5,
    bossDefeated: true,
    nightmareMode: false,
  });
  const nm = evaluateSurvivalDebrief({
    extracted: true,
    elapsedSec: 360,
    kills: 24,
    headshots: 12,
    tapesRecovered: 3,
    totalTapes: 5,
    bossDefeated: true,
    nightmareMode: true,
  });
  assert.ok(nm.score > base.score);
  assert.equal(nm.rank, 'S');
  assert.equal(nm.title, 'NIGHTMARE APEX SURVIVOR');
});

test('evaluateSurvivalDebrief caps failed extractions at C or D cleanly', () => {
  const failed = evaluateSurvivalDebrief({
    extracted: false,
    elapsedSec: 180,
    kills: 6,
    headshots: 2,
    tapesRecovered: 1,
    totalTapes: 5,
    bossDefeated: false,
    nightmareMode: false,
  });
  assert.equal(failed.rank, 'D');
  assert.equal(failed.title, 'LOST TO ST. JUDE');
});
