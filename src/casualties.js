import { Quaternion, Vector3 } from 'three';
import { solveArm } from './nra-rifle-pose.js';
import { RIFLE_CONTACTS } from './rifle-contacts.js';
import { casualtyJointDynamics } from './casualty-dynamics.js';

export const CORPSE_RULES = Object.freeze({ minimumSeconds: 180, softLimit: 120, variants: 4 });
export const MOUNTAIN_CORPSE_RULES = Object.freeze({ minimumSeconds: 30, maximumSeconds: 30,
  softLimit: 30, hardLimit: 30, variants: 4 });
export const CASUALTY_POSE_FRAMES = 5;
export const CASUALTY_PLACEMENT_LIMITS = Object.freeze({ detailedCandidates: 64, fallbackOffsets: 25 });
const Y = new Vector3(0, 1, 0);
const smooth = (from, to, value) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

export function preciseCasualtyPlacement(position, observer, inView, distance = 20) {
  if (!position || !observer || !['x', 'y', 'z'].every(axis => Number.isFinite(position[axis]) && Number.isFinite(observer[axis])) ||
    typeof inView !== 'boolean' || !Number.isFinite(distance) || distance <= 0)
    throw new RangeError('Casualty presentation relevance requires finite positions, view state and distance');
  return inView && Math.hypot(position.x - observer.x, position.y - observer.y, position.z - observer.z) <= distance;
}

export function corpseFootprint(geometry) {
  const positions = geometry.attributes.position, indices = geometry.index, cells = new Set(), size = .16;
  if (!positions || positions.itemSize !== 3 || !positions.count || !positions.array.every(Number.isFinite)) {
    throw new Error('Casualty footprint requires finite rendered body geometry');
  }
  for (let at = 0; at < (indices?.count ?? positions.count); at += 3) {
    const points = [0, 1, 2].map(corner => {
      const index = indices ? indices.getX(at + corner) : at + corner;
      return [positions.getX(index), positions.getZ(index)];
    });
    const minX = Math.floor(Math.min(...points.map(point => point[0])) / size);
    const maxX = Math.floor(Math.max(...points.map(point => point[0])) / size);
    const minZ = Math.floor(Math.min(...points.map(point => point[1])) / size);
    const maxZ = Math.floor(Math.max(...points.map(point => point[1])) / size);
    for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) cells.add(`${x},${z}`);
  }
  return Object.freeze([...cells].map(key => Object.freeze(key.split(',').map(value => (Number(value) + .5) * size))));
}

export function placeCasualty(actor, casualty, boundsFor, blocked) {
  if (typeof boundsFor !== 'function' || typeof blocked !== 'function') throw new TypeError('Casualty placement needs body bounds and collision queries');
  const variants = [casualty.variant, ...[0, 1, 2, 3].filter(value => value !== casualty.variant)]
    .filter(value => !(casualty.motion?.prone > .5) || value === 2);
  const offsets = [{ x: 0, z: 0 }];
  for (const radius of [.15, .3, .5, .75, 1, 1.5, 2]) for (let side = 0; side < 8; side++) {
    offsets.push({ x: Math.cos(side * Math.PI / 4) * radius, z: Math.sin(side * Math.PI / 4) * radius });
  }
  const cardinal = Math.round(actor.heading / (Math.PI / 2)) * Math.PI / 2;
  const headings = [actor.heading, cardinal, cardinal + Math.PI / 2];
  const shapes = new Map(variants.map(variant => {
    const bounds = boundsFor(variant, casualty.retainGun);
    if (!bounds || ![...bounds.min, ...bounds.max].every(Number.isFinite)) throw new Error('Casualty body bounds are invalid');
    // The baked body footprint can contain hundreds of .16m cells. Repeating all
    // of them through eight fall phases made a single corpse placement cost tens
    // of milliseconds. A conservative 3x7 envelope covers the same extents with
    // a slightly enlarged query radius: it may choose a little more clearance,
    // but cannot permit geometry outside the original bounds to cross a wall.
    const xs = Array.from({ length: 3 }, (_, index) => bounds.min[0] + (bounds.max[0] - bounds.min[0]) * index / 2);
    const zs = Array.from({ length: 7 }, (_, index) => bounds.min[2] + (bounds.max[2] - bounds.min[2]) * index / 6);
    const points = xs.flatMap(x => zs.map(z => [x, z]));
    const sampleRadius = Math.max(.13, (bounds.max[0] - bounds.min[0]) / 4,
      (bounds.max[2] - bounds.min[2]) / 12);
    return [variant, { points, sampleRadius }];
  }));
  let detailedCandidates = 0;
  detailedSearch:
  for (const variant of variants) for (const heading of headings) for (const offset of offsets) {
    if (detailedCandidates++ >= CASUALTY_PLACEMENT_LIMITS.detailedCandidates) break detailedSearch;
    const yaw = Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading));
    let clear = true;
    for (let phase = 1; phase <= 8 && clear; phase++) {
      const progress = phase / 8, grow = Math.sin(progress * Math.PI / 2);
      const angle = actor.heading + yaw * progress, c = Math.cos(angle), s = Math.sin(angle);
      const { points, sampleRadius } = shapes.get(variant);
      for (let index = 0; index < points.length + 8; index++) {
          const x = index < points.length ? points[index][0] * grow : Math.cos((index - points.length) * Math.PI / 4) * .22;
          const z = index < points.length ? points[index][1] * grow : Math.sin((index - points.length) * Math.PI / 4) * .22;
          const point = { x: actor.position.x + offset.x * Math.sqrt(progress) + x * c + z * s,
            y: actor.position.y, z: actor.position.z + offset.z * Math.sqrt(progress) - x * s + z * c };
          const hit = blocked(point, sampleRadius, 1.85 * (1 - grow) + .75 * grow);
          if (typeof hit !== 'boolean') throw new TypeError('Casualty collision query must return a boolean');
          if (hit) { clear = false; break; }
      }
    }
    if (clear) return Object.freeze({ ...casualty, variant, yaw, offset: Object.freeze(offset), wallLimited: false });
  }
  const variant = casualty.motion?.prone > .5 ? 2 : 3;
  const { points, sampleRadius } = shapes.get(variant);
  let best = null;
  for (const offset of offsets.slice(0, CASUALTY_PLACEMENT_LIMITS.fallbackOffsets))
    for (const heading of [actor.heading, cardinal, cardinal + Math.PI / 2, cardinal + Math.PI, cardinal - Math.PI / 2]) {
    const c = Math.cos(heading), s = Math.sin(heading);
    let contacts = 0;
    for (const [x, z] of points) {
      const hit = blocked({ x: actor.position.x + offset.x + x * c + z * s, y: actor.position.y,
        z: actor.position.z + offset.z - x * s + z * c }, sampleRadius, .75);
      if (typeof hit !== 'boolean') throw new TypeError('Casualty collision query must return a boolean');
      contacts += Number(hit);
    }
    const score = contacts * 100 + Math.hypot(offset.x, offset.z);
    if (!best || score < best.score) best = { score, contacts, offset, yaw: Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading)) };
  }
  return Object.freeze({ ...casualty, variant, retainGun: false, yaw: best.yaw,
    offset: Object.freeze(best.offset), wallLimited: true });
}

function seedFor(id) {
  if (typeof id !== 'string' || !id) throw new Error('Casualty requires an original soldier identity');
  let seed = 2166136261;
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619) >>> 0;
  return seed;
}

export function createCasualtyState(actor, now, motion = null, options = {}) {
  if (!Number.isFinite(actor?.health) || actor.health > 0 || !Number.isFinite(now) || now < 0 ||
    !['x', 'y', 'z'].every(axis => Number.isFinite(actor.position?.[axis])) ||
    !Number.isFinite(actor.heading)) throw new Error('Casualty requires a dead soldier and finite simulation pose');
  const seed = seedFor(actor.id), impact = actor.lastHit?.direction;
  if (impact && ![impact.x, impact.z].every(Number.isFinite)) throw new RangeError('Casualty impact direction must be finite');
  let preferred = seed % CORPSE_RULES.variants;
  if (impact && Math.hypot(impact.x, impact.z) > .001) {
    const c = Math.cos(actor.heading), s = Math.sin(actor.heading);
    const x = impact.x * c - impact.z * s, z = impact.x * s + impact.z * c;
    preferred = Math.abs(x) > Math.abs(z) ? x < 0 ? 0 : 1 : z < 0 ? 2 : 3;
  }
  if (motion?.speed > 2.5) preferred = 2;
  if (motion?.prone > .5) preferred = 2;
  const variant = options.variant ?? preferred;
  const retainGun = options.retainGun ?? (seed >>> 4) % 3 === 0;
  const drop = options.drop ?? [variant % 2 ? .65 : -.65, .05, -.25 + (seed >>> 20) % 50 / 100];
  if (!Number.isInteger(variant) || variant < 0 || variant >= CORPSE_RULES.variants || typeof retainGun !== 'boolean' ||
    !Array.isArray(drop) || drop.length !== 3 || !drop.every(Number.isFinite)) {
    throw new Error('Invalid casualty pose variation');
  }
  return Object.freeze({ time: now, variant, retainGun, duration: 1.1 + (seed >>> 8) % 40 / 100,
    fold: .35 + (seed >>> 16) % 40 / 100, motion, hitZone: actor.lastHit?.hitZone ?? null,
    drop: Object.freeze([...drop]) });
}

export function expiredCorpses(actors, now, rules = CORPSE_RULES) {
  if (!Number.isFinite(now) || now < 0) throw new RangeError('Corpse retention requires finite simulation time');
  if (!rules || !Number.isFinite(rules.minimumSeconds) || rules.minimumSeconds < 0 ||
    rules.maximumSeconds !== undefined && (!Number.isFinite(rules.maximumSeconds) || rules.maximumSeconds < rules.minimumSeconds) ||
    !Number.isInteger(rules.softLimit) || rules.softLimit < 0) throw new RangeError('Corpse retention policy is invalid');
  const ordered = [...actors];
  if (ordered.some(actor => actor.health > 0 || !Number.isFinite(actor.casualty?.time) || actor.casualty.time > now)) {
    throw new Error('Corpse collection contains a living or invalid casualty');
  }
  ordered.sort((a, b) => a.casualty.time - b.casualty.time || a.id.localeCompare(b.id));
  if (rules.maximumSeconds !== undefined)
    return ordered.filter(actor => now - actor.casualty.time >= rules.maximumSeconds);
  return ordered.filter(actor => now - actor.casualty.time >= rules.minimumSeconds)
    .slice(0, Math.max(0, ordered.length - rules.softLimit));
}

export function overflowCorpses(actors, rules, priority = () => 0) {
  if (!rules || !Number.isInteger(rules.hardLimit) || rules.hardLimit < 0 || typeof priority !== 'function')
    throw new RangeError('Corpse display limit requires a hard limit and priority function');
  const count = Math.max(0, actors.length - rules.hardLimit);
  const ranked = actors.map(actor => ({ actor, priority: priority(actor) }));
  if (ranked.some(item => !Number.isFinite(item.priority))) throw new RangeError('Corpse cleanup priority must be finite');
  ranked.sort((a, b) => b.priority - a.priority || a.actor.casualty.time - b.actor.casualty.time ||
    a.actor.id.localeCompare(b.actor.id));
  return ranked.slice(0, count).map(item => item.actor);
}

export function casualtyProgress(casualty, now) {
  if (!casualty || !Number.isFinite(now) || !Number.isFinite(casualty.time) ||
    !Number.isFinite(casualty.duration) || casualty.duration <= 0 || now < casualty.time)
    throw new Error('Invalid casualty presentation time');
  const t = Math.min(1, (now - casualty.time) / casualty.duration);
  return t * t * (3 - 2 * t);
}

export function sampleCasualtyMotion(casualty, now) {
  const motion = casualty.motion;
  if (!motion) return motion;
  const response = casualtyResponse(casualty, now);
  if (casualty.variant !== 3 || motion.prone > .5) return { ...motion,
    weight: motion.weight * (1 - response.relax), speed: motion.speed * (1 - response.relax),
    bodyLean: motion.bodyLean * (1 - response.relax),
    headAim: motion.headAim ? { ...motion.headAim, weight: motion.headAim.weight * (1 - response.relax) } : null };
  const progress = casualtyProgress(casualty, now), remaining = 1 - progress;
  const postures = Object.fromEntries(Object.entries(motion.postures).map(([name, weight]) =>
    [name, weight * remaining + (name === 'kneeling' ? progress : 0)]));
  return { ...motion, ...postures, postures, upright: motion.upright * remaining,
    bodyLean: motion.bodyLean * remaining, hipDrop: motion.hipDrop * remaining,
    weight: motion.weight * remaining, headAim: progress ? null : motion.headAim };
}

export function casualtyResponse(casualty, now) {
  casualtyProgress(casualty, now);
  const elapsed = Math.min(1, (now - casualty.time) / casualty.duration);
  const prone = casualty.motion?.prone ?? 0;
  const buckle = Math.sin(Math.PI * smooth(0, .8, elapsed)) * (1 - prone);
  return { elapsed, buckle, fall: smooth(.12, .9, elapsed),
    relax: smooth(.08, .95, elapsed), arms: smooth(.1, .9, elapsed),
    settle: Math.sin(Math.PI * smooth(.8, 1, elapsed)) * .035,
    drop: buckle * (.24 + Math.min(4.8, casualty.motion?.speed ?? 0) * .02) };
}

export function casualtyRotation(casualty, progress) {
  const axes = [[0, 0, 1], [0, 0, -1], [-1, 0, 0], [1, 0, 0]];
  return new Quaternion().setFromAxisAngle(new Vector3(...axes[casualty.variant]), Math.PI / 2 * progress);
}

export function createCasualtyPose(root, bones, gun, groundAt) {
  const points = ['Hips', 'Spine', 'Spine2', 'Head', 'HeadTop_End',
    ...['Left', 'Right'].flatMap(side => ['Hand', 'ForeArm', 'Leg', 'Foot'].map(name => side + name))];
  if (points.some(name => !bones.has(name)) || typeof groundAt !== 'function') throw new Error('Casualty pose requires inspected body joints and ground');
  const fingerNames = [...bones.keys()].filter(name => /Hand(?:Thumb|Index|Middle|Ring|Pinky)[123]$/.test(name));
  const rest = new Map([...bones].map(([name, bone]) => [name, bone.quaternion.clone()]));
  const rotate = (name, x, y, z, weight) => {
    const bone = bones.get(name);
    bone.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(x, y, z).normalize(), weight));
  };
  return (actor, now) => {
    const c = actor.casualty, progress = casualtyProgress(c, now), response = casualtyResponse(c, now);
    const dynamics=casualtyJointDynamics(c,now);
    if (progress === 0) return { variant: c.variant, retainGun: c.retainGun, progress, settled: false,
      gunPosition: gun.getWorldPosition(new Vector3()).toArray() };
    const startGun = gun.position.clone(), startRotation = gun.quaternion.clone();
    root.updateMatrixWorld(true);
    const pivot = root.worldToLocal(bones.get('Hips').getWorldPosition(new Vector3()));
    const prone = c.motion?.prone ?? 0;
    const fall = casualtyRotation(c, response.fall * (1 - .85 * prone));
    const facing = new Quaternion().setFromAxisAngle(Y, actor.heading + (c.yaw ?? 0) * progress);
    root.quaternion.copy(facing).multiply(fall);
    root.position.copy(actor.position).add(pivot.clone().sub(pivot.clone().applyQuaternion(fall)).applyQuaternion(facing));
    root.position.x += (c.offset?.x ?? 0) * Math.sqrt(progress);
    root.position.z += (c.offset?.z ?? 0) * Math.sqrt(progress);
    root.position.y -= response.drop * (1.3 + .3*dynamics.pelvis) + response.settle;
    for (const [index, side] of ['Left', 'Right'].entries()) {
      if (c.variant === 3 && !(c.motion?.prone > .5)) continue;
      const sign = index ? 1 : -1;
      const joint=index?dynamics.rightKnee:dynamics.leftKnee;
      for (const [part, bend] of [['UpLeg', sign * (prone > .5 ? .15 : .22) * c.fold - response.buckle * .8*joint],
        ['Leg', (prone > .5 ? (index ? .3 : .65) : (index ? .55 : 1.05)) * c.fold +
          response.buckle * (c.hitZone === 'limb' ? 1.5 : 1.25)*joint],
        ['Foot', .1 - response.buckle * .55*joint]]) {
        const name = side + part;
        bones.get(name).quaternion.slerp(rest.get(name).clone()
          .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), bend)), Math.max(response.relax, response.buckle));
      }
    }
    rotate('Spine', 1, 0, 0, response.buckle * .58*dynamics.chest);
    rotate('Spine', 0, 1, 0, dynamics.twist * response.relax);
    rotate('Spine', 0, 0, 1, dynamics.twist * .65*dynamics.chest*(1-prone*.8));
    rotate('Head', 1, 0, 0, .25 * dynamics.head*(1-prone*.6));
    rotate('Head', 0, 0, 1, -dynamics.twist * dynamics.head);
    for (const name of fingerNames) {
      if (c.retainGun && name.startsWith('Right')) continue;
      const bone = bones.get(name);
      bone.quaternion.slerp(rest.get(name), .85 * response.arms);
    }
    root.updateMatrixWorld(true);
    let correction = -Infinity;
    for (const name of points.filter(name => !/Hand|ForeArm/.test(name))) {
      const p = bones.get(name).getWorldPosition(new Vector3());
      const radius = name === 'Hips' ? .14 : name === 'Head' ? .12 : name === 'Spine2' ? .13 : .045;
      correction = Math.max(correction, groundAt(p.x, p.z, actor.position.y) + radius - p.y);
    }
    root.position.y += correction > 0 ? correction : correction * response.fall;
    root.updateMatrixWorld(true);
    const hips = bones.get('Hips').getWorldPosition(new Vector3()), along = bones.get('Neck').getWorldPosition(new Vector3()).sub(hips);
    along.y = 0;
    if (along.lengthSq() < 1e-8) along.set(0, 0, -1).applyQuaternion(facing);
    along.normalize();
    const across = Y.clone().cross(along).normalize();
    for (const [index, side] of ['Left', 'Right'].entries()) {
      const upper = bones.get(side + 'Arm'), lower = bones.get(side + 'ForeArm'), hand = bones.get(side + 'Hand');
      const beforeUpper = upper.quaternion.clone(), beforeLower = lower.quaternion.clone();
      const origin = upper.getWorldPosition(new Vector3()), elbow = lower.getWorldPosition(new Vector3()), wrist = hand.getWorldPosition(new Vector3());
      const held = c.retainGun && side === 'Right', sign = index ? 1 : -1;
      const armResponse=Math.min(1,index?dynamics.rightArm:dynamics.leftArm);
      const target = hips.clone().addScaledVector(along, (index ? .02 : .28) + c.fold * .12)
        .addScaledVector(across, sign * (c.variant === 3 ? .18 : held ? .18 : .36 + c.fold * (index ? .08 : .2)));
      target.y = groundAt(target.x, target.z, actor.position.y) + (held ? .12 : .07);
      const delta = target.sub(origin).clampLength(Math.abs(origin.distanceTo(elbow) - elbow.distanceTo(wrist)) + .005,
        origin.distanceTo(elbow) + elbow.distanceTo(wrist) - .005);
      solveArm(upper, lower, hand, delta.add(origin), across.clone().multiplyScalar(sign).addScaledVector(Y, .4));
      upper.quaternion.copy(beforeUpper.slerp(upper.quaternion, armResponse));
      lower.quaternion.copy(beforeLower.slerp(lower.quaternion, armResponse));
      root.updateMatrixWorld(true);
    }
    if (c.retainGun) {
      const right = bones.get('RightHand').getWorldPosition(new Vector3()).lerp(bones.get('RightHandMiddle1').getWorldPosition(new Vector3()), .55);
      const target = root.getWorldQuaternion(new Quaternion()).invert().multiply(facing)
        .multiply(new Quaternion().setFromAxisAngle(Y, c.variant * .7))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
      gun.quaternion.copy(startRotation).slerp(target, progress);
      gun.position.copy(root.worldToLocal(right)).sub(new Vector3(...RIFLE_CONTACTS.triggerPalm).applyQuaternion(gun.quaternion));
    } else {
      const world = new Vector3(...c.drop).applyQuaternion(facing).add(actor.position);
      world.x += (c.offset?.x ?? 0) * Math.sqrt(progress); world.z += (c.offset?.z ?? 0) * Math.sqrt(progress);
      world.y = groundAt(world.x, world.z, actor.position.y) + .05;
      root.worldToLocal(world);
      gun.position.copy(startGun).lerp(world, progress);
      gun.quaternion.copy(startRotation).slerp(root.getWorldQuaternion(new Quaternion()).invert()
        .multiply(facing).multiply(new Quaternion().setFromAxisAngle(Y, c.variant * .7))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)), progress);
    }
    root.updateMatrixWorld(true);
    {
      let minimum = Infinity;
      gun.traverseVisible(mesh => {
        if (!mesh.isMesh || mesh.userData.rifleAttachment) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox;
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
          const point = mesh.localToWorld(new Vector3(x, y, z));
          minimum = Math.min(minimum, point.y - groundAt(point.x, point.z, actor.position.y));
        }
      });
      if (Number.isFinite(minimum)) {
        const correction = (.012 - minimum) * progress;
        if (c.retainGun) root.position.y += Math.max(0, correction);
        else {
          const position = gun.getWorldPosition(new Vector3()); position.y += correction;
          gun.position.copy(root.worldToLocal(position));
        }
        root.updateMatrixWorld(true);
      }
    }
    return { variant: c.variant, retainGun: c.retainGun, progress, settled: progress === 1,
      gunPosition: gun.getWorldPosition(new Vector3()).toArray() };
  };
}
