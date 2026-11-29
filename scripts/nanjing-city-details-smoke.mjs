import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { deployFromMenu, setQualityPreset } from './game-entry.mjs';

const directory = process.env.ARTIFACT_DIR;
if (!directory) throw new Error('ARTIFACT_DIR is required');
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      let reviewedPane;
      const cityRender = renderer.render.bind(renderer);
      window.cityDetailsReview = {
        windowSetup() {
          setGameState('pause'); missionBriefing.hide();
          for (const enemy of enemies) enemy.health = 0;
          const home = world.landmarks.residentialBuildings.filter(home =>
            !home.damaged && home.x > -60 && home.x < 60 &&
            home.windows.some(window => window.pane && window.floor === 0 && window.face === -1))
            .sort((a, b) => b.floors - a.floors)[0];
          if (!home) throw new Error('Missing intact glazed city house');
          const opening = home.windows.find(window => window.pane && window.floor === 0 && window.face === -1);
          reviewedPane = opening.pane;
          const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), home.facing * Math.PI / 2);
          const normal = new THREE.Vector3(0, 0, opening.face).applyQuaternion(rotation);
          const tangent = new THREE.Vector3(.2, 0, 0).applyQuaternion(rotation);
          const actor = controlledSoldier(entities);
          if (actor.emplacementId) releaseEmplacement(actor);
          actor.position.copy(opening.position).add(tangent).addScaledVector(normal, 4);
          actor.position.y = world.groundHeight(actor.position.x, actor.position.z);
          actor.heading = controlPose.yaw = Math.atan2(normal.x, normal.z); controlPose.pitch = 0;
          stopLocomotion(actor.locomotion);
          setGameState('playing'); bindControlInput(); updateCamera(0);
          const eye = soldierEyePosition(actor);
          controlPose.pitch = Math.atan2(opening.position.y + .1 - eye.y, 4);
          updateCamera(0);
          return { home: home.id, ammo: actor.rifle.ammo, paneVisible: reviewedPane.visible };
        },
        windowState() {
          return { visible: reviewedPane.visible, ammo: controlledSoldier(entities).rifle.ammo,
            trace: window.__battle?.rifle?.trace, look: window.__battle?.look };
        },
        houseImage() {
          setGameState('pause');
          const home = world.landmarks.residentialBuildings.find(home =>
            home.windows.some(window => window.pane === reviewedPane));
          const view = new THREE.PerspectiveCamera(48, 1280 / 720, .07, 650);
          const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), home.facing * Math.PI / 2);
          const normal = new THREE.Vector3(0, 0, -1).applyQuaternion(rotation);
          const offset = new THREE.Vector3(-4, 0, 0).applyQuaternion(rotation);
          view.position.copy(reviewedPane.position).addScaledVector(normal, 8).add(offset);
          view.position.y = 2.2;
          view.lookAt(home.x, 2.7, home.z);
          cityRender(scene, view);
          return renderer.domElement.toDataURL('image/png').split(',')[1];
        },
        windowDrawCalls() {
          setGameState('pause');
          const home = world.landmarks.residentialBuildings.find(home =>
            home.windows.some(window => window.pane === reviewedPane));
          const view = new THREE.PerspectiveCamera(48, 1280 / 720, .07, 650);
          const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), home.facing * Math.PI / 2);
          const normal = new THREE.Vector3(0, 0, -1).applyQuaternion(rotation);
          const offset = new THREE.Vector3(-4, 0, 0).applyQuaternion(rotation);
          view.position.copy(reviewedPane.position).addScaledVector(normal, 8).add(offset);
          view.position.y = 2.2; view.lookAt(home.x, 2.7, home.z);
          cityRender(scene, view);
          const withWindows = renderer.info.render.calls;
          const visible = scene.children.filter(mesh => mesh.userData.nanjingFeature === 'residential-glass-batch' && mesh.visible);
          for (const mesh of visible) mesh.visible = false;
          cityRender(scene, view);
          const withoutWindows = renderer.info.render.calls;
          for (const mesh of visible) mesh.visible = true;
          return { withWindows, withoutWindows, totalWindows: world.landmarks.residentialWindows.length,
            batches: visible.length };
        },
        westFlagsImage() {
          setGameState('pause');
          const gateZ = world.landmarks.westGateFlags.reduce((sum, flag) => sum + flag.position.z, 0) / 2;
          const view = new THREE.PerspectiveCamera(52, 1280 / 720, .07, 650);
          view.position.set(-95, 5, gateZ + 19);
          view.lookAt(-72, 10, gateZ);
          cityRender(scene, view);
          return renderer.domElement.toDataURL('image/png').split(',')[1];
        },
        flagMotion(resume = false) {
          if (resume) setGameState('playing');
          return { time, points: world.landmarks.westGateFlags.map(flag =>
            flag.children[1].geometry.attributes.position.getZ(220)) };
        },
        async tiredPursuit() {
          let actor = enemies.find(actor => !actor.vehicleId && hasBayonet(actor));
          if (!actor) {
            const formation = formations.find(unit => unit.team === 'enemy' && unit.type === 'infantry');
            if (!formation) throw new Error('Missing enemy infantry formation');
            formation.reserve = false;
            if (!spawnFormation(formation, true)) throw new Error('Pursuit deployment failed: ' + formation.blockedReason);
            actor = enemies.find(actor => !actor.vehicleId && hasBayonet(actor));
          }
          const person = world.civilians.find(person => person.userData.ageGroup === 'adult');
          if (!actor || !person) throw new Error('Missing pursuit actors');
          actor.health = 100; actor.blastReaction = actor.dying = null;
          actor.locomotion = createLocomotion();
          actor.locomotion.stamina = 0; actor.locomotion.exhausted = true;
          let corridor;
          for (let x = -65; x < 60 && !corridor; x += 3) for (let z = -30; z < 30 && !corridor; z += 3) {
            if (Array.from({ length: 28 }, (_, i) => ({ x, z: z - i })).every(point =>
              !world.isDeepWater(point.x, point.z) && !nanjingDockMovementLimited(point) &&
              Math.abs(world.groundHeight(point.x, point.z)) < .1 &&
              !circleBlocked(point.x, point.z, .5, movementObstacles(point.x, point.z)) &&
              !circleBlocked(point.x, point.z, .5, civilianNavigationLookup.at(point.x, point.z))))
              corridor = { x, z };
          }
          if (!corridor) throw new Error('No clear pursuit corridor');
          for (const civilian of world.civilians) {
            civilian.visible = false; civilian.userData.active = false;
          }
          Object.assign(person.userData, { active: true, dead: false, health: 100, arrived: false,
            evacuated: false, panicked: true, streetLife: null, streetEvacuating: false,
            fleeReleased: true, resting: false, restPoseWeight: 0, waypoint: 0,
            route: [{ x: corridor.x, z: corridor.z - 27 }], crowdTarget: null, crowdPath: null,
            threatResponse: { mode: 'flee', target: { x: corridor.x, z: corridor.z - 27 },
              nextThinkAt: time + 60, until: time + 60, threats: [] } });
          person.visible = true;
          person.position.set(corridor.x, 0, corridor.z - 12);
          actor.position.set(corridor.x, 0, corridor.z);
          actor.heading = 0; actor.path = actor.pathGoal = null; actor.tactics.lastSeen = null;
          actor.target = null; actor.tactics.cover = null; actor.tactics.suppressedUntil = 0;
          actor.tactics.civilianTarget = null; actor.tactics.civilianThinkAt = 0;
          actor.tactics.nanjingRegroup = { x: -24, y: 0, z: 24 };
          actor.rifle.ammo = 1; civilianCombatTime = null;
          actor.bayonet = createBayonetState();
          nanjingCampaign.stage = 'withdrawal';
          const originalForces = { allies, friendlyAI, friendlyForces, enemies, allForces };
          allies = [controlledSoldier(entities)]; friendlyAI = []; friendlyForces = [...allies];
          enemies = [actor]; rebuildForces();
          const startDistance = actor.position.distanceTo(person.position), start = person.position.clone();
          for (let frame = 0; frame < 60; frame++) {
            time += .05;
            aiDecisions.beginFrame(); updateWeaponSimulation(.05); updateAI(.05);
            updateNanjingCivilians(.05);
            if (actor.nativeMotion) advanceNraMotion(actor, .05);
          }
          const result = { startDistance, endDistance: actor.position.distanceTo(person.position),
            civilianTravel: start.distanceTo(person.position), exhausted: actor.locomotion.exhausted,
            speed: actor.locomotion.speed };
          ({ allies, friendlyAI, friendlyForces, enemies, allForces } = originalForces);
          rebuildForces();
          return result;
        },
        grenadeWarning() {
          const enemy = enemies.find(actor => hasBayonet(actor));
          const player = controlledSoldier(entities);
          const inventory = { ammo: 1, packs: 1, action: null };
          const failure = grenades.begin(enemy.id, inventory, captureAttackSource(entities, enemy, enemy.rifle), time);
          if (failure) throw new Error(failure);
          const grenade = inventory.action;
          grenade.holderId = null; grenade.phase = 'flight'; grenade.detonateAt = time + 10;
          grenade.position = { x: player.position.x, y: player.position.y + .3, z: player.position.z };
          setGameState('playing'); renderGrenades();
          const result = { text: $('grenade-warning').textContent, hidden: $('grenade-warning').hidden };
          setGameState('pause'); grenades.clear();
          return result;
        },
        ending() {
          setGameState('playing');
          simulationClock.reset(0);
          simulationClock.setActive(true, 0);
          simulationClock.setActive(false, 65000);
          simulationClock.setActive(true, 85000);
          simulationClock.setActive(false, 145000);
          endingNarration.victory = null;
          showOverlay('victory');
          simulationClock.reset(performance.now());
          simulationClock.setActive(true, performance.now());
          return endedBattleSeconds;
        },
      };` });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5187/');
  url.searchParams.set('campaign', 'nanjing');
  await page.goto(url.href);
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await setQualityPreset(page, 'low');
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing');
  await page.mouse.move(640, 360);
  const before = await page.evaluate(() => window.cityDetailsReview.windowSetup());
  console.log('window-render-calls', JSON.stringify(await page.evaluate(() => window.cityDetailsReview.windowDrawCalls())));
  await writeFile(join(directory, 'nanjing-windows-before.png'),
    Buffer.from(await page.evaluate(() => window.cityDetailsReview.houseImage()), 'base64'));
  await page.evaluate(() => { window.cityDetailsReview.windowSetup(); });
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();
  console.log('glass-shot', JSON.stringify(await page.evaluate(() => window.cityDetailsReview.windowState())));
  await page.waitForFunction(() => !window.cityDetailsReview.windowState().visible, null, { timeout: 10000 });
  const after = await page.evaluate(() => window.cityDetailsReview.windowState());
  assert.equal(after.ammo, before.ammo - 1, 'a real player shot shatters the glass');
  await writeFile(join(directory, 'nanjing-windows-after.png'),
    Buffer.from(await page.evaluate(() => window.cityDetailsReview.houseImage()), 'base64'));
  const flagStart = await page.evaluate(() => window.cityDetailsReview.flagMotion(true));
  await page.waitForFunction(start => window.__battle.time > start + .4, flagStart.time);
  const flagEnd = await page.evaluate(() => window.cityDetailsReview.flagMotion());
  assert.notDeepEqual(flagEnd.points, flagStart.points, 'west gate flags move in the real frame loop');
  await writeFile(join(directory, 'shuixi-gate-flags.png'),
    Buffer.from(await page.evaluate(() => window.cityDetailsReview.westFlagsImage()), 'base64'));
  const pursuit = await page.evaluate(() => window.cityDetailsReview.tiredPursuit());
  assert.ok(pursuit.civilianTravel > 5, 'the civilian actually flees');
  assert.ok(pursuit.endDistance < pursuit.startDistance - .5, 'a tired pursuer closes during actual fleeing movement');
  const warning = await page.evaluate(() => window.cityDetailsReview.grenadeWarning());
  assert.deepEqual(warning, { text: '手榴弹来袭', hidden: false });
  const duration = await page.evaluate(() => window.cityDetailsReview.ending());
  assert.ok(duration >= 125 && duration < 126);
  await page.waitForFunction(() => !document.getElementById('battle-results').hidden);
  assert.equal(await page.locator('#result-duration').textContent(), '游戏时间 2分5秒');
  await page.screenshot({ path: join(directory, 'result-duration.png') });
  assert.deepEqual(errors, []);
  await writeFile(join(directory, 'observations.json'), JSON.stringify({ before, after, flagStart, flagEnd, pursuit, warning, duration, errors }, null, 2));
  console.log(JSON.stringify({ before, after, flagStart, flagEnd, pursuit, warning, duration, errors }));
} finally {
  await browser.close();
}
