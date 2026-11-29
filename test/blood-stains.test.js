import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createGroundBloodStains, createUniformBloodStains, recordBloodStain, recordCivilianBloodStain,
  createCivilianBloodWarmup, prepareCivilianBloodStains, clearCivilianBloodStains } from '../src/blood-stains.js';
import { createCivilianCharacterFactory, updateCivilianAppearance } from '../src/civilian-character.js';
import { traceCivilianBullet } from '../src/civilian-hits.js';
import { NANJING_FERRY_ROUTE, updateFerryVisibility, restoreFerryPassenger } from '../src/nanjing-ferry.js';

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

test('civilian warmup retains both shared material variants without moving or staining the people', () => {
  const factory = createCivilianCharacterFactory(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const people = [factory.create(0, 'adult', 'woman', 'none'), factory.create(1, 'child', 'man', 'none')];
  people[0].visible = false; people[1].position.set(3, 0, 4);
  scene.add(...people);
  camera.position.set(1, 2, 5); camera.lookAt(0, 1, 0); camera.updateMatrixWorld(true);
  const before = people.map(person => ({ visible: person.visible, position: person.position.clone(),
    material: person.civilianSkin.mesh.material, frustumCulled: person.civilianSkin.mesh.frustumCulled }));
  const prepare = createCivilianBloodWarmup(), restore = prepare(people, scene, camera);
  const copies = people.map(person => person.civilianSkin.mesh.material);
  for (const [index, person] of people.entries()) {
    assert.equal(person.visible, true);
    assert.equal(person.civilianSkin.mesh.frustumCulled, false);
    assert.notEqual(copies[index], person.civilianSkin.materials[index ? 'simple' : 'detailed']);
    assert.match(copies[index].customProgramCacheKey(), /:uniform-blood-v1$/);
    const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <color_fragment>' };
    copies[index].onBeforeCompile(shader);
    assert.ok(shader.uniforms.bloodCenters.value.every(center => center.w === 0));
    assert.equal(person.userData.bloodStains, undefined);
  }
  assert.ok(copies[0].normalMap);
  assert.equal(copies[1].normalMap, null);
  let disposed = 0;
  for (const copy of copies) copy.addEventListener('dispose', () => disposed++);
  restore();
  for (const [index, person] of people.entries()) {
    assert.equal(person.visible, before[index].visible);
    assert.deepEqual(person.position.toArray(), before[index].position.toArray());
    assert.equal(person.civilianSkin.mesh.material, before[index].material);
    assert.equal(person.civilianSkin.mesh.frustumCulled, before[index].frustumCulled);
  }
  const restoreAgain = prepare(people, scene, camera);
  assert.deepEqual(people.map(person => person.civilianSkin.mesh.material), copies);
  assert.equal(disposed, 0);
  restoreAgain();
});

test('a failed civilian warmup restores all previously bound materials and poses', () => {
  const factory = createCivilianCharacterFactory(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const people = [factory.create(0, 'adult', 'woman', 'none'), factory.create(1, 'adult', 'man', 'none')];
  people[0].visible = false; people[1].position.set(1, 0, 2);
  scene.add(...people);
  const before = people.map(person => ({ visible: person.visible, position: person.position.clone(),
    material: person.civilianSkin.mesh.material, frustumCulled: person.civilianSkin.mesh.frustumCulled }));
  people[1].civilianSkin.materials.simple = null;
  assert.throws(() => createCivilianBloodWarmup()(people, scene, camera), /requires the simple material/);
  for (const [index, person] of people.entries()) {
    assert.equal(person.visible, before[index].visible);
    assert.deepEqual(person.position.toArray(), before[index].position.toArray());
    assert.equal(person.civilianSkin.mesh.material, before[index].material);
    assert.equal(person.civilianSkin.mesh.frustumCulled, before[index].frustumCulled);
  }
});

test('adult and child civilian bullet stains follow the skin through a fall, spread and clear', () => {
  const factory = createCivilianCharacterFactory(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  for (const [index, age] of ['adult', 'child'].entries()) {
    const person = factory.create(index, age, 'woman', 'none'), direction = new THREE.Vector3(0, 0, -1);
    person.position.x = index * 3; scene.add(person);
    const start = new THREE.Vector3(person.position.x, .9 * person.civilianSkin.profile.height, 3);
    const hit = traceCivilianBullet([person], start, direction, 5);
    assert.ok(hit, age);
    recordCivilianBloodStain(person, new THREE.Vector3(hit.position.x, hit.position.y, hit.position.z), direction, 2);
    const mark = person.userData.bloodStains[0], skin = person.civilianSkin;
    assert.ok(skin.joints[mark.bone], age);
    const original = skin.mesh.material;
    let restore = prepareCivilianBloodStains([person], 2, error => { throw error; });
    assert.notEqual(skin.mesh.material, original);
    const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <color_fragment>' };
    skin.mesh.material.onBeforeCompile(shader);
    const uniform = shader.uniforms.bloodCenters.value[0], initial = uniform.clone();
    restore();
    assert.equal(skin.mesh.material, original);
    person.rotation.z = 1.4;
    updateCivilianAppearance([person], camera, 'low');
    restore = prepareCivilianBloodStains([person], 6, error => { throw error; });
    assert.ok(uniform.w > initial.w);
    assert.ok(new THREE.Vector3(uniform.x, uniform.y, uniform.z).distanceTo(
      new THREE.Vector3(initial.x, initial.y, initial.z)) > .1);
    restore();
    clearCivilianBloodStains(person);
    assert.equal(person.userData.bloodStains, undefined);
    assert.equal(skin.mesh.material, skin.materials[skin.surfaceLevel]);
  }
});

test('civilian bullet wounds sample the current skin after a person or ferry moves', () => {
  const scene = new THREE.Scene(), parent = new THREE.Group();
  const person = createCivilianCharacterFactory().create(0, 'adult', 'woman', 'none');
  scene.add(parent); parent.add(person); scene.updateMatrixWorld(true);
  const direction = new THREE.Vector3(0, 0, -1);
  for (const move of [
    () => person.position.set(-24, 0, 43),
    () => { parent.position.set(12, 0, -18); parent.rotation.y = .4; },
  ]) {
    move();
    const center = person.getWorldPosition(new THREE.Vector3());
    const hit = traceCivilianBullet([person], center.clone().add(new THREE.Vector3(0, .9, 3)), direction, 5,
      target => target.getWorldPosition(new THREE.Vector3()));
    assert.ok(hit);
    const point = new THREE.Vector3(hit.position.x, hit.position.y, hit.position.z);
    const surface = recordCivilianBloodStain(person, point, direction, 2);
    const skin = person.civilianSkin, mark = person.userData.bloodStains.at(-1);
    assert.ok(surface.distanceTo(point) < .3, 'the wound must stay near the hit');
    assert.equal(mark.bone, 'torso');
    assert.ok(mark.center.clone().applyMatrix4(skin.joints[mark.bone].matrixWorld).distanceTo(surface) < 1e-6);
  }
});

test('civilian stains preserve private ferry opacity and do not modify shared shore materials', () => {
  const factory = createCivilianCharacterFactory(), scene = new THREE.Scene(), ferry = new THREE.Group();
  const person = factory.create(4, 'adult', 'woman', 'none'), camera = new THREE.PerspectiveCamera();
  scene.add(ferry); ferry.add(person);
  ferry.position.x = (NANJING_FERRY_ROUTE.hiddenX + NANJING_FERRY_ROUTE.visibleStartX) / 2;
  const point = new THREE.Vector3(ferry.position.x, .95, .15), direction = new THREE.Vector3(0, 0, -1);
  recordCivilianBloodStain(person, point, direction, 1);
  updateFerryVisibility(ferry);
  const faded = person.civilianSkin.mesh.material;
  let restore = prepareCivilianBloodStains([person], 2, error => { throw error; });
  const stained = person.civilianSkin.mesh.material;
  assert.notEqual(stained, faded);
  assert.equal(stained.opacity, .5);
  assert.equal(stained.transparent, true);
  assert.equal(stained.depthWrite, false);
  restore();
  ferry.position.x = NANJING_FERRY_ROUTE.visibleStartX; updateFerryVisibility(ferry);
  updateCivilianAppearance([person], camera, 'low');
  restore = prepareCivilianBloodStains([person], 4, error => { throw error; });
  assert.equal(person.civilianSkin.mesh.material.opacity, 1);
  assert.equal(person.civilianSkin.mesh.material.transparent, false);
  assert.equal(person.civilianSkin.mesh.material.depthWrite, true);
  assert.equal(person.civilianSkin.mesh.material.normalMap, null);
  restore();
  restoreFerryPassenger(person);
  assert.equal(person.civilianSkin.mesh.material, factory.simpleMaterial);
  assert.equal(factory.material.opacity, 1);
  assert.equal(factory.simpleMaterial.opacity, 1);
  clearCivilianBloodStains(person);
});

test('a failed civilian stain is isolated and reported without leaving other materials bound', () => {
  const factory = createCivilianCharacterFactory(), scene = new THREE.Scene();
  const good = factory.create(1, 'adult', 'man', 'none'), bad = factory.create(2, 'adult', 'man', 'none');
  scene.add(good, bad);
  recordCivilianBloodStain(good, new THREE.Vector3(0, 1, .2), new THREE.Vector3(0, 0, -1), 1);
  bad.userData.bloodStains = [{ bone: 'missing', center: new THREE.Vector3(),
    normal: new THREE.Vector3(0, 0, 1), time: 1, size: .1 }];
  const original = good.civilianSkin.mesh.material, failures = [];
  const restore = prepareCivilianBloodStains([good, bad], 2, error => failures.push(error));
  assert.equal(failures.length, 1);
  assert.equal(bad.civilianSkin.bloodFailed, true);
  assert.notEqual(good.civilianSkin.mesh.material, original);
  restore();
  assert.equal(good.civilianSkin.mesh.material, original);
  clearCivilianBloodStains(bad);
  assert.equal(bad.civilianSkin.bloodFailed, undefined);
});

test('offscreen civilian blood preparation resumes with the current pose and age when the camera turns', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .1, 200);
  const parent = new THREE.Group();
  const person = createCivilianCharacterFactory().create(1, 'adult', 'woman', 'none');
  person.position.set(20, 0, 0); scene.add(parent); parent.add(person);
  person.userData.bloodStains = [{ bone: 'torso', center: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1),
    time: 0, size: .19 }];
  const skin = person.civilianSkin, original = skin.mesh.material;
  let restore = prepareCivilianBloodStains([person], 1, error => { throw error; }, camera);
  assert.equal(skin.mesh.material, original);
  assert.equal(skin.blood, undefined);
  restore();

  person.rotation.z = .5;
  parent.position.set(3, 0, -2);
  camera.lookAt(person.getWorldPosition(new THREE.Vector3()));
  restore = prepareCivilianBloodStains([person], 5, error => { throw error; }, camera);
  assert.notEqual(skin.mesh.material, original);
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <color_fragment>' };
  skin.mesh.material.onBeforeCompile(shader);
  const center = shader.uniforms.bloodCenters.value[0];
  assert.equal(center.w, .19);
  assert.ok(new THREE.Vector3(center.x, center.y, center.z).distanceTo(
    new THREE.Vector3().setFromMatrixPosition(skin.joints.torso.matrixWorld)) < 1e-6);
  restore();
  assert.equal(skin.mesh.material, original);

  camera.lookAt(0, 0, -1);
  skin.mesh.frustumCulled = false;
  restore = prepareCivilianBloodStains([person], 6, error => { throw error; }, camera);
  assert.notEqual(skin.mesh.material, original);
  restore();
});

test('civilian blood remains prepared when the mesh bounding sphere intersects the view edge', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .1, 200);
  const person = createCivilianCharacterFactory().create(1, 'adult', 'woman', 'none');
  person.position.set(6.5, 0, -10); scene.add(person);
  person.userData.bloodStains = [{ bone: 'torso', center: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1),
    time: 0, size: .19 }];
  const skin = person.civilianSkin, original = skin.mesh.material;
  const restore = prepareCivilianBloodStains([person], 1, error => { throw error; }, camera);
  assert.notEqual(skin.mesh.material, original);
  restore();
  assert.equal(skin.mesh.material, original);
});
