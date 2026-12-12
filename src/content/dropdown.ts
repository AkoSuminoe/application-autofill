// Custom dropdowns (react-select and friends): find their menu, read its options without selecting
// anything, and close it again. Shared by option reading during scans and by filling.
//
// Reading is deliberately side-effect free: it opens the menu with the mouse events a user would
// produce, never types, never fires input/change, closes with Escape and puts focus back.

import { isPlaceholderOption } from '../shared/options';
import type { PressLogEntry } from '../shared/messages';
import { isOracleSelect, isWorkdayPrompt, textOf, type RawField } from './detect/generic';
import { couldNotOpen, isButtonTrigger, markCouldNotOpen, OPEN_TIMEOUT_MS, pressButton } from './press-guard';

// Workday: options carry data-automation-id="promptOption" (often a div inside li[role=option]);
// search/prompt results sit in data-automation-id="activeListContainer".
const OPTION_SELECTOR = '[role="option"], [class*="__option"]:not([class*="__options"]), [data-automation-id="promptOption"]';
const MENU_SELECTOR = '[role="listbox"], [class*="__menu-list"], [class*="-MenuList"], [class*="__menu"], [data-automation-id="activeListContainer"]';
const NOTICE_SELECTOR = '[class*="menu-notice"], [class*="notice--no-options"], [class*="NoOptionsMessage"], [class*="LoadingMessage"]';
/** Never dispatch events on anything that could submit or navigate. */
const FORBIDDEN = 'button, a[href], input[type="submit"], input[type="button"], input[type="image"], input[type="reset"]';

export interface MenuRead {
  options: string[];
  /** False when the cap stopped reading, or the list kept loading. */
  complete: boolean;
  /** The menu opened empty or with a "type to search" notice: options only appear after typing. */
  typeahead: boolean;
}

export interface ReadLimits {
  /** How long to wait for the menu to open. */
  openTimeout?: number;
  /** Scroll attempts for lazy or virtualised lists. */
  maxScrolls?: number;
  maxOptions?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | null | undefined, timeout: number, interval = 40): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(interval);
  }
}

function visible(el: Element): boolean {
  return !el.closest('[hidden], [aria-hidden="true"]') && (el as HTMLElement).style?.display !== 'none';
}

/** react-select's classNamePrefix, read from its control ("rs__control" -> "rs"). */
function classPrefix(trigger: HTMLElement): string | null {
  const control = trigger.closest('[class*="__control"]');
  const m = control?.className.toString().match(/(?:^|\s)([\w-]+)__control(?:\s|$)/);
  return m ? m[1] : null;
}

/** The widget around a trigger: react-select container, or the nearest ancestor holding a listbox. */
function widgetOf(trigger: HTMLElement): Element | null {
  return trigger.closest('[class*="container"], [class*="shell"], [class*="select"]:not(select)');
}

/**
 * The open menu belonging to `trigger`, wherever it was rendered. In order: aria-controls/aria-owns,
 * the list holding aria-activedescendant, the widget itself, react-select's prefixed menu (portals),
 * then a menu that appeared after opening (`before` = menus that already existed).
 */
export function menuFor(trigger: HTMLElement, before?: Set<Element>): HTMLElement | null {
  if (trigger.getAttribute('aria-expanded') === 'false') return null;
  const doc = trigger.ownerDocument;
  for (const attr of ['aria-controls', 'aria-owns']) {
    const ids = trigger.getAttribute(attr)?.split(/\s+/).filter(Boolean) ?? [];
    for (const id of ids) {
      const el = doc.getElementById(id);
      if (el && visible(el)) return el;
    }
  }
  const active = trigger.getAttribute('aria-activedescendant');
  const activeEl = active ? doc.getElementById(active) : null;
  const viaActive = activeEl?.closest<HTMLElement>(MENU_SELECTOR);
  if (viaActive && visible(viaActive)) return viaActive;
  const own = widgetOf(trigger)?.querySelector<HTMLElement>(MENU_SELECTOR);
  if (own && visible(own) && own.querySelector(`${OPTION_SELECTOR}, ${NOTICE_SELECTOR}`)) return own;
  const prefix = classPrefix(trigger);
  if (prefix) {
    // classPrefix only ever returns [\w-]+, which is a safe class selector as is.
    const portal = doc.querySelector<HTMLElement>(`.${prefix}__menu`);
    if (portal && visible(portal)) return portal;
  }
  if (before) {
    const fresh = Array.from(doc.querySelectorAll<HTMLElement>(MENU_SELECTOR)).filter((m) => !before.has(m) && visible(m));
    // Outermost new menu, so its options and notices are all inside it.
    const top = fresh.find((m) => !fresh.some((o) => o !== m && o.contains(m)));
    if (top) return top;
  }
  return null;
}

export function menuOptions(menu: Element): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(OPTION_SELECTOR)).filter(
    (o) => visible(o) && !o.matches('[aria-disabled="true"]') && textOf(o) && !o.querySelector(OPTION_SELECTOR),
  );
}

/** "No options", "Type to search", "Loading…". Unlabelled notices count when the menu has no options. */
export function menuNotice(menu: Element): string {
  return textOf(menu.querySelector(NOTICE_SELECTOR)) || (menuOptions(menu).length ? '' : textOf(menu));
}

/** With real layout we can tell a list that fits from one that scrolls; jsdom has no layout. */
function fitsWithoutScrolling(menu: HTMLElement): boolean {
  if (menu.getBoundingClientRect().height === 0) return false;
  return ![menu, ...Array.from(menu.querySelectorAll<HTMLElement>('*'))].some((el) => el.scrollHeight > el.clientHeight + 1);
}

/** Snapshot of the menus on the page, so a portal menu that appears on open can be told apart. */
export function existingMenus(doc: Document): Set<Element> {
  return new Set(doc.querySelectorAll(MENU_SELECTOR));
}

function mouse(el: Element, type: string): void {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
}

export interface Press {
  pressed: boolean;
  /** Set for dropdown buttons: the audit entry, whose outcome the caller completes. */
  entry?: PressLogEntry;
}

/**
 * Open the menu the way a mouse press would. react-select opens on mousedown, Greenhouse's wrapper on
 * mouseup, Workday's prompt input on click. Buttons go through the press guard (press-guard.ts).
 */
export function pressToOpen(trigger: HTMLElement, question?: string): Press {
  if (isButtonTrigger(trigger)) {
    const entry = pressButton(trigger, question);
    return { pressed: entry.allowed, entry };
  }
  // Oracle's inputs sit inside "input-row__control" wrappers whose listeners are on the input itself.
  const oracle = isOracleSelect(trigger);
  const control = oracle ? trigger : (trigger.closest('[class*="control"]') as HTMLElement | null) ?? trigger;
  if (control.matches(FORBIDDEN) || control.closest('button, a[href]')) return { pressed: false };
  mouse(control, 'mousedown');
  mouse(control, 'mouseup');
  if (isWorkdayPrompt(trigger)) mouse(control, 'click');
  // Oracle cx-select opens on click; JET may already have opened on mousedown, and a click would close it.
  else if (oracle && trigger.getAttribute('aria-expanded') !== 'true') mouse(control, 'click');
  return { pressed: true };
}

/** A pressed button showed no listbox in time: Escape, never press it again. Focus is restored by the caller. */
export function giveUpOnButton(trigger: HTMLElement, press: Press): void {
  pressEscape(trigger);
  markCouldNotOpen(trigger, press.entry);
}

/** How long to wait for a menu after pressing: buttons must show a listbox within 500 ms. */
export function openTimeoutFor(trigger: HTMLElement, fallback: number): number {
  return isButtonTrigger(trigger) ? OPEN_TIMEOUT_MS : fallback;
}

export function pressEscape(trigger: HTMLElement): void {
  const init: KeyboardEventInit = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true } as KeyboardEventInit;
  trigger.dispatchEvent(new KeyboardEvent('keydown', init));
  trigger.dispatchEvent(new KeyboardEvent('keyup', init));
}

/** Nudge a lazy or virtualised list to render more: scroll its scroller to the end. */
export function scrollMenu(menu: HTMLElement): void {
  const win = menu.ownerDocument.defaultView;
  const scrollable = (el: HTMLElement) =>
    el.scrollHeight > el.clientHeight || /auto|scroll/.test(win?.getComputedStyle(el).overflowY ?? '');
  const scrollers = [menu, ...Array.from(menu.querySelectorAll<HTMLElement>('*'))].filter(scrollable).slice(0, 4);
  const outer = scrollers[0] ?? menu.querySelector<HTMLElement>(MENU_SELECTOR) ?? menu;
  // Virtualised lists listen for scroll on their own scroller, which may be nested.
  for (const el of scrollers.length ? scrollers : [outer]) {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event('scroll', { bubbles: false }));
  }
  // react-select's onMenuScrollToBottom listens to wheel, not scroll, and only fires again after the
  // list has "left" the bottom: nudge up first, then wheel past the end.
  outer.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }));
  outer.scrollTop = outer.scrollHeight;
  outer.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.max(outer.clientHeight, 400), bubbles: true, cancelable: true }));
}

/**
 * Open `trigger`'s menu, collect every option label and close it again without selecting.
 * Restores focus to whatever had it before. Returns null if the menu never opened.
 */
export async function readOptions(trigger: HTMLElement, limits: ReadLimits = {}, question?: string): Promise<MenuRead | null> {
  const { maxScrolls = 30, maxOptions = 1000 } = limits;
  const openTimeout = openTimeoutFor(trigger, limits.openTimeout ?? 1200);
  const doc = trigger.ownerDocument;
  const win = doc.defaultView;
  const previous = doc.activeElement as HTMLElement | null;
  const scroll = win ? [win.scrollX, win.scrollY] : null;
  const before = existingMenus(doc);
  const press = pressToOpen(trigger, question);
  if (!press.pressed) return null;
  try {
    const menu = await waitFor(() => menuFor(trigger, before), openTimeout);
    if (!menu) {
      if (press.entry) giveUpOnButton(trigger, press);
      return null;
    }
    if (press.entry) press.entry.outcome = 'opened';
    // Give async menus a moment to show options or a notice.
    await waitFor(() => menuOptions(menuFor(trigger, before) ?? menu).length || menuNotice(menuFor(trigger, before) ?? menu), 400);

    const seen: string[] = [];
    const add = (m: Element) => {
      let added = 0;
      for (const o of menuOptions(m)) {
        const t = textOf(o);
        if (seen.includes(t) || isPlaceholderOption(t)) continue;
        seen.push(t);
        added++;
      }
      return added;
    };
    let current = menuFor(trigger, before) ?? menu;
    add(current);
    let complete = true;
    let idle = 0;
    const pageable = seen.length > 0 && !fitsWithoutScrolling(current);
    for (let i = 0; pageable && i < maxScrolls; i++) {
      if (seen.length >= maxOptions) { complete = false; break; }
      scrollMenu(current);
      const grew = await waitFor(() => {
        current = menuFor(trigger, before) ?? current;
        return add(current) > 0 || null;
      }, 250);
      if (grew) { idle = 0; continue; }
      if (++idle >= 2) break;
      if (i === maxScrolls - 1) complete = false;
    }
    if (seen.length >= maxOptions) complete = false;
    const notice = menuNotice(current);
    const typeahead = seen.length === 0 || /type|search|start|enter|characters/i.test(notice);
    return { options: seen.slice(0, maxOptions), complete, typeahead };
  } finally {
    await closeMenu(trigger, before);
    if (previous && previous !== doc.body && previous.isConnected && previous !== trigger) previous.focus({ preventScroll: true });
    else if (doc.activeElement === trigger) trigger.blur();
    if (scroll && win && (win.scrollX !== scroll[0] || win.scrollY !== scroll[1])) win.scrollTo(scroll[0], scroll[1]);
  }
}

/** Escape (to the trigger, then to wherever the menu moved focus), then blur. Never clicks anything. */
export async function closeMenu(trigger: HTMLElement, before?: Set<Element>): Promise<void> {
  if (!menuFor(trigger, before)) return;
  pressEscape(trigger);
  if (await waitFor(() => !menuFor(trigger, before) || null, 300)) return;
  const focused = trigger.ownerDocument.activeElement as HTMLElement | null;
  if (focused && focused !== trigger && focused !== trigger.ownerDocument.body) {
    pressEscape(focused);
    if (await waitFor(() => !menuFor(trigger, before) || null, 300)) return;
  }
  trigger.blur();
  await waitFor(() => !menuFor(trigger, before) || null, 300);
}

// ---- Option reading during scans ----

/** Options read per field, keyed by field id + question so a re-rendered or reworded field is read again. */
export type OptionCache = Map<string, MenuRead | null>;

const cacheKey = (r: RawField) => `${r.field.id}\u0000${r.field.question}`;

/** Custom dropdowns whose options the page didn't expose up front. */
export function needsOptions(r: RawField, cache: OptionCache): boolean {
  return r.field.kind === 'combobox' && r.field.options.length === 0 && !cache.has(cacheKey(r)) && r.el.isConnected && !couldNotOpen(r.el);
}

/** Copy cached reads onto freshly scanned fields. */
export function applyOptionCache(raw: RawField[], cache: OptionCache): void {
  for (const r of raw) {
    if (r.field.kind !== 'combobox') continue;
    if (couldNotOpen(r.el)) r.field.couldNotOpen = true;
    if (r.field.options.length) continue;
    const read = cache.get(cacheKey(r));
    if (!read) continue;
    if (read.typeahead) r.field.typeahead = true;
    else {
      r.field.options = read.options;
      if (!read.complete) r.field.optionsPartial = true;
    }
  }
}

/** Read one dropdown and remember the result (null = the menu never opened; not retried). */
export async function readFieldOptions(r: RawField, cache: OptionCache, limits?: ReadLimits): Promise<MenuRead | null> {
  const result = await readOptions(r.el, limits, r.field.question);
  cache.set(cacheKey(r), result);
  return result;
}

/** The user is typing or choosing somewhere: opening menus now would steal their focus. */
export function userIsBusy(doc: Document): boolean {
  const a = doc.activeElement as HTMLElement | null;
  if (!a || a === doc.body) return false;
  return a.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"]');
}

/**
 * Read the options of every dropdown that still needs them, one at a time. Stops early when
 * `shouldStop` says so (user started typing, page navigated, a fill began). Returns how many were read.
 */
export async function readMissingOptions(raw: RawField[], cache: OptionCache, shouldStop: () => boolean, limits?: ReadLimits): Promise<number> {
  let read = 0;
  for (const r of raw) {
    if (shouldStop()) break;
    if (!needsOptions(r, cache)) continue;
    await readFieldOptions(r, cache, limits);
    read++;
  }
  return read;
}
