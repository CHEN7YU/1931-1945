import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { continueIdentitySelection } from './game-entry.mjs';

const output = resolve('public\\assets\\campaign-previews');
const scratch = process.env.ARTIFACT_DIR;
if (!scratch) throw new Error('ARTIFACT_DIR is required for the original scene captures');
await mkdir(output, { recursive: true }); await mkdir(scratch, { recursive: true });
const shots = [
  { campaign: 'taierzhuang-fort', name: '台儿庄东门', position: [44, 4.2, -4], target: [58, 3.6, 3] },
  { campaign: 'nanjing', name: '中华门防线', position: [-35, 6, 45], target: [0, 7.5, 17] },
  { campaign: 'mountain-ambush', name: '山道伏击阵地', position: [42, 3.6, 20], target: [68, 1.3, 6] },
];
const requestedCampaign = process.env.CAMPAIGN?.trim() || null;
if (requestedCampaign && !shots.some(shot => shot.campaign === requestedCampaign))
  throw new RangeError(`Unknown campaign preview: ${requestedCampaign}`);
const selectedShots = requestedCampaign ? shots.filter(shot => shot.campaign === requestedCampaign) : shots;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const manifestPath = join(output, 'source.json');
const previous = requestedCampaign ? JSON.parse(await readFile(manifestPath, 'utf8')) : { files: [] };
const files = [], errors = [];
for (const record of previous.files ?? []) if (record.campaign !== requestedCampaign) {
  const bytes = await readFile(join(output, record.file));
  files.push({ ...record, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/src/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.captureCampaignPreview=(position,target)=>{
        setGameState('pause');
        for(const id of ['menu','hud','overlay','loading'])$(id).hidden=true;
        document.querySelector('.grain').hidden=true;
        for(const child of camera.children)child.visible=false;
        for(const civilian of world.civilians??[])civilian.visible=false;
        if(nraCharacter)nraCharacter.root.visible=false;
        if(ijaCharacter)ijaCharacter.root.visible=false;
        camera.fov=65;camera.aspect=1280/720;camera.updateProjectionMatrix();
        camera.position.set(...position);camera.lookAt(...target);
        renderer.render(scene,camera);
        const encoded=renderer.domElement.toDataURL('image/webp',.86);
        if(!encoded.startsWith('data:image/webp;base64,'))throw Error('Browser WebP export is unavailable');
        return encoded;
      };` });
  });
  for (const shot of selectedShots) {
    await page.goto((process.env.GAME_URL ?? 'http://127.0.0.1:5203') + '/?campaign=' + shot.campaign);
    if (!['nanjing', 'mountain-ambush'].includes(shot.campaign)) await page.evaluate(() => import('/src/main.js'));
    await page.waitForFunction(() => window.captureCampaignPreview, null, { timeout: 180000 });
    if (shot.campaign === 'mountain-ambush') {
      await page.waitForFunction(() => window.__battle?.state === 'menu');
      await continueIdentitySelection(page);
      await page.locator('#confirm-deploy').click();
      await page.waitForFunction(() => window.__battle?.state === 'playing');
      await page.waitForTimeout(12000);
    }
    const encoded = await page.evaluate(({ position, target }) => captureCampaignPreview(position, target), shot);
    const png = join(scratch, `${shot.campaign}.png`), file = `${shot.campaign}.webp`;
    await page.screenshot({ path: png });
    await writeFile(join(output, file), Buffer.from(encoded.slice('data:image/webp;base64,'.length), 'base64'));
    const bytes = await readFile(join(output, file));
    files.push({ campaign: shot.campaign, file, alt: `${shot.name} · 游戏战场预览`, width: 1280, height: 720,
      bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
      camera: { position: shot.position, target: shot.target, fov: 65 } });
  }
  if (errors.length) throw new Error(errors.join('\n'));
  files.sort((a, b) => shots.findIndex(shot => shot.campaign === a.campaign) -
    shots.findIndex(shot => shot.campaign === b.campaign));
  await writeFile(manifestPath, JSON.stringify({
    sourceKind: 'original-in-game-scene-captures',
    provider: 'Project-authored campaign scenes',
    source: 'src/main.js and src/campaign-layout.js',
    license: 'Project source license; not independently relicensed CC0',
    generator: 'scripts/prepare-campaign-previews.mjs',
    description: 'Original captures of the actual campaign geometry, without HUD or combat actors. Not historical photographs.',
    materialRights: 'Underlying game material provenance remains in its existing source records; these captures do not reclassify those materials as CC0.',
    files,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ files: files.map(({ campaign, bytes }) => ({ campaign, bytes })), errors }));
} finally { await browser.close(); }
