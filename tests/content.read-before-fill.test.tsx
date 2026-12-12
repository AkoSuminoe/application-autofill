// The content script's fill handler reads an unread custom dropdown's options before filling it.
// Fixture provenance: RECREATION — a real react-select (v5) rendered in jsdom, not a saved page.
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import Select from 'react-select';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectFields } from '../src/content/detect/generic';
import { fillField } from '../src/content/fill';
import type { FieldsUpdated, FillResult, ToContent } from '../src/shared/messages';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

const QUESTION = 'Which programme are you applying for?';
const PROGRAMMES = ['Software Engineering', 'Data Science and Analytics', 'Product Management', 'Graduate Technology Programme', 'Cyber Security']
  .map((label) => ({ value: label.toLowerCase().replace(/\W+/g, '-'), label }));
// Maps to "Data Science and Analytics" at 0.72: enough for a known list (0.6), too weak for a search box (0.75).
const SAVED = 'Data Analytics';

let root: Root;
let chosen: string[];
let receive: (msg: ToContent, sender: object, respond: (result: FillResult) => void) => unknown;
let sendMessage: ReturnType<typeof vi.fn>;

async function renderForm(): Promise<void> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root.render(
    <div className="field">
      <label id="programme-label">{QUESTION}</label>
      <Select aria-labelledby="programme-label" options={PROGRAMMES} onChange={(v) => chosen.push((v as { label: string }).label)} />
    </div>,
  ));
  await new Promise((r) => setTimeout(r, 0));
}

const input = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const shown = () => document.querySelector('[class*="singleValue"]')?.textContent ?? '';

beforeEach(async () => {
  vi.resetModules();
  delete window.__applicationAutofillLoaded;
  chosen = [];
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  sendMessage = vi.fn(async () => undefined);
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: (fn: typeof receive) => { receive = fn; } } } });
  await renderForm();
});
afterEach(() => {
  flushSync(() => root.unmount());
  delete window.__applicationAutofillLoaded;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = '';
});

describe('[recreation] fill reads an unread dropdown first', () => {
  it('without the read, the list looks like a search box and a 0.72 match is left empty', async () => {
    // Control: the same field as a fresh scan sees it, with no options read yet.
    const target = detectFields(document.body, { isVisible: () => true }).find((f) => f.field.question === QUESTION)!;
    expect(target.field.options).toEqual([]);
    const result = await fillField(target, SAVED);
    expect(result.status).toBe('optionMissing');
    expect(chosen).toEqual([]);
    expect(shown()).toBe('');
  });

  it('the fill message reads the options, then fills with the fixed-list threshold and verifies the page', async () => {
    await import('../src/content/index');
    // The panel never sent "scan", so nothing was read in the background.
    const first = sendMessage.mock.calls.map((c) => c[0] as FieldsUpdated).find((m) => m?.type === 'fieldsUpdated')!;
    const field = first.fields.find((f) => f.question === QUESTION)!;
    expect(field.options).toEqual([]);
    expect(first.readingOptions).toBeUndefined();

    const result = await new Promise<FillResult>((resolve) => receive(
      { type: 'fill', id: field.id, value: SAVED, question: QUESTION, pageUrl: location.href }, {}, resolve,
    ));
    expect(result).toMatchObject({ status: 'ok' });
    expect(chosen).toEqual(['Data Science and Analytics']);
    expect(shown()).toBe('Data Science and Analytics');
    // Menu closed again and nothing left typed in the search box.
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(input().value).toBe('');
  });

  it('keeps the options it read, so the next report to the panel lists them', async () => {
    await import('../src/content/index');
    const id = (sendMessage.mock.calls.map((c) => c[0] as FieldsUpdated).find((m) => m?.type === 'fieldsUpdated')!).fields[0].id;
    await new Promise<FillResult>((resolve) => receive({ type: 'fill', id, value: SAVED, pageUrl: location.href }, {}, resolve));
    await vi.waitFor(() => {
      const reports = sendMessage.mock.calls.map((c) => c[0] as FieldsUpdated).filter((m) => m?.type === 'fieldsUpdated');
      expect(reports.at(-1)!.fields[0].options).toEqual(PROGRAMMES.map((p) => p.label));
    }, { timeout: 3000 });
  });
});
