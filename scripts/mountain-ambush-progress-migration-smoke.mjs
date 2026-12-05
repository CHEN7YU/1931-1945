import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { MOUNTAIN_BALANCE_KEY } from '../src/mountain-ambush-balance.js';
import { CAMPAIGN_PROGRESS_KEY, CAMPAIGN_PROGRESS_SCHEMA } from '../src/campaign-progress.js';

const legacyRecord = { version: 1, recordedAt: '2026-12-05T12:00:00.000Z', outcome: 'victory', elapsed: 142.5,
  escapedTrucks: 1, stoppedTrucks: 5, destroyedTrucks: 4, killedAboard: 55,
  playerAlive: 7, playerTotal: 11, playerKills: 19, teamKills: 82, peakActiveEnemies: 60,
  score: 1215, grade: 'A' };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = []; page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(120000);

try {
  await page.addInitScript(({ balanceKey, progressKey, record }) => {
    localStorage.setItem(balanceKey, JSON.stringify({ version: 1, records: [record] }));
    localStorage.removeItem(progressKey);
  }, { balanceKey: MOUNTAIN_BALANCE_KEY, progressKey: CAMPAIGN_PROGRESS_KEY, record: legacyRecord });
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=procedural`);
  await page.waitForFunction(() => window.__battle?.mountainAmbush?.progress);
  let progress = (await page.evaluate(() => window.__battle.mountainAmbush.progress));
  assert.equal(progress.attempts, 1); assert.equal(progress.victories, 1); assert.equal(progress.completed, true);
  assert.equal(progress.best.score, 1215); assert.equal(progress.best.elapsed, 142.5);
  let saved = JSON.parse(await page.evaluate(key => localStorage.getItem(key), CAMPAIGN_PROGRESS_KEY));
  assert.equal(saved.schema, CAMPAIGN_PROGRESS_SCHEMA); assert.equal(saved.version, 1); assert.equal(saved.events.length, 1);

  await page.reload();
  await page.waitForFunction(() => window.__battle?.mountainAmbush?.progress);
  progress = await page.evaluate(() => window.__battle.mountainAmbush.progress);
  saved = JSON.parse(await page.evaluate(key => localStorage.getItem(key), CAMPAIGN_PROGRESS_KEY));
  assert.equal(progress.attempts, 1, '旧记录刷新后不得重复迁移');
  assert.equal(saved.events.length, 1);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('mountain-ambush legacy balance to normal progress migration passed');
} finally { await browser.close(); }
