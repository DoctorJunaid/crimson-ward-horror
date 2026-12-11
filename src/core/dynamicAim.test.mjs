import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_PROFILES, getWeaponProfile } from './weaponProfiles.ts';
import { DynamicAimController, applyAimDispersion } from './dynamicAim.ts';

test('all 3 weapons have distinct firing speed, firing power, pellets, and reticle style', () => {
  const [m4, makarov, shotgun] = WEAPON_PROFILES;
  assert.notEqual(m4.rpm, makarov.rpm);
  assert.notEqual(makarov.rpm, shotgun.rpm);
  assert.notEqual(m4.rpm, shotgun.rpm);

  assert.ok(m4.rpm >= 700, 'M4A1 should have fast modern full-auto cadence');
  assert.equal(m4.fireMode, 'auto');
  assert.equal(makarov.fireMode, 'semi');
  assert.equal(shotgun.fireMode, 'pump');
  assert.ok(shotgun.rpm <= 65, 'Model 12 shotgun must be slow deliberate pump action');
  assert.ok(shotgun.pelletCount >= 8, 'Model 12 shotgun fires multi-pellet buckshot');
  assert.ok(
    shotgun.baseDamage * shotgun.pelletCount > m4.baseDamage * 4,
    'Model 12 buckshot blast has massive CQB raw stopping power'
  );
  assert.ok(
    makarov.headMult > m4.headMult,
    'Makarov rewards calm precision headshots'
  );
  assert.equal(new Set([m4.reticle, makarov.reticle, shotgun.reticle]).size, 3);
  assert.equal(getWeaponProfile(2).name, 'MODEL 12 12G');
});

test('dynamic aim bar tightens when still and spreads wider when moving or sprinting', () => {
  const aim = new DynamicAimController();
  aim.reset(0);

  // Settle standing still
  let still = aim.update({
    weaponKind: 0,
    speed: 0,
    sprintBlend: 0,
    crouchBlend: 0,
    adsBlend: 0,
    grounded: true,
    dt: 0.05,
  });
  for (let i = 0; i < 20; i++) {
    still = aim.update({
      weaponKind: 0,
      speed: 0,
      sprintBlend: 0,
      crouchBlend: 0,
      adsBlend: 0,
      grounded: true,
      dt: 0.05,
    });
  }
  assert.equal(still.isFocused, true);
  assert.equal(still.isUnsteady, false);

  // Walking expands spread
  let walk = still;
  for (let i = 0; i < 20; i++) {
    walk = aim.update({
      weaponKind: 0,
      speed: 3.85,
      sprintBlend: 0,
      crouchBlend: 0,
      adsBlend: 0,
      grounded: true,
      dt: 0.05,
    });
  }
  assert.ok(walk.spreadDeg > still.spreadDeg * 4, 'walking spreads aim bar clearly');
  assert.ok(walk.reticleGapPx > still.reticleGapPx + 6);

  // Sprinting spreads even wider
  let sprint = walk;
  for (let i = 0; i < 20; i++) {
    sprint = aim.update({
      weaponKind: 0,
      speed: 6.15,
      sprintBlend: 1,
      crouchBlend: 0,
      adsBlend: 0,
      grounded: true,
      dt: 0.05,
    });
  }
  assert.ok(sprint.spreadDeg > walk.spreadDeg * 1.8, 'sprinting flares aim bar wide');
  assert.equal(sprint.isUnsteady, true);
  assert.equal(sprint.isFocused, false);

  // Stopping settles back into tight easy-to-aim focus
  let settled = sprint;
  for (let i = 0; i < 40; i++) {
    settled = aim.update({
      weaponKind: 0,
      speed: 0,
      sprintBlend: 0,
      crouchBlend: 0,
      adsBlend: 0,
      grounded: true,
      dt: 0.05,
    });
  }
  assert.equal(settled.isFocused, true);
  assert.ok(settled.spreadDeg < still.spreadDeg + 0.1);
});

test('shotgun has wide buckshot ring and flares heavily after blast before recovering', () => {
  const aim = new DynamicAimController();
  aim.reset(2);

  let ready = aim.update({
    weaponKind: 2,
    speed: 0,
    sprintBlend: 0,
    crouchBlend: 0,
    adsBlend: 0,
    grounded: true,
    dt: 0.05,
  });
  assert.equal(ready.reticle, 'shotgun');
  assert.ok(ready.reticleGapPx >= 20, 'shotgun ring starts wide for buckshot pattern');

  aim.onShot(2);
  const kicked = aim.update({
    weaponKind: 2,
    speed: 0,
    sprintBlend: 0,
    crouchBlend: 0,
    adsBlend: 0,
    grounded: true,
    dt: 0.016,
  });
  assert.ok(kicked.reticleGapPx > ready.reticleGapPx + 8, 'shotgun ring flares on fire');

  let recovered = kicked;
  for (let i = 0; i < 30; i++) {
    recovered = aim.update({
      weaponKind: 2,
      speed: 0,
      sprintBlend: 0,
      crouchBlend: 0,
      adsBlend: 0,
      grounded: true,
      dt: 0.05,
    });
  }
  assert.ok(recovered.reticleGapPx < kicked.reticleGapPx - 8);
});

test('applyAimDispersion stays strictly inside cone half-angle', () => {
  const spreadRad = (3.5 * Math.PI) / 180;
  for (let seed = 1; seed <= 25; seed++) {
    const ray = applyAimDispersion(0, 0, -1, spreadRad, seed);
    const len = Math.hypot(ray.dx, ray.dy, ray.dz);
    assert.ok(Math.abs(len - 1) < 1e-5);
    const cosAng = -ray.dz;
    const ang = Math.acos(Math.max(-1, Math.min(1, cosAng)));
    assert.ok(ang <= spreadRad + 1e-4, `ray angle ${ang} exceeded spread ${spreadRad}`);
  }
});
