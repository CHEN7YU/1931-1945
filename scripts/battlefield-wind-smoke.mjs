import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu, setQualityPreset } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.__windSmoke = {
        inspect() {
          camera.updateMatrixWorld(true);
          const direction = camera.getWorldDirection(new THREE.Vector3());
          direction.y = 0;
          direction.normalize();
          const mesh = battlefieldWind.dust;
          const alignments = [];
          for (let i = 0; i < mesh.count; i++) {
            const matrix = new THREE.Matrix4();
            mesh.getMatrixAt(i, matrix);
            if (new THREE.Vector3().setFromMatrixScale(matrix).x < .01) continue;
            alignments.push(Math.abs(new THREE.Vector3(0, 0, 1).transformDirection(matrix).dot(direction)));
          }
          return { state, time, direction: direction.toArray(), visible: mesh.visible,
            opacity: mesh.material.opacity, count: mesh.count, alignments };
        },
        pixels() {
          const mesh = battlefieldWind.dust, visible = mesh.visible;
          const gl = renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
          const read = () => {
            renderer.render(scene, camera);
            const pixels = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            if (gl.getError() !== gl.NO_ERROR) throw new Error('Wind pixel probe failed');
            return pixels;
          };
          try {
            const on = read();
            mesh.visible = false;
            const off = read();
            let changed = 0;
            for (let i = 0; i < on.length; i += 4) {
              const difference = Math.max(Math.abs(on[i] - off[i]),
                Math.abs(on[i + 1] - off[i + 1]), Math.abs(on[i + 2] - off[i + 2]));
              if (difference >= 4) changed++;
            }
            return { changed, width, height };
          } finally {
            mesh.visible = visible;
            renderer.render(scene, camera);
          }
        },
      };
    ` });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
  url.searchParams.set('campaign', 'nanjing');
  url.searchParams.set('character', 'procedural');
  url.searchParams.set('seed', '1937');
  await page.goto(url.href, { timeout: 180000 });
  await setQualityPreset(page, 'low');
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing' && window.__battle.time >= 4.68,
    null, { timeout: 180000 });

  const forward = await page.evaluate(() => ({ ...window.__windSmoke.inspect(), pixels: window.__windSmoke.pixels() }));
  assert.equal(forward.visible, true);
  assert.ok(forward.pixels.changed > 200, 'the actual game frame must contain visible windblown dust');

  const yaw = await page.evaluate(() => window.__battle.look.yaw);
  await page.mouse.move(480, 270);
  await page.mouse.down({ button: 'right' });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementX: 1190, movementY: 0 })));
  await page.mouse.up({ button: 'right' });
  await page.waitForFunction(previous => Math.abs(window.__battle.look.yaw - previous) > 1.4, yaw);
  await page.waitForFunction(start => window.__battle.time > start + .4, forward.time, { timeout: 60000 });

  const turned = await page.evaluate(() => ({ ...window.__windSmoke.inspect(), pixels: window.__windSmoke.pixels() }));
  assert.ok(Math.abs(turned.direction[0]) > .9, 'the player actually turns toward the wind axis');
  assert.ok(turned.alignments.length > 0 && turned.alignments.every(value => value > .99),
    'production dust remains camera-facing after the player turns');
  assert.ok(turned.pixels.changed > 200, 'dust remains visible in the turned game view');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__battle.state === 'pause');
  await page.waitForFunction(() => !window.__windSmoke.inspect().visible);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ forwardPixels: forward.pixels.changed, turnedPixels: turned.pixels.changed,
    minAlignment: Math.min(...turned.alignments), paused: true }));
} finally {
  await browser.close();
}
