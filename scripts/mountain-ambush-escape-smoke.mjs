import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { continueIdentitySelection } from './game-entry.mjs';
import { MOUNTAIN_BALANCE_KEY, MOUNTAIN_BALANCE_REPORT_SCHEMA } from '../src/mountain-ambush-balance.js';
import { CAMPAIGN_PROGRESS_KEY } from '../src/campaign-progress.js';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', error => errors.push(error.stack ?? error.message));
page.setDefaultTimeout(240000);
await page.addInitScript(keys => keys.forEach(key => localStorage.removeItem(key)),
  [MOUNTAIN_BALANCE_KEY, CAMPAIGN_PROGRESS_KEY]);

try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=procedural`);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await continueIdentitySelection(page);
  await page.locator('#confirm-deploy').click();
  await page.waitForFunction(() => window.__battle?.state === 'playing');

  // Deliberately never fire. The six real trucks continue over the complete
  // route while every ambush AI remains under the pre-shot hold order.
  let reported = -1;
  const started = Date.now(), deadline = started + 210000;
  while (Date.now() < deadline) {
    const mission = await page.evaluate(() => window.__battle.mountainAmbush);
    if (mission.outcome) break;
    const checkpoint = Math.floor((Date.now() - started) / 15000);
    if (checkpoint > reported) {
      reported = checkpoint;
      console.log(`escape smoke: stage=${mission.stage}, escaped=${mission.escapedTrucks}, ` +
        `resolved=${mission.trucks.filter(truck => truck.result).length}`);
    }
    await page.waitForTimeout(1000);
  }

  const mission = await page.evaluate(() => window.__battle.mountainAmbush);
  assert.equal(mission.outcome, 'convoy-escaped');
  assert.equal(mission.stage, 'defeat');
  assert.equal(mission.triggerShotId, null, '本流程必须保持玩家未开枪');
  assert.equal(mission.escapedTrucks, 4, '第4辆越线后立即失败，不应继续计数');
  assert.equal(mission.trucks.filter(truck => truck.result === 'escaped').length, 4);
  assert.equal(mission.trucks.filter(truck => truck.result === null).length, 2);
  assert.equal(mission.progress.completed, false);
  assert.equal(mission.progress.attempts, 1);
  assert.equal(mission.progress.victories, 0);
  assert.equal(mission.balance.records.length, 1);
  assert.equal(mission.balance.records[0].outcome, 'convoy-escaped');

  await page.waitForFunction(() => window.__battle.state === 'defeat' && window.__battle.battleEnding.phase === 'done',
    null, { timeout: 30000 });
  assert.match(await page.locator('#overlay-title').textContent(), /第4辆军车突破了封锁/);
  assert.match(await page.locator('#overlay-description').textContent(), /4 辆军车越过西侧出口线/);
  assert.match(await page.locator('#battle-summary').textContent(), /逃出 4\/3/);
  assert.equal(await page.locator('#retry-mission').isVisible(), true);
  assert.equal(await page.locator('#mountain-balance-tools').isVisible(), true);
  await page.locator('#mountain-balance-copy').click();
  await page.waitForFunction(() => document.getElementById('mountain-balance-copy-status').textContent.includes('已复制'));
  const report = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(report.schema, MOUNTAIN_BALANCE_REPORT_SCHEMA);
  assert.equal(report.summary.rounds, 1);
  assert.equal(report.records[0].outcome, 'convoy-escaped');
  assert.equal(report.records[0].escapedTrucks, 4);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('mountain-ambush natural fourth-truck escape defeat passed');
} finally { await browser.close(); }
