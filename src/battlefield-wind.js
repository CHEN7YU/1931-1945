import * as THREE from 'three';
import { valueNoise2D } from './value-noise.js';

export const WIND_PARTICLE_BUDGETS = Object.freeze({
  high: Object.freeze({ leaves: 14, dust: 32, grit: 8 }),
  low: Object.freeze({ leaves: 6, dust: 18, grit: 5 }),
});

export function battlefieldWindStrength(time) {
  if (!Number.isFinite(time) || time < 0) throw new RangeError('Battlefield wind requires non-negative simulation time');
  const phase = (time % 26) / 26;
  const gust = phase < .36 ? Math.sin(Math.PI * phase / .36) ** 2 : 0;
  return .16 + gust * .84;
}

function makeLeafGeometry() {
  const widths = [0, .13, .23, .27, .25, .21, .16, .08, 0];
  const positions = [], colors = [], indices = [];
  for (let row = 0; row < widths.length; row++) {
    const y = row / (widths.length - 1) - .5;
    for (let column = 0; column < 3; column++) {
      const side = column - 1;
      const edge = side < 0 ? 1 : .82 + (row % 3) * .06;
      positions.push(side * widths[row] * edge, y, side * side * (.025 + .025 * Math.sin(row)));
      const shade = column === 1 ? .86 : .66 + (row % 3) * .05;
      colors.push(shade, shade, shade * .94);
    }
    if (row === 0) continue;
    for (let column = 0; column < 2; column++) {
      const a = (row - 1) * 3 + column, b = row * 3 + column;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

function windTravel(time) {
  const duration = 26 * .36, local = Math.min(time % 26, duration);
  const gustArea = Math.floor(time / 26) * duration / 2 + local / 2 -
    Math.sin(2 * Math.PI * local / duration) * duration / (4 * Math.PI);
  return (.12 + .48 * .16) * time + .48 * .84 * gustArea;
}

function makeDustTexture() {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + .5 - size / 2) / (size / 2);
    const dy = (y + .5 - size / 2) / (size / 2);
    const warpX = (valueNoise2D(dx * 2.3 + 6, dy * 3 + 12) - .5) * .25;
    const warpY = (valueNoise2D(dx * 3 + 24, dy * 2.5 + 5) - .5) * .25;
    const shape = Math.max(0, 1 - (dx + warpX) ** 2 - (dy + warpY) ** 2) ** 1.15;
    const noise = valueNoise2D(dx * 3.5 + 14, dy * 4 + 27) * .7 +
      valueNoise2D(dx * 8 + 37, dy * 8 + 9) * .3;
    const opacity = Math.min(1, shape * (.35 + noise * 1.4));
    const offset = (y * size + x) * 4;
    pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 255;
    pixels[offset + 3] = Math.round(opacity * 255);
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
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
    color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: .76, depthWrite: false,
  });
  const dustGeometry = new THREE.PlaneGeometry(1, 1);
  const dustTexture = makeDustTexture();
  const dustMaterial = new THREE.MeshBasicMaterial({
    color: 0xb3a38e, map: dustTexture, side: THREE.DoubleSide, transparent: true, opacity: .19, depthWrite: false,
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
  const leafColors = [0x685844, 0x776b50, 0x574d3e].map(color => new THREE.Color(color));
  const safeSideOffset = value => Math.abs(value) < 3
    ? (value < 0 ? -1 : 1) * (3 + Math.abs(value)) : value;
  const makeParticles = (count, height, size, nearDust = false) => Array.from({ length: count }, (_, index) => {
    const close = nearDust && index < 4;
    const side = (random() - .5) * (close ? 5 : nearDust ? 18 : 25);
    return {
      side: nearDust ? side : safeSideOffset(side),
      ahead: close ? 2.3 + random() * 1.8 : 4 + random() * (nearDust ? 13 : 22),
      height: height[0] + random() * (height[1] - height[0]),
      size: close ? 1.1 + random() * 1.2 : size[0] + random() * (size[1] - size[0]),
      phase: random() * Math.PI * 2,
      speed: .55 + random() * .8,
      tumble: .7 + random() * 1.8,
      bornAt: 0, close,
    };
  });
  const leafParticles = makeParticles(maxBudget.leaves, [.01, .01], [.055, .11]);
  const dustParticles = makeParticles(maxBudget.dust, [.22, .42], [1.8, 3.8], true);
  const gritParticles = makeParticles(maxBudget.grit, [.02, .09], [.025, .065]);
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

  function anchorParticle(particle, camera, time, distance, windX, windZ) {
    const upwind = particle.close ? 1.6 : 0;
    particle.originX = camera.position.x + forward.x * particle.ahead + right.x * particle.side - windX * upwind;
    particle.originZ = camera.position.z + forward.z * particle.ahead + right.z * particle.side - windZ * upwind;
    particle.bornAt = time;
    particle.bornDistance = distance;
  }

  function updateParticles(mesh, particles, camera, time, windX, windZ, type) {
    const activeCount = mesh.count;
    const windAngle = Math.atan2(windZ, windX);
    const cameraAngle = Math.atan2(-forward.x, -forward.z);
    const distanceAtTime = windTravel(time);
    for (let index = 0; index < activeCount; index++) {
      const particle = particles[index];
      if (!Number.isFinite(particle.originX) || time < particle.bornAt)
        anchorParticle(particle, camera, time, distanceAtTime, windX, windZ);
      const speed = type === 'dust' ? 2.4 : type === 'grit' ? 3.2 : 1;
      const travel = (distanceAtTime - particle.bornDistance) * particle.speed * speed;
      let x = particle.originX + windX * travel + Math.sin(time * .8 + particle.phase) * .16;
      let z = particle.originZ + windZ * travel + Math.cos(time * .65 + particle.phase) * .13;
      const dx = x - camera.position.x, dz = z - camera.position.z;
      const lifetime = particle.close ? 3.4 + particle.phase / (Math.PI * 2) * 3.4 : 16;
      if (Math.hypot(dx, dz) > 30 || dx * forward.x + dz * forward.z < -8 || time - particle.bornAt > lifetime) {
        particle.ahead = particle.close ? 3.1 + Math.cos(particle.phase) * .8
          : type === 'dust' ? 10 + Math.cos(particle.phase) * 4 : 12 + Math.cos(particle.phase) * 5;
        particle.side = particle.close ? Math.sin(particle.phase * 1.7) * 2.5
          : type === 'dust' ? Math.sin(particle.phase * 1.7) * 7
          : safeSideOffset(Math.sin(particle.phase * 1.7) * 11);
        anchorParticle(particle, camera, time, distanceAtTime, windX, windZ);
        x = particle.originX;
        z = particle.originZ;
      }
      const floor = groundHeight(x, z);
      if (type === 'leaf') {
        const flutter = time * particle.tumble + particle.phase;
        const cycle = ((time + particle.phase) % 6) / 6;
        const liftPhase = cycle < .16 ? Math.sin(cycle / .16 * Math.PI / 2)
          : cycle < .78 ? ((.78 - cycle) / .62) ** 1.2 : 0;
        const lift = liftPhase * (.12 + strength * .35);
        const nearFade = THREE.MathUtils.clamp((Math.hypot(x - camera.position.x, z - camera.position.z) - 2.5) / 2.5, 0, 1);
        const size = particle.size * nearFade;
        setMatrix(mesh, index, x, floor + particle.height + lift, z, size, size, size,
          Math.PI / 2 + Math.sin(flutter * .8) * liftPhase * (.2 + strength * .7),
          windAngle + particle.phase, flutter * .6);
      } else if (type === 'dust') {
        const nearFade = THREE.MathUtils.clamp((Math.hypot(x - camera.position.x, z - camera.position.z) - 1) / 1.4, 0, 1);
        const age = time - particle.bornAt;
        const lifeFade = particle.close ? THREE.MathUtils.clamp(Math.min(age / .45, (lifetime - age) / .8), 0, 1) : 1;
        const spread = nearFade * lifeFade * (.85 + strength * .3);
        const billow = .88 + Math.sin(time * .7 + particle.phase) * .12;
        setMatrix(mesh, index, x, floor + particle.height + strength * .06, z,
          particle.size * spread, (.3 + particle.size * .22) * spread * billow, 1,
          0, cameraAngle, Math.sin(time * .3 + particle.phase) * .035);
      } else {
        const bounce = Math.max(0, Math.sin(time * particle.tumble + particle.phase)) ** 2;
        setMatrix(mesh, index, x, floor + particle.height + bounce * (.02 + strength * .18), z,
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
      ? { leaves: 0, dust: 7, grit: 1 }
      : automaticLevel >= 2
        ? { leaves: 4, dust: 12, grit: 2 }
        : automaticLevel === 1
          ? { leaves: Math.min(normalBudget.leaves, 8), dust: Math.min(normalBudget.dust, 20),
            grit: Math.min(normalBudget.grit, 4) }
          : normalBudget;
    const visible = active && camera.position.y < 9;
    const debrisStrength = Math.floor(time / 26) % 2 === 0
      ? THREE.MathUtils.smoothstep(strength, .3, .68) : 0;
    for (const [mesh, count] of [[leaves, budget.leaves], [dust, budget.dust], [grit, budget.grit]]) {
      mesh.count = count;
      mesh.visible = visible && count > 0 && (mesh === leaves || debrisStrength > 0);
    }
    if (visible) {
      updateParticles(leaves, leafParticles, camera, time, windX, windZ, 'leaf');
      if (debrisStrength > 0) {
        updateParticles(dust, dustParticles, camera, time, windX, windZ, 'dust');
        updateParticles(grit, gritParticles, camera, time, windX, windZ, 'grit');
      }
      const altitudeFade = THREE.MathUtils.clamp((9 - camera.position.y) / 3, 0, 1);
      dustMaterial.opacity = (.19 + strength * .38) * altitudeFade * debrisStrength;
      leafMaterial.opacity = .76 * altitudeFade;
      gritMaterial.opacity = .84 * altitudeFade * debrisStrength;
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
    leafGeometry.dispose(); dustGeometry.dispose(); dustTexture.dispose(); gritGeometry.dispose();
    leafMaterial.dispose(); dustMaterial.dispose(); gritMaterial.dispose();
  }

  return { leaves, dust, grit, update, attachAudio, dispose, get strength() { return strength; } };
}
