import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { deployFromMenu, setQualityPreset } from './game-entry.mjs';
import { validatePerformanceBatch } from '../src/performance-schema.js';

const directory = process.env.ARTIFACT_DIR;
if (!directory) throw new Error('ARTIFACT_DIR is required');
await mkdir(directory, { recursive: true });
const baseline = execFileSync('git', ['rev-parse', '--verify', '--end-of-options',
  `${process.env.REVIEW_BASELINE ?? 'v1.5'}^{commit}`], { encoding: 'utf8' }).trim();
const legacyFlag = execFileSync('git', ['show', `${baseline}:src/sihang-flag.js`], { encoding: 'utf8' });
const legacyCasualties = execFileSync('git', ['show', `${baseline}:src/casualties.js`], { encoding: 'utf8' });
const cases = process.env.RECOVERY_CASES ? JSON.parse(process.env.RECOVERY_CASES) :
  [{ map: 'nanjing', type: 'infantry' }, { map: 'taierzhuang-fort', type: 'tank' },
    { map: 'sihang', type: 'infantry' }, { map: 'taierzhuang-fort', type: 'plane' }];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [], errors = [], invalidBatches = [];
try {
  for (const { map, type } of cases) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', error => errors.push({ map, error: error.message }));
    await page.route('**/api/performance', async route => {
      const error = validatePerformanceBatch(route.request().postDataJSON());
      if (error) invalidBatches.push(error);
      await route.fulfill({ status: error ? 400 : 201, json: { saved: !error } });
    });
    await page.route(/\/src\/(sihang-flag|casualties)\.js\?review=legacy$/, async route => {
      const response = await route.fetch(), transformed = await response.text();
      const threeImport = transformed.match(/from\s*["']([^"']+)["']/)?.[1];
      if (!threeImport) throw new Error('Missing transformed Three.js import for flag comparison');
      const source = route.request().url().includes('sihang-flag') ? legacyFlag : legacyCasualties;
      await route.fulfill({ contentType: 'text/javascript',
        body: source.replace("'three'", JSON.stringify(threeImport)) });
    });
    await page.route('**/src/main.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() + `
        let legacyReviewFlag = null;
        window.recoveryReview = {
          snapshot() {
            const actor = controlledSoldier(entities);
            return { state, actor: actor?.id, mounted: actor?.emplacementId,
              position: actor?.position.toArray(), currentType: unit?.type,
              squad: allies.map(member => ({ id: member.id, health: member.health,
                ammo: member.rifle.ammo, reserve: member.rifle.reserve, nextShot: member.rifle.nextShot,
                reloadUntil: member.rifle.reloadUntil, grenades: member.grenades.ammo,
                deathCause: member.deathSource?.cause, processed: member.deathProcessed })) };
          },
          prepareStation(yaw) {
            setGameState('pause'); missionBriefing.hide(); clearControlInputs();
            for (const enemy of enemies) enemy.health = 0;
            const actor = controlledSoldier(entities), point = emplacements.get('gate-aa');
            releaseEmplacement(actor, false);
            if (point.operatorId) releaseEmplacement(entities.soldiers.get(point.operatorId), false);
            point.playerOnly = true; point.yaw = yaw;
            point.view.userData.update();
            const pose = emplacementPose(point, point.altitude);
            actor.position.set(pose.operator.x, pose.operator.y, pose.operator.z);
            if (actor.nativeMotion) actor.nativeMotion.position = { x: actor.position.x, z: actor.position.z };
            actor.heading = yaw; controlPose.yaw = yaw; controlPose.pitch = -.1;
            stopLocomotion(actor.locomotion); resetControlledSimulation();
            setGameState('playing'); bindControlInput(); updateCamera(0);
            $('overlay').hidden = true;
            return this.snapshot();
          },
          pause() { showOverlay('pause'); missionBriefing.hide(); return this.snapshot(); },
          async compareCasualties() {
            setGameState('pause');
            const { placeCasualty: baselinePlacement } = await import('/src/casualties.js?review=legacy');
            const source = allies[0], station = emplacements.get('gate-aa');
            const positions = [source.position.toArray(), [station.x, station.altitude, station.z],
              [station.x, station.altitude, station.z + 2.35], [station.x, 0, station.z],
              [-53.5, 0, -92], [-68, .36, -71], [-72, 0, -84], [-72, 8.58, -84]];
            const samples = positions.map((position, index) => {
              const actor = { ...source, position: new THREE.Vector3(...position), health: 0, heading: index * .37 };
              return { actor, casualty: createCasualtyState(actor, time, null, { retainGun: false, variant: index % 4 }) };
            });
            let rawCalls = 0;
            const raw = ({ actor, casualty }) => {
              const at = movementCollision.snapshot();
              return baselinePlacement(actor, casualty, (variant, retain) => nraCharacter.casualtyBounds(variant, retain),
                (point, radius, height) => {
                  rawCalls++;
                  return circleBlocked(point.x, point.z, radius, at(point.x, point.z), point.y, height);
                });
            };
            const expected = samples.map(raw);
            const baselineQueries = rawCalls;
            const actual = samples.map(({ actor, casualty }) => placeActorCasualty(actor, casualty, nraCharacter));
            let optimizedQueries = 0;
            for (const { actor, casualty } of samples) {
              const at = movementCollision.snapshot();
              placeCasualty(actor, casualty, (variant, retain) => nraCharacter.casualtyBounds(variant, retain),
                (point, radius, height) => {
                  optimizedQueries++;
                  return circleBlocked(point.x, point.z, radius, at(point.x, point.z), point.y, height);
                });
            }
            const rounds = [];
            for (let round = 0; round < 4; round++) {
              const optimized = round % 2 === 0, started = performance.now();
              for (const sample of samples) {
                if (optimized) placeActorCasualty(sample.actor, sample.casualty, nraCharacter);
                else raw(sample);
              }
              rounds.push({ optimized, ms: performance.now() - started });
            }
            return { expected, actual, rounds, baselineQueries, optimizedQueries, samples: positions.length };
          },
          async viewFlag(legacy) {
            showOverlay('pause'); missionBriefing.hide(); $('overlay').hidden = true;
            if (weapon) weapon.visible = false;
            const flag = world.landmarks.gatehouse.flags[0];
            if (legacy && !legacyReviewFlag) {
              const { createSihangFlag } = await import('/src/sihang-flag.js?review=legacy');
              legacyReviewFlag = createSihangFlag(new THREE.MeshStandardMaterial({ color: 0x594731 }), { poleHeight: 10 });
              legacyReviewFlag.group.position.copy(flag.position); scene.add(legacyReviewFlag.group);
            }
            flag.visible = !legacy;
            if (legacyReviewFlag) legacyReviewFlag.group.visible = legacy;
            (legacy ? legacyReviewFlag.update : flag.userData.updateFlag)(7);
            camera.fov = 40; camera.updateProjectionMatrix();
            camera.position.copy(flag.position).add(new THREE.Vector3(4, 8.5, 7.5));
            camera.lookAt(flag.position.clone().add(new THREE.Vector3(.8, 7.7, 0)));
            camera.updateMatrixWorld(true);
            renderer.render(scene, camera);
            return { camera: camera.position.toArray(), target: flag.position.toArray(), legacy, simulationTime: 7 };
          },
          resume() {
            camera.fov = 75; camera.updateProjectionMatrix();
            const flag = world.landmarks.gatehouse.flags[0]; flag.visible = true;
            if (legacyReviewFlag) legacyReviewFlag.group.visible = false;
            setGameState('playing'); bindControlInput(); updateCamera(0);
          },
        };
      ` });
    });
    const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:15411/');
    url.searchParams.set('campaign', map); url.searchParams.set('resources', 'low-memory');
    url.searchParams.set('diagnostics', '1');
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await setQualityPreset(page, 'low'); await deployFromMenu(page, { squadType: type });
    await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
    console.log(JSON.stringify({ deployed: true, map, type }));
    const result = { map, type, station: [] };
    if (map === 'nanjing') {
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        await page.evaluate(yaw => recoveryReview.prepareStation(yaw), yaw);
        await page.keyboard.press('KeyF');
        await page.waitForFunction(() => recoveryReview.snapshot().mounted === 'gate-aa');
        await page.keyboard.press('KeyF');
        const before = await page.evaluate(() => recoveryReview.snapshot());
        assert.equal(before.mounted, null);
        await page.keyboard.down('KeyS');
        try {
          await page.waitForFunction(position => {
            const now = recoveryReview.snapshot().position;
            return Math.hypot(now[0] - position[0], now[2] - position[2]) > .45;
          }, before.position, { timeout: 10000 });
        } finally { await page.keyboard.up('KeyS'); }
        const after = await page.evaluate(() => recoveryReview.pause());
        assert.ok(Math.abs(after.position[1] - before.position[1]) < .02);
        result.station.push({ yaw, before, after });
      }
      result.placement = await page.evaluate(() => recoveryReview.compareCasualties());
      assert.deepEqual(result.placement.actual, result.placement.expected, 'full fall paths and compact-collapse choices must remain identical');
      assert.ok(result.placement.optimizedQueries < result.placement.baselineQueries, 'shared obstructed paths must not be queried again');
      await writeFile(join(directory, 'placement.json'), JSON.stringify(result.placement, null, 2));
      result.flagBefore = await page.evaluate(() => recoveryReview.viewFlag(true));
      await page.screenshot({ path: join(directory, 'flag-before.png') });
      result.flagAfter = await page.evaluate(() => recoveryReview.viewFlag(false));
      await page.screenshot({ path: join(directory, 'flag-after.png') });
      await page.evaluate(() => recoveryReview.resume());
    }
    await page.keyboard.press('Escape');
    await page.locator('#abandon-squad').waitFor({ state: 'visible' });
    result.before = await page.evaluate(() => recoveryReview.snapshot());
    assert.equal(result.before.state, 'pause'); assert.equal(result.before.currentType, type);
    await page.locator('#abandon-squad').click();
    await page.locator('#cancel-abandon-squad').click();
    assert.deepEqual(await page.evaluate(() => recoveryReview.snapshot()), result.before, 'cancel must preserve the original soldiers and supplies');
    await page.locator('#abandon-squad').click();
    await page.locator('#confirm-abandon-squad').click();
    result.abandoned = await page.evaluate(() => recoveryReview.snapshot());
    await writeFile(join(directory, `${map}-${type}-state.json`), JSON.stringify(result, null, 2));
    assert.equal(result.abandoned.state, 'dead');
    assert.ok(result.abandoned.squad.every(actor => actor.health === 0 && actor.processed));
    for (const actor of result.abandoned.squad) {
      if (result.before.squad.find(member => member.id === actor.id).health > 0)
        assert.equal(actor.deathCause, 'abandoned-squad');
    }
    await page.locator('#confirm-deploy').click();
    await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
    result.redeployed = await page.evaluate(() => recoveryReview.snapshot());
    assert.ok(result.redeployed.squad.every(actor => !result.before.squad.some(old => old.id === actor.id)),
      'redeployment must use new identities, not revive the abandoned soldiers');
    results.push(result);
    await writeFile(join(directory, 'recovery.json'), JSON.stringify({ baseline, results, errors, invalidBatches,
      limitation: 'Low-memory native models and low graphics. Player placed at the actual gate gun, attackers disabled for the input clearance fixture; F, S, Esc, cancel, abandon and redeploy use production handlers. Fall timing uses isolated searches at real map positions, not a natural long battle. Flag images use the same camera and time in the actual scene; before loads the baseline flag module only.' }, null, 2));
    console.log(JSON.stringify({ passed: true, map, type, stations: result.station.length,
      placement: result.placement?.rounds }));
    await page.close();
  }
  assert.deepEqual(errors, []); assert.deepEqual(invalidBatches, []);
} finally {
  await browser.close();
}
