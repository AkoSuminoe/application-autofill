// Content script entry. Scans the page, pushes detected fields to the side panel and fills on request.

import type { FieldsUpdated, FillResult, ToContent, VerifyResult } from '../shared/messages';
import { isVisibleInPage, type RawField } from './detect/generic';
import { jobDescription, scanPage, type AtsAdapter } from './detect/registry';
import { applyOptionCache, needsOptions, readFieldOptions, readMissingOptions, userIsBusy, type OptionCache } from './dropdown';
import { clearField, fillField } from './fill';
import { pressLog } from './press-guard';

declare global {
  interface Window {
    __applicationAutofillLoaded?: boolean;
  }
}

let adapter: AtsAdapter | null = null;
let adapterUrl = '';
let fields = new Map<string, RawField>();
let lastSignature = '';
// Custom-dropdown options read by opening their menus. Only done once a side panel has asked for a scan.
const optionCache: OptionCache = new Map();
let panelActive = false;
let readingOptions = false;
let filling = 0;

function scan(): FieldsUpdated {
  const res = scanPage(document, location, { isVisible: isVisibleInPage });
  if (res.adapter !== adapter || adapterUrl !== location.href) {
    adapterUrl = location.href;
    res.adapter.preload?.(document, location).then((changed) => changed && push());
  }
  adapter = res.adapter;
  applyOptionCache(res.raw, optionCache);
  fields = new Map(res.raw.map((r) => [r.field.id, r]));
  const pending = panelActive && res.raw.some((r) => needsOptions(r, optionCache));
  return { type: 'fieldsUpdated', page: res.page, fields: res.raw.map((r) => r.field), readingOptions: readingOptions || pending || undefined, presses: pressLog() };
}

function push(force = false): void {
  const msg = scan();
  const sig = JSON.stringify([msg.page, msg.fields]);
  if (!force && sig === lastSignature) return;
  // Frames with nothing to report stay quiet unless they previously reported something.
  if (!force && msg.fields.length === 0 && lastSignature === '') return;
  lastSignature = sig;
  chrome.runtime.sendMessage(msg).catch(() => {
    /* Panel closed; nothing is listening. */
  });
  void readDropdownOptions();
}

/** Open each unread custom dropdown once, record its options, close it, then report again. */
async function readDropdownOptions(): Promise<void> {
  if (!panelActive || readingOptions || filling) return;
  const raw = [...fields.values()];
  if (!raw.some((r) => needsOptions(r, optionCache)) || userIsBusy(document)) return;
  readingOptions = true;
  const href = location.href;
  let read = 0;
  try {
    read = await readMissingOptions(raw, optionCache, () => filling > 0 || location.href !== href || userIsBusy(document));
  } finally {
    readingOptions = false;
  }
  // Report after clearing the flag, so the panel sees reading has finished.
  if (read) push(true);
}

let timer: number | undefined;
function schedulePush(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => push(), 400);
}

async function handleFill(msg: Extract<ToContent, { type: 'fill' }>): Promise<FillResult> {
  if (msg.pageUrl && msg.pageUrl !== location.href) return { status: 'refused', detail: 'The page changed. Rescan.' };
  // Let an option read in progress close its menu first; it stops before the next dropdown.
  filling++;
  try {
    for (let waited = 0; readingOptions && waited < 5000; waited += 50) await new Promise((r) => setTimeout(r, 50));
    return await fillScanned(msg);
  } finally {
    filling--;
  }
}

async function fillScanned(msg: Extract<ToContent, { type: 'fill' }>): Promise<FillResult> {
  scan();
  const target = fields.get(msg.id);
  if (!target) return { status: 'notFound', detail: 'Field not found. Try Rescan.' };
  if (msg.question !== undefined && msg.question !== target.field.question) return { status: 'refused', detail: 'The question changed. Rescan.' };
  if (msg.onlyIfEmpty && (target.field.currentValue || target.field.sensitive)) return { status: 'refused', detail: 'The field is now filled or needs review.' };
  // A dropdown not read yet would otherwise be filled as a search box; read its list first.
  if (needsOptions(target, optionCache)) {
    await readFieldOptions(target, optionCache);
    applyOptionCache([target], optionCache);
  }
  if (msg.knockout) {
    if (target.field.currentValue) return { status: 'refused', detail: 'The field already has a value.' };
    if (!target.field.options.includes(msg.value)) return { status: 'refused', detail: 'Strict mode only picks one of the field\'s own options exactly.' };
  }
  const result = await fillField(target, msg.value, msg.values);
  if (result.status === 'ok') {
    scan();
    result.shown = fields.get(msg.id)?.field.currentValue ?? '';
  }
  schedulePush();
  return result;
}

const exact = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Re-read a field; when it does not show exactly what was chosen, clear it. */
async function handleVerify(msg: Extract<ToContent, { type: 'verify' }>): Promise<VerifyResult> {
  if (msg.pageUrl && msg.pageUrl !== location.href) return { ok: false, shown: '', detail: 'The page changed.' };
  filling++;
  try {
    scan();
    const target = fields.get(msg.id);
    if (!target) return { ok: false, shown: '', detail: 'Field not found.' };
    const shown = target.field.currentValue;
    if (exact(shown) === exact(msg.expected)) return { ok: true, shown };
    const cleared = await clearField(target);
    return { ok: false, shown, cleared };
  } finally {
    filling--;
    schedulePush();
  }
}

function init(): void {
  chrome.runtime.onMessage.addListener((msg: ToContent, _sender, sendResponse) => {
    switch (msg.type) {
      case 'scan':
        panelActive = true;
        // A rescan retries dropdowns whose menu did not open last time.
        for (const [k, v] of optionCache) if (v === null) optionCache.delete(k);
        push(true);
        sendResponse(true);
        return false;
      case 'fill':
        if (!fields.has(msg.id) && !document.querySelector(`[data-aa-id="${CSS.escape(msg.id)}"]`)) return false; // Another frame owns it.
        handleFill(msg).then(sendResponse, e => sendResponse({ status: 'failed', detail: String(e.message ?? e) }));
        return true;
      case 'verify':
        if (!fields.has(msg.id) && !document.querySelector(`[data-aa-id="${CSS.escape(msg.id)}"]`)) return false; // Another frame owns it.
        handleVerify(msg).then(sendResponse, e => sendResponse({ ok: false, shown: '', detail: String(e.message ?? e) }));
        return true;
      case 'focus': {
        const t = fields.get(msg.id);
        if (!t) return false;
        t.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        t.el.focus({ preventScroll: true });
        sendResponse(true);
        return false;
      }
      case 'jobDescription':
        if (window !== window.top && fields.size === 0) return false;
        sendResponse(jobDescription(document, adapter ?? scanPage(document, location, { isVisible: isVisibleInPage }).adapter));
        return false;
    }
  });

  new MutationObserver(schedulePush).observe(document.documentElement, { childList: true, subtree: true });
  // Typing doesn't mutate the DOM, so watch input events to keep "already filled" up to date.
  document.addEventListener('input', schedulePush, true);
  document.addEventListener('change', schedulePush, true);
  push();
}

if (!window.__applicationAutofillLoaded) {
  window.__applicationAutofillLoaded = true;
  init();
}
