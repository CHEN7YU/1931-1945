import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

assert.ok(process.env.ARTIFACT_DIR, 'ARTIFACT_DIR is required');
const directory = resolve(process.env.ARTIFACT_DIR);
await mkdir(directory, { recursive: true });
const url = new URL('/__sword-blast-regression', process.env.GAME_URL ?? 'http://127.0.0.1:5353');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Regression must stay local');
const expectedFailure = process.env.EXPECT_BLAST_POSE_ERROR === '1';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__sword-blast-regression', route => route.fulfill({
    contentType: 'text/html', body: '<html><body></body></html>',
  }));
  if (expectedFailure) await page.route('**/src/blast-reaction.js*', async route => {
    const response = await route.fetch(), source = await response.text();
    const original = source.replace(/      \/\/ Knockdown owns the body now;[^\n]*\n      upperBody: state\.casualty\.motion\?\.dadao \?[^\n]*\n        : state\.casualty\.motion\?\.upperBody,\r?\n/, '');
    assert.notEqual(original, source, 'Baseline replay must remove only the known sword handoff fix');
    await route.fulfill({ response, body: original });
  });
  await page.goto(url.href);
  const observations = await page.evaluate(async () => {
    const { Vector3 } = await import('/node_modules/three/build/three.module.js');
    const { loadNraCharacter } = await import('/src/nra-character.js');
    const { loadDadaoSurfaces } = await import('/src/dadao-surface.js');
    const { createNraMotion, sampleNraMotion } = await import('/src/nra-motion.js');
    const { createRifleState } = await import('/src/rifle-action.js');
    const { createLocomotion } = await import('/src/locomotion.js');
    const { createDadaoState, drawDadao, startDadaoSwing, advanceDadao, stowDadao } = await import('/src/dadao.js');
    const { beginBlastReaction, BLAST_REACTION } = await import('/src/blast-reaction.js');
    await loadDadaoSurfaces(8);
    const template = await loadNraCharacter(() => 0), results = [];
    for (const style of [0, 1]) for (const impactTime of [.5, .78, 1, 1.4]) {
      const actor = { id: `sword-blast-${style}-${impactTime}`, team: 'friendly', health: 40,
        stance: 'standing', heading: 0, walkPhase: 0, position: new Vector3(),
        rifle: createRifleState(), locomotion: createLocomotion(), dadao: createDadaoState() };
      const view = template.createView();
      actor.nativeMotion = createNraMotion(template.motionProfile, actor);
      view.bind(actor.id);
      actor.dadao.style = style;
      drawDadao(actor.dadao, 0);
      startDadaoSwing(actor.dadao, .4);
      actor.dadao.pose = advanceDadao(actor.dadao, impactTime);
      view.update(actor, impactTime, null);
      const phase = actor.dadao.pose.phase;
      if (!beginBlastReaction(actor, { x: -1, z: 0 }, 40, impactTime, sampleNraMotion(actor), { force: true }))
        throw new Error('Expected actual sword blast snapshot');
      stowDadao(actor.dadao);
      const invariant = () => JSON.stringify({ health: actor.health, position: actor.position,
        heading: actor.heading, rifle: actor.rifle, sword: actor.dadao,
        cooldown: actor.blastRecoveryUntil });
      const before = invariant(), snapshot = JSON.stringify(actor.blastReaction.casualty.motion);
      let failure = null, checked = 0;
      for (let frame = 0; frame <= 68; frame++) {
        actor.blastReaction.elapsed = Math.min(BLAST_REACTION.duration, frame / 20);
        try { view.update(actor, impactTime + frame / 20, null); }
        catch (error) { failure = error.message; break; }
        if (JSON.stringify(view.anatomy).includes('null')) throw new Error('Non-finite actual anatomy');
        checked++;
      }
      results.push({ style, phase, failure, checked, unchanged: before === invariant(),
        snapshotUnchanged: snapshot === JSON.stringify(actor.blastReaction.casualty.motion) });
    }
    return results;
  });
  await writeFile(join(directory, 'sword-blast-regression.json'), JSON.stringify({
    fixture: 'Isolated real NRA rig; actual sword swing, blast snapshot, stow and native character update. Not natural combat.',
    expectedFailure, observations, errors,
  }, null, 2), { flag: 'wx' });
  assert.deepEqual(errors, []);
  for (const sample of observations) {
    if (expectedFailure) assert.match(sample.failure ?? '', /Invalid owned sword (shoulder elevation|weight transfer|footwork)/);
    else { assert.equal(sample.failure, null); assert.equal(sample.checked, 69); }
    assert.equal(sample.unchanged, true);
    assert.equal(sample.snapshotUnchanged, true);
  }
  console.log(JSON.stringify({ expectedFailure, cases: observations.length, passed: true }));
} finally {
  await browser.close();
}
