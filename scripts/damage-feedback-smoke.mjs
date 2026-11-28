import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(180000);
const errors = [], observations = [];
let stage = 'loading';
const watchdog = setTimeout(() => { console.error(`Damage feedback test timed out at ${stage}`); void browser.close(); }, 240000);
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const snapshot = () => page.evaluate(() => window.__battle);
try {
  const url = new URL(process.env.GAME_URL || 'http://127.0.0.1:5173');
  url.searchParams.set('benchmark', 'duel'); url.searchParams.set('seed', '1938');
  await page.goto(url.href);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  page.setDefaultTimeout(20000);
  assert.equal((await snapshot()).benchmark?.scenario, 'duel');
  await page.locator('#deploy').evaluate(button => button.click());
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 60000 });
  stage = 'aiming with the deployed rifle';
  await page.waitForFunction(() => {
    if (window.__battle.fov < 49) return true;
    document.querySelector('#world').dispatchEvent(new MouseEvent('mousedown', { button: 2 }));
    return false;
  });
  stage = 'owned rifle hit through normal input';
  const hit = await page.evaluate(capture => new Promise((resolve, reject) => {
    let before, target, shotCount = 0, aiming = false;
    const deadline = setTimeout(() => reject(new Error('No actual rifle damage within 15s')), 15000);
    const aimAndShoot = () => {
      before = window.__battle;
      if (before.state !== 'playing' || before.health <= 0 || !before.ammo) return;
      target = before.enemyPositions.filter(actor => actor.health > 0).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0];
      if (!target) return;
      const dx = before.position.x - target.x, dz = before.position.z - target.z;
      const targetHeight = target.stance === 'crouched' ? .9 : 1.2;
      const yaw = Math.atan2(dx, dz), pitch = Math.atan2(targetHeight - before.position.y - before.locomotion.cameraHeight, Math.hypot(dx, dz));
      const delta = Math.atan2(Math.sin(yaw - before.look.yaw), Math.cos(yaw - before.look.yaw));
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: -delta / .00132, movementY: -(pitch - before.look.pitch) / .00132 }));
      aiming = true;
      requestAnimationFrame(() => {
        shotCount = before.rifle.shots;
        document.querySelector('#world').dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
        document.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
        aiming = false;
      });
    };
    const observe = () => {
      const data = window.__battle;
      const event = data.combatEvents.history.find(event => event.type === 'damage' &&
        event.source.soldierId === before?.control.soldierId && event.target.team === 'enemy');
      if (event) {
        clearTimeout(deadline);
        const image = capture ? document.querySelector('#world').toDataURL('image/png') : null;
        document.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
        const finish = followup => {
          document.querySelector('#world').dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
          document.querySelector('#world').dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true }));
          resolve({ before: { control: before.control, weaponId: before.rifle.id, target, targets: before.enemyPositions }, damage: event, data, image, followup });
        };
        if (capture) {
          document.dispatchEvent(new MouseEvent('mousemove', { movementX: 90 }));
          requestAnimationFrame(() => finish(document.querySelector('#world').toDataURL('image/png')));
        } else finish(null);
      } else {
        if (!aiming && data.rifle?.shots > shotCount && data.rifle.action === 'idle') aimAndShoot();
        requestAnimationFrame(observe);
      }
    };
    aimAndShoot();
    requestAnimationFrame(observe);
  }), Boolean(process.env.ARTIFACT_DIR));
  assert.equal(hit.damage.target.id, hit.data.rifle.trace.targetId, 'the nearest actual body intersection, not an intended target behind it, owns the damage');
  assert.equal(hit.damage.hitZone, hit.data.rifle.trace.hitZone);
  const victim = hit.before.targets.find(actor => `soldier-${actor.id}` === hit.damage.target.id);
  assert.ok(victim);
  assert.ok(['head', 'torso', 'limb'].includes(hit.damage.hitZone));
  assert.equal(hit.damage.amount, Math.min(victim.health, hit.damage.hitZone === 'limb' ? 40 : 100));
  assert.equal(hit.damage.health, Math.max(0, victim.health - hit.damage.amount));
  assert.equal(hit.data.ammo, 5 - hit.data.rifle.shots);
  const impact = hit.data.combatEvents.history.find(event => event.type === 'impact' &&
    event.source.soldierId === hit.before.control.soldierId && event.flesh);
  assert.ok(impact, 'actual player body hit publishes the flesh impact');
  assert.equal(impact.source.weaponId, hit.before.weaponId);
  assert.equal(hit.data.combatEffects.lastImpact?.kind, 'blood', 'actual body impact reaches the particle renderer');
  assert.ok(hit.data.combatEffects.renderedFragments > 0 && hit.data.combatEffects.renderedClouds > 0,
    'body-hit particles are visible in the running camera');
  assert.ok(hit.data.bloodStains.uniform.some(mark => mark.actorId === hit.damage.target.id),
    'the struck soldier draws a uniform stain');
  assert.equal(hit.data.combatFeedback.markerVisible, true);
  assert.deepEqual(hit.data.combatFeedback.markerSource, { soldierId: hit.before.control.soldierId, weaponId: hit.before.weaponId });
  assert.equal(await page.locator('#hit-marker').evaluate(element => element.style.opacity), '1');
  const paused = await snapshot();
  await page.waitForTimeout(200);
  assert.equal((await snapshot()).time, paused.time);
  assert.deepEqual((await snapshot()).combatFeedback, paused.combatFeedback);
  observations.push({ stage, damage: hit.damage, control: hit.before.control, feedback: hit.data.combatFeedback });
  if (process.env.ARTIFACT_DIR) {
    await mkdir(process.env.ARTIFACT_DIR, { recursive: true });
    await writeFile(join(process.env.ARTIFACT_DIR, 'blood-hit-frame.png'), Buffer.from(hit.image.split(',')[1], 'base64'));
    await writeFile(join(process.env.ARTIFACT_DIR, 'blood-hit-followup.png'), Buffer.from(hit.followup.split(',')[1], 'base64'));
    await page.screenshot({ path: join(process.env.ARTIFACT_DIR, 'blood-hit-paused.png'),
      style: '#overlay { visibility: hidden !important; }' });
  }

  stage = 'takeover clears the previous soldier hit feedback';
  await page.evaluate(() => {
    document.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
    document.querySelector('#resume').click();
    document.querySelector('#world').dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', bubbles: true }));
    document.querySelector('#world').dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyY', bubbles: true }));
  });
  let data = await snapshot();
  assert.notEqual(data.control.soldierId, hit.before.control.soldierId);
  assert.equal(data.combatFeedback.markerVisible, false);
  assert.equal(data.combatFeedback.markerSource, null);
  assert.equal(await page.locator('#hit-marker').evaluate(element => element.style.opacity), '0');

  stage = 'real casualty preserves immediate simulation score and original feed credit';
  const casualtyHandle = await page.waitForFunction(() => {
    const data = window.__battle, event = data.combatEvents.history.find(event => event.type === 'casualty');
    if (!event) return false;
    if (['playing', 'transferring'].includes(data.state)) {
      document.querySelector('#world').dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
      document.querySelector('#world').dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true }));
    }
    return { data, event };
  });
  const casualty = await casualtyHandle.jsonValue(); await casualtyHandle.dispose();
  const enemyDeaths = casualty.data.combatEvents.history.filter(event => event.type === 'casualty' && event.target.team === 'enemy');
  assert.equal(casualty.data.kills, hit.damage.health === 0 ? 1 : 0, 'HUD consumption cannot add kills beyond actual player damage');
  assert.equal(casualty.data.teamKills, enemyDeaths.filter(event => event.source.credit === 'ally').length);
  assert.equal(casualty.data.combatFeedback.markerVisible, false, 'a new controller does not claim the previous shot or an AI kill');
  if (casualty.event.target.team === 'enemy') {
    assert.ok(casualty.data.combatFeedback.feed.some(entry => entry.targetId === casualty.event.target.id));
  }
  observations.push({ stage, event: casualty.event, kills: casualty.data.kills, teamKills: casualty.data.teamKills,
    control: casualty.data.control, feedback: casualty.data.combatFeedback });
  {
    stage = 'blood stain remains on the corpse and grows on its supporting surface';
    assert.equal(hit.damage.health, 0, 'the diagnostic shot must kill the target to verify its corpse');
    const victimId = hit.damage.target.id;
    const aimAt = ([x, y, z, offset]) => {
      const { look, position, locomotion } = window.__battle;
      const dx = position.x - x, dz = position.z - z;
      const yaw = Math.atan2(dx, dz) + offset;
      const pitch = Math.atan2(y + .25 - position.y - locomotion.cameraHeight, Math.hypot(dx, dz));
      const delta = Math.atan2(Math.sin(yaw - look.yaw), Math.cos(yaw - look.yaw));
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: -delta / .00132, movementY: -(pitch - look.pitch) / .00132 }));
    };
    await page.locator('#resume').evaluate(button => button.click());
    await page.evaluate(() => document.querySelector('#world').dispatchEvent(new MouseEvent('mousedown', { button: 2 })));
    const target = [impact.position.x, 0, impact.position.z];
    await page.evaluate(aimAt, [...target, 0]);
    await page.keyboard.down('KeyW');
    let initial;
    try {
      const groundHandle = await page.waitForFunction(id =>
        window.__battle.bloodStains.ground.visible.find(mark => mark.actorId === id), victimId);
      initial = await groundHandle.jsonValue(); await groundHandle.dispose();
      await page.waitForFunction(([x, , z]) => {
        const { position } = window.__battle;
        return Math.hypot(position.x - x, position.z - z) < 24;
      }, initial.position);
    } finally {
      await page.keyboard.up('KeyW');
    }
    await page.evaluate(aimAt, [...initial.position, .09]);
    const settledHandle = await page.waitForFunction(({ id, radius }) => {
      const { bloodStains, corpses } = window.__battle;
      const mark = bloodStains.ground.visible.find(mark => mark.actorId === id);
      const uniform = bloodStains.uniform.find(stain => stain.actorId === id);
      if (!mark || mark.radius < radius + .14 || !uniform) return false;
      document.querySelector('#world').dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
      document.querySelector('#world').dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true }));
      return { mark, uniform, corpse: corpses.members.find(actor => actor.id === id) };
    }, { id: victimId, radius: initial.radius });
    const settled = await settledHandle.jsonValue(); await settledHandle.dispose();
    assert.deepEqual(settled.mark.position, initial.position);
    assert.ok(settled.corpse);
    observations.push({ stage, initial, ...settled });
    if (process.env.ARTIFACT_DIR) await page.screenshot({ path: join(process.env.ARTIFACT_DIR, 'blood-ground-settled.png'),
      style: '#overlay { visibility: hidden !important; }' });
  }
  await page.locator('#back-menu').click();
  data = await snapshot();
  assert.equal(data.combatFeedback.flash, 0);
  assert.equal(data.combatFeedback.markerVisible, false);
  assert.deepEqual(data.combatFeedback.feed, []);
  assert.deepEqual(data.combatEvents.history, []);
  assert.deepEqual(data.bloodStains.ground.visible, []);
  assert.deepEqual(data.bloodStains.uniform, []);
  assert.equal(data.recoveredErrors.length, 0);
  assert.deepEqual(errors, []);
  if (process.env.ARTIFACT_DIR) {
    await mkdir(process.env.ARTIFACT_DIR, { recursive: true });
    await writeFile(join(process.env.ARTIFACT_DIR, 'damage-feedback-observations.json'), JSON.stringify(observations, null, 2));
  }
  console.log('PASS: real rifle impact, persistent corpse and expanding ground stains, pause, takeover, score credit and cross-battle cleanup.');
} catch (error) {
  const data = await snapshot();
  console.error(JSON.stringify({ stage, state: data?.state, control: data?.control, health: data?.health,
    position: data?.position, look: data?.look, feedback: data?.combatFeedback, bloodStains: data?.bloodStains,
    events: data?.combatEvents?.history.slice(-6), errors }));
  throw error;
} finally {
  clearTimeout(watchdog);
  await browser.close();
}
