import test from 'node:test';
import { recordNanjingAISquadBoarding, nanjingAISquadsBoarded, nanjingAIBoardedCount } from '../src/nanjing-campaign.js';
import assert from 'node:assert/strict';
import {
  NANJING_BOAT_CAPACITY, NANJING_BOAT_COUNT, NANJING_DOCK, NANJING_DOCK_ENTRY_X, NANJING_OBJECTIVES, NANJING_SPAWNS,
  NANJING_GATE_CAPTURE_SECONDS, NANJING_STAGE_SECONDS, activateNanjingDock, advanceNanjingCampaign, advanceNanjingGateCapture, boardCivilian,
  completeNanjingCrossing, createNanjingCampaign, departNanjingBoat, overrunNanjingDock, recordNanjingSquadEvacuation, recordNanjingPlayerDeparture,
  isNanjingSpawnAvailable, nanjingDockSpawnId, nanjingMissionVoice, nanjingEvacuationVoice, registerCivilianArrival, registerCivilianCasualties, returnNanjingBoat, nanjingWallExitWaypoint,
  nanjingCivilianEvacuationStatus, nanjingPlayerBoardingReady, recordNanjingCivilianCityEntry,
  NANJING_CIVILIAN_RIVER_NORTH_BANK_Z, NANJING_OPENING_CIVILIAN_COUNT, NANJING_OPENING_TIMEOUT_SECONDS, nanjingOpeningAssaultReady,
  recordNanjingCivilianRiverCrossing, nanjingDockApproachReached, createNanjingOpeningDeployment,
} from '../src/nanjing-campaign.js';
import { NANJING_COURTYARDS, NANJING_GATE_NORTH_EDGE, NANJING_GATE_POSITIONS, NANJING_GATE_TUNNEL, NANJING_WALL_RAMPS, NANJING_WALL_WALK } from '../src/nanjing-layout.js';
import { BATTLE_AREA } from '../src/battle-boundary.js';

test('only living opening refugees who pass the inner gate count as safely entering the city once', () => {
  const campaign = createNanjingCampaign();
  const refugee = { userData: { openingWave: true }, position: { x: 0, z: NANJING_GATE_NORTH_EDGE + .1 } };
  assert.equal(recordNanjingCivilianCityEntry(campaign, refugee), false);
  refugee.position.z = NANJING_GATE_NORTH_EDGE;
  refugee.position.x = NANJING_GATE_TUNNEL.width;
  assert.equal(recordNanjingCivilianCityEntry(campaign, refugee), false);
  refugee.position.x = 0;
  assert.equal(recordNanjingCivilianCityEntry(campaign, refugee), true);
  assert.equal(recordNanjingCivilianCityEntry(campaign, refugee), false);
  assert.equal(campaign.civiliansEnteredCity, 1);
  assert.equal(recordNanjingCivilianCityEntry(campaign, { userData: { openingWave: false }, position: refugee.position }), false);
  assert.equal(recordNanjingCivilianCityEntry(campaign, { userData: { openingWave: true, dead: true }, position: refugee.position }), false);
  assert.equal(campaign.civiliansEnteredCity, 1);
});

test('opening assault can start early when every opening refugee crosses or dies', () => {
  const campaign = createNanjingCampaign();
  const refugees = Array.from({ length: NANJING_OPENING_CIVILIAN_COUNT }, () =>
    ({ userData: { openingWave: true }, position: { z: NANJING_CIVILIAN_RIVER_NORTH_BANK_Z } }));
  const refugee = refugees[0];
  assert.equal(campaign.civiliansCrossedRiver, 0);
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
  assert.equal(recordNanjingCivilianRiverCrossing(campaign, refugee), false,
    'standing at the north bridge bank is not a completed crossing');
  refugee.position.z = NANJING_CIVILIAN_RIVER_NORTH_BANK_Z - .1;
  assert.equal(recordNanjingCivilianRiverCrossing(campaign, refugee), true);
  assert.equal(recordNanjingCivilianRiverCrossing(campaign, refugee), false);
  assert.equal(campaign.civiliansCrossedRiver, 1);
  assert.equal(recordNanjingCivilianRiverCrossing(campaign,
    { userData: { openingWave: false }, position: refugee.position }), false);
  assert.equal(recordNanjingCivilianRiverCrossing(campaign,
    { userData: { openingWave: true, dead: true }, position: refugee.position }), false);
  advanceNanjingCampaign(campaign, 20);
  assert.equal(campaign.stage, 'gate-defense');
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS);
  assert.equal(campaign.stageElapsed, 0);
  for (const person of refugees.slice(1, -1)) {
    person.position.z = NANJING_CIVILIAN_RIVER_NORTH_BANK_Z - .1;
    assert.equal(recordNanjingCivilianRiverCrossing(campaign, person), true);
  }
  assert.equal(nanjingOpeningAssaultReady(campaign, [...refugees, { userData: { openingWave: false } }]), false);
  refugees.at(-1).userData.dead = true;
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees.slice(0, -1)), false);
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), true);
  assert.equal(campaign.civiliansCrossedRiver, NANJING_OPENING_CIVILIAN_COUNT - 1);
  campaign.openingAssaultReleased = true;
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
  advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS - 1);
  campaign.openingAssaultReleased = false;
  campaign.outcome = 'gate-overrun';
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
  campaign.outcome = null;
  campaign.stage = 'withdrawal';
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
});

test('stalled refugees release the existing opening deployment after 30 active seconds', () => {
  const campaign = createNanjingCampaign();
  const refugees = Array.from({ length: NANJING_OPENING_CIVILIAN_COUNT }, () =>
    ({ userData: { openingWave: true, crossedRiver: false, dead: false } }));
  const formation = { id: 'enemy', team: 'enemy', generation: 0, reserve: true };
  const deployment = createNanjingOpeningDeployment();
  advanceNanjingCampaign(campaign, NANJING_OPENING_TIMEOUT_SECONDS - .01);
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS);
  advanceNanjingCampaign(campaign, .01);
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), true);
  campaign.openingAssaultReleased = true;
  deployment.release([formation]);
  deployment.beginFrame();
  assert.equal(deployment.update(30, item => { item.generation++; return true; }).spawned, true);
  assert.equal(nanjingOpeningAssaultReady(campaign, refugees), false);
  assert.ok(refugees.every(person => !person.userData.crossedRiver && !person.userData.dead));
  assert.equal(campaign.civiliansCrossedRiver, 0);
  advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS - 1);
  assert.equal(createNanjingCampaign().openingWaitElapsed, 0);
});

test('opening Japanese infantry, armor and aircraft stage south of the river', () => {
  const southern = NANJING_SPAWNS.filter(spawn => spawn.id.startsWith('nanjing-south-'));
  assert.equal(southern.length, 10);
  assert.ok(southern.every(spawn => spawn.z > NANJING_CIVILIAN_RIVER_NORTH_BANK_Z));
  assert.ok(southern.filter(spawn => spawn.kind !== 'air').every(spawn => spawn.z <= BATTLE_AREA.maxZ),
    'ground attackers stay inside the playable battle boundary');
});

test('opening deployment admits one whole formation per render frame, not per catch-up step', () => {
  const queue = createNanjingOpeningDeployment();
  const formations = Array.from({ length: 10 }, (_, index) => ({
    id: `enemy-${index}`, team: 'enemy', generation: 0, reserve: true, members: [],
  }));
  queue.release([...formations, { id: 'friendly', team: 'friendly', generation: 0 }]);
  const spawned = [];
  const spawn = formation => { spawned.push(formation.id); formation.generation++; return true; };
  for (let frame = 0; frame < 10; frame++) {
    queue.beginFrame();
    for (let step = 0; step < 5; step++) queue.update(50 + frame / 60 + step / 1000, spawn);
    assert.equal(spawned.length, frame + 1);
  }
  assert.deepEqual(spawned, formations.map(formation => formation.id));
  assert.ok(formations.every(formation => !formation.reserve));
  assert.deepEqual(queue.snapshot.pending, []);
  queue.reset();
  queue.beginFrame();
  assert.equal(queue.update(60, spawn), null, 'restart does not replay the previous opening');
});

test('a blocked opening formation retains its reserve and retries without starving later formations', () => {
  const queue = createNanjingOpeningDeployment();
  const blocked = { id: 'blocked', team: 'enemy', generation: 0, reserve: true };
  const next = { id: 'next', team: 'enemy', generation: 0, reserve: true };
  queue.release([blocked, next]);
  const attempts = [];
  const spawn = formation => {
    attempts.push(formation.id);
    if (formation === blocked && attempts.length === 1) { formation.spawnRetryAt = 52; return false; }
    formation.generation++; return true;
  };
  queue.beginFrame(); queue.update(50, spawn);
  assert.equal(blocked.reserve, true, 'ordinary population respawn must not steal this pending job');
  assert.equal(queue.update(51, spawn), null);
  queue.beginFrame(); queue.update(51, spawn);
  assert.deepEqual(attempts, ['blocked', 'next']);
  queue.beginFrame();
  assert.equal(queue.update(51.9, spawn), null);
  queue.update(52, spawn);
  assert.deepEqual(attempts, ['blocked', 'next', 'blocked']);
  assert.equal(blocked.reserve, false);
  assert.deepEqual(queue.snapshot.pending, []);
  blocked.generation = 0; blocked.reserve = true;
  queue.release([blocked]); blocked.active = false;
  queue.beginFrame();
  assert.equal(queue.update(60, spawn), null);
});

test('opening deployment propagates spawn errors without retrying again in the same frame', () => {
  const queue = createNanjingOpeningDeployment();
  const formation = { id: 'enemy', team: 'enemy', generation: 0, reserve: true };
  queue.release([formation]);
  queue.beginFrame();
  assert.throws(() => queue.update(50, () => { throw new Error('placement failed'); }), /placement failed/);
  assert.equal(formation.reserve, true);
  assert.equal(queue.update(50, () => assert.fail('same-frame retry')), null);
  queue.beginFrame();
  assert.equal(queue.update(50.05, item => { item.generation++; return true; }).spawned, true);
  assert.equal(formation.reserve, false);
});

test('final evacuation status distinguishes civilians still on the road, waiting, aboard and actually across', () => {
  const campaign = createNanjingCampaign();
  const civilians = [{ userData: { arrived: false, dead: false } }, { userData: { arrived: true, dead: false } },
    { userData: { arrived: false, dead: true } }];
  registerCivilianArrival(campaign);
  assert.deepEqual(nanjingCivilianEvacuationStatus(campaign, civilians),
    { enRoute: 1, waiting: 1, aboard: 0, evacuated: 0, leftOnShore: 0, ready: false });
  assert.equal(nanjingPlayerBoardingReady(nanjingCivilianEvacuationStatus(campaign, civilians)), false);
  campaign.dockActivated = true;
  boardCivilian(campaign, 0);
  const boardingStatus = nanjingCivilianEvacuationStatus(campaign, civilians);
  assert.equal(boardingStatus.ready, false);
  assert.equal(nanjingPlayerBoardingReady(boardingStatus), true,
    'the player can board once nobody is waiting, even while civilians are en route or aboard');
  departNanjingBoat(campaign, 0); completeNanjingCrossing(campaign, 0);
  const crossingStatus = nanjingCivilianEvacuationStatus(campaign, civilians);
  assert.equal(crossingStatus.ready, false, 'a distant survivor still needs evacuation');
  assert.equal(nanjingPlayerBoardingReady(crossingStatus), true);
  civilians[0].userData.dead = true;
  const completeStatus = nanjingCivilianEvacuationStatus(campaign, civilians);
  assert.equal(completeStatus.ready, true);
  assert.equal(nanjingPlayerBoardingReady(completeStatus), true);
});

test('raised dock decks and ordinary city floors are not mistaken for castle-wall descent',()=>{
  assert.equal(nanjingWallExitWaypoint({x:-61,y:.36,z:-80}),null);
  assert.equal(nanjingWallExitWaypoint({x:-57.8,y:.08,z:-75}),null);
  assert.equal(nanjingWallExitWaypoint({x:30,y:2.7,z:-40}),null);
  for(const ramp of NANJING_WALL_RAMPS){
    assert.ok(nanjingWallExitWaypoint({x:(ramp.minX+ramp.maxX)/2,y:.1,z:ramp.centerZ}));
    assert.ok(nanjingWallExitWaypoint({x:ramp.side*21.5,y:NANJING_WALL_WALK.height,z:0}));
  }
});

test('only enemy infantry holding the west side inside the second gate alone can finish its capture countdown', () => {
  const campaign = createNanjingCampaign();
  assert.ok(NANJING_OBJECTIVES[0].x < 0);
  assert.equal(NANJING_OBJECTIVES[0].z, NANJING_COURTYARDS[1].centerZ);
  assert.ok(NANJING_OBJECTIVES[0].z < NANJING_GATE_POSITIONS[1] - NANJING_GATE_TUNNEL.depth / 2);
  advanceNanjingGateCapture(campaign, 9, false, true);
  assert.equal(campaign.gateCaptureSeconds, 9);
  advanceNanjingGateCapture(campaign, 30, true, true);
  assert.equal(campaign.gateCaptureSeconds, 0);
  assert.equal(campaign.gateContested, true);
  advanceNanjingGateCapture(campaign, 10, false, true);
  advanceNanjingGateCapture(campaign, 1, false, false);
  assert.equal(campaign.gateCaptureSeconds, 0);
  advanceNanjingGateCapture(campaign, NANJING_GATE_CAPTURE_SECONDS - .01, false, true);
  assert.equal(campaign.outcome, null);
  advanceNanjingGateCapture(campaign, .01, false, true);
  assert.equal(campaign.outcome, 'gate-overrun');
  const withdrawing = createNanjingCampaign();
  withdrawing.openingAssaultReleased = true;
  advanceNanjingCampaign(withdrawing, NANJING_STAGE_SECONDS);
  advanceNanjingGateCapture(withdrawing, 30, false, true);
  assert.equal(withdrawing.outcome, null);
  assert.equal(withdrawing.gateCaptureSeconds, 0);
  assert.throws(() => advanceNanjingGateCapture(createNanjingCampaign(), -1, false, true), RangeError);
});

test('mission voice announces each remaining minute once, withdraws at zero and restarts at the dock', () => {
  const campaign = createNanjingCampaign();
  assert.equal(nanjingMissionVoice(campaign), null);
  campaign.openingAssaultReleased = true;
  assert.equal(NANJING_STAGE_SECONDS, 180);
  for (let minute = 3; minute > 0; minute--) {
    assert.equal(nanjingMissionVoice(campaign), `nanjing-gate-${minute}`);
    for (let second = 0; second < 60; second++) {
      assert.equal(nanjingMissionVoice(campaign), null);
      advanceNanjingCampaign(campaign, 1);
    }
  }
  assert.equal(campaign.stage, 'withdrawal');
  assert.equal(nanjingMissionVoice(campaign), 'nanjing-withdrawal');
  assert.equal(nanjingMissionVoice(campaign), null);
  advanceNanjingCampaign(campaign, 120);
  assert.equal(nanjingMissionVoice(campaign), null);
  activateNanjingDock(campaign);
  assert.equal(nanjingMissionVoice(campaign), 'nanjing-dock-3');
  advanceNanjingCampaign(campaign, 60);
  assert.equal(nanjingMissionVoice(campaign), 'nanjing-dock-2');
  assert.equal(nanjingMissionVoice(campaign), null);
  assert.equal(nanjingMissionVoice(createNanjingCampaign()), null);
});

test('evacuation reminder is issued once when the player may board, even with troops left ashore', () => {
  const campaign = createNanjingCampaign();
  assert.equal(nanjingEvacuationVoice(campaign, true), null);
  campaign.stage = 'withdrawal-to-boats';
  assert.equal(nanjingEvacuationVoice(campaign, false), null);
  assert.equal(nanjingEvacuationVoice(campaign, true), 'nanjing-depart-now');
  assert.equal(nanjingEvacuationVoice(campaign, true), null);
  const alreadyReady = createNanjingCampaign();
  alreadyReady.stage = 'withdrawal-to-boats'; alreadyReady.requiredAISquads = 0;
  assert.equal(nanjingEvacuationVoice(alreadyReady, true), 'nanjing-depart-now');
  assert.equal(nanjingEvacuationVoice(alreadyReady, true), null);
  alreadyReady.playerBoardingBoatId = 0;
  assert.equal(nanjingEvacuationVoice(alreadyReady, true), null);
});

test('Nanjing campaign uses dedicated gate, dock, and three-direction assault positions', () => {
  assert.equal(NANJING_OBJECTIVES.length, 2);
  assert.equal(NANJING_OBJECTIVES[0].name, '中华门第二道门内西侧');
  assert.equal(NANJING_OBJECTIVES[1].name, '上新河渡口');
  assert.equal(NANJING_OBJECTIVES.filter(point => point.capturePoint).length, 1);
  assert.equal(NANJING_OBJECTIVES.find(point => point.id === 'gate').capturePoint, true);
  assert.equal(NANJING_OBJECTIVES.find(point => point.id === 'dock').capturePoint, false);
  assert.equal(NANJING_SPAWNS.find(spawn => spawn.id === 'nanjing-gate').team, 'friendly');
  assert.deepEqual(
    NANJING_SPAWNS.filter(spawn => spawn.team === 'friendly' && spawn.kind === 'base' && spawn.id.startsWith('nanjing-gate') && !spawn.initialOnly)
      .map(spawn => spawn.name),
    ['中华门北墙内侧', '中华门北侧城墙 · 反扑阵地', '中华门东侧城墙', '中华门东侧藏兵洞'],
  );
  assert.ok(NANJING_SPAWNS.filter(spawn => ['nanjing-gate-wall', 'nanjing-gate-cave'].includes(spawn.id)).every(spawn => spawn.aiOnly));
  assert.ok(NANJING_SPAWNS.filter(spawn => spawn.initialOnly).every(spawn => !isNanjingSpawnAvailable(spawn, false)));
  assert.deepEqual(
    NANJING_SPAWNS.filter(spawn => spawn.team === 'friendly' && !spawn.aiOnly &&
      isNanjingSpawnAvailable(spawn, false)).map(spawn => spawn.id),
    ['nanjing-gate', 'nanjing-gate-north-wall'],
  );
  assert.deepEqual(
    NANJING_SPAWNS.filter(spawn => spawn.team === 'friendly' && !spawn.aiOnly &&
      isNanjingSpawnAvailable(spawn, true)).map(spawn => spawn.id),
    ['nanjing-west-dock', 'nanjing-west-dock-south'],
  );
  assert.deepEqual([1, 2, 3, 4].map(nanjingDockSpawnId),
    ['nanjing-west-dock', 'nanjing-west-dock-south', 'nanjing-west-dock', 'nanjing-west-dock-south']);
  assert.deepEqual(
    ['nanjing-north-1', 'nanjing-east-1', 'nanjing-south-1'].filter(id => NANJING_SPAWNS.some(spawn => spawn.id === id)),
    ['nanjing-north-1', 'nanjing-east-1', 'nanjing-south-1'],
  );
  assert.equal(NANJING_SPAWNS.filter(spawn => spawn.team === 'enemy').length, 27);
});

test('three-minute gate defense ends reinforcements and waits for withdrawal to finish', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS);
  assert.equal(campaign.reinforcementStopped, false);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS - 1);
  assert.equal(campaign.stage, 'gate-defense');
  advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'withdrawal');
  assert.equal(campaign.reinforcementStopped, true);
  assert.equal(campaign.stageRemaining, 0);
  advanceNanjingCampaign(campaign, 600);
  assert.equal(campaign.stage, 'withdrawal', 'dock clock must not run while the player is still en route');
  assert.equal(activateNanjingDock(campaign), true);
  assert.equal(campaign.stage, 'dock-defense');
  assert.equal(campaign.stageRemaining, NANJING_STAGE_SECONDS);
  assert.equal(campaign.reinforcementStopped, false, 'dock attack must allow its own reinforcements');
  assert.equal(activateNanjingDock(campaign), false);
});

test('withdrawal triggers after the west gate or within 20 meters of the dock entrance', () => {
  for (const point of [
    { x: -74.19, y: 0, z: -60 }, { x: -74.2, y: 0, z: -89 },
    { x: NANJING_DOCK_ENTRY_X + 20.01, y: 0, z: NANJING_DOCK.z },
    { x: NANJING_DOCK_ENTRY_X, y: 2.4, z: NANJING_DOCK.z },
    { x: NANJING_DOCK_ENTRY_X, y: -1.01, z: NANJING_DOCK.z },
    { x: NaN, y: 0, z: -60 }, null,
  ]) assert.equal(nanjingDockApproachReached(point), false, JSON.stringify(point));
  for (const point of [
    { x: -74.2, y: 0, z: -60 }, { x: -75, y: .5, z: -63.4 },
    { x: NANJING_DOCK_ENTRY_X + 20, y: 0, z: NANJING_DOCK.z },
    { x: NANJING_DOCK_ENTRY_X, y: -1, z: NANJING_DOCK.z + 20 },
    { x: NANJING_DOCK_ENTRY_X + 12, y: 2.39, z: NANJING_DOCK.z - 16 },
  ]) assert.equal(nanjingDockApproachReached(point), true, JSON.stringify(point));
});

test('dock evacuation keeps the player last and distinguishes successful escape from being overrun', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  activateNanjingDock(campaign);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  assert.equal(campaign.stage, 'withdrawal-to-boats');
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), false);
  for (let index = 0; index < 4; index++) {
    assert.equal(recordNanjingSquadEvacuation(campaign, `ai-${index}`), true);
  }
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai-0'), false);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), true);
  assert.equal(campaign.outcome, 'evacuated');

  const fallen = createNanjingCampaign();
  fallen.openingAssaultReleased = true;
  overrunNanjingDock(fallen);
  assert.equal(fallen.outcome, 'fallen');
});

test('confirmed player departure finishes even if civilian counts change after boarding', () => {
  const campaign = createNanjingCampaign();
  campaign.stage = 'withdrawal-to-boats';
  campaign.playerBoardingBoatId = 1;
  campaign.civiliansWaiting = 1;
  campaign.civiliansAboard = 2;
  const player = { health: 100, playerUnit: true, tactics: { nanjingFerry: { phase: 'aboard', ferryId: 1 } } };
  const ferry = { position: { x: -101 }, userData: { ferryId: 1, originX: -100,
    state: 'docked', troopPassengers: [{ actor: player }] } };
  assert.equal(recordNanjingPlayerDeparture(campaign, ferry, player), false);
  ferry.userData.state = 'outbound';
  ferry.position.x = -100.5;
  assert.equal(recordNanjingPlayerDeparture(campaign, ferry, player), false);
  ferry.position.x = -101;
  ferry.userData.troopPassengers = [];
  assert.equal(recordNanjingPlayerDeparture(campaign, ferry, player), false);
  ferry.userData.troopPassengers = [{ actor: player }];
  assert.equal(recordNanjingPlayerDeparture(campaign, ferry, player), true);
  assert.equal(campaign.outcome, 'evacuated');
  assert.equal(campaign.civiliansWaiting, 1);
  assert.equal(campaign.civiliansAboard, 2);
  assert.equal(recordNanjingPlayerDeparture(campaign, ferry, player), false);
});

test('civilians board five ten-person boats without losing count', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  assert.equal(campaign.boats.length, NANJING_BOAT_COUNT);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  assert.equal(activateNanjingDock(campaign), true);
  registerCivilianArrival(campaign, 23);
  assert.equal(registerCivilianCasualties(campaign, 3), 3);
  for (let index = 0; index < NANJING_BOAT_CAPACITY; index++) assert.equal(boardCivilian(campaign, 0), true);
  assert.equal(campaign.civiliansEvacuated, 0, 'boarding is not a completed crossing');
  assert.equal(campaign.civiliansAboard, NANJING_BOAT_CAPACITY);
  assert.equal(campaign.boats[0].returning, true);
  assert.equal(boardCivilian(campaign, 0), false);
  assert.equal(returnNanjingBoat(campaign, 0), false, 'a loaded boat cannot return without completing the crossing');
  assert.equal(completeNanjingCrossing(campaign, 0), true);
  assert.equal(completeNanjingCrossing(campaign, 0), false, 'crossings cannot be counted twice');
  assert.equal(returnNanjingBoat(campaign, 0), true);
  for (let index = 0; index < NANJING_BOAT_CAPACITY; index++) assert.equal(boardCivilian(campaign, 1), true);
  assert.equal(completeNanjingCrossing(campaign, 1), true);
  assert.equal(campaign.civiliansEvacuated, 20);
  assert.equal(campaign.civiliansWaiting, 0);
  assert.equal(campaign.civiliansAboard, 0);
  assert.equal(campaign.civiliansArrived, campaign.civiliansEvacuated + campaign.civilianCasualties +
    campaign.civiliansWaiting + campaign.civiliansAboard);
});

test('civilians can gather at the dock but cannot board or depart before withdrawal reaches the exit', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  registerCivilianArrival(campaign, 5);
  assert.equal(boardCivilian(campaign, 0), false);
  assert.equal(departNanjingBoat(campaign, 0), false);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  assert.equal(campaign.stage, 'withdrawal');
  assert.equal(boardCivilian(campaign, 0), false);
  assert.equal(activateNanjingDock(campaign), true);
  assert.equal(boardCivilian(campaign, 0), true);
  assert.equal(campaign.civiliansWaiting, 4);
});

test('the last partially loaded boat can cross and civilians must be safe before any squad withdraws', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  activateNanjingDock(campaign);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  campaign.requiredAISquads = 1;
  registerCivilianArrival(campaign, 7);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai'), false);
  for (let index = 0; index < 7; index++) boardCivilian(campaign, 0);
  assert.equal(campaign.civiliansEvacuated, 0);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai'), false);
  assert.equal(departNanjingBoat(campaign, 0), true);
  assert.equal(departNanjingBoat(campaign, 0), false);
  completeNanjingCrossing(campaign, 0);
  assert.equal(campaign.civiliansEvacuated, 7);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), false);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai'), true);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), true);
  assert.equal(campaign.outcome, 'evacuated');
});

test('a dock overrun is terminal and en-route civilian losses do not subtract from the dock queue', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  registerCivilianArrival(campaign, 5);
  registerCivilianCasualties(campaign, 2, false);
  assert.equal(campaign.civiliansWaiting, 5);
  assert.equal(campaign.civilianCasualties, 2);
  assert.equal(campaign.civilianEnRouteCasualties, 2);
  registerCivilianCasualties(campaign, 1);
  assert.equal(campaign.civiliansWaiting, 4);
  assert.equal(campaign.civilianCasualties, 3);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  activateNanjingDock(campaign);
  advanceNanjingCampaign(campaign, NANJING_STAGE_SECONDS);
  campaign.requiredAISquads = 0;
  overrunNanjingDock(campaign);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), false);
  assert.equal(campaign.outcome, 'fallen');
});

test('a complete six-minute defense waits for arrival, actual crossings, and surviving AI squads', () => {
  const campaign = createNanjingCampaign();
  campaign.openingAssaultReleased = true;
  for (let second = 0; second < NANJING_STAGE_SECONDS - 1; second++) advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'gate-defense');
  assert.equal(campaign.stageRemaining, 1);
  assert.equal(activateNanjingDock(campaign), false);
  advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'withdrawal');
  for (let second = 0; second < 90; second++) advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'withdrawal');
  assert.equal(campaign.dockActivated, false);
  assert.equal(activateNanjingDock(campaign), true);
  registerCivilianArrival(campaign, 57);
  registerCivilianCasualties(campaign, 4);
  for (let boat = 0; boat < NANJING_BOAT_COUNT; boat++) {
    for (let seat = 0; seat < NANJING_BOAT_CAPACITY; seat++) boardCivilian(campaign, boat);
  }
  assert.equal(campaign.civiliansEvacuated, 0);
  assert.equal(campaign.civiliansAboard, 50);
  for (let boat = 0; boat < NANJING_BOAT_COUNT; boat++) {
    completeNanjingCrossing(campaign, boat);
    returnNanjingBoat(campaign, boat);
  }
  for (let seat = 0; seat < 3; seat++) boardCivilian(campaign, 0);
  for (let second = 0; second < NANJING_STAGE_SECONDS - 1; second++) advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'dock-defense');
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai-0'), false);
  advanceNanjingCampaign(campaign, 1);
  assert.equal(campaign.stage, 'withdrawal-to-boats');
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai-0'), false);
  departNanjingBoat(campaign, 0);
  completeNanjingCrossing(campaign, 0);
  assert.equal(campaign.civiliansEvacuated, 53);
  assert.equal(campaign.civiliansEvacuated + campaign.civilianCasualties, 57);
  campaign.requiredAISquads = 2;
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai-0'), true);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), false);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'ai-1'), true);
  assert.equal(recordNanjingSquadEvacuation(campaign, 'player', true), true);
  assert.equal(advanceNanjingCampaign(campaign, 1), 'evacuated');
});

test('campaign rejects invalid time and civilian counts', () => {
  const campaign = createNanjingCampaign();
  assert.throws(() => advanceNanjingCampaign(campaign, -1), RangeError);
  assert.throws(() => registerCivilianArrival(campaign, 1.5), RangeError);
  assert.throws(() => registerCivilianCasualties(campaign, -1), RangeError);
});

test('friendly AI boarding readiness does not wait for river crossings or falsely count boarded squads as already evacuated', () => {
  const campaign = createNanjingCampaign();
  campaign.stage = 'withdrawal-to-boats'; campaign.dockActivated = true; campaign.requiredAISquads = 2;
  assert.equal(nanjingAISquadsBoarded(campaign), false);
  assert.equal(recordNanjingAISquadBoarding(campaign, 'ai-a'), true);
  assert.equal(nanjingAISquadsBoarded(campaign), false);
  assert.equal(recordNanjingAISquadBoarding(campaign, 'ai-b'), true);
  assert.equal(nanjingAISquadsBoarded(campaign), true);
  assert.equal(nanjingAIBoardedCount(campaign), 2);
  assert.equal(campaign.evacuatedSquads.length, 0);
  assert.equal(recordNanjingAISquadBoarding(campaign, 'ai-b'), false);
  recordNanjingSquadEvacuation(campaign, 'ai-a');
  assert.equal(nanjingAIBoardedCount(campaign), 2, 'crossing must not double-count the same AI formation');
});
