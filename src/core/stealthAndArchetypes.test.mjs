import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EnemyKind,
  computeStalkerWeaveDir,
  getEnemyArchetype,
  shouldBruteStartCharge,
  shouldHowlerStartShriek,
} from './enemyArchetypes.ts';
import {
  computePlayerNoiseRadius,
  computePlayerSightRange,
  deriveStealthEyeState,
  evaluateBotDetection,
  findStealthTakedownTarget,
} from './stealthSystem.ts';

test('all 4 infected archetypes have distinct combat roles, stats, and stealth rules', () => {
  const shambler = getEnemyArchetype(EnemyKind.Shambler);
  const stalker = getEnemyArchetype(EnemyKind.Stalker);
  const brute = getEnemyArchetype(EnemyKind.Brute);
  const howler = getEnemyArchetype(EnemyKind.Howler);

  assert.equal(shambler.name, 'SHAMBLER');
  assert.equal(stalker.name, 'STALKER');
  assert.equal(brute.name, 'BRUTE');
  assert.equal(howler.name, 'HOWLER');

  assert.ok(stalker.chaseSpeed > shambler.chaseSpeed, 'Stalker must outrun Shambler');
  assert.ok(brute.maxHp > shambler.maxHp * 2, 'Brute must be heavily armored');
  assert.ok(howler.packAlertRadius >= 30, 'Howler must alert entire wings');
  assert.equal(brute.stealthOneShot, false, 'Brute cannot be one-shot killed from behind');
  assert.equal(howler.stealthOneShot, true, 'Howler can be silently eliminated before shrieking');
});

test('crouching behind an enemy with flashlight off avoids detection while frontal flashlight alerts', () => {
  // Enemy at (0, 0) facing +Z (yaw = 0)
  const bot = {
    id: 1,
    kind: EnemyKind.Howler,
    x: 0,
    z: 0,
    yaw: 0,
    alive: true,
    alerted: false,
    suspicion: 0,
  };

  // Player crouched 2.0m BEHIND the enemy (z = -2.0), moving slowly, flashlight OFF
  const behindPlayer = {
    x: 0,
    z: -2.0,
    yaw: Math.PI,
    speed: 1.5,
    crouchBlend: 1,
    sprintBlend: 0,
    flashlightOn: false,
  };
  const behindRes = evaluateBotDetection(bot, behindPlayer, true, false, 0.25);
  assert.equal(behindRes.suspicion, 0, 'silent crouch behind enemy back must build zero suspicion');
  assert.equal(behindRes.alerted, false);

  // Flashlight OFF + crouch slashes sight range dramatically compared to standing + flashlight ON
  const darkCrouchSight = computePlayerSightRange(1, false, false);
  const litStandSight = computePlayerSightRange(0, true, false);
  assert.ok(darkCrouchSight < litStandSight * 0.35, 'dark crouch must dramatically reduce enemy sight range');

  // Standing in front (z = +5.0) with flashlight ON rapidly alerts the enemy
  const frontPlayer = {
    x: 0,
    z: 5.0,
    yaw: 0,
    speed: 3.0,
    crouchBlend: 0,
    sprintBlend: 0,
    flashlightOn: true,
  };
  let cur = { ...bot };
  for (let i = 0; i < 6; i++) {
    const u = evaluateBotDetection(cur, frontPlayer, true, false, 0.1);
    cur = { ...cur, suspicion: u.suspicion, alerted: u.alerted };
  }
  assert.equal(cur.alerted, true, 'frontal exposure at 5m standing must alert enemy');
  assert.equal(deriveStealthEyeState(true, 1), 'spotted');
  assert.equal(deriveStealthEyeState(false, 0.4), 'caution');
  assert.equal(deriveStealthEyeState(false, 0.0), 'hidden');
});

test('crouch movement is quiet while sprinting produces large corridor noise footprint', () => {
  const crouchR = computePlayerNoiseRadius(1.8, 1, 0, false);
  const walkR = computePlayerNoiseRadius(3.2, 0, 0, false);
  const sprintR = computePlayerNoiseRadius(5.5, 0, 1, false);
  assert.ok(crouchR < 2.0, `crouch noise radius should be tiny, got ${crouchR}`);
  assert.ok(walkR > crouchR * 3, 'normal walk should be much louder than crouching');
  assert.ok(sprintR > walkR * 1.8, 'sprinting should echo far down corridors');
});

test('silent stealth takedown targets unaware enemies from behind and rejects frontal or alerted bots', () => {
  // Enemy at (0, -21.0) facing +Z (yaw = 0)
  const howler = {
    id: 7,
    kind: EnemyKind.Howler,
    x: 0,
    z: -21.0,
    yaw: 0,
    alive: true,
    alerted: false,
    suspicion: 0,
  };
  // Player directly behind at (0, -22.6) facing +Z (player yaw = PI => forward (0, +1))
  const rearPlayer = {
    x: 0,
    z: -22.6,
    yaw: Math.PI,
    speed: 0,
    crouchBlend: 1,
    sprintBlend: 0,
    flashlightOn: false,
  };

  const cand = findStealthTakedownTarget(rearPlayer, [howler], () => true);
  assert.ok(cand, 'expected valid stealth takedown candidate behind unaware Howler');
  assert.equal(cand.botId, 7);
  assert.equal(cand.archetypeName, 'HOWLER');
  assert.equal(cand.isOneShot, true);

  // Alerted enemy cannot be stealth-takedowned
  assert.equal(
    findStealthTakedownTarget(rearPlayer, [{ ...howler, alerted: true }], () => true),
    null,
    'alerted enemies must not be eligible for stealth takedown'
  );

  // Player standing straight in front of enemy's face (z = -19.4 facing -Z) cannot backstab
  const frontPlayer = { ...rearPlayer, z: -19.4, yaw: 0 };
  assert.equal(
    findStealthTakedownTarget(frontPlayer, [howler], () => true),
    null,
    'frontal approach must not trigger rear stealth takedown'
  );

  // Brute rear approach yields heavy ambush strike (non-one-shot)
  const bruteCand = findStealthTakedownTarget(
    rearPlayer,
    [{ ...howler, kind: EnemyKind.Brute }],
    () => true
  );
  assert.ok(bruteCand);
  assert.equal(bruteCand.isOneShot, false);
  assert.equal(bruteCand.damage, 140);
});

test('Stalker weave, Brute bull-rush trigger, and Howler shriek trigger behave per archetype spec', () => {
  const straight = computeStalkerWeaveDir(0, -1, 8.0, 0.35, 1, false);
  assert.ok(Math.abs(straight.x) > 0.08, 'healthy Stalker at 8m should weave laterally');
  const crippled = computeStalkerWeaveDir(0, -1, 8.0, 0.35, 1, true);
  assert.equal(crippled.x, 0, 'crippled Stalker must not weave');

  assert.equal(shouldBruteStartCharge(9.0, true, 0, false), true);
  assert.equal(shouldBruteStartCharge(9.0, true, 0, true), false, 'crippled Brute cannot charge');
  assert.equal(shouldBruteStartCharge(2.0, true, 0, false), false, 'too close for bull-rush');
  assert.equal(shouldBruteStartCharge(9.0, false, 0, false), false, 'requires clear line of sight');

  assert.equal(shouldHowlerStartShriek(11.0, true, 0), true);
  assert.equal(shouldHowlerStartShriek(11.0, true, 3.5), false, 'respects shriek cooldown');
  assert.equal(shouldHowlerStartShriek(25.0, true, 0), false, 'out of shriek range');
});
