// The one place this extension may press a <button>: the trigger of a Workday-style dropdown.
// Everything else (safeClick, pressToOpen for inputs) refuses buttons outright.
//
// A button is pressed only when ALL of these hold (rules approved by the user):
//  1. It declares a listbox popup (aria-haspopup="listbox"), or carries Workday's select-widget id
//     (data-automation-id="selectWidget", the pre-2023 dropdown button).
//  2. It cannot submit or navigate: its effective type is not "submit" (a <button> with no type
//     attribute inside a <form> is a submit button), it is not inside a footer or navigation bar, and
//     it is not in the form's last-step container (a button bar holding Next/Submit-style actions).
//  3. Its own visible text, and its aria-label with the linked question text cut out, contain none of
//     NAV_WORDS (case-insensitive, whole words). The question's own words do not count: Are you
//     willing to submit to a background check? is a question, not a Submit button.
//  4. It belongs to a field we detected: a <label for>, a wrapping <label> or aria-labelledby links
//     it to that field's question.
// After a press, a listbox must appear within OPEN_TIMEOUT_MS. If none does, the caller presses
// Escape, restores focus and calls markCouldNotOpen(): the element is never pressed again on this page.
// Every decision is logged (pressLog) so the side panel can show an audit trail.

import type { PressLogEntry } from '../shared/messages';
import { normalizeText } from '../shared/normalize';

export const NAV_WORDS = /\b(next|continue|submit|apply|save|review|back|sign[\s-]?in|upload|delete|remove)\b/i;
export const OPEN_TIMEOUT_MS = 500;
/** Workday's older dropdown buttons, identified by data-automation-id. */
const WORKDAY_SELECT_IDS = new Set(['selectWidget']);
const FOOTER_OR_NAV = [
  'footer', 'nav', '[role="navigation"]', '[role="contentinfo"]',
  '[data-automation-id*="footer" i]', '[data-automation-id*="navigation" i]',
  '[class*="footer" i]', '[class*="navbar" i]', '[class*="nav-bar" i]',
].join(', ');
/** Workday's review step (the last one before Submit) and generic final-step wrappers. */
const LAST_STEP = '[data-automation-id*="review" i], [data-step="review" i], [class*="review-step" i]';

const MAX_LOG = 200;
const log: PressLogEntry[] = [];
const neverAgain = new WeakSet<Element>();

/** A <button> (or role="button") that might open a dropdown menu. */
export function isButtonTrigger(el: Element): boolean {
  return el instanceof HTMLButtonElement || el.getAttribute('role') === 'button';
}

function ownText(el: HTMLElement): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Texts that link the trigger to a question: label[for], a wrapping label, aria-labelledby (minus itself). */
export function linkedLabelTexts(el: HTMLElement): string[] {
  const doc = el.ownerDocument;
  const out: string[] = [];
  for (const l of Array.from((el as HTMLButtonElement).labels ?? [])) out.push(ownText(l as HTMLElement));
  const wrapping = el.closest('label');
  if (wrapping) out.push(ownText(wrapping));
  for (const id of el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? []) {
    const ref = doc.getElementById(id);
    if (ref && ref !== el && !ref.contains(el)) out.push(ownText(ref));
  }
  return out.filter(Boolean);
}

function linksToQuestion(el: HTMLElement, question: string | undefined): boolean {
  const q = normalizeText(question ?? '');
  if (!q) return false;
  return linkedLabelTexts(el).some((t) => {
    const n = normalizeText(t);
    return !!n && (n.includes(q) || q.includes(n));
  });
}

/** The nearest ancestor that also holds other buttons but not the field's label: the trigger's button bar. */
function inLastStepContainer(el: HTMLElement): boolean {
  if (el.closest(LAST_STEP)) return true;
  const labels = new Set<Element>([...Array.from((el as HTMLButtonElement).labels ?? []), ...(el.getAttribute('aria-labelledby')?.split(/\s+/) ?? []).map((id) => el.ownerDocument.getElementById(id)).filter((x): x is HTMLElement => !!x && x !== el)]);
  for (let node = el.parentElement; node && node !== el.ownerDocument.body; node = node.parentElement) {
    // Reached the field's own container: anything above belongs to the wider form, not a button bar.
    if ([...labels].some((l) => node!.contains(l))) return false;
    const actions = Array.from(node.querySelectorAll<HTMLElement>('button, input[type="submit"], input[type="button"], a[href]')).filter((b) => b !== el);
    if (actions.some((b) => (b as HTMLButtonElement).type === 'submit' || NAV_WORDS.test(`${ownText(b)} ${b.getAttribute('aria-label') ?? ''} ${(b as HTMLInputElement).value ?? ''}`))) return true;
  }
  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The button's aria-label with the linked question text cut out. Workday repeats the question in the
 * trigger's aria-label ("Are you willing to submit to a background check? Select One Required"), and
 * the question's own words must not count as the button's navigation words. Only text of a linked label
 * (label[for], wrapping label, aria-labelledby) is removed; whatever is left is still checked.
 */
export function ariaLabelWithoutQuestion(el: HTMLElement): string {
  let rest = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim();
  const texts = linkedLabelTexts(el)
    .flatMap((t) => [t, t.replace(/[*✱]/g, '')])
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const t of texts) {
    rest = rest.replace(new RegExp(escapeRegExp(t).replace(/ /g, '\\s+'), 'gi'), ' ');
  }
  return rest.replace(/\s+/g, ' ').trim();
}

/** Why this button may (or may not) be pressed. Pure check: presses nothing, logs nothing. */
export function checkButtonPress(el: HTMLElement, question: string | undefined): { allowed: boolean; reason: string } {
  const refuse = (reason: string) => ({ allowed: false, reason });
  if (neverAgain.has(el)) return refuse('did not open a listbox earlier; never pressed again');
  if (el.matches(':disabled, [aria-disabled="true"]')) return refuse('disabled');
  const haspopup = el.getAttribute('aria-haspopup') === 'listbox';
  const workdayId = WORKDAY_SELECT_IDS.has(el.getAttribute('data-automation-id') ?? '');
  if (!haspopup && !workdayId) return refuse('no aria-haspopup="listbox" and not a Workday select widget');
  if (el instanceof HTMLButtonElement && el.type === 'submit') return refuse('submit button (type="submit" or no type inside a form)');
  if (el.closest(FOOTER_OR_NAV)) return refuse('inside a footer or navigation bar');
  if (inLastStepContainer(el)) return refuse("inside the form's last-step / Next-Submit button bar");
  const textHit = ownText(el).match(NAV_WORDS);
  if (textHit) return refuse(`visible text contains "${textHit[0]}"`);
  const ariaHit = ariaLabelWithoutQuestion(el).match(NAV_WORDS);
  if (ariaHit) return refuse(`aria-label (question text removed) contains "${ariaHit[0]}"`);
  if (!linksToQuestion(el, question)) return refuse('not linked by label or aria-labelledby to a detected question');
  const how = haspopup ? 'aria-haspopup="listbox"' : 'Workday data-automation-id="selectWidget"';
  return { allowed: true, reason: `${how}; type="button"; not in footer/nav/last step; no navigation words; labelled "${linkedLabelTexts(el)[0].slice(0, 80)}"` };
}

function record(entry: Omit<PressLogEntry, 'at'>): PressLogEntry {
  const full = { at: Date.now(), ...entry };
  log.push(full);
  if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
  return full;
}

function dispatch(el: HTMLElement, type: string, Ctor: typeof MouseEvent): void {
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0 }));
}

/**
 * Press a dropdown button the way a mouse click would, if the rules allow it. Returns the log entry;
 * the caller fills in `outcome` once it knows whether a listbox appeared.
 */
export function pressButton(el: HTMLElement, question: string | undefined): PressLogEntry {
  const check = checkButtonPress(el, question);
  const entry = record({ text: ownText(el).slice(0, 120), ariaLabel: el.getAttribute('aria-label') ?? undefined, question, allowed: check.allowed, reason: check.reason, outcome: check.allowed ? undefined : 'refused' });
  if (!check.allowed) return entry;
  const Pointer = (typeof PointerEvent === 'function' ? PointerEvent : MouseEvent) as typeof MouseEvent;
  dispatch(el, 'pointerdown', Pointer);
  dispatch(el, 'mousedown', MouseEvent);
  el.focus({ preventScroll: true });
  dispatch(el, 'pointerup', Pointer);
  dispatch(el, 'mouseup', MouseEvent);
  dispatch(el, 'click', MouseEvent);
  return entry;
}

/** No listbox appeared after pressing: never press this element again on this page. */
export function markCouldNotOpen(el: HTMLElement, entry?: PressLogEntry): void {
  neverAgain.add(el);
  if (entry) entry.outcome = 'could not open';
}

export function couldNotOpen(el: Element): boolean {
  return neverAgain.has(el);
}

export function pressLog(): PressLogEntry[] {
  return log.map((e) => ({ ...e }));
}
