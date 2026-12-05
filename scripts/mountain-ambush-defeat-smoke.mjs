import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { continueIdentitySelection } from './game-entry.mjs';
import { MOUNTAIN_BALANCE_KEY, MOUNTAIN_BALANCE_REPORT_SCHEMA } from '../src/mountain-ambush-balance.js';
import { CAMPAIGN_PROGRESS_KEY } from '../src/campaign-progress.js';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(45000);
await page.addInitScript(keys => keys.forEach(key => localStorage.removeItem(key)),
  [MOUNTAIN_BALANCE_KEY, CAMPAIGN_PROGRESS_KEY]);

async function throwAtFeet() {
  const before = await page.evaluate(() => window.__battle.control.soldierId);
  const stance = await page.evaluate(id => window.__battle.allies.find(actor => actor.id === id)?.stance, before);
  console.log(`defeat smoke: preparing ${before} (${stance})`);
  // A prone throw starts close enough to the terrain that the fully cooked
  // grenade cannot roll several metres downhill and leave the thrower alive.
  if (stance !== 'prone') await page.keyboard.press('KeyZ');
  await page.waitForFunction(id => window.__battle.mountainAmbush.outcome ||
    window.__battle.allies.find(actor => actor.id === id)?.health <= 0 ||
    window.__battle.allies.find(actor => actor.id === id)?.stance === 'prone', before, { timeout: 10000 });
  const interrupted = await page.evaluate(id => window.__battle.mountainAmbush.outcome ||
    window.__battle.allies.find(actor => actor.id === id)?.health <= 0, before);
  if (interrupted) {
    await page.waitForFunction(id => window.__battle.mountainAmbush.outcome ||
      window.__battle.state === 'playing' && window.__battle.control.soldierId !== id, before, { timeout: 15000 });
    console.log(`defeat smoke: ${before} fell during preparation and handed off`);
    return;
  }
  await page.keyboard.press('5');
  await page.waitForFunction(() => window.__battle.grenades.renderer.handVisible, null, { timeout: 8000 }).catch(async error => {
    const diagnostic = await page.evaluate(id => ({ state: window.__battle.state,
      control: window.__battle.control, actor: window.__battle.allies.find(member => member.id === id),
      inventory: window.__battle.grenades.inventory, renderer: window.__battle.grenades.renderer,
      controlInput: window.__battle.controlInput }), before);
    throw new Error(`${error.message}\nGrenade equip diagnostic:\n${JSON.stringify(diagnostic, null, 2)}`);
  });
  await page.mouse.move(720, 450);
  await page.mouse.down({ button: 'right' });
  await page.evaluate(() => {
    const data = window.__battle, target = -1.52, yaw = Math.PI;
    const sensitivity = data.controlInput.held.aiming ? .00132 : .0022;
    const yawDelta = Math.atan2(Math.sin(yaw - data.look.yaw), Math.cos(yaw - data.look.yaw));
    document.dispatchEvent(new MouseEvent('mousemove',
      { movementX: -yawDelta / sensitivity, movementY: -(target - data.look.pitch) / sensitivity, bubbles: true }));
  });
  await page.mouse.up({ button: 'right' });
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(3450);
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction(id => window.__battle.mountainAmbush.outcome ||
    window.__battle.allies.find(actor => actor.id === id)?.health === 0, before, { timeout: 15000 }).catch(async error => {
      const diagnostic = await page.evaluate(id => ({ look: window.__battle.look, state: window.__battle.state,
        actor: window.__battle.allies.find(member => member.id === id), grenades: window.__battle.grenades,
        activeGrenades: window.__battle.activeGrenades, events: window.__battle.combatEvents.history.slice(-8) }), before);
      throw new Error(`${error.message}\n${JSON.stringify(diagnostic, null, 2)}`);
    });
  await page.waitForFunction(id => window.__battle.mountainAmbush.outcome ||
    window.__battle.state === 'playing' && window.__battle.control.soldierId !== id,
  before, { timeout: 15000 });
  console.log(`defeat smoke: ${before} handed off`);
}

try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=procedural`);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await continueIdentitySelection(page);
  await page.locator('#confirm-deploy').click();
  await page.waitForFunction(() => window.__battle?.state === 'playing');
  await page.waitForTimeout(3000);
  await page.locator('#world').dispatchEvent('mousedown', { button: 0 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })));
  await page.waitForFunction(() => window.__battle.mountainAmbush.stage === 'ambush');

  let deaths = 0;
  while (true) {
    const beforeState = await page.evaluate(() => ({ outcome: window.__battle.mountainAmbush.outcome,
      deaths: window.__battle.allies.filter(actor => actor.health <= 0).length }));
    if (beforeState.outcome) { deaths = beforeState.deaths; break; }
    await throwAtFeet();
    const afterState = await page.evaluate(() => ({ outcome: window.__battle.mountainAmbush.outcome,
      deaths: window.__battle.allies.filter(actor => actor.health <= 0).length }));
    assert.ok(afterState.deaths > beforeState.deaths || afterState.outcome && afterState.deaths === 11,
      'one or more player-squad members must die before the next handoff');
    deaths = afterState.deaths;
    if (afterState.outcome) break;
  }
  const data = await page.evaluate(() => window.__battle);
  assert.equal(deaths, 11);
  assert.equal(data.mountainAmbush.outcome, 'squad-lost');
  assert.equal(data.mountainAmbush.balance.summary.rounds, 1);
  assert.equal(data.mountainAmbush.balance.records[0].outcome, 'squad-lost');
  assert.equal(data.mountainAmbush.balance.records[0].playerAlive, 0);
  assert.equal(data.mountainAmbush.balance.records[0].grade, 'D');
  assert.equal(data.mountainAmbush.progress.completed, false);
  assert.equal(data.mountainAmbush.progress.attempts, 1);
  assert.equal(data.mountainAmbush.progress.victories, 0);
  assert.equal(data.mountainAmbush.progress.best, null);
  await page.waitForFunction(() => window.__battle.state === 'defeat' && window.__battle.battleEnding.phase === 'done',
    null, { timeout: 30000 });
  assert.equal(await page.locator('#mountain-balance-tools').isVisible(), true);
  await page.locator('#mountain-balance-copy').click();
  await page.waitForFunction(() => document.getElementById('mountain-balance-copy-status').textContent.includes('已复制'));
  const report = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(report.schema, MOUNTAIN_BALANCE_REPORT_SCHEMA);
  assert.equal(report.summary.rounds, 1);
  assert.equal(report.records[0].outcome, 'squad-lost');
  assert.equal(report.records[0].playerAlive, 0);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('mountain-ambush full-squad defeat and balance persistence passed');
} finally { await browser.close(); }
