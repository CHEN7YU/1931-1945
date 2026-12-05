import { MOUNTAIN_AMBUSH_BOUNDS, MOUNTAIN_AMBUSH_POSITIONS, MOUNTAIN_AMBUSH_TRAILS,
  mountainGroundHeight, mountainRoadZ } from './mountain-ambush-layout.js';

function seededRandom(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const AMBUSH_CENTERS = Object.freeze([
  MOUNTAIN_AMBUSH_POSITIONS.player,
  MOUNTAIN_AMBUSH_POSITIONS.north,
  MOUNTAIN_AMBUSH_POSITIONS.northWest,
  MOUNTAIN_AMBUSH_POSITIONS.southWest,
  MOUNTAIN_AMBUSH_POSITIONS.southCenter,
  MOUNTAIN_AMBUSH_POSITIONS.southEast,
]);

function inBounds(x, z, margin = 4) {
  return x > MOUNTAIN_AMBUSH_BOUNDS.minX + margin && x < MOUNTAIN_AMBUSH_BOUNDS.maxX - margin &&
    z > MOUNTAIN_AMBUSH_BOUNDS.minZ + margin && z < MOUNTAIN_AMBUSH_BOUNDS.maxZ - margin;
}

function pointAround(random, center, minRadius, maxRadius) {
  const angle = random() * Math.PI * 2, radius = minRadius + (maxRadius - minRadius) * Math.sqrt(random());
  return { x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius };
}

function clearOfSpawns(x, z, radius) {
  return AMBUSH_CENTERS.every(center => Math.hypot(x - center.x, z - center.z) >= radius);
}

function clearOfTrails(x, z, margin) {
  return MOUNTAIN_AMBUSH_TRAILS.every(trail => {
    const dx = trail.to.x - trail.from.x, dz = trail.to.z - trail.from.z;
    const t = Math.max(0, Math.min(1, ((x - trail.from.x) * dx + (z - trail.from.z) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - trail.from.x - dx * t, z - trail.from.z - dz * t) >= trail.width + margin;
  });
}

function clusteredPoints({ seed, count, minRadius, maxRadius, roadClearance, spawnClearance, spacing }) {
  const random = seededRandom(seed), points = [];
  for (let attempt = 0; attempt < count * 60 && points.length < count; attempt++) {
    const center = AMBUSH_CENTERS[attempt % AMBUSH_CENTERS.length], point = pointAround(random, center, minRadius, maxRadius);
    if (!inBounds(point.x, point.z) || Math.abs(point.z - mountainRoadZ(point.x)) < roadClearance ||
      !clearOfSpawns(point.x, point.z, spawnClearance) ||
      !clearOfTrails(point.x, point.z, spacing * .45) ||
      points.some(other => Math.hypot(point.x - other.x, point.z - other.z) < spacing)) continue;
    points.push({ ...point, y: mountainGroundHeight(point.x, point.z), heading: random() * Math.PI * 2,
      scale: .82 + random() * .4, shade: random() });
  }
  return points;
}

export function mountainAmbushVegetationLayout() {
  const trees = clusteredPoints({ seed: 193710, count: 24, minRadius: 7, maxRadius: 26,
    roadClearance: 12, spawnClearance: 6, spacing: 6 });
  const bushes = clusteredPoints({ seed: 193711, count: 76, minRadius: 3, maxRadius: 25,
    roadClearance: 8.5, spawnClearance: 2.2, spacing: 2.1 });
  const grass = clusteredPoints({ seed: 193712, count: 144, minRadius: 1.8, maxRadius: 30,
    roadClearance: 6.8, spawnClearance: 1.2, spacing: 1.15 });
  return { trees, bushes, grass };
}

