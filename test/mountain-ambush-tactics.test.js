import test from 'node:test';
import assert from 'node:assert/strict';
import { mountainAmbushTargetScore, mountainDismountAssignment, chooseMountainMortarTarget,
  chooseMountainDemolitionTruck, mountainAIUpdateInterval, mountainPostureDecisionInterval, takeMountainAIUpdate,
  rankMountainAmbushTargets, mountainResolutionSearchTarget } from '../src/mountain-ambush-tactics.js';

const actor = (formationIndex, role = 'rifleman') => ({ friendly: true, role,
  formation: { index: formationIndex } });
const truck = index => ({ id: `mountain-truck-${index + 1}`, index, type: 'truck', targetKind: 'soft-vehicle',
  vehicleId: `mountain-truck-${index + 1}`, health: 220 });
const soldier = (id, role = 'rifleman', truckIndex = 0) => ({ id, role, targetKind: 'person', health: 100,
  formation: { truckIndex } });

test('distant stationary mountain AI lowers repeated tactics without throttling movement or close combat', () => {
  const member = { position: { x: 50, z: 0 }, tactics: { lastSeen: null }, locomotion: { speed: 0 },
    traversal: { kind: 'grounded' }, grenades: { action: null }, target: null, rifleReady: false };
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 1 / 8);
  member.target = { health: 100 };
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 1 / 8);
  member.position.x = 30;
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 1 / 15);
  member.position.x = 10;
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 0);
  member.position.x = 50; member.locomotion.speed = 1;
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 1 / 8);
  member.locomotion.speed = 0; member.grenades.action = { phase: 'windup' };
  assert.equal(mountainAIUpdateInterval(member, { x: 0, z: 0 }), 0);
});

test('distant mountain AI schedules are phase staggered instead of expiring as one frame spike', () => {
  const states = Array.from({ length: 8 }, (_, index) => ({ id: index + 1 }));
  assert.deepEqual(states.map(state => takeMountainAIUpdate(state, 10, 1 / 8)),
    Array(8).fill(false));
  assert.ok(new Set(states.map(state => Math.floor((state.mountainUpdateAt - 10) * 1000))).size >= 6);
  const first = states.reduce((earliest, state) => state.mountainUpdateAt < earliest.mountainUpdateAt ? state : earliest);
  assert.equal(takeMountainAIUpdate(first, first.mountainUpdateAt, 1 / 8), true);
  assert.ok(first.mountainUpdateAt > 10 + 1 / 8);
  assert.equal(takeMountainAIUpdate(first, first.mountainUpdateAt - .001, 1 / 8), false);
  assert.equal(takeMountainAIUpdate(first, first.mountainUpdateAt, 0), true);
  assert.throws(() => takeMountainAIUpdate({ id: 1 }, -1, 1 / 8), /finite cadence/);
});

test('mountain posture changes stay responsive nearby and settle progressively at distance', () => {
  const member = { position: { x: 10, z: 0 } };
  assert.equal(mountainPostureDecisionInterval(member, { x: 0, z: 0 }), .35);
  member.position.x = 30;
  assert.equal(mountainPostureDecisionInterval(member, { x: 0, z: 0 }), .5);
  member.position.x = 50;
  assert.equal(mountainPostureDecisionInterval(member, { x: 0, z: 0 }), .75);
  assert.throws(() => mountainPostureDecisionInterval(member, { x: NaN, z: 0 }), /finite actor/);
});

test('north and south ambush formations divide the convoy instead of selecting one nearest truck', () => {
  const candidates = [0, 1, 2, 3, 4, 5].map(truck);
  const distances = new Map(candidates.map((target, index) => [target.id, 30 + index]));
  assert.equal(rankMountainAmbushTargets(actor(1), candidates, target => distances.get(target.id))[0].index, 4);
  assert.equal(rankMountainAmbushTargets(actor(3), candidates, target => distances.get(target.id))[0].index, 0);
  assert.equal(rankMountainAmbushTargets(actor(5), candidates, target => distances.get(target.id))[0].index, 2);
});

test('machine gunners suppress dismounted troops while demolition soldiers retain vehicle priority', () => {
  const vehicle = truck(1), infantry = soldier('enemy-1', 'rifleman', 1);
  assert.equal(rankMountainAmbushTargets(actor(4, 'machine-gunner'), [vehicle, infantry], () => 25)[0], infantry);
  assert.equal(rankMountainAmbushTargets(actor(4, 'demolition'), [infantry, vehicle], () => 25)[0], vehicle);
});

test('resolution search finds the nearest living straggler and ignores invalid or dead candidates', () => {
  const searcher = { position: { x: 0, z: 0 } };
  const dead = { id: 'dead', health: 0, position: { x: 1, z: 0 } };
  const far = { id: 'far', health: 100, position: { x: 20, z: 0 } };
  const near = { id: 'near', health: 100, position: { x: 4, z: 3 } };
  assert.equal(mountainResolutionSearchTarget(searcher, [dead, far, near]), near);
  assert.equal(mountainResolutionSearchTarget(searcher, [dead, { health: 100 }]), null);
  assert.throws(() => mountainResolutionSearchTarget({}, []), /resolution search/);
});

test('snipers prefer high-value dismounted targets and reject invalid distance inputs', () => {
  const rifleman = soldier('rifleman'), gunner = soldier('gunner', 'machine-gunner');
  assert.equal(rankMountainAmbushTargets(actor(2, 'sniper'), [rifleman, gunner], () => 35)[0], gunner);
  assert.throws(() => mountainAmbushTargetScore(actor(2), rifleman, NaN), /distance/);
});

test('four dismount batches receive distinct cover, suppression and breakout posts', () => {
  const assignments = Array.from({ length: 4 }, (_, batchIndex) => Array.from({ length: 5 }, (_, memberIndex) =>
    mountainDismountAssignment({ truckIndex: 2, batchIndex, memberIndex, position: { x: 10, z: 20 }, heading: 0 })));
  assert.deepEqual(assignments.map(batch => batch[0].mode),
    ['vehicle-cover', 'roadside-cover', 'suppress-high-ground', 'breakout-screen']);
  for (const batch of assignments) assert.equal(new Set(batch.map(goal => `${goal.x.toFixed(3)}:${goal.z.toFixed(3)}`)).size, 5);
  assert.ok(assignments[0].every(goal => Math.hypot(goal.x - 10, goal.z - 20) < 6));
  assert.ok(assignments[2].every(goal => Math.abs(goal.x - 10) >= 8.5));
  assert.ok(assignments[3].every(goal => goal.z < 20), 'breakout screen advances in the truck heading');
  assert.throws(() => mountainDismountAssignment({ truckIndex: 6, batchIndex: 0, memberIndex: 0,
    position: { x: 0, z: 0 }, heading: 0 }), /assignment/);
});

test('friendly mortars choose dense road targets but refuse shots near advancing allies', () => {
  const mortar = { health: 100, position: { x: 0, z: 70 } };
  const targets = [0, 1, 2, 3].map(index => ({ id: `enemy-${index}`, health: 100, targetKind: 'person',
    position: { x: index * 1.5, z: 0 } }));
  targets.push({ id: 'isolated', health: 100, targetKind: 'person', position: { x: -55, z: 0 } });
  assert.equal(chooseMountainMortarTarget(mortar, targets, [mortar]).id, 'enemy-0');
  const demolition = { id: 'friendly-demo', health: 100, role: 'demolition', position: { x: 1, z: 1 } };
  assert.equal(chooseMountainMortarTarget(mortar, targets, [mortar, demolition]).id, 'isolated');
  assert.equal(chooseMountainMortarTarget(mortar, targets,
    [mortar, demolition, { health: 100, position: { x: -55, z: 1 } }]), null);
  assert.throws(() => chooseMountainMortarTarget(mortar, targets, [], { minRange: 80, maxRange: 20 }), /mortar targeting/);
});

test('demolition soldiers divide available trucks and respect another soldier approach reservation', () => {
  const sapper = { ...actor(1, 'demolition'), position: { x: 0, z: 30 } };
  const trucks = [0, 1, 2, 3, 4, 5].map(index => ({ ...truck(index),
    position: { x: index * 6 - 15, z: 0 } }));
  assert.equal(chooseMountainDemolitionTruck(sapper, trucks).id, 'mountain-truck-5');
  assert.equal(chooseMountainDemolitionTruck(sapper, trucks, new Set(['mountain-truck-5'])).id, 'mountain-truck-4');
  assert.equal(chooseMountainDemolitionTruck(sapper, trucks, new Set(trucks.map(item => item.id))), null);
  assert.throws(() => chooseMountainDemolitionTruck({}, trucks), /allocation/);
});
