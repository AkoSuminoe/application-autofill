// Writes values into page controls in a way React/Vue-controlled forms register.
// Hard rule: never submit, never navigate. Only form controls and dropdown options are ever clicked.

import { withinLimit } from '../shared/limits';
import { resolveOption, resolveMultiple, checkboxValue } from '../shared/matcher';
import { normalizeText } from '../shared/normalize';
import type { FillResult } from '../shared/messages';
import type { DetectedField } from '../shared/schema';
import { comboboxDisplayValue, comboboxValues, isWorkdayPrompt, textOf } from './detect/generic';
import { closeMenu, existingMenus, giveUpOnButton, menuFor, menuNotice, menuOptions, openTimeoutFor, pressToOpen, scrollMenu } from './dropdown';
import { isButtonTrigger } from './press-guard';
import { isPlaceholderOption, mapAnswerToOption, MIN_MAPPING_CONFIDENCE } from '../shared/options';

export interface FillTarget {
  el: HTMLElement;
  controls: HTMLElement[];
  field: DetectedField;
}

// ---- Safety ----

const FORBIDDEN = 'button, a[href], input[type="submit"], input[type="button"], input[type="image"], input[type="reset"]';

/** Click only radios, checkboxes and dropdown options; refuse anything that could submit or navigate. */
export function safeClick(el: HTMLElement): boolean {
  if (el.matches(':disabled, [aria-disabled="true"]')) return false;
  if (el.matches(FORBIDDEN) || el.closest('button, a[href]')) return false;
  const isToggle = el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox');
  const isOption = el.getAttribute('role') === 'option' || el.getAttribute('data-automation-id') === 'promptOption' || /(^|[\s_-])option($|[\s_-])|__option/.test(el.className);
  if (!isToggle && !isOption) return false;
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  el.click();
  return true;
}

// ---- Primitives ----

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  // Call the prototype setter so React's value tracker notices the change.
  const proto = Object.getPrototypeOf(el) as object;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function fire(el: Element, type: string): void {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

function key(el: Element, k: string): void {
  const init: KeyboardEventInit = { key: k, code: k, bubbles: true, cancelable: true };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

async function waitFor<T>(fn: () => T | null | undefined, timeout = 1500, interval = 50): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await new Promise((r) => setTimeout(r, interval));
  }
}

function highlight(el: HTMLElement): void {
  const target = (el.closest('[class*="control"]') as HTMLElement | null) ?? el;
  const prev = target.style.outline;
  target.style.outline = '2px solid #2f6f4f';
  setTimeout(() => (target.style.outline = prev), 1200);
}

function labelText(control: HTMLElement): string {
  const labels = (control as HTMLInputElement).labels;
  if (labels?.length) return textOf(labels[0]);
  const wrap = control.closest('label');
  if (wrap) return textOf(wrap);
  return control.getAttribute('aria-label') ?? (control as HTMLInputElement).value ?? '';
}

// ---- Per-kind fillers ----

function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): FillResult {
  el.focus();
  setNativeValue(el, value);
  fire(el, 'input');
  fire(el, 'change');
  el.blur();
  if (el.value === value) return { status: 'ok' };
  // Accept punctuation-only phone formatting, never an unrelated retained value.
  const phone = (s: string) => /^[+\d\s().-]+$/.test(s) ? s.replace(/\D/g, '') : '';
  if (el instanceof HTMLInputElement && el.type === 'tel' && phone(value) && phone(value) === phone(el.value)) {
    return { status: 'ok', detail: 'The page reformatted the phone number.' };
  }
  return { status: 'failed', detail: el.value ? 'The page changed or restored the value. Review it on the page.' : 'The page cleared the value.' };
}

function fillSelect(el: HTMLSelectElement, value: string, values?: string[]): FillResult {
  const opts = Array.from(el.options).filter(o => !o.disabled && !o.closest('optgroup[disabled]') && o.value !== '');
  if (el.multiple) {
    const wanted = resolveMultiple(value, opts.map(o => o.text.trim()), values);
    if (!wanted) return { status: 'optionMissing', detail: 'Choose each option explicitly.' };
    for (const option of el.options) option.selected = wanted.includes(option.text.trim());
    fire(el, 'input'); fire(el, 'change'); el.blur();
    return sameSelection(wanted, Array.from(el.selectedOptions).map(o => o.text.trim())) ? { status: 'ok' } : { status: 'failed', detail: 'Only part of the selection was applied.' };
  }
  const pick = resolveOption(value, opts.map((o) => o.text.trim()));
  const option = pick && opts.find((o) => o.text.trim() === pick.option);
  if (!option) return { status: 'optionMissing', detail: `No option matches "${value}".` };
  el.focus();
  setNativeValue(el, option.value);
  option.selected = true;
  fire(el, 'input');
  fire(el, 'change');
  el.blur();
  return el.value === option.value ? { status: 'ok' } : { status: 'failed', detail: 'The selection did not stick.' };
}

function fillRadio(controls: HTMLElement[], value: string): FillResult {
  const labels = controls.map(labelText);
  const pick = resolveOption(value, labels);
  if (!pick) return { status: 'optionMissing', detail: `No option matches "${value}".` };
  const target = controls[labels.indexOf(pick.option)] as HTMLInputElement;
  if (!target.checked && !safeClick(target)) return { status: 'refused' };
  return target.checked ? { status: 'ok' } : { status: 'failed' };
}

function fillCheckbox(el: HTMLInputElement, value: string): FillResult {
  const want = checkboxValue(value);
  if (want === null) return { status: 'refused', detail: 'Use an explicit Yes or No for this tick box.' };
  if (el.checked !== want && !safeClick(el)) return { status: 'refused' };
  return el.checked === want ? { status: 'ok' } : { status: 'failed' };
}

function fillCheckboxGroup(controls: HTMLElement[], values: string[]): FillResult {
  const labels = controls.map(labelText);
  const wanted = new Set<number>();
  for (const v of values) {
    const pick = resolveOption(v, labels);
    if (!pick) return { status: 'optionMissing', detail: `No option matches "${v}".` };
    wanted.add(labels.indexOf(pick.option));
  }
  controls.forEach((c, i) => {
    const box = c as HTMLInputElement;
    if (box.checked !== wanted.has(i)) safeClick(box);
  });
  return controls.every((c, i) => (c as HTMLInputElement).checked === wanted.has(i)) ? { status: 'ok' } : { status: 'failed', detail: 'Only part of the selection was applied.' };
}

function sameSelection(wanted: string[], actual: string[]): boolean {
  const key = (s: string) => s.normalize('NFKC').trim().toLowerCase();
  const a = new Set(actual.map(key)), b = new Set(wanted.map(key));
  return a.size === b.size && [...a].every(v => b.has(v));
}

/**
 * Options of this combobox's open menu only, wherever it was rendered (portals included). Scoped to
 * its own listbox so unrelated always-present lists, like a phone widget's hidden country list, are never picked.
 */
function visibleOptions(input: HTMLElement, before?: Set<Element>): HTMLElement[] {
  const menu = menuFor(input, before);
  return menu ? menuOptions(menu) : [];
}

/** Search suggestions are fuzzy ("London, Ontario"); demand a closer match than for a fixed list. */
export const TYPEAHEAD_MIN_CONFIDENCE = 0.75;

function typeInto(input: HTMLInputElement, text: string): void {
  setNativeValue(input, text);
  fire(input, 'input');
  // Some wrappers (Greenhouse) open the menu on keyup rather than on input.
  key(input, text.slice(-1) || 'Backspace');
}

async function chooseComboOption(input: HTMLInputElement, value: string, minConfidence: number): Promise<FillResult> {
  const before = existingMenus(input.ownerDocument);
  const optionsNow = () => {
    const o = visibleOptions(input, before);
    return o.length ? o : null;
  };
  // Settled = options are showing, or the menu says there are none (not "Loading…").
  let sawMenu = false;
  const settled = () => {
    const menu = menuFor(input, before);
    if (!menu) return null;
    sawMenu = true;
    const o = menuOptions(menu);
    if (o.length) return o;
    const notice = menuNotice(menu);
    return notice && !/loading|searching/i.test(notice) ? [] : null;
  };
  input.focus();
  // Search with the full answer, then its first part ("London" for "London, United Kingdom",
  // which suits async location search), then open the unfiltered list.
  const queries = [...new Set([value, value.split(',')[0].trim(), ''])];
  for (const q of queries) {
    typeInto(input, q);
    // Workday's prompt searches on Enter. A synthetic Enter cannot submit a form (untrusted events have
    // no default action), and it is only sent to Workday's own search input.
    if (q && isWorkdayPrompt(input)) pressEnter(input);
    // Typing usually opens the menu already; pressing the control again would toggle it shut.
    if (!q && !menuFor(input, before)) pressToOpen(input);
    // Allow time for async option lists (location or school search).
    const options = (await waitFor(settled, q ? 2500 : 1500)) ?? (await waitFor(optionsNow, 0));
    if (!options?.length) continue;
    const texts = options.map(textOf);
    const pick = mapAnswerToOption(value, texts);
    if (!pick || pick.confidence < minConfidence) continue;
    if (!safeClick(options[texts.indexOf(pick.option)])) return { status: 'refused' };
    return { status: 'ok', detail: pick.option };
  }
  // Leave the field as we found it: no stray search text, menu closed.
  typeInto(input, '');
  await closeMenu(input, before);
  if (!sawMenu) return { status: 'failed', detail: 'The dropdown did not open.' };
  return { status: 'optionMissing', detail: `No suggestion matches "${value}" closely enough. Left empty for review.` };
}

function pressEnter(el: Element): void {
  const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit;
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A dropdown you pick from but cannot type into: a Workday-style button (pressed only if the press
 * guard allows) or a read-only combobox input (Oracle's cx-select). Open it, pick from the listbox and
 * click that option. Never types. Long lists are scrolled until the chosen option renders.
 */
async function chooseListOption(trigger: HTMLElement, value: string, minConfidence: number, field: DetectedField, guard?: () => boolean): Promise<FillResult> {
  const doc = trigger.ownerDocument;
  const previous = doc.activeElement as HTMLElement | null;
  const before = existingMenus(doc);
  let menu = menuFor(trigger, before);
  if (!menu) {
    const press = pressToOpen(trigger, field.question);
    if (!press.pressed) return { status: 'refused', detail: `Did not press this button: ${press.entry?.reason ?? 'not a dropdown'}.` };
    menu = await waitFor(() => menuFor(trigger, before), openTimeoutFor(trigger, 1500), 25);
    if (!menu) {
      if (previous && previous !== doc.body && previous.isConnected) previous.focus({ preventScroll: true });
      if (!press.entry) return { status: 'failed', detail: 'The dropdown did not open. Choose it yourself.' };
      giveUpOnButton(trigger, press);
      return { status: 'failed', detail: 'Could not open this dropdown: no list appeared within 500 ms. It will not be pressed again; choose it yourself.' };
    }
    if (press.entry) press.entry.outcome = 'opened';
  }
  // Prefer the full list read earlier; a long list may only render part of itself at a time.
  const known = field.options.length ? field.options : null;
  const seen: string[] = [];
  let pick = known ? mapAnswerToOption(value, known) : null;
  let idle = 0;
  for (let i = 0; i < 30; i++) {
    const current = menuFor(trigger, before) ?? menu;
    const options = menuOptions(current);
    const texts = options.map(textOf);
    const fresh = texts.filter((t) => !seen.includes(t));
    seen.push(...fresh);
    if (!known) pick = mapAnswerToOption(value, seen);
    if (known && (!pick || pick.confidence < minConfidence)) break;
    const at = pick && pick.confidence >= minConfidence ? texts.indexOf(pick.option) : -1;
    if (guard && (texts.some(text => !field.options.includes(text)) || texts.filter(text => text === value).length !== 1 || !guard())) {
      await closeMenu(trigger,before);
      return {status:'refused',detail:'The live field or options changed.'};
    }
    if (at >= 0) {
      if (!safeClick(options[at])) return { status: 'refused' };
      return { status: 'ok', detail: pick!.option };
    }
    idle = fresh.length ? 0 : idle + 1;
    if (idle >= 2) break;
    scrollMenu(current);
    await sleep(200);
  }
  await closeMenu(trigger, before);
  return { status: 'optionMissing', detail: `No option matches "${value}" closely enough. Left empty for review.` };
}

async function fillCombobox(el: HTMLElement, value: string, values: string[] | undefined, field: DetectedField, typeahead: boolean, guard?: () => boolean): Promise<FillResult> {
  const multiple = field.multiple;
  // Nothing to type into: open the list and pick (Workday buttons, Oracle's read-only cx-select).
  if (guard || isButtonTrigger(el) || (el instanceof HTMLInputElement && el.readOnly && !multiple)) {
    if (multiple) return { status: 'refused', detail: 'Choose each option explicitly.' };
    const r = await chooseListOption(el, value, MIN_MAPPING_CONFIDENCE, field, guard);
    if (r.status !== 'ok') return r;
    await sleep(60);
    return verifyShown(el, r.detail ?? value);
  }
  if (!(el instanceof HTMLInputElement)) return { status: 'failed', detail: 'Unsupported dropdown type.' };
  if (multiple && !values?.length) return { status: 'refused', detail: 'Choose each option explicitly.' };
  const list = multiple ? values! : [value];
  const existing = comboboxValues(el);
  let selectedLabel = value;
  if (multiple && existing.some(v => !list.includes(v))) return { status: 'refused', detail: 'Remove unwanted selections on the page first.' };
  for (const v of list) {
    if (multiple && existing.includes(v)) continue;
    const r = await chooseComboOption(el, v, typeahead ? TYPEAHEAD_MIN_CONFIDENCE : MIN_MAPPING_CONFIDENCE);
    if (r.status !== 'ok') return r;
    selectedLabel = r.detail ?? v;
    await new Promise((r2) => setTimeout(r2, 60));
  }
  el.blur();
  if (multiple) return sameSelection(list, comboboxValues(el)) ? { status: 'ok' } : { status: 'failed', detail: 'Only part of the selection was applied.' };
  return verifyShown(el, selectedLabel);
}

/** The page must now display the option we clicked. */
function verifyShown(el: HTMLElement, selectedLabel: string): FillResult {
  const shown = normalizeText(comboboxDisplayValue(el));
  const expected = normalizeText(selectedLabel);
  if (shown && shown === expected) {
    return { status: 'ok' };
  }
  // Some widgets display a short form of the clicked option ("+44" for "United Kingdom +44").
  // Accept it only when the shown text is a whole-word part of the option we just clicked.
  if (shown && ` ${expected} `.includes(` ${shown} `)) {
    return { status: 'ok', detail: `Selected "${selectedLabel}"` };
  }
  return { status: 'failed', detail: 'The requested selection did not stick.' };
}

// ---- Clearing (strict mode, after a wrong value) ----

/**
 * Put a field back to empty. Never presses buttons: a Workday dropdown button has no empty choice,
 * so it cannot be cleared here. Returns whether the page now shows no value.
 */
export async function clearField(t: FillTarget): Promise<boolean> {
  const { el, controls, field } = t;
  const empty = () => !comboboxOrValue(t);
  switch (field.kind) {
    case 'text':
    case 'textarea':
      setNativeValue(el as HTMLInputElement, '');
      fire(el, 'input');
      fire(el, 'change');
      break;
    case 'select': {
      const sel = el as HTMLSelectElement;
      const blank = Array.from(sel.options).find((o) => !o.value || isPlaceholderOption(o.text, o.value));
      if (!blank) return empty();
      setNativeValue(sel, blank.value);
      fire(sel, 'input');
      fire(sel, 'change');
      break;
    }
    case 'radio':
      for (const c of controls as HTMLInputElement[]) {
        if (!c.checked) continue;
        c.checked = false;
        fire(c, 'input');
        fire(c, 'change');
      }
      break;
    case 'checkbox':
    case 'checkboxGroup':
      for (const c of controls as HTMLInputElement[]) if (c.checked) safeClick(c);
      break;
    case 'combobox':
      // A read-only input (Oracle cx-select) only displays the widget's choice: blanking it would hide
      // the answer without removing it. Like a dropdown button, it cannot be cleared here.
      if (isButtonTrigger(el) || !(el instanceof HTMLInputElement) || el.readOnly) return empty();
      // react-select and Workday prompts remove the last chosen value on Backspace in an empty input.
      el.focus();
      for (let i = 0; i < 5 && !empty(); i++) {
        typeInto(el, '');
        key(el, 'Backspace');
        await sleep(60);
      }
      el.blur();
      break;
    case 'file':
      return empty();
  }
  await sleep(30);
  return empty();
}

function comboboxOrValue(t: FillTarget): string {
  const { el, controls, field } = t;
  switch (field.kind) {
    case 'text': case 'textarea': return (el as HTMLInputElement).value;
    case 'select': { const s = el as HTMLSelectElement; return s.value && !isPlaceholderOption(s.selectedOptions[0]?.text ?? '', s.value) ? s.value : ''; }
    case 'radio': case 'checkbox': case 'checkboxGroup': return (controls as HTMLInputElement[]).some((c) => c.checked) ? 'checked' : '';
    case 'combobox': return comboboxDisplayValue(el);
    case 'file': return (el as HTMLInputElement).files?.length ? 'file' : '';
  }
}

// ---- Entry point ----

export async function fillField(t: FillTarget, value: string, values?: string[], guard?: () => boolean): Promise<FillResult> {
  const { el, controls, field } = t;
  if (!el.isConnected) return { status: 'notFound', detail: 'The field is no longer on the page. Rescan.' };
  if (el.matches(':disabled, [aria-disabled="true"]') || ((el as HTMLInputElement).readOnly && field.kind !== 'combobox')) return { status: 'refused', detail: 'The field is not editable.' };
  if ((field.kind === 'text' || field.kind === 'textarea') && !withinLimit(value, field.limit)) {
    return { status: 'tooLong', detail: `Limit is ${field.limit!.max} ${field.limit!.unit}.` };
  }
  let result: FillResult;
  switch (field.kind) {
    case 'text':
    case 'textarea':
      result = fillText(el as HTMLInputElement, value);
      break;
    case 'select':
      result = fillSelect(el as HTMLSelectElement, value, values);
      break;
    case 'radio':
      result = fillRadio(controls, value);
      break;
    case 'checkbox':
      result = fillCheckbox(el as HTMLInputElement, value);
      break;
    case 'checkboxGroup':
      { const selected = resolveMultiple(value, controls.map(labelText), values);
        result = selected ? fillCheckboxGroup(controls, selected) : { status: 'optionMissing', detail: 'Choose each option explicitly.' }; }
      break;
    case 'combobox':
      result = await fillCombobox(el, value, values, field, !!field.typeahead || field.options.length === 0, guard);
      break;
    case 'file':
      return { status: 'refused', detail: 'Upload files yourself.' };
  }
  if (result.status === 'ok') highlight(el);
  return result;
}
