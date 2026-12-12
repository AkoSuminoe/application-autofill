import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { emptyBank, type Bank } from '../src/shared/schema';
import { entry, field } from './helpers';

describe('actual panel bulk safety', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); document.body.innerHTML = ''; });
  async function openPanel(bank: Bank, fields = [field('University and degree')]) {
    vi.resetModules();
    document.body.innerHTML = readFileSync('static/sidepanel.html', 'utf8');
    const listeners: ((msg: unknown, sender: unknown) => void)[] = [];
    const activated: ((info: { windowId: number; tabId: number }) => void)[] = [];
    const updated: ((id: number, change: { status: string }) => void)[] = [];
    let active = 1;
    const message = { type: 'fieldsUpdated', page: { url: 'https://example.org/form', ats: 'Test', company: 'Acme', jobTitle: 'Role' }, fields };
    const sendMessage = vi.fn(async (_id: number, msg: { type: string }) => {
      if (msg.type === 'scan') listeners.forEach(fn => fn(message, { tab: { id: 1 }, frameId: 0, documentId: 'doc' }));
      return { status: 'ok' };
    });
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: vi.fn(async () => ({ ok: true, data: { bank } })), onMessage: { addListener: (fn: typeof listeners[number]) => listeners.push(fn) } },
      storage: { onChanged: { addListener: vi.fn() } },
      windows: { getCurrent: async () => ({ id: 4 }) },
      tabs: {
        query: async () => [{ id: active, url: 'https://example.org/form' }], sendMessage,
        onActivated: { addListener: (fn: typeof activated[number]) => activated.push(fn) },
        onUpdated: { addListener: (fn: typeof updated[number]) => updated.push(fn) },
      },
    });
    await import('../src/sidepanel/main');
    await vi.waitFor(() => expect(document.querySelector('.card')).toBeTruthy());
    return { sendMessage, switchTab: () => { active = 2; activated.forEach(fn => fn({ windowId: 4, tabId: 2 })); }, navigate: () => updated.forEach(fn => fn(1, { status: 'loading' })), listeners, message };
  }
  const bulk = () => [...document.querySelectorAll('button')].find(b => b.textContent?.startsWith('Fill all safe'))!;
  it('blocks ambiguous fields even if the threshold is lowered to zero', async () => {
    const bank = emptyBank();
    bank.profile.university = 'Example University'; bank.profile.degree = 'BSc'; bank.settings.matching.highConfidence = 0; bank.settings.matching.minShow = 0;
    await openPanel(bank);
    expect(bulk().disabled).toBe(true);
    expect(document.body.textContent).toContain('Ambiguous match');
  });
  it('blocks exact company mismatches even at threshold zero', async () => {
    const bank = emptyBank(); bank.settings.matching.highConfidence = 0;
    bank.answers = [entry(['Why us?'], 'Beta', { scope: { type: 'company', company: 'Beta' } })];
    await openPanel(bank, [field('Why us?')]);
    expect(bulk().disabled).toBe(true);
  });
  it('blocks an ambiguous checkbox answer and explains how to fix it', async () => {
    const bank = emptyBank(); bank.settings.matching.highConfidence = 0;
    bank.answers = [entry(['Available to relocate?'], 'Maybe')];
    await openPanel(bank, [field('Available to relocate?', { kind: 'checkbox' })]);
    expect(bulk().disabled).toBe(true);
    expect(document.body.textContent).toContain('Use an explicit Yes or No');
    expect([...document.querySelectorAll('button')].find(b => b.textContent === 'Fill')!.disabled).toBe(true);
  });
  it('lists fields that did not stick and could not be cleared at the top of the panel', async () => {
    const bank = emptyBank(); bank.profile.firstName = 'Ada'; bank.profile.lastName = 'Lovelace'; bank.profile.email = 'ada@example.org';
    const env = await openPanel(bank, [field('First name', { id: 'f1' }), field('Last name', { id: 'f2' }), field('Email', { id: 'f3' })]);
    const reply = async (_id: number, msg: { type: string; id?: string }): Promise<object> => {
      if (msg.type === 'fill') return { status: 'ok', shown: msg.id === 'f1' ? 'Ada' : msg.id === 'f2' ? 'Lovelace' : 'ada@example.org' };
      if (msg.type === 'verify') {
        if (msg.id === 'f1') return { ok: false, shown: 'Bob', cleared: false };
        if (msg.id === 'f2') return { ok: false, shown: 'Smith', cleared: true };
        return { ok: true, shown: 'ada@example.org' };
      }
      return { status: 'ok' };
    };
    env.sendMessage.mockImplementation(reply as never);
    [...document.querySelectorAll('button')].find(b => b.textContent === 'Fill everything (strict)')!.click();
    await vi.waitFor(() => expect([...document.querySelectorAll('button')].some(b => b.textContent?.startsWith('Confirm and fill'))).toBe(true));
    [...document.querySelectorAll('button')].find(b => b.textContent?.startsWith('Confirm and fill'))!.click();
    await vi.waitFor(() => expect(document.querySelector('.uncleared')).toBeTruthy());
    expect(document.querySelector('.uncleared')!.textContent).toBe('Could not clear 1 wrong field, fix by hand: “First name”');
    // It sits in the header, above the per-run notice and the cards.
    const header = document.querySelector('.uncleared')!.parentElement!;
    expect(header.querySelector('.card')).toBeNull();
    expect(document.querySelectorAll('.card.mismatch')).toHaveLength(2);
    expect(document.body.textContent).toContain('Could not clear it: fix this one yourself.');
  });
  it('keeps the press log open across re-renders', async () => {
    const env = await openPanel(emptyBank());
    const log = document.querySelector<HTMLDetailsElement>('.press-log')!;
    log.open = true;
    // A page update arrives before the toggle event has been handled.
    env.listeners.forEach(fn => fn({ ...env.message, presses: [{ at: 1, text: 'Select One', allowed: true, reason: 'test', outcome: 'opened' }] }, { tab: { id: 1 }, frameId: 0, documentId: 'doc' }));
    const now = document.querySelector<HTMLDetailsElement>('.press-log')!;
    expect(now.open).toBe(true);
    expect(now.querySelector('summary')!.textContent).toBe('Debug: dropdown button presses (1)');
    expect(document.querySelectorAll('.press-log')).toHaveLength(1);
  });
  it.each(['switchTab', 'navigate'] as const)('stops remaining fills on %s', async action => {
    const bank = emptyBank(); bank.profile.firstName = 'Ada'; bank.profile.lastName = 'Lovelace';
    const env = await openPanel(bank, [field('First name', { id: 'f1' }), field('Last name', { id: 'f2' })]);
    let release: () => void = () => {};
    const pending = new Promise<void>(r => { release = r; });
    env.sendMessage.mockImplementation(async (_id, msg) => { if (msg.type === 'fill') await pending; return { status: 'ok' }; });
    bulk().click();
    await vi.waitFor(() => expect(env.sendMessage.mock.calls.filter(c => c[1].type === 'fill')).toHaveLength(1));
    env[action](); release();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Filling stopped'));
    expect(env.sendMessage.mock.calls.filter(c => c[1].type === 'fill')).toHaveLength(1);
  });
});
