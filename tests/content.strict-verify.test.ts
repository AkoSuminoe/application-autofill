// Strict mode on the content side: knockout fills take only an exact option on an empty field, and
// "verify" re-reads a field, clearing it when the page does not show exactly what was chosen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldsUpdated, FillResult, ToContent, VerifyResult } from '../src/shared/messages';

let receive: (msg: ToContent, sender: object, respond: (result: unknown) => void) => unknown;
let sendMessage: ReturnType<typeof vi.fn>;

const FORM = `
  <label for="rtw">Are you legally authorised to work in the UK?</label>
  <select id="rtw"><option value="">Select One</option><option>Yes</option><option>No</option></select>
  <label for="spon">Will you now or in the future require visa sponsorship?</label>
  <select id="spon"><option value="">Select One</option><option>Yes</option><option>No</option></select>
  <fieldset><legend>Do you have any unspent criminal convictions?</legend>
    <label><input type="radio" name="crim" value="y"> Yes</label><label><input type="radio" name="crim" value="n"> No</label></fieldset>`;

beforeEach(async () => {
  vi.resetModules();
  delete window.__applicationAutofillLoaded;
  document.body.innerHTML = FORM;
  // The page "corrects" the sponsorship answer a moment after it is chosen.
  document.getElementById('spon')!.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (sel.value === 'No') setTimeout(() => { sel.value = 'Yes'; }, 30);
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  sendMessage = vi.fn(async () => undefined);
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: (fn: typeof receive) => { receive = fn; } } } });
  await import('../src/content/index');
});
afterEach(() => {
  delete window.__applicationAutofillLoaded;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = '';
});

const idOf = (question: string) => {
  const report = sendMessage.mock.calls.map((c) => c[0] as FieldsUpdated).find((m) => m?.type === 'fieldsUpdated')!;
  return report.fields.find((f) => f.question === question)!.id;
};
const ask = <T>(msg: ToContent) => new Promise<T>((resolve) => receive(msg, {}, resolve as (r: unknown) => void));
const fill = (question: string, value: string, extra: object = {}) =>
  ask<FillResult>({ type: 'fill', id: idOf(question), value, question, pageUrl: location.href, knockout: true, ...extra } as ToContent);
const verify = (question: string, expected: string) => ask<VerifyResult>({ type: 'verify', id: idOf(question), expected, pageUrl: location.href });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('strict knockout fill', () => {
  it('fills a flagged question with an exact option and reports what the page shows', async () => {
    expect(await fill('Are you legally authorised to work in the UK?', 'Yes')).toMatchObject({ status: 'ok', shown: 'Yes' });
    expect(await verify('Are you legally authorised to work in the UK?', 'Yes')).toEqual({ ok: true, shown: 'Yes' });
  });

  it('refuses anything that is not exactly one of the options', async () => {
    expect(await fill('Are you legally authorised to work in the UK?', 'yes please')).toMatchObject({ status: 'refused' });
    expect((document.getElementById('rtw') as HTMLSelectElement).value).toBe('');
  });

  it('refuses a field that already has a value', async () => {
    (document.getElementById('rtw') as HTMLSelectElement).value = 'No';
    expect(await fill('Are you legally authorised to work in the UK?', 'Yes')).toMatchObject({ status: 'refused' });
    expect((document.getElementById('rtw') as HTMLSelectElement).value).toBe('No');
  });

  it('bulk "only if empty" fills still refuse flagged questions', async () => {
    expect(await fill('Are you legally authorised to work in the UK?', 'Yes', { knockout: undefined, onlyIfEmpty: true })).toMatchObject({ status: 'refused' });
  });
});

describe('strict verify', () => {
  it('clears a dropdown the page changed after filling, and says so', async () => {
    expect(await fill('Will you now or in the future require visa sponsorship?', 'No')).toMatchObject({ status: 'ok', shown: 'No' });
    await sleep(60);
    expect(await verify('Will you now or in the future require visa sponsorship?', 'No')).toEqual({ ok: false, shown: 'Yes', cleared: true });
    expect((document.getElementById('spon') as HTMLSelectElement).value).toBe('');
  });

  it('clears a radio group showing the wrong choice', async () => {
    (document.querySelector('input[value="y"]') as HTMLInputElement).checked = true;
    expect(await verify('Do you have any unspent criminal convictions?', 'No')).toEqual({ ok: false, shown: 'Yes', cleared: true });
    expect(document.querySelectorAll('input[name="crim"]:checked')).toHaveLength(0);
  });
});
