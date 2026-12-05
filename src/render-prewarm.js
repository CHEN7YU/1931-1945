import * as THREE from 'three';

// WebGLRenderer.compileAsync() only prepares shader programs. The first real draw
// still has to upload geometry, morph textures and instance buffers. Historical
// soldiers contain many mutually exclusive pose banks, so leaving those uploads
// until a casualty or weapon pose first appears can stall a live battle for
// several seconds. Draw every bank once into a 1x1 target while the loading
// screen is still active, then restore the presentation state exactly.
export async function prewarmObject3D(renderer, scene, camera, root) {
  if (!renderer?.compileAsync || !scene?.isObject3D || !camera?.isCamera || !root?.isObject3D)
    throw new TypeError('Render prewarm requires a renderer, scene, camera and object root');

  if (!renderer.render || !renderer.getRenderTarget || !renderer.setRenderTarget) {
    await renderer.compileAsync(scene, camera);
    return { compiled: true, rendered: false, instances: 0 };
  }

  const states = [], warmMatrix = new THREE.Matrix4().makeTranslation(0, 0, -5);
  let instances = 0;
  root.traverse(object => {
    const state = { object, visible: object.visible };
    object.visible = true;
    if (object.isInstancedMesh) {
      state.count = object.count;
      state.matrix = object.instanceMatrix.array.slice(0, 16);
      object.count = 1;
      object.setMatrixAt(0, warmMatrix);
      object.instanceMatrix.needsUpdate = true;
      instances++;
    }
    states.push(state);
  });

  // A 1x1 fire-and-forget draw lets some Windows drivers defer buffer uploads
  // and pipeline finalisation until the first real battlefield frame. A small
  // target plus one pixel readback creates a hard completion point while the
  // loading screen is still covering the canvas.
  const target = new THREE.WebGLRenderTarget(64, 64, { depthBuffer: true, stencilBuffer: false });
  const previousTarget = renderer.getRenderTarget();
  const warmCamera = camera.clone();
  warmCamera.position.set(0, 1.5, 6);
  warmCamera.lookAt(0, 1, 0);
  warmCamera.updateMatrixWorld(true);
  try {
    renderer.setRenderTarget(target);
    // Compile and draw through the real scene, not the isolated force root.
    // Historical materials need the battlefield's light, shadow and fog
    // defines; compiling the root alone only warms an unlit shader variant.
    await renderer.compileAsync(scene, warmCamera);
    renderer.render(scene, warmCamera);
    if (typeof renderer.readRenderTargetPixels === 'function')
      renderer.readRenderTargetPixels(target, 0, 0, 1, 1, new Uint8Array(4));
    // Chrome/ANGLE can maintain a separate pipeline cache for the default
    // framebuffer. Draw once through that exact path while the loading overlay
    // is still visible, then force completion so battle frames inherit the
    // uploaded buffers and finalised programs instead of paying on first sight.
    renderer.setRenderTarget(previousTarget);
    renderer.render(scene, warmCamera);
    renderer.getContext?.().finish?.();
  } finally {
    for (let index = states.length - 1; index >= 0; index--) {
      const state = states[index], object = state.object;
      object.visible = state.visible;
      if (object.isInstancedMesh) {
        object.instanceMatrix.array.set(state.matrix, 0);
        object.instanceMatrix.needsUpdate = true;
        object.count = state.count;
      }
    }
    renderer.setRenderTarget(previousTarget);
    target.dispose();
  }
  return { compiled: true, rendered: true, instances };
}
