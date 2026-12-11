import test from 'node:test';
import assert from 'node:assert/strict';
import { ZombieAnimatorState } from './zombieAnimatorState.ts';

test('ZombieAnimatorState transitions smoothly across idle, walk, and run by sim speed', () => {
  const anim = new ZombieAnimatorState(0);

  // Idle at low speed
  const idleOut = anim.step(0.05, 0.05, true, false);
  assert.equal(idleOut.phase, 'idle');
  assert.equal(idleOut.baseClip, 'idle');

  // Walk at moderate speed
  const walkOut = anim.step(0.05, 1.38, true, false);
  assert.equal(walkOut.phase, 'walk');
  assert.equal(walkOut.baseClip, 'walk');
  assert.ok(walkOut.transition && walkOut.transition.clip === 'walk');
  assert.ok(Math.abs(walkOut.baseTimeScale - 1.0) < 0.05);

  // Run at sprint speed
  const runOut = anim.step(0.05, 3.0, true, false);
  assert.equal(runOut.phase, 'run');
  assert.equal(runOut.baseClip, 'run');
  assert.ok(runOut.transition && runOut.transition.clip === 'run');
  assert.ok(Math.abs(runOut.baseTimeScale - 1.0) < 0.05);
});

test('ZombieAnimatorState triggers attack windup clips and returns to locomotion', () => {
  const stalker = new ZombieAnimatorState(1);
  const tr = stalker.onAttackStart();
  assert.ok(tr);
  assert.equal(tr.clip, 'neck_bite');
  assert.equal(tr.loop, false);

  // Mid-attack remains in attack phase
  const during = stalker.step(0.08, 2.8, true, false);
  assert.equal(during.phase, 'attack');
  assert.equal(during.baseClip, 'neck_bite');

  // After attack timer elapses, resumes locomotion
  let after = during;
  for (let i = 0; i < 12; i++) {
    after = stalker.step(0.08, 2.8, true, false);
  }
  assert.equal(after.phase, 'run');
  assert.equal(after.baseClip, 'run');
});

test('ZombieAnimatorState stacks additive BotHit flinch by hit zone and direction', () => {
  const anim = new ZombieAnimatorState(0);
  // Zombie facing +Z (yaw = 0), shot from front (hitDir = (0, -1)) in head (zone 2)
  const hit1 = anim.onHit(2, 0, -1, 0, 1.0);
  assert.ok(hit1);
  assert.ok(hit1.weight >= 0.45);
  assert.ok(hit1.headPitchKick < 0, 'frontal headshot whips head backward');

  const hit2 = anim.onHit(2, 0.6, -0.8, 0, 1.0);
  assert.ok(hit2);
  assert.ok(hit2.weight >= hit1.weight, 'rapid hits stack additive flinch weight');
  assert.ok(hit2.weight <= 0.98, 'stacked additive weight clamps safely');

  // Flinch decays back to 0 over time
  let out = anim.step(0.05, 0.5, true, false);
  const initialWeight = out.additiveHitWeight;
  for (let i = 0; i < 25; i++) {
    out = anim.step(0.05, 0.5, true, false);
  }
  assert.ok(out.additiveHitWeight < initialWeight);
  assert.equal(out.additiveHitWeight, 0);
});

test('ZombieAnimatorState handles BotCrippled crawl transition and directional BotKilled clips', () => {
  const anim = new ZombieAnimatorState(0);
  const crippleTr = anim.onCrippled();
  assert.ok(crippleTr);
  assert.equal(crippleTr.clip, 'crawl');
  assert.equal(crippleTr.loop, true);

  const crawlOut = anim.step(0.05, 0.85, true, true);
  assert.equal(crawlOut.phase, 'crawl');
  assert.equal(crawlOut.baseClip, 'crawl');

  const fastCrawl = anim.step(0.05, 1.4, true, true);
  assert.equal(fastCrawl.baseClip, 'running_crawl');

  // Crippled kill chooses dying fold-down clip
  const killCrippled = anim.onKilled(2, 0, -1, 0);
  assert.equal(killCrippled.clip, 'dying');
  assert.equal(killCrippled.clampWhenFinished, true);

  // Standing frontal body kill throws corpse backward (`death`)
  const upright = new ZombieAnimatorState(0);
  const killFrontal = upright.onKilled(1, 0, -1, 0);
  assert.equal(killFrontal.clip, 'death');
  assert.equal(killFrontal.loop, false);
  assert.equal(killFrontal.clampWhenFinished, true);

  // Advances to settled `dead` phase after clip finishes
  let deadOut = upright.step(0.1, 0, false, false);
  for (let i = 0; i < 30; i++) {
    deadOut = upright.step(0.1, 0, false, false);
  }
  assert.equal(deadOut.phase, 'dead');

  // Resetting brings zombie back to idle
  const revived = upright.step(0.05, 0, true, false);
  assert.equal(revived.phase, 'idle');
  assert.equal(revived.baseClip, 'idle');
});
