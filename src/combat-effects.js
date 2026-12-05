import * as THREE from 'three';
import { PARTICLE_LIMITS, createParticleState, emitCombatParticles, emitFieldGunMuzzleParticles, emitExplosionParticles, advanceCombatParticles, clearCombatParticles, trimCombatParticles } from './combat-particles.js';
import { createTankFireEffects } from './tank-fire.js';
import { createAircraftSmokeEffects } from './aircraft-smoke.js';
import { createPresentationView } from './presentation-view.js';
import { valueNoise2D as cloudNoise } from './value-noise.js';
import { blastProfile } from './blast-profiles.js';
import { createBombAftermath } from './bomb-aftermath.js';

const colors = { stone: 0xada695, soil: 0x83715a, wood: 0x796048, generic: 0x96968b, muzzle: 0xb7b6b0,
  blood: 0x8e2028,
  'blast-dust': 0x9b8a6e, 'blast-smoke': 0x666560, 'blast-flash': 0xffc575,
  'blast-fire': 0xff8a24, 'blast-soot': 0x292724, 'blast-wave': 0xc9b58e };
const fragmentColors = Object.fromEntries(Object.entries(colors).map(([name, value]) => [name, new THREE.Color(value)]));
export function impactKind(object) {
  const surface = object.material?.userData.surface;
  if (surface === 'earth') return 'soil';
  if (['brick', 'plaster', 'tiles', 'paving'].includes(surface)) return 'stone';
  if (surface === 'timber') return 'wood';
  return 'generic';
}

export function captureImpact(hit, incoming) {
  if (!hit.face) {
    if (!hit.object.userData.actor) throw new Error(`Mesh impact is missing its face normal: ${hit.object.type}`);
    if (!Number.isFinite(incoming.lengthSq()) || incoming.lengthSq() < 1e-10) throw new RangeError('Analytical body impact requires a finite incoming direction');
    const normal = incoming.clone().normalize().negate();
    return { kind: 'generic', position: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      normal: { x: normal.x, y: normal.y, z: normal.z } };
  }
  const matrix = hit.object.matrixWorld.clone();
  if (hit.instanceId !== undefined) {
    const instance = new THREE.Matrix4(); hit.object.getMatrixAt(hit.instanceId, instance); matrix.multiply(instance);
  }
  const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)).normalize();
  if (normal.dot(incoming) > 0) normal.negate();
  return { kind: impactKind(hit.object), position: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: normal.x, y: normal.y, z: normal.z } };
}

export function createCombatEffects(scene, camera, groundHeight, isGround = () => true) {
  const state = createParticleState(), transform = new THREE.Object3D();
  const view = createPresentationView(camera);
  const fragments = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ roughness: 1 }), PARTICLE_LIMITS.fragments);
  fragments.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  fragments.setColorAt(0, fragmentColors.generic);
  fragments.frustumCulled = false; fragments.count = 0; fragments.receiveShadow = true;
  scene.add(fragments);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d'), gradient = context.createRadialGradient(64, 64, 0, 64, 64, 63);
  gradient.addColorStop(0, 'rgba(255,255,255,.55)'); gradient.addColorStop(.35, 'rgba(255,255,255,.3)'); gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient; context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  const blastSize = 256, blastPixels = new Uint8Array(blastSize * blastSize * 4), firePixels = new Uint8Array(blastSize * blastSize * 4);
  const shellPixels = new Uint8Array(blastSize * blastSize * 4);
  for (let y = 0; y < blastSize; y++) for (let x = 0; x < blastSize; x++) {
    const sx = x * 128 / blastSize, sy = y * 128 / blastSize;
    const nx = (x + .5 - blastSize / 2) / (blastSize / 2), ny = (y + .5 - blastSize / 2) / (blastSize / 2), r = Math.hypot(nx, ny);
    const lobes = .10 * Math.sin(Math.atan2(ny, nx) * 7 + .7) + .05 * Math.sin(Math.atan2(ny, nx) * 11);
    const noise = .45 + .35 * cloudNoise(sx * .06, sy * .06) +
      .18 * cloudNoise(sx * .13 + 19, sy * .13) + .12 * cloudNoise(sx * .27, sy * .27 + 31) +
      .04 * cloudNoise(sx * .57 + 47, sy * .57);
    const edge = Math.max(0, Math.min(1, (.98 - r) * 8));
    const density = Math.max(0, Math.min(1, (1 + lobes - r) * 3)) * noise * edge;
    const i = (y * blastSize + x) * 4, shade = Math.min(255, 190 + Math.round(noise * 55));
    blastPixels.set([shade, shade, shade, Math.round(density * 195)], i);
    shellPixels.set([shade, shade, shade, Math.min(255, Math.round(Math.max(0, density) ** .7 * 245))], i);
    const heat = Math.max(0, Math.min(1, (1 - r * 1.5) * noise));
    firePixels.set([255, Math.round(95 + heat * 160), Math.round(12 + heat * 200), Math.round(density * 220)], i);
  }
  const blastTexture = new THREE.DataTexture(blastPixels, blastSize, blastSize);
  blastTexture.magFilter = THREE.LinearFilter; blastTexture.needsUpdate = true;
  const shellTexture = new THREE.DataTexture(shellPixels, blastSize, blastSize);
  shellTexture.magFilter = THREE.LinearFilter; shellTexture.needsUpdate = true;
  const fireTexture = new THREE.DataTexture(firePixels, blastSize, blastSize);
  fireTexture.magFilter = THREE.LinearFilter; fireTexture.needsUpdate = true;
  const tankFire = createTankFireEffects(scene, camera, blastTexture);
  const aircraftSmoke = createAircraftSmokeEffects(scene, blastTexture);
  const bombAftermath = createBombAftermath(scene, view, groundHeight, shellTexture);
  const clouds = Array.from({ length: PARTICLE_LIMITS.clouds + PARTICLE_LIMITS.fieldGunClouds }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0 }));
    sprite.visible = false; scene.add(sprite); return sprite;
  });
  const waveGeometry = new THREE.RingGeometry(.85, 1, 64);
  const waves = Array.from({ length: PARTICLE_LIMITS.clouds }, () => {
    const mesh = new THREE.Mesh(waveGeometry, new THREE.MeshBasicMaterial({ color: colors['blast-wave'],
      transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 }));
    mesh.rotation.x = -Math.PI / 2; mesh.visible = false; scene.add(mesh); return mesh;
  });
  const lights = Array.from({ length: PARTICLE_LIMITS.lights }, () => {
    const light = new THREE.PointLight(0xffc68b, 0, 3, 2);
    light.castShadow = false; light.visible = false; scene.add(light); return light;
  });
  let settings = null, lastImpact = null, lastExplosion = null, presentationPasses = 0;
  const display = () => {
    view.update();
    bombAftermath.display(state.time, settings?.preset === 'low');
    presentationPasses++;
    fragments.count = 0;
    for (const particle of state.fragments) {
      if (!view.intersects(particle, particle.size)) continue;
      transform.position.set(particle.x, particle.y, particle.z);
      transform.rotation.set(particle.spin + particle.age * 5, particle.spin, particle.age * 8);
      transform.scale.setScalar(particle.size * Math.min(1, (1 - particle.age / particle.life) * 4));
      transform.updateMatrix();
      fragments.setMatrixAt(fragments.count, transform.matrix);
      fragments.setColorAt(fragments.count++, fragmentColors[particle.kind]);
    }
    if (fragments.count) {
      fragments.instanceMatrix.needsUpdate = true;
      if (fragments.instanceColor) fragments.instanceColor.needsUpdate = true;
    }
    clouds.forEach((sprite, index) => {
      const cloud = index < PARTICLE_LIMITS.clouds ? state.clouds[index] : state.fieldGunClouds[index - PARTICLE_LIMITS.clouds];
      const wave = waves[index], shockwave = cloud?.kind === 'blast-wave';
      const visible = Boolean(cloud) && view.intersects(cloud, cloud.size * 4);
      sprite.visible = visible && !shockwave;
      if (wave) wave.visible = visible && Boolean(shockwave);
      if (!visible) return;
      const t = cloud.age / cloud.life;
      if (shockwave) {
        wave.position.set(cloud.x, cloud.normal ? cloud.y : groundHeight(cloud.x, cloud.z) + .06, cloud.z);
        if (cloud.normal) wave.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1),
          new THREE.Vector3(cloud.normal.x, cloud.normal.y, cloud.normal.z));
        else wave.rotation.set(-Math.PI / 2, 0, 0);
        wave.scale.setScalar(cloud.size * (.25 + t * 1.8));
        wave.material.opacity = (cloud.baseOpacity ?? .36) * (1 - t) ** 2;
        return;
      }
      const blast = cloud.kind.startsWith('blast-');
      const shell = blast && cloud.style === 'tank-shell';
      const fire = cloud.kind === 'blast-fire', smoke = cloud.kind === 'blast-smoke' || cloud.kind === 'blast-soot';
      sprite.material.map = fire ? fireTexture : shell ? shellTexture : blast ? blastTexture : texture;
      sprite.position.set(cloud.x, cloud.y, cloud.z);
      sprite.scale.set(cloud.size * (1 + t * (fire ? 1.3 : blast ? 3.2 : 2)),
        cloud.size * (1 + t * (fire ? 1.7 : cloud.kind === 'blast-dust' ? 1.1 : 2.4)), 1);
      sprite.material.color.setHex(colors[cloud.kind]);
      if (shell && smoke) sprite.material.color.setHex(0x454239);
      sprite.material.opacity = (shell ? .96 : blast ? .62 : cloud.kind === 'blood' ? .55 : .28) * (1 - t) *
        (smoke ? Math.min(1, (shell ? .35 : .2) + t * 7) : 1);
      const flash = cloud.kind === 'muzzle' && cloud.age < .05 || cloud.kind === 'blast-flash';
      sprite.material.blending = flash || fire ? THREE.AdditiveBlending : THREE.NormalBlending;
      if (flash) { sprite.material.color.setHex(cloud.kind === 'muzzle' ? 0xffdfa0 : 0xffc575); sprite.material.opacity = .85 * (1 - t); }
      if (fire) {
        sprite.material.color.setRGB(1, .9 * (1 - t) + .1, .6 * (1 - t) + .1);
        sprite.material.opacity = .7 * (1 - t) ** .7;
      }
      sprite.material.toneMapped = !flash && !fire;
      sprite.material.rotation = cloud.rotation;
    });
    lights.forEach((light, index) => {
      const pulse = state.lights[index];
      // Keep a fixed shader light count during high-quality combat; inactive lights emit zero.
      light.visible = Boolean(settings && settings.preset !== 'low' && settings.effects.muzzle);
      light.intensity = settings?.effects.muzzleLight && pulse && view.intersects(pulse, pulse.distance ?? 3)
        ? (pulse.intensity ?? 9) * (1 - pulse.age / pulse.life) : 0;
      light.distance = pulse?.distance ?? 3;
      if (pulse) light.position.set(pulse.x, pulse.y, pulse.z);
    });
  };
  const configure = value => {
    settings = value;
    tankFire.configure(value);
    aircraftSmoke.configure(value);
    const low = settings.preset === 'low';
    trimCombatParticles(state, { fragments: settings.effects.hitParticles ? low ? 32 : PARTICLE_LIMITS.fragments : 0,
      clouds: low ? 6 : PARTICLE_LIMITS.clouds, fieldGunClouds: low ? 7 : PARTICLE_LIMITS.fieldGunClouds,
      lights: low || !settings.effects.muzzle || !settings.effects.muzzleLight ? 0 : PARTICLE_LIMITS.lights },
    cloud => cloud.kind === 'muzzle' || cloud.style === 'field-gun-muzzle' ? settings.effects.muzzle : Boolean(blastProfile(cloud.style)) || settings.effects.hitParticles);
    display();
  };
  const emit = (position, normal, kind, time) => {
    const low = settings.preset === 'low', muzzle = kind === 'muzzle', blood = kind === 'blood';
    emitCombatParticles(state, position, normal, kind, {
      fragmentCount: muzzle ? 0 : blood ? low ? 2 : 5 : low ? 3 : 8,
      fragmentLimit: low ? 32 : PARTICLE_LIMITS.fragments,
      clouds: muzzle || blood || !low, cloudLimit: low ? 6 : PARTICLE_LIMITS.clouds,
      lightLimit: !blood && !low && settings.effects.muzzleLight ? PARTICLE_LIMITS.lights : 0,
      time,
    });
  };
  const update = (dt, time, vehicles = []) => {
    advanceCombatParticles(state, dt, groundHeight, time);
    // Both effects must see the same registry, including single-use Map iterators.
    const vehicleList = Array.isArray(vehicles) ? vehicles : [...vehicles];
    tankFire.update(vehicleList, time);
    aircraftSmoke.update(vehicleList, time);
    display();
  };
  return {
    prepareBattleViews() {
      const point = camera.position.clone().add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5));
      const objects = [...clouds.slice(0, 4), waves[0]], saved = objects.map(object => ({
        object, visible: object.visible, position: object.position.clone(), scale: object.scale.clone(),
        quaternion: object.quaternion.clone(), map: object.material.map, opacity: object.material.opacity,
        toneMapped: object.material.toneMapped, blending: object.material.blending,
      }));
      for (const [index, object] of objects.entries()) {
        object.visible = true; object.position.copy(point); object.scale.setScalar(.3);
        object.material.opacity = .1;
        if (index < 4) {
          object.material.map = [texture, blastTexture, fireTexture, shellTexture][index];
          object.material.toneMapped = index !== 2;
          object.material.blending = index === 2 ? THREE.AdditiveBlending : THREE.NormalBlending;
        }
      }
      const count = fragments.count, matrix = new THREE.Matrix4();
      fragments.getMatrixAt(0, matrix);
      fragments.setMatrixAt(0, new THREE.Matrix4().compose(point, new THREE.Quaternion(), new THREE.Vector3(.1, .1, .1)));
      fragments.count = Math.max(1, count); fragments.instanceMatrix.needsUpdate = true;
      const restoreTank = tankFire.prepareBattleViews(), restoreAircraft = aircraftSmoke.prepareBattleViews(camera);
      const restoreBomb = bombAftermath.prepareBattleViews(point);
      return () => {
        restoreBomb(); restoreAircraft(); restoreTank();
        fragments.count = count; fragments.setMatrixAt(0, matrix); fragments.instanceMatrix.needsUpdate = true;
        for (const item of saved) {
          const { object } = item;
          object.visible = item.visible; object.position.copy(item.position); object.scale.copy(item.scale);
          object.quaternion.copy(item.quaternion);
          Object.assign(object.material, { map: item.map, opacity: item.opacity,
            toneMapped: item.toneMapped, blending: item.blending });
        }
      };
    },
    configure,
    async prepare(renderer) {
      if (!renderer?.compileAsync) throw new TypeError('Combat effect preparation requires a WebGL renderer');

      // Upload every cloud texture while the loading screen is still active.
      // WebGLRenderer otherwise defers DataTexture allocation until the first
      // truck blast, which can turn that explosion into a multi-second frame.
      if (typeof renderer.initTexture === 'function') {
        for (const map of [texture, blastTexture, shellTexture, fireTexture]) renderer.initTexture(map);
      }

      // Explosion clouds also introduce normal/additive and tone-mapped shader
      // variants. Make one representative of each variant compile up front,
      // then restore the live particle pool exactly as it was.
      const samples = [
        { sprite: clouds[0], map: texture, blending: THREE.NormalBlending, toneMapped: true },
        { sprite: clouds[1], map: blastTexture, blending: THREE.NormalBlending, toneMapped: true },
        { sprite: clouds[2], map: fireTexture, blending: THREE.AdditiveBlending, toneMapped: false },
      ];
      const saved = samples.map(({ sprite }) => ({ visible: sprite.visible, position: sprite.position.clone(),
        scale: sprite.scale.clone(), map: sprite.material.map, blending: sprite.material.blending,
        toneMapped: sprite.material.toneMapped, opacity: sprite.material.opacity }));
      const waveVisible = waves[0].visible, fragmentCount = fragments.count;
      try {
        samples.forEach(({ sprite, map, blending, toneMapped }, index) => {
          sprite.visible = true; sprite.position.set(index - 1, 1.4, -4); sprite.scale.setScalar(.5);
          sprite.material.map = map; sprite.material.blending = blending;
          sprite.material.toneMapped = toneMapped; sprite.material.opacity = .5;
          sprite.material.needsUpdate = true;
        });
        waves[0].visible = true; waves[0].position.set(0, .1, -4);
        fragments.count = 1; fragments.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 1, -4));
        fragments.instanceMatrix.needsUpdate = true;
        await renderer.compileAsync(scene, camera);
      } finally {
        samples.forEach(({ sprite }, index) => {
          const state = saved[index];
          sprite.visible = state.visible; sprite.position.copy(state.position); sprite.scale.copy(state.scale);
          sprite.material.map = state.map; sprite.material.blending = state.blending;
          sprite.material.toneMapped = state.toneMapped; sprite.material.opacity = state.opacity;
          sprite.material.needsUpdate = true;
        });
        waves[0].visible = waveVisible; fragments.count = fragmentCount;
      }
      return { textures: 4, shaderVariants: samples.length + 2 };
    },
    muzzle(position, direction, time) {
      if (!settings.effects.muzzle || camera.position.distanceTo(position) > 35) return;
      emit(position, direction, 'muzzle', time);
    },
    fieldGunMuzzle(position, direction, base, time) {
      if (!settings.effects.muzzle || camera.position.distanceTo(position) > 100) return;
      emitFieldGunMuzzleParticles(state, position, direction, base, time,
        { low: settings.preset === 'low', lights: settings.effects.muzzleLight });
    },
    hit(impact, time) {
      const position = new THREE.Vector3(impact.position.x, impact.position.y, impact.position.z);
      if (!settings.effects.hitParticles || camera.position.distanceTo(position) > 100) return;
      const normal = new THREE.Vector3(impact.normal.x, impact.normal.y, impact.normal.z);
      lastImpact = { kind: impact.kind, position: position.toArray(), normal: normal.toArray() };
      emit(position, normal, impact.kind, time);
    },
    blood(position, direction, time) {
      const point = new THREE.Vector3(position.x, position.y, position.z);
      if (!settings.effects.hitParticles || camera.position.distanceTo(point) > 100) return;
      lastImpact = { kind: 'blood', position: point.toArray(), normal: [direction.x, direction.y, direction.z] };
      emit(point, direction, 'blood', time);
    },
    explosion(position, time, radius = 7, style = 'default', surface = null) {
      const visible = (Boolean(blastProfile(style)) || settings.effects.hitParticles) &&
        camera.position.distanceTo(position) <= (style === 'aircraft-hit' ? 600 : style === 'aircraft-bomb' ? 280 : style === 'tank-shell' ? 200 : 140);
      lastExplosion = { time, style, radius, position: position.toArray(), rendered: visible,
        surface: surface ? { kind: surface.kind, normal: { ...surface.normal } } : null };
      const aftermath = ['aircraft-bomb', 'tank-shell', 'explosive-pack', 'mortar', 'grenade-discharger', 'grenade'].includes(style);
      if (aftermath && (surface ? surface.kind === 'soil' || surface.kind === 'stone' && surface.normal.y > .7 &&
        Math.abs(position.y - groundHeight(position.x, position.z)) <= .4
        : Math.abs(position.y - groundHeight(position.x, position.z)) <= .4) && isGround(position.x, position.z)) {
        bombAftermath.add(position, time, style);
      }
      if (!visible) return;
      emitExplosionParticles(state, position, time, { low: settings.preset === 'low', radius, lights: settings.effects.muzzleLight, style,
        debris: settings.effects.hitParticles,
        ...(surface ? { material: surface.kind, normal: surface.normal } : {}) });
    },
    update,
    render(time, vehicles = []) { update(time - state.time, time, vehicles); },
    clear() { clearCombatParticles(state); tankFire.clear(); aircraftSmoke.clear(); bombAftermath.clear(); lastImpact = lastExplosion = null; presentationPasses = 0; display(); },
    get snapshot() {
      const allClouds = [...state.clouds, ...state.fieldGunClouds];
      return { fragments: state.fragments.length, clouds: allClouds.length, lights: state.lights.length,
        renderedFragments: fragments.count, renderedClouds: clouds.filter(sprite => sprite.visible).length + waves.filter(mesh => mesh.visible).length,
        fieldGunClouds: state.fieldGunClouds.length,
        renderedFieldGunClouds: clouds.slice(PARTICLE_LIMITS.clouds).filter(sprite => sprite.visible).length,
        blastClouds: allClouds.filter(cloud => cloud.kind.startsWith('blast-')).length,
        fireClouds: allClouds.filter(cloud => cloud.kind === 'blast-fire').length,
        sootClouds: allClouds.filter(cloud => cloud.kind === 'blast-soot').length,
        shellClouds: allClouds.filter(cloud => cloud.kind.startsWith('blast-') && cloud.style === 'tank-shell').length,
        lastExplosion: lastExplosion ? { ...lastExplosion, position: [...lastExplosion.position],
          projected: new THREE.Vector3(...lastExplosion.position).project(camera).toArray(),
          surface: lastExplosion.surface ? { kind: lastExplosion.surface.kind, normal: { ...lastExplosion.surface.normal } } : null } : null,
        shockwaves: waves.filter(mesh => mesh.visible).length,
        tankFire: tankFire.snapshot,
        aircraftSmoke: aircraftSmoke.snapshot,
        bombAftermath: bombAftermath.snapshot,
        visibleLights: lights.filter(light => light.visible && light.intensity > 0).length,
        shaderLights: lights.filter(light => light.visible).length, pointLightShadows: lights.some(light => light.castShadow),
        limits: { ...PARTICLE_LIMITS }, emitted: state.emitted, presentationPasses,
        muzzleLightIntensity: lights.reduce((sum, light) => sum + light.intensity, 0),
        lastImpact: lastImpact ? { ...lastImpact, position: [...lastImpact.position], normal: [...lastImpact.normal] } : null };
    },
  };
}
// ---模块结束---
