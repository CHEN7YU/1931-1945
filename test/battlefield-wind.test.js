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
  assert.deepEqual(pressure.budget, { leaves: 0, dust: 7, grit: 1 });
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

test('fallen leaves move with the gust near the ground and fade before reaching the camera', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.7;
  const wind = createBattlefieldWind(scene, () => 0);
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), scale = new THREE.Vector3();
  wind.update(camera, 0);
  wind.update(camera, 4.68);
  wind.leaves.getMatrixAt(0, matrix);
  const peakX = position.setFromMatrixPosition(matrix).x;
  const gustDustOpacity = wind.dust.material.opacity;
  wind.update(camera, 8);
  wind.leaves.getMatrixAt(0, matrix);
  position.setFromMatrixPosition(matrix);
  assert.ok(position.x > peakX, 'the leaf continues downwind as the gust subsides');
  for (let index = 0; index < wind.leaves.count; index++) {
    wind.leaves.getMatrixAt(index, matrix);
    const leaf = new THREE.Vector3().setFromMatrixPosition(matrix);
    assert.ok(leaf.y >= .009 && leaf.y < .49, 'leaves roll or briefly lift near the ground');
  }
  const heights = [];
  for (let time = 8; time <= 20; time += .1) {
    wind.update(camera, time);
    wind.leaves.getMatrixAt(0, matrix);
    heights.push(new THREE.Vector3().setFromMatrixPosition(matrix).y);
  }
  const highest = heights.indexOf(Math.max(...heights));
  assert.ok(heights[highest] > .1 && heights.slice(highest + 1).some(height => height < .011),
    'a lifted leaf descends and settles on the ground');
  assert.ok(gustDustOpacity > wind.dust.material.opacity, 'gusts strengthen the ground-level dust');
  const { data: texture, width, height } = wind.dust.material.map.image;
  assert.equal(texture[3], 0);
  assert.ok(texture[(Math.floor(height / 2) * width + Math.floor(width / 2)) * 4 + 3] > 200,
    'dust has a soft edge and a visible center');
  wind.leaves.getMatrixAt(0, matrix);
  position.setFromMatrixPosition(matrix);
  camera.position.set(position.x, 1.7, position.z);
  wind.update(camera, 20);
  wind.leaves.getMatrixAt(0, matrix);
  scale.setFromMatrixScale(matrix);
  assert.ok(scale.length() < .001, 'a leaf cannot become a large foreground overlay');
  const colors = wind.leaves.geometry.getAttribute('color');
  assert.notEqual(colors.getX(0), colors.getX(1), 'the folded leaf has a shaded center');
  wind.dispose();
});

test('ground dust faces the viewer from every direction and keeps drifting as a gust fades', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.7;
  const wind = createBattlefieldWind(scene, () => 0);
  const matrix = new THREE.Matrix4(), normal = new THREE.Vector3(), position = new THREE.Vector3();
  wind.update(camera, 0);
  wind.update(camera, 4.68);
  wind.dust.getMatrixAt(4, matrix);
  const peakX = position.setFromMatrixPosition(matrix).x;
  wind.update(camera, 8);
  wind.dust.getMatrixAt(4, matrix);
  assert.ok(position.setFromMatrixPosition(matrix).x > peakX, 'dust does not jump backwards when the gust weakens');
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    camera.lookAt(x, 1.7, z);
    camera.updateMatrixWorld(true);
    wind.update(camera, 8, { preset: 'low' });
    wind.dust.getMatrixAt(4, matrix);
    normal.set(0, 0, 1).transformDirection(matrix);
    assert.ok(Math.abs(normal.dot(new THREE.Vector3(x, 0, z))) > .99,
      `dust must not turn edge-on when looking toward ${x}, ${z}`);
  }
  wind.dispose();
});

test('dust and grit appear only during occasional gusts, with quiet intervals', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.7;
  const wind = createBattlefieldWind(scene, () => 0);
  const bursts = [];
  let started = null;
  for (let time = 0; time <= 156; time += .25) {
    wind.update(camera, time, { preset: 'low', automaticLevel: 2 });
    assert.equal(wind.dust.visible, wind.grit.visible, 'dust and grit share the same gust');
    assert.equal(wind.leaves.visible, true, 'quiet intervals retain the existing leaves');
    if (wind.dust.visible && started === null) started = time;
    if (!wind.dust.visible && started !== null) {
      bursts.push({ start: started, duration: time - started });
      started = null;
    }
  }
  assert.equal(bursts.length, 3);
  assert.ok(bursts.every(burst => burst.duration >= 6 && burst.duration <= 8),
    'each dust burst lasts only a few seconds');
  assert.ok(bursts.slice(1).every((burst, index) => burst.start - bursts[index].start >= 50),
    'successive bursts are separated by a long quiet interval');
  wind.update(camera, 4.68);
  assert.ok(wind.dust.material.opacity > .5, 'the occasional peak remains visible');
  wind.update(camera, 30.68);
  assert.equal(wind.dust.visible, false, 'the intervening gust does not produce dust');
  assert.equal(wind.grit.visible, false);
  wind.update(camera, 56.68);
  assert.ok(wind.dust.visible && wind.grit.visible, 'the effect returns for a later gust');
  wind.dispose();
});

test('grit still skips along the ground in reduced quality rather than disappearing', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.7;
  const wind = createBattlefieldWind(scene, () => 0, { lowMemory: true });
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), heights = [];
  let firstX, lastX;
  for (let time = 2; time <= 7; time += .05) {
    wind.update(camera, time, { automaticLevel: 2 });
    assert.equal(wind.grit.count, 2);
    wind.grit.getMatrixAt(0, matrix);
    position.setFromMatrixPosition(matrix);
    firstX ??= position.x;
    lastX = position.x;
    heights.push(position.y);
  }
  assert.ok(lastX > firstX, 'grit travels downwind through the gust');
  assert.ok(Math.max(...heights) - Math.min(...heights) > .1 && Math.max(...heights) < .3,
    'grit hops briefly instead of hovering high above the ground');
  wind.dispose();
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
