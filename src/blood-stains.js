import * as THREE from 'three';
import { valueNoise2D } from './value-noise.js';

const BODY_LIMIT = 3, GROUND_LIMIT = 32, GROUND_LIFE = 180, GROUND_SIZE = .65;
const bodyBones = { head: 'Head', torso: 'Spine', pelvis: 'Hips', neck: 'Neck' };
const limbBones = { 'upper-arm': 'Arm', forearm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', shin: 'Leg', foot: 'Foot' };
const groundSamples = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
  .map(([x, z]) => [x * GROUND_SIZE, z * GROUND_SIZE]);

export function recordBloodStain(actor, hit, direction, time, boneFor) {
  const { bodyPart, hitZone } = hit.object.userData;
  const side = bodyPart.startsWith('Left-') ? 'Left' : bodyPart.startsWith('Right-') ? 'Right' : '';
  const bone = side ? side + limbBones[bodyPart.slice(side.length + 1)] : bodyBones[bodyPart];
  recordBoneBloodStain(actor, hit.point, direction, time, bone, hitZone === 'torso' ? .19 : hitZone === 'head' ? .10 : .13, boneFor);
}

function recordBoneBloodStain(actor, point, direction, time, bone, size, boneFor) {
  const frame = boneFor(bone);
  const inverse = new THREE.Matrix4().copy(frame).invert();
  const center = point.clone().applyMatrix4(inverse);
  const normal = direction.clone().negate().transformDirection(inverse);
  const marks = actor.bloodStains ??= [];
  if (marks.length === BODY_LIMIT) marks.shift();
  marks.push({ bone, center, normal, time, size });
}

export function recordCivilianBloodStain(civilian, point, direction, time) {
  const skin = civilian.civilianSkin;
  if (!skin?.mesh || !point?.isVector3 || !direction?.isVector3 || direction.lengthSq() < 1e-8)
    throw new RangeError('Civilian blood requires a skinned character and a nonzero impact direction');
  civilian.updateWorldMatrix(true, true);
  // SkinnedMesh refreshes its attached bind inverse in updateMatrixWorld, not updateWorldMatrix.
  skin.mesh.updateMatrixWorld(true);
  const travel = direction.clone().normalize(), reach = .8 * skin.profile.height + .15;
  const ray = new THREE.Raycaster(point.clone().addScaledVector(travel, -reach), travel, 0, reach * 2);
  const intersection = ray.intersectObject(skin.mesh)[0];
  const surface = intersection?.point ?? point;
  const indices = intersection?.face
    ? [intersection.face.a, intersection.face.b, intersection.face.c]
    : Array.from({ length: skin.mesh.geometry.attributes.position.count }, (_, index) => index);
  const vertex = new THREE.Vector3(), closest = new THREE.Vector3();
  let nearest = Infinity, vertexIndex = -1;
  for (const index of indices) {
    skin.mesh.getVertexPosition(index, vertex).applyMatrix4(skin.mesh.matrixWorld);
    const distance = vertex.distanceToSquared(surface);
    if (distance < nearest) { nearest = distance; vertexIndex = index; closest.copy(vertex); }
  }
  if (vertexIndex < 0) throw new Error('Civilian blood could not locate a skinned surface');
  const jointIndices = skin.mesh.geometry.attributes.skinIndex, weights = skin.mesh.geometry.attributes.skinWeight;
  let joint = 0;
  for (let index = 1; index < 4; index++)
    if (weights.getComponent(vertexIndex, index) > weights.getComponent(vertexIndex, joint)) joint = index;
  const bone = skin.skeleton.bones[jointIndices.getComponent(vertexIndex, joint)];
  if (!bone) throw new Error('Civilian blood surface has no owning bone');
  const size = (bone.name === 'head' ? .10 : bone.name === 'torso' ? .19 : .13) * skin.profile.height;
  const position = intersection?.point ?? closest;
  recordBoneBloodStain(civilian.userData, position, travel, time, bone.name, size,
    name => skin.joints[name].matrixWorld);
  return position.clone();
}

function bloodSpread(age, seconds) {
  return THREE.MathUtils.smoothstep(age, 0, seconds);
}

export function createUniformBloodStains() {
  const centers = Array.from({ length: BODY_LIMIT }, () => new THREE.Vector4());
  const normals = Array.from({ length: BODY_LIMIT }, () => new THREE.Vector3());
  const center = new THREE.Vector3();
  const uniforms = { bloodCenters: { value: centers }, bloodNormals: { value: normals } };
  const materials = new Map(), versions = new Map(), bindings = [];
  const restore = () => {
    for (const { mesh, original } of bindings) mesh.material = original;
    bindings.length = 0;
  };
  const clone = source => {
    let copy = materials.get(source);
    if (copy) {
      if (versions.get(source) !== source.version) {
        copy.copy(source);
        copy.needsUpdate = true;
        versions.set(source, source.version);
      }
      if (copy.transparent !== source.transparent) {
        copy.transparent = source.transparent;
        copy.needsUpdate = true;
      }
      copy.opacity = source.opacity;
      copy.depthWrite = source.depthWrite;
      return copy;
    }
    copy = source.clone();
    copy.onBeforeCompile = function (shader, renderer) {
      source.onBeforeCompile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = `varying vec3 vBloodWorld;\n${shader.vertexShader}`
        .replace('#include <project_vertex>', '#include <project_vertex>\nvBloodWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = `varying vec3 vBloodWorld;\nuniform vec4 bloodCenters[${BODY_LIMIT}];\nuniform vec3 bloodNormals[${BODY_LIMIT}];\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', `#include <color_fragment>
float bloodMask = 0.0;
for (int i = 0; i < ${BODY_LIMIT}; i++) {
  if (bloodCenters[i].w <= 0.0) continue;
  vec3 delta = vBloodWorld - bloodCenters[i].xyz;
  float depth = dot(delta, bloodNormals[i]);
  vec3 tangent = delta - depth * bloodNormals[i];
  float edge = 0.88 + 0.12 * sin(dot(tangent, vec3(93.0, 67.0, 37.0))) * cos(dot(tangent, vec3(57.0, -89.0, 103.0)));
  float stain = (1.0 - smoothstep(edge * 0.45, edge, length(tangent) / bloodCenters[i].w))
    * (1.0 - smoothstep(0.06, 0.16, abs(depth)));
  bloodMask = max(bloodMask, stain);
}
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.39, 0.09, 0.11) + vec3(0.038, 0.0015, 0.003), bloodMask * 0.9);`);
    };
    copy.customProgramCacheKey = () => `${source.customProgramCacheKey()}:uniform-blood-v1`;
    materials.set(source, copy);
    versions.set(source, source.version);
    return copy;
  };
  return {
    restore,
    dispose() {
      restore();
      for (const material of materials.values()) material.dispose();
      materials.clear(); versions.clear();
    },
    apply(root, marks, time, boneFor) {
      for (let i = 0; i < BODY_LIMIT; i++) {
        const mark = marks[i];
        if (!mark) { centers[i].w = 0; continue; }
        const frame = boneFor(mark.bone);
        center.copy(mark.center).applyMatrix4(frame);
        centers[i].set(center.x, center.y, center.z, mark.size * (.34 + .66 * bloodSpread(time - mark.time, 3.2)));
        normals[i].copy(mark.normal).transformDirection(frame);
      }
      const used = new Set();
      root.traverseVisible(mesh => {
        if (!mesh.isSkinnedMesh) return;
        const original = mesh.material;
        const owned = source => { used.add(source); return clone(source); };
        mesh.material = Array.isArray(original) ? original.map(owned) : owned(original);
        bindings.push({ mesh, original });
      });
      for (const [source, copy] of materials) if (!used.has(source)) {
        copy.dispose(); materials.delete(source); versions.delete(source);
      }
      return bindings.length ? marks.length : 0;
    },
  };
}

export function createCivilianBloodWarmup() {
  const variants = [createUniformBloodStains(), createUniformBloodStains()];
  return (civilians, scene, camera) => {
    const people = civilians.filter(civilian => civilian.parent === scene).slice(0, variants.length);
    if (people.length !== variants.length) throw new Error('Civilian blood preparation requires two scene characters');
    const position = camera.position.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 5);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const prepared = [];
    const restore = () => {
      for (const { person, skin, stains, visible, position, material, frustumCulled } of prepared) {
        stains.restore();
        person.visible = visible; person.position.copy(position);
        skin.mesh.material = material; skin.mesh.frustumCulled = frustumCulled;
        person.updateWorldMatrix(true, true);
      }
    };
    try {
      for (const [index, person] of people.entries()) {
        const skin = person.civilianSkin, stains = variants[index];
        const surface = index ? 'simple' : 'detailed';
        if (!skin?.mesh || !skin.materials?.[surface]?.isMaterial)
          throw new Error(`Civilian blood preparation requires the ${surface} material`);
        prepared.push({ person, skin, stains, visible: person.visible, position: person.position.clone(),
          material: skin.mesh.material, frustumCulled: skin.mesh.frustumCulled });
        person.visible = true;
        person.position.copy(position).addScaledVector(right, (index - .5) * .8);
        person.position.y -= 1;
        skin.mesh.material = skin.materials[surface];
        skin.mesh.frustumCulled = false;
        person.updateWorldMatrix(true, true);
        stains.apply(person, [], 0, () => { throw new Error('Empty blood preparation cannot sample bones'); });
      }
    } catch (error) {
      restore();
      throw error;
    }
    return restore;
  };
}

export function prepareCivilianBloodStains(civilians, time, onError, camera = null) {
  const prepared = [];
  let frustum = null;
  if (camera) {
    camera.updateWorldMatrix(true, false);
    frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }
  for (const civilian of civilians) {
    const skin = civilian.civilianSkin, marks = civilian.userData.bloodStains;
    if (!civilian.visible || !civilian.parent || !marks?.length || skin.bloodFailed) continue;
    try {
      civilian.updateWorldMatrix(true, true);
      if (frustum && skin.mesh.frustumCulled && !frustum.intersectsObject(skin.mesh)) continue;
      const stains = skin.blood ??= createUniformBloodStains();
      stains.apply(civilian, marks, time, name => skin.joints[name].matrixWorld);
      prepared.push(stains);
    } catch (error) {
      skin.blood?.dispose();
      skin.blood = null;
      skin.bloodFailed = true;
      onError(error);
    }
  }
  return () => { for (const stains of prepared) stains.restore(); };
}

export function clearCivilianBloodStains(civilian) {
  civilian.civilianSkin.blood?.dispose();
  delete civilian.civilianSkin.blood;
  delete civilian.civilianSkin.bloodFailed;
  delete civilian.userData.bloodStains;
}

function groundTexture() {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
    const noise = valueNoise2D(x * .18, y * .18), angle = Math.atan2(v, u);
    const edge = .78 + .09 * Math.sin(angle * 5) + .08 * Math.cos(angle * 7) + .19 * (noise - .5);
    const alpha = THREE.MathUtils.smoothstep(edge - Math.hypot(u, v), 0, .28) * (.65 + .35 * noise);
    pixels.set([69, 13, 19, Math.round(235 * alpha)], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createGroundBloodStains(scene, supportAt, isDry) {
  const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), map = groundTexture();
  const marks = Array.from({ length: GROUND_LIMIT }, () => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    mesh.visible = false; scene.add(mesh);
    return { mesh, time: -Infinity };
  });
  const pending = new Set();
  let next = 0;
  return {
    queue(actor) {
      if (actor.bloodStains?.length && actor.casualty && !actor.corpseRemoved) pending.add(actor);
    },
    forget(actor) { pending.delete(actor); },
    update(time, enabled, torsoAt) {
      for (const actor of pending) {
        if (actor.corpseRemoved) { pending.delete(actor); continue; }
        if (actor.tactics.corpseFerry || time < actor.casualty.time + actor.casualty.duration) continue;
        pending.delete(actor);
        const { x, z } = torsoAt(actor, time), y = supportAt(x, z, actor.position.y);
        const d = GROUND_SIZE;
        if (!isDry(x, z) || groundSamples.some(([dx, dz]) => !isDry(x + dx, z + dz))) continue;
        const heights = groundSamples.map(([dx, dz]) => supportAt(x + dx, z + dz, y));
        const slopeX = (heights[1] - heights[0]) / (2 * d), slopeZ = (heights[3] - heights[2]) / (2 * d);
        if (Math.hypot(slopeX, slopeZ) > .6 || heights.some((h, i) =>
          Math.abs(h - (y + groundSamples[i][0] * slopeX + groundSamples[i][1] * slopeZ)) > .10)) continue;
        const mark = marks[next++ % GROUND_LIMIT];
        mark.time = time; mark.actorId = actor.id;
        mark.mesh.position.set(x, y + .028, z);
        mark.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-slopeX, 1, -slopeZ).normalize());
        mark.mesh.rotateY(next * 2.399963);
      }
      for (const { mesh, time: born } of marks) {
        const age = time - born;
        mesh.visible = enabled && age >= 0 && age < GROUND_LIFE;
        if (!mesh.visible) continue;
        mesh.scale.setScalar(GROUND_SIZE * (.23 + .77 * bloodSpread(age, 4.5)));
        mesh.material.opacity = Math.min(1, (GROUND_LIFE - age) / 12);
      }
    },
    clear() {
      pending.clear(); next = 0;
      for (const mark of marks) { mark.time = -Infinity; mark.actorId = null; mark.mesh.visible = false; }
    },
    get snapshot() {
      return { visible: marks.filter(mark => mark.mesh.visible).map(({ mesh, actorId }) =>
        ({ actorId, position: mesh.position.toArray(), radius: mesh.scale.x })) };
    },
  };
}
