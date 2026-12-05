export const QUALITY_PRESETS = Object.freeze({
  high: Object.freeze({ pixelRatioCap: 1.6, shadowSize: 4096, smokeBudget: 30 }),
  low: Object.freeze({ pixelRatioCap: 1, shadowSize: 1024, smokeBudget: 10 }),
});
export const QUALITY_EFFECTS = Object.freeze(['shadows', 'fog', 'smoke', 'grain', 'overcast', 'muzzle', 'muzzleLight', 'hitParticles', 'damageVignette']);

// The historical renderer owns one near-detail pool per force. Mountain ambush
// has 186 logical soldiers. Its fluid default keeps two near-detail slots per
// force (four total, below the six-skeleton hard ceiling); automatic pressure
// reduces that to one per force. The pool may never expand during combat.
export function historicalForceDetailLimit(automaticLevel, mountainAmbush = false) {
  if (!Number.isInteger(automaticLevel) || automaticLevel < 0 || automaticLevel > 3 || typeof mountainAmbush !== 'boolean')
    throw new RangeError('Invalid historical detail budget context');
  if (mountainAmbush) return automaticLevel >= 2 ? 1 : 2;
  if (automaticLevel === 3) return 1;
  if (automaticLevel === 2) return 2;
  return undefined;
}

export function qualityProfile(preset, deviceRatio, maxTextureSize) {
  if (!Object.hasOwn(QUALITY_PRESETS, preset)) throw new RangeError(`Unknown quality preset: ${preset}`);
  if (!Number.isFinite(deviceRatio) || deviceRatio <= 0 || !Number.isFinite(maxTextureSize) || maxTextureSize <= 0) throw new RangeError('Invalid renderer capabilities');
  const profile = QUALITY_PRESETS[preset];
  return { ...profile, pixelRatio: Math.min(deviceRatio, profile.pixelRatioCap), shadowSize: Math.min(profile.shadowSize, maxTextureSize) };
}

function reducedSkylineSmoke(smoke, budget) {
  const groups = new Map();
  for (const [index, puff] of smoke.entries()) {
    const id = puff.userData?.homeId;
    if (id == null) return null;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(index);
  }
  const homes = [...groups.values()];
  if (!homes.length) return [];
  const count = Math.max(1, Math.min(homes.length, Math.floor(budget / Math.max(...homes.map(home => home.length)))));
  return Array.from({ length: count }, (_, index) => homes[Math.floor(index * homes.length / count)])
    .flat().slice(0, budget);
}

export function createQualitySettings({ renderer, scene, sun, smoke, grain, deviceRatio = () => window.devicePixelRatio,
  initialPreset = 'low', initialEffects = {}, initialAutomaticLevel = 0, lowMemory = false,
  reducedSmokeAtLevel2 = false }) {
  if (typeof lowMemory !== 'boolean' || typeof reducedSmokeAtLevel2 !== 'boolean')
    throw new TypeError('Invalid startup graphics resource mode');
  if (!Number.isInteger(initialAutomaticLevel) || initialAutomaticLevel < 0 || initialAutomaticLevel > 3)
    throw new RangeError('Invalid startup automatic graphics level');
  qualityProfile(initialPreset, deviceRatio(), renderer.capabilities.maxTextureSize);
  for (const [effect, enabled] of Object.entries(initialEffects)) {
    if (!QUALITY_EFFECTS.includes(effect) || typeof enabled !== 'boolean') throw new RangeError('Unknown initial graphics effect or invalid enabled flag');
  }
  const state = { preset: initialPreset, automaticLevel: initialAutomaticLevel,
    effects: Object.fromEntries(QUALITY_EFFECTS.map(effect => [effect, initialEffects[effect] ?? true])) };
  const fog = scene.fog;
  const effective = () => {
    const preset = lowMemory ? 'low' : state.preset, effects = { ...state.effects };
    if (lowMemory) for (const effect of ['shadows', 'smoke', 'grain', 'muzzleLight']) effects[effect] = false;
    if (state.automaticLevel >= 1) {
      for (const effect of ['grain', 'muzzleLight']) effects[effect] = false;
    }
    if (state.automaticLevel >= 2) effects.smoke = false;
    const profile = qualityProfile(preset, deviceRatio(), renderer.capabilities.maxTextureSize);
    if (state.automaticLevel > 0) {
      profile.shadowSize = Math.min(profile.shadowSize, state.automaticLevel === 1 ? 2048 : 1024);
      profile.smokeBudget = Math.min(profile.smokeBudget, 10);
    }
    if (lowMemory) profile.pixelRatio = Math.min(profile.pixelRatio, .6);
    if (state.automaticLevel >= 3) profile.pixelRatio = Math.min(profile.pixelRatio, .8);
    return { preset, effects, profile };
  };
  const invalidateMaterials = () => scene.traverse(object => {
    if (!object.material) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.needsUpdate = true;
  });
  const releaseShadowMap = () => {
    sun.shadow.map?.dispose();
    sun.shadow.mapPass?.dispose();
    sun.shadow.map = sun.shadow.mapPass = null;
  };
  const apply = () => {
    const { effects, profile } = effective();
    if (renderer.getPixelRatio() !== profile.pixelRatio) renderer.setPixelRatio(profile.pixelRatio);
    const shadersChanged = renderer.shadowMap.enabled !== effects.shadows || Boolean(scene.fog) !== effects.fog;
    if (!effects.shadows || sun.shadow.mapSize.x !== profile.shadowSize) releaseShadowMap();
    sun.shadow.mapSize.set(profile.shadowSize, profile.shadowSize);
    sun.shadow.needsUpdate = true;
    sun.shadow.autoUpdate = state.automaticLevel < 3;
    renderer.shadowMap.enabled = effects.shadows;
    scene.fog = effects.fog ? fog : null;
    const smokeEnabled = effects.smoke || reducedSmokeAtLevel2 && !lowMemory &&
      state.automaticLevel === 2 && state.effects.smoke;
    const budget = smokeEnabled ? Math.min(smoke.length, profile.smokeBudget) : 0;
    const grouped = budget && !effects.smoke ? reducedSkylineSmoke(smoke, budget) : null;
    const indices = new Set(grouped ?? Array.from({ length: budget }, (_, i) => Math.floor(i * smoke.length / budget)));
    smoke.forEach((puff, i) => { puff.visible = indices.has(i); });
    grain.hidden = !effects.grain;
    if (shadersChanged) invalidateMaterials();
  };
  apply();
  let shadowFrame = 0;
  return {
    beginFrame() {
      shadowFrame++;
      if (state.automaticLevel >= 3 && shadowFrame % 4 === 0) sun.shadow.needsUpdate = true;
    },
    setAutomaticLevel(level) {
      if (!Number.isInteger(level) || level < 0 || level > 3) throw new RangeError('Invalid automatic quality level');
      if (level === state.automaticLevel) return;
      state.automaticLevel = level; apply();
    },
    setPreset(preset) {
      qualityProfile(preset, deviceRatio(), renderer.capabilities.maxTextureSize);
      state.preset = preset;
      apply();
    },
    setEffect(effect, enabled) {
      if (!QUALITY_EFFECTS.includes(effect) || typeof enabled !== 'boolean') throw new RangeError('Unknown effect or invalid enabled flag');
      state.effects[effect] = enabled;
      apply();
    },
    resize(width, height) {
      apply();
      renderer.setSize(width, height);
    },
    get snapshot() {
      const { preset, effects, profile } = effective();
      return { preset, effects, automaticLevel: state.automaticLevel, lowMemory,
        requested: { preset: state.preset, effects: { ...state.effects } }, pixelRatio: renderer.getPixelRatio(),
        canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height,
        requestedShadowSize: profile.shadowSize, shadowSize: sun.shadow.mapSize.x,
        shadowMapWidth: sun.shadow.map?.width || 0, shadowsEnabled: renderer.shadowMap.enabled,
        shadowUpdateInterval: state.automaticLevel >= 3 ? 4 : 1,
        fogEnabled: Boolean(scene.fog), visibleSmoke: smoke.filter(puff => puff.visible).length,
        grainEnabled: !grain.hidden, postProcessing: false, textureCount: renderer.info.memory.textures };
    },
  };
}
// ---模块结束---
