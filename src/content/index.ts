// Content script entry. Scans the page, pushes detected fields to the side panel and fills on request.

import type { FieldsUpdated, FillResult, ToContent, VerifyResult } from '../shared/messages';
import { isVisibleInPage, type RawField } from './detect/generic';
import { jobDescription, scanPage, type AtsAdapter } from './detect/registry';
import { applyOptionCache, needsOptions, readFieldOptions, readMissingOptions, userIsBusy, type OptionCache } from './dropdown';
import { countries, eligibilityScope } from '../shared/eligibility';
import { classifyKnockout, planKnockout } from '../shared/knockout';
import { menuFor, menuOptions } from './dropdown';
import type { PageChoice } from '../shared/choice-capture';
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
let selectedCountry: string | undefined;
let lastChoice: PageChoice | undefined;
const written = new Map<string, { el: HTMLElement; value: string }>();
const edited = new Set<string>();
let allInForms = false;
let externalLabels = new Set<string>();

function scan(): FieldsUpdated {
  const res = scanPage(document, location, { isVisible: isVisibleInPage });
  if (res.adapter !== adapter || adapterUrl !== location.href) {
    if (adapterUrl !== location.href) {
      optionCache.clear(); written.clear(); edited.clear(); selectedCountry = undefined; lastChoice = undefined;
    }
    adapterUrl = location.href;
    res.adapter.preload?.(document, location).then((changed) => changed && push());
  }
  adapter = res.adapter;
  applyOptionCache(res.raw, optionCache);
  allInForms = res.raw.length > 0 && res.raw.every(r => r.el.closest('form'));
  externalLabels = new Set(res.raw.flatMap(r => r.controls.flatMap(el =>
    ['aria-labelledby','aria-describedby','aria-owns','aria-controls'].flatMap(a => (el.getAttribute(a) || '').split(/\s+/).filter(Boolean)))));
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
  const page = scan().page;
  if (msg.pageUrl && msg.pageUrl !== location.href) return {status:'refused',detail:'The page changed.'};
  const target = fields.get(msg.id);
  if (!target) return { status: 'notFound', detail: 'Field not found. Try Rescan.' };
  if (msg.question !== undefined && msg.question !== target.field.question) return { status: 'refused', detail: 'The question changed. Rescan.' };
  if (msg.onlyIfEmpty && (target.field.currentValue || target.field.sensitive)) return { status: 'refused', detail: 'The field is now filled or needs review.' };
  // A dropdown not read yet would otherwise be filled as a search box; read its list first.
  if (needsOptions(target, optionCache)) {
    await readFieldOptions(target, optionCache);
    applyOptionCache([target], optionCache);
  }
  if (msg.eligibility) {
    const proof = msg.eligibility;
    const match = classifyKnockout(target.field.question,target.field.description);
    const now = planKnockout(target.field,{[proof.key]:{answer:proof.answer,updatedAt:0}});
    if (match.status !== 'matched' || match.key !== proof.key ||
        eligibilityScope(match.key,target.field,page,selectedCountry) !== proof.scope ||
        target.field.sensitive !== proof.sensitive || target.field.description !== proof.description ||
        now.status !== 'ready' || now.option !== msg.value || !target.el.isConnected) {
      return {status:'refused',detail:'The question, scope or options changed. Rescan.'};
    }
  }
  if (msg.knockout) {
    if (target.field.currentValue) return { status: 'refused', detail: 'The field already has a value.' };
    if (!target.field.options.includes(msg.value)) return { status: 'refused', detail: 'Strict mode only picks one of the field\'s own options exactly.' };
  }
  edited.delete(msg.id);
  written.delete(msg.id);
  const guard = msg.eligibility && target.field.kind === 'combobox' ? () => {
    const current = scan();
    const field = fields.get(msg.id);
    const proof = msg.eligibility!;
    return !!field && field.el === target.el && current.page.url === msg.pageUrl &&
      !edited.has(msg.id) && !field.field.currentValue && field.field.question === msg.question &&
      field.field.description === proof.description && field.field.sensitive === proof.sensitive &&
      eligibilityScope(proof.key,field.field,current.page,selectedCountry) === proof.scope;
  } : undefined;
  const result = await fillField(target, msg.value, msg.values, guard);
  if (result.status === 'ok') {
    scan();
    result.shown = fields.get(msg.id)?.field.currentValue ?? '';
    if (msg.eligibility && !edited.has(msg.id)) written.set(msg.id,{el:target.el,value:msg.value});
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
    if (edited.has(msg.id)) return {ok:false,shown,detail:'You changed this field.'};
    const cleared = await clearField(target);
    return { ok: false, shown, cleared };
  } finally {
    filling--;
    schedulePush();
  }
}

function sendChoice(choice: PageChoice): void {
  chrome.runtime.sendMessage({type:'pageChoice',choice}).catch(() => {});
}

// Only a browser-originated selection may enter learning. For a portalled menu,
// identify the owning control before the widget removes its options.
function watchChoice(event: Event): void {
  if (!event.isTrusted || readingOptions || !(event.target instanceof HTMLElement)) return;
  const el = event.target;
  let raw = [...fields.values()].find(r => r.controls.includes(el));
  let menuLabels: string[] | undefined;
  if (event.type === 'pointerdown') {
    const owners = [...fields.values()].filter(r => r.field.kind === 'combobox' && menuFor(r.el)?.contains(el));
    if (owners.length !== 1) return;
    raw = owners[0];
    const options = menuOptions(menuFor(raw.el)!);
    if (!options.some(option => option.contains(el))) return;
    menuLabels = options.map(o => o.textContent?.trim() || '');
  } else if (event.type === 'keydown') {
    if ((event as KeyboardEvent).key !== 'Enter' || raw?.field.kind !== 'combobox') return;
    const menu = menuFor(raw.el);
    if (!menu) return;
    menuLabels = menuOptions(menu).map(o => o.textContent?.trim() || '');
  } else if (filling) return;
  if (!raw || !['radio','select','checkbox','checkboxGroup','combobox'].includes(raw.field.kind)) return;
  const {id,question} = raw.field;
  const previous = raw.field.currentValue;
  const href = location.href;
  written.delete(id); edited.add(id);
  window.setTimeout(() => {
    if (href !== location.href) return;
    const page = scan().page;
    const field = fields.get(id)?.field;
    if (!field || field.question !== question || (event.type !== 'change' && field.currentValue === previous)) return;
    if (menuLabels && !field.options.length) {
      // A visible menu may be partial. Only learn eligibility from a complete detected list.
      return;
    }
    const captured = {...field, currentValue:field.kind === 'checkbox' && !field.currentValue ? 'No' : field.currentValue};
    lastChoice = {field:captured,page,country:selectedCountry};
    sendChoice(lastChoice);
  }, event.type === 'pointerdown' ? 100 : 0);
}

const relevant = 'input, select, textarea, button, form, fieldset, label, legend, [role], [itemprop], [data-automation-id], .job__location, script, title, h1';
function needsRescan(records: MutationRecord[]): boolean {
  if (!allInForms) return true;
  return records.some(({target, addedNodes, removedNodes}) => {
    const el = target instanceof Element ? target : target.parentElement;
    if (!el || el.closest(relevant) || [...el.querySelectorAll('[id]'),el].some(n => externalLabels.has(n.id))) return true;
    for (let node: Element | null = el.parentElement; node; node = node.parentElement) if (externalLabels.has(node.id)) return true;
    return [...addedNodes,...removedNodes].some(n => n instanceof Element &&
      (n.matches(relevant) || n.querySelector(relevant) || externalLabels.has(n.id) || [...n.querySelectorAll('[id]')].some(x => externalLabels.has(x.id))));
  });
}

function init(): void {
  chrome.runtime.onMessage.addListener((msg: ToContent, _sender, sendResponse) => {
    switch (msg.type) {
      case 'jobCountry':
        if (msg.pageUrl !== location.href) return false;
        selectedCountry = countries.has(msg.country) ? msg.country : undefined;
        if (lastChoice && lastChoice.page.url === location.href && selectedCountry && !lastChoice.country) {
          const latest = scan().fields.find(f => f.id === lastChoice!.field.id);
          if (latest?.currentValue === lastChoice.field.currentValue) sendChoice({...lastChoice,country:selectedCountry});
          lastChoice = undefined;
        }
        sendResponse(true); return false;
      case 'undo': {
        const field = scan().fields.find(f => f.id === msg.id);
        const raw = fields.get(msg.id);
        const last = written.get(msg.id);
        if (!raw || !last || last.el !== raw.el || last.value !== msg.expected || msg.pageUrl !== location.href ||
            field?.question !== msg.question || field.currentValue !== msg.expected || edited.has(msg.id)) {
          sendResponse(false); return false;
        }
        written.delete(msg.id);
        filling++;
        clearField(raw).then(sendResponse, () => sendResponse(false)).finally(() => { filling--; push(true); });
        return true;
      }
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

  for (const event of ['change','pointerdown','keydown']) document.addEventListener(event,watchChoice,true);
  new MutationObserver(records => { if (needsRescan(records)) schedulePush(); }).observe(document.documentElement, { childList: true, subtree: true });
  // Typing doesn't mutate the DOM, so watch input events to keep "already filled" up to date.
  document.addEventListener('input', schedulePush, true);
  document.addEventListener('change', schedulePush, true);
  push();
}

if (!window.__applicationAutofillLoaded) {
  window.__applicationAutofillLoaded = true;
  init();
}
