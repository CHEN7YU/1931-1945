import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { deployFromMenu } from './game-entry.mjs';
import { activeWindowStatus, sampleBattleWindow } from './benchmark-window.mjs';
import { queryDiagnosticsDelta } from '../src/query-diagnostics.js';

const percentile = (values, ratio) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
};
const distribution = values => ({
  mean: values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length),
  p50: percentile(values, .5), p95: percentile(values, .95), p99: percentile(values, .99),
  max: Math.max(0, ...values),
});

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(240000);
const sampleSeconds = Number(process.env.SAMPLE_SECONDS ?? 20);
if (!Number.isFinite(sampleSeconds) || sampleSeconds < 5 || sampleSeconds > 60)
  throw new RangeError('SAMPLE_SECONDS must be between 5 and 60');

try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  const url = new URL(base);
  url.searchParams.set('campaign', 'mountain-ambush');
  url.searchParams.set('character', process.env.CHARACTER || 'procedural');
  url.searchParams.set('benchmark', 'full');
  url.searchParams.set('seed', '1938');
  if (process.env.QUERY_STATS === '1') url.searchParams.set('queryStats', '1');
  await page.goto(url.toString());
  await page.waitForFunction(() => window.__battle?.state === 'menu');
  await deployFromMenu(page);
  await page.waitForFunction(() => window.__battle?.state === 'playing' ||
    !document.getElementById('fatal').hidden, null, { timeout: 30000 });
  if (await page.locator('#fatal').isVisible())
    throw new Error(`Mountain performance battle failed to start: ${await page.locator('#fatal-message').textContent()}`);
  await page.waitForTimeout(3000);
  await page.locator('#world').dispatchEvent('mousedown', { button: 0 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })));
  await page.waitForFunction(() => window.__battle.mountainAmbush.stage === 'ambush');

  // Measure the real crowded portion rather than the quiet convoy approach.
  await page.waitForFunction(() => window.__battle.enemies >= 20 &&
    window.__battle.mountainAmbush.stoppedTrucks >= 1, null, { timeout: 120000 });
  const leadIn = await page.evaluate(() => window.__battleTelemetry.frames.filter(frame => frame.state === 'playing'));
  const result = await page.evaluate(sampleBattleWindow, { seconds: sampleSeconds, settleSeconds: 0 });
  const status = activeWindowStatus(result.sampleStart, result);
  const frames = result.frames.filter(frame => frame.serial > result.sampleStart.serial && frame.now <= result.now);
  const frameTime = distribution(frames.map(frame => frame.intervalMs));
  const cpu = distribution(frames.map(frame => frame.cpuMs));
  const ai = distribution(frames.map(frame => frame.aiMs));
  const aiLogic = distribution(frames.map(frame => frame.aiLogicMs ?? 0));
  const motion = distribution(frames.map(frame => frame.motionMs ?? 0));
  const instances = distribution(frames.map(frame => frame.instancesMs ?? 0));
  const player = distribution(frames.map(frame => frame.playerMs ?? 0));
  const doors = distribution(frames.map(frame => frame.doorsMs ?? 0));
  const effects = distribution(frames.map(frame => frame.effectsMs ?? 0));
  const hud = distribution(frames.map(frame => frame.hudMs ?? 0));
  const sensing = distribution(frames.map(frame => frame.sensingMs ?? 0));
  const cover = distribution(frames.map(frame => frame.coverMs ?? 0));
  const path = distribution(frames.map(frame => frame.pathMs ?? 0));
  const steps = distribution(frames.map(frame => frame.simulationSteps ?? 0));
  const corpsePresentation = distribution(frames.map(frame => frame.corpsePresentationMs ?? 0));
  const render = distribution(frames.map(frame => frame.renderMs));
  const worstRenderFrames = [...frames].sort((a, b) => b.renderMs - a.renderMs).slice(0, 5).map(frame => ({
    serial: frame.serial, simulationTime: frame.simulationTime, intervalMs: frame.intervalMs,
    cpuMs: frame.cpuMs, renderMs: frame.renderMs, enemyAlive: frame.enemyAlive,
    friendlyAlive: frame.friendlyAlive, corpses: frame.corpses, pendingCorpses: frame.pendingCorpses,
    corpsePresentationMs: frame.corpsePresentationMs, effects: frame.effects, shells: frame.shells,
    drawCalls: frame.drawCalls, triangles: frame.triangles, shaderPrograms: frame.shaderPrograms,
    resources: frame.resources, qualityLevel: frame.qualityLevel, convoy: frame.mountainAmbush,
    newDrawPresentations: frame.newDrawPresentations,
  }));
  const enemyPeak = Math.max(...frames.map(frame => frame.enemyAlive));
  const friendlyPeak = Math.max(...frames.map(frame => frame.friendlyAlive));
  const backlogPeak = Math.max(...frames.map(frame => frame.simulationBacklogSeconds));
  const leadInBacklogFrame = leadIn.reduce((worst, frame) =>
    frame.simulationBacklogSeconds > worst.simulationBacklogSeconds ? frame : worst, leadIn[0]);
  const leadInCpuFrame = leadIn.reduce((worst, frame) => frame.cpuMs > worst.cpuMs ? frame : worst, leadIn[0]);
  const simulatedWallRatio = (result.final.time - result.sampleStart.time) / status.activeSeconds;
  const acceptance = { p95FrameMs: 34, maxBacklogSeconds: .5, endBacklogSeconds: .25,
    simulatedWallRatio: [.95, 1.05], maxOver100msRatio: .01 };
  const report = {
    measurement: `${sampleSeconds}秒真实山道伏击交火窗口；开发构建、无渲染隔离、未删除长帧`,
    acceptance, frames: frames.length,
    frameMs: frameTime,
    cpuMs: cpu,
    aiMs: ai,
    aiLogicMs: aiLogic,
    motionMs: motion,
    instancesMs: instances,
    playerMs: player,
    doorsMs: doors,
    effectsMs: effects,
    hudMs: hud,
    sensingMs: sensing,
    coverMs: cover,
    pathMs: path,
    simulationSteps: steps,
    queryDiagnostics: queryDiagnosticsDelta(result.sampleStart.queryDiagnostics,
      result.final.queryDiagnostics),
    corpsePresentationMs: corpsePresentation,
    renderMs: render,
    worstRenderFrames,
    over50ms: frames.filter(frame => frame.intervalMs > 50).length,
    over100ms: frames.filter(frame => frame.intervalMs > 100).length,
    enemyPeak, friendlyPeak,
    backlog: { start: result.sampleStart.clock.pendingSeconds,
      peak: backlogPeak, end: result.final.simulationClock.pendingSeconds },
    simulatedWallRatio,
    convoy: { stopped: result.final.mountainAmbush.stoppedTrucks,
      destroyed: result.final.mountainAmbush.destroyedTrucks,
      escaped: result.final.mountainAmbush.escapedTrucks },
    leadIn: { frames: leadIn.length,
      intervalMs: distribution(leadIn.map(frame => frame.intervalMs)),
      cpuMs: distribution(leadIn.map(frame => frame.cpuMs)),
      worstBacklog: { seconds: leadInBacklogFrame.simulationBacklogSeconds,
        simulationTime: leadInBacklogFrame.simulationTime, enemyAlive: leadInBacklogFrame.enemyAlive,
        cpuMs: leadInBacklogFrame.cpuMs, intervalMs: leadInBacklogFrame.intervalMs },
      worstCpu: { cpuMs: leadInCpuFrame.cpuMs, simulationTime: leadInCpuFrame.simulationTime,
        enemyAlive: leadInCpuFrame.enemyAlive, intervalMs: leadInCpuFrame.intervalMs,
        backlogSeconds: leadInCpuFrame.simulationBacklogSeconds } },
    drawCallsPeak: Math.max(...frames.map(frame => frame.drawCalls)),
    trianglesPeak: Math.max(...frames.map(frame => frame.triangles)),
    finalState: result.final.state,
  };

  console.log(JSON.stringify(report, null, 2));
  assert.equal(status.valid, true, JSON.stringify(status));
  assert.ok(frames.length >= 60, 'performance window must contain active rendered frames');
  assert.ok(enemyPeak >= 20, 'performance window must include a real dismounted Japanese force');
  assert.ok(enemyPeak <= 60, 'active Japanese AI must respect the mission cap');
  assert.ok(frameTime.p95 <= acceptance.p95FrameMs,
    `crowded battle P95 ${frameTime.p95.toFixed(1)}ms exceeds ${acceptance.p95FrameMs}ms`);
  assert.ok(backlogPeak <= acceptance.maxBacklogSeconds,
    `crowded battle simulation backlog reached ${backlogPeak.toFixed(2)}s`);
  assert.ok(result.final.simulationClock.pendingSeconds <= acceptance.endBacklogSeconds,
    `crowded battle retained ${result.final.simulationClock.pendingSeconds.toFixed(2)}s simulation debt`);
  assert.ok(simulatedWallRatio >= acceptance.simulatedWallRatio[0] && simulatedWallRatio <= acceptance.simulatedWallRatio[1],
    `simulation/wall ratio ${simulatedWallRatio.toFixed(3)} is outside the real-time acceptance window`);
  assert.ok(frames.filter(frame => frame.intervalMs > 100).length / frames.length <= acceptance.maxOver100msRatio,
    'too many severe long frames occurred during crowded battle');
  assert.equal(result.final.renderIsolation.mode, 'normal');
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await browser.close();
}
