import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/src/battlefield.js*', async route => {
  const response = await route.fetch();
  let source = await response.text();
  source = source.replace(
    '    const object = new THREE.Mesh(geometry, mat);',
    `    if (geometry.type === 'TubeGeometry') {
      window.__roadsideWires ??= [];
      window.__roadsideWires.push([geometry.parameters.path.getPoint(0).toArray(),
        geometry.parameters.path.getPoint(1).toArray()]);
    }
    const object = new THREE.Mesh(geometry, mat);`);
  source = source.replace(
    '    object.scale.set(radius, height, radius);',
    `    if (radius === .12 && height === 10) {
      window.__roadsidePoles ??= [];
      window.__roadsidePoles.push({ x, z });
    }
    object.scale.set(radius, height, radius);`);
  source = source.replace(
    "    if (fixture.kind === 'utility') {",
    `    if (fixture.kind === 'utility') {
      (window.__townUtilityPoles ??= []).push({ x, z });`);
  source = source.replace(
    '      beam([ax, 5.16, a.z], [midX, 4.92, midZ], .018, iron);',
    `      (window.__townWireEnds ??= []).push([ax, 5.16, a.z], [bx, 5.16, b.z]);
      beam([ax, 5.16, a.z], [midX, 4.92, midZ], .018, iron);`);
  if (!source.includes('window.__roadsideWires') || !source.includes('window.__roadsidePoles') ||
    !source.includes('window.__townUtilityPoles') || !source.includes('window.__townWireEnds'))
    throw new Error('Roadside wire inspection could not be installed');
  await route.fulfill({ response, body: source });
});
try {
  const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5173');
  url.searchParams.set('campaign', 'taierzhuang-fort');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  const { poles, wires, townPoles, townWireEnds } = await page.evaluate(() => ({
    poles: window.__roadsidePoles, wires: window.__roadsideWires,
    townPoles: window.__townUtilityPoles, townWireEnds: window.__townWireEnds,
  }));
  assert.equal(poles.length, 5);
  assert.equal(wires.length, 2);
  for (const wire of wires) for (const [x, y, z] of wire) {
    assert.ok(poles.some(pole => Math.abs(Math.abs(x - pole.x) - .8) < 1e-6 &&
      Math.abs(z - pole.z) < 1e-6 && Math.abs(y - 9.2) < 1e-6),
    `Wire end has no supporting pole: ${JSON.stringify({ x, y, z })}`);
  }
  assert.equal(townPoles.length, 4);
  assert.equal(townWireEnds.length, 12);
  for (const [x, y, z] of townWireEnds) {
    assert.ok(townPoles.some(pole => [-.68, 0, .68].some(offset =>
      Math.abs(x - pole.x - offset) < 1e-6 && Math.abs(z - pole.z) < 1e-6 &&
      Math.abs(y - 5.16) < 1e-6)), `Town wire end has no supporting pole: ${JSON.stringify({ x, y, z })}`);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ poles, wires, townPoles, townWireEnds,
    limitation: 'Battlefield geometry inspection, not a natural match.' }));
} finally {
  await browser.close();
}
