import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/src/main.js*', async route => {
  const response = await route.fetch();
  await route.fulfill({ response, body: await response.text() + `
    const armorNavigationCalls = { refresh: 0, reset: 0 };
    const refreshBreakoutArmor = breakoutArmorNavigate.refreshMany.bind(breakoutArmorNavigate);
    const resetBreakoutArmor = breakoutArmorNavigate.reset.bind(breakoutArmorNavigate);
    breakoutArmorNavigate.refreshMany = regions => { armorNavigationCalls.refresh++; return refreshBreakoutArmor(regions); };
    breakoutArmorNavigate.reset = () => { armorNavigationCalls.reset++; return resetBreakoutArmor(); };
    window.__breakoutNavigationReview = () => {
      const before = { ...armorNavigationCalls };
      world.doorSystem.reset();
      return { before, after: { ...armorNavigationCalls } };
    };
    window.__breakoutArmorReview = () => {
      const vehicle = [...entities.vehicles.values()].find(item => item.variant === CHI_HA.id && item.health > 0);
      if (!vehicle) throw new Error('Japanese tank is missing');
      const crew = vehicle.seats.map(seat => entities.soldiers.get(seat.occupantId)).filter(Boolean);
      if (!crew.length) throw new Error('Tank crew are missing');
      for (const point of objectives) point.owner = 'friendly';
      advanceEncirclement(encirclement, objectives, formations, 0);
      encirclement.breakout.stage = 'breakout';
      encirclement.breakout.elapsed = EAST_BREAKOUT.regroupSeconds;
      vehicle.position.set(53, 0, EAST_BREAKOUT.z);
      vehicle.heading = -Math.PI / 2;
      for (const actor of crew) {
        actor.position.copy(vehicle.position);
        actor.tactics.breakoutPreviousPosition = { ...actor.position };
      }
      friendlyForces = [];
      let edge = null;
      for (let frame = 0; frame < 1600 && entities.vehicles.has(vehicle.id); frame++) {
        time += .1;
        updateJapaneseArmor(vehicle, .1);
        for (const seat of vehicle.seats) {
          const actor = entities.soldiers.get(seat.occupantId);
          if (actor) actor.position.copy(vehicle.position);
        }
        resolveEastGateEscapes();
        if (!edge && vehicle.position.x >= EAST_BREAKOUT.exitX) {
          edge = { x: vehicle.position.x, crew: crew.filter(actor => entities.soldiers.has(actor.id)).length,
            escaped: encirclement.breakout.escapedIds.length };
        }
      }
      return { edge, crew: crew.length, stillPresent: entities.vehicles.has(vehicle.id),
        end: { x: vehicle.position.x, crew: crew.filter(actor => entities.soldiers.has(actor.id)).length,
          escaped: encirclement.breakout.escapedIds.length, tracks: vehicle.trackDistance } };
    };
  ` });
});
try {
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
  url.searchParams.set('campaign', 'taierzhuang-fort');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  const navigation = await page.evaluate(() => window.__breakoutNavigationReview());
  assert.ok(navigation.before.reset > 0, 'battle startup must reset the extended armor navigator');
  assert.equal(navigation.after.refresh, navigation.before.refresh + 1,
    'the real door-reset notification must refresh the extended armor navigator');
  const result = await page.evaluate(() => window.__breakoutArmorReview());
  assert.ok(result.edge && result.edge.crew === result.crew && result.edge.escaped === 0);
  assert.equal(result.stillPresent, false);
  assert.ok(result.end.x >= 405 && result.end.crew === 0 && result.end.escaped === result.crew);
  assert.ok(result.end.tracks > 300);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ...result, navigation,
    limitation: 'Artificially placed single tank and navigation callback; not a natural battle.' }));
} finally {
  await browser.close();
}
