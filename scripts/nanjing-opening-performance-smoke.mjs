import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { deployFromMenu } from './game-entry.mjs';
import { BATTLE_RULES, nanjingBattleRoster } from '../src/battle-roster.js';
import { CHI_HA, CHI_HA_SEATS } from '../src/chi-ha.js';

assert.ok(process.env.ARTIFACT_DIR, 'ARTIFACT_DIR is required');
const directory = resolve(process.env.ARTIFACT_DIR);
await mkdir(directory, { recursive: true });
const url = new URL(process.env.GAME_URL ?? 'http://127.0.0.1:5187/');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'Profiling must stay local');
url.searchParams.set('campaign', 'nanjing');
url.searchParams.set('diagnostics', '1');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 911 } });
const errors = [], batches = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/api/performance', async route => {
  const batch = route.request().postDataJSON();
  batches.push(batch);
  await route.fulfill({ status: 201, json: { id: batch.id, saved: true } });
});
await page.route('**/src/main.js*', async route => {
  const response = await route.fetch(), body = await response.text();
  assert.ok(body.includes('function spawnFormation('), 'The trace requires the development source');
  await route.fulfill({ response, body: `${body}
    const openingTrace = { spawns: [], actors: [], renders: [], navigation: [], frames: [], peerLookups: [] };
    let openingTraceEnabled = false, openingTraceFrame = 0, openingTracePrevious = null;
    let openingTracePeerCount = 0;
    const setPeers = civilianPeerLookup.setPeers.bind(civilianPeerLookup);
    civilianPeerLookup.setPeers = function(peers) {
      const result = setPeers(peers);
      openingTracePeerCount = peers.length;
      return result;
    };
    const nearPeers = civilianPeerLookup.near.bind(civilianPeerLookup);
    civilianPeerLookup.near = function(...args) {
      const peers = nearPeers(...args);
      if (openingTraceEnabled) openingTrace.peerLookups.push({
        frame: openingTraceFrame, time, scanned: openingTracePeerCount, candidates: peers.length,
      });
      return peers;
    };
    const traceSpawn = spawnFormation;
    spawnFormation = function(formation, ...args) {
      const opening = openingTraceEnabled && formation.team === 'enemy' && formation.generation === 0;
      const began = performance.now(), result = traceSpawn(formation, ...args);
      if (opening) openingTrace.spawns.push({ id: formation.id, type: formation.type, frame: openingTraceFrame,
        time, ms: performance.now() - began, success: result, members: formation.members.length,
        released: nanjingCampaign.openingAssaultReleased });
      return result;
    };
    const traceActor = actorAt;
    actorAt = function(friendly, ...args) {
      const began = performance.now(), actor = traceActor(friendly, ...args);
      if (openingTraceEnabled && !friendly) openingTrace.actors.push({ frame: openingTraceFrame,
        time, ms: performance.now() - began, weapon: actor.rifle.model });
      return actor;
    };
    const traceNavigation = refreshBattleNavigation;
    refreshBattleNavigation = function(...args) {
      const began = performance.now();
      traceNavigation(...args);
      if (openingTraceEnabled) openingTrace.navigation.push({ time, ms: performance.now() - began });
    };
    const traceRender = renderer.render.bind(renderer);
    renderer.render = function(...args) {
      const began = performance.now(), programsBefore = renderer.info.programs.length;
      traceRender(...args);
      if (openingTraceEnabled) {
        openingTrace.renders.push({ frame: openingTraceFrame, time, ms: performance.now() - began,
          programsBefore, programsAfter: renderer.info.programs.length });
        openingTraceFrame++;
      }
    };
    window.__openingTrace = {
      start() {
        openingTrace.preparedVehicles = vehicleRenderer.reserveCount;
        openingTraceEnabled = true;
        const sample = stamp => {
          if (!openingTraceEnabled) return;
          if (openingTracePrevious !== null) openingTrace.frames.push({ time, ms: stamp - openingTracePrevious });
          openingTracePrevious = stamp;
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      status() {
        const enemy = formations.filter(formation => formation.team === 'enemy');
        return { time, state, released: nanjingCampaign.openingAssaultReleased,
          blockedReported: nanjingCampaign.openingDeploymentBlockedReported,
          reservedVehicles: vehicleRenderer.reserveCount,
          deployed: enemy.filter(formation => formation.generation > 0).length,
          pending: world.civilians.filter(civilian => civilian.userData.openingWave &&
            !civilian.userData.crossedRiver && !civilian.userData.dead).length,
          firstSpawn: openingTrace.spawns.find(spawn => spawn.success)?.time ?? null };
      },
      finish() { openingTraceEnabled = false; return { ...openingTrace, status: this.status(),
        build: __BUILD_STAMP__, warmup: battleWarmup }; },
    };
  ` });
});
let report = null, profile = null, failure = null;
try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing', null, { timeout: 180000 });
  await page.screenshot({ path: join(directory, 'battle-ready.png') });
  await page.evaluate(() => window.__openingTrace.start());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  await page.waitForFunction(() => window.__openingTrace.status().time >= 40, null, { timeout: 180000 });
  await cdp.send('Profiler.start');
  await page.waitForFunction(() => {
    const trace = window.__openingTrace.status();
    return trace.deployed === 10 && trace.time >= trace.firstSpawn + 5;
  }, null, { timeout: 180000 });
  profile = (await cdp.send('Profiler.stop')).profile;
  report = await page.evaluate(() => window.__openingTrace.finish());
  await page.screenshot({ path: join(directory, 'opening.png') });
  const successful = report.spawns.filter(spawn => spawn.success);
  const peak = list => Math.max(0, ...list.map(item => item.ms));
  const byFrame = Map.groupBy(report.spawns, spawn => spawn.frame);
  const summary = { complete: false, build: report.build, status: report.status,
    firstSpawn: successful[0].time, lastSpawn: successful.at(-1).time,
    maxAttemptsPerFrame: Math.max(...[...byFrame.values()].map(rows => rows.length)),
    spawnPeakMs: peak(report.spawns), actorPeakMs: peak(report.actors),
    navigationPeakMs: peak(report.navigation), renderPeakMs: peak(report.renders),
    openingRenderPeakMs: peak(report.renders.filter(render =>
      render.time >= successful[0].time && render.time <= successful.at(-1).time + 2)),
    transitionFramePeakMs: peak(report.frames.filter(frame =>
      frame.time >= successful[0].time - .2 && frame.time <= successful.at(-1).time + 2)),
    startupFramePeakMs: peak(report.frames.filter(frame => frame.time <= 5)),
    shadersAdded: report.renders.reduce((sum, render) => sum + render.programsAfter - render.programsBefore, 0),
    errors };
  report.summary = summary;
  assert.equal(successful.length, 10, 'All original infantry, armor and aircraft formations must deploy');
  assert.deepEqual(successful.map(({ id, type, members }) => ({ id, type, members }))
    .sort((a, b) => a.id.localeCompare(b.id)),
  nanjingBattleRoster().filter(formation => formation.team === 'enemy')
    .map(formation => ({ id: formation.id, type: formation.type,
      members: formation.variant === CHI_HA.id ? CHI_HA_SEATS.length
        : formation.memberCount ?? BATTLE_RULES.infantryMembers }))
    .sort((a, b) => a.id.localeCompare(b.id)),
  'Each complete formation must retain its original soldiers and crews');
  assert.ok(report.spawns.every(spawn => spawn.released), 'No enemy may deploy before the crossing gate');
  assert.equal(report.status.pending, 0);
  const expectedVehicleCount = nanjingBattleRoster().filter(formation =>
    formation.team === 'enemy' && ['tank', 'plane'].includes(formation.type))
    .reduce((count, formation) => count + (formation.type === 'plane' ? formation.aircraftCount : 1), 0);
  if (process.env.OPENING_ALLOW_BURST !== '1') {
    assert.equal(report.preparedVehicles, expectedVehicleCount, 'Opening vehicles must be prepared during loading');
    assert.equal(report.status.reservedVehicles, 0, 'Actual deployment must consume all prepared vehicle views');
    assert.equal(report.status.blockedReported, report.spawns.some(spawn => !spawn.success));
  }
  if (process.env.OPENING_ALLOW_BURST !== '1')
    assert.equal(summary.maxAttemptsPerFrame, 1, 'Catch-up steps and retries must not create a spawn burst');
  assert.deepEqual(errors, []);
  summary.complete = true;
  console.log(JSON.stringify(summary));
} catch (error) {
  failure = { message: error.message, status: await page.evaluate(() => ({
    state: window.__battle?.state, time: window.__battle?.time, preparing: window.__battle?.battlePreparing,
    trace: window.__openingTrace?.status(), fatal: document.getElementById('fatal-message')?.textContent,
  })) };
  report = await page.evaluate(() => window.__openingTrace?.finish() ?? null);
  throw error;
} finally {
  await writeFile(join(directory, 'opening-trace.json'), JSON.stringify({ report, batches, errors, failure,
    limitations: 'Local headless browser, normal native-character campaign and idle player; CPU sampling and instrumentation add overhead. No forced spawning, phase changes or simulation-time skipping. Not GPU timing or whole-match acceptance.' }, null, 2));
  if (profile) await writeFile(join(directory, 'opening.cpuprofile'), JSON.stringify(profile));
  await browser.close();
}
