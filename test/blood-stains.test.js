import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createGroundBloodStains, createUniformBloodStains, recordBloodStain } from '../src/blood-stains.js';

test('a local uniform stain follows the struck bone through a fall and spreads without changing shared materials', () => {
  const actor = {}, frame = new THREE.Matrix4().makeTranslation(3, 1, 0);
  const hit = { point: new THREE.Vector3(3.1, 1.2, .15), object: { userData: { bodyPart: 'torso', hitZone: 'torso' } } };
  recordBloodStain(actor, hit, new THREE.Vector3(0, 0, -1), 2, bone => {
    assert.equal(bone, 'Spine');
    return frame;
  });
  const material = new THREE.MeshStandardMaterial(), mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), material);
  const other = new THREE.SkinnedMesh(mesh.geometry, material), stains = createUniformBloodStains();
  assert.equal(stains.apply(mesh, actor.bloodStains, 2, () => frame), 1);
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <color_fragment>' };
  mesh.material.onBeforeCompile(shader);
  const uniform = shader.uniforms.bloodCenters.value[0];
  assert.deepEqual(uniform.toArray().slice(0, 3), hit.point.toArray());
  const initialRadius = uniform.w;
  assert.equal(other.material, material);
  stains.restore();
  assert.equal(mesh.material, material);
  const fallen = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(3, .3, -1);
  stains.apply(mesh, actor.bloodStains, 4, () => fallen);
  assert.ok(uniform.w > initialRadius);
  assert.ok(new THREE.Vector3(uniform.x, uniform.y, uniform.z).distanceTo(
    new THREE.Vector3(3.1, 1.2, .15).applyMatrix4(frame.clone().invert()).applyMatrix4(fallen)) < 1e-8);
  const intermediateRadius = uniform.w;
  stains.restore();
  stains.apply(mesh, actor.bloodStains, 7, () => fallen);
  assert.ok(uniform.w > intermediateRadius);
  for (let i = 0; i < 6; i++) recordBloodStain(actor, hit, new THREE.Vector3(0, 0, -1), 8 + i, () => frame);
  assert.deepEqual(actor.bloodStains.map(mark => mark.time), [11, 12, 13]);
});

test('ground stains wait for a settled casualty, use its floor and survive corpse cleanup but not a new match', () => {
  const scene = new THREE.Scene();
  const ground = createGroundBloodStains(scene, (_x, _z, y) => y, x => x >= 0);
  const casualty = (id, x, bloodStains = [{}]) => ({ id, bloodStains, tactics: {}, position: { x, y: 8, z: 2 },
    casualty: { time: 1, duration: 1 } });
  const actor = casualty('dry', 5), ferry = casualty('ferry', 4);
  ferry.tactics.corpseFerry = { ferryId: 'boat' };
  for (const body of [actor, ferry, casualty('water', -.1), casualty('unwounded', 2, [])]) ground.queue(body);
  const torso = ({ position }) => ({ x: position.x + .3, z: position.z - .4 });
  ground.update(1.9, true, torso);
  assert.deepEqual(ground.snapshot.visible, []);
  ground.update(2, true, torso);
  const [first] = ground.snapshot.visible;
  assert.equal(ground.snapshot.visible.length, 1);
  assert.equal(first.actorId, 'dry');
  assert.deepEqual(first.position, [5.3, 8.028, 1.6]);
  ground.forget(actor);
  ground.update(4, true, torso);
  assert.ok(ground.snapshot.visible[0].radius > first.radius);
  ground.update(4, false, torso);
  assert.deepEqual(ground.snapshot.visible, []);
  ground.update(4, true, torso);
  assert.equal(ground.snapshot.visible[0].actorId, 'dry');
  ground.update(182, true, torso);
  assert.deepEqual(ground.snapshot.visible, []);
  ground.clear();
  ground.update(5, true, torso);
  assert.deepEqual(ground.snapshot.visible, []);
});

test('ground stains reuse a fixed pool and avoid spilling across an unsupported edge', () => {
  const scene = new THREE.Scene();
  const ground = createGroundBloodStains(scene, x => x >= 0 ? 2 : 0, () => true);
  const body = (id, x) => ({ id, bloodStains: [{}], tactics: {}, position: { x, y: 2, z: 0 },
    casualty: { time: 0, duration: 1 } });
  ground.queue(body('edge', .25));
  ground.update(1, true, actor => actor.position);
  assert.deepEqual(ground.snapshot.visible, []);
  const meshes = [...scene.children];
  for (let i = 0; i < 40; i++) ground.queue(body(`body-${i}`, 2 + i));
  ground.update(2, true, actor => actor.position);
  assert.deepEqual(scene.children, meshes);
  assert.equal(ground.snapshot.visible.length, 32);
  assert.ok(ground.snapshot.visible.some(mark => mark.actorId === 'body-39'));
  assert.ok(!ground.snapshot.visible.some(mark => mark.actorId === 'body-0'));
});
