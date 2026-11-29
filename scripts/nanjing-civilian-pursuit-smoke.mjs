import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';
import { defaultPreferences, PREFERENCES_KEY } from '../src/player-preferences.js';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [],
    directory = process.env.ARTIFACT_DIR;
  page.on('pageerror', error => errors.push(error.message));
  const preferences = defaultPreferences();
  preferences.quality.preset = 'low';
  for (const effect of Object.keys(preferences.quality.effects)) preferences.quality.effects[effect] = false;
  preferences.quality.effects.hitParticles = true;
  await page.addInitScript(({ key, settings }) => localStorage.setItem(key,
    JSON.stringify({ version: 1, settings })), { key: PREFERENCES_KEY, settings: preferences });
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.civilianPursuitReview = capture => {
        const originalEnemies = enemies;
        const results = [], captures = {}, usedActors = new Set();
        const sites = [{ surface: 'river', actorZ: 50, civilianZ: 43 },
          { surface: 'dry', actorZ: 37, civilianZ: 30 }];
        for (const site of sites) for (const kind of ['bayonet', 'gun']) {
          const actor = originalEnemies.find(item => item.health > 0 && !item.vehicleId &&
            !usedActors.has(item) && item.formation.type === 'infantry' && item.index % 11 >= 2 && !item.discharger &&
            (kind === 'bayonet' ? item.role === 'rifleman' && hasBayonet(item) : !hasBayonet(item)));
          if (!actor) throw new Error('No real Japanese ' + kind + ' soldier in the roster');
          usedActors.add(actor);
          world.resetCampaign(); world.doorSystem.reset(); time = 50;
          nanjingCampaign = createNanjingCampaign(); aiDecisions.reset(); clearTransient();
          battleRandom = seededRandom(1938);
          enemies = [actor]; rebuildForces(); friendlyForces = []; allForces = [actor];
          populationRefreshAt = time + 60;
          actor.position.set(-24, world.groundHeight(-24, site.actorZ), site.actorZ);
          actor.heading = 0; actor.target = null; actor.nextThink = 0;
          actor.tactics.civilianThinkAt = 0; actor.tactics.civilianTarget = null;
          const civilian = world.civilians.find(person => person.userData.openingWave);
          civilian.position.set(-24, world.groundHeight(-24, site.civilianZ), site.civilianZ);
          civilian.visible = true; civilian.userData.active = true;
          const initialHealth = civilian.userData.health;
          const modes = new Set();
          let minDistance = Infinity;
          for (let frame = 0; frame < 600; frame++) {
            time += .05; aiDecisions.beginFrame(); updateWeaponSimulation(.05);
            updateAI(.05); controlEvents.drain(() => {});
            if (actor.nativeMotion) { updateAIWeaponClearance(actor); advanceNraMotion(actor, .05); }
            modes.add(actor.tactics.mode);
            minDistance = Math.min(minDistance, actor.position.distanceTo(civilian.position));
            if (civilian.userData.dead) break;
          }
          civilian.updateWorldMatrix(true, true);
          groundBlood.update(time, true, body => body.civilian.civilianSkin.joints.torso.getWorldPosition(new THREE.Vector3()));
          const blood = civilian.userData.bloodStains ?? [];
          const fleshImpacts = combatEvents.snapshot.history.filter(event => event.type === 'impact' && event.flesh);
          const ground = groundBlood.snapshot.visible.filter(mark => mark.actorId === 'civilian-' + civilian.userData.civilianId);
          const bodyPosition = civilian.getWorldPosition(new THREE.Vector3());
          const stainDistances = blood.map(mark => mark.center.clone()
            .applyMatrix4(civilian.civilianSkin.joints[mark.bone].matrixWorld).distanceTo(bodyPosition));
          const torso = civilian.civilianSkin.joints.torso.getWorldPosition(new THREE.Vector3());
          const floor = world.walkHeight(torso.x, torso.z, civilian.position.y);
          const floorSamples = [[0, 0], [-.65, 0], [.65, 0], [0, -.65], [0, .65],
            [-.65, -.65], [.65, -.65], [-.65, .65], [.65, .65]].map(([x, z]) => ({
              water: world.isDeepWater(torso.x + x, torso.z + z),
              height: world.walkHeight(torso.x + x, torso.z + z, floor),
            }));
          groundBlood.update(time + 4, true, body => body.civilian.civilianSkin.joints.torso.getWorldPosition(new THREE.Vector3()));
          const grownGround = groundBlood.snapshot.visible.filter(mark => mark.actorId === 'civilian-' + civilian.userData.civilianId);
          if (capture && site.surface === 'dry' && blood.length && civilian.visible) {
            const originalPosition = camera.position.clone(), originalRotation = camera.quaternion.clone();
            const originalTarget = renderer.getRenderTarget(), originalFov = camera.fov;
            const weaponVisible = weapon?.visible, supportVisible = supportViewHands?.root.visible;
            if (weapon) weapon.visible = false;
            if (supportViewHands) supportViewHands.root.visible = false;
            const mark = blood.at(-1), frame = civilian.civilianSkin.joints[mark.bone].matrixWorld;
            const wound = mark.center.clone().applyMatrix4(frame);
            const normal = mark.normal.clone().transformDirection(frame);
            camera.position.copy(wound).addScaledVector(normal, 1.5);
            camera.position.y = Math.max(camera.position.y + .5, 1.1);
            camera.fov = 50; camera.updateProjectionMatrix();
            camera.lookAt(wound); camera.updateMatrixWorld(true);
            const restore = prepareCivilianBloodStains([civilian], time + 4, error => { throw error; }, camera);
            try {
              renderer.setRenderTarget(null); renderer.render(scene, camera);
              captures[kind] = renderer.domElement.toDataURL('image/png');
            } finally {
              restore(); camera.position.copy(originalPosition); camera.quaternion.copy(originalRotation);
              camera.fov = originalFov; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
              if (weapon) weapon.visible = weaponVisible;
              if (supportViewHands) supportViewHands.root.visible = supportVisible;
              renderer.setRenderTarget(originalTarget);
            }
          }
          results.push({ kind, surface: site.surface, role: actor.role, weapon: actor.rifle.model ?? 'rifle',
            bayonet: hasBayonet(actor), modes: [...modes], minDistance,
            shots: nanjingCampaign.civilianShots ?? 0, strikes: actor.bayonet.strikes,
            hits: actor.bayonet.hits, initialHealth, finalHealth: civilian.userData.health,
            dead: civilian.userData.dead, visible: civilian.visible, stains: blood.length,
            stainBones: blood.map(mark => mark.bone), stainDistances, ground, grownGround, floor, floorSamples,
            fleshImpacts: fleshImpacts.length,
            blocked: actor.aiRifle.blocked, position: actor.position.toArray(),
            heading: actor.heading, stance: actor.stance, traversal: actor.traversal.kind,
            locomotion: { speed: actor.locomotion.speed, mode: actor.locomotion.mode },
            nativeMotion: actor.nativeMotion && { speed: actor.nativeMotion.speed, weight: actor.nativeMotion.weight,
              posture: actor.nativeMotion.posture }, weaponBlocked: actor.weaponBlocked,
            ahead: movementObstacles(actor.position.x, actor.position.z).filter(obstacle =>
              circleBlocked(actor.position.x, actor.position.z - .1, .42, [obstacle], actor.position.y))
              .map(({ id, minX, maxX, minZ, maxZ, height, minY }) => ({ id, minX, maxX, minZ, maxZ, height, minY })),
            nearby: trafficGrid.near(actor.position.x, actor.position.z, 3.2).map(item =>
              ({ id: item.id, x: item.position.x, z: item.position.z })) });
        }
        world.resetCampaign(); clearTransient(); time = 50;
        nanjingCampaign = createNanjingCampaign();
        const ferry = world.ferries[0], passenger = world.civilians[0];
        const sourceActor = originalEnemies.find(item => item.health > 0 && !item.vehicleId);
        const source = captureAttackSource(entities, sourceActor, sourceActor.rifle);
        const boat = nanjingCampaign.boats[ferry.userData.ferryId];
        ferry.add(passenger); passenger.position.set(0, .35, 0); passenger.visible = true;
        passenger.userData.active = true; ferry.userData.passengers.push(passenger);
        boat.passengers = 1; nanjingCampaign.civiliansAboard = 1;
        ferry.position.x = (NANJING_FERRY_ROUTE.hiddenX + NANJING_FERRY_ROUTE.visibleStartX) / 2;
        ferry.userData.opacity = null; updateFerryVisibility(ferry);
        passenger.updateWorldMatrix(true, true);
        const point = passenger.civilianSkin.joints.torso.getWorldPosition(new THREE.Vector3());
        const direction = new THREE.Vector3(0, 0, -1);
        applyCivilianDamage(passenger, 20, source, { point, direction });
        const restorePassenger = prepareCivilianBloodStains([passenger], time, error => { throw error; });
        const stainedMaterial = passenger.civilianSkin.mesh.material;
        const ferryResult = { stains: passenger.userData.bloodStains?.length ?? 0,
          opacity: stainedMaterial.opacity, transparent: stainedMaterial.transparent, depthWrite: stainedMaterial.depthWrite };
        restorePassenger();
        applyCivilianDamage(passenger, 100, source, { point, direction });
        ferryResult.dead = passenger.userData.dead;
        ferryResult.detached = passenger.parent === scene;
        ferryResult.passengers = boat.passengers;
        ferryResult.aboard = nanjingCampaign.civiliansAboard;
        ferryResult.ground = groundBlood.snapshot.visible.length;
        const wounded = passenger;
        world.resetCampaign(); clearTransient();
        return { results, captures, ferry: ferryResult, cleanup: { stains: wounded?.userData.bloodStains?.length ?? 0,
          bloodMaterial: Boolean(wounded?.civilianSkin.blood), ground: groundBlood.snapshot.visible.length },
          recoveredErrors: fatalReporter.recoveries };
      };
    ` });
  });
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5376');
  url.searchParams.set('campaign', 'nanjing');
  url.searchParams.set('resources', 'low-memory');
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.campaign?.openingAssaultReleased, null, { timeout: 180000 });
  const { results, captures, ferry, cleanup, recoveredErrors } = await page.evaluate(capture => civilianPursuitReview(capture), Boolean(directory));
  if (directory) {
    await mkdir(directory, { recursive: true });
    for (const [kind, image] of Object.entries(captures))
      await writeFile(join(directory, `civilian-${kind}-blood.png`), Buffer.from(image.split(',')[1], 'base64'));
  }
  console.log(JSON.stringify({ results, ferry, cleanup, recoveredErrors, errors,
    limitation: 'Low-quality isolated game update with actual roster equipment and combat paths, manually placed stationary civilians and no defenders. Captures use a diagnostic camera.' }));
  for (const result of results) {
    if (result.kind === 'bayonet') assert.ok(result.bayonet && result.modes.includes('bayonet-charge') &&
      result.strikes > 0 && result.hits > 0 && result.finalHealth < result.initialHealth,
      'the real bayonet soldier must pursue and hit');
    else assert.ok(!result.bayonet && result.modes.includes('pursue-civilians') && result.shots > 0,
      'the real non-bayonet soldier must follow, aim and fire');
    assert.ok(result.dead && result.finalHealth === 0, `${result.kind} must kill through its actual combat path`);
    assert.ok(result.stains > 0 && result.stainBones.length === result.stains && result.fleshImpacts > 0,
      `${result.kind} must produce bone-attached blood and a flesh impact`);
    assert.ok(result.stainDistances.every(distance => distance < 2.5),
      `${result.kind} wounds must remain attached near the actual body`);
    if (result.surface === 'dry') {
      assert.ok(result.floorSamples.every(sample => !sample.water && Math.abs(sample.height - result.floor) < .1),
        'the dry fixture must have flat, dry ground around the fallen torso');
      assert.ok(result.visible && result.ground.length === 1 && result.grownGround.length === 1 &&
        result.grownGround[0].radius > result.ground[0].radius,
        `${result.kind} casualty must retain a growing ground stain on dry flat terrain`);
    } else {
      assert.ok(result.floorSamples.some(sample => sample.water) && result.ground.length === 0,
        `${result.kind} casualty must not leave a ground stain in water`);
    }
  }
  assert.deepEqual(ferry, { stains: 1, opacity: .5, transparent: true, depthWrite: false,
    dead: true, detached: true, passengers: 0, aboard: 0, ground: 0 });
  assert.deepEqual(cleanup, { stains: 0, bloodMaterial: false, ground: 0 });
  assert.ok(!recoveredErrors.some(entry => /civilian-blood/.test(entry.context?.details?.component ?? '')));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
