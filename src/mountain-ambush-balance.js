export const MOUNTAIN_BALANCE_KEY = 'shanhai.mountain-ambush.balance.v1';
export const MOUNTAIN_BALANCE_LIMIT = 20;
export const MOUNTAIN_BALANCE_REPORT_SCHEMA = 'shanhai-mountain-ambush-balance-report';

const integer = (value, name, minimum = 0) => {
  if (!Number.isInteger(value) || value < minimum) throw new RangeError(`Mountain balance ${name} must be an integer`);
  return value;
};

export function createMountainBalanceRecord({ campaign, result, elapsed, playerAlive, playerTotal,
  playerKills, teamKills, peakActiveEnemies, recordedAt = new Date().toISOString() }) {
  if (!campaign?.outcome || !result || !Number.isFinite(elapsed) || elapsed < 0 ||
    typeof recordedAt !== 'string' || Number.isNaN(Date.parse(recordedAt)))
    throw new RangeError('Mountain balance record requires a completed mission and valid timestamp');
  integer(playerAlive, 'player survivors'); integer(playerTotal, 'player total', 1);
  integer(playerKills, 'player kills'); integer(teamKills, 'team kills'); integer(peakActiveEnemies, 'enemy peak');
  if (playerAlive > playerTotal || !['victory', 'squad-lost', 'convoy-escaped'].includes(campaign.outcome) ||
    !['S', 'A', 'B', 'C', 'D'].includes(result.grade) || !Number.isInteger(result.score) || result.score < 0)
    throw new RangeError('Mountain balance record contains an invalid outcome or score');
  return Object.freeze({ version: 1, recordedAt, outcome: campaign.outcome, elapsed: Math.round(elapsed * 10) / 10,
    escapedTrucks: integer(campaign.escapedTrucks, 'escaped trucks'),
    stoppedTrucks: integer(campaign.stoppedTrucks, 'stopped trucks'),
    destroyedTrucks: integer(campaign.destroyedTrucks, 'destroyed trucks'),
    killedAboard: integer(campaign.killedAboard, 'aboard casualties'),
    playerAlive, playerTotal, playerKills, teamKills, peakActiveEnemies,
    score: result.score, grade: result.grade });
}

export function summarizeMountainBalance(records) {
  if (!Array.isArray(records)) throw new TypeError('Mountain balance summary requires records');
  if (!records.length) return Object.freeze({ rounds: 0, victories: 0, victoryRate: 0, averageElapsed: 0,
    averageEscaped: 0, averagePlayerAlive: 0, peakActiveEnemies: 0 });
  const victories = records.filter(record => record.outcome === 'victory').length;
  const average = key => Math.round(records.reduce((sum, record) => sum + record[key], 0) / records.length * 10) / 10;
  return Object.freeze({ rounds: records.length, victories,
    victoryRate: Math.round(victories / records.length * 1000) / 10,
    averageElapsed: average('elapsed'), averageEscaped: average('escapedTrucks'),
    averagePlayerAlive: average('playerAlive'),
    peakActiveEnemies: Math.max(...records.map(record => record.peakActiveEnemies)) });
}

export function mountainBalanceProgressEvent(record) {
  if (!record || record.version !== 1 || typeof record.recordedAt !== 'string' ||
    !['victory', 'squad-lost', 'convoy-escaped'].includes(record.outcome))
    throw new TypeError('Mountain balance record cannot be migrated to campaign progress');
  return Object.freeze({ id: `mountain-ambush:${record.recordedAt}`, campaignId: 'mountain-ambush',
    result: record.outcome === 'victory' ? 'victory' : 'defeat', outcome: record.outcome,
    recordedAt: record.recordedAt, score: record.score, grade: record.grade, elapsed: record.elapsed,
    details: Object.freeze({ escapedTrucks: record.escapedTrucks, stoppedTrucks: record.stoppedTrucks,
      destroyedTrucks: record.destroyedTrucks, killedAboard: record.killedAboard,
      playerAlive: record.playerAlive, playerTotal: record.playerTotal, playerKills: record.playerKills }) });
}

export function createMountainBalanceReport(records, { exportedAt = new Date().toISOString(), build = null } = {}) {
  if (!Array.isArray(records) || typeof exportedAt !== 'string' || Number.isNaN(Date.parse(exportedAt)))
    throw new RangeError('Mountain balance report requires records and a valid export timestamp');
  const clean = records.map(record => createMountainBalanceRecord({
    campaign: { outcome: record.outcome, escapedTrucks: record.escapedTrucks,
      stoppedTrucks: record.stoppedTrucks, destroyedTrucks: record.destroyedTrucks, killedAboard: record.killedAboard },
    result: { score: record.score, grade: record.grade }, elapsed: record.elapsed,
    playerAlive: record.playerAlive, playerTotal: record.playerTotal, playerKills: record.playerKills,
    teamKills: record.teamKills, peakActiveEnemies: record.peakActiveEnemies, recordedAt: record.recordedAt,
  }));
  const safeBuild = build && typeof build === 'object' ? {
    commit: typeof build.commit === 'string' ? build.commit : null,
    dirty: Boolean(build.dirty), builtAt: typeof build.builtAt === 'string' ? build.builtAt : null,
    development: Boolean(build.development),
  } : null;
  return Object.freeze({ schema: MOUNTAIN_BALANCE_REPORT_SCHEMA, version: 1,
    campaign: 'mountain-ambush', exportedAt: new Date(exportedAt).toISOString(), build: safeBuild,
    summary: summarizeMountainBalance(clean), records: clean.map(record => ({ ...record })) });
}

export function createMountainBalanceStore({ storage = () => globalThis.localStorage } = {}) {
  let records = [];
  try {
    const saved = storage()?.getItem(MOUNTAIN_BALANCE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.version === 1 && Array.isArray(parsed.records)) records = parsed.records.slice(-MOUNTAIN_BALANCE_LIMIT);
    }
  } catch (error) { console.warn('山道伏击平衡记录不可读取：', error.message); }
  const persist = () => {
    try { storage()?.setItem(MOUNTAIN_BALANCE_KEY, JSON.stringify({ version: 1, records })); }
    catch (error) { console.warn('山道伏击平衡记录不可保存：', error.message); }
  };
  return {
    append(record) {
      if (!record || record.version !== 1 || !record.outcome) throw new TypeError('Invalid mountain balance record');
      records = [...records, { ...record }].slice(-MOUNTAIN_BALANCE_LIMIT); persist();
      return this.snapshot;
    },
    clear() { records = []; persist(); },
    get snapshot() { return { records: records.map(record => ({ ...record })), summary: summarizeMountainBalance(records) }; },
  };
}
