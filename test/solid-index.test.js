import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSolidIndex } from '../src/solid-index.js';
import { SpatialGrid, obstacleLookup } from '../src/spatial.js';
import { circleBlocked } from '../src/core.js';

test('wall replacement updates only changed meshes and preserves dynamic collision registrations', () => {
  const material = new THREE.MeshBasicMaterial(), original = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1, 8, 8, 8), material);
  const intact = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 1), material);
  intact.position.set(0, 1.5, 6);
  const breached = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1), material);
  breached.position.set(2, 1.5, 6);
  const dynamic = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  dynamic.userData.dynamicCollision = true;
  const addedDynamic = dynamic.clone();
  addedDynamic.position.set(12, 1, 0);
  const index = createSolidIndex([original, intact, dynamic]), ray = new THREE.Raycaster();
  const before = original.matrixWorld.clone(), tree = original.geometry.boundsTree;
  for (const solids of [[original, breached, dynamic, addedDynamic], [original, intact, dynamic]]) {
    index.synchronize(solids);
    dynamic.position.set(30, 1, 0); dynamic.updateMatrixWorld(true);
    assert.deepEqual(original.matrixWorld, before);
    assert.equal(original.geometry.boundsTree, tree, 'unchanged geometry retains its prepared BVH');
    assert.equal(index.acceleration.meshes, 1);
    for (const x of [0, 2, 12, 30]) {
      ray.set(new THREE.Vector3(x, 1, -3), new THREE.Vector3(0, 0, 1)); ray.far = 12;
      assert.equal(ray.intersectObjects(index.candidates(ray.ray.origin, ray.ray.direction, 12))[0]?.object,
        ray.intersectObjects(solids)[0]?.object);
    }
    assert.deepEqual(new Set(index.sweptCandidates({ x: -3, y: 1, z: -3 }, { x: 33, y: 1, z: 8 }, 1)), new Set(solids));
  }
});

test('rotating fixed-weapon collision meshes remain queryable after leaving their original static grid cell', () => {
  const moving = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
  moving.userData.dynamicCollision = true;
  const index = createSolidIndex([moving]);
  moving.position.set(30, 1, -20); moving.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(30, 1, 0), new THREE.Vector3(0, 0, -1), 0, 30);
  assert.equal(ray.intersectObjects(index.candidates(ray.ray.origin, ray.ray.direction, 30))[0]?.object, moving);
});

test('collision indexing updates new mesh and ancestor transforms before the first rendered frame', () => {
  const scene = new THREE.Scene(), parent = new THREE.Group();
  parent.position.set(12, 0, 30);
  scene.add(parent);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 10, 3), new THREE.MeshBasicMaterial());
  wall.position.set(4, 5, -12);
  parent.add(wall);
  const index = createSolidIndex([wall]);
  const ray = new THREE.Raycaster(new THREE.Vector3(16, 1.5, 28), new THREE.Vector3(0, 0, -1), 0, 20);
  assert.equal(ray.intersectObjects(index.candidates(ray.ray.origin, ray.ray.direction, 20))[0]?.object, wall,
    'an unrendered wall must block gunfire at its real world position');
});

test('removing a static solid preserves other solids in shared negative grid cells', () => {
  const material = new THREE.MeshBasicMaterial();
  const a = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 10), material);
  const b = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 10), material);
  a.position.set(-8, 1.5, -8); b.position.set(-10, 1.5, -10);
  const index = createSolidIndex([a, b]);
  const origin = new THREE.Vector3(-15, 1, -8), direction = new THREE.Vector3(1, 0, 0);
  assert.deepEqual(index.candidates(origin, direction, 16), [a, b]);
  index.synchronize([b]);
  assert.deepEqual(index.candidates(origin, direction, 16), [b]);
  index.synchronize([a, b]);
  assert.deepEqual(new Set(index.candidates(origin, direction, 16)), new Set([a, b]));
});

test('indexed ray queries agree with the original physical meshes, including diagonal cells', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const solids = Array.from({ length: 50 }, (_, index) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3, 1.3), material);
    mesh.position.set((index % 10 - 5) * 4, 1.5, (Math.floor(index / 10) - 2) * 5);
    mesh.rotation.y = index * .3; mesh.updateMatrixWorld(true); return mesh;
  });
  const index = createSolidIndex(solids), ray = new THREE.Raycaster();
  for (let angle = 0; angle < Math.PI * 2; angle += .07) {
    const origin = new THREE.Vector3(0, 1, 0), direction = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    ray.set(origin, direction); ray.far = 80;
    const raw = ray.intersectObjects(solids, false)[0];
    const indexed = ray.intersectObjects(index.candidates(origin, direction, 80), false)[0];
    assert.equal(indexed?.object, raw?.object);
    if (raw) assert.ok(Math.abs(raw.distance - indexed.distance) < 1e-8);
  }
});
test('ray candidates keep original order and uniqueness across repeated queries and index updates', () => {
  const material = new THREE.MeshBasicMaterial();
  const mesh = (width, height, depth, x, y, z) => {
    const object = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    object.position.set(x, y, z); return object;
  };
  const large = mesh(150, 5, 150, 0, 2.5, 0);
  const spanning = mesh(18, 3, 2, 8, 1.5, 0), next = mesh(2, 3, 2, 19, 1.5, 0);
  const high = mesh(2, 2, 2, 10, 20, 0), dynamic = mesh(1, 2, 1, 100, 1, 0);
  dynamic.userData.dynamicCollision = true;
  const index = createSolidIndex([spanning, dynamic, large, high, next]);
  const origin = new THREE.Vector3(-3, 1, 0), direction = new THREE.Vector3(1, 0, 0);
  const forward = () => index.candidates(origin, direction, 25);
  assert.deepEqual(forward(), [dynamic, large, spanning, next]);
  assert.deepEqual(index.candidates(new THREE.Vector3(20, 1, 0), direction.clone().negate(), 25),
    [dynamic, large, spanning, next]);
  assert.deepEqual(forward(), [dynamic, large, spanning, next], 'a later ray must not inherit previous visit marks');
  dynamic.position.x = -20; dynamic.updateMatrixWorld(true);
  index.synchronize([large, dynamic, next]);
  assert.deepEqual(forward(), [dynamic, large, next]);
  index.synchronize([large, dynamic, next, spanning]);
  assert.deepEqual(forward(), [dynamic, large, spanning, next]);
  assert.deepEqual(index.candidates(new THREE.Vector3(8, 1, 0), new THREE.Vector3(), 0),
    [dynamic, large, spanning], 'zero-length queries still include containing bounds');
});
test('one conservative swept broad phase preserves all seven grenade extent-ray hits, including moved dynamic solids', () => {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const solids = Array.from({ length: 60 }, (_, index) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(.2 + index % 3, 3, .15 + index % 4), material);
      mesh.position.set(index % 10 * 3 - 15, 1, Math.floor(index / 10) * 3 - 9);
      mesh.rotation.y = index * .3; return mesh;
    });
    solids[0].userData.dynamicCollision = true;
    const index = createSolidIndex(solids), ray = new THREE.Raycaster(), radius = .11;
    solids[0].position.set(20, 2, 20); solids[0].updateMatrixWorld(true);
    let rays = 0;
    for (let sweep = 0; sweep < 256; sweep++) {
      const from = new THREE.Vector3(Math.sin(sweep * 1.31) * 22, .1 + sweep % 5 * .5, Math.cos(sweep * .77) * 15);
      const to = from.clone().add(new THREE.Vector3(Math.sin(sweep) * 9, -1.2, Math.cos(sweep) * 8));
      const direction = to.clone().sub(from).normalize(), distance = from.distanceTo(to);
      const candidates = index.sweptCandidates(from, to, radius);
      for (const offset of [[0, 0, 0], [radius, 0, 0], [-radius, 0, 0], [0, radius, 0], [0, -radius, 0], [0, 0, radius], [0, 0, -radius]]) {
        ray.set(from.clone().add(new THREE.Vector3(...offset)), direction); ray.far = distance;
        const expected = ray.intersectObjects(solids, false)[0], actual = ray.intersectObjects(candidates, false)[0];
        assert.equal(actual?.object, expected?.object);
        if (expected) assert.ok(Math.abs(actual.distance - expected.distance) < 1e-8);
        rays++;
      }
    }
    assert.equal(rays, 1792);
    assert.throws(() => index.sweptCandidates(new THREE.Vector3(), new THREE.Vector3(), -1), RangeError);
});
test('nearby-actor grid includes edge neighbours and excludes unrelated distant cells', () => {
  const grid = new SpatialGrid(8), a = { health: 100, model: { position: { x: 7.9, z: 0 } } }, b = { health: 100, model: { position: { x: 8.1, z: 0 } } };
  grid.rebuild([a, b]);
  assert.deepEqual(new Set(grid.near(8, 0, 1)), new Set([a, b]));
  assert.equal(grid.near(80, 80, 1).length, 0);
});
test('rays ending on rounded grid corners terminate and preserve physical intersection candidates', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const object = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1), material);
  object.position.set(8, 2, 16); object.updateMatrixWorld(true);
  const solids = [object], index = createSolidIndex(solids), ray = new THREE.Raycaster();
  for (const epsilon of [-1e-12, 0, 1e-12]) for (const end of [new THREE.Vector3(8 + epsilon, 1, 16), new THREE.Vector3(16, 1, 8 + epsilon), new THREE.Vector3(-8 + epsilon, 1, -16)]) {
    const origin = new THREE.Vector3(0, 1.45, 83), direction = end.clone().sub(origin).normalize(), distance = end.distanceTo(origin);
    ray.set(origin, direction); ray.far = distance;
    assert.equal(ray.intersectObjects(index.candidates(origin, direction, distance), false)[0]?.object, ray.intersectObjects(solids, false)[0]?.object);
  }
  assert.throws(() => index.candidates(new THREE.Vector3(NaN, 0, 0), new THREE.Vector3(1, 0, 0), 10), RangeError);
  assert.ok(index.candidates(new THREE.Vector3(8, 2, 16), new THREE.Vector3(), 0).includes(object), 'a zero-length segment inside a bound terminates conservatively');
});
test('numeric cell lookup preserves rectangular query coverage across negative and positive coordinates', () => {
  const grid = new SpatialGrid(8);
  const actors = Array.from({ length: 97 }, (_, i) => ({ health: i % 7 ? 100 : 0, model: { position: { x: (i % 13 - 6) * 7.7, z: (Math.floor(i / 13) - 3) * 9.1 } } }));
  grid.rebuild(actors);
  for (const x of [-32, -8.01, -.01, 0, 7.99, 24]) for (const z of [-24, -.01, 0, 16]) for (const radius of [0, 1, 10, 75]) {
    const expected = actors.filter(actor => {
      const p = actor.model.position;
      return actor.health > 0 && Math.floor(p.x / 8) >= Math.floor((x - radius) / 8) && Math.floor(p.x / 8) <= Math.floor((x + radius) / 8) &&
        Math.floor(p.z / 8) >= Math.floor((z - radius) / 8) && Math.floor(p.z / 8) <= Math.floor((z + radius) / 8);
    });
    assert.deepEqual(new Set(grid.near(x, z, radius)), new Set(expected));
  }
  actors[1].model.position = { x: 100, z: -100 };
  grid.rebuild(actors);
  assert.ok(grid.near(100, -100, 0).includes(actors[1]));
  grid.clear();
  assert.equal(grid.near(0, 0, 1000).length, 0);
});
test('spatial obstacle lookup preserves capsule results and refreshes mutated obstacles', () => {
  const obstacles = [{ minX: -2, maxX: 2, minZ: -4, maxZ: 4 }];
  for (const size of [2, 4, 8, 16]) {
    const index = obstacleLookup(obstacles, .46, size);
    for (let x = -4; x < 4; x += .15) for (let z = -6; z < 6; z += .3) {
      assert.equal(circleBlocked(x, z, .46, index.at(x, z)), circleBlocked(x, z, .46, obstacles),
        `grid size ${size} at ${x},${z}`);
    }
    obstacles[0].minX = 10; obstacles[0].maxX = 12; index.rebuild();
    assert.equal(circleBlocked(0, 0, .46, index.at(0, 0)), false);
    assert.equal(circleBlocked(11, 0, .46, index.at(11, 0)), true);
    obstacles[0].minX = -2; obstacles[0].maxX = 2;
  }
});
test('spatial obstacle refresh keeps untouched buckets stable and matches a full ordered rebuild', () => {
  const obstacles = Array.from({ length: 48 }, (_, index) => ({
    id: `wall-${index}`, minX: index * 3, maxX: index * 3 + 1,
    minZ: index % 2 ? -2 : 2, maxZ: index % 2 ? -1 : 3,
  }));
  const door = { id: 'door', minX: 9, maxX: 10, minZ: -1, maxZ: 1 };
  obstacles.push(door);
  const index = obstacleLookup(obstacles, .46, 4);
  const untouched = index.at(120, 2);
  assert.ok(untouched.length, 'the preserved bucket contains an obstacle');
  const before = index.at(8, 0).map(obstacle => obstacle.id);
  door.minX = 25; door.maxX = 26;
  obstacles.splice(obstacles.indexOf(door), 1);
  const added = { id: 'new-door', minX: 7, maxX: 8, minZ: -1, maxZ: 1 };
  obstacles.splice(4, 0, added);
  index.rebuild();
  assert.equal(index.at(120, 2), untouched, 'unchanged spatial buckets are not discarded');
  assert.notDeepEqual(index.at(8, 0).map(obstacle => obstacle.id), before);
  const full = obstacleLookup(obstacles, .46, 4);
  for (let x = -4; x <= 156; x += 2) for (let z = -8; z <= 8; z += 2)
    assert.deepEqual(index.at(x, z).map(obstacle => obstacle.id), full.at(x, z).map(obstacle => obstacle.id),
      `incremental candidate order at ${x},${z}`);
  obstacles.reverse();
  index.rebuild();
  const reordered = obstacleLookup(obstacles, .46, 4);
  assert.deepEqual(index.at(8, 0).map(obstacle => obstacle.id), reordered.at(8, 0).map(obstacle => obstacle.id),
    'arbitrary source reordering falls back to the full ordered rebuild');
});
test('spatial obstacle refresh retains the original order and multiplicity of repeated references', () => {
  const a = { id: 'a', minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
  const b = { id: 'b', minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
  const obstacles = [a, b, a];
  const index = obstacleLookup(obstacles, 0, 4);
  const assertSourceOrder = () => assert.deepEqual(index.at(.5, .5), obstacles);
  assertSourceOrder();
  index.rebuild();
  assertSourceOrder();
  b.minX = 8; b.maxX = 9;
  index.rebuild();
  assert.deepEqual(index.at(.5, .5), [a, a]);
  assert.deepEqual(index.at(8.5, .5), [b]);
  obstacles.splice(2, 1);
  index.rebuild();
  assert.deepEqual(index.at(.5, .5), [a]);
  b.minX = 0; b.maxX = 1;
  index.rebuild();
  assertSourceOrder();
});
