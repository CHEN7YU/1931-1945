import * as THREE from 'three';

// Low-poly Type 94-inspired 6x4 cargo truck. Dimensions remain gameplay values,
// while the silhouette follows the long bonnet, tandem rear axles and canvas body.
export const TRANSPORT_TRUCK = Object.freeze({ health: 220, width: 2.2, length: 5.8, height: 3.12,
  wheelRadius: .48 });

const shadowed = mesh => {
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};

function starGeometry(radius = .16) {
  const shape = new THREE.Shape();
  for (let index = 0; index < 10; index++) {
    const angle = Math.PI / 2 + index * Math.PI / 5, length = index % 2 ? radius * .42 : radius;
    const x = Math.cos(angle) * length, y = Math.sin(angle) * length;
    if (index === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export function transportTruckModel() {
  const group = new THREE.Group(); group.name = 'type-94-inspired-transport-truck';
  group.userData.profile = { name: '九四式六轮军用货车', model: 'procedural-type-94-inspired' };
  const army = new THREE.MeshStandardMaterial({ color: 0x4a5036, roughness: .86, metalness: .08 });
  const armyDark = new THREE.MeshStandardMaterial({ color: 0x303722, roughness: .9, metalness: .06 });
  const black = new THREE.MeshStandardMaterial({ color: 0x171913, roughness: .96 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x3b4038, roughness: .72, metalness: .36 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x544a35, roughness: 1 });
  const canvas = new THREE.MeshStandardMaterial({ color: 0x6b6b4c, roughness: 1 });
  const canvasDark = new THREE.MeshStandardMaterial({ color: 0x444832, roughness: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x283638, roughness: .18, metalness: .05 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xd7c685, roughness: .35, emissive: 0x332b12 });
  const soot = new THREE.MeshStandardMaterial({ color: 0x171713, roughness: 1, transparent: true, opacity: .8,
    depthWrite: false });
  const smoke = new THREE.MeshBasicMaterial({ color: 0x393a35, transparent: true, opacity: .24,
    depthWrite: false });
  const oil = new THREE.MeshBasicMaterial({ color: 0x17160f, transparent: true, opacity: .72,
    depthWrite: false, side: THREE.DoubleSide });
  const insignia = new THREE.MeshStandardMaterial({ color: 0xc5a34b, roughness: .5, metalness: .18,
    side: THREE.DoubleSide });
  const addBox = (name, size, position, material, parent = group) => {
    const mesh = shadowed(new THREE.Mesh(new THREE.BoxGeometry(...size), material)); mesh.name = name;
    mesh.position.set(...position); parent.add(mesh); return mesh;
  };
  const addCylinder = (name, radius, length, position, material, rotation = [0, 0, 0], segments = 12) => {
    const mesh = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, segments), material));
    mesh.name = name; mesh.position.set(...position); mesh.rotation.set(...rotation); group.add(mesh); return mesh;
  };

  addBox('ladder-frame', [1.72, .2, 5.48], [0, .62, 0], steel);
  addBox('front-bumper', [2.02, .18, .18], [0, .57, -2.84], steel);
  addBox('rear-bumper', [1.88, .16, .16], [0, .64, 2.82], steel);

  addBox('bonnet', [1.72, .72, 1.26], [0, 1.08, -2.04], army);
  addBox('bonnet-top', [1.62, .12, 1.18], [0, 1.48, -2.02], armyDark);
  const bonnetScorch = addBox('bonnet-damage-scorch', [.72, .018, .58], [.24, 1.548, -2.08], soot);
  bonnetScorch.material.opacity = 0;
  addBox('radiator-grille', [1.48, .7, .08], [0, 1.08, -2.69], black);
  for (let index = -3; index <= 3; index++)
    addBox('grille-slat', [.055, .58, .035], [index * .17, 1.08, -2.738], steel);
  for (const x of [-.68, .68]) {
    const headlight = addCylinder('headlight', .17, .13, [x, 1.2, -2.73], steel, [Math.PI / 2, 0, 0], 12);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(.13, 12), lamp); lens.name = 'headlight-lens';
    lens.position.set(0, -.071, 0); lens.rotation.x = -Math.PI / 2; headlight.add(lens);
  }
  const star = new THREE.Mesh(starGeometry(), insignia); star.name = 'army-star';
  star.position.set(0, 1.28, -2.782); star.rotation.z = Math.PI; group.add(star);
  addBox('front-license-plate', [.58, .18, .035], [0, .69, -2.94], black);

  addBox('closed-cab', [1.94, 1.5, 1.18], [0, 1.5, -1.05], army);
  addBox('cab-roof', [2.08, .18, 1.32], [0, 2.3, -1.03], armyDark);
  addBox('windscreen', [1.5, .48, .035], [0, 1.85, -1.652], glass);
  addBox('windscreen-divider', [.045, .5, .055], [0, 1.85, -1.68], armyDark);
  for (const x of [-.986, .986]) {
    addBox('cab-door', [.035, 1.12, .78], [x, 1.4, -1.01], army);
    addBox('side-window', [.04, .47, .62], [x * 1.012, 1.83, -1.04], glass);
    addBox('door-handle', [.045, .045, .18], [x * 1.035, 1.48, -.78], steel);
  }

  addBox('cargo-bed', [2.08, .22, 3.04], [0, .95, 1.22], wood);
  addBox('left-sideboard', [.12, .58, 3.02], [-1.02, 1.22, 1.22], wood);
  addBox('right-sideboard', [.12, .58, 3.02], [1.02, 1.22, 1.22], wood);
  addBox('tailgate', [2.06, .58, .12], [0, 1.22, 2.74], wood);
  const canvasBody = addBox('closed-canvas-body', [2.1, 1.08, 3.0], [0, 1.79, 1.22], canvas);
  const canvasRoof = addCylinder('rounded-canvas-roof', 1.05, 3.0, [0, 2.31, 1.22], canvas,
    [Math.PI / 2, 0, 0], 12);
  addBox('rear-canvas-flap', [1.88, .9, .045], [0, 1.84, 2.755], canvasDark);
  addBox('rear-flap-seam', [.035, .9, .055], [0, 1.84, 2.79], black);
  group.userData.canvasCover = canvasRoof;
  group.userData.closedCargoBody = canvasBody;
  const strapGeometry = new THREE.BoxGeometry(.035, 1.02, .045);
  const straps = new THREE.InstancedMesh(strapGeometry, canvasDark, 6); straps.name = 'canvas-tie-straps';
  const strapMatrix = new THREE.Matrix4(), strapRotation = new THREE.Quaternion(), strapScale = new THREE.Vector3(1, 1, 1);
  let strapIndex = 0;
  for (const x of [-1.062, 1.062]) for (const z of [.32, 1.22, 2.12]) {
    const position = new THREE.Vector3(x, 1.79, z);
    strapMatrix.compose(position, strapRotation, strapScale); straps.setMatrixAt(strapIndex++, strapMatrix);
  }
  straps.instanceMatrix.needsUpdate = true; straps.castShadow = straps.receiveShadow = true; group.add(straps);

  const wheelPositions = [];
  for (const x of [-1.04, 1.04]) for (const z of [-1.82, .82, 1.82]) wheelPositions.push(new THREE.Vector3(x, .53, z));
  const tireGeometry = new THREE.CylinderGeometry(TRANSPORT_TRUCK.wheelRadius,
    TRANSPORT_TRUCK.wheelRadius, .28, 14);
  const hubGeometry = new THREE.CylinderGeometry(.2, .2, .31, 12);
  const tires = new THREE.InstancedMesh(tireGeometry, black, wheelPositions.length); tires.name = 'six-road-wheels';
  const hubs = new THREE.InstancedMesh(hubGeometry, steel, wheelPositions.length); hubs.name = 'six-wheel-hubs';
  const wheelRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
  const matrix = new THREE.Matrix4(), scale = new THREE.Vector3(1, 1, 1), steeringRotation = new THREE.Quaternion();
  const spinRotation = new THREE.Quaternion(), presentedRotation = new THREE.Quaternion();
  group.userData.updateTruckWheels = (distance, steering = 0) => {
    if (![distance, steering].every(Number.isFinite) || Math.abs(steering) > Math.PI / 3)
      throw new RangeError('Truck wheel presentation requires finite travel and bounded steering');
    const spin = distance / TRANSPORT_TRUCK.wheelRadius;
    wheelPositions.forEach((position, index) => {
      const front = index % 3 === 0;
      steeringRotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), front ? steering : 0);
      spinRotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin);
      presentedRotation.copy(steeringRotation).multiply(wheelRotation).multiply(spinRotation);
      matrix.compose(position, presentedRotation, scale);
      tires.setMatrixAt(index, matrix); hubs.setMatrixAt(index, matrix);
    });
    tires.instanceMatrix.needsUpdate = hubs.instanceMatrix.needsUpdate = true;
    group.userData.wheelState = Object.freeze({ distance, steering });
  };
  group.userData.updateTruckWheels(0, 0);
  tires.castShadow = tires.receiveShadow = hubs.castShadow = hubs.receiveShadow = true;
  group.add(tires, hubs); group.userData.wheelPositions = wheelPositions.map(position => position.clone());

  for (const x of [-1.04, 1.04]) {
    const arch = shadowed(new THREE.Mesh(new THREE.TorusGeometry(.58, .085, 6, 14, Math.PI), armyDark));
    arch.name = 'front-wheel-arch'; arch.position.set(x, .53, -1.82); arch.rotation.y = Math.PI / 2; group.add(arch);
    addBox('rear-mudguard', [.18, .13, 2.02], [x, 1.04, 1.32], armyDark);
  }
  addCylinder('exhaust', .055, 1.35, [.86, 1.18, -.25], black, [0, 0, 0], 8);
  addCylinder('spare-wheel', .42, .18, [-1.07, 1.17, -.18], black, [0, 0, Math.PI / 2], 12);
  addBox('left-tail-lamp', [.16, .13, .06], [-.77, .82, 2.83], lamp);
  addBox('right-tail-lamp', [.16, .13, .06], [.77, .82, 2.83], lamp);

  // Damage presentation is deliberately model-local: six trucks can show readable damage
  // without adding an unbounded world particle system. Destroyed trucks use the shared
  // charred-wreck renderer, so these transient meshes are hidden at zero health.
  const damageSmoke = new THREE.Group(); damageSmoke.name = 'engine-damage-smoke';
  const smokeGeometry = new THREE.IcosahedronGeometry(.28, 1);
  for (let index = 0; index < 3; index++) {
    const puff = new THREE.Mesh(smokeGeometry, smoke.clone());
    puff.name = `engine-smoke-puff-${index}`; puff.castShadow = puff.receiveShadow = false;
    damageSmoke.add(puff);
  }
  damageSmoke.visible = true; group.add(damageSmoke);
  const oilLeak = new THREE.Mesh(new THREE.CircleGeometry(.62, 16), oil); oilLeak.name = 'engine-oil-leak';
  oilLeak.rotation.x = -Math.PI / 2; oilLeak.position.set(.28, .025, -1.82);
  oilLeak.castShadow = oilLeak.receiveShadow = false; oilLeak.visible = true; oilLeak.material.opacity = 0; group.add(oilLeak);
  group.userData.updateTruckDamage = (healthRatio, time = 0) => {
    if (![healthRatio, time].every(Number.isFinite) || healthRatio < 0 || healthRatio > 1 || time < 0)
      throw new RangeError('Truck damage presentation requires a health ratio and non-negative time');
    const alive = healthRatio > 0, damaged = alive && healthRatio <= .75, critical = alive && healthRatio <= .38;
    bonnetScorch.material.opacity = damaged ? .8 : 0;
    if (damaged) {
      const severity = Math.min(1, (1 - healthRatio) / .75);
      damageSmoke.children.forEach((puff, index) => {
        const phase = (time * (.34 + index * .035) + index / 3) % 1;
        puff.position.set(.2 + Math.sin(time * .7 + index * 2.1) * (.05 + phase * .1),
          1.62 + phase * (1.1 + severity * .8), -2.06 + Math.cos(time * .55 + index) * .06);
        puff.scale.setScalar(.7 + phase * (1.3 + severity));
        puff.material.opacity = (.13 + severity * .18) * (1 - phase * .72);
      });
      bonnetScorch.material.opacity = .42 + severity * .48;
    } else {
      damageSmoke.children.forEach(puff => { puff.material.opacity = 0; });
    }
    if (critical) {
      oilLeak.material.opacity = .72;
      const size = .7 + Math.min(1, (time % 8) / 8) * .3;
      oilLeak.scale.set(size, size * .72, 1);
    } else oilLeak.material.opacity = 0;
    group.userData.damageState = Object.freeze({ healthRatio, damaged, critical });
  };
  group.userData.updateTruckDamage(1, 0);

  return group;
}
