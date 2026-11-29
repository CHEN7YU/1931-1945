import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/src/main.js*', async route => {
  const response = await route.fetch();
  let source = await response.text();
  for (const signature of ['function updateAI(dt) {', 'function updateVehicles(dt) {']) {
    if (!source.includes(signature)) throw new Error('Cannot isolate combat updates: ' + signature);
    source = source.replace(signature, signature + '\n  if (window.__targetCommandIsolate) return;');
  }
  await route.fulfill({ response, body: source + `
    window.__targetCommandReview = {
      aim(kind) {
        window.__targetCommandIsolate = true;
        const player = controlledSoldier(entities);
        const actor = enemies.find(item => item.health > 0 && !item.vehicleId);
        const tank = [...entities.vehicles.values()].find(item => item.health > 0 &&
          item.team === 'enemy' && item.type === 'tank');
        if (!actor || !tank) throw new Error('Missing enemy soldier or tank');
        if (kind === 'armor') {
          actor.position.set(-80, world.groundHeight(-80, -80), -80);
          let open = null;
          for (let x = -80; x <= 80 && !open; x += 5) for (let z = -80; z <= 80 && !open; z += 5) {
            if (world.isDeepWater?.(x, z) || circleBlocked(x, z, 2.5, world.doorSystem.navigationObstacles)) continue;
            const y = world.groundHeight(x, z);
            for (let i = 0; i < 32; i++) {
              const angle = i * Math.PI / 16, tx = x + Math.sin(angle) * 7, tz = z + Math.cos(angle) * 7;
              if (!world.isDeepWater?.(tx, tz) && Math.abs(world.groundHeight(tx, tz) - y) < .2 &&
                segmentClear({ x, z }, { x: tx, z: tz }, 2.2, world.doorSystem.navigationObstacles, null, y)) {
                open = { x, y, z }; break;
              }
            }
          }
          if (!open) throw new Error('No open player position for armor targeting');
          player.position.set(open.x, open.y, open.z);
          if (player.nativeMotion) player.nativeMotion.position = { x: open.x, z: open.z };
          stopLocomotion(player.locomotion);
          updateCamera(0);
        }
        const attempts = [];
        for (let i = 0; i < 32; i++) {
          const angle = i * Math.PI / 16;
          const x = player.position.x + Math.sin(angle) * (kind === 'armor' ? 7 : 12);
          const z = player.position.z + Math.cos(angle) * (kind === 'armor' ? 7 : 12);
          const floor = world.groundHeight(x, z);
          if (Math.abs(floor - player.position.y) > .2 ||
            !segmentClear(player.position, { x, z }, kind === 'armor' ? 2.2 : .42,
              world.doorSystem.navigationObstacles, null, player.position.y)) continue;
          let goal;
          if (kind === 'person') {
            actor.position.set(x, floor, z); actorGrid.rebuild(allForces);
            const proxy = soldierHits.sync(actor, time);
            proxy.updateWorldMatrix(true, true);
            goal = proxy.children.find(part => part.userData.bodyPart === 'torso').getWorldPosition(new THREE.Vector3());
          } else {
            tank.position.set(x, floor, z); vehicleRenderer.update(entities.vehicles.values(), time);
            const model = vehicleRenderer.model(tank.id);
            model.updateWorldMatrix(true, true);
            goal = new THREE.Vector3(x, floor + 1, z);
            actorGrid.rebuild(allForces);
          }
          const p = camera.position;
          controlPose.yaw = Math.atan2(p.x - goal.x, p.z - goal.z);
          controlPose.pitch = Math.atan2(goal.y - p.y, Math.hypot(p.x - goal.x, p.z - goal.z));
          updateCamera(0); updateMissionWorldMarkers();
          if (pointedMissionMarker()) continue;
          camera.getWorldDirection(direction); ray.set(camera.position, direction); ray.far = 65;
          const end = camera.position.clone().addScaledVector(direction, ray.far);
          const people = actorGrid.near(p.x, p.z, ray.far).filter(person =>
            person !== player && person.health > 0 && !person.vehicleId &&
            pointSegmentDistance(person.position, p, end).distance < 2)
            .map(person => soldierHits.sync(person, time));
          const hit = ray.intersectObjects([...solidIndex.candidates(p, direction, ray.far),
            ...vehicleSolids(), ...people], true)[0];
          ray.far = Infinity;
          attempts.push({ x, z, object: hit?.object.name, data: hit?.object.userData });
          if (kind === 'person' && hit?.object.userData.actor?.id === actor.id ||
            kind === 'armor' && hit?.object.userData.vehicleId === tank.id)
            return { kind, id: kind === 'person' ? actor.id : tank.id };
        }
        throw new Error('No clear target-command sightline for ' + kind + ': ' +
          JSON.stringify(attempts.map(({ x, z, object, data }) => ({ x, z, object,
            vehicleId: data?.vehicleId, actorId: data?.actor?.id }))));
      },
      orders() { return allies.filter(actor => actor.health > 0).map(actor => actor.orderTarget); }
    };
  ` });
});
try {
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
  url.searchParams.set('campaign', 'taierzhuang-fort');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  await page.keyboard.press('Enter');
  for (const kind of ['person', 'armor']) {
    const target = await page.evaluate(kind => window.__targetCommandReview.aim(kind), kind);
    await page.keyboard.press('x');
    const orders = await page.evaluate(() => window.__targetCommandReview.orders());
    assert.ok(orders.length > 1);
    assert.ok(orders.every(order => order?.kind === target.kind && order.id === target.id),
      JSON.stringify({ target, orders }));
    console.log(JSON.stringify({ target, ordered: orders.length }));
  }
  assert.deepEqual(errors, []);
  console.log('Artificially positioned targets with AI and vehicle updates disabled; actual X input.');
} finally {
  await browser.close();
}
