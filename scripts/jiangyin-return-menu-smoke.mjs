import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
  const baseline = process.env.EXPECT_OLD_JIANGYIN_ERROR === '1';
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/performance', route => route.fulfill({ status: 201, json: { id: 'local-check', saved: true } }));
  if (baseline) await page.route('**/src/jiangyin/jiangyin-launcher.js*', async route => {
    const response = await route.fetch(), body = await response.text();
    const fix = `  document.getElementById('squad-step').hidden = true;
  document.getElementById('confirm-campaign').hidden = false;
  document.getElementById('player-identity').hidden = true;
`;
    assert.ok(body.includes(fix), 'the baseline must remove exactly the new launcher fix');
    await route.fulfill({ response, body: body.replace(fix, '') });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5187/');
  url.searchParams.set('campaign', 'nanjing');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__battle?.state === 'pause');
  await page.locator('#back-menu').click();
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await page.locator('#campaign-choice').selectOption('jiangyin');
  if (baseline) {
    await page.locator('#deploy').click();
    await page.waitForTimeout(200);
    assert.deepEqual(errors, ['Unknown campaign: jiangyin']);
    console.log(JSON.stringify({ passed: true, reproduced: errors[0] }));
  } else {
    assert.equal(await page.locator('#squad-step').isVisible(), false, 'a previous battle must not leave the old deployment button visible');
    assert.equal(await page.locator('#confirm-campaign').isVisible(), true, 'Jiangyin must offer its own entry');
    await page.locator('#campaign-choice').selectOption('nanjing');
    assert.equal(await page.locator('#confirm-campaign').isVisible(), true);
    await page.locator('#campaign-choice').selectOption('jiangyin');
    await page.locator('#confirm-campaign').click();
    await page.waitForURL(url => url.searchParams.get('map') === 'jiangyin');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, returnedFrom: 'nanjing', selected: 'jiangyin' }));
  }
} finally {
  await browser.close();
}
