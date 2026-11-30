import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const directory = resolve(process.env.ARTIFACT_DIR);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__native-gait-reach', route => route.fulfill({ contentType: 'text/html',
    body: '<html><head><link rel="icon" href="data:,"></head><body style="margin:0"></body></html>' }));
  await page.goto(new URL('/__native-gait-reach', process.env.GAME_URL ?? 'http://127.0.0.1:5187/').href);
  const result = await page.evaluate(async () => {
    const T = await import('/node_modules/.vite/deps/three.js');
    const { loadNraCharacter } = await import('/src/nra-character.js');
    const { createNraMotion } = await import('/src/nra-motion.js');
    const { updateFootContacts } = await import('/src/foot-contact.js');
    const { createRifleState } = await import('/src/rifle-action.js');
    const scene = new T.Scene(); scene.background = new T.Color('#b6bebb');
    scene.add(new T.HemisphereLight(0xfff4e1, 0x424b40, 2));
    const light = new T.DirectionalLight(0xffffff, 2); light.position.set(3, 8, -4); scene.add(light);
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1280, 720); document.body.append(renderer.domElement);
    const camera = new T.PerspectiveCamera(42, 1280 / 720, .05, 100);
    const floor = new T.Mesh(new T.PlaneGeometry(10, 10), new T.MeshStandardMaterial({ color: '#777d6b' }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -.01; scene.add(floor);
    const recoveries = [];
    const template = await loadNraCharacter(() => 0, { onPoseRecovery: (error, context) =>
      recoveries.push({ name: error.name, message: error.message, stage: context.stage }) });
    const view = template.createView(), actor = { id: 'gait-contact-review', team: 'friendly', index: 1,
      formation: { memberCount: 11 }, unitId: 'gait-contact-review', health: 100, groundType: 'infantry',
      position: new T.Vector3(), heading: 0, stance: 'standing', firingPose: null, tactics: {},
      walkPhase: 0, locomotion: { speed: 1.75, mode: 'walk' }, rifle: createRifleState() };
    actor.nativeMotion = createNraMotion(template.motionProfile, actor);
    Object.assign(actor.nativeMotion, { weight: 1, speed: 1.75, lowReady: 1, gaitAim: 0, gaitCharge: 0, gaitCycles: .1 });
    const gait = { jog: 0, walkStride: 1.25, runStride: 1.6, walkContact: .52,
      runContact: .4, walkClearance: .04, heelHeight: .2 };
    updateFootContacts(actor, gait, .1, .01);
    view.bind(actor.id); scene.add(view.root);
    const frames = [];
    for (let step = 0; step < 3; step++) {
      if (step) { actor.position.x += .55; updateFootContacts(actor, gait, .1, .55); }
      const before = JSON.stringify({ position: actor.position.toArray(), contacts: actor.nativeMotion.footContacts });
      view.update(actor, step / 60, null);
      const after = JSON.stringify({ position: actor.position.toArray(), contacts: actor.nativeMotion.footContacts });
      const snapshot = view.snapshot;
      camera.position.set(actor.position.x + 2.5, 1.3, -3.2);
      camera.lookAt(actor.position.x, .85, 0); renderer.render(scene, camera);
      frames.push({ step, before, after, issue: view.issue, gait: snapshot.gait,
        leftFoot: snapshot.leftFoot, image: renderer.domElement.toDataURL() });
    }
    renderer.dispose();
    return { frames, recoveries };
  });
  for (const frame of result.frames) {
    await writeFile(join(directory, `step-${frame.step}.png`), Buffer.from(frame.image.split(',')[1], 'base64'));
    delete frame.image;
    assert.equal(frame.before, frame.after, 'presentation must not change the actor or simulation contact');
    assert.equal(frame.issue, null);
    assert.equal(frame.gait.legPose.kind, 'native-foot-cycle');
    assert.ok(frame.gait.legPose.left.error < 1e-5 && frame.gait.legPose.right.error < 1e-5);
  }
  assert.deepEqual(result.recoveries, []);
  assert.deepEqual(errors, []);
  await writeFile(join(directory, 'observation.json'), JSON.stringify({ ...result, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, scenario: 'artificial displacement with original soldier view', directory }));
} finally {
  await browser.close();
}
