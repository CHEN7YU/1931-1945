import test from 'node:test';
import assert from 'node:assert/strict';
import { createMountainBalanceRecord, createMountainBalanceReport, createMountainBalanceStore, summarizeMountainBalance,
  mountainBalanceProgressEvent, MOUNTAIN_BALANCE_KEY, MOUNTAIN_BALANCE_LIMIT,
  MOUNTAIN_BALANCE_REPORT_SCHEMA } from '../src/mountain-ambush-balance.js';

const record = (outcome = 'victory', values = {}) => createMountainBalanceRecord({
  campaign: { outcome, escapedTrucks: 1, stoppedTrucks: 4, destroyedTrucks: 3, killedAboard: 20 },
  result: { score: outcome === 'victory' ? 1100 : 0, grade: outcome === 'victory' ? 'A' : 'D' },
  elapsed: 240, playerAlive: 8, playerTotal: 11, playerKills: 16, teamKills: 50, peakActiveEnemies: 55,
  recordedAt: '2026-12-05T12:00:00.000Z', ...values,
});

test('completed rounds produce compact deterministic balancing records', () => {
  assert.deepEqual(record(), { version: 1, recordedAt: '2026-12-05T12:00:00.000Z', outcome: 'victory',
    elapsed: 240, escapedTrucks: 1, stoppedTrucks: 4, destroyedTrucks: 3, killedAboard: 20,
    playerAlive: 8, playerTotal: 11, playerKills: 16, teamKills: 50, peakActiveEnemies: 55,
    score: 1100, grade: 'A' });
  assert.throws(() => record('victory', { elapsed: NaN }), /completed mission/);
  assert.throws(() => record('fake'), /invalid outcome/);
});

test('local balance history is bounded and exposes the ten-round tuning summary', () => {
  let saved = null;
  const storage = () => ({ getItem: key => (assert.equal(key, MOUNTAIN_BALANCE_KEY), saved),
    setItem: (key, value) => { assert.equal(key, MOUNTAIN_BALANCE_KEY); saved = value; } });
  const store = createMountainBalanceStore({ storage });
  for (let index = 0; index < MOUNTAIN_BALANCE_LIMIT + 3; index++)
    store.append(record(index % 2 ? 'convoy-escaped' : 'victory', { recordedAt: new Date(1796460000000 + index * 1000).toISOString() }));
  assert.equal(store.snapshot.records.length, MOUNTAIN_BALANCE_LIMIT);
  assert.equal(store.snapshot.summary.rounds, MOUNTAIN_BALANCE_LIMIT);
  assert.equal(store.snapshot.summary.victoryRate, 50);
  assert.equal(createMountainBalanceStore({ storage }).snapshot.records.length, MOUNTAIN_BALANCE_LIMIT);
  store.clear(); assert.equal(store.snapshot.summary.rounds, 0);
  assert.deepEqual(summarizeMountainBalance([]), { rounds: 0, victories: 0, victoryRate: 0,
    averageElapsed: 0, averageEscaped: 0, averagePlayerAlive: 0, peakActiveEnemies: 0 });
});

test('balance history has a stable migration event for normal campaign progress', () => {
  assert.deepEqual(mountainBalanceProgressEvent(record()), {
    id: 'mountain-ambush:2026-12-05T12:00:00.000Z', campaignId: 'mountain-ambush', result: 'victory',
    outcome: 'victory', recordedAt: '2026-12-05T12:00:00.000Z', score: 1100, grade: 'A', elapsed: 240,
    details: { escapedTrucks: 1, stoppedTrucks: 4, destroyedTrucks: 3, killedAboard: 20,
      playerAlive: 8, playerTotal: 11, playerKills: 16 },
  });
  assert.equal(mountainBalanceProgressEvent(record('squad-lost')).result, 'defeat');
});

test('human playtest export contains reviewed balancing fields without player identity', () => {
  const report = createMountainBalanceReport([record()], { exportedAt: '2026-12-05T13:00:00Z',
    build: { commit: 'abc123', dirty: true, builtAt: '2026-12-05T12:30:00Z', development: true,
      nickname: 'must-not-export' } });
  assert.equal(report.schema, MOUNTAIN_BALANCE_REPORT_SCHEMA); assert.equal(report.version, 1);
  assert.equal(report.campaign, 'mountain-ambush'); assert.equal(report.summary.rounds, 1);
  assert.equal(report.records[0].escapedTrucks, 1); assert.equal(report.records[0].peakActiveEnemies, 55);
  assert.equal(report.build.commit, 'abc123'); assert.equal('nickname' in report.build, false);
  assert.equal(JSON.stringify(report).includes('must-not-export'), false);
  assert.throws(() => createMountainBalanceReport([], { exportedAt: 'invalid' }), /report/);
});
