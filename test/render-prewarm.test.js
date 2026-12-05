import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prewarmObject3D } from '../src/render-prewarm.js';

test('render prewarm uploads hidden and empty instance banks once, then restores every state', async () => {
  const scene = new THREE.Scene(), root = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(72, 1, .07, 650);
  const hidden = new THREE.Group(); hidden.visible = false;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(), 4);
  const original = new THREE.Matrix4().makeTranslation(4, 3, 2);
  mesh.setMatrixAt(0, original); mesh.count = 0; mesh.visible = false;
  hidden.add(mesh); root.add(hidden); scene.add(root);

  const previousTarget = { name: 'previous-target' }, targets = [];
  let compileCalls = 0, renderCalls = 0, readbacks = 0, finishes = 0;
  const renderer = {
    async compileAsync(compiledScene, compiledCamera) {
      compileCalls++;
      assert.equal(compiledScene, scene); assert.ok(compiledCamera.isCamera);
    },
    getRenderTarget() { return previousTarget; },
    setRenderTarget(target) { targets.push(target); },
    render(renderedScene, renderedCamera) {
      renderCalls++;
      assert.equal(renderedScene, scene); assert.ok(renderedCamera.isCamera);
      assert.equal(hidden.visible, true); assert.equal(mesh.visible, true); assert.equal(mesh.count, 1);
      const matrix = new THREE.Matrix4(); mesh.getMatrixAt(0, matrix);
      assert.deepEqual(matrix.elements, new THREE.Matrix4().makeTranslation(0, 0, -5).elements);
    },
    readRenderTargetPixels(target, x, y, width, height, destination) {
      readbacks++;
      assert.equal(target, targets[0]);
      assert.deepEqual([x, y, width, height, destination.length], [0, 0, 1, 1, 4]);
    },
    getContext() { return { finish() { finishes++; } }; },
  };

  assert.deepEqual(await prewarmObject3D(renderer, scene, camera, root),
    { compiled: true, rendered: true, instances: 1 });
  assert.equal(compileCalls, 1); assert.equal(renderCalls, 2); assert.equal(readbacks, 1); assert.equal(finishes, 1);
  assert.equal(hidden.visible, false); assert.equal(mesh.visible, false); assert.equal(mesh.count, 0);
  const restored = new THREE.Matrix4(); mesh.getMatrixAt(0, restored);
  assert.deepEqual(restored.elements, original.elements);
  assert.equal(targets.length, 3); assert.notEqual(targets[0], previousTarget);
  assert.equal(targets[1], previousTarget); assert.equal(targets[2], previousTarget);
  mesh.geometry.dispose(); mesh.material.dispose(); mesh.dispose();
});

test('render prewarm remains compatible with compile-only validation renderers', async () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), root = new THREE.Group();
  let calls = 0;
  assert.deepEqual(await prewarmObject3D({ async compileAsync() { calls++; } }, scene, camera, root),
    { compiled: true, rendered: false, instances: 0 });
  assert.equal(calls, 1);
});
