import { buildExport } from '../shared/storage';
import type { Bank } from '../shared/schema';

const DAY = 86_400_000;
const RETRY = 15 * 60_000;
const ALARM = 'daily-bank-backup';

interface BackupState {
  lastSuccess?: number;
  digest?: string;
  pending?: { id: number; digest: string };
  retryAt?: number;
  error?: boolean;
}

/** Each wake reconciles Chrome's download state before considering another snapshot. */
export async function reconcileBackup(api: typeof chrome, now = Date.now(), changedDownloadId?: number): Promise<void> {
  const stored = await api.storage.local.get('dailyBackup');
  const state: BackupState = stored.dailyBackup ?? {};
  if (changedDownloadId !== undefined && changedDownloadId !== state.pending?.id) return;
  const persist = () => api.storage.local.set({ dailyBackup: state });
  const schedule = (when: number) => api.alarms.create(ALARM, { when });
  const failed = async () => {
    delete state.pending;
    state.error = true;
    state.retryAt = now + RETRY;
    await persist();
    await schedule(state.retryAt);
  };
  if (state.pending) {
    const [item] = await api.downloads.search({ id: state.pending.id });
    if (item?.state === 'in_progress') {
      await schedule(now + RETRY);
      return;
    }
    if (item?.state !== 'complete') {
      await failed();
      return;
    }
    state.lastSuccess = Date.parse(item.endTime ?? '') || now;
    state.digest = state.pending.digest;
    delete state.pending;
    delete state.error;
    delete state.retryAt;
    await persist();
  }
  const due = Math.max(state.retryAt ?? 0, state.lastSuccess ? state.lastSuccess + DAY : 0);
  if (due > now) {
    await schedule(due);
    return;
  }
  const bank = (await api.storage.local.get('bank')).bank as Bank | undefined;
  if (!bank) return;
  const bytes = new TextEncoder().encode(JSON.stringify(bank));
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (digest === state.digest) return;
  await schedule(now + RETRY);
  let id: number;
  try {
    id = await api.downloads.download({
      url: 'data:application/json;charset=utf-8,' + encodeURIComponent(buildExport(bank, null)),
      filename: `application-autofill/backup-${new Date(now).toISOString().slice(0, 10)}.json`,
      conflictAction: 'uniquify', saveAs: false,
    });
  } catch {
    await failed();
    return;
  }
  state.pending = { id, digest };
  await persist();
}

export function installBackup(ready: Promise<void>): void {
  let queue = Promise.resolve();
  const wake = (changedDownloadId?: number) => {
    queue = queue.then(() => ready).then(() => reconcileBackup(chrome, Date.now(), changedDownloadId)).catch(() => {
      console.error('Automatic backup could not complete.');
    });
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.bank) wake();
  });
  chrome.downloads.onChanged.addListener(delta => {
    if (delta.state && delta.state.current !== 'in_progress') wake(delta.id);
  });
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) wake(); });
  wake();
}
