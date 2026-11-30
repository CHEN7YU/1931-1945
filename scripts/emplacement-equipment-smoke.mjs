import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
  const baseline = process.env.EXPECT_OLD_EMPLACEMENT_ERROR === '1';
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/performance', route => route.fulfill({ status: 201, json: { id: 'local-check', saved: true } }));
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    let body = await response.text();
    if (baseline) {
      const fix = /  const restorePrimaryView = personal && unit\.type === 'infantry' &&\r?\n    \(dadaoEquipped \|\| toolEquipped \|\| grenadeEquipped && !weapon\?\.userData\.rifle\);/;
      assert.match(body, fix, 'the baseline must remove exactly the new equipment fix');
      body = body.replace(fix, '  const restorePrimaryView = false;');
    }
    await route.fulfill({ response, body: body + `
      window.emplacementEquipmentReview = {
        run(mode) {
          if (mode === 'tool') {
            const index = allies.findIndex(member => member.engineer);
            if (index < 0) throw new Error('Review requires an engineer');
            switchMember(index);
          }
          const actor = controlledSoldier(entities), point = emplacements.get('dock-gun');
          if (!point || !actor) throw new Error('Review requires the controlled soldier and dock gun');
          if (point.operatorId) releaseEmplacement(entities.soldiers.get(point.operatorId));
          if (mode === 'tool') dispatchControlCommand('equipTool');
          if (mode === 'sword' || mode === 'grenade') dispatchControlCommand('equipMelee');
          if (mode === 'grenade') dispatchControlCommand('equipGrenade');
          const before = { rifle: JSON.stringify(actor.rifle), cooldown: actor.dadao.nextAttackAt,
            grenade: JSON.stringify(actor.grenades), hadRifleView: Boolean(weapon?.userData.rifle) };
          const prior = fatalReporter.recoveries.filter(item => item.error.message.startsWith('First-person rifle view lacked required metadata'))
            .reduce((sum, item) => sum + item.count, 0);
          const pose = emplacementPose(point, point.altitude ?? world.groundHeight(point.x, point.z));
          actor.position.set(pose.operator.x, pose.operator.y, pose.operator.z);
          controlPose.yaw = point.yaw; controlPose.pitch = point.pitch;
          const focused = focusEmplacement(actor)?.id;
          dispatchControlCommand('interact');
          const operated = actor.emplacementId === point.id;
          dispatchControlCommand('interact');
          updateCamera(0);
          const after = { rifle: JSON.stringify(actor.rifle), cooldown: actor.dadao.nextAttackAt,
            grenade: JSON.stringify(actor.grenades), hasRifleView: Boolean(weapon?.userData.rifle?.bolt),
            unmounted: !actor.emplacementId };
          const total = fatalReporter.recoveries.filter(item => item.error.message.startsWith('First-person rifle view lacked required metadata'))
            .reduce((sum, item) => sum + item.count, 0);
          return { mode, focused, operated, before, after, recoveryCount: total - prior };
        }
      };` });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5187/');
  url.searchParams.set('campaign', 'nanjing');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  const results = [];
  for (const mode of ['rifle', 'sword', 'grenade', 'tool']) {
    const result = await page.evaluate(mode => window.emplacementEquipmentReview.run(mode), mode);
    results.push(result);
    assert.ok(result.focused === 'dock-gun' && result.operated && result.after.unmounted, mode);
    assert.equal(result.before.hadRifleView, mode === 'rifle');
    assert.equal(result.after.hasRifleView, true);
    assert.equal(result.before.rifle, result.after.rifle);
    assert.equal(result.before.cooldown, result.after.cooldown);
    assert.equal(result.before.grenade, result.after.grenade);
    assert.equal(result.recoveryCount, baseline && mode !== 'rifle' ? 1 : 0);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, baseline, results }));
} finally {
  await browser.close();
}
