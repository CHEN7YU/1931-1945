const priorityRoles = new Map([
  ['officer', -34], ['machine-gunner', -30], ['mortarman', -27],
  ['grenade-discharger', -27], ['sniper', -22],
]);

function finiteDistance(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Mountain ambush target distance must be finite');
  return value;
}

function truckIndex(target) {
  if (Number.isInteger(target?.index) && target.type === 'truck') return target.index;
  if (Number.isInteger(target?.formation?.truckIndex)) return target.formation.truckIndex;
  const match = /^mountain-truck-(\d+)$/.exec(target?.vehicleId ?? target?.id ?? '');
  return match ? Number(match[1]) - 1 : null;
}

function sectorCenter(actor) {
  const index = actor?.formation?.index;
  if (!Number.isInteger(index) || index === 0) return null;
  if (index <= 2) return index === 1 ? 4 : 3;
  return Math.min(2, index - 3);
}

export function mountainAmbushTargetScore(actor, target, distance) {
  let score = finiteDistance(distance);
  if (!actor?.friendly || !target || target.health <= 0) return score;
  const vehicle = target.targetKind === 'soft-vehicle' && target.type === 'truck';
  const person = target.targetKind === 'person' || !target.vehicleId;
  if (actor.role === 'demolition') score += vehicle ? -42 : 18;
  else if (actor.role === 'machine-gunner') score += person ? -22 : 24;
  else if (actor.role === 'sniper') score += vehicle ? 38 : priorityRoles.get(target.role) ?? 0;
  else if (vehicle) score += 12;

  const index = truckIndex(target), center = sectorCenter(actor);
  if (index !== null && center !== null) score += Math.abs(index - center) * 9;
  return score;
}

export function rankMountainAmbushTargets(actor, candidates, distanceTo) {
  if (!Array.isArray(candidates) || typeof distanceTo !== 'function')
    throw new TypeError('Mountain ambush target ranking requires candidates and a distance query');
  return candidates.map((target, order) => ({ target, order,
    score: mountainAmbushTargetScore(actor, target, distanceTo(target)) }))
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map(item => item.target);
}

export function mountainResolutionSearchTarget(actor, candidates) {
  if (!actor?.position || !Array.isArray(candidates) ||
    ![actor.position.x, actor.position.z].every(Number.isFinite))
    throw new TypeError('Mountain resolution search requires an actor and candidate list');
  return candidates.filter(candidate => candidate?.health > 0 && candidate.position &&
    [candidate.position.x, candidate.position.z].every(Number.isFinite))
    .map((candidate, order) => ({ candidate, order,
      distance: Math.hypot(candidate.position.x - actor.position.x, candidate.position.z - actor.position.z) }))
    .sort((a, b) => a.distance - b.distance || a.order - b.order)[0]?.candidate ?? null;
}

export function chooseMountainMortarTarget(actor, candidates, friendlies,
  { minRange = 50, maxRange = 170, safeRadius = 11 } = {}) {
  if (!actor?.position || !Array.isArray(candidates) || !Array.isArray(friendlies) ||
    ![actor.position.x, actor.position.z, minRange, maxRange, safeRadius].every(Number.isFinite) ||
    minRange < 0 || maxRange <= minRange || safeRadius < 0)
    throw new RangeError('Mountain mortar targeting requires finite positions and bounded ranges');
  const point = target => target?.position ?? target;
  return candidates.map((target, order) => {
    const position = point(target);
    if (!position || ![position.x, position.z].every(Number.isFinite) || target.health <= 0) return null;
    const distance = Math.hypot(position.x - actor.position.x, position.z - actor.position.z);
    if (distance < minRange || distance > maxRange) return null;
    const unsafe = friendlies.some(friend => friend !== actor && friend.health > 0 && point(friend) &&
      Math.hypot(point(friend).x - position.x, point(friend).z - position.z) < safeRadius);
    if (unsafe) return null;
    const people = candidates.filter(other => other.health > 0 && other.targetKind !== 'soft-vehicle' && point(other) &&
      Math.hypot(point(other).x - position.x, point(other).z - position.z) <= 9).length;
    const vehicle = target.targetKind === 'soft-vehicle';
    return { target, order, score: people * 12 + (vehicle ? 18 : 0) - distance * .025 };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.order - b.order)[0]?.target ?? null;
}

export function chooseMountainDemolitionTruck(actor, trucks, reservedIds = new Set()) {
  if (!actor?.position || !Array.isArray(trucks) || !(reservedIds instanceof Set) ||
    ![actor.position.x, actor.position.z].every(Number.isFinite))
    throw new TypeError('Mountain demolition allocation requires an actor, trucks and reservations');
  return trucks.filter(truck => truck?.health > 0 && truck.type === 'truck' && !reservedIds.has(truck.id) &&
    truck.position && [truck.position.x, truck.position.z].every(Number.isFinite))
    .map((truck, order) => ({ truck, order, score: mountainAmbushTargetScore(actor, truck,
      Math.hypot(truck.position.x - actor.position.x, truck.position.z - actor.position.z)) }))
    .sort((a, b) => a.score - b.score || a.order - b.order)[0]?.truck ?? null;
}

export function mountainAIUpdateInterval(actor, observer) {
  if (!actor?.tactics || !actor.position || !observer ||
    ![actor.position.x, actor.position.z, observer.x, observer.z].every(Number.isFinite))
    throw new RangeError('Mountain AI cadence requires an owned actor and finite observer');
  if (actor.grenades?.action ||
    actor.traversal?.kind && actor.traversal.kind !== 'grounded') return 0;
  const distance = Math.hypot(actor.position.x - observer.x, actor.position.z - observer.z);
  if (distance <= 20) return 0;
  return distance > 40 ? 1 / 8 : 1 / 15;
}

export function mountainPostureDecisionInterval(actor, observer) {
  if (!actor?.position || !observer ||
    ![actor.position.x, actor.position.z, observer.x, observer.z].every(Number.isFinite))
    throw new RangeError('Mountain posture cadence requires finite actor and observer positions');
  const distance = Math.hypot(actor.position.x - observer.x, actor.position.z - observer.z);
  return distance > 40 ? .75 : distance > 20 ? .5 : .35;
}

export function takeMountainAIUpdate(tactics, now, interval) {
  if (!tactics || !Number.isInteger(tactics.id) || !Number.isFinite(now) || now < 0 ||
    !Number.isFinite(interval) || interval < 0)
    throw new RangeError('Mountain AI schedule requires an owned tactics state and finite cadence');
  if (interval === 0) {
    tactics.mountainUpdateInterval = 0;
    tactics.mountainUpdateAt = now;
    return true;
  }
  if (tactics.mountainUpdateInterval !== interval || !Number.isFinite(tactics.mountainUpdateAt)) {
    const phase = ((Math.abs(tactics.id) * .618033988749895) % 1 + 1) % 1;
    tactics.mountainUpdateInterval = interval;
    tactics.mountainUpdateAt = now + phase * interval;
  }
  if (now + 1e-9 < tactics.mountainUpdateAt) return false;
  tactics.mountainUpdateAt += (Math.floor((now - tactics.mountainUpdateAt) / interval) + 1) * interval;
  return true;
}

export function mountainDismountAssignment({ truckIndex, batchIndex, memberIndex, position, heading }) {
  if (![truckIndex, batchIndex, memberIndex].every(Number.isInteger) || truckIndex < 0 || truckIndex > 5 ||
    batchIndex < 0 || batchIndex > 3 || memberIndex < 0 || memberIndex > 4 ||
    !position || ![position.x, position.z, heading].every(Number.isFinite))
    throw new RangeError('Mountain dismount assignment requires a real truck, batch, member and pose');
  const forward = { x: -Math.sin(heading), z: -Math.cos(heading) };
  const right = { x: Math.cos(heading), z: -Math.sin(heading) };
  let lateral, advance, mode;
  if (batchIndex === 0) {
    lateral = (memberIndex < 3 ? 1 : -1) * (3.8 + memberIndex % 3 * .7);
    advance = (memberIndex % 3 - 1) * 1.4;
    mode = 'vehicle-cover';
  } else if (batchIndex === 1) {
    lateral = (memberIndex % 2 ? 1 : -1) * (6.2 + Math.floor(memberIndex / 2) * .8);
    advance = (memberIndex - 2) * 1.15;
    mode = 'roadside-cover';
  } else if (batchIndex === 2) {
    lateral = (memberIndex % 2 ? 1 : -1) * (8.5 + Math.floor(memberIndex / 2));
    advance = (memberIndex - 2) * .9;
    mode = 'suppress-high-ground';
  } else {
    lateral = (memberIndex - 2) * 1.45;
    advance = 9 + memberIndex * 1.15;
    mode = 'breakout-screen';
  }
  return { x: position.x + right.x * lateral + forward.x * advance,
    z: position.z + right.z * lateral + forward.z * advance,
    heading, mode, batchIndex, truckIndex };
}
