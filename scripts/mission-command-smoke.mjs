import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';
import { SIHANG_BRIDGE, sihangBridgeCoordinates } from '../src/sihang-layout.js';

const campaigns = (process.env.MISSION_CAMPAIGNS ?? 'taierzhuang-fort,nanjing,sihang').split(',');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const campaign of campaigns) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/src/main.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() + `
        window.__missionCommandReview = {
          aim(id, stage) {
            if (stage === 'breakout') encirclement.phase = 2;
            if (stage === 'withdrawal') nanjingCampaign.stage = 'withdrawal';
            if (stage === 'retreat') {
              sihangCampaign.stage = 'sihang-retreat'; sihangCampaign.assemblyReleased = true;
            }
            const target = currentMissionTargets().find(item => item.id === id);
            if (!target) throw new Error('Missing mission target ' + id);
            const p = camera.position, y = world.groundHeight(target.x, target.z) + 3;
            controlPose.yaw = Math.atan2(p.x - target.x, p.z - target.z);
            controlPose.pitch = Math.atan2(y - p.y, Math.hypot(p.x - target.x, p.z - target.z));
            updateCamera(0); updateMissionWorldMarkers();
            return pointedMissionMarker()?.id;
          },
          staleOnRelease() {
            document.addEventListener('keyup', event => {
              if (event.code === 'KeyX') visibleMissionMarkers = [];
            }, { capture: true, once: true });
          },
          block(id) {
            const target = currentMissionTargets().find(item => item.id === id);
            const original = world.isDeepWater;
            world.isDeepWater = (x, z) => Math.hypot(x - target.x, z - target.z) < 8 || original?.(x, z);
            this.restore = () => { world.isDeepWater = original; };
          },
          orders() {
            return allies.filter(actor => actor.health > 0).map(actor => ({
              order: actor.order, point: actor.orderPoint, target: actor.orderTarget,
              id: actor.id, position: actor.position.toArray(), mode: actor.tactics.mode,
            }));
          },
          retreatDestinations() {
            return allies.filter(actor => actor.health > 0 && actor !== controlledSoldier(entities)).map(actor => {
              const goal = formationDestination(actor, objectives[0]);
              return { goal, deepWater: world.isDeepWater(goal.x, goal.z),
                blocked: circleBlocked(goal.x, goal.z, .42, movementObstacles(goal.x, goal.z), goal.y ?? 0) };
            });
          },
          bridgeSetup() {
            sihangCampaign.stage = 'sihang-retreat'; sihangCampaign.assemblyReleased = true;
            sihangEnemyPosts = sihangEnemyRegroupPosts(world.obstacles);
            const leader = controlledSoldier(entities);
            const follower = allies.find(actor => actor !== leader && actor.health > 0);
            if (!leader || !follower) throw new Error('Missing squad members');
            for (const actor of allies) if (actor !== leader && actor !== follower) actor.health = 0;
            for (const actor of enemies) actor.health = 0;
            enemies = []; friendlyAI = []; rebuildForces();
            leader.position.set(72, 0, -30); follower.position.set(71, 0, -31);
            leader.position.y = world.walkHeight(72, -30, 0); follower.position.y = world.walkHeight(71, -31, 0);
            follower.path = follower.pathGoal = null;
            follower.locomotion = createLocomotion();
            updateCamera(0);
            return this.aim('sihang-escape', 'retreat');
          },
          bridgeStep(seconds) {
            const follower = allies.find(actor => actor !== controlledSoldier(entities) && actor.health > 0);
            for (let frame = 0; frame < seconds * 20; frame++) {
              time += .05; aiDecisions.beginFrame(); updateWeaponSimulation(.05); updateAI(.05);
            }
            return { position: follower.position.toArray(), order: follower.order,
              deepWater: world.isDeepWater(follower.position.x, follower.position.z) };
          }
        };` });
    });
    try {
      const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
      url.searchParams.set('campaign', campaign);
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await deployFromMenu(page);
      await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
      const stages = campaign === 'taierzhuang-fort' ? [['B', null], ['east-gate', 'breakout']]
        : campaign === 'nanjing' ? [['gate', null], ['dock', 'withdrawal']]
        : [['sihang-escape', 'retreat']];
      for (const [id, stage] of stages) {
        assert.equal(await page.evaluate(([id, stage]) => window.__missionCommandReview.aim(id, stage), [id, stage]), id);
        if (campaign === 'taierzhuang-fort' && id === 'B')
          await page.evaluate(() => window.__missionCommandReview.staleOnRelease());
        await page.keyboard.press('x');
        const result = await page.evaluate(() => ({
          toast: document.querySelector('#toast').textContent, orders: window.__missionCommandReview.orders(),
        }));
        assert.ok(result.orders.length > 1);
        assert.ok(result.orders.every(actor => actor.order !== 'follow'));
        if (campaign === 'nanjing') {
          assert.ok(result.toast.includes('前往'));
          assert.ok(result.orders.every(actor => actor.order === 'hold'));
        }
        if (campaign === 'sihang') {
          assert.ok(result.toast.includes('西藏路桥撤离'));
          assert.ok(result.orders.every(actor => actor.order === 'hold'));
          assert.ok((await page.evaluate(() => window.__missionCommandReview.retreatDestinations()))
            .every(destination => !destination.deepWater && !destination.blocked));
        }
        if (campaign === 'taierzhuang-fort' && id === 'B') {
          const startedAt = await page.evaluate(() => window.__battle.time);
          await page.waitForFunction(start => window.__battle.time >= start + 3, startedAt, { timeout: 90000 });
          const after = await page.evaluate(() => window.__missionCommandReview.orders());
          const advancing = after.filter(actor => {
            const before = result.orders.find(item => item.id === actor.id);
            if (!before) return false;
            const distance = item => Math.hypot(item.position[0] - actor.point.x, item.position[2] - actor.point.z);
            return distance(before) - distance(actor) > .3;
          });
          assert.ok(advancing.length > 0, JSON.stringify({ before: result.orders, after }));
        }
        await page.keyboard.down('x');
        await page.waitForTimeout(600);
        await page.keyboard.up('x');
        assert.ok((await page.evaluate(() => window.__missionCommandReview.orders())).every(actor => actor.order === 'follow'));
        if (campaign === 'sihang')
          assert.ok((await page.evaluate(() => window.__missionCommandReview.retreatDestinations()))
            .every(destination => !destination.deepWater && !destination.blocked));
      }
      if (campaign === 'taierzhuang-fort') {
        await page.evaluate(() => window.__missionCommandReview.aim('east-gate', 'breakout'));
        await page.evaluate(() => window.__missionCommandReview.block('east-gate'));
        try {
          await page.keyboard.press('x');
          const result = await page.evaluate(() => ({
            toast: document.querySelector('#toast').textContent, orders: window.__missionCommandReview.orders(),
          }));
          assert.equal(result.toast, '目标位置无法通行');
          assert.ok(result.orders.every(actor => actor.order === 'follow'));
        } finally {
          await page.evaluate(() => window.__missionCommandReview.restore());
        }
      }
      if (campaign === 'sihang') {
        assert.equal(await page.evaluate(() => window.__missionCommandReview.bridgeSetup()), 'sihang-escape');
        await page.keyboard.press('x');
        const samples = [];
        for (let index = 0; index < 10; index++)
          samples.push(await page.evaluate(() => window.__missionCommandReview.bridgeStep(2)));
        assert.equal(samples[0].order, 'hold');
        assert.ok(samples.every(sample => !sample.deepWater));
        assert.ok(samples.some(({ position }) => sihangBridgeCoordinates({ x: position[0], z: position[2] }).along >
          SIHANG_BRIDGE.length), 'the ordered follower must actually cross the bridge');
      }
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ campaign, passed: true,
        limitation: 'Stages and bridge positions are set by the test; the bridge probe isolates one follower and advances the production AI.' }));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
