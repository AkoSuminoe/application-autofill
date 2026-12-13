// Generic form-field detection: finds controls, groups radios/checkboxes and works out each question's text.

import { combineLimits, parseLimitText } from '../../shared/limits';
import { isPlaceholderOption } from '../../shared/options';
import type { DetectedField, FieldKind } from '../../shared/schema';

export const ID_ATTR = 'data-aa-id';

export interface DetectOptions {
  /** Injected so tests can run in jsdom, which has no layout. */
  isVisible: (el: Element) => boolean;
}

/** A detected field plus the live elements behind it. */
export interface RawField {
  field: DetectedField;
  /** Primary control: the input/select/textarea, or the first radio/checkbox of a group. */
  el: HTMLElement;
  /** All controls in a radio/checkbox group (just [el] otherwise). */
  controls: HTMLElement[];
}

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'password', 'search']);
// Workday dropdowns are buttons: aria-haspopup="listbox", or the older data-automation-id="selectWidget".
const DROPDOWN_BUTTON_SELECTOR = 'button[aria-haspopup="listbox"], button[data-automation-id="selectWidget"]';
const CONTROL_SELECTOR = `input, textarea, select, [role="combobox"], ${DROPDOWN_BUTTON_SELECTOR}`;

/** Workday's search/prompt input ("School or University", "How did you hear about us?"). */
export function isWorkdayPrompt(el: Element): boolean {
  return el instanceof HTMLInputElement && (el.getAttribute('data-uxi-widget-type') === 'selectinput' || !!el.closest('[data-automation-id="multiSelectContainer"]'));
}

/**
 * Oracle Recruiting Cloud dropdowns: the candidate-experience "cx-select" (an input[role=combobox],
 * readonly for fixed lists, editable for search) and Oracle JET's oj-select-single / oj-combobox-one.
 * The input itself shows the chosen option's label.
 */
const ORACLE_SELECT = '.cx-select, .cx-select-container, oj-select-single, oj-select-one, oj-combobox-one, oj-c-select-single, [class*="oj-select"], [class*="oj-combobox"], [class*="oj-searchselect"]';
export function isOracleSelect(el: Element): boolean {
  return el instanceof HTMLInputElement && el.getAttribute('role') === 'combobox' && !!el.closest(ORACLE_SELECT);
}

export function isVisibleInPage(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden) return false;
  const style = getComputedStyle(h);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return h.getClientRects().length > 0;
}

// ---- Text helpers ----

/** Text of a node without nested form controls or select option lists. */
export function textOf(node: Element | null | undefined): string {
  if (!node) return '';
  if (!node.childElementCount) return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  const clone = node.cloneNode(true) as Element;
  clone.querySelectorAll('input, textarea, select, button, script, style, template, svg').forEach((n) => n.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function cleanQuestion(raw: string): { text: string; requiredMark: boolean } {
  const requiredMark = /\*|\(required\)/i.test(raw);
  const text = raw
    .replace(/\*/g, ' ')
    .replace(/\((required|optional)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*:\s*$/, '')
    .trim();
  return { text, requiredMark };
}

function byIds(doc: Document, ids: string | null): Element[] {
  if (!ids) return [];
  return ids
    .split(/\s+/)
    .map((id) => doc.getElementById(id))
    .filter((e): e is HTMLElement => !!e);
}

function humanize(s: string): string {
  return s
    .replace(/\[\]$/, '')
    .replace(/.*\[([^\]]+)\]$/, '$1')
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

// ---- Collection ----

/** A dropdown button counts as a field only when a label links it to a question (as the press guard requires). */
function labelledDropdownButton(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).labels?.length || el.closest('label')) return true;
  return byIds(el.ownerDocument, el.getAttribute('aria-labelledby')).some((r) => r !== el && !!textOf(r));
}

function skipControl(el: HTMLElement, opts: DetectOptions): boolean {
  if (el.closest('[aria-hidden="true"]')) return true;
  // Language pickers, account menus and similar listbox buttons are not form questions.
  if (el instanceof HTMLButtonElement && !labelledDropdownButton(el)) return true;
  if ((el as HTMLInputElement).disabled) return true;
  if (el instanceof HTMLInputElement) {
    const type = el.type.toLowerCase();
    if (SKIP_INPUT_TYPES.has(type)) return true;
    // Hidden mirror inputs used by custom dropdowns for native validation.
    if (el.tabIndex === -1 && el.getAttribute('aria-hidden') === 'true') return true;
    if (type === 'file') return false; // File inputs are usually visually hidden behind a button.
  }
  if ((el as HTMLInputElement).readOnly && el.getAttribute('role') !== 'combobox') return true;
  return !opts.isVisible(el);
}

/** react-select before v5 has no role="combobox"; its input still sits in a "__control" with a list autocomplete. */
function isReactSelectInput(el: HTMLElement): boolean {
  return el instanceof HTMLInputElement && (/^react-select-[\w-]+-input$/.test(el.id) || (el.getAttribute('aria-autocomplete') === 'list' && !!el.closest('[class*="__control"]')));
}

function kindOf(el: HTMLElement): FieldKind {
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  if (el.getAttribute('role') === 'combobox' || isReactSelectInput(el) || isWorkdayPrompt(el) || el.matches(DROPDOWN_BUTTON_SELECTOR)) return 'combobox';
  if (el instanceof HTMLInputElement) {
    switch (el.type.toLowerCase()) {
      case 'radio':
        return 'radio';
      case 'checkbox':
        return 'checkbox';
      case 'file':
        return 'file';
    }
  }
  return 'text';
}

function groupContainer(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('fieldset, [role="radiogroup"], [role="group"]');
}

// ---- Question text ----

function labelFromLabelling(el: HTMLElement): string {
  const doc = el.ownerDocument;
  // A dropdown button often lists itself in aria-labelledby to announce its value; that is not the question.
  const labelled = byIds(doc, el.getAttribute('aria-labelledby')).filter((r) => r !== el).map(textOf).join(' ').trim();
  if (labelled) return labelled;
  const labels = (el as HTMLInputElement).labels;
  if (labels && labels.length) {
    const t = Array.from(labels).map(textOf).join(' ').trim();
    if (t) return t;
  }
  const wrapping = el.closest('label');
  if (wrapping) {
    const t = textOf(wrapping);
    if (t) return t;
  }
  return el.getAttribute('aria-label')?.trim() ?? '';
}

function groupLabel(group: HTMLElement): string {
  const legend = group.querySelector(':scope > legend');
  const legendText = textOf(legend);
  if (legendText) return legendText;
  const labelled = byIds(group.ownerDocument, group.getAttribute('aria-labelledby')).map(textOf).join(' ').trim();
  if (labelled) return labelled;
  return group.getAttribute('aria-label')?.trim() ?? '';
}

/** Walk up to the largest ancestor that still contains only this field, and use its text. */
function nearbyText(anchor: HTMLElement, own: HTMLElement[]): string {
  let node: HTMLElement | null = anchor.parentElement;
  let best = '';
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    const controls = Array.from(node.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter(
      (c) => !(c instanceof HTMLInputElement && c.type === 'hidden'),
    );
    if (controls.some((c) => !own.includes(c))) break;
    const clone = node.cloneNode(true) as HTMLElement;
    // Drop option labels so a radio group's question isn't polluted by "Yes No".
    clone.querySelectorAll('label, option').forEach((l) => {
      if (l.querySelector('input[type="radio"], input[type="checkbox"]') || l.tagName === 'OPTION') l.remove();
    });
    const t = textOf(clone);
    if (t && t.length <= 400) best = t;
  }
  return best;
}

function optionLabel(control: HTMLElement): string {
  return labelFromLabelling(control) || (control as HTMLInputElement).value || '';
}

/** Labels that name the control, not the question ("Select One", "Please select", "Answer"). */
function weakQuestion(text: string): boolean {
  return !text || isPlaceholderOption(text) || /^(answer|response|your answer|please answer|yes ?\/ ?no)$/i.test(text);
}

const MAX_CONTEXT = 1500;

function realControls(node: Element): HTMLElement[] {
  return Array.from(node.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter(
    (c) => !(c instanceof HTMLInputElement && c.type === 'hidden'),
  );
}

const BLOCK_SELECTOR = 'p, div, h1, h2, h3, h4, h5, h6, li, section';

/** A wrapper of paragraphs reads as its paragraphs; anything else as one block. */
function blockTexts(el: Element): string[] {
  const kids = Array.from(el.children).filter((c) => c.matches(BLOCK_SELECTOR));
  const whole = textOf(el);
  if (kids.length < 2) return kids.length === 1 && textOf(kids[0]) === whole ? blockTexts(kids[0]) : [whole];
  const parts = kids.map(textOf).filter(Boolean);
  // Only split when the children carry all the text (no loose text between them).
  return parts.join(' ').length >= whole.length - 2 ? parts : [whole];
}

/**
 * Text blocks just before the field, for forms that put the question (often after long
 * explanatory paragraphs) above a bare "Select One". Walks previous siblings, then up through
 * ancestors that hold only this field, and stops at anything containing another control.
 */
export function precedingTextBlocks(anchor: HTMLElement, own: HTMLElement[]): string[] {
  const blocks: string[] = [];
  let total = 0;
  let node: HTMLElement = anchor;
  for (let depth = 0; depth < 4 && blocks.length === 0; depth++) {
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches(CONTROL_SELECTOR) || realControls(sib).some((c) => !own.includes(c))) return blocks;
      if (sib.matches('script, style, template, button')) continue;
      for (const t of blockTexts(sib).reverse()) {
        if (!t || isPlaceholderOption(t)) continue;
        blocks.unshift(t);
        total += t.length;
        if (total >= MAX_CONTEXT) return blocks;
      }
    }
    const parent = node.parentElement;
    if (!parent || parent === node.ownerDocument.body || realControls(parent).some((c) => !own.includes(c))) break;
    node = parent;
  }
  return blocks;
}

/** The asking part of a run of text blocks: the last block, or its last question if that block is long. */
function questionFromBlocks(blocks: string[]): { question: string; context: string } {
  const last = blocks[blocks.length - 1] ?? '';
  let question = last;
  if (last.length > 400) {
    const asks = last.match(/[^.?!]+\?/g);
    question = asks?.[asks.length - 1]?.trim() ?? last.slice(-400);
  }
  const context = blocks.join(' ').replace(question, ' ').replace(/\s+/g, ' ').trim();
  return { question, context };
}

export function questionFor(
  el: HTMLElement,
  controls: HTMLElement[],
  isGroup: boolean,
): { text: string; requiredMark: boolean; context?: string } {
  const anchor = isGroup ? (groupContainer(el) ?? el) : el;
  const labelled: string[] = [];
  if (isGroup) {
    const g = groupContainer(el);
    if (g) labelled.push(groupLabel(g));
  } else {
    labelled.push(labelFromLabelling(el));
  }
  let requiredMark = false;
  for (const c of labelled) {
    const cleaned = cleanQuestion(c);
    requiredMark ||= cleaned.requiredMark;
    if (!weakQuestion(cleaned.text)) return { ...cleaned, requiredMark };
  }
  const near = cleanQuestion(nearbyText(anchor, controls));
  requiredMark ||= near.requiredMark;
  const blocks = precedingTextBlocks(anchor, controls);
  // Several paragraphs above the field read better as "question + context" than run together.
  const preferBlocks = blocks.length > 0 && (weakQuestion(near.text) || (blocks.length >= 2 && near.text.includes(cleanQuestion(blocks[blocks.length - 1]).text)));
  if (!preferBlocks && !weakQuestion(near.text)) return { ...near, requiredMark };
  if (blocks.length) {
    const { question, context } = questionFromBlocks(blocks);
    const cleaned = cleanQuestion(question);
    if (!weakQuestion(cleaned.text)) {
      return { text: cleaned.text, requiredMark: requiredMark || cleaned.requiredMark, context: context.slice(0, MAX_CONTEXT) || undefined };
    }
  }
  if (!weakQuestion(near.text)) return { ...near, requiredMark };
  for (const c of [el.getAttribute('placeholder') ?? '', humanize(el.getAttribute('name') ?? el.id ?? '')]) {
    const cleaned = cleanQuestion(c);
    if (!weakQuestion(cleaned.text)) return { ...cleaned, requiredMark };
  }
  return { text: '', requiredMark };
}

// ---- Values, options, descriptions ----

function selectOptions(sel: HTMLSelectElement): string[] {
  return Array.from(sel.options)
    .filter((o) => !isPlaceholderOption(o.text, o.value))
    .map((o) => o.text.trim());
}

/** Value currently shown by a react-select style combobox, if any. */
export function comboboxValues(el: HTMLElement): string[] {
  // Workday dropdown button: shows the chosen option, or "Select One".
  if (el.matches(DROPDOWN_BUTTON_SELECTOR)) {
    const t = textOf(el);
    return t && !isPlaceholderOption(t) ? [t] : [];
  }
  // Workday prompt: chosen items appear as pills next to the search input.
  // Oracle: the input's own value is the chosen label ("Select an Option" is a placeholder, not a value).
  if (isOracleSelect(el)) {
    const v = (el as HTMLInputElement).value.replace(/\s+/g, ' ').trim();
    return v && !isPlaceholderOption(v) ? [v] : [];
  }
  const prompt = isWorkdayPrompt(el) ? el.closest('[data-automation-id="multiSelectContainer"]') ?? el.parentElement : null;
  if (prompt) return Array.from(prompt.querySelectorAll('[data-automation-id="selectedItem"]')).map(pillText).filter(Boolean);
  const control = el.closest('[class*="control"]') ?? el.parentElement?.parentElement;
  if (!control) return [];
  const vals = control.querySelectorAll('[class*="single-value"], [class*="singleValue"], [class*="multi-value__label"], [class*="multiValue"] > div:first-child');
  return Array.from(vals)
    .map((v) => textOf(v))
    .filter(Boolean);
}

/** A chosen-item pill's label, without its delete control. */
function pillText(pill: Element): string {
  const clone = pill.cloneNode(true) as Element;
  clone.querySelectorAll('[role="button"], button, [data-automation-id*="delete" i], [aria-hidden="true"]').forEach((n) => n.remove());
  return textOf(clone);
}

export function comboboxDisplayValue(el: HTMLElement): string { return comboboxValues(el).join(', '); }

function currentValue(kind: FieldKind, el: HTMLElement, controls: HTMLElement[]): string {
  switch (kind) {
    case 'text':
    case 'textarea':
      return (el as HTMLInputElement).value ?? '';
    case 'select': {
      const sel = el as HTMLSelectElement;
      return sel.value ? (sel.selectedOptions[0]?.text.trim() ?? '') : '';
    }
    case 'radio':
    case 'checkboxGroup':
      return controls
        .filter((c) => (c as HTMLInputElement).checked)
        .map(optionLabel)
        .join(', ');
    case 'checkbox':
      return (el as HTMLInputElement).checked ? 'Yes' : '';
    case 'combobox':
      return comboboxDisplayValue(el);
    case 'file':
      return (el as HTMLInputElement).files?.length ? 'Uploaded' : '';
  }
}

function descriptionFor(el: HTMLElement): string {
  return byIds(el.ownerDocument, el.getAttribute('aria-describedby'))
    .filter((d) => !/error|placeholder/i.test(d.id))
    .map(textOf)
    .filter((t) => t && !/^select\.{0,3}$/i.test(t))
    .join(' ')
    .trim();
}

// ---- Main ----

let counter = 0;

function stamp(controls: HTMLElement[]): string {
  const existing = controls[0].getAttribute(ID_ATTR);
  const id = existing ?? `aa${Date.now().toString(36)}${(counter++).toString(36)}`;
  for (const c of controls) if (c.getAttribute(ID_ATTR) !== id) c.setAttribute(ID_ATTR, id);
  return id;
}

export function detectFields(root: ParentNode, opts: DetectOptions): RawField[] {
  const all = Array.from(root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter((el) => !skipControl(el, opts));
  const radios = new Map<string, HTMLElement[]>();
  const checks = new Map<HTMLElement, HTMLElement[]>();
  for (const el of all) {
    if (!(el instanceof HTMLInputElement)) continue;
    if (el.type === 'radio') {
      const group = radios.get(el.name) ?? [];
      group.push(el);
      radios.set(el.name, group);
    } else if (el.type === 'checkbox') {
      const container = groupContainer(el);
      if (container) {
        const group = checks.get(container) ?? [];
        group.push(el);
        checks.set(container,group);
      }
    }
  }
  const seen = new Set<HTMLElement>();
  const out: RawField[] = [];

  for (const el of all) {
    if (seen.has(el)) continue;
    let kind = kindOf(el);
    let controls = [el];

    if (kind === 'radio') {
      const name = (el as HTMLInputElement).name;
      const scope = groupContainer(el) ?? (el as HTMLInputElement).form ?? root;
      controls = radios.get(name)!.filter(c => (name || groupContainer(c) === groupContainer(el)) && scope.contains(c));
    } else if (kind === 'checkbox') {
      const g = groupContainer(el);
      const siblings = g ? checks.get(g)! : [el];
      if (siblings.length > 1) {
        kind = 'checkboxGroup';
        controls = siblings;
      }
    }
    controls.forEach((c) => seen.add(c));

    const isGroup = kind === 'radio' || kind === 'checkboxGroup';
    const q = questionFor(el, controls, isGroup);
    const group = isGroup ? groupContainer(el) : null;
    const description = [...new Set([q.context ?? '', group ? descriptionFor(group) : '', ...controls.map(descriptionFor)])].filter(Boolean).join(' ');
    const container = el.closest('.field, .field-wrapper, .form-group, .application-question') ?? el.parentElement;

    const options =
      kind === 'select'
        ? selectOptions(el as HTMLSelectElement)
        : isGroup
          ? controls.map(optionLabel).map((t) => cleanQuestion(t).text)
          : kind === 'checkbox'
            ? []
            : [];

    const maxLength = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.maxLength : -1;
    const limitText = [description, textOf(container)].join(' ');
    const limit = kind === 'text' || kind === 'textarea' ? combineLimits(maxLength > 0 ? maxLength : null, parseLimitText(limitText)) : null;

    const required =
      q.requiredMark ||
      controls.some((c) => (c as HTMLInputElement).required || c.getAttribute('aria-required') === 'true') ||
      (isGroup && groupContainer(el)?.getAttribute('aria-required') === 'true');

    out.push({
      el,
      controls,
      field: {
        id: stamp(controls),
        question: q.text,
        description: description || undefined,
        kind,
        required: !!required,
        options,
        multiple: kind === 'checkboxGroup' || (el instanceof HTMLSelectElement && el.multiple),
        limit,
        currentValue: currentValue(kind, el, controls),
        currentValues: kind === 'checkboxGroup' ? controls.filter(c => (c as HTMLInputElement).checked).map(optionLabel)
          : el instanceof HTMLSelectElement && el.multiple ? Array.from(el.selectedOptions).map(o => o.text.trim())
          : kind === 'combobox' ? comboboxValues(el) : undefined,
        sensitive: null,
        autocomplete: el.getAttribute('autocomplete') || undefined,
        inputType: el instanceof HTMLInputElement ? el.type : undefined,
      },
    });
  }
  return out;
}
