import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { CORPSE_RULES, MOUNTAIN_CORPSE_RULES, createCasualtyState, expiredCorpses, overflowCorpses, casualtyProgress, casualtyRotation, placeCasualty, preciseCasualtyPlacement, sampleCasualtyMotion, casualtyResponse } from '../src/casualties.js';
import { circleBlocked } from '../src/core.js';

function corpse(index, time = 0) {
  const actor = { id: `soldier-${index}`, health: 0, heading: .5, position: new Vector3(), deathTime: time };
  actor.casualty = createCasualtyState(actor, time);
  return actor;
}

test('casualty variants and retained/released guns are stable per original identity without rerolling battle randomness', () => {
  const samples = Array.from({ length: 60 }, (_, i) => corpse(i));
  assert.equal(new Set(samples.map(actor => actor.casualty.variant)).size, 4);
  assert.equal(new Set(samples.map(actor => actor.casualty.retainGun)).size, 2);
  for (const actor of samples) {
    assert.deepEqual(createCasualtyState(actor, 0), actor.casualty);
    assert.equal(casualtyProgress(actor.casualty, 0), 0);
    assert.equal(casualtyProgress(actor.casualty, 12), 1);
    assert.deepEqual(casualtyRotation(actor.casualty, 1).toArray(), casualtyRotation(actor.casualty, casualtyProgress(actor.casualty, 12)).toArray());
    assert.throws(() => { actor.casualty.retainGun = true; }, TypeError);
  }
});

test('bodies and their guns remain for at least 180 simulation seconds, then only excess oldest bodies are removed', () => {
  const bodies = Array.from({ length: 125 }, (_, i) => corpse(i, i));
  const before = JSON.stringify(bodies);
  assert.deepEqual(expiredCorpses(bodies, 179), []);
  assert.deepEqual(expiredCorpses(bodies, 182), bodies.slice(0, 3));
  assert.deepEqual(expiredCorpses(bodies, 200), bodies.slice(0, 5));
  assert.deepEqual(expiredCorpses(bodies.slice(0, CORPSE_RULES.softLimit), 1000), []);
  assert.deepEqual(expiredCorpses([...bodies].reverse(), 200), bodies.slice(0, 5));
  assert.equal(JSON.stringify(bodies), before);
  assert.deepEqual(expiredCorpses(bodies, 182), expiredCorpses(bodies, 182), 'pause and repeated reads do not age corpses');
});

test('mountain ambush caps visible bodies at thirty and retires each body at thirty seconds', () => {
  const bodies = Array.from({ length: 45 }, (_, index) => corpse(index, index < 35 ? 0 : 20));
  assert.deepEqual(expiredCorpses(bodies, 29.99, MOUNTAIN_CORPSE_RULES), []);
  const overflow = overflowCorpses(bodies, MOUNTAIN_CORPSE_RULES, actor => Number(actor.id.split('-')[1]));
  assert.equal(overflow.length, 15);
  assert.equal(overflow[0].id, 'soldier-44');
  const expired = expiredCorpses(bodies, 30, MOUNTAIN_CORPSE_RULES);
  assert.equal(expired.length, 35);
  assert.ok(expired.every(actor => actor.casualty.time === 0));
  assert.deepEqual(expired, expiredCorpses([...bodies].reverse(), 30, MOUNTAIN_CORPSE_RULES));
  assert.equal(expiredCorpses(bodies.slice(15), 100, MOUNTAIN_CORPSE_RULES).length, 30);
});

test('casualties reject living actors, invalid variants and future simulation timestamps', () => {
  const actor = corpse(1);
  assert.throws(() => createCasualtyState({ ...actor, health: 1 }, 0), /dead soldier/);
  assert.throws(() => createCasualtyState(actor, 0, null, { variant: 5 }), /variation/);
  assert.throws(() => expiredCorpses([corpse(2, 10)], 9), /invalid casualty/);
  assert.throws(() => expiredCorpses([{ ...actor, casualty: null }], 10), /invalid casualty/);
  assert.throws(() => expiredCorpses([], NaN), /simulation time/);
});

test('only visible casualties inside twenty metres spend work on precise wall-aware placement', () => {
  const observer = new Vector3(0, 1.7, 0);
  assert.equal(preciseCasualtyPlacement(new Vector3(0, 0, 19), observer, true), true);
  assert.equal(preciseCasualtyPlacement(new Vector3(0, 0, 21), observer, true), false);
  assert.equal(preciseCasualtyPlacement(new Vector3(0, 0, 5), observer, false), false);
  assert.throws(() => preciseCasualtyPlacement(new Vector3(NaN, 0, 0), observer, true), RangeError);
});

test('falling body envelopes select a clear direction and bounded floor slide beside walls, corners and narrow passages', () => {
  const bounds = variant => variant < 2 ? { min: [-1.1, 0, -.40], max: [1.1, .6, .40] }
    : { min: [-.40, 0, -1.1], max: [.40, .6, 1.1] };
  for (const [position, obstacles] of [
    [new Vector3(.43, 0, 0), [{ minX: -2, maxX: 0, minZ: -8, maxZ: 8, height: 3 }]],
    [new Vector3(.43, 0, .43), [{ minX: -2, maxX: 0, minZ: -8, maxZ: 8, height: 3 },
      { minX: -8, maxX: 8, minZ: -2, maxZ: 0, height: 3 }]],
    [new Vector3(0, 0, 0), [{ minX: -.9, maxX: -.675, minZ: -8, maxZ: 8, height: 3 },
      { minX: .675, maxX: .9, minZ: -8, maxZ: 8, height: 3 }]],
  ]) {
    const actor = corpse(2); actor.position.copy(position); actor.heading = .3;
    const blocked = (point, radius, height) => circleBlocked(point.x, point.z, radius, obstacles, point.y, height);
    const state = placeCasualty(actor, actor.casualty, bounds, blocked);
    assert.equal(state.wallLimited, false);
    assert.ok(Math.hypot(state.offset.x, state.offset.z) <= 2.001);
    assert.deepEqual(placeCasualty(actor, actor.casualty, bounds, blocked), state, 'sampling cannot reroll or advance a corpse');
    const box = bounds(state.variant), heading = actor.heading + state.yaw;
    for (let x = box.min[0]; x <= box.max[0]; x += .1) for (let z = box.min[2]; z <= box.max[2]; z += .1) {
      const point = { x: actor.position.x + state.offset.x + x * Math.cos(heading) + z * Math.sin(heading),
        y: 0, z: actor.position.z + state.offset.z - x * Math.sin(heading) + z * Math.cos(heading) };
      assert.equal(blocked(point, .12, .75), false);
    }
    assert.deepEqual(actor.position, position, 'presentation correction does not move the registered death/hit location');
  }
});

test('a constrained casualty uses a folded death pose instead of returning to a living idle bank', () => {
  const actor = corpse(5), before = actor.position.clone();
  const bounds = () => ({ min: [-.35, 0, -.5], max: [.35, .6, .5], footprint: [[-.3, -.4], [.3, .4], [0, 0]] });
  const constrained = placeCasualty(actor, actor.casualty, bounds, () => true);
  assert.equal(constrained.wallLimited, true);
  assert.equal(constrained.variant, 3);
  assert.equal(constrained.retainGun, false);
  assert.ok(Math.hypot(constrained.offset.x, constrained.offset.z) <= 2.001);
  assert.deepEqual(actor.position, before);
  const motion = { upright: 1, bodyLean: .2, hipDrop: .1, weight: 1, prone: 0,
    postures: { kneeling: 0, crouched: 0, prone: 0, wallLeft: 0, wallRight: 0 }, headAim: null };
  const state = Object.freeze({ ...constrained, motion }), snapshot = JSON.stringify(state);
  const first = sampleCasualtyMotion(state, state.time), last = sampleCasualtyMotion(state, state.time + 5);
  assert.equal(first.upright, 1);
  assert.equal(last.upright, 0); assert.equal(last.kneeling, 1);
  assert.equal(last.bodyLean, 0);
  assert.equal(JSON.stringify(state), snapshot, 'sampling never mutates the immutable death snapshot');
});

test('real hit direction selects a collapse side while running and prone casualties retain their existing momentum and posture',()=>{
  const actor=corpse(7);actor.heading=0;
  for(const [direction,variant]of [[{x:-1,z:0},0],[{x:1,z:0},1],[{x:0,z:-1},2],[{x:0,z:1},3]]) {
    actor.lastHit={direction,hitZone:'torso'};
    assert.equal(createCasualtyState(actor,0).variant,variant);
  }
  assert.equal(createCasualtyState(actor,0,{speed:4.8,prone:0}).variant,2);
  assert.equal(createCasualtyState(actor,0,{speed:0,prone:1}).variant,2);
  actor.lastHit.direction.x=NaN;
  assert.throws(()=>createCasualtyState(actor,0),/finite/);
});

test('knees buckle and pelvis drops before the main fall, followed by arm relaxation and a bounded final settle',()=>{
  const actor=corpse(9),state=actor.casualty,duration=state.duration;
  const early=casualtyResponse(state,duration*.15),middle=casualtyResponse(state,duration*.4),
    last=casualtyResponse(state,duration);
  assert.ok(early.buckle>early.fall&&early.drop>0);
  assert.ok(middle.buckle>.8&&middle.arms>0);
  assert.equal(last.fall,1);assert.equal(last.relax,1);assert.equal(last.arms,1);
  assert.ok(Math.abs(last.drop)<1e-10&&Math.abs(last.settle)<1e-10);
  assert.deepEqual(casualtyResponse(state,duration*.4),middle,'sampling cannot accumulate rotations while paused');
  assert.throws(()=>casualtyProgress({time:0,duration:0},1),/presentation time/);
});
