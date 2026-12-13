import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SharedFxLight } from '../engine/fxLightPool.ts';

test('SharedFxLight arbitrates by priority (explosion > arc > oil) and resets cleanly when idle', () => {
  const scene = new THREE.Scene();
  const fx = new SharedFxLight(scene);
  assert.equal(scene.children.includes(fx.light), true);

  fx.beginFrame();
  fx.submit(10, 1, 2, 3, 0xff7426, 4.6, 12.5, 1.8);
  fx.submit(30, 5, 1, -2, 0xff9b3a, 180.0, 32.0, 1.45);
  fx.submit(20, -4, 1.5, 8, 0xffd482, 28.0, 18.0, 1.6);
  fx.commit();

  assert.equal(fx.light.intensity, 180.0);
  assert.equal(fx.light.position.x, 5);
  assert.equal(fx.light.position.z, -2);
  assert.equal(fx.light.distance, 32.0);

  // Equal priority picks brighter submission
  fx.beginFrame();
  fx.submit(20, 0, 1, 0, 0xffd482, 12.0, 18.0, 1.6);
  fx.submit(20, 9, 1, 9, 0xffd482, 26.0, 18.0, 1.6);
  fx.commit();
  assert.equal(fx.light.intensity, 26.0);
  assert.equal(fx.light.position.x, 9);

  // Empty frame zeroes intensity without extra allocations or scene churn
  fx.beginFrame();
  fx.commit();
  assert.equal(fx.light.intensity, 0);

  fx.reset();
  assert.equal(fx.light.intensity, 0);
  assert.equal(fx.light.position.y, -50);
});
