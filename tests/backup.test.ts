// @vitest-environment node
// Recreation of Chrome storage, download and alarm events in an isolated worker.
import { expect, it, vi } from 'vitest';
import { reconcileBackup } from '../src/background/backup';
import { emptyBank } from '../src/shared/schema';
import { parseImport } from '../src/shared/storage';

function fixture() {
  const stored = { bank: emptyBank(), secrets: { apiKeys: { example: 'fixture-only' } }, dailyBackup: {} };
  const downloads = {
    download: vi.fn(async (_request: chrome.downloads.DownloadOptions) => 3),
    search: vi.fn(async () => [{ state: 'in_progress' }]),
  };
  const alarms = { create: vi.fn() };
  const api = { storage: { local: {
    get: async () => structuredClone(stored),
    set: async (patch: object) => Object.assign(stored, structuredClone(patch)),
  } }, downloads, alarms } as unknown as typeof chrome;
  return { stored, downloads, alarms, api };
}

it('restores exported data, reconciles completion after restart and catches later changes', async () => {
  const { api, stored, downloads } = fixture();
  const start = Date.UTC(2026, 0, 1);
  stored.bank.profile.firstName = 'Fixture';
  await reconcileBackup(api, start);
  const url = downloads.download.mock.calls[0][0].url;
  const imported = parseImport(decodeURIComponent(url.slice(url.indexOf(',') + 1)));
  expect(imported.bank.profile.firstName).toBe('Fixture');
  expect(imported.secrets).toBeNull();
  expect(stored.dailyBackup).not.toHaveProperty('lastSuccess');
  await reconcileBackup(api, start + 10);
  expect(downloads.download).toHaveBeenCalledTimes(1);
  downloads.search.mockResolvedValue([{ state: 'complete' }]);
  await reconcileBackup(api, start + 20);
  expect(stored.dailyBackup).toHaveProperty('lastSuccess', start + 20);
  await reconcileBackup(api, start + 86_400_030);
  expect(downloads.download).toHaveBeenCalledTimes(1);
  stored.bank.profile.firstName = 'Changed';
  await reconcileBackup(api, start + 100);
  expect(downloads.download).toHaveBeenCalledTimes(1);
  await reconcileBackup(api, start + 86_400_030);
  expect(downloads.download).toHaveBeenCalledTimes(2);
});

it('retries an interrupted download after restart without advancing the last backup date', async () => {
  const { api, stored, downloads, alarms } = fixture();
  await reconcileBackup(api, 1000);
  downloads.search.mockResolvedValue([{ state: 'interrupted' }]);
  await reconcileBackup(api, 1100);
  expect(stored.dailyBackup).not.toHaveProperty('lastSuccess');
  expect(alarms.create).toHaveBeenLastCalledWith('daily-bank-backup', { when: 901100 });
  await reconcileBackup(api, 1200);
  expect(downloads.download).toHaveBeenCalledTimes(1);
  await reconcileBackup(api, 901100);
  expect(downloads.download).toHaveBeenCalledTimes(2);
});
