export const MOUNTAIN_AMBUSH_BOUNDS = Object.freeze({ minX: -112, maxX: 112, minZ: -78, maxZ: 78 });
export const MOUNTAIN_AMBUSH_EXIT_X = -101;
export const MOUNTAIN_AMBUSH_ENTRANCE_X = 101;

export function mountainRoadZ(x) {
  if (!Number.isFinite(x)) throw new RangeError('Mountain road coordinate must be finite');
  return 13 * Math.sin((x + 12) / 31) + 4 * Math.sin((x - 18) / 14);
}

function naturalMountainHeight(x, z) {
  const road = mountainRoadZ(x), distance = Math.abs(z - road);
  const shoulder = Math.max(0, distance - 6);
  const ridge = 12 * (1 - Math.exp(-shoulder * shoulder / 420));
  const undulation = distance > 7 ? 1.25 * Math.sin(x / 23) * Math.cos(z / 17) : 0;
  const inside = x >= MOUNTAIN_AMBUSH_BOUNDS.minX && x <= MOUNTAIN_AMBUSH_BOUNDS.maxX &&
    z >= MOUNTAIN_AMBUSH_BOUNDS.minZ && z <= MOUNTAIN_AMBUSH_BOUNDS.maxZ;
  const edgeDistance = inside ? Math.min(x - MOUNTAIN_AMBUSH_BOUNDS.minX, MOUNTAIN_AMBUSH_BOUNDS.maxX - x,
    z - MOUNTAIN_AMBUSH_BOUNDS.minZ, MOUNTAIN_AMBUSH_BOUNDS.maxZ - z) : Infinity;
  const distanceToEnd = Math.min(x - MOUNTAIN_AMBUSH_BOUNDS.minX, MOUNTAIN_AMBUSH_BOUNDS.maxX - x);
  const gateScale = distanceToEnd < 16 ? Math.max(0, Math.min(1, (Math.abs(z - road) - 7) / 14)) : 1;
  const edgeBlend = edgeDistance >= 8 ? 0 : 1 - edgeDistance / 8;
  const edgeProfile = edgeBlend * edgeBlend * (3 - 2 * edgeBlend);
  const edgeVariation = .91 + .09 * Math.sin(x / 17 + z / 23);
  const edgeRidge = 16 * edgeProfile * edgeVariation * gateScale;
  return Math.max(0, ridge + undulation + edgeRidge);
}

function trailContact(x, z, trail) {
  const dx = trail.to.x - trail.from.x, dz = trail.to.z - trail.from.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((x - trail.from.x) * dx + (z - trail.from.z) * dz) / lengthSquared));
  return { t, distance: Math.hypot(x - (trail.from.x + dx * t), z - (trail.from.z + dz * t)) };
}

export function mountainGroundHeight(x, z) {
  if (![x, z].every(Number.isFinite)) throw new RangeError('Mountain terrain coordinate must be finite');
  let height = naturalMountainHeight(x, z);
  for (const trail of MOUNTAIN_AMBUSH_TRAILS) {
    const contact = trailContact(x, z, trail);
    if (contact.distance >= trail.width) continue;
    const from = naturalMountainHeight(trail.from.x, trail.from.z), to = naturalMountainHeight(trail.to.x, trail.to.z);
    const trailHeight = from + (to - from) * contact.t;
    const blend = (1 - contact.distance / trail.width) ** 2;
    height += (trailHeight - height) * blend;
  }
  return Math.max(0, height);
}

const samples = Array.from({ length: 81 }, (_, index) => {
  const x = MOUNTAIN_AMBUSH_ENTRANCE_X - index *
    (MOUNTAIN_AMBUSH_ENTRANCE_X - MOUNTAIN_AMBUSH_EXIT_X) / 80;
  return Object.freeze({ x, z: mountainRoadZ(x) });
});

const segments = samples.slice(1).map((point, index) => {
  const previous = samples[index], length = Math.hypot(point.x - previous.x, point.z - previous.z);
  return Object.freeze({ from: previous, to: point, length });
});

export const MOUNTAIN_AMBUSH_ROUTE_LENGTH = segments.reduce((total, segment) => total + segment.length, 0);

export function mountainRoutePoint(distance) {
  if (!Number.isFinite(distance)) throw new RangeError('Convoy distance must be finite');
  if (distance < 0) {
    const first = segments[0], dx = first.to.x - first.from.x, dz = first.to.z - first.from.z;
    return { x: first.from.x + dx / first.length * distance, z: first.from.z + dz / first.length * distance,
      heading: Math.atan2(-dx, -dz) };
  }
  let remaining = distance;
  for (const segment of segments) {
    if (remaining <= segment.length) {
      const t = remaining / segment.length;
      return { x: segment.from.x + (segment.to.x - segment.from.x) * t,
        z: segment.from.z + (segment.to.z - segment.from.z) * t,
        heading: Math.atan2(-(segment.to.x - segment.from.x), -(segment.to.z - segment.from.z)) };
    }
    remaining -= segment.length;
  }
  const last = segments.at(-1), overflow = remaining;
  const dx = last.to.x - last.from.x, dz = last.to.z - last.from.z;
  return { x: last.to.x + dx / last.length * overflow, z: last.to.z + dz / last.length * overflow,
    heading: Math.atan2(-dx, -dz) };
}

export const MOUNTAIN_AMBUSH_ROUTE = Object.freeze(samples);
export const MOUNTAIN_AMBUSH_POSITIONS = Object.freeze({
  player: Object.freeze({ x: 36, z: mountainRoadZ(36) + 34 }),
  north: Object.freeze({ x: -22, z: mountainRoadZ(-22) + 37 }),
  northWest: Object.freeze({ x: -72, z: mountainRoadZ(-72) + 34 }),
  southWest: Object.freeze({ x: -55, z: mountainRoadZ(-55) - 35 }),
  southCenter: Object.freeze({ x: -7, z: mountainRoadZ(-7) - 38 }),
  southEast: Object.freeze({ x: 42, z: mountainRoadZ(42) - 36 }),
  entrance: Object.freeze({ x: MOUNTAIN_AMBUSH_ENTRANCE_X, z: mountainRoadZ(MOUNTAIN_AMBUSH_ENTRANCE_X) }),
  exit: Object.freeze({ x: MOUNTAIN_AMBUSH_EXIT_X, z: mountainRoadZ(MOUNTAIN_AMBUSH_EXIT_X) }),
});

export const MOUNTAIN_AMBUSH_TRAILS = Object.freeze([
  MOUNTAIN_AMBUSH_POSITIONS.player, MOUNTAIN_AMBUSH_POSITIONS.north,
  MOUNTAIN_AMBUSH_POSITIONS.northWest, MOUNTAIN_AMBUSH_POSITIONS.southWest,
  MOUNTAIN_AMBUSH_POSITIONS.southCenter, MOUNTAIN_AMBUSH_POSITIONS.southEast,
].map((post, index) => {
  const x = post.x + (index % 2 ? -3.2 : 3.2);
  return Object.freeze({ id: `mountain-trail-${index}`, width: 2.15,
    from: Object.freeze({ x, z: post.z }), to: Object.freeze({ x, z: mountainRoadZ(x) + Math.sign(post.z - mountainRoadZ(x)) * 5.7 }) });
}));

