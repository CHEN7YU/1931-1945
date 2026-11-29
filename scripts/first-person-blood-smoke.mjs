import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.bloodFeedbackReview = () => {
        const player = controlledSoldier(entities);
        const ally = allies.find(actor => actor !== player && actor.health > 10 && actor.nativeMotion);
        const attacker = enemies.find(actor => actor.health > 0);
        if (!player || !ally || !attacker) throw new Error('Blood feedback fixture needs live soldiers');
        ally.position.copy(player.position).add(new THREE.Vector3(2, 0, 0));
        camera.position.copy(player.position).add(new THREE.Vector3(0, 1.6, 0));
        const source = captureAttackSource(entities, attacker, attacker.rifle);
        const strike = actor => {
          combatEvents.drain(() => {});
          combatEffects.clear();
          const before = actor.health;
          const origin = actor.position.clone().add(new THREE.Vector3(0, 1.2, 2));
          hurt(actor, 1, source, 'bayonet', null, null, null, null, origin);
          presentCombatEvents();
          return { before, health: actor.health, impact: combatEffects.snapshot.lastImpact,
            stains: actor.bloodStains?.length ?? 0 };
        };
        return { player: strike(player), ally: strike(ally) };
      };
    ` });
  });
  await page.goto(process.env.GAME_URL ?? 'http://127.0.0.1:5353/?resources=standard',
    { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page, { squadType: 'infantry' });
  await page.waitForFunction(() => window.__battle?.state === 'playing' && document.getElementById('loading').hidden,
    null, { timeout: 180000 });
  const result = await page.evaluate(() => window.bloodFeedbackReview());
  assert.ok(result.player.health < result.player.before);
  assert.equal(result.player.impact, null, 'the controlled soldier must not emit first-person blood particles');
  assert.ok(result.player.stains > 0, 'body stain data remains available after changing soldiers');
  assert.ok(result.ally.health < result.ally.before);
  assert.equal(result.ally.impact?.kind, 'blood', 'other soldiers retain blood particles');
  assert.ok(result.ally.stains > 0, 'other soldiers retain body stains');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, result }));
} finally {
  await browser.close();
}
