// Chromium recreation. Both profile and download directory are disposable.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';

const tmp = await mkdtemp(path.join(os.tmpdir(), 'autofill-backup-'));
const profile = path.join(tmp, 'profile');
const downloads = path.join(tmp, 'downloads');
const ext = path.resolve('dist');
let ctx;
try {
  await mkdir(path.join(profile, 'Default'), { recursive: true });
  await mkdir(downloads);
  await writeFile(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: false },
  }));
  ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, downloadsPath: downloads,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await page.goto(new URL('options.html', worker.url()).href);
  const name = page.getByLabel('First name', { exact: true });
  await name.fill('Backup fixture');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  const until = async (check) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await page.evaluate(check)) return;
      await delay(100);
    }
    throw Error('Timed out waiting for the extension');
  };
  await until(async () => Boolean((await chrome.storage.local.get('dailyBackup')).dailyBackup?.lastSuccess));
  const files = await readdir(downloads, { recursive: true });
  const exported = files.find(file => file.endsWith('.json'));
  assert.ok(exported, JSON.stringify(files));
  const fullPath = path.join(downloads, exported);
  const text = await readFile(fullPath, 'utf8');
  assert.equal(JSON.parse(text).bank.profile.firstName, 'Backup fixture');
  assert.equal(JSON.parse(text).secrets, undefined);
  await name.fill('Changed fixture');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await until(async () => (await chrome.storage.local.get('bank')).bank.profile.firstName === 'Changed fixture');
  await page.locator('#import').setInputFiles(fullPath);
  await until(async () => (await chrome.storage.local.get('bank')).bank.profile.firstName === 'Backup fixture');
  console.log('Chrome completed a daily backup and restored it through Options.');
} finally {
  await ctx?.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
}
