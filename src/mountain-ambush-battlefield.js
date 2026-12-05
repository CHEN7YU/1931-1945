import * as THREE from 'three';
import { circleBlocked, createNavigator } from './core.js';
import { createDoorWorld } from './door-world.js';
import { MOUNTAIN_AMBUSH_BOUNDS, MOUNTAIN_AMBUSH_POSITIONS, MOUNTAIN_AMBUSH_ROUTE,
  MOUNTAIN_AMBUSH_TRAILS, mountainGroundHeight } from './mountain-ambush-layout.js';
import { mountainAmbushVegetationLayout } from './mountain-ambush-vegetation.js';

function addMountainVegetation(scene, obstacles, solids) {
  const vegetation = mountainAmbushVegetationLayout(), matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3(), position = new THREE.Vector3(), color = new THREE.Color();
  const setInstance = (mesh, index, item, sx, sy, sz, y = item.y) => {
    position.set(item.x, y, item.z); rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), item.heading);
    scale.set(sx, sy, sz); matrix.compose(position, rotation, scale); mesh.setMatrixAt(index, matrix);
  };

  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x4b3c2a, roughness: 1 });
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(.19, .28, 3.1, 6), trunkMaterial, vegetation.trees.length);
  trunks.name = 'mountain-ambush-tree-trunks'; trunks.castShadow = trunks.receiveShadow = true;
  const needleMaterial = new THREE.MeshStandardMaterial({ color: 0x3d4b2e, roughness: 1, flatShading: true });
  const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(1.45, 3.7, 7), needleMaterial, vegetation.trees.length * 2);
  crowns.name = 'mountain-ambush-pine-crowns'; crowns.castShadow = false; crowns.receiveShadow = true;
  for (let index = 0; index < vegetation.trees.length; index++) {
    const tree = vegetation.trees[index], heightScale = tree.scale * (1.05 + tree.shade * .35);
    setInstance(trunks, index, tree, tree.scale, heightScale, tree.scale, tree.y + 1.55 * heightScale);
    setInstance(crowns, index * 2, tree, tree.scale, heightScale, tree.scale, tree.y + 3.55 * heightScale);
    setInstance(crowns, index * 2 + 1, tree, tree.scale * .78, heightScale * .78, tree.scale * .78,
      tree.y + 5.25 * heightScale);
    const radius = .34 * tree.scale;
    obstacles.push({ minX: tree.x - radius, maxX: tree.x + radius, minZ: tree.z - radius,
      maxZ: tree.z + radius, height: 5.8 * heightScale });
  }
  trunks.instanceMatrix.needsUpdate = crowns.instanceMatrix.needsUpdate = true;
  scene.add(trunks, crowns); solids.push(trunks);

  const bushGeometry = new THREE.DodecahedronGeometry(1, 0);
  const bushMaterial = new THREE.MeshStandardMaterial({ color: 0x5e6240, roughness: 1, flatShading: true, vertexColors: true });
  const bushes = new THREE.InstancedMesh(bushGeometry, bushMaterial, vegetation.bushes.length);
  bushes.name = 'mountain-ambush-bushes'; bushes.castShadow = false; bushes.receiveShadow = true;
  for (let index = 0; index < vegetation.bushes.length; index++) {
    const bush = vegetation.bushes[index], width = 1.15 * bush.scale, height = .7 + bush.shade * .45;
    setInstance(bushes, index, bush, width, height, width * (.75 + bush.shade * .2), bush.y + height * .62);
    color.setHex(bush.shade > .62 ? 0x746746 : bush.shade > .28 ? 0x59603d : 0x424e31);
    bushes.setColorAt(index, color);
  }
  bushes.instanceMatrix.needsUpdate = true; if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
  scene.add(bushes);

  const grassGeometry = new THREE.BufferGeometry();
  grassGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -.16, 0, 0, .16, 0, 0, 0, 1, 0,
    0, 0, -.16, 0, 0, .16, 0, 1, 0,
  ], 3));
  grassGeometry.computeVertexNormals();
  const grassMaterial = new THREE.MeshStandardMaterial({ color: 0x81744d, roughness: 1, side: THREE.DoubleSide });
  const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, vegetation.grass.length);
  grass.name = 'mountain-ambush-dry-grass'; grass.castShadow = false; grass.receiveShadow = true;
  for (let index = 0; index < vegetation.grass.length; index++) {
    const tuft = vegetation.grass[index], height = .55 + tuft.shade * .65;
    setInstance(grass, index, tuft, tuft.scale, height, tuft.scale, tuft.y);
  }
  grass.instanceMatrix.needsUpdate = true; scene.add(grass);
  return vegetation;
}

export function makeMountainAmbushBattlefield(scene, surface) {
  const solids = [], obstacles = [], smoke = [], flags = [], boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const town = { pieces: [], buildings: [], covers: [], streets: [], passages: [], fortifications: [], obstacles };
  const groundGeometry = new THREE.PlaneGeometry(224, 156, 80, 56);
  groundGeometry.rotateX(-Math.PI / 2);
  const positions = groundGeometry.attributes.position;
  for (let index = 0; index < positions.count; index++)
    positions.setY(index, mountainGroundHeight(positions.getX(index), positions.getZ(index)));
  positions.needsUpdate = true; groundGeometry.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeometry, surface('earth', 0x8d8268, 5));
  ground.receiveShadow = true; ground.name = 'mountain-ambush-terrain'; scene.add(ground); solids.push(ground);

  const roadMaterial = new THREE.MeshStandardMaterial({ color: 0x5b5140, roughness: 1 });
  for (let index = 1; index < MOUNTAIN_AMBUSH_ROUTE.length; index++) {
    const a = MOUNTAIN_AMBUSH_ROUTE[index - 1], b = MOUNTAIN_AMBUSH_ROUTE[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z), mesh = new THREE.Mesh(boxGeometry, roadMaterial);
    mesh.scale.set(7.2, .045, length + .25);
    mesh.position.set((a.x + b.x) / 2, mountainGroundHeight((a.x + b.x) / 2, (a.z + b.z) / 2) + .025, (a.z + b.z) / 2);
    mesh.rotation.y = Math.atan2(b.x - a.x, b.z - a.z); mesh.receiveShadow = true; scene.add(mesh);
  }

  const ditchMaterial = new THREE.MeshStandardMaterial({ color: 0x554d3e, roughness: 1 });
  const ditches = new THREE.InstancedMesh(boxGeometry, ditchMaterial, (MOUNTAIN_AMBUSH_ROUTE.length - 1) * 2);
  ditches.name = 'mountain-ambush-roadside-ditches'; ditches.castShadow = false; ditches.receiveShadow = true;
  const ditchMatrix = new THREE.Matrix4(), ditchRotation = new THREE.Quaternion(), ditchScale = new THREE.Vector3();
  let ditchIndex = 0;
  for (let index = 1; index < MOUNTAIN_AMBUSH_ROUTE.length; index++) {
    const a = MOUNTAIN_AMBUSH_ROUTE[index - 1], b = MOUNTAIN_AMBUSH_ROUTE[index];
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz), heading = Math.atan2(dx, dz);
    const nx = dz / length, nz = -dx / length;
    ditchRotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading); ditchScale.set(.72, .07, length + .3);
    for (const side of [-1, 1]) {
      const x = (a.x + b.x) / 2 + nx * 4.25 * side, z = (a.z + b.z) / 2 + nz * 4.25 * side;
      ditchMatrix.compose(new THREE.Vector3(x, mountainGroundHeight(x, z) - .025, z), ditchRotation, ditchScale);
      ditches.setMatrixAt(ditchIndex++, ditchMatrix);
    }
  }
  ditches.instanceMatrix.needsUpdate = true; scene.add(ditches);

  const trailSegments = 12, trailMaterial = new THREE.MeshStandardMaterial({ color: 0x66573f, roughness: 1 });
  const trails = new THREE.InstancedMesh(boxGeometry, trailMaterial, MOUNTAIN_AMBUSH_TRAILS.length * trailSegments);
  trails.name = 'mountain-ambush-foot-trails'; trails.castShadow = false; trails.receiveShadow = true;
  const trailMatrix = new THREE.Matrix4(), trailRotation = new THREE.Quaternion(), trailScale = new THREE.Vector3();
  let trailIndex = 0;
  for (const trail of MOUNTAIN_AMBUSH_TRAILS) for (let segment = 0; segment < trailSegments; segment++) {
    const t0 = segment / trailSegments, t1 = (segment + 1) / trailSegments;
    const a = { x: trail.from.x + (trail.to.x - trail.from.x) * t0, z: trail.from.z + (trail.to.z - trail.from.z) * t0 };
    const b = { x: trail.from.x + (trail.to.x - trail.from.x) * t1, z: trail.from.z + (trail.to.z - trail.from.z) * t1 };
    const ay = mountainGroundHeight(a.x, a.z), by = mountainGroundHeight(b.x, b.z);
    const length = Math.hypot(b.x - a.x, b.z - a.z), heading = Math.atan2(b.x - a.x, b.z - a.z);
    trailRotation.setFromEuler(new THREE.Euler(-Math.atan2(by - ay, length), heading, 0, 'YXZ'));
    trailScale.set(1.7, .025, Math.hypot(length, by - ay) + .1);
    trailMatrix.compose(new THREE.Vector3((a.x + b.x) / 2, (ay + by) / 2 + .012, (a.z + b.z) / 2),
      trailRotation, trailScale); trails.setMatrixAt(trailIndex++, trailMatrix);
  }
  trails.instanceMatrix.needsUpdate = true; scene.add(trails);

  const rockMaterial = surface('paving', 0x716d63, 2.5), rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const rockSpecs = [[18, 30, 2.2], [-8, 35, 2.8], [-39, 31, 2.3], [48, -34, 2.6], [9, -31, 2.1], [-65, -28, 2.7],
    [72, 28, 2.1], [-84, 19, 2.5]];
  for (const [x, offset, radius] of rockSpecs) {
    const z = MOUNTAIN_AMBUSH_ROUTE.reduce((best, point) => Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best).z + offset;
    const rock = new THREE.Mesh(rockGeometry, rockMaterial); rock.scale.set(radius, radius * .75, radius * 1.1);
    rock.position.set(x, mountainGroundHeight(x, z) + radius * .55, z); rock.rotation.set(.2, x, .1);
    rock.castShadow = rock.receiveShadow = true; scene.add(rock); solids.push(rock);
    obstacles.push({ minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius, height: radius * 1.5 });
    town.covers.push({ id: `mountain-rock-${town.covers.length}`, x, y: mountainGroundHeight(x, z), z, radius: radius + .8 });
  }

  const vegetation = addMountainVegetation(scene, obstacles, solids);

  const ambushPosts = [MOUNTAIN_AMBUSH_POSITIONS.player, MOUNTAIN_AMBUSH_POSITIONS.north,
    MOUNTAIN_AMBUSH_POSITIONS.northWest, MOUNTAIN_AMBUSH_POSITIONS.southWest,
    MOUNTAIN_AMBUSH_POSITIONS.southCenter, MOUNTAIN_AMBUSH_POSITIONS.southEast];
  const sandbagMaterial = surface('earth', 0x8a7959, 3), sandbagGeometry = new THREE.BoxGeometry(1.05, .38, .48);
  const sandbags = new THREE.InstancedMesh(sandbagGeometry, sandbagMaterial, ambushPosts.length * 3);
  sandbags.name = 'mountain-ambush-sandbag-posts'; sandbags.castShadow = sandbags.receiveShadow = true;
  const sandbagMatrix = new THREE.Matrix4(), identity = new THREE.Quaternion(), sandbagScale = new THREE.Vector3(1, 1, 1);
  let sandbagIndex = 0;
  for (const [postIndex, post] of ambushPosts.entries()) {
    const roadZ = MOUNTAIN_AMBUSH_ROUTE.reduce((best, point) => Math.abs(point.x - post.x) < Math.abs(best.x - post.x) ? point : best).z;
    const z = post.z + Math.sign(roadZ - post.z) * 5.5;
    for (const offset of [-1.12, 0, 1.12]) {
      const x = post.x + offset, y = mountainGroundHeight(x, z);
      sandbagMatrix.compose(new THREE.Vector3(x, y + .19, z), identity, sandbagScale);
      sandbags.setMatrixAt(sandbagIndex++, sandbagMatrix);
    }
    obstacles.push({ minX: post.x - 1.75, maxX: post.x + 1.75, minZ: z - .35, maxZ: z + .35, height: .7 });
    const cover = { id: `mountain-sandbags-${postIndex}`, x: post.x, y: mountainGroundHeight(post.x, z), z,
      radius: 2.1, kind: 'sandbag' };
    town.covers.push(cover); town.fortifications.push(cover);
  }
  sandbags.instanceMatrix.needsUpdate = true; scene.add(sandbags); solids.push(sandbags);

  const logMaterial = surface('timber', 0x493b29, 2), logGeometry = new THREE.CylinderGeometry(.18, .24, 3.2, 7);
  const logSpecs = ambushPosts.flatMap((post, index) => index < 4
    ? [{ x: post.x + (index % 2 ? 7 : -7), z: post.z + (index < 2 ? 5 : -5), heading: .35 + index * .7 }]
    : [{ x: post.x - 7, z: post.z + 5, heading: 1.1 + index },
      { x: post.x + 8, z: post.z - 5, heading: .4 + index }]);
  const logs = new THREE.InstancedMesh(logGeometry, logMaterial, logSpecs.length);
  logs.name = 'mountain-ambush-deadwood'; logs.castShadow = logs.receiveShadow = true;
  const logMatrix = new THREE.Matrix4(), logScale = new THREE.Vector3(1, 1, 1), logRotation = new THREE.Quaternion();
  for (const [index, log] of logSpecs.entries()) {
    logRotation.setFromEuler(new THREE.Euler(0, log.heading, Math.PI / 2));
    const y = mountainGroundHeight(log.x, log.z);
    logMatrix.compose(new THREE.Vector3(log.x, y + .22, log.z), logRotation, logScale); logs.setMatrixAt(index, logMatrix);
    obstacles.push({ minX: log.x - 1.7, maxX: log.x + 1.7, minZ: log.z - .4, maxZ: log.z + .4, height: .55 });
    town.covers.push({ id: `mountain-deadwood-${index}`, x: log.x, y, z: log.z, radius: 1.9 });
  }
  logs.instanceMatrix.needsUpdate = true; scene.add(logs); solids.push(logs);

  const iron = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: .4, roughness: .8 });
  const doorSystem = createDoorWorld(scene, town, obstacles, solids, surface('timber', 0x5f4d38), iron);
  const movementHeight = (x, z) => x >= MOUNTAIN_AMBUSH_BOUNDS.minX && x <= MOUNTAIN_AMBUSH_BOUNDS.maxX &&
    z >= MOUNTAIN_AMBUSH_BOUNDS.minZ && z <= MOUNTAIN_AMBUSH_BOUNDS.maxZ ? mountainGroundHeight(x, z) : null;
  function moveInfantry(position, dx, dz, radius = .42, movementObstacles = obstacles) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .15));
    for (let i = 0; i < steps; i++) {
      const tryMove = (x, z) => {
        const y = movementHeight(x, z);
        if (y === null || Math.abs(y - position.y) > .38 || circleBlocked(x, z, radius, movementObstacles, y)) return;
        if (position.set) position.set(x, y, z); else Object.assign(position, { x, y, z });
      };
      tryMove(position.x + dx / steps, position.z); tryMove(position.x, position.z + dz / steps);
    }
    return position;
  }
  const navigator = createNavigator(obstacles, 3);
  const exit = MOUNTAIN_AMBUSH_POSITIONS.exit;
  const world = { solids, obstacles, smoke, flags, boxGeometry, groundHeight: mountainGroundHeight,
    walkHeight: mountainGroundHeight, moveInfantry,
    elevatedPath: (start, goal) => navigator(start, goal), groundSurface: () => 'earth',
    armorObstacles: obstacles, town, outskirts: { buildings: [], hills: [] }, visibility: {}, doorSystem,
    sceneArt: { map: 'mountain-ambush-autumn-ridge', rocks: rockSpecs.length,
      vegetation: { trees: vegetation.trees.length, bushes: vegetation.bushes.length, grassTufts: vegetation.grass.length,
        rendering: 'instanced-low-poly' }, fortifications: { sandbagPosts: ambushPosts.length,
        ditchSegments: ditches.count, deadwood: logSpecs.length, footTrails: MOUNTAIN_AMBUSH_TRAILS.length,
        rendering: 'instanced-low-poly' } }, staticRendering: null,
    staticDamage: { craters: [], ruinedShops: [], wrecks: [] }, impactHeight: mountainGroundHeight,
    civilians: [], civilianVisuals: [], updateCivilians() {},
    landmarks: { streets: [], buildings: [], convoyRoute: MOUNTAIN_AMBUSH_ROUTE, exitLine: exit,
      ambushVegetation: vegetation, footTrails: MOUNTAIN_AMBUSH_TRAILS },
    objectives: [{ id: 'mountain-exit', name: '西侧出口', x: exit.x, y: 0, z: exit.z }],
    resetCampaign() { doorSystem.reset(); smoke.length = 0; },
  };
  world.resetCampaign();
  return world;
}

