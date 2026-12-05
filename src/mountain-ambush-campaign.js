export const MOUNTAIN_AMBUSH_RULES = Object.freeze({ trucks: 6, passengersPerTruck: 20,
  batchSize: 5, allowedEscapes: 3, batchInterval: 1.15, maxActiveEnemies: 60,
  friendlyAIMortarRounds: 3 });

export function createMountainAmbushCampaign() {
  return { stage: 'waiting', outcome: null, elapsed: 0, triggerShotId: null, batchCursor: 0,
    escapedTrucks: 0, stoppedTrucks: 0, destroyedTrucks: 0, killedAboard: 0,
    dismountCalloutShown: false, warnings: [],
    trucks: Array.from({ length: MOUNTAIN_AMBUSH_RULES.trucks }, (_, index) => ({
      id: `mountain-truck-${index + 1}`, index, result: null, passengers: MOUNTAIN_AMBUSH_RULES.passengersPerTruck,
      deployed: 0, killedAboard: 0, nextBatchAt: Infinity,
    })) };
}

export function observeMountainAmbushShots(campaign, shots) {
  if (campaign.outcome || campaign.stage !== 'waiting') return false;
  const shot = shots.find(event => event?.type === 'shot' && event.source?.credit === 'player');
  if (!shot) return false;
  campaign.triggerShotId = shot.id ?? `${shot.time ?? campaign.elapsed}:player`;
  campaign.stage = 'ambush';
  return true;
}

export function registerMountainTruckStopped(campaign, index, now = campaign.elapsed) {
  const truck = campaign.trucks[index];
  if (campaign.outcome || !truck || truck.result) return false;
  truck.result = 'stopped'; truck.nextBatchAt = now;
  campaign.stoppedTrucks++;
  return true;
}

export function registerMountainTruckEscaped(campaign, index) {
  const truck = campaign.trucks[index];
  if (campaign.outcome || !truck || truck.result) return false;
  truck.result = 'escaped'; campaign.escapedTrucks++;
  if (campaign.escapedTrucks === MOUNTAIN_AMBUSH_RULES.allowedEscapes)
    campaign.warnings.push('再有一辆军车逃出，任务将失败');
  if (campaign.escapedTrucks > MOUNTAIN_AMBUSH_RULES.allowedEscapes) {
    campaign.outcome = 'convoy-escaped'; campaign.stage = 'defeat';
  }
  return true;
}

export function registerMountainTruckDestroyed(campaign, index) {
  const truck = campaign.trucks[index];
  if (campaign.outcome || !truck || ['destroyed', 'escaped'].includes(truck.result)) return false;
  truck.killedAboard = Math.max(0, truck.passengers - truck.deployed);
  campaign.killedAboard += truck.killedAboard;
  truck.result = 'destroyed'; truck.nextBatchAt = Infinity;
  campaign.destroyedTrucks++;
  return true;
}

export function takeMountainPassengerBatches(campaign, now = campaign.elapsed,
  { activeEnemies = 0, maxActiveEnemies = Infinity } = {}) {
  if (!Number.isInteger(activeEnemies) || activeEnemies < 0 ||
    !(maxActiveEnemies === Infinity || Number.isInteger(maxActiveEnemies) && maxActiveEnemies >= 0))
    throw new RangeError('Mountain passenger budget requires non-negative integer counts');
  if (campaign.outcome) return [];
  const batches = [];
  let capacity = maxActiveEnemies - activeEnemies;
  const startCursor = campaign.batchCursor;
  let lastReleased = null;
  for (let offset = 0; offset < campaign.trucks.length; offset++) {
    const index = (startCursor + offset) % campaign.trucks.length;
    const truck = campaign.trucks[index];
    if (truck.result !== 'stopped' || truck.deployed >= truck.passengers || now + 1e-8 < truck.nextBatchAt) continue;
    const count = Math.min(MOUNTAIN_AMBUSH_RULES.batchSize, truck.passengers - truck.deployed);
    if (capacity < count) continue;
    const batch = truck.deployed / MOUNTAIN_AMBUSH_RULES.batchSize;
    truck.deployed += count; truck.nextBatchAt = now + MOUNTAIN_AMBUSH_RULES.batchInterval;
    batches.push({ truckIndex: truck.index, batchIndex: batch, count });
    capacity -= count;
    lastReleased = index;
  }
  if (lastReleased !== null) campaign.batchCursor = (lastReleased + 1) % campaign.trucks.length;
  return batches;
}

export function advanceMountainAmbushCampaign(campaign, dt, { playerSquadAlive = true, remainingEnemies = 0 } = {}) {
  if (!Number.isFinite(dt) || dt < 0 || !Number.isInteger(remainingEnemies) || remainingEnemies < 0)
    throw new RangeError('Invalid mountain ambush mission step');
  if (campaign.outcome) return campaign.outcome;
  campaign.elapsed += dt;
  if (!playerSquadAlive) { campaign.outcome = 'squad-lost'; campaign.stage = 'defeat'; return campaign.outcome; }
  const resolved = campaign.trucks.every(truck => truck.result);
  if (resolved && campaign.stage === 'ambush') campaign.stage = 'resolution';
  const deployedAllStopped = campaign.trucks.every(truck => truck.result !== 'stopped' || truck.deployed === truck.passengers);
  if (resolved && deployedAllStopped && remainingEnemies === 0) {
    campaign.outcome = 'victory'; campaign.stage = 'victory';
  }
  return campaign.outcome;
}

export function mountainAmbushResult(campaign, { elapsed, playerAlive, playerTotal, playerKills = 0 } = {}) {
  if (!campaign || !Number.isFinite(elapsed) || elapsed < 0 ||
    ![playerAlive, playerTotal, playerKills].every(Number.isInteger) || playerTotal <= 0 ||
    playerAlive < 0 || playerAlive > playerTotal || playerKills < 0)
    throw new RangeError('Mountain ambush result requires a completed mission and finite battle totals');
  if (!campaign.outcome) return null;
  if (campaign.outcome !== 'victory') return Object.freeze({ score: 0, grade: 'D', victory: false });
  const score = Math.max(0, Math.round(1000 - campaign.escapedTrucks * 180 + campaign.destroyedTrucks * 80 +
    campaign.stoppedTrucks * 25 + Math.min(120, campaign.killedAboard) * 2 + playerAlive * 12 +
    Math.min(80, playerKills) * 3 - Math.min(300, elapsed * .5)));
  const grade = score >= 1250 ? 'S' : score >= 1050 ? 'A' : score >= 850 ? 'B' : score >= 650 ? 'C' : 'D';
  return Object.freeze({ score, grade, victory: true });
}

