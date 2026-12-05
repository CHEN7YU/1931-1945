import { MOUNTAIN_AMBUSH_POSITIONS, mountainGroundHeight } from './mountain-ambush-layout.js';

export function mountainAmbushRoster(playerType = 'infantry') {
  if (playerType !== 'infantry') throw new RangeError('山道伏击测试关仅可选择步兵');
  const friendly = Array.from({ length: 6 }, (_, index) => ({ id: `mountain-friendly-${index}`,
    campaign: 'mountain-ambush', team: 'friendly', index, type: 'infantry', memberCount: 11,
    player: index === 0, members: [], generation: 0, respawnAt: null,
    spawnId: `mountain-friendly-${index}` }));
  const enemy = Array.from({ length: 24 }, (_, index) => ({ id: `mountain-enemy-${index}`,
    campaign: 'mountain-ambush', team: 'enemy', index, type: 'infantry', memberCount: 5,
    player: false, members: [], generation: 0, respawnAt: null, active: false,
    truckIndex: Math.floor(index / 4), batchIndex: index % 4, spawnId: `mountain-enemy-${index}` }));
  return [...friendly, ...enemy];
}

export function mountainAmbushSpawns() {
  const friendly = [MOUNTAIN_AMBUSH_POSITIONS.player, MOUNTAIN_AMBUSH_POSITIONS.north,
    MOUNTAIN_AMBUSH_POSITIONS.northWest, MOUNTAIN_AMBUSH_POSITIONS.southWest,
    MOUNTAIN_AMBUSH_POSITIONS.southCenter, MOUNTAIN_AMBUSH_POSITIONS.southEast];
  return [
    ...friendly.map((point, index) => ({ id: `mountain-friendly-${index}`,
      name: index === 0 ? '①号高地 · 玩家小队' : `${index <= 2 ? '北侧' : '南侧'}伏击阵地${index <= 2 ? index : index - 2}`,
      team: 'friendly', kind: 'base', x: point.x, z: point.z,
      altitude: mountainGroundHeight(point.x, point.z), permanent: true,
      allowNearbyEnemies: true, aiOnly: index !== 0 })),
    ...Array.from({ length: 24 }, (_, index) => ({ id: `mountain-enemy-${index}`,
      name: `第${Math.floor(index / 4) + 1}车第${index % 4 + 1}批下车点`, team: 'enemy', kind: 'base',
      x: MOUNTAIN_AMBUSH_POSITIONS.entrance.x, z: MOUNTAIN_AMBUSH_POSITIONS.entrance.z,
      altitude: 0, permanent: true, allowNearbyEnemies: true, aiOnly: true })),
  ];
}

export function mountainAmbushObjectives() {
  const point = MOUNTAIN_AMBUSH_POSITIONS.exit;
  return [{ id: '截', name: '西侧出口控制线', x: point.x, z: point.z, radius: 8,
    owner: 'friendly', control: 1, progress: 1, enemyProgress: 0, captured: true,
    status: 'friendly', capturePoint: false }];
}

