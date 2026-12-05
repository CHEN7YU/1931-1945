import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceConvoy, CONVOY_RULES, createConvoy, truckMobility } from '../src/convoy.js';
import { MOUNTAIN_AMBUSH_ROUTE_LENGTH } from '../src/mountain-ambush-layout.js';

const vehiclesFor = convoy => new Map(convoy.trucks.map(truck => [truck.id, {
  id: truck.id, health: 220, maxHealth: 220, speed: 0, trackDistance: 0,
  heading: 0, position: { x: 0, y: 0, z: 0 },
}]));

test('convoy owns six ordered trucks and preserves separation while moving', () => {
  const convoy = createConvoy(), vehicles = vehiclesFor(convoy);
  assert.equal(convoy.trucks.length, 6);
  assert.deepEqual(convoy.trucks.map((truck, index) => truck.distance + index * CONVOY_RULES.gap), [0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < 100; i++) advanceConvoy(convoy, .05, vehicles);
  for (let index = 1; index < convoy.trucks.length; index++)
    assert.ok(convoy.trucks[index - 1].distance - convoy.trucks[index].distance > 10);
});

test('damage stops a truck once while a healthy follower uses the open road shoulder to pass', () => {
  const convoy = createConvoy(), vehicles = vehiclesFor(convoy);
  vehicles.get(convoy.trucks[0].id).health = 100;
  let events = advanceConvoy(convoy, .1, vehicles, { ambushStarted: true });
  assert.deepEqual(events.map(event => event.type), ['stopped']);
  events = advanceConvoy(convoy, .1, vehicles, { ambushStarted: true });
  assert.equal(events.length, 0);
  let alongside = false;
  for (let i = 0; i < 400 && convoy.trucks[1].distance < convoy.trucks[0].distance + CONVOY_RULES.bypassClear; i++) {
    advanceConvoy(convoy, .05, vehicles, { ambushStarted: true });
    if (Math.abs(convoy.trucks[0].distance - convoy.trucks[1].distance) < .7) {
      alongside = true;
      const lead = vehicles.get(convoy.trucks[0].id), follower = vehicles.get(convoy.trucks[1].id);
      assert.ok(Math.hypot(lead.position.x - follower.position.x, lead.position.z - follower.position.z) > 2.8,
        'passing trucks use enough lateral separation to avoid interpenetration');
    }
  }
  assert.equal(alongside, true);
  assert.equal(convoy.trucks[1].state, 'moving');
  assert.ok(convoy.trucks[1].distance > convoy.trucks[0].distance);
  assert.equal(convoy.trucks[1].bypassId, null);
});

test('a destroyed moving or stopped truck resolves once and becomes a road block', () => {
  const convoy = createConvoy(), vehicles = vehiclesFor(convoy);
  vehicles.get(convoy.trucks[0].id).health = 0;
  let events = advanceConvoy(convoy, .1, vehicles, { ambushStarted: true });
  assert.deepEqual(events, [{ type: 'destroyed', index: 0 }]);
  assert.equal(convoy.trucks[0].state, 'destroyed');
  assert.equal(advanceConvoy(convoy, .1, vehicles, { ambushStarted: true }).length, 0);
  for (let i = 0; i < 300 && convoy.trucks[1].state === 'moving'; i++)
    advanceConvoy(convoy, .05, vehicles, { ambushStarted: true });
  assert.equal(convoy.trucks[1].state, 'stopped');

  const second = createConvoy(), secondVehicles = vehiclesFor(second);
  secondVehicles.get(second.trucks[0].id).health = 100;
  advanceConvoy(second, .1, secondVehicles, { ambushStarted: true });
  secondVehicles.get(second.trucks[0].id).health = 0;
  events = advanceConvoy(second, .1, secondVehicles, { ambushStarted: true });
  assert.deepEqual(events, [{ type: 'destroyed', index: 0 }]);
});

test('a truck only escapes after its route distance crosses the actual west exit line', () => {
  const convoy = createConvoy(), vehicles = vehiclesFor(convoy), lead = convoy.trucks[0];
  lead.distance = MOUNTAIN_AMBUSH_ROUTE_LENGTH + .999;
  lead.speed = 0;
  assert.equal(advanceConvoy(convoy, 0, vehicles, { ambushStarted: true }).some(event =>
    event.type === 'escaped' && event.index === 0), false);
  assert.equal(lead.state, 'moving');
  const events = advanceConvoy(convoy, .1, vehicles, { ambushStarted: true });
  assert.deepEqual(events.filter(event => event.index === 0), [{ type: 'escaped', index: 0 }]);
  assert.equal(lead.state, 'escaped');
});

test('rear trucks accelerate after the ambush only while spacing remains clear', () => {
  const convoy = createConvoy(), vehicles = vehiclesFor(convoy);
  for (let index = 0; index < convoy.trucks.length; index++) convoy.trucks[index].distance = -index * 30;
  for (let step = 0; step < 20; step++) advanceConvoy(convoy, .05, vehicles, { ambushStarted: true });
  assert.ok(convoy.trucks[3].speed > convoy.trucks[0].speed);
  const rear = convoy.trucks[4], leader = convoy.trucks[3];
  rear.distance = leader.distance - 8;
  for (let step = 0; step < 20; step++) advanceConvoy(convoy, .05, vehicles, { ambushStarted: true });
  assert.ok(rear.speed < convoy.trucks[3].speed, 'the escape reaction still yields to a close leader');
  assert.ok(leader.distance - rear.distance > 7, 'rear acceleration never overlaps the leader');
});

test('localized engine and running-gear damage reduce speed more than cab or body hits', () => {
  const base = { health: 220, maxHealth: 220 };
  assert.equal(truckMobility(base), 1);
  const engine = truckMobility({ ...base, damageZones: { engine: 45 } });
  const wheels = truckMobility({ ...base, damageZones: { runningGear: 45 } });
  const cab = truckMobility({ ...base, damageZones: { cab: 45 } });
  const body = truckMobility({ ...base, damageZones: { body: 100 } });
  assert.ok(engine < cab && wheels < cab);
  assert.equal(body, 1);
  assert.equal(truckMobility({ ...base, health: 0 }), 0);
  assert.throws(() => truckMobility({ health: NaN, maxHealth: 220 }), /mobility/);

  const convoy = createConvoy(), vehicles = vehiclesFor(convoy);
  for (let index = 0; index < convoy.trucks.length; index++) convoy.trucks[index].distance = -index * 30;
  vehicles.get(convoy.trucks[0].id).damageZones = { engine: 45 };
  for (let step = 0; step < 30; step++) advanceConvoy(convoy, .05, vehicles, { ambushStarted: true });
  assert.ok(convoy.trucks[0].speed < convoy.trucks[1].speed, 'localized damage changes the simulated convoy speed');
});

