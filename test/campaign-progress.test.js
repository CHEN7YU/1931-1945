import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMPAIGN_PROGRESS_KEY, CAMPAIGN_PROGRESS_SCHEMA, createCampaignProgressStore,
  summarizeCampaignProgress, validateCampaignProgressEvent } from '../src/campaign-progress.js';

const event = (id, values = {}) => ({ id, campaignId: 'mountain-ambush', result: 'victory', outcome: 'victory',
  recordedAt: '2026-12-05T12:00:00.000Z', score: 1000, grade: 'A', elapsed: 180,
  details: { escapedTrucks: 1, playerAlive: 8 }, ...values });

test('campaign progress validates compact account-safe result events', () => {
  assert.deepEqual(validateCampaignProgressEvent(event('mountain:1')), event('mountain:1'));
  assert.throws(() => validateCampaignProgressEvent(event('bad id')));
  assert.throws(() => validateCampaignProgressEvent(event('x', { score: NaN })));
  assert.throws(() => validateCampaignProgressEvent(event('x', { details: { nested: {} } })));
});

test('progress saves attempts, completion, best score and fastest equal score without duplicate results', () => {
  let saved = null;
  const storage = () => ({ getItem: key => (assert.equal(key, CAMPAIGN_PROGRESS_KEY), saved),
    setItem: (key, value) => { assert.equal(key, CAMPAIGN_PROGRESS_KEY); saved = value; } });
  const store = createCampaignProgressStore({ storage });
  store.record(event('loss', { result: 'defeat', outcome: 'squad-lost', score: 0, grade: 'D' }));
  store.record(event('win-slow', { recordedAt: '2026-12-05T12:01:00Z' }));
  store.record(event('win-fast', { recordedAt: '2026-12-05T12:02:00Z', elapsed: 160 }));
  store.record(event('win-fast', { recordedAt: '2026-12-05T12:02:00Z', elapsed: 160 }));
  const progress = store.snapshot.campaigns['mountain-ambush'];
  assert.equal(progress.attempts, 3); assert.equal(progress.victories, 2); assert.equal(progress.completed, true);
  assert.equal(progress.best.id, 'win-fast'); assert.equal(progress.last.id, 'win-fast');
  assert.equal(createCampaignProgressStore({ storage }).snapshot.campaigns['mountain-ambush'].attempts, 3);
});

test('account payloads merge by stable event identity and reject conflicting copies', () => {
  const left = createCampaignProgressStore({ storage: () => null }), right = createCampaignProgressStore({ storage: () => null });
  left.record(event('shared')); right.record(event('shared')); right.record(event('remote', {
    campaignId: 'nanjing', result: 'defeat', outcome: 'gate-overrun', score: 0, grade: null }));
  left.merge(right.exportPayload);
  assert.equal(left.snapshot.events.length, 2);
  assert.equal(left.snapshot.campaigns.nanjing.attempts, 1);
  assert.deepEqual(left.exportPayload, { schema: CAMPAIGN_PROGRESS_SCHEMA, version: 1, events: left.snapshot.events });
  assert.throws(() => left.merge({ ...right.exportPayload, events: [event('shared', { score: 999 })] }), /identity conflict/);
});

test('summaries remain empty for a new profile and corrupt local data fails soft', () => {
  assert.deepEqual(summarizeCampaignProgress([]), {});
  const warnings = [], store = createCampaignProgressStore({
    storage: () => ({ getItem: () => '{broken', setItem() {} }), warn: warning => warnings.push(warning),
  });
  assert.deepEqual(store.snapshot.campaigns, {}); assert.equal(warnings.length, 1);
});
