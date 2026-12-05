import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { CORPSE_RULES, MOUNTAIN_CORPSE_RULES, createCasualtyState, corpseFootprint, corpseFootprintWork, expiredCorpses, overflowCorpses, casualtyProgress, casualtyRotation, placeCasualty, preciseCasualtyPlacement, sampleCasualtyMotion, casualtyResponse } from '../src/casualties.js';
import { runStartupWork } from '../src/startup-work.js';
import { circleBlocked } from '../src/core.js';
import { legacyPlaceCasualty } from '../scripts/fixtures/casualty-placement-legacy.js';

function corpse(index, time = 0) {
  const actor = { id: `soldier-${index}`, health: 0, heading: .5, position: new Vector3(), deathTime: time };
  actor.casualty = createCasualtyState(actor, time);
  return actor;
}

test('startup slices casualty footprint computation without changing indexed geometry coverage', async () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, .17, 0, 0, 0, 0, .17], 3));
  geometry.setIndex(Array.from({ length: 256 }, () => [0, 1, 2]).flat());
  const expected = [[.08, .08], [.08, .24], [.24, .08], [.24, .24]];
  assert.deepEqual(corpseFootprint(geometry), expected);
  let time = 0, yields = 0;
  const actual = await runStartupWork(corpseFootprintWork(geometry), {
    budgetMs: 1, now: () => time++, yieldTask: async () => { yields++; },
  });
  assert.deepEqual(actual, expected);
  assert.ok(yields >= 3);
  geometry.attributes.position.setX(0, NaN);
  assert.throws(() => corpseFootprint(geometry), /finite rendered body geometry/);
  await assert.rejects(runStartupWork(corpseFootprintWork(geometry)), /finite rendered body geometry/);
});

test('casualty footprints retain first-seen coverage order across negative cells and overlapping triangles', () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    -.17, 0, -.17, 0, 0, -.17, -.17, 0, 0,
    -.17, 0, -.17, .17, 0, -.17, -.17, 0, 0,
  ], 3));
  const expected = [
    [-.24, -.24], [-.24, -.08], [-.24, .08],
    [-.08, -.24], [-.08, -.08], [-.08, .08],
    [.08, -.24], [.08, -.08], [.08, .08],
    [.24, -.24], [.24, -.08], [.24, .08],
  ];
  assert.deepEqual(corpseFootprint(geometry), expected);
  geometry.setIndex([0, 1, 2, 3, 4, 5, 0, 1, 2]);
  const footprint = corpseFootprint(geometry);
  assert.deepEqual(footprint, expected);
  assert.ok(Object.isFrozen(footprint) && footprint.every(Object.isFrozen));
  geometry.dispose();
});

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

test('cached upright clearance preserves exhaustive placement across obstacles and avoids repeated searches', () => {
  const footprint = Array.from({ length: 60 }, (_, i) => [-1.6 + (i % 20) * .16, -.25 + Math.floor(i / 20) * .25]);
  const bounds = () => ({ min: [-1.6, 0, -.25], max: [1.5, .6, .25], footprint });
  const scenes = [
    [],
    [{ minX: -.15, maxX: .15, minZ: -.15, maxZ: .15, height: 3 }],
    [{ minX: -.8, maxX: -.5, minZ: -4, maxZ: 4, height: 3 },
      { minX: .5, maxX: .8, minZ: -4, maxZ: 4, height: 3 }],
    [{ minX: -4, maxX: 4, minZ: -4, maxZ: 4, height: 3 }],
    [{ minX: -.5, maxX: .5, minZ: -.5, maxZ: .5, minY: 3, height: 5 }],
    [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1, circular: true, cx: 0, cz: 0, radius: .55, height: 2 }],
    [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1, oriented: true, cx: 0, cz: 0, hx: .4, hz: .8, angle: .7, height: 2 }],
  ];
  let oldCalls = 0, newCalls = 0;
  for (const obstacles of scenes) for (const heading of [0, .3, -1.7]) for (const variant of [0, 2, 3]) {
    const actor = corpse(variant); actor.heading = heading;
    const blocked = (point, radius, height) => circleBlocked(point.x, point.z, radius, obstacles, point.y, height);
    let before = 0, after = 0;
    const expected = legacyPlaceCasualty(actor, actor.casualty, bounds, (...args) => { before++; return blocked(...args); });
    const actual = placeCasualty(actor, actor.casualty, bounds, (...args) => { after++; return blocked(...args); });
    assert.deepEqual(actual, expected);
    if (obstacles.length && obstacles[0].height === 3 && obstacles[0].minX === -.15) {
      oldCalls += before; newCalls += after;
    }
  }
  assert.ok(newCalls < oldCalls * .7, `dense obstruction queries: ${newCalls} versus ${oldCalls}`);
});

test('a shared blocked body path rejects only variants containing that exact footprint point', () => {
  const actor = corpse(0); actor.heading = .37;
  const casualty = Object.freeze({ ...actor.casualty, variant: 0 });
  const footprints = [[[1, 0]], [[0, 0], [1, 0]], [[0, 0], [-.1, 0]], [[0, 0]]];
  const bounds = variant => ({ min: [-.1, 0, 0], max: [1, .6, 0], footprint: footprints[variant] });
  const walls = [
    { minX: .5, maxX: 4, minZ: -4, maxZ: 4, height: 3 },
    { minX: -4, maxX: 4, minZ: -4, maxZ: -.5, height: 3 },
  ];
  let baselineBodyQueries = 0, bodyQueries = 0;
  const blocked = (point, radius, height) => circleBlocked(point.x, point.z, radius, walls, point.y, height);
  const expected = legacyPlaceCasualty(actor, casualty, bounds, (point, ...args) => {
    if (Math.hypot(point.x, point.z) > .23) baselineBodyQueries++;
    return blocked(point, ...args);
  });
  const actual = placeCasualty(actor, casualty, bounds, (point, ...args) => {
    if (Math.hypot(point.x, point.z) > .23) bodyQueries++;
    return blocked(point, ...args);
  });
  assert.deepEqual(actual, expected);
  assert.equal(actual.variant, 2, 'the different footprint still gets its full original clearance check');
  assert.ok(bodyQueries < baselineBodyQueries * .75,
    `shared obstructed body queries: ${bodyQueries} versus ${baselineBodyQueries}`);
});

test('placement stays identical for prone poses, different floors, map edges and unsampled footprints', () => {
  const obstacles = [
    { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 2 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, minY: 3, height: 5 },
    { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 2,
      polygon: [{ x: -.8, z: -.8 }, { x: .8, z: -.8 }, { x: 0, z: .8 }] },
  ];
  const bounds = variant => variant < 2 ? { min: [-1, 0, -.3], max: [1, .6, .3] }
    : { min: [-.3, 0, -1], max: [.3, .6, 1] };
  for (const [x, y, z] of [[.25, 0, .1], [.25, 4, .1], [199.9, 0, 0], [3, 0, -1]]) {
    for (const prone of [0, 1]) for (const retainGun of [false, true]) {
      const actor = corpse(8); actor.position.set(x, y, z);
      actor.heading = .43;
      const casualty = Object.freeze({ ...actor.casualty, variant: prone ? 2 : 1, retainGun, motion: { prone } });
      const blocked = (point, radius, height) => circleBlocked(point.x, point.z, radius, obstacles, point.y, height);
      assert.deepEqual(placeCasualty(actor, casualty, bounds, blocked), legacyPlaceCasualty(actor, casualty, bounds, blocked));
    }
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
  assert.deepEqual(casualtyRotation(state, 1).toArray(),
    casualtyRotation({ variant: 0 }, 1).toArray(), 'a folded kneeling body settles sideways instead of lifting its shins into the air');
  assert.equal(JSON.stringify(state), snapshot, 'sampling never mutates the immutable death snapshot');
});

test('folded placement skips candidates that cannot beat the exhaustive collision score', () => {
  const actor = corpse(5);
  const points = [[-.3, -.4], [.3, .4], [0, 0]];
  const bounds = () => ({ min: [-.35, 0, -.5], max: [.35, .6, .5], footprint: points });
  const offsets = [{ x: 0, z: 0 }];
  for (const radius of [.15, .3, .5, .75, 1, 1.5, 2]) for (let side = 0; side < 8; side++) {
    offsets.push({ x: Math.cos(side * Math.PI / 4) * radius, z: Math.sin(side * Math.PI / 4) * radius });
  }
  const cardinal = Math.round(actor.heading / (Math.PI / 2)) * Math.PI / 2;
  for (const obstructed of [() => false, () => true, point => point.x < .1 && point.z < .6]) {
    let best = null, calls = 0;
    for (const offset of offsets) for (const heading of [actor.heading, cardinal, cardinal + Math.PI / 2, cardinal + Math.PI, cardinal - Math.PI / 2]) {
      const c = Math.cos(heading), s = Math.sin(heading);
      const contacts = points.filter(([x, z]) => obstructed({ x: actor.position.x + offset.x + x * c + z * s,
        z: actor.position.z + offset.z - x * s + z * c })).length;
      const score = contacts * 100 + Math.hypot(offset.x, offset.z);
      if (!best || score < best.score) best = { score, offset, yaw: Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading)) };
    }
    const result = placeCasualty(actor, actor.casualty, bounds, (point, radius, height) => {
      calls++;
      return height > .75 || obstructed(point);
    });
    assert.equal(result.wallLimited, true);
    assert.deepEqual(result.offset, best.offset);
    assert.equal(result.yaw, best.yaw);
    if (best.score === 0) assert.ok(calls < 700, 'a zero-contact solution avoids redundant compact-pose queries');
  }
});

test('an ordinary backward collapse does not artificially turn a standing casualty into a kneeling crossed-leg pose', () => {
  const actor = corpse(5);
  const motion = { upright: 1, bodyLean: .2, hipDrop: .1, weight: 0, speed: 0, prone: 0,
    postures: { kneeling: 0, crouched: 0, prone: 0, wallLeft: 0, wallRight: 0 }, headAim: null };
  const casualty = createCasualtyState(actor, 0, motion, { variant: 3, retainGun: false });
  const last = sampleCasualtyMotion(casualty, 5);
  assert.equal(last.upright, 1);
  assert.equal(last.postures.kneeling, 0);
  assert.equal(last.headAim, null);
  assert.equal(casualty.retainGun, false);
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
