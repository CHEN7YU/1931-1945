import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/src/main.js*', async route => {
  const response = await route.fetch();
  let source = await response.text();
  for (const signature of ['function updateAI(dt) {', 'function updateVehicles(dt) {']) {
    if (!source.includes(signature)) throw new Error('Cannot isolate combat updates: ' + signature);
    source = source.replace(signature, signature + '\n  if (window.__aftermathIsolate) return;');
  }
  await route.fulfill({ response, body: source + `
    window.__aftermathReview = {
      isolate() { window.__aftermathIsolate = true; },
      spawn(kind) {
        const actor = controlledSoldier(entities), from = actor.position;
        const point = Array.from({ length: 16 }, (_, i) => {
          const angle = i * Math.PI / 8;
          const x = from.x + Math.sin(angle) * 12, z = from.z + Math.cos(angle) * 12;
          return new THREE.Vector3(x, world.groundHeight(x, z), z);
        }).find(candidate => Math.abs(candidate.y - from.y) < .2 &&
          !world.isDeepWater?.(candidate.x, candidate.z) &&
          segmentClear(from, candidate, .42, world.doorSystem.navigationObstacles, null, from.y) &&
          hasLine(camera.position, candidate.clone().add(new THREE.Vector3(0, 1, 0)), 15));
        if (!point) throw new Error('No visible nearby blast site');
        combatEffects.clear();
        controlPose.yaw = Math.atan2(from.x - point.x, from.z - point.z);
        controlPose.pitch = Math.atan2(point.y + 1 - camera.position.y, 12);
        updateCamera(0);
        const original = captureAttackSource(entities, actor, actor.rifle);
        if (kind === 'explosive-pack') {
          const error = grenades.begin(actor.id, actor.grenades, original, time, kind);
          if (error) throw new Error(error);
          Object.assign(actor.grenades.action, { holderId: null, phase: 'flight', resting: true,
            position: { x: point.x, y: point.y + EXPLOSIVE_PACK.size, z: point.z },
            velocity: { x: 0, y: 0, z: 0 }, throwAt: time, pinAt: time, detonateAt: time + .2 });
          actor.grenades.packs--;
        } else {
          const source = { ...original, weaponClass: kind === 'field-gun' ? 'field-gun' : 'grenade-discharger' };
          const start = { x: point.x, y: point.y + 8, z: point.z };
          const shell = kind === 'field-gun'
            ? createProjectile({ id: 'review-' + kind, source, start, target: point,
              duration: .5, damage: 1, radius: 5, firedAt: time })
            : createDischargerShell({ id: 'review-' + kind, source, start, target: point,
              firedAt: time, random: () => 0 });
          const mesh = shell.kind === 'grenade-discharger' ? createGrenadeDischargerShellModel()
            : new THREE.Mesh(projectileGeometry, shellMaterial);
          mesh.position.copy(start); scene.add(mesh); shellViews.set(shell.id, mesh); shells.push(shell);
        }
        return { point, time };
      },
      snapshot() {
        const puffs = scene.children.filter(object => object.isSprite && object.visible &&
          object.material.color?.getHex() === 0x9a8d7b).map(object => ({
            position: object.position.toArray(), projected: object.position.clone().project(camera).toArray(),
            opacity: object.material.opacity, scale: object.scale.toArray(),
            clear: hasLine(camera.position, object.position, camera.position.distanceTo(object.position) + .1),
          }));
        return { time, effects: combatEffects.snapshot, puffs,
          events: combatEvents.snapshot.history.filter(event => event.type === 'explosion') };
      },
      frames() {
        const puffs = scene.children.filter(object => object.isSprite && object.visible &&
          object.material.color?.getHex() === 0x9a8d7b);
        renderer.render(scene, camera);
        const withSmoke = renderer.domElement.toDataURL('image/png').split(',')[1];
        puffs.forEach(puff => { puff.visible = false; });
        renderer.render(scene, camera);
        const withoutSmoke = renderer.domElement.toDataURL('image/png').split(',')[1];
        puffs.forEach(puff => { puff.visible = true; });
        return { withSmoke, withoutSmoke };
      },
      freeze() { state = 'paused'; },
      resume() { state = 'playing'; }
    };
  ` });
});
try {
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
  url.searchParams.set('campaign', 'taierzhuang-fort');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  await page.evaluate(() => window.__aftermathReview.isolate());
  await page.keyboard.press('Enter');
  if (process.env.EFFECTS_OUTPUT_DIR) await mkdir(process.env.EFFECTS_OUTPUT_DIR, { recursive: true });
  for (const [kind, style] of [['field-gun', 'tank-shell'], ['grenade-discharger', 'grenade-discharger'], ['explosive-pack', 'explosive-pack']]) {
    const start = await page.evaluate(kind => window.__aftermathReview.spawn(kind), kind);
    await page.waitForFunction(({ style, start }) => window.__aftermathReview.snapshot().events.some(event =>
      event.style === style && event.time >= start), { style, start: start.time }, { timeout: 120000 });
    const explosion = await page.evaluate(() => window.__aftermathReview.snapshot());
    await page.waitForFunction(({ time }) => {
      const state = window.__aftermathReview.snapshot();
      return state.time >= time + 1.5 && state.effects.bombAftermath.visiblePuffs > 0;
    }, { time: explosion.time }, { timeout: 120000 });
    const result = await page.evaluate(() => {
      window.__aftermathReview.freeze();
      return window.__aftermathReview.snapshot();
    });
    assert.equal(result.effects.bombAftermath.marks, 1);
    assert.ok(result.effects.bombAftermath.visiblePuffs > 0);
    if (process.env.EFFECTS_OUTPUT_DIR) {
      await page.screenshot({ path: join(process.env.EFFECTS_OUTPUT_DIR, `${kind}.png`) });
      const frames = await page.evaluate(() => window.__aftermathReview.frames());
      await writeFile(join(process.env.EFFECTS_OUTPUT_DIR, `${kind}-with-smoke.png`), Buffer.from(frames.withSmoke, 'base64'));
      await writeFile(join(process.env.EFFECTS_OUTPUT_DIR, `${kind}-without-smoke.png`), Buffer.from(frames.withoutSmoke, 'base64'));
    }
    console.log(JSON.stringify({ kind, start, aftermath: result.effects.bombAftermath, puffs: result.puffs }));
    await page.evaluate(() => window.__aftermathReview.resume());
  }
  assert.deepEqual(errors, []);
  console.log('AI and vehicles disabled; artificially spawned shells and a placed pack, not a natural battle.');
} finally {
  await browser.close();
}
