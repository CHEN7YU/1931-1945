export class SpatialGrid {
  constructor(size = 8) {
    this.size = size;
    this.cells = new Map();
  }
  clear() { this.cells.clear(); }
  insert(item, x, z) {
    const ix = Math.floor(x / this.size), iz = Math.floor(z / this.size);
    let row = this.cells.get(iz);
    if (!row) { row = new Map(); this.cells.set(iz, row); }
    let cell = row.get(ix);
    if (!cell) { cell = []; row.set(ix, cell); }
    cell.push(item);
  }
  rebuild(items, position = item => item.position || item.model.position) {
    this.clear();
    for (const item of items) if (item.health > 0) {
      const p = position(item);
      this.insert(item, p.x, p.z);
    }
  }
  near(x, z, radius) {
    const result = [];
    const minX = Math.floor((x - radius) / this.size), maxX = Math.floor((x + radius) / this.size);
    const minZ = Math.floor((z - radius) / this.size), maxZ = Math.floor((z + radius) / this.size);
    for (let iz = minZ; iz <= maxZ; iz++) {
      const row = this.cells.get(iz);
      if (!row) continue;
      for (let ix = minX; ix <= maxX; ix++) {
        const cell = row.get(ix);
        if (cell) result.push(...cell);
      }
    }
    return result;
  }
}

export function obstacleLookup(obstacles, radius = .46, size = 8) {
  const cells = new Map(), empty = [];
  let indexed = new Map(), nextIndexed = new Map(), sourceOrder = [], nextOrder = [];
  const swapIndex = () => {
    const previousIndex = indexed;
    indexed = nextIndexed;
    nextIndexed = previousIndex;
    nextIndexed.clear();
    const previousOrder = sourceOrder;
    sourceOrder = nextOrder;
    nextOrder = previousOrder;
    nextOrder.length = 0;
  };
  const cellKey = (x, z) => `${z}:${x}`;
  const add = (obstacle, record, count = record.count) => {
    for (let z = record.minZ; z <= record.maxZ; z++) {
      let row = cells.get(z);
      if (!row) { row = new Map(); cells.set(z, row); }
      for (let x = record.minX; x <= record.maxX; x++) {
        let cell = row.get(x);
        if (!cell) { cell = []; row.set(x, cell); }
        for (let i = 0; i < count; i++) cell.push(obstacle);
      }
    }
  };
  const remove = (obstacle, record) => {
    for (let z = record.minZ; z <= record.maxZ; z++) {
      const row = cells.get(z);
      for (let x = record.minX; x <= record.maxX; x++) {
        const cell = row?.get(x);
        for (let count = 0; count < record.count; count++) {
          const index = cell?.indexOf(obstacle) ?? -1;
          if (index >= 0) cell.splice(index, 1);
        }
        if (cell && !cell.length) row.delete(x);
      }
      if (row && !row.size) cells.delete(z);
    }
  };
  const readSource = () => {
    nextIndexed.clear();
    nextOrder.length = 0;
    for (const obstacle of obstacles) {
      nextOrder.push(obstacle);
      let record = nextIndexed.get(obstacle);
      if (record) {
        if (record === indexed.get(obstacle)) {
          record = { minX: record.minX, maxX: record.maxX, minZ: record.minZ,
            maxZ: record.maxZ, count: record.count + 1 };
          nextIndexed.set(obstacle, record);
        } else record.count++;
      } else {
        const minX = Math.floor((obstacle.minX - radius) / size);
        const maxX = Math.floor((obstacle.maxX + radius) / size);
        const minZ = Math.floor((obstacle.minZ - radius) / size);
        const maxZ = Math.floor((obstacle.maxZ + radius) / size);
        const previous = indexed.get(obstacle);
        nextIndexed.set(obstacle, previous && previous.count === 1 && previous.minX === minX && previous.maxX === maxX &&
          previous.minZ === minZ && previous.maxZ === maxZ ? previous
          : { minX, maxX, minZ, maxZ, count: 1 });
      }
    }
    return nextIndexed;
  };
  const rebuildAll = next => {
    cells.clear();
    for (const obstacle of obstacles) add(obstacle, next.get(obstacle), 1);
    swapIndex();
  };
  const rebuild = () => {
    const next = readSource();
    if (nextOrder.length !== next.size) { rebuildAll(next); return; }
    let orderChanged = false, previousIndex = 0;
    for (const obstacle of obstacles) if (indexed.has(obstacle)) {
      while (previousIndex < sourceOrder.length && !next.has(sourceOrder[previousIndex])) previousIndex++;
      if (sourceOrder[previousIndex++] !== obstacle) { orderChanged = true; break; }
    }
    if (orderChanged) { rebuildAll(next); return; }
    let changed = null;
    const markChanged = (obstacle, previous, current) => {
      changed ??= new Map();
      changed.set(obstacle, { previous, current });
    };
    for (const [obstacle, previous] of indexed) {
      const current = next.get(obstacle);
      if (!current || previous.count !== current.count ||
        previous.minX !== current.minX || previous.maxX !== current.maxX ||
        previous.minZ !== current.minZ || previous.maxZ !== current.maxZ)
        markChanged(obstacle, previous, current);
    }
    for (const [obstacle, current] of next) if (!indexed.has(obstacle))
      markChanged(obstacle, null, current);
    if (!changed) return;
    const dirty = new Set();
    for (const { previous, current } of changed.values()) for (const record of [previous, current]) {
      if (!record) continue;
      for (let z = record.minZ; z <= record.maxZ; z++)
        for (let x = record.minX; x <= record.maxX; x++) dirty.add(cellKey(x, z));
    }
    if (dirty.size > Math.max(256, cells.size * .2)) { rebuildAll(next); return; }
    const order = new Map();
    obstacles.forEach((obstacle, index) => { if (!order.has(obstacle)) order.set(obstacle, index); });
    for (const [obstacle, { previous }] of changed) if (previous) remove(obstacle, previous);
    for (const [obstacle, { current }] of changed) if (current) add(obstacle, current);
    for (const key of dirty) {
      const [z, x] = key.split(':').map(Number), cell = cells.get(z)?.get(x);
      if (cell?.length > 1) cell.sort((a, b) => order.get(a) - order.get(b));
    }
    swapIndex();
  };
  readSource();
  rebuildAll(nextIndexed);
  return { rebuild, at: (x, z) => cells.get(Math.floor(z / size))?.get(Math.floor(x / size)) || empty };
}
// ---模块结束---
