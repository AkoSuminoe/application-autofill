// Custom dropdowns, step 2: Workday. Runs the fixture's own widget script in jsdom.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectFields, type RawField } from '../src/content/detect/generic';
import { scanPage } from '../src/content/detect/registry';
import { applyOptionCache, needsOptions, readOptions, type OptionCache } from '../src/content/dropdown';
import { fillField } from '../src/content/fill';
import { checkButtonPress, pressLog } from '../src/content/press-guard';

const FIXTURE = resolve('tests/fixtures/smart-select/workday.html');
const html = readFileSync(FIXTURE, 'utf8');
/** "real snapshot" unless the fixture's header comment says it was recreated. */
const provenance = /Recreat/i.test(html.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreation' : 'real snapshot';

declare global {
  interface Window { __wd: { footerClicks: string[]; selections: Record<string, string>; opened: string[] } }
}

let events: string[];
const record = (e: Event) => events.push(`${e.type}:${(e.target as HTMLElement).id}`);

beforeEach(() => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const script = doc.querySelector('script')!.textContent!;
  doc.querySelector('script')!.remove();
  document.body.innerHTML = doc.body.innerHTML;
  new Function(script)();
  events = [];
  document.addEventListener('input', record, true);
  document.addEventListener('change', record, true);
});
afterEach(() => {
  document.removeEventListener('input', record, true);
  document.removeEventListener('change', record, true);
  document.body.innerHTML = '';
});

const fields = (): RawField[] => detectFields(document.body, { isVisible: () => true });
const byQ = (q: string): RawField => {
  const f = fields().find((r) => r.field.question.startsWith(q));
  if (!f) throw new Error(`No field "${q}". Got: ${fields().map((r) => r.field.question).join(' | ')}`);
  return f;
};
const btn = (id: string) => document.getElementById(id) as HTMLButtonElement;
const lastLog = () => pressLog().at(-1)!;
const clicksOn = (el: HTMLElement) => {
  let n = 0;
  el.addEventListener('click', () => n++, true);
  return () => n;
};

describe(`[${provenance}] Workday detection`, () => {
  it('detects dropdown buttons and prompts as dropdowns with clean questions and values', () => {
    expect(byQ('What is the highest level of education').field).toMatchObject({
      kind: 'combobox', question: 'What is the highest level of education you have completed?', currentValue: '', required: true,
    });
    expect(byQ('Which office would you prefer?').field.kind).toBe('combobox');
    expect(byQ('How did you hear about us?').field.kind).toBe('combobox');
    expect(byQ('School or University').field.kind).toBe('combobox');
    const scanned = scanPage(document, new URL('https://example.wd3.myworkdayjobs.com/en-US/careers/job/apply') as unknown as Location, { isVisible: () => true });
    expect(scanned.raw.find((r) => r.field.question.startsWith('Are you legally authorized'))!.field.sensitive).toBe('right_to_work');
  });

  it('ignores listbox buttons no label links to a question (footer language picker)', () => {
    expect(fields().some((r) => r.el.matches('[data-automation-id="languageSelector"]'))).toBe(false);
  });
});

describe(`[${provenance}] Workday button press guard`, () => {
  it('allows the questionnaire dropdowns and says why', () => {
    expect(checkButtonPress(btn('input-q2'), byQ('What is the highest').field.question)).toMatchObject({ allowed: true, reason: expect.stringContaining('aria-haspopup="listbox"') });
    expect(checkButtonPress(btn('input-q5'), 'Which office would you prefer?')).toMatchObject({ allowed: true, reason: expect.stringContaining('selectWidget') });
  });

  it('refuses the footer, unlinked buttons, navigation words and submit buttons', () => {
    const lang = document.querySelector<HTMLElement>('[data-automation-id="languageSelector"]')!;
    expect(checkButtonPress(lang, 'Language')).toMatchObject({ allowed: false, reason: expect.stringContaining('footer') });
    // Not linked to the detected question.
    expect(checkButtonPress(btn('input-q2'), 'Which office would you prefer?').allowed).toBe(false);
    expect(checkButtonPress(btn('input-q2'), undefined).allowed).toBe(false);

    document.body.insertAdjacentHTML('beforeend', `
      <form id="f">
        <label for="b1">Choose a role</label><button id="b1" aria-haspopup="listbox">Select One</button>
      </form>
      <div><label for="b2">Next step</label><button type="button" id="b2" aria-haspopup="listbox">Continue</button></div>
      <div><label for="b3">Notes</label><button type="button" id="b3" aria-haspopup="listbox" aria-label="Submit application">Select One</button></div>
      <div><span>Preferred team</span><button type="button" id="b4" aria-haspopup="listbox">Select One</button></div>
      <div class="actions"><button type="button" id="b5" aria-haspopup="listbox" aria-labelledby="l5">Select One</button><button type="button">Next</button></div>
      <p id="l5">Preferred shift</p>
      <div><label for="b6">Plain button</label><button type="button" id="b6">Select One</button></div>
      <div><label for="b7">Is this the backend team?</label><button type="button" id="b7" aria-haspopup="listbox">Back-end</button></div>`);
    const reason = (id: string, q: string) => checkButtonPress(btn(id), q);
    expect(reason('b1', 'Choose a role')).toMatchObject({ allowed: false, reason: expect.stringContaining('submit') });
    expect(reason('b2', 'Next step')).toMatchObject({ allowed: false, reason: expect.stringContaining('"Continue"') });
    expect(reason('b3', 'Notes')).toMatchObject({ allowed: false, reason: expect.stringContaining('"Submit"') });
    expect(reason('b4', 'Preferred team')).toMatchObject({ allowed: false, reason: expect.stringContaining('not linked') });
    expect(reason('b5', 'Preferred shift')).toMatchObject({ allowed: false, reason: expect.stringContaining('last-step') });
    expect(reason('b6', 'Plain button')).toMatchObject({ allowed: false, reason: expect.stringContaining('aria-haspopup') });
    expect(reason('b7', 'Is this the backend team?')).toMatchObject({ allowed: false, reason: expect.stringContaining('"Back"') });
  });

  it('ignores navigation words that belong to the question, but not the button', () => {
    document.body.insertAdjacentHTML('beforeend', `
      <div><label for="c1">Are you willing to submit to a background check?<abbr>*</abbr></label>
        <button type="button" id="c1" aria-haspopup="listbox" aria-label="Are you willing to submit to a background check? Select One Required">Select One</button></div>
      <div><p id="c2l">Would you like to apply for other roles?</p>
        <button type="button" id="c2" aria-haspopup="listbox" aria-labelledby="c2l c2" aria-label="Would you like to apply for other roles? Select One">Select One</button></div>
      <div><label for="c3">Are you willing to submit to a background check?</label>
        <button type="button" id="c3" aria-haspopup="listbox" aria-label="Are you willing to submit to a background check? Submit">Select One</button></div>
      <div><label for="c4">Are you willing to submit to a background check?</label>
        <button type="button" id="c4" aria-haspopup="listbox">Submit</button></div>
      <div><label for="c5">Ready?</label>
        <button type="submit" id="c5" aria-haspopup="listbox" aria-label="Ready? Select One">Select One</button></div>`);
    const q = 'Are you willing to submit to a background check?';
    expect(checkButtonPress(btn('c1'), q)).toMatchObject({ allowed: true, reason: expect.stringContaining('labelled "Are you willing to submit') });
    expect(checkButtonPress(btn('c2'), 'Would you like to apply for other roles?').allowed).toBe(true);
    // Real Submit buttons are still refused: by what is left of the aria-label, by visible text, by type.
    expect(checkButtonPress(btn('c3'), q)).toMatchObject({ allowed: false, reason: expect.stringContaining('aria-label (question text removed) contains "Submit"') });
    expect(checkButtonPress(btn('c4'), q)).toMatchObject({ allowed: false, reason: expect.stringContaining('visible text contains "Submit"') });
    expect(checkButtonPress(btn('c5'), 'Ready?')).toMatchObject({ allowed: false, reason: expect.stringContaining('submit button') });
    // A question passed in by the caller does not strip anything that no label links to the button.
    document.body.insertAdjacentHTML('beforeend', `<div><label for="c6">Notes</label><button type="button" id="c6" aria-haspopup="listbox" aria-label="Submit application">Select One</button></div>`);
    expect(checkButtonPress(btn('c6'), 'Submit application').allowed).toBe(false);
  });
});

describe(`[${provenance}] reading Workday options`, () => {
  it('opens a dropdown button, reads its list, closes it and changes nothing', async () => {
    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    const read = await readOptions(btn('input-q2'), {}, 'What is the highest level of education you have completed?');
    expect(read).toMatchObject({ options: ['High School', "Bachelor's Degree", "Master's Degree", 'Doctorate'], typeahead: false });
    expect(btn('input-q2').textContent).toBe('Select One');
    expect(btn('input-q2').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(other);
    expect(events).toEqual([]);
    expect(window.__wd.selections).toEqual({});
    expect(lastLog()).toMatchObject({ allowed: true, outcome: 'opened', text: 'Select One', question: expect.stringContaining('highest level') });
  });

  it('reads a flat prompt list, and marks a search-only prompt as typeahead', async () => {
    const source = byQ('How did you hear about us?');
    expect(await readOptions(source.el, {}, source.field.question)).toMatchObject({ options: ['LinkedIn', 'Company Website', 'Job Board', 'Employee Referral', 'University Careers Fair'], typeahead: false });
    const school = byQ('School or University');
    expect(await readOptions(school.el, {}, school.field.question)).toMatchObject({ options: [], typeahead: true });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(events).toEqual([]);
  });

  it('gives up on a button that shows no list within 500 ms and never presses it again', async () => {
    const q6 = byQ('When could you start?');
    const clicks = clicksOn(q6.el);
    const started = Date.now();
    expect(await readOptions(q6.el, {}, q6.field.question)).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(lastLog()).toMatchObject({ allowed: true, outcome: 'could not open' });
    expect(clicks()).toBe(1);

    const cache: OptionCache = new Map();
    expect(needsOptions(q6, cache)).toBe(false);
    const raw = fields();
    applyOptionCache(raw, cache);
    expect(raw.find((r) => r.el === q6.el)!.field.couldNotOpen).toBe(true);

    expect(await readOptions(q6.el, {}, q6.field.question)).toBeNull();
    expect(await fillField(q6, 'Immediately')).toMatchObject({ status: 'refused' });
    expect(clicks()).toBe(1);
    expect(lastLog()).toMatchObject({ allowed: false, reason: expect.stringContaining('never pressed again') });
  });

  it('never presses the footer button, and logs the refusal', async () => {
    const lang = document.querySelector<HTMLElement>('[data-automation-id="languageSelector"]')!;
    const clicks = clicksOn(lang);
    expect(await readOptions(lang, {}, 'Language')).toBeNull();
    expect(clicks()).toBe(0);
    expect(window.__wd.footerClicks).toEqual([]);
    expect(lastLog()).toMatchObject({ allowed: false, outcome: 'refused', text: 'English' });
  });
});

describe(`[${provenance}] filling Workday`, () => {
  it('picks from a dropdown button and verifies the button now shows it', async () => {
    const q2 = byQ('What is the highest level');
    expect(await fillField(q2, "Bachelor's degree")).toMatchObject({ status: 'ok' });
    expect(btn('input-q2').textContent).toBe("Bachelor's Degree");
    expect(byQ('What is the highest level').field.currentValue).toBe("Bachelor's Degree");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('fills the older selectWidget button from options read earlier', async () => {
    const q5 = byQ('Which office');
    q5.field.options = (await readOptions(q5.el, {}, q5.field.question))!.options;
    expect(await fillField(q5, 'Canary Wharf')).toMatchObject({ status: 'ok' });
    expect(window.__wd.selections['input-q5']).toBe('London - Canary Wharf');
  });

  it('leaves a button dropdown empty when nothing matches closely', async () => {
    const q2 = byQ('What is the highest level');
    expect(await fillField(q2, 'Apprenticeship')).toMatchObject({ status: 'optionMissing', detail: expect.stringContaining('Left empty for review') });
    expect(btn('input-q2').textContent).toBe('Select One');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('picks from a flat prompt and verifies the chosen pill', async () => {
    const source = byQ('How did you hear about us?');
    expect(await fillField(source, 'LinkedIn')).toMatchObject({ status: 'ok' });
    expect(byQ('How did you hear about us?').field.currentValue).toBe('LinkedIn');
  });

  it('searches a typeahead prompt with Enter, picks the best suggestion and verifies it', async () => {
    const school = byQ('School or University');
    school.field.typeahead = true;
    expect(await fillField(school, 'University of Leeds')).toMatchObject({ status: 'ok' });
    expect(window.__wd.selections['input-school']).toBe('University of Leeds');
    expect(byQ('School or University').field.currentValue).toBe('University of Leeds');
  });

  it('leaves a typeahead prompt empty for review when no suggestion is close enough', async () => {
    const school = byQ('School or University');
    school.field.typeahead = true;
    const result = await fillField(school, 'Hogwarts School of Witchcraft');
    expect(result).toMatchObject({ status: 'optionMissing', detail: expect.stringContaining('Left empty for review') });
    expect((school.el as HTMLInputElement).value).toBe('');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(window.__wd.selections).toEqual({});
  });

  it('never clicks the footer while filling', async () => {
    await fillField(byQ('What is the highest level'), 'Doctorate');
    await fillField(byQ('How did you hear about us?'), 'Job Board');
    expect(window.__wd.footerClicks).toEqual([]);
  });
});
