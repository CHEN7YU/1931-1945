import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeMountainAmbushBattlefield } from '../src/mountain-ambush-battlefield.js';
import { MOUNTAIN_AMBUSH_BOUNDS, MOUNTAIN_AMBUSH_POSITIONS, MOUNTAIN_AMBUSH_ROUTE,
  MOUNTAIN_AMBUSH_TRAILS, mountainGroundHeight } from '../src/mountain-ambush-layout.js';
import { mountainAmbushSpawns } from '../src/mountain-ambush-roster.js';
import { mountainAmbushVegetationLayout } from '../src/mountain-ambush-vegetation.js';

const surface = (_kind, color = 0x777777) => new THREE.MeshStandardMaterial({ color });

test('graybox exposes traversable spawns, high ground, road and exit', () => {
  const scene = new THREE.Scene(), world = makeMountainAmbushBattlefield(scene, surface);
  assert.equal(world.landmarks.convoyRoute.length, MOUNTAIN_AMBUSH_ROUTE.length);
  assert.ok(MOUNTAIN_AMBUSH_ROUTE.every(point => point.x >= MOUNTAIN_AMBUSH_BOUNDS.minX &&
    point.x <= MOUNTAIN_AMBUSH_BOUNDS.maxX && point.z >= MOUNTAIN_AMBUSH_BOUNDS.minZ && point.z <= MOUNTAIN_AMBUSH_BOUNDS.maxZ));
  assert.ok(mountainGroundHeight(MOUNTAIN_AMBUSH_POSITIONS.player.x, MOUNTAIN_AMBUSH_POSITIONS.player.z) > 4);
  assert.ok(mountainGroundHeight(MOUNTAIN_AMBUSH_POSITIONS.entrance.x, MOUNTAIN_AMBUSH_POSITIONS.entrance.z) < 1);
  assert.equal(world.objectives[0].x, MOUNTAIN_AMBUSH_POSITIONS.exit.x);
  for (const spawn of mountainAmbushSpawns().slice(0, 6)) {
    assert.ok(Number.isFinite(world.walkHeight(spawn.x, spawn.z)));
    const probe = new THREE.Vector3(spawn.x, spawn.altitude, spawn.z);
    world.moveInfantry(probe, .1, 0, .42);
    assert.ok(Number.isFinite(probe.y));
  }
});

test('ambush high ground has lightweight vegetation without blocking the road or squad spawns', () => {
  const vegetation = mountainAmbushVegetationLayout();
  assert.equal(vegetation.trees.length, 24);
  assert.equal(vegetation.bushes.length, 76);
  assert.equal(vegetation.grass.length, 144);
  for (const tree of vegetation.trees) {
    assert.ok(Math.abs(tree.z - MOUNTAIN_AMBUSH_ROUTE.reduce((best, point) =>
      Math.abs(point.x - tree.x) < Math.abs(best.x - tree.x) ? point : best).z) > 10);
    assert.ok([MOUNTAIN_AMBUSH_POSITIONS.player, MOUNTAIN_AMBUSH_POSITIONS.north,
      MOUNTAIN_AMBUSH_POSITIONS.northWest, MOUNTAIN_AMBUSH_POSITIONS.southWest,
      MOUNTAIN_AMBUSH_POSITIONS.southCenter, MOUNTAIN_AMBUSH_POSITIONS.southEast]
      .every(spawn => Math.hypot(tree.x - spawn.x, tree.z - spawn.z) >= 6));
  }
  const scene = new THREE.Scene(), world = makeMountainAmbushBattlefield(scene, surface);
  assert.deepEqual(world.sceneArt.vegetation, { trees: 24, bushes: 76, grassTufts: 144,
    rendering: 'instanced-low-poly' });
  assert.equal(scene.getObjectByName('mountain-ambush-tree-trunks').count, 24);
  assert.equal(scene.getObjectByName('mountain-ambush-pine-crowns').count, 48);
  assert.equal(scene.getObjectByName('mountain-ambush-sandbag-posts').count, 18);
  assert.equal(scene.getObjectByName('mountain-ambush-roadside-ditches').count, 160);
  assert.equal(scene.getObjectByName('mountain-ambush-deadwood').count, 8);
  assert.equal(scene.getObjectByName('mountain-ambush-foot-trails').count, 72);
  assert.deepEqual(world.sceneArt.fortifications, { sandbagPosts: 6, ditchSegments: 160,
    deadwood: 8, footTrails: 6, rendering: 'instanced-low-poly' });
  assert.equal(world.town.fortifications.length, 6);
});

test('six visible foot trails provide a continuous walkable grade between ambush posts and the road', () => {
  assert.equal(MOUNTAIN_AMBUSH_TRAILS.length, 6);
  for (const trail of MOUNTAIN_AMBUSH_TRAILS) {
    let previous = mountainGroundHeight(trail.from.x, trail.from.z);
    for (let step = 1; step <= 80; step++) {
      const t = step / 80, x = trail.from.x + (trail.to.x - trail.from.x) * t;
      const z = trail.from.z + (trail.to.z - trail.from.z) * t, height = mountainGroundHeight(x, z);
      assert.ok(Math.abs(height - previous) <= .38, `${trail.id} has no infantry-sized vertical step`);
      previous = height;
    }
  }
});

test('natural perimeter ridges close the map without sealing the convoy entrance and exit', () => {
  const northEdge = mountainGroundHeight(0, MOUNTAIN_AMBUSH_BOUNDS.maxZ - .5);
  const interior = mountainGroundHeight(0, MOUNTAIN_AMBUSH_BOUNDS.maxZ - 10);
  assert.ok(northEdge > interior + 12,
    'the visible terrain rises into a lower rounded but still impassable perimeter ridge');
  for (const point of [MOUNTAIN_AMBUSH_POSITIONS.entrance, MOUNTAIN_AMBUSH_POSITIONS.exit])
    assert.ok(mountainGroundHeight(point.x, point.z) < 1, 'the convoy road remains an open terrain gate');

  const scene = new THREE.Scene(), world = makeMountainAmbushBattlefield(scene, surface);
  const startZ = MOUNTAIN_AMBUSH_BOUNDS.maxZ - 9;
  const probe = new THREE.Vector3(0, world.walkHeight(0, startZ), startZ);
  for (let step = 0; step < 100; step++) world.moveInfantry(probe, 0, .15, .42);
  assert.ok(probe.z < MOUNTAIN_AMBUSH_BOUNDS.maxZ - 4,
    'infantry stops on the steep physical slope before reaching the rectangular world edge');
});

