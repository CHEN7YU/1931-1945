import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createNraMotion, advanceNraMotion, nativeMotionCadenceStep, NATIVE_MOTION_CADENCE } from '../src/nra-motion.js';

const track = { duration: 1, times: [0, 1], positions: [0, 0, 0, 0, 0, 0],
  quaternions: [0, 0, 0, 1, 0, 0, 0, 1] };
const profile = { strideMeters: 1.5, walkStrideMeters: 1.2, muzzle: [0, 1.4, -.4],
  idle: track, walk: track, run: track,
  crouched: track, kneeling: track, prone: track, wallLeft: track, wallRight: track };
function actorAt(distance) {
  const actor = { health: 100, position: new Vector3(distance, 0, 0), heading: 0, walkPhase: 0,
    stance: 'standing', firingPose: null, aimWalking: false, weaponBlocked: false,
    rifle: { action: 'idle' }, rifleReady: false, dadao: null, bayonet: null, grenades: null,
    tactics: {}, locomotion: { speed: 1, mode: 'jog' } };
  actor.nativeMotion = createNraMotion(profile, actor);
  return actor;
}

test('native animation cadence keeps near actors current and throttles only distant pose work', () => {
  const observer = new Vector3();
  const near = actorAt(10), middle = actorAt(30), far = actorAt(50);
  assert.equal(nativeMotionCadenceStep(near, 1 / 60, observer), 1 / 60);
  for (let frame = 0; frame < 3; frame++) assert.equal(nativeMotionCadenceStep(middle, 1 / 60, observer), 0);
  assert.ok(Math.abs(nativeMotionCadenceStep(middle, 1 / 60, observer) - 4 / 60) < 1e-10);
  for (let frame = 0; frame < 7; frame++) assert.equal(nativeMotionCadenceStep(far, 1 / 60, observer), 0);
  assert.ok(Math.abs(nativeMotionCadenceStep(far, 1 / 60, observer) - 8 / 60) < 1e-10);
  assert.deepEqual(NATIVE_MOTION_CADENCE, { nearDistance: 20, farDistance: 40, midHz: 15, farHz: 8 });
});

test('deferred animation time follows continuously updated simulation position and direct control flushes it', () => {
  const observer = new Vector3(), actor = actorAt(50);
  actor.position.x += .1;
  assert.equal(nativeMotionCadenceStep(actor, .05, observer), 0);
  actor.position.x += .1;
  assert.equal(nativeMotionCadenceStep(actor, .05, observer), 0);
  actor.position.x += .1;
  const elapsed = nativeMotionCadenceStep(actor, .05, observer);
  assert.ok(Math.abs(elapsed - .15) < 1e-10);
  advanceNraMotion(actor, elapsed);
  assert.equal(actor.nativeMotion.position.x, actor.position.x);
  assert.ok(Math.abs(actor.nativeMotion.speed - 2 * (1 - Math.exp(-1.5))) < 1e-10);
  assert.equal(nativeMotionCadenceStep(actor, .05, observer), 0);
  actor.position.x += .1;
  advanceNraMotion(actor, .05);
  assert.equal(actor.nativeMotion.deferredSeconds, 0);
  assert.equal(actor.nativeMotion.position.x, actor.position.x);
});
