import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { continueIdentitySelection } from './game-entry.mjs';
import { MOUNTAIN_BALANCE_KEY } from '../src/mountain-ambush-balance.js';
import { CAMPAIGN_PROGRESS_KEY } from '../src/campaign-progress.js';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.stack ?? error.message));
page.setDefaultTimeout(300000);
await page.addInitScript(keys => keys.forEach(key => localStorage.removeItem(key)),
  [MOUNTAIN_BALANCE_KEY, CAMPAIGN_PROGRESS_KEY]);

const battleSummary = () => page.evaluate(() => {
  const battle = window.__battle;
  return {
    state: battle.state,
    time: battle.time,
    enemies: battle.enemies,
    playerAlive: battle.allies.filter(actor => actor.health > 0).length,
    stragglers: battle.enemyPositions.length <= 3 ? battle.enemyPositions : [],
    mountainAmbush: battle.mountainAmbush,
    battleEnding: battle.battleEnding,
  };
});

try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=procedural`);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await continueIdentitySelection(page);
  assert.equal(await page.locator('#confirm-deploy').isDisabled(), false, 'mountain ambush deployment must be available');
  await page.locator('#confirm-deploy').click();
  await page.waitForFunction(() => window.__battle?.state === 'playing');

  // Use the real player fire path. From here onward the mission must resolve
  // only through convoy, passenger, AI combat, and victory rules.
  await page.waitForTimeout(3500);
  await page.locator('#world').dispatchEvent('mousedown', { button: 0 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })));
  await page.waitForFunction(() => window.__battle.mountainAmbush.stage === 'ambush');

  let lastReport = -1;
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    const snapshot = await battleSummary();
    if (snapshot.mountainAmbush.outcome) break;
    const report = Math.floor(snapshot.time / 15);
    if (report > lastReport) {
      lastReport = report;
      const mission = snapshot.mountainAmbush;
      console.log(`victory smoke: t=${snapshot.time.toFixed(1)}s, enemies=${snapshot.enemies}, ` +
        `player=${snapshot.playerAlive}/11, stopped=${mission.stoppedTrucks}, ` +
        `destroyed=${mission.destroyedTrucks}, escaped=${mission.escapedTrucks}`);
    }
    await page.waitForTimeout(1000);
  }

  const mission = (await battleSummary()).mountainAmbush;
  if (!mission.outcome) throw new Error(`Natural mission did not resolve\n${JSON.stringify(await battleSummary(), null, 2)}`);
  assert.equal(mission.outcome, 'victory', `natural mission outcome was ${mission.outcome}`);
  assert.equal(mission.stage, 'victory');
  assert.equal(mission.trucks.length, 6);
  assert.equal(mission.trucks.every(truck => truck.result !== null), true, 'all six trucks must have a result');
  assert.ok(mission.escapedTrucks <= 3, 'victory permits no more than three escaped trucks');
  assert.ok(mission.result?.victory, 'completed campaign must expose a victory result');
  assert.ok(mission.result.score > 0, 'victory must receive a positive score');
  assert.match(mission.result.grade, /^[SABCD]$/);
  assert.equal(mission.balance.summary.rounds, 1);
  assert.equal(mission.balance.summary.victories, 1);
  assert.equal(mission.balance.records.length, 1);
  assert.equal(mission.balance.records[0].outcome, 'victory');
  assert.equal(mission.balance.records[0].score, mission.result.score);
  assert.equal(mission.progress.completed, true);
  assert.equal(mission.progress.attempts, 1);
  assert.equal(mission.progress.victories, 1);
  assert.equal(mission.progress.best.score, mission.result.score);

  await page.waitForFunction(() => window.__battle.state === 'victory' && window.__battle.battleEnding.phase === 'done',
    null, { timeout: 30000 });
  assert.match(await page.locator('#overlay-title').textContent(), /山道车队已被截断/);
  assert.match(await page.locator('#overlay-description').textContent(), /六辆军车均已得到结果/);
  assert.match(await page.locator('#battle-summary').textContent(), /截停/);
  assert.match(await page.locator('#result-player-score').textContent(), /任务评分.*本机进度 1胜\/1局.*最佳/);
  assert.equal(await page.locator('#retry-mission').isVisible(), true, '结算页必须能直接重新挑战');
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('#retry-mission').click(),
  ]);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  assert.match(page.url(), /[?&]campaign=mountain-ambush(?:&|$)/, '重新挑战必须保留当前关卡');
  assert.equal((await page.evaluate(() => window.__battle.mountainAmbush)).stage, 'waiting');
  await page.waitForFunction(() => document.getElementById('overlay').dataset.deploymentStep === 'identity');
  assert.equal(await page.locator('#overlay').getAttribute('data-deployment-step'), 'identity');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(`mountain-ambush natural victory, result overlay, and balance persistence passed: ` +
    `${mission.result.score} (${mission.result.grade})`);
} catch (error) {
  const diagnostic = await battleSummary().catch(() => null);
  throw new Error(`${error.stack ?? error.message}\nFinal diagnostic:\n${JSON.stringify(diagnostic, null, 2)}\n` +
    `Page errors:\n${errors.join('\n')}`);
} finally {
  await browser.close();
}
