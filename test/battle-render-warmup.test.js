import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';
import { warmBattleRendering } from '../src/battle-render-warmup.js';

test('preparation renders real onscreen shader variants, waits without blocking, and restores camera and views', async () => {
  const camera = new PerspectiveCamera(); camera.rotation.y = .3;
  const original = camera.quaternion.clone();
  let draws = 0, released = 0, polls = 0, yields = 0, currentTarget = 'previous';
  const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1, CONDITION_SATISFIED: 2, ALREADY_SIGNALED: 3, WAIT_FAILED: 4,
    fenceSync: () => ({}), flush() {}, isContextLost: () => false,
    clientWaitSync: () => ++polls % 2 ? 0 : 2, deleteSync() { released++; } };
  const result = await warmBattleRendering({ camera, scene: {}, renderer: {
    getContext: () => gl, getRenderTarget: () => currentTarget,
    setRenderTarget: value => { currentTarget = value; }, async compileAsync() {},
    render() { assert.equal(currentTarget, null); draws++; },
  }, update() {}, yieldTask: async () => { yields++; }, prepareViews: () => () => {} });
  assert.equal(result.draws, 5); assert.equal(draws, 5); assert.equal(released, 5);
  assert.ok(yields >= 10); assert.equal(currentTarget, 'previous');
  assert.deepEqual(camera.quaternion.toArray(), original.toArray());
});

test('blood variants receive one real loading draw without replacing ordinary preparation or leaking bindings', async () => {
  const camera = new PerspectiveCamera(), original = camera.quaternion.clone();
  const progress = [], phases = [];
  let views = false, blood = false, currentTarget = 'previous';
  const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1, CONDITION_SATISFIED: 2, ALREADY_SIGNALED: 3, WAIT_FAILED: 4,
    fenceSync: () => ({}), flush() {}, isContextLost: () => false,
    clientWaitSync: () => 2, deleteSync() {} };
  const result = await warmBattleRendering({ camera, scene: {}, renderer: {
    getContext: () => gl, getRenderTarget: () => currentTarget,
    setRenderTarget: value => { currentTarget = value; },
    async compileAsync() { phases.push(blood ? 'compile-blood' : 'compile-original'); },
    render() { assert.ok(views); phases.push(blood ? 'draw-blood' : 'draw-original'); },
  }, update() {}, yieldTask: async () => {}, onProgress: value => progress.push(value),
  prepareViews: () => {
    assert.equal(views, false); views = true;
    return () => { assert.equal(blood, false); views = false; };
  },
  prepareBloodViews: () => {
    assert.equal(views, true); blood = true;
    return () => { blood = false; };
  } });
  assert.equal(result.draws, 6);
  assert.equal(phases.filter(phase => phase === 'draw-original').length, 5);
  assert.equal(phases.filter(phase => phase === 'draw-blood').length, 1);
  assert.deepEqual(phases.slice(0, 4), ['compile-original', 'draw-original', 'compile-blood', 'draw-blood']);
  assert.deepEqual(progress, [.2, .4, .6, .8, 1]);
  assert.equal(views, false); assert.equal(blood, false); assert.equal(currentTarget, 'previous');
  assert.deepEqual(camera.quaternion.toArray(), original.toArray());
});

test('a blood preparation failure still restores views, camera and the render target', async () => {
  const camera = new PerspectiveCamera(), original = camera.quaternion.clone();
  let views = false, blood = false, currentTarget = 'previous';
  const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1 };
  await assert.rejects(warmBattleRendering({ camera, scene: {}, renderer: {
    getContext: () => gl, getRenderTarget: () => currentTarget,
    setRenderTarget: value => { currentTarget = value; },
    async compileAsync() { if (blood) throw new Error('blood compile failed'); },
    render() {},
  }, update() {}, yieldTask: async () => {},
  prepareViews: () => { views = true; return () => { views = false; }; },
  prepareBloodViews: () => { blood = true; return () => { blood = false; }; },
  }), /blood compile failed/);
  assert.equal(views, false); assert.equal(blood, false); assert.equal(currentTarget, 'previous');
  assert.deepEqual(camera.quaternion.toArray(), original.toArray());
});
