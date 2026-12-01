import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

export async function openReviewBrowser() {
  const directory = process.env.ARTIFACT_DIR;
  if (!directory) throw new Error('ARTIFACT_DIR is required');
  await mkdir(directory, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  return { directory, browser };
}
