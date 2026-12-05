import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
  hasTouch: true, isMobile: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(240000);

try {
  const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
  await page.goto(`${base.replace(/\/$/, '')}/?campaign=mountain-ambush&character=procedural`);
  await page.waitForFunction(() => document.getElementById('overlay')?.dataset.deploymentStep === 'identity');
  const menuNotice = page.locator('#campaign-device-notice');
  assert.equal(await menuNotice.getAttribute('data-input'), 'keyboard-mouse');
  assert.equal(await menuNotice.getAttribute('data-touch-device'), 'true');
  const deploymentNotice = page.locator('#deployment-campaign-context [data-campaign-device-notice]');
  assert.equal(await deploymentNotice.isVisible(), true);
  assert.match(await deploymentNotice.textContent(), /键盘移动.*右键瞄准.*手机和平板触屏暂不提供正式支持/);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('mountain-ambush touch-device support notice passed');
} finally {
  await browser.close();
}
