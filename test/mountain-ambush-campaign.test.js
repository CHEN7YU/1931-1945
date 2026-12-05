import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceMountainAmbushCampaign, createMountainAmbushCampaign, observeMountainAmbushShots,
  registerMountainTruckDestroyed, registerMountainTruckEscaped, registerMountainTruckStopped,
  takeMountainPassengerBatches, mountainAmbushResult, MOUNTAIN_AMBUSH_RULES } from '../src/mountain-ambush-campaign.js';
import { infantryEquipment } from '../src/battle-roster.js';
import { mountainAmbushRoster } from '../src/mountain-ambush-roster.js';

test('only the first player shot starts the ambush', () => {
  const campaign = createMountainAmbushCampaign();
  assert.equal(observeMountainAmbushShots(campaign, [{ id: 1, type: 'shot', source: { credit: 'ally' } }]), false);
  assert.equal(campaign.stage, 'waiting');
  assert.equal(observeMountainAmbushShots(campaign, [{ id: 2, type: 'explosion', source: { credit: 'player' } },
    { id: 3, type: 'shot', source: { credit: 'player' } }]), true);
  assert.equal(campaign.stage, 'ambush'); assert.equal(campaign.triggerShotId, 3);
  assert.equal(observeMountainAmbushShots(campaign, [{ id: 4, type: 'shot', source: { credit: 'player' } }]), false);
});

test('three trucks may escape and the fourth is an irreversible defeat', () => {
  const campaign = createMountainAmbushCampaign(); campaign.stage = 'ambush';
  for (let index = 0; index < 3; index++) registerMountainTruckEscaped(campaign, index);
  assert.equal(campaign.outcome, null); assert.equal(campaign.warnings.length, 1);
  registerMountainTruckEscaped(campaign, 3);
  assert.equal(campaign.outcome, 'convoy-escaped'); assert.equal(campaign.stage, 'defeat');
  assert.equal(registerMountainTruckEscaped(campaign, 4), false);
  assert.equal(registerMountainTruckStopped(campaign, 5), false);
  assert.equal(registerMountainTruckDestroyed(campaign, 5), false);
  assert.equal(campaign.escapedTrucks, 4);
  assert.equal(campaign.trucks.filter(truck => truck.result === null).length, 2);
  assert.deepEqual(takeMountainPassengerBatches(campaign, 99), []);
  advanceMountainAmbushCampaign(campaign, 1, { playerSquadAlive: true, remainingEnemies: 0 });
  assert.equal(campaign.outcome, 'convoy-escaped');
});

test('stopped trucks deploy four batches of five and victory cannot flip', () => {
  const campaign = createMountainAmbushCampaign(); campaign.stage = 'ambush';
  for (let index = 0; index < 6; index++) registerMountainTruckStopped(campaign, index, 0);
  let deployed = 0;
  for (const now of [0, 1.15, 2.3, 3.45]) deployed += takeMountainPassengerBatches(campaign, now)
    .reduce((sum, batch) => sum + batch.count, 0);
  assert.equal(deployed, 120); assert.ok(campaign.trucks.every(truck => truck.deployed === 20));
  assert.equal(advanceMountainAmbushCampaign(campaign, 1, { playerSquadAlive: true, remainingEnemies: 0 }), 'victory');
  advanceMountainAmbushCampaign(campaign, 1, { playerSquadAlive: false, remainingEnemies: 99 });
  assert.equal(campaign.outcome, 'victory');
});

test('destroying a truck kills only passengers who have not disembarked and cancels later batches', () => {
  const campaign = createMountainAmbushCampaign(); campaign.stage = 'ambush';
  registerMountainTruckStopped(campaign, 0, 0);
  assert.equal(takeMountainPassengerBatches(campaign, 0)[0].count, 5);
  assert.equal(registerMountainTruckDestroyed(campaign, 0), true);
  assert.equal(campaign.trucks[0].result, 'destroyed');
  assert.equal(campaign.trucks[0].deployed, 5);
  assert.equal(campaign.trucks[0].killedAboard, 15);
  assert.equal(campaign.killedAboard, 15);
  assert.equal(takeMountainPassengerBatches(campaign, 99).length, 0);
  assert.equal(registerMountainTruckDestroyed(campaign, 0), false);

  for (let index = 1; index < 6; index++) registerMountainTruckDestroyed(campaign, index);
  assert.equal(campaign.destroyedTrucks, 6);
  assert.equal(campaign.killedAboard, 115);
  assert.equal(advanceMountainAmbushCampaign(campaign, 1,
    { playerSquadAlive: true, remainingEnemies: 0 }), 'victory');
});

test('passenger batches preserve all 120 troops in the ledger while capping active Japanese AI at sixty', () => {
  const campaign = createMountainAmbushCampaign(); campaign.stage = 'ambush';
  for (let index = 0; index < 6; index++) registerMountainTruckStopped(campaign, index, 0);
  const first = takeMountainPassengerBatches(campaign, 0, { activeEnemies: 35, maxActiveEnemies: 60 });
  assert.equal(first.reduce((sum, batch) => sum + batch.count, 0), 25);
  assert.equal(takeMountainPassengerBatches(campaign, 2, { activeEnemies: 60, maxActiveEnemies: 60 }).length, 0);
  const resumed = takeMountainPassengerBatches(campaign, 2, { activeEnemies: 50, maxActiveEnemies: 60 });
  assert.equal(resumed.reduce((sum, batch) => sum + batch.count, 0), 10);
  assert.equal(campaign.trucks.reduce((sum, truck) => sum + truck.passengers, 0), 120);
  assert.equal(campaign.trucks.reduce((sum, truck) => sum + truck.deployed, 0), 35);
  assert.throws(() => takeMountainPassengerBatches(campaign, 3,
    { activeEnemies: -1, maxActiveEnemies: 60 }), /budget/);
});

test('completed ambush exposes a deterministic mission score and grade for later persistence', () => {
  const campaign = createMountainAmbushCampaign();
  campaign.outcome = 'victory'; campaign.stage = 'victory';
  Object.assign(campaign, { escapedTrucks: 1, stoppedTrucks: 4, destroyedTrucks: 3, killedAboard: 35 });
  assert.deepEqual(mountainAmbushResult(campaign,
    { elapsed: 240, playerAlive: 8, playerTotal: 11, playerKills: 18 }),
  { score: 1260, grade: 'S', victory: true });
  campaign.outcome = 'convoy-escaped';
  assert.deepEqual(mountainAmbushResult(campaign,
    { elapsed: 240, playerAlive: 8, playerTotal: 11, playerKills: 18 }),
  { score: 0, grade: 'D', victory: false });
  campaign.outcome = null;
  assert.equal(mountainAmbushResult(campaign,
    { elapsed: 20, playerAlive: 11, playerTotal: 11, playerKills: 0 }), null);
  assert.throws(() => mountainAmbushResult(campaign,
    { elapsed: NaN, playerAlive: 11, playerTotal: 11, playerKills: 0 }), /result/);
});

test('each ambush squad assigns heavy weapons to a mortar man and two demolition soldiers', () => {
  const formations = mountainAmbushRoster().filter(item => item.team === 'friendly');
  assert.equal(formations.length, 6);
  assert.equal(formations.reduce((sum, item) => sum + item.memberCount, 0), 66);
  assert.equal(MOUNTAIN_AMBUSH_RULES.friendlyAIMortarRounds, 3);
  for (const formation of formations) {
    const equipment = Array.from({ length: formation.memberCount }, (_, index) =>
      infantryEquipment('friendly', index, formation.type, formation));
    assert.equal(equipment.filter(item => item.role === 'mortarman').length, 1);
    assert.deepEqual(equipment.filter(item => item.role === 'demolition')
      .map(item => item.explosivePacks), [1, 1]);
    assert.equal(equipment.filter(item => item.explosivePacks).length, 2);
  }
});

test('mountain convoy troops have no mortar or grenade discharger weapons', () => {
  for (const formation of mountainAmbushRoster().filter(item => item.team === 'enemy')) {
    const equipment = Array.from({ length: formation.memberCount }, (_, index) =>
      infantryEquipment('enemy', index, formation.type, formation));
    assert.equal(equipment.some(item => item.role === 'mortarman' || item.role === 'grenade-discharger'), false);
    assert.equal(equipment.some(item => item.discharger), false);
    assert.equal(equipment.filter(item => item.role === 'machine-gunner').length, 1);
  }
});

