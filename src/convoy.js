import { MOUNTAIN_AMBUSH_ROUTE_LENGTH, mountainRoutePoint } from './mountain-ambush-layout.js';

export const CONVOY_RULES = Object.freeze({ count: 6, gap: 17, cruiseSpeed: 3.1, stopHealthRatio: .55,
  blockedGap: 13, rearEscapeSpeed: 4.35, rearEscapeFrom: 3,
  bypassApproach: 15, bypassClear: 8, bypassOffset: 3.15 });

export function createConvoy() {
  return { elapsed: 0, trucks: Array.from({ length: CONVOY_RULES.count }, (_, index) => ({
    id: `mountain-truck-${index + 1}`, index, distance: -index * CONVOY_RULES.gap,
    speed: 0, state: 'moving', escaped: false, bypassId: null, laneOffset: 0,
  })) };
}

export function truckMobility(vehicle) {
  if (!vehicle || !Number.isFinite(vehicle.health) || !Number.isFinite(vehicle.maxHealth) || vehicle.maxHealth <= 0)
    throw new RangeError('Truck mobility requires finite vehicle health');
  if (vehicle.health <= 0) return 0;
  const zones = vehicle.damageZones ?? {};
  const engine = Math.max(0, Number(zones.engine) || 0), runningGear = Math.max(0, Number(zones.runningGear) || 0);
  const cab = Math.max(0, Number(zones.cab) || 0);
  return Math.max(.25, 1 - Math.min(.5, engine / 90 * .5) - Math.min(.35, runningGear / 75 * .35) -
    Math.min(.1, cab / 80 * .1));
}

const smoother = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

function bypassOffset(record, obstacle) {
  const relative = record.distance - obstacle.distance;
  if (relative <= -CONVOY_RULES.bypassApproach || relative >= CONVOY_RULES.bypassClear) return 0;
  const enter = smoother((relative + CONVOY_RULES.bypassApproach) / (CONVOY_RULES.bypassApproach - 4));
  const leave = 1 - smoother((relative - 4) / (CONVOY_RULES.bypassClear - 4));
  return CONVOY_RULES.bypassOffset * Math.min(enter, leave);
}

function closestAhead(records, record, states) {
  return records.filter(other => other !== record && states.includes(other.state) && other.distance > record.distance)
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
}

export function advanceConvoy(convoy, dt, vehicles, { ambushStarted = false } = {}) {
  if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid convoy step');
  convoy.elapsed += dt;
  const events = [];
  for (let index = 0; index < convoy.trucks.length; index++) {
    const record = convoy.trucks[index], vehicle = vehicles.get?.(record.id) ?? vehicles[record.id];
    if (!vehicle) continue;
    if (vehicle.health <= 0 && !['destroyed', 'escaped'].includes(record.state)) {
      record.state = 'destroyed'; record.speed = 0; vehicle.speed = 0;
      events.push({ type: 'destroyed', index });
      continue;
    }
    if (record.state !== 'moving') continue;
    let obstacle = record.bypassId ? convoy.trucks.find(truck => truck.id === record.bypassId) : null;
    if (obstacle && record.distance >= obstacle.distance + CONVOY_RULES.bypassClear) {
      record.bypassId = null; obstacle = null;
    }
    const roadBlock = closestAhead(convoy.trucks, record, ['destroyed']);
    const stopped = closestAhead(convoy.trucks, record, ['stopped']);
    if (!obstacle && stopped && stopped.distance - record.distance < CONVOY_RULES.blockedGap)
      record.bypassId = stopped.id, obstacle = stopped;
    const damaged = ambushStarted && vehicle.health / vehicle.maxHealth <= CONVOY_RULES.stopHealthRatio;
    const blocked = ambushStarted && roadBlock && roadBlock.distance - record.distance < CONVOY_RULES.blockedGap &&
      (!obstacle || record.distance < roadBlock.distance);
    if (damaged || blocked) {
      record.state = 'stopped'; record.speed = 0; record.laneOffset = 0; vehicle.speed = 0;
      events.push({ type: 'stopped', index, reason: damaged ? 'damage' : 'blocked' });
      continue;
    }
    const leader = closestAhead(convoy.trucks, record, ['moving']);
    const gap = leader ? leader.distance - record.distance : Infinity;
    const freeSpeed = ambushStarted && index >= CONVOY_RULES.rearEscapeFrom
      ? CONVOY_RULES.rearEscapeSpeed : CONVOY_RULES.cruiseSpeed;
    const mobileSpeed = freeSpeed * truckMobility(vehicle);
    const target = gap < CONVOY_RULES.gap ? Math.max(0, mobileSpeed * (gap - 7) / 10) : mobileSpeed;
    record.speed += (target - record.speed) * Math.min(1, dt * 1.8);
    record.distance += record.speed * dt;
    const point = mountainRoutePoint(record.distance);
    record.laneOffset = obstacle ? bypassOffset(record, obstacle) : 0;
    Object.assign(vehicle.position, { x: point.x + Math.cos(point.heading) * record.laneOffset,
      z: point.z - Math.sin(point.heading) * record.laneOffset });
    if (obstacle && record.distance >= obstacle.distance + CONVOY_RULES.bypassClear) record.bypassId = null;
    vehicle.heading = point.heading; vehicle.speed = record.speed; vehicle.trackDistance += record.speed * dt;
    if (record.distance >= MOUNTAIN_AMBUSH_ROUTE_LENGTH + 1) {
      record.state = 'escaped'; record.escaped = true; events.push({ type: 'escaped', index });
    }
  }
  return events;
}

