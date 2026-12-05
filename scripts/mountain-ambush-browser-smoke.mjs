import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { continueIdentitySelection } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(240000);
async function triggerPlayerShot() {
  await page.waitForTimeout(3500);
  await page.locator('#world').dispatchEvent('mousedown', { button: 0 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })));
  await page.waitForFunction(() => window.__battle.mountainAmbush.stage !== 'waiting', null, { timeout: 10000 }).catch(async error => {
    const diagnostic = await page.evaluate(() => ({ state: window.__battle.state, time: window.__battle.time,
      mountainAmbush: window.__battle.mountainAmbush, ammo: window.__battle.ammo,
      weaponVisible: window.__battle.weaponVisible, actionFeedback: window.__battle.actionFeedback,
      controlInput: window.__battle.controlInput, combatEvents: window.__battle.combatEvents }));
    throw new Error(`${error.message}\n${JSON.stringify(diagnostic, null, 2)}\nPage errors:\n${errors.join('\n')}`);
  });
}
async function aim(pitch, yaw = 0) {
  await page.mouse.move(720, 450); await page.mouse.down({ button: 'right' });
  await page.evaluate(({ pitch, yaw }) => {
    const data = window.__battle, delta = Math.atan2(Math.sin(yaw - data.look.yaw), Math.cos(yaw - data.look.yaw));
    const sensitivity = data.controlInput.held.aiming ? .00132 : .0022;
    document.dispatchEvent(new MouseEvent('mousemove', { movementX: -delta / sensitivity,
      movementY: -(pitch - data.look.pitch) / sensitivity }));
  }, { pitch, yaw });
  await page.mouse.up({ button: 'right' });
}
async function switchTo(index) {
  for (let step = 0; step < 11 && (await page.evaluate(() => window.__battle)).current !== index; step++) {
    const previous = (await page.evaluate(() => window.__battle)).current;
    await page.keyboard.press('y');
    await page.waitForFunction(value => window.__battle.current !== value, previous);
  }
  assert.equal((await page.evaluate(() => window.__battle)).current, index);
}
try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  const character = process.env.CHARACTER || 'procedural';
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=${character}`);
  await page.waitForFunction(() => window.__battle?.state === 'menu').catch(error => {
    throw new Error(`${error.message}\nPage errors:\n${errors.join('\n')}`);
  });
  assert.match(await page.locator('#campaign-choice option:checked').textContent(), /山道伏击.*隐藏测试/);
  assert.match(await page.locator('#selected-campaign-preview img').getAttribute('src'), /mountain-ambush\.webp/);
  assert.match(await page.locator('#selected-campaign-preview img').getAttribute('alt'), /山道伏击阵地/);
  assert.equal(await page.locator('#campaign-history-panel').getAttribute('hidden'), null);
  assert.match(await page.locator('#campaign-history').textContent(), /山地交通线伏击作战.*游戏化虚构/);
  await page.waitForFunction(() => document.getElementById('overlay').dataset.deploymentStep === 'identity');
  assert.equal(await page.locator('#deployment-campaign-context [data-campaign-device-notice]').isVisible(), true);
  assert.match(await page.locator('#deployment-campaign-context [data-campaign-device-notice]').textContent(),
    /电脑键鼠.*手机和平板触屏暂不提供正式支持/);
  await continueIdentitySelection(page);
  if (await page.locator('#confirm-deploy').isDisabled()) {
    const reason = await page.locator('#deployment-error').textContent();
    const choices = await page.locator('#spawn-choices button').allTextContents();
    throw new Error(`Mountain deployment disabled: ${reason}; choices=${choices.join(' | ')}`);
  }
  await page.locator('#confirm-deploy').click();
  await page.waitForFunction(() => window.__battle?.state === 'playing');
  await page.locator('#mission-briefing').waitFor({ state: 'visible' });
  assert.match(await page.locator('#mission-briefing').textContent(), /第一枪.*清剿下车日军.*第4辆/);
  assert.equal(await page.locator('#mission-briefing li').count(), 3);
  let data = await page.evaluate(() => window.__battle);
  assert.equal(data.map, 'mountain-ambush'); assert.equal(data.allies.length, 11);
  const friendlyUnits = data.population.units.filter(unit => unit.team === 'friendly');
  assert.equal(friendlyUnits.length, 6);
  assert.equal(friendlyUnits.reduce((sum, unit) => sum + unit.memberCount, 0), 66);
  assert.equal(data.allies.find(actor => actor.role === 'mortarman').mortar.ammo, 12);
  assert.equal(friendlyUnits.filter(unit => !unit.player).flatMap(unit => unit.members)
    .filter(member => member.role === 'mortarman').every(member => member.mortarAmmo === 3), true);
  assert.equal(data.mountainAmbush.stage, 'waiting'); assert.equal(data.mountainAmbush.trucks.length, 6);
  assert.equal(await page.locator('#world').evaluate(canvas => canvas.dispatchEvent(new MouseEvent('contextmenu',
    { button: 2, bubbles: true, cancelable: true }))), false);
  assert.equal((await page.evaluate(() => window.__battle)).state, 'playing');
  await page.mouse.move(720, 450);
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction(() => window.__battle.controlInput.held.aiming);
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.scope.active, false, 'ordinary rifle aiming must not open the sniper scope');
  assert.equal(data.state, 'playing');
  await page.mouse.up({ button: 'right' });
  await page.waitForFunction(() => !window.__battle.controlInput.held.aiming);
  await triggerPlayerShot();
  await page.waitForFunction(() => window.__battle.population.units.filter(unit => unit.team === 'friendly' && !unit.player)
    .flatMap(unit => unit.members).some(member => member.role !== 'demolition' && member.shots > 0), null,
  { timeout: 30000 });
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.mountainAmbush.stage, 'ambush'); assert.equal(errors.length, 0, errors.join('\n'));
  const fixedDefenders = data.population.units.filter(unit => unit.team === 'friendly' && !unit.player)
    .flatMap(unit => unit.members).filter(member => member.role !== 'demolition');
  assert.ok(fixedDefenders.every(member => Math.hypot(member.x - member.spawnPosition.x,
    member.z - member.spawnPosition.z) <= 5.2));
  assert.ok(fixedDefenders.some(member => member.shots > 0), 'fixed ambush defenders must fire on the convoy');
  await switchTo(9);
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.allies[9].role, 'sniper');
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction(() => window.__battle.scope.active);
  await page.waitForTimeout(1200);
  assert.equal((await page.evaluate(() => window.__battle)).state, 'playing');
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(500);
  assert.equal((await page.evaluate(() => window.__battle)).state, 'playing');
  await page.waitForTimeout(1100);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForFunction(() => window.__battle.state === 'pause');
  await page.locator('#resume').click();
  await page.waitForFunction(() => window.__battle.state === 'playing');
  await switchTo(10);
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.allies[10].role, 'machine-gunner');
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction(() => window.__battle.controlInput.held.aiming);
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.scope.active, false, 'machine-gun precision aim must not open the sniper scope');
  assert.equal(data.state, 'playing');
  await page.mouse.up({ button: 'right' });
  await page.waitForFunction(() => !window.__battle.controlInput.held.aiming);
  const machineGunShots = data.rifle.shots;
  await page.mouse.down();
  await page.waitForFunction(shots => window.__battle.rifle.shots > shots, machineGunShots);
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal(errors.length, 0, errors.join('\n'));
  if (process.env.MACHINE_GUN_ONLY === '1') {
    console.log(`mountain-ambush ${character} machine-gun opening fire passed`);
  } else {
  await page.reload();
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await continueIdentitySelection(page);
  await page.locator('#confirm-deploy').click();
  await page.waitForFunction(() => window.__battle?.state === 'playing');
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.mountainAmbush.stage, 'waiting');
  assert.equal(data.mountainAmbush.trucks.every(truck => truck.result === null && truck.deployed === 0), true);
  await triggerPlayerShot();
  assert.match(await page.locator('#objectives').textContent(), /本班存活：11\/11/);
  for (let index = 0; index < 3; index++) {
    const before = (await page.evaluate(() => window.__battle)).control.soldierId;
    await page.keyboard.press('y');
    await page.waitForFunction(id => window.__battle.control.soldierId !== id, before);
  }
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.allies.find(actor => actor.id === data.control.soldierId).role, 'demolition');
  assert.equal(data.allies.find(actor => actor.id === data.control.soldierId).grenades.packs, 1);
  await aim(-1.52);
  await page.keyboard.press('6');
  await page.waitForFunction(() => window.__battle.grenades.renderer.handVisible);
  const thrower = (await page.evaluate(() => window.__battle)).control.soldierId;
  await page.mouse.move(720, 450); await page.mouse.click(720, 450);
  await page.waitForFunction(() => window.__battle.grenades.inventory.phase === null);
  await page.waitForFunction(id => window.__battle.allies.find(actor => actor.id === id)?.health === 0, thrower,
    { timeout: 15000 }).catch(async error => {
      const diagnostic = await page.evaluate(id => ({ thrower: window.__battle.allies.find(actor => actor.id === id),
        state: window.__battle.state, look: window.__battle.look, grenades: window.__battle.grenades,
        mountainAmbush: window.__battle.mountainAmbush }), thrower);
      throw new Error(`${error.message}\n${JSON.stringify(diagnostic, null, 2)}`);
    });
  await page.waitForFunction(id => window.__battle.state === 'playing' && window.__battle.control.soldierId !== id, thrower,
    { timeout: 15000 });
  data = await page.evaluate(() => window.__battle);
  assert.equal(data.mountainAmbush.stage, 'ambush');
  assert.equal(data.mountainAmbush.outcome, null);
  assert.equal(data.allies.filter(actor => actor.id !== thrower).every(actor => actor.health > 0), true);
  assert.match(await page.locator('#objectives').textContent(), /本班存活：10\/11/);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('mountain-ambush browser flow passed');
  }
} finally { await browser.close(); }

