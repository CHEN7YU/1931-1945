import * as THREE from 'three';

export const WIND_PARTICLE_BUDGETS = Object.freeze({
  high: Object.freeze({ leaves: 14, dust: 24, grit: 6 }),
  low: Object.freeze({ leaves: 6, dust: 12, grit: 3 }),
});

export function battlefieldWindStrength(time) {
  if (!Number.isFinite(time) || time < 0) throw new RangeError('Battlefield wind requires non-negative simulation time');
  const phase = (time % 26) / 26;
  const gust = phase < .36 ? Math.sin(Math.PI * phase / .36) ** 2 : 0;
  return .16 + gust * .84;
}

function makeLeafGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -.5);
  shape.quadraticCurveTo(.48, -.35, .5, 0);
  shape.quadraticCurveTo(.38, .4, 0, .5);
  shape.quadraticCurveTo(-.38, .4, -.5, 0);
  shape.quadraticCurveTo(-.48, -.35, 0, -.5);
  return new THREE.ShapeGeometry(shape);
}

function seededRandom(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function createBattlefieldWind(scene, groundHeight, { lowMemory = false } = {}) {
  if (!scene?.isScene || typeof groundHeight !== 'function' || typeof lowMemory !== 'boolean')
    throw new TypeError('Battlefield wind requires a scene, terrain height function and memory profile');

  const maxBudget = lowMemory ? WIND_PARTICLE_BUDGETS.low : WIND_PARTICLE_BUDGETS.high;
  const leafGeometry = makeLeafGeometry();
  const leafMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: .76, depthWrite: false,
  });
  const dustGeometry = new THREE.PlaneGeometry(1, 1);
  const dustMaterial = new THREE.MeshBasicMaterial({
    color: 0xb9a17b, side: THREE.DoubleSide, transparent: true, opacity: .19, depthWrite: false,
  });
  const gritGeometry = new THREE.IcosahedronGeometry(1, 0);
  const gritMaterial = new THREE.MeshBasicMaterial({ color: 0x796c56, transparent: true, opacity: .84 });
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, maxBudget.leaves);
  const dust = new THREE.InstancedMesh(dustGeometry, dustMaterial, maxBudget.dust);
  const grit = new THREE.InstancedMesh(gritGeometry, gritMaterial, maxBudget.grit);
  for (const mesh of [leaves, dust, grit]) {
    mesh.name = 'battlefield-wind';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
  }
  const random = seededRandom(193812);
  const leafColors = [0x80563c, 0x96704b, 0x75614a].map(color => new THREE.Color(color));
  const safeSideOffset = value => Math.abs(value) < 3
    ? (value < 0 ? -1 : 1) * (3 + Math.abs(value)) : value;
  const makeParticles = (count, height, size) => Array.from({ length: count }, () => ({
    side: safeSideOffset((random() - .5) * 25),
    ahead: 4 + random() * 22,
    height: height[0] + random() * (height[1] - height[0]),
    size: size[0] + random() * (size[1] - size[0]),
    phase: random() * Math.PI * 2,
    speed: .55 + random() * .8,
    tumble: .7 + random() * 1.8,
    bornAt: 0,
  }));
  const leafParticles = makeParticles(maxBudget.leaves, [.9, 2.8], [.1, .2]);
  const dustParticles = makeParticles(maxBudget.dust, [.035, .24], [.28, .85]);
  const gritParticles = makeParticles(maxBudget.grit, [.02, .09], [.018, .045]);
  for (let index = 0; index < leafParticles.length; index++)
    leaves.setColorAt(index, leafColors[index % leafColors.length]);
  leaves.instanceColor.needsUpdate = true;
  const dummy = new THREE.Object3D();
  const forward = new THREE.Vector3(), right = new THREE.Vector3();
  let audio = null, lastAudioGain = -1;
  let strength = .16;

  function setMatrix(mesh, index, x, y, z, scaleX, scaleY, scaleZ, rotationX, rotationY, rotationZ) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rotationX, rotationY, rotationZ);
    dummy.scale.set(scaleX, scaleY, scaleZ);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function updateParticles(mesh, particles, camera, time, windX, windZ, type) {
    const activeCount = mesh.count;
    const windAngle = Math.atan2(windZ, windX);
    for (let index = 0; index < activeCount; index++) {
      const particle = particles[index];
      if (!Number.isFinite(particle.originX)) {
        particle.originX = camera.position.x + forward.x * particle.ahead + right.x * particle.side;
        particle.originZ = camera.position.z + forward.z * particle.ahead + right.z * particle.side;
        particle.bornAt = time;
      }
      let travel = (time - particle.bornAt) * particle.speed * (.12 + strength * .48);
      let x = particle.originX + windX * travel + Math.sin(time * .8 + particle.phase) * .16;
      let z = particle.originZ + windZ * travel + Math.cos(time * .65 + particle.phase) * .13;
      const dx = x - camera.position.x, dz = z - camera.position.z;
      if (Math.hypot(dx, dz) > 30 || dx * forward.x + dz * forward.z < -8 || time - particle.bornAt > 16) {
        particle.ahead = 12 + Math.cos(particle.phase) * 5;
        particle.side = safeSideOffset(Math.sin(particle.phase * 1.7) * 11);
        particle.originX = camera.position.x + forward.x * particle.ahead + right.x * particle.side;
        particle.originZ = camera.position.z + forward.z * particle.ahead + right.z * particle.side;
        particle.bornAt = time;
        x = particle.originX;
        z = particle.originZ;
      }
      const floor = groundHeight(x, z);
      if (type === 'leaf') {
        const flutter = time * particle.tumble + particle.phase;
        setMatrix(mesh, index, x, floor + particle.height + Math.sin(flutter) * .18, z,
          particle.size, particle.size * .58, particle.size * .1,
          Math.sin(flutter * .7) * .9, windAngle + particle.phase, Math.cos(flutter) * .8);
      } else if (type === 'dust') {
        setMatrix(mesh, index, x, floor + particle.height, z,
          particle.size, .025 + particle.size * .045, 1,
          -.15, windAngle + Math.sin(time + particle.phase) * .16, .12);
      } else {
        const bounce = Math.abs(Math.sin(time * particle.tumble + particle.phase));
        setMatrix(mesh, index, x, floor + particle.height + bounce * .08, z,
          particle.size, particle.size * (.75 + bounce * .3), particle.size,
          time * particle.tumble, windAngle, time * particle.tumble * .7);
      }
    }
    mesh.instanceMatrix.needsUpdate = activeCount > 0;
  }

  function attachAudio(context, noiseBuffer, output) {
    if (!context?.createBufferSource || !noiseBuffer || !output?.connect)
      throw new TypeError('Wind audio requires an audio context, noise buffer and effects output');
    if (audio) {
      if (audio.context !== context) throw new Error('Wind audio is already attached to another context');
      return;
    }
    const source = context.createBufferSource(), lowpass = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = noiseBuffer;
    source.loop = true;
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 620;
    lowpass.Q.value = .45;
    gain.gain.value = .0001;
    source.connect(lowpass).connect(gain).connect(output);
    source.start();
    audio = { context, source, lowpass, gain };
  }

  function updateAudio(active, gust) {
    if (!audio || audio.context.state !== 'running') return;
    const target = active ? .012 + gust * .019 : .0001;
    if (Math.abs(target - lastAudioGain) < .0015) return;
    audio.gain.gain.setTargetAtTime(target, audio.context.currentTime, .35);
    lastAudioGain = target;
  }

  function update(camera, time, { active = true, preset = 'high', automaticLevel = 0 } = {}) {
    if (!camera?.isCamera || !Number.isFinite(time) || time < 0 ||
      typeof active !== 'boolean' || !['high', 'low'].includes(preset) ||
      !Number.isInteger(automaticLevel) || automaticLevel < 0 || automaticLevel > 3)
      throw new RangeError('Invalid battlefield wind update');
    strength = battlefieldWindStrength(time);
    const gustAngle = Math.sin(time * .018) * .28;
    const windX = Math.cos(gustAngle), windZ = Math.sin(gustAngle);
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    right.set(-forward.z, 0, forward.x);

    const normalBudget = preset === 'low' || lowMemory ? WIND_PARTICLE_BUDGETS.low : WIND_PARTICLE_BUDGETS.high;
    const budget = automaticLevel >= 3
      ? { leaves: 0, dust: 5, grit: 0 }
      : automaticLevel >= 2
        ? { leaves: 4, dust: 8, grit: 0 }
        : automaticLevel === 1
          ? { leaves: Math.min(normalBudget.leaves, 8), dust: Math.min(normalBudget.dust, 14), grit: 2 }
          : normalBudget;
    const visible = active && camera.position.y < 9;
    for (const [mesh, count] of [[leaves, budget.leaves], [dust, budget.dust], [grit, budget.grit]]) {
      mesh.count = count;
      mesh.visible = visible && count > 0;
    }
    if (visible) {
      updateParticles(leaves, leafParticles, camera, time, windX, windZ, 'leaf');
      updateParticles(dust, dustParticles, camera, time, windX, windZ, 'dust');
      updateParticles(grit, gritParticles, camera, time, windX, windZ, 'grit');
      const altitudeFade = THREE.MathUtils.clamp((9 - camera.position.y) / 3, 0, 1);
      dustMaterial.opacity = .19 * altitudeFade;
      leafMaterial.opacity = .76 * altitudeFade;
      gritMaterial.opacity = .84 * altitudeFade;
    }
    updateAudio(active && visible, strength);
    return { strength, gust: strength > .62, active: visible, budget: { ...budget } };
  }

  function dispose() {
    audio?.source.stop();
    audio?.source.disconnect();
    audio?.lowpass.disconnect();
    audio?.gain.disconnect();
    for (const mesh of [leaves, dust, grit]) {
      scene.remove(mesh);
      mesh.dispose();
    }
    leafGeometry.dispose(); dustGeometry.dispose(); gritGeometry.dispose();
    leafMaterial.dispose(); dustMaterial.dispose(); gritMaterial.dispose();
  }

  return { leaves, dust, grit, update, attachAudio, dispose, get strength() { return strength; } };
}
