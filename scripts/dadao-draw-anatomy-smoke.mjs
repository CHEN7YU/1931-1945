import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const baseline = process.env.EXPECT_OLD_DADAO_DRAW_ERROR === '1';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/performance', route => route.fulfill({ status: 201, json: { id: 'local-check', saved: true } }));
  if (baseline) await page.route('**/src/dadao.js*', async route => {
    const response = await route.fetch(), source = await response.text();
    const fix = /  state\.pose = \{ phase: 'draw', progress: 0 \};\r?\n/;
    assert.match(source, fix, 'the baseline must remove exactly the historical draw initialization');
    await route.fulfill({ response, body: source.replace(fix, '') });
  });
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.dadaoDrawAnatomyReview = () => {
        const actor = controlledSoldier(entities);
        dispatchControlCommand('equipMelee');
        const before = JSON.stringify({ rifle: actor.rifle, dadao: actor.dadao, health: actor.health });
        let failure = null, parts = 0;
        try { parts = soldierHits.sync(actor, time).children.length; }
        catch (error) { failure = { name: error.name, message: error.message, stack: error.stack }; }
        return { equipped: actor.dadao.equipped, phase: actor.dadao.pose.phase, parts, failure,
          unchanged: before === JSON.stringify({ rifle: actor.rifle, dadao: actor.dadao, health: actor.health }) };
      };` });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5187/');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Regression must stay local');
  url.searchParams.set('campaign', 'nanjing');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  const result = await page.evaluate(() => window.dadaoDrawAnatomyReview());
  assert.equal(result.equipped, true);
  assert.equal(result.unchanged, true);
  if (baseline) {
    assert.equal(result.phase, 'stowed');
    assert.equal(result.failure?.name, 'RangeError');
    assert.match(result.failure.message, /dadao world grip phase/);
    assert.match(result.failure.stack, /sampleDadaoWorldGrip/);
  } else {
    assert.equal(result.phase, 'draw');
    assert.equal(result.failure, null);
    assert.ok(result.parts > 0);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, baseline, result }));
} finally {
  await browser.close();
}
