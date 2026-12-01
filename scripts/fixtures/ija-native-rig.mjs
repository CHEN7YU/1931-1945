import * as THREE from 'three';

export function parseIjaNativeGlbJson(buffer) {
  return JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString());
}

export function createIjaNativeRig(gltf) {
  const joints = new Set(gltf.skins[0].joints), bones = new Map();
  const nodes = gltf.nodes.map((node, index) => {
    const object = joints.has(index) ? new THREE.Bone() : new THREE.Group();
    object.name = node.name;
    if (node.translation) object.position.fromArray(node.translation);
    if (node.rotation) object.quaternion.fromArray(node.rotation);
    if (node.scale) object.scale.fromArray(node.scale);
    if (node.matrix) new THREE.Matrix4().fromArray(node.matrix).decompose(object.position, object.quaternion, object.scale);
    if (joints.has(index)) bones.set(node.name, object);
    return object;
  });
  gltf.nodes.forEach((node, index) => node.children?.forEach(child => nodes[index].add(nodes[child])));
  return { bones, roots: gltf.scenes[gltf.scene ?? 0].nodes.map(index => nodes[index]) };
}
