import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { createNraRiflePose } from './nra-rifle-pose.js';
import { createNativePosturePoses } from './nra-posture-pose.js';
import { sampleNraMotion } from './nra-motion.js';
import { rifleWorldModel, syncWorldWeapon } from './rifle-model.js';
import { soldierRifleMuzzle } from './entities.js';
import { createNraForceRenderer, createNraForceRendererAsync } from './nra-force-renderer.js';
import { FIRING_POSES, ownedFiringPose } from './combat-posture.js';
import { createNativeGaitProfile, createNativeGaitProjection, applyNativeUpperBody } from './nra-gait.js';
import { walkHeight } from './ground.js';
import { createHitPoseSampler, readAnatomicalBones } from './soldier-hit-zones.js';
import { createHeadAimProfile, createHeadAimProbe } from './head-aim.js';
import { createCasualtyPose, sampleCasualtyMotion } from './casualties.js';
import { blastCasualty } from './blast-reaction.js';
import { shoulderPocket } from './rifle-contacts.js';
import { createIjaRifleFlag, hasIjaRifleFlag, bakeIjaRifleFlag, updateIjaRifleFlagTime } from './ija-rifle-flag.js';
import { createSihangShieldPose, createSihangSatchel, sihangShieldInstalling } from './sihang-shield-pose.js';
import { createOfficerAppearance } from './officer-appearance.js';
import { nativeSupportWeaponPresentation, nativeEngineerPresentation } from './native-weapon-presentation.js';
import { engineerAssemblyTools } from './engineer.js';
import { createSupportWeaponPose } from './support-weapon-pose.js';
import { recoverCharacterPose } from './character-pose-recovery.js';
import { createRifleState } from './rifle-action.js';

export async function loadIjaCharacter(walkHeightAt = walkHeight, { textureBudget = null, onPoseRecovery = null } = {}) {
  const base = '/assets/game/ija-1938/';
  const response = await fetch(`${base}source.json`);
  if (!response.ok) throw new Error(`Japanese character manifest: HTTP ${response.status}`);
  const source = await response.json();
  if (source.permission?.basis !== 'user-reported-author-phone-consent' || source.historicalAcceptance !== false ||
    source.sourceClothingTexturesIncluded !== false || source.sourceInsigniaIncluded !== false) {
    throw new Error('Japanese adaptation provenance is incomplete');
  }
  const asset = await new GLTFLoader().loadAsync(`${base}character.glb`);
  if (textureBudget) asset.scene.traverse(node => {
    for (const material of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) {
      for (const value of Object.values(material)) if (value?.isTexture) textureBudget.resize(value);
    }
  });
  const normalized = asset.scene, skins = [];
  normalized.rotation.y = Math.PI;
  normalized.traverse(node => { if (node.isSkinnedMesh) { skins.push(node); node.castShadow = node.receiveShadow = true; node.frustumCulled = false; } });
  if (!skins.length || skins[0].skeleton.bones.length !== 65 || !normalized.getObjectByName('near') || !normalized.getObjectByName('far')) {
    throw new Error('Japanese character lacks its inspected skeleton or LODs');
  }
  const canonical = new Map(skins[0].skeleton.bones.map(bone => [bone.name, bone]));
  const postures = createNativePosturePoses(normalized, canonical);
  const pocket = shoulderPocket(canonical.get('RightShoulder').getWorldPosition(new THREE.Vector3()).toArray(),
    canonical.get('RightArm').getWorldPosition(new THREE.Vector3()).toArray(), {
      leftClavicle: canonical.get('LeftShoulder').getWorldPosition(new THREE.Vector3()).toArray(),
      neck: canonical.get('Neck').getWorldPosition(new THREE.Vector3()).toArray(),
      chest: canonical.get('Spine2').getWorldPosition(new THREE.Vector3()).toArray() });
  const motionProfile = { ...createNativeGaitProfile(source.motion.idle, canonical.get('RightArm').getWorldPosition(new THREE.Vector3()).toArray(), pocket),
    restFeet: Object.fromEntries(['Left', 'Right'].map(side => {
      const position = canonical.get(`${side}Foot`).getWorldPosition(new THREE.Vector3());
      return [side.toLowerCase(), { x: position.x, z: position.z }];
    })),
    rifleShoulderContacts: { standing: pocket, ...Object.fromEntries(Object.entries(postures).map(([pose, value]) => [pose, value.pocket])) },
    rifleContacts: { standing: canonical.get('RightArm').getWorldPosition(new THREE.Vector3()).toArray(),
      ...Object.fromEntries(Object.entries(postures).map(([pose, value]) => [pose, value.shoulder])) },
    riflePivots: { standing: canonical.get('Spine').getWorldPosition(new THREE.Vector3()).toArray(),
      ...Object.fromEntries(Object.entries(postures).map(([pose, value]) => [pose, value.pivot])) },
    rifleReloadContacts: { standing: canonical.get('Hips').getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(.12, .11, -.03)).toArray(),
      ...Object.fromEntries(Object.entries(postures).map(([pose, value]) => [pose, value.reloadContact])) },
    leanPivot: canonical.get('Spine').getWorldPosition(new THREE.Vector3()).toArray(),
    ...Object.fromEntries(Object.entries(postures).map(([name, value]) => [name, value.carry])) };
  const clips = new Map(asset.animations.map(clip => [clip.name, clip]));
  if (!clips.get('idle')?.validate()) throw new Error('Japanese character lacks valid native idle');
  const near = normalized.getObjectByName('near'), nearMeshes = skins.filter(mesh => near.getObjectById(mesh.id));
  motionProfile.headAim = createHeadAimProfile(normalized, canonical, clips.get('idle'), postures, nearMeshes);
  const sampleAnatomy = createHitPoseSampler(() => createView());

  function createView(level = 'near') {
    const root = new THREE.Group(), avatar = clone(normalized), meshes = [];
    root.add(avatar);
    avatar.getObjectByName('near').visible = level === 'near';
    avatar.getObjectByName('far').visible = level === 'far';
    avatar.traverseVisible(node => { if (node.isSkinnedMesh) meshes.push(node); });
    const bones = new Map(meshes[0].skeleton.bones.map(bone => [bone.name, bone]));
    root.updateMatrixWorld(true);
    const officer = createOfficerAppearance(root, bones, meshes, 'enemy');
    const restFeet = Object.fromEntries(['Left', 'Right'].map(side =>
      [side, root.worldToLocal(bones.get(`${side}Foot`).getWorldPosition(new THREE.Vector3()))]));
    const animated = ['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'Spine', 'Neck', 'Head']
      .map(name => ({ bone: bones.get(name), rotation: bones.get(name).quaternion.clone(), position: bones.get(name).position.clone() }));
    const gun = rifleWorldModel(level, null, { bayonet: true }), pose = createNraRiflePose(root, bones, gun);
    const engineerTools = engineerAssemblyTools(); engineerTools.visible = false; root.add(engineerTools);
    const satchel = createSihangSatchel(); root.add(satchel);
    const shieldPose = createSihangShieldPose(root, bones, satchel);
    const supportPose = createSupportWeaponPose(root, bones);
    const groundAt = (x, z, referenceY = root.position.y) => walkHeightAt(x, z, referenceY);
    const applyCasualty = createCasualtyPose(root, bones, gun, groundAt);
    const projectGait = createNativeGaitProjection(root, bones, restFeet, groundAt, onPoseRecovery, postures);
    const flag = createIjaRifleFlag(); gun.add(flag);
    const headProbe = createHeadAimProbe(root, bones, meshes);
    const mixer = new THREE.AnimationMixer(meshes[0]);
    const actions = { idle: mixer.clipAction(clips.get('idle')),
      ...Object.fromEntries(Object.entries(postures).map(([name, value]) => [name, mixer.clipAction(value.clip)])) };
    for (const action of Object.values(actions)) { action.play(); action.paused = true; }
    let actorId = null, actor = null, active = 'idle', motion = null, legPose = null, restStance = null, casualtyPose = null;
    root.visible = false;
    return {
      root, motionProfile, createView, sihangShieldPoses: true, officerAppearance: true, supportWeaponPoses: true,
      get drawBatches() {
        let count = 0;
        root.traverseVisible(node => { if (node.isMesh) count += Array.isArray(node.material) ? node.geometry.groups.length : 1; });
        return count;
      },
      optionalAttachments: [{ mesh: flag, enabled: person => hasIjaRifleFlag(person) && !sihangShieldInstalling(person) && !nativeSupportWeaponPresentation(person),
        bake: bakeIjaRifleFlag, update: updateIjaRifleFlagTime },
      { mesh: satchel, enabled: sihangShieldInstalling, includeBank: sihangShieldInstalling },
      officer.attachment],
      createFarView: () => createView('far'),
      prepareVariants({ weaponModel = 'rifle', officer: officerEnabled = false } = {}) {
        officer.restore();
        officer.apply({ team: 'enemy', index: officerEnabled ? 0 : 1, formation: { memberCount: 1 } });
        syncWorldWeapon(gun, createRifleState(weaponModel));
        root.visible = true;
      },
      bind(id) {
        supportPose.reset();
        officer.restore();
        actorId = id; actor = null; root.visible = false; motion = null; casualtyPose = null; flag.visible = false;
        shieldPose.reset();
        gun.visible = true;
        mixer.stopAllAction();
        for (const joint of animated) { joint.rotation.copy(joint.bone.quaternion); joint.position.copy(joint.bone.position); }
        for (const [name, action] of Object.entries(actions)) { action.reset().play(); action.paused = true; action.setEffectiveWeight(name === 'idle' ? 1 : 0); }
      },
      get actorId() { return actorId; },
      get issue() {
        return actor?.health <= 0 ? null : shieldPose.snapshot
          ? shieldPose.snapshot.contactLimited ? '钢板或炸药双手握点超出可达范围' : null
          : supportPose.snapshot ? supportPose.issue : pose.issue;
      },
      update: recoverCharacterPose(root, onPoseRecovery)(function(person, now, controlledId, rifleOperation = undefined) {
        supportPose.reset();
        if (person.team !== 'enemy') throw new Error('Japanese appearance cannot replace a friendly identity');
        actor = person;
        officer.restore(); officer.apply(actor);
        flag.visible = hasIjaRifleFlag(actor);
        updateIjaRifleFlagTime(now);
        root.visible = !actor.vehicleId && (actor.health <= 0 || actor.id !== controlledId);
        const blast = blastCasualty(actor);
        motion = (blast ? sampleCasualtyMotion(blast, 0) : actor.casualty && sampleCasualtyMotion(actor.casualty, now)) ?? sampleNraMotion(actor, true, rifleOperation);
        active = motion.weight > .5 ? motion.jog > .5 ? 'run' : 'walk' : 'idle';
        actions.idle.time = motion.idleTime; actions.idle.setEffectiveWeight(motion.upright);
        for (const stance of Object.keys(FIRING_POSES)) { actions[stance].time = 0; actions[stance].setEffectiveWeight(motion[stance]); }
        for (const joint of animated) { joint.bone.quaternion.copy(joint.rotation); joint.bone.position.copy(joint.position); }
        mixer.update(0);
        for (const joint of animated) { joint.rotation.copy(joint.bone.quaternion); joint.position.copy(joint.bone.position); }
        root.position.copy(actor.position); root.rotation.set(0, actor.heading, 0);
        root.updateMatrixWorld(true);
        ({ legPose, restStance } = projectGait(actor, motion));
        applyNativeUpperBody(root, bones, motion);
        syncWorldWeapon(gun, actor.rifle, motion.automaticReload);
        const engineering = nativeEngineerPresentation(actor);
        pose.update(engineering ? { ...motion, rifleOperation: null } :
          rifleOperation === undefined ? motion : { ...motion, rifleOperation });
        engineerTools.visible = engineering;
        engineerTools.position.copy(gun.position); engineerTools.quaternion.copy(gun.quaternion);
        shieldPose.update(actor, now);
        supportPose.update(actor, now);
        gun.visible = !sihangShieldInstalling(actor) && !nativeSupportWeaponPresentation(actor);
        flag.visible = hasIjaRifleFlag(actor) && gun.visible;
        casualtyPose = blast ? applyCasualty({ ...actor, casualty: blast }, 0) : actor.casualty ? applyCasualty(actor, now) : null;
        if (actor.formation?.sihangDemolition) { gun.visible = false; flag.visible = false; }
      }),
      sampleAnatomy,
      boneMatrix(name) { const bone = bones.get(name); bone.updateWorldMatrix(true, false); return bone.matrixWorld; },
      get anatomy() { return readAnatomicalBones(bones); },
      get snapshot() {
        const point = name => bones.get(name).getWorldPosition(new THREE.Vector3()).toArray();
        return { actorId, uniform: 'ija1938', level, active, visible: root.visible, stance: actor?.stance ?? 'standing',
          firingPose: actor ? ownedFiringPose(actor) : null,
          rifleFlag: flag.visible, bayonet: gun.getObjectByName('fixed-bayonet').visible, proportions: source.proportions,
          animationSources: Object.values(actions).map(action => action.getClip().name),
          gait: motion ? { source: 'native-foot-cycle', style: motion.travelStyle, runStride: motion.runStride,
            walkStride: motion.walkStride, runContact: motion.runContact, weight: motion.weight, speed: motion.speed,
            bodyLean: motion.bodyLean, legPose, restStance } : null,
          position: root.position.toArray(), head: point('Head'), headTop: point('HeadTop_End'), hips: point('Hips'),
          leftKnee: point('LeftLeg'), rightKnee: point('RightLeg'),
          leftFoot: point('LeftFoot'), rightFoot: point('RightFoot'),
          riflePose: pose.snapshot, issue: this.issue, logicalMuzzle: actor ? soldierRifleMuzzle(actor) : null,
          headAim: motion?.headAim && actor?.health > 0 ? headProbe(motion.headAim, motion) : null,
          casualty: casualtyPose,
          officer: officer.snapshot,
          supportGrip: supportPose.snapshot,
          ...(shieldPose.snapshot ? { shieldCarry: shieldPose.snapshot } : {}),
          soldier: actor ? { id: actor.id, health: actor.health, ammo: actor.rifle.ammo, shots: actor.rifle.shots } : null,
          geometry: source.levels[level], historicalAcceptance: false };
      },
    };
  }
  return createView();
}

export function createIjaForceRenderer(scene, camera, template, capacity = 330) {
  return createNraForceRenderer(scene, camera, template, capacity, { team: 'enemy', uniform: 'ija1938' });
}

export function createIjaForceRendererAsync(scene, camera, template, capacity = 330, options = {}) {
  return createNraForceRendererAsync(scene, camera, template, capacity, { ...options, team: 'enemy', uniform: 'ija1938' });
}
