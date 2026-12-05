export const CAMPAIGN_PROGRESS_KEY = 'shanhai.campaign-progress.v1';
export const CAMPAIGN_PROGRESS_SCHEMA = 'shanhai-campaign-progress';
export const CAMPAIGN_PROGRESS_LIMIT = 200;

const outcomes = new Set(['victory', 'defeat', 'draw']);
const gradeRank = Object.freeze({ S: 5, A: 4, B: 3, C: 2, D: 1 });
const copy = value => JSON.parse(JSON.stringify(value));

function finite(value, name, minimum = 0) {
  if (!Number.isFinite(value) || value < minimum) throw new RangeError(`Campaign progress ${name} is invalid`);
  return value;
}

function details(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Campaign progress details must be an object');
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(key) || !['string', 'number', 'boolean'].includes(typeof item) ||
      typeof item === 'number' && !Number.isFinite(item)) throw new TypeError('Campaign progress details must be finite scalar values');
    clean[key] = item;
  }
  return clean;
}

export function validateCampaignProgressEvent(value) {
  if (!value || typeof value !== 'object' ||
    typeof value.id !== 'string' || !/^[a-zA-Z0-9:_.-]{1,160}$/.test(value.id) ||
    typeof value.campaignId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(value.campaignId) ||
    !outcomes.has(value.result) || typeof value.outcome !== 'string' || !/^[a-z0-9-]{1,80}$/.test(value.outcome) ||
    typeof value.recordedAt !== 'string' || Number.isNaN(Date.parse(value.recordedAt)))
    throw new RangeError('Campaign progress event identity or outcome is invalid');
  const score = Math.round(finite(value.score, 'score'));
  const elapsed = Math.round(finite(value.elapsed, 'elapsed') * 10) / 10;
  const grade = value.grade ?? null;
  if (grade !== null && !Object.hasOwn(gradeRank, grade)) throw new RangeError('Campaign progress grade is invalid');
  return Object.freeze({ id: value.id, campaignId: value.campaignId, result: value.result, outcome: value.outcome,
    recordedAt: new Date(value.recordedAt).toISOString(), score, grade, elapsed, details: Object.freeze(details(value.details)) });
}

function better(left, right) {
  if (!right) return true;
  if (left.score !== right.score) return left.score > right.score;
  const leftGrade = gradeRank[left.grade] ?? 0, rightGrade = gradeRank[right.grade] ?? 0;
  if (leftGrade !== rightGrade) return leftGrade > rightGrade;
  if (left.elapsed !== right.elapsed) return left.elapsed < right.elapsed;
  return left.recordedAt < right.recordedAt;
}

export function summarizeCampaignProgress(events) {
  if (!Array.isArray(events)) throw new TypeError('Campaign progress summary requires events');
  const campaigns = {};
  for (const source of events) {
    const event = validateCampaignProgressEvent(source);
    const progress = campaigns[event.campaignId] ??= { campaignId: event.campaignId, attempts: 0, victories: 0,
      completed: false, best: null, last: null };
    progress.attempts++;
    if (event.result === 'victory') {
      progress.victories++; progress.completed = true;
      if (better(event, progress.best)) progress.best = copy(event);
    }
    if (!progress.last || event.recordedAt > progress.last.recordedAt) progress.last = copy(event);
  }
  return Object.fromEntries(Object.entries(campaigns).map(([id, progress]) => [id, Object.freeze({ ...progress,
    best: progress.best && Object.freeze(progress.best), last: progress.last && Object.freeze(progress.last) })]));
}

function accountPayload(events) {
  return Object.freeze({ schema: CAMPAIGN_PROGRESS_SCHEMA, version: 1, events: events.map(copy) });
}

export function createCampaignProgressStore({ storage = () => globalThis.localStorage, warn = console.warn } = {}) {
  let events = [], revision = 0;
  const report = (message, error) => warn(`${message}：${error.message}`);
  try {
    const saved = storage()?.getItem(CAMPAIGN_PROGRESS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.schema !== CAMPAIGN_PROGRESS_SCHEMA || parsed.version !== 1 || !Array.isArray(parsed.events))
        throw new RangeError('不支持的战役进度版本');
      events = parsed.events.map(validateCampaignProgressEvent).slice(-CAMPAIGN_PROGRESS_LIMIT);
      revision = Number.isInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0;
    }
  } catch (error) { report('战役进度无法读取，已保留当前页游戏功能', error); }

  const persist = () => {
    try { storage()?.setItem(CAMPAIGN_PROGRESS_KEY, JSON.stringify({
      schema: CAMPAIGN_PROGRESS_SCHEMA, version: 1, revision, events,
    })); } catch (error) { report('战役进度无法保存', error); }
  };
  const mergeEvents = incoming => {
    const byId = new Map(events.map(event => [event.id, event]));
    let changed = false;
    for (const source of incoming) {
      const event = validateCampaignProgressEvent(source), current = byId.get(event.id);
      if (current && JSON.stringify(current) !== JSON.stringify(event))
        throw new Error(`Campaign progress event identity conflict: ${event.id}`);
      if (!current) { byId.set(event.id, event); changed = true; }
    }
    if (changed) {
      events = [...byId.values()].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
        .slice(-CAMPAIGN_PROGRESS_LIMIT);
      revision++; persist();
    }
    return changed;
  };
  return {
    record(event) { mergeEvents([event]); return this.snapshot; },
    merge(payload) {
      if (payload?.schema !== CAMPAIGN_PROGRESS_SCHEMA || payload.version !== 1 || !Array.isArray(payload.events))
        throw new RangeError('Unsupported campaign progress account payload');
      mergeEvents(payload.events); return this.snapshot;
    },
    clear() { events = []; revision++; persist(); return this.snapshot; },
    get exportPayload() { return accountPayload(events); },
    get snapshot() { return Object.freeze({ version: 1, revision, events: events.map(copy),
      campaigns: Object.freeze(summarizeCampaignProgress(events)) }); },
  };
}
