import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { battlefieldWindStrength, createBattlefieldWind, WIND_PARTICLE_BUDGETS } from '../src/battlefield-wind.js';

test('wind gusts are deterministic, bounded and reject invalid simulation time', () => {
  assert.equal(battlefieldWindStrength(0), .16, 'a battle opens in a light breeze');
  assert.equal(battlefieldWindStrength(26 + 4.68), battlefieldWindStrength(4.68), 'gust cadence is repeatable');
  const samples = Array.from({ length: 250 }, (_, index) => battlefieldWindStrength(index * .1));
  assert.deepEqual(samples, Array.from({ length: 250 }, (_, index) => battlefieldWindStrength(index * .1)));
  assert.ok(Math.min(...samples) >= .16);
  assert.ok(Math.max(...samples) <= 1);
  assert.ok(samples.some(value => value > .8));
  assert.throws(() => battlefieldWindStrength(-1), RangeError);
  assert.throws(() => battlefieldWindStrength(NaN), RangeError);
});

test('wind visuals stay instanced, non-colliding and reduce their budget under quality pressure', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  const wind = createBattlefieldWind(scene, () => 0);
  const full = wind.update(camera, 8);
  assert.equal(full.active, true);
  assert.deepEqual(full.budget, WIND_PARTICLE_BUDGETS.high);
  assert.equal(scene.children.length, 3);
  assert.ok([wind.leaves, wind.dust, wind.grit].every(mesh =>
    mesh.isInstancedMesh && !mesh.castShadow && !mesh.receiveShadow));
  const leafColors = wind.leaves.instanceColor.array;
  assert.ok(leafColors.some(value => value < 1), 'fallen leaves are subdued against battlefield smoke');
  for (let i = 0; i < leafColors.length; i += 3)
    assert.ok(leafColors[i] > leafColors[i + 1] && leafColors[i + 1] > leafColors[i + 2],
      'fallen leaves use dry brown rather than living green foliage');
  const low = wind.update(camera, 8, { preset: 'low' });
  assert.deepEqual(low.budget, WIND_PARTICLE_BUDGETS.low);
  const pressure = wind.update(camera, 8, { automaticLevel: 3 });
  assert.deepEqual(pressure.budget, { leaves: 0, dust: 5, grit: 0 });
  const paused = wind.update(camera, 8, { active: false });
  assert.equal(paused.active, false);
  assert.ok([wind.leaves, wind.dust, wind.grit].every(mesh => !mesh.visible));
  camera.position.y = 12;
  assert.equal(wind.update(camera, 8).active, false);
  wind.dispose();
  assert.equal(scene.children.length, 0);

  const compactScene = new THREE.Scene();
  const compact = createBattlefieldWind(compactScene, () => 0, { lowMemory: true });
  assert.equal(compact.leaves.instanceMatrix.array.length, WIND_PARTICLE_BUDGETS.low.leaves * 16);
  assert.equal(compact.dust.instanceMatrix.array.length, WIND_PARTICLE_BUDGETS.low.dust * 16);
  compact.dispose();
});

test('wind audio is a single low-pass ambience loop attached to the effects output', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.7;
  const calls = [];
  const gain = { value: 0, setTargetAtTime(...args) { calls.push(args); } };
  const node = () => ({ connect(next) { return next; }, disconnect() {},
    frequency: { value: 0 }, Q: { value: 0 }, gain });
  const source = Object.assign(node(), { start() { calls.push(['start']); }, stop() { calls.push(['stop']); } });
  const context = { state: 'running', currentTime: 0,
    createBufferSource: () => source, createBiquadFilter: node, createGain: node };
  const output = node(), buffer = {};
  const wind = createBattlefieldWind(scene, () => 0);
  wind.attachAudio(context, buffer, output);
  wind.attachAudio(context, buffer, output);
  wind.update(camera, 8, { active: false });
  wind.update(camera, 8, { active: true });
  assert.equal(calls.filter(([name]) => name === 'start').length, 1);
  assert.ok(calls.some(([gain]) => gain > .012));
  wind.dispose();
  assert.equal(calls.filter(([name]) => name === 'stop').length, 1);
});
