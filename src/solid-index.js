import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';

export function accelerateCollisionMesh(object) {
  if (!object.isMesh || object.isSkinnedMesh || object.isInstancedMesh ||
    object.morphTargetInfluences?.length || object.userData.doorId || object.userData.doorIds ||
    object.geometry?.attributes.position?.usage === THREE.DynamicDrawUsage ||
    ![THREE.Mesh.prototype.raycast, acceleratedRaycast].includes(object.raycast)) return false;
  const geometry = object.geometry;
  const triangles = (geometry.index?.count ?? geometry.attributes.position.count) / 3;
  if (triangles < 256) return false;
  if (!geometry.boundsTree) {
    // Keep original vertices, triangle order and material groups for impact attribution.
    geometry.boundsTree = new MeshBVH(geometry, { indirect: true, targetLeafSize: 8 });
    geometry.addEventListener('dispose', () => { delete geometry.boundsTree; });
  }
  object.raycast = acceleratedRaycast;
  return true;
}

export function createSolidIndex(solids, size = 8) {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Solid index cell size must be positive and finite');
  const cells = new Map(), global = [], dynamic = [], ray = new THREE.Ray(), point = new THREE.Vector3();
  const entries = new Map();
  let rayQueryId = 0;
  const acceleration = { meshes: 0, triangles: 0 };
  const addStatic = object => {
    object.updateWorldMatrix(true, false);
    const accelerated = accelerateCollisionMesh(object);
    const triangles = accelerated ? (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3 : 0;
    if (accelerated) {
      acceleration.meshes++;
      acceleration.triangles += triangles;
    }
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    const bounds = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
    const entry = { object, bounds, keys: [], accelerated, triangles, lastRayQuery: 0 };
    entries.set(object, entry);
    const minX = Math.floor(bounds.min.x / size), maxX = Math.floor(bounds.max.x / size);
    const minZ = Math.floor(bounds.min.z / size), maxZ = Math.floor(bounds.max.z / size);
    if ((maxX - minX + 1) * (maxZ - minZ + 1) > 256) { global.push(entry); return; }
    for (let z = minZ; z <= maxZ; z++) {
      let row = cells.get(z);
      if (!row) { row = new Map(); cells.set(z, row); }
      for (let x = minX; x <= maxX; x++) {
        entry.keys.push([x, z]);
        let bucket = row.get(x);
        if (!bucket) { bucket = []; row.set(x, bucket); }
        bucket.push(entry);
      }
    }
  };
  for (const object of solids) {
    if (object.isInstancedMesh || object.userData.dynamicCollision) {
      object.updateWorldMatrix(true, false); dynamic.push(object);
    } else addStatic(object);
  }
  return {
    get acceleration() { return Object.freeze({ ...acceleration }); },
    synchronize(solids) {
      const present = new Set(solids);
      for (const [object, entry] of entries) if (!present.has(object)) {
        if (entry.keys.length) for (const [x, z] of entry.keys) {
          const row = cells.get(z), bucket = row.get(x), index = bucket.indexOf(entry);
          if (index >= 0) bucket.splice(index, 1);
          if (!bucket.length) row.delete(x);
          if (!row.size) cells.delete(z);
        } else global.splice(global.indexOf(entry), 1);
        if (entry.accelerated) { acceleration.meshes--; acceleration.triangles -= entry.triangles; }
        entries.delete(object);
      }
      for (let i = dynamic.length - 1; i >= 0; i--) if (!present.has(dynamic[i])) dynamic.splice(i, 1);
      for (const object of solids) if (!entries.has(object) && !dynamic.includes(object)) {
        if (object.isInstancedMesh || object.userData.dynamicCollision) {
          object.updateWorldMatrix(true, false); dynamic.push(object);
        } else addStatic(object);
      }
    },
    addDynamic(object) {
      if (!object?.isMesh || dynamic.includes(object)) throw new Error('Dynamic collision registration requires a new mesh');
      object.updateWorldMatrix(true, false);
      accelerateCollisionMesh(object);
      dynamic.push(object);
    },
    removeDynamic(object) {
      const index = dynamic.indexOf(object);
      if (index < 0) throw new Error('Dynamic collision mesh is not registered');
      dynamic.splice(index, 1);
    },
    sweptCandidates(from, to, radius) {
      if (![from?.x, from?.y, from?.z, to?.x, to?.y, to?.z, radius].every(Number.isFinite) || radius < 0)
        throw new RangeError('Swept solid query requires a finite segment and non-negative radius');
      const bounds = new THREE.Box3(
        new THREE.Vector3(Math.min(from.x, to.x) - radius, Math.min(from.y, to.y) - radius, Math.min(from.z, to.z) - radius),
        new THREE.Vector3(Math.max(from.x, to.x) + radius, Math.max(from.y, to.y) + radius, Math.max(from.z, to.z) + radius));
      const minX = Math.floor(bounds.min.x / size), maxX = Math.floor(bounds.max.x / size);
      const minZ = Math.floor(bounds.min.z / size), maxZ = Math.floor(bounds.max.z / size);
      const count = (maxX - minX + 1) * (maxZ - minZ + 1);
      if (!Number.isSafeInteger(count) || count > 100000) throw new RangeError('Swept solid query exceeds the spatial grid range');
      const entries = new Set(global), result = [...dynamic];
      for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++)
        for (const entry of cells.get(z)?.get(x) ?? []) entries.add(entry);
      for (const entry of entries) if (bounds.intersectsBox(entry.bounds)) result.push(entry.object);
      return result;
    },
    candidates(origin, direction, distance) {
      if (!Number.isFinite(distance) || distance < 0) throw new RangeError('Solid query requires a finite segment');
      if (![origin.x, origin.y, origin.z, direction.x, direction.y, direction.z].every(Number.isFinite)) throw new RangeError('Solid query requires finite position and direction');
      ray.set(origin, direction);
      const endX = origin.x + direction.x * distance, endZ = origin.z + direction.z * distance;
      const minY = Math.min(origin.y, origin.y + direction.y * distance), maxY = Math.max(origin.y, origin.y + direction.y * distance);
      // Per-query marks deduplicate shared cells in the same order as the former Set.
      if (rayQueryId === Number.MAX_SAFE_INTEGER) {
        for (const entry of entries.values()) entry.lastRayQuery = 0;
        rayQueryId = 0;
      }
      const queryId = ++rayQueryId, candidates = [], result = [...dynamic];
      const add = entry => {
        if (entry.lastRayQuery !== queryId) { entry.lastRayQuery = queryId; candidates.push(entry); }
      };
      for (const entry of global) add(entry);
      let x = Math.floor(origin.x / size), z = Math.floor(origin.z / size);
      const tx = Math.floor(endX / size), tz = Math.floor(endZ / size);
      const dx = endX - origin.x, dz = endZ - origin.z, sx = Math.sign(dx), sz = Math.sign(dz);
      let nextX = sx ? ((x + (sx > 0 ? 1 : 0)) * size - origin.x) / dx : Infinity;
      let nextZ = sz ? ((z + (sz > 0 ? 1 : 0)) * size - origin.z) / dz : Infinity;
      const stepX = sx ? size / Math.abs(dx) : Infinity, stepZ = sz ? size / Math.abs(dz) : Infinity;
      const collect = (x, z) => { for (const entry of cells.get(z)?.get(x) || []) add(entry); };
      const maximumCrossings = Math.abs(tx - x) + Math.abs(tz - z) + 4;
      if (!Number.isSafeInteger(maximumCrossings)) throw new RangeError('Solid query segment exceeds the grid traversal range');
      collect(x, z);
      // End by segment time, not exact endpoint-cell equality: a rounded corner can skip that cell.
      for (let crossed = 0; crossed < maximumCrossings && Math.min(nextX, nextZ) <= 1 + 1e-10; crossed++) {
        if (Math.abs(nextX - nextZ) < 1e-10) {
          collect(x + sx, z); collect(x, z + sz);
          x += sx; z += sz; nextX += stepX; nextZ += stepZ;
        } else if (nextX < nextZ) { x += sx; nextX += stepX; }
        else { z += sz; nextZ += stepZ; }
        collect(x, z);
      }
      collect(tx, tz);
      for (const { object, bounds } of candidates) {
        if (bounds.max.y < minY || bounds.min.y > maxY) continue;
        if (bounds.containsPoint(origin) || (ray.intersectBox(bounds, point) && point.distanceToSquared(origin) <= distance * distance + .001)) result.push(object);
      }
      return result;
    },
  };
}
// ---模块结束---
