import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPES, circleBlocked, canDeploySquad } from '../src/core.js';
import { makeBaseSpawns, groundSpawnCandidates, SPAWN_RULES } from '../src/spawns.js';
import { makeTownLayout } from '../src/town-layout.js';
import { BATTLE_RULES, battleRoster, nanjingBattleRoster, stagingSpawns, formationPositions, validateRoster, armySummary, FormationPlacementError, reinforcementDue, battleSpawn, holdDestination, infantryLoadout, sectionOffset } from '../src/battle-roster.js';

test('default armies keep ten units and 110/98 people with enemy armor and three-plane aviation', () => {
  const roster = battleRoster();
  validateRoster(roster);
  assert.equal(TYPES.infantry.members, 11);
  assert.equal(roster.length, 20);
  assert.equal(roster.filter(unit => unit.player).length, 1);
  assert.equal(roster.filter(unit => unit.team === 'friendly' && unit.type === 'infantry').length, 10);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.type === 'infantry').length, 8);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.type === 'tank').length, 1);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.type === 'plane').length, 1);
  for (const type of ['infantry', 'tank', 'plane']) {
    const army = battleRoster(type);
    const count = team => army.filter(unit => unit.team === team).reduce((sum, unit) => sum + (unit.memberCount ?? 4), 0);
    assert.equal(count('friendly'), 110);
    assert.equal(count('enemy'), 98);
  }
});
test('both maps use three-plane enemy squads and replace only a whole wiped squad after the existing cooldown', () => {
  for (const roster of [battleRoster(), nanjingBattleRoster()]) {
    const unit = roster.find(formation => formation.team === 'enemy' && formation.type === 'plane');
    assert.equal(unit.aircraftCount, 3); assert.equal(unit.memberCount, 3);
    for (let wave = 0; wave < 5; wave++) {
      unit.members = [{ health: 0 }, { health: 0 }, { health: 100 }];
      unit.respawnAt = wave * 30 + BATTLE_RULES.respawnSeconds;
      assert.equal(reinforcementDue(unit, wave * 30 + 100), false);
      unit.members[2].health = 0;
      assert.equal(reinforcementDue(unit, unit.respawnAt - .01), false);
      assert.equal(reinforcementDue(unit, unit.respawnAt), true);
    }
  }
});
test('Nanjing roster stays isolated from the default ten-versus-ten battle roster', () => {
  const roster = nanjingBattleRoster();
  assert.equal(roster.filter(unit => unit.team === 'friendly').length, 5);
  assert.equal(roster.filter(unit => unit.team === 'friendly' && unit.player).length, 1);
  assert.equal(roster.filter(unit => unit.team === 'friendly' && unit.reserve).length, 2);
  assert.equal(roster.filter(unit => unit.team === 'enemy').length, 10);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.type === 'infantry').length, 8);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.variant === 'chi-ha').length, 1);
  assert.equal(roster.filter(unit => unit.team === 'enemy' && unit.aerialSupport).length, 1);
  assert.ok(roster.filter(unit => unit.team === 'enemy').every(unit => unit.reserve),
    'Nanjing attackers remain in reserve until the opening refugees cross the river');
  assert.throws(() => nanjingBattleRoster('tank'), /infantry squad/);
  assert.equal(battleRoster().length, 20);
});
test('a single selected vehicle replaces one friendly platoon and vehicle caps reject overbooking', () => {
  const roster = battleRoster('tank');
  assert.equal(roster.filter(unit => unit.team === 'friendly' && unit.type === 'infantry').length, 9);
  roster[1].type = 'plane';
  validateRoster(roster);
  roster[2].type = 'tank';
  assert.throws(() => validateRoster(roster), /vehicle limit/);
});
test('all 198 staged infantry have clear, separated, registered spawn positions', () => {
  const roster = battleRoster(), spawns = [...makeBaseSpawns(), ...stagingSpawns()], obstacles = makeTownLayout().obstacles, occupied = [];
  for (const unit of roster.filter(unit => unit.type === 'infantry')) {
    const spawn = spawns.find(point => point.id === unit.spawnId);
    assert.ok(spawn && spawn.team === unit.team);
    const positions = formationPositions(spawn, TYPES.infantry.members, obstacles, occupied);
    assert.equal(positions.length, 11);
    for (const point of positions) {
      assert.equal(circleBlocked(point.x, point.z, .48, obstacles), false);
      assert.ok(occupied.every(other => Math.hypot(point.x - other.x, point.z - other.z) >= 1.25));
      occupied.push(point);
    }
  }
  assert.equal(occupied.length, 198);
});
test('both infantry squads replace one ordinary rifleman with an engineer while keeping their existing specialists', () => {
  for (const team of ['friendly', 'enemy']) {
    const loadouts = Array.from({ length: TYPES.infantry.members }, (_, index) => infantryLoadout(team, index));
    assert.deepEqual(loadouts[0], { role: team === 'friendly' ? 'mortarman' : 'grenade-discharger', model: 'rifle' });
    const engineerIndex = team === 'friendly' ? 1 : 3;
    assert.deepEqual(loadouts[engineerIndex], { role: 'engineer', model: 'rifle' });
    assert.ok(loadouts.slice(team === 'friendly' ? 1 : 2, team === 'friendly' ? 9 : 8)
      .every(item => ['rifleman', 'engineer'].includes(item.role) && item.model === 'rifle' ||
        team === 'friendly' && item.role === 'assault' && item.model === 'sigm1920'));
    assert.deepEqual(loadouts[9], { role: 'sniper', model: 'sniper' });
    assert.equal(loadouts.filter(item => item.role === 'rifleman').length, team === 'friendly' ? 6 : 5);
    assert.equal(loadouts.filter(item => item.role === 'assault').length, team === 'friendly' ? 1 : 0);
    assert.deepEqual(loadouts[10], { role: 'machine-gunner', model: team === 'friendly' ? 'zb26' : 'type11' });
    assert.equal(loadouts.filter(item => item.role === 'engineer').length, 1);
    for (let index = 0; index < 10; index++) assert.deepEqual(sectionOffset(index),
      { x: (index % 5 - 2) * 1.15, z: Math.floor(index / 5) * 1.4 - .7 });
    assert.deepEqual(sectionOffset(10), { x: 0, z: 2.1 });
    for (const type of ['mortar', 'tank', 'plane']) for (const index of [0, 9, 10]) {
      assert.equal(infantryLoadout(team, index, type).model, 'rifle');
    }
    assert.deepEqual(infantryLoadout(team, 20), team === 'friendly' ? loadouts[9] : { role: 'rifleman', model: 'rifle' },
      'friendly additional sections retain their roles; extra enemy members are ordinary riflemen');
  }
  assert.throws(() => infantryLoadout('unknown', 0), /Invalid/);
});
test('blocked staging fails explicitly instead of reducing the member count', () => {
  assert.throws(() => formationPositions({ id: 'blocked', x: 0, z: 0 }, 30,
    [{ minX: -40, maxX: 40, minZ: -40, maxZ: 40 }]), FormationPlacementError);
  assert.throws(() => formationPositions({ id: 'hostile', x: 0, z: 0 }, 30, [], [],
    [{ x: 0, z: 0, health: 100 }]), FormationPlacementError);
});

test('ordered placement matches the previous collision-first algorithm across floors, danger and occupied positions', () => {
  function previous(point, count, obstacles, occupied, hostiles) {
    let candidates = [];
    if (point.layout === 'wall' || point.layout === 'cave') {
      const columns = point.layout === 'wall' ? 2 : 3;
      if (point.layout === 'wall' && point.formationZones?.length) {
        for (const zone of point.formationZones) {
          const rows = Math.floor((zone.maxZ - zone.minZ - .96) / 1.4) + 1;
          const firstZ = zone.minZ + ((zone.maxZ - zone.minZ) - (rows - 1) * 1.4) / 2;
          for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
            const x = point.x + (column - (columns - 1) / 2) * 1.4, z = firstZ + row * 1.4;
            candidates.push({ x, z, score: (x - point.x) ** 2 + (z - point.z) ** 2 });
          }
        }
      } else {
        const rows = Math.ceil(count / columns);
        for (let index = 0; index < count; index++) {
          const column = index % columns, row = Math.floor(index / columns);
          const across = (column - (columns - 1) / 2) * 1.4, along = (row - (rows - 1) / 2) * 1.4;
          candidates.push({ x: point.x + (point.formationAxis === 'x' ? along : across),
            z: point.z + (point.formationAxis === 'x' ? across : along), score: column * column + row * row });
        }
      }
    } else candidates = groundSpawnCandidates(point);
    const feetY = point.altitude ?? 0;
    const clearance = point.permanent || point.allowNearbyEnemies ? 1.25 : SPAWN_RULES.enemyBlockRadius;
    candidates = candidates.filter(candidate => {
      if (point.deploymentZone && (candidate.x < point.deploymentZone.minX || candidate.x > point.deploymentZone.maxX ||
        candidate.z < point.deploymentZone.minZ || candidate.z > point.deploymentZone.maxZ)) return false;
      return !circleBlocked(candidate.x, candidate.z, .48, obstacles, feetY) && !hostiles.some(actor =>
        actor.health > 0 && Math.abs((actor.position?.y ?? actor.altitude ?? 0) - feetY) < 4 &&
        Math.hypot((actor.position?.x ?? actor.x) - candidate.x, (actor.position?.z ?? actor.z) - candidate.z) < clearance);
    });
    if (point.allowNearbyEnemies) {
      const nearby = hostiles.filter(actor => actor.health > 0 &&
        Math.abs((actor.position?.y ?? actor.altitude ?? 0) - feetY) < 4);
      for (const candidate of candidates) {
        let nearest = Infinity;
        for (const actor of nearby) nearest = Math.min(nearest,
          Math.hypot((actor.position?.x ?? actor.x) - candidate.x, (actor.position?.z ?? actor.z) - candidate.z));
        candidate.danger = Math.max(0, SPAWN_RULES.enemyBlockRadius - nearest);
      }
    }
    candidates.sort((a, b) => (a.danger ?? 0) - (b.danger ?? 0) || a.score - b.score || a.z - b.z || a.x - b.x);
    const placed = [];
    for (const candidate of candidates) {
      if ([...occupied, ...placed].some(other => Math.abs((other.y ?? feetY) - feetY) < 1.75 &&
        Math.hypot(candidate.x - other.x, candidate.z - other.z) < 1.25)) continue;
      placed.push({ x: candidate.x, z: candidate.z });
      if (placed.length === count) return placed;
    }
    throw new FormationPlacementError('blocked');
  }
  let seed = 1938, successes = 0, failures = 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const offset = () => (random() - .5) * 26;
  const outcome = run => {
    try { successes++; return run(); }
    catch (error) {
      successes--;
      if (!(error instanceof FormationPlacementError)) throw error;
      failures++; return 'blocked';
    }
  };
  for (let scenario = 0; scenario < 100; scenario++) {
    const x = scenario % 11 === 0 ? 103 : 0, z = 0, altitude = scenario % 3 === 0 ? 6 : 0;
    const point = { id: `placement-${scenario}`, x, z, altitude,
      permanent: scenario % 4 === 0, allowNearbyEnemies: scenario % 5 === 0 };
    if (scenario % 4 === 1) point.layout = 'cave';
    if (scenario % 4 === 2) { point.layout = 'wall'; point.formationAxis = 'x'; }
    if (scenario % 4 === 3) {
      point.layout = 'wall'; point.formationZones = [{ minZ: -8, maxZ: 8 }, { minZ: 10, maxZ: 15 }];
    }
    if (scenario % 7 === 0) point.deploymentZone = { minX: x - 8, maxX: x + 8, minZ: -8, maxZ: 8 };
    const obstacles = Array.from({ length: 10 }, () => {
      const cx = x + offset(), cz = offset(), bottom = random() < .5 ? 0 : 6;
      return { minX: cx - .5, maxX: cx + .5, minZ: cz - .5, maxZ: cz + .5, minY: bottom, height: bottom + 2 };
    });
    const occupied = Array.from({ length: 6 }, () => ({ x: x + offset(), z: offset(), y: random() < .5 ? altitude : altitude + 4 }));
    const hostiles = Array.from({ length: 6 }, (_, index) => {
      const position = { x: x + offset(), z: offset(), y: random() < .5 ? altitude : altitude + 5 };
      return index % 2 ? { ...position, altitude: position.y, health: index === 1 ? 0 : 100 } : { position, health: 100 };
    });
    const args = [point, 11, obstacles, occupied, hostiles];
    assert.deepEqual(outcome(() => formationPositions(...args)), outcome(() => previous(...args)), point.id);
  }
  assert.ok(successes > 0 && failures > 0);
});
test('army counters derive from living members, not roster labels or desired counts', () => {
  const roster = battleRoster();
  for (const unit of roster) unit.members = Array.from({ length: 11 }, () => ({ health: 100 }));
  assert.deepEqual(armySummary(roster, 'friendly'), { units: 10, rosterUnits: 10, alive: 110, vehicles: 0 });
  roster[0].members[0].health = 0;
  assert.equal(armySummary(roster, 'friendly').alive, 109);
  roster[0].members.forEach(actor => { actor.health = 0; });
  assert.equal(armySummary(roster, 'friendly').units, 9);
  const survivors = Array.from({ length: BATTLE_RULES.infantryMembers }, (_, index) => ({ health: index === 10 ? 1 : 0 }));
  assert.equal(canDeploySquad('dead', survivors), false);
  survivors[10].health = 0;
  assert.equal(canDeploySquad('dead', survivors), true);
});
test('autonomous reinforcement waits for a full wipe and cooldown, never uses a retired rally', () => {
  const unit = battleRoster().find(item => item.team === 'enemy' && item.index === 0);
  unit.members = Array.from({ length: 11 }, () => ({ health: 0 }));
  unit.respawnAt = 17;
  assert.equal(reinforcementDue(unit, 16.99), false);
  unit.members[10].health = 1;
  assert.equal(reinforcementDue(unit, 20), false);
  unit.members[10].health = 0;
  assert.equal(reinforcementDue(unit, 20), true);
  const rally = { id: 'enemy-rally-test', team: 'enemy', kind: 'rally', health: 120, x: -48, z: -53 };
  const points = [...makeBaseSpawns(), rally];
  assert.equal(battleSpawn(unit, points, [], []).id, 'japan-base');
  assert.equal(battleSpawn(unit, points, [{ x: -48, z: -53, health: 100 }], []).id, 'japan-base');
  unit.player = true;
  assert.equal(reinforcementDue(unit, 20), false, 'player deployment never silently respawns');
});
test('a dismounted member holds their actual exit point rather than applying a squad offset into the hull', () => {
  const actor = { index: 0, orderPoint: { x: 3.1, z: 82.3 }, personalHold: true };
  assert.deepEqual(holdDestination(actor), actor.orderPoint);
  actor.personalHold = false;
  assert.notDeepEqual(holdDestination(actor), actor.orderPoint);
});
