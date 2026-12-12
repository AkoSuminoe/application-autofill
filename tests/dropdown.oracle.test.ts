// Custom dropdowns, step 3: Oracle Recruiting Cloud (cx-select and Oracle JET). Runs the fixture's own widget script in jsdom.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectFields, type RawField } from '../src/content/detect/generic';
import { scanPage } from '../src/content/detect/registry';
import { readOptions } from '../src/content/dropdown';
import { clearField, fillField } from '../src/content/fill';
import { pressLog } from '../src/content/press-guard';

const FIXTURE = resolve('tests/fixtures/smart-select/oracle-cloud.html');
const html = readFileSync(FIXTURE, 'utf8');
/** "real snapshot" unless the fixture's header comment says it was recreated. */
const provenance = /Recreat/i.test(html.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreation' : 'real snapshot';

declare global {
  interface Window { __oc: { footerClicks: string[]; selections: Record<string, string>; opened: string[]; submitted: boolean } }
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
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const noListOpen = () => [...document.querySelectorAll('[role="listbox"]')].every((l) => (l as HTMLElement).hidden);
const untouched = () => {
  expect(window.__oc.footerClicks).toEqual([]);
  expect(window.__oc.submitted).toBe(false);
};

describe(`[${provenance}] Oracle detection`, () => {
  it('detects cx-select, search and JET dropdowns with clean questions and empty values', () => {
    expect(byQ('Highest level of education').field).toMatchObject({ kind: 'combobox', question: 'Highest level of education completed', currentValue: '', required: true });
    expect(byQ('Country of residence').field).toMatchObject({ kind: 'combobox', currentValue: '' });
    expect(byQ('School or university').field.kind).toBe('combobox');
    expect(byQ('Preferred work location').field).toMatchObject({ kind: 'combobox', currentValue: '' });
    expect(byQ('What is your notice period?').field).toMatchObject({ kind: 'combobox', currentValue: '' });
    const scanned = scanPage(document, new URL('https://example.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1/apply/section/2') as unknown as Location, { isVisible: () => true });
    expect(scanned.raw.find((r) => r.field.question.startsWith('Do you now, or will you in the future, require visa'))!.field.sensitive).toBeTruthy();
  });

  it('reads the chosen label from the input, not the "Select an Option" placeholder', () => {
    input('oc1').value = "Master's Degree";
    expect(byQ('Highest level of education').field.currentValue).toBe("Master's Degree");
    input('oc1').value = 'Select an Option';
    expect(byQ('Highest level of education').field.currentValue).toBe('');
  });
});

describe(`[${provenance}] reading Oracle options`, () => {
  it('opens a read-only cx-select, reads it, closes it and changes nothing', async () => {
    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    expect(await readOptions(input('oc1'), {}, 'Highest level of education completed')).toEqual({
      options: ['Secondary school', "Bachelor's Degree", "Master's Degree", 'Doctorate', 'Other'], complete: true, typeahead: false,
    });
    expect(input('oc1').value).toBe('');
    expect(input('oc1').getAttribute('aria-expanded')).toBe('false');
    expect(noListOpen()).toBe(true);
    expect(document.activeElement).toBe(other);
    expect(events).toEqual([]);
    expect(window.__oc.selections).toEqual({});
  });

  it('scrolls a long list until every option has rendered', async () => {
    const read = await readOptions(input('oc2'), {});
    expect(read?.options).toHaveLength(60);
    expect(read?.options.at(-2)).toBe('United States');
    expect(read?.complete).toBe(true);
    expect(window.__oc.selections).toEqual({});
  });

  it('marks the search field as typeahead without typing anything', async () => {
    expect(await readOptions(input('oc3'), {})).toMatchObject({ options: [], typeahead: true });
    expect(input('oc3').value).toBe('');
    expect(events).toEqual([]);
  });

  it('reads an Oracle JET list from the popup layer, then removes it', async () => {
    expect(await readOptions(input('oc4-input'), {})).toMatchObject({ options: ['London', 'Leeds', 'Edinburgh', 'Manchester', 'Remote (UK)'], typeahead: false });
    expect(document.getElementById('__oj_zorder_container')!.children).toHaveLength(0);
    expect(input('oc4-input').value).toBe('');
    expect(window.__oc.selections).toEqual({});
  });

  it('returns nothing for a dropdown that never opens', async () => {
    expect(await readOptions(input('oc5'), { openTimeout: 300 })).toBeNull();
    expect(window.__oc.opened).toEqual([]);
  });

  it('opens a listbox button only through the press guard, and logs it', async () => {
    const read = await readOptions(document.getElementById('oc6')!, {}, 'What is your notice period?');
    expect(read?.options).toEqual(['Immediately', '1 month', '2 months', '3 months or more']);
    expect(pressLog().at(-1)).toMatchObject({ allowed: true, outcome: 'opened', text: 'Select an Option', reason: expect.stringContaining('labelled "What is your notice period?"') });
    untouched();
  });
});

describe(`[${provenance}] filling Oracle dropdowns`, () => {
  it('picks from a read-only cx-select without typing into it, and verifies the displayed value', async () => {
    const r = byQ('Highest level of education');
    expect(await fillField(r, "Bachelor's degree")).toMatchObject({ status: 'ok' });
    expect(input('oc1').value).toBe("Bachelor's Degree");
    expect(window.__oc.selections).toEqual({ oc1: "Bachelor's Degree" });
    expect(events.filter((e) => e.startsWith('input:'))).toEqual([]);
    expect(byQ('Highest level of education').field.currentValue).toBe("Bachelor's Degree");
    untouched();
  });

  it('scrolls a long list to reach the mapped option (UK → United Kingdom)', async () => {
    const r = byQ('Country of residence');
    r.field.options = (await readOptions(r.el, {}))!.options;
    expect(await fillField(r, 'UK')).toMatchObject({ status: 'ok' });
    expect(input('oc2').value).toBe('United Kingdom');
  });

  it('types into the search field, waits through "Loading...", and picks the exact school', async () => {
    const r = byQ('School or university');
    expect(await fillField(r, 'University of Leeds')).toMatchObject({ status: 'ok' });
    expect(input('oc3').value).toBe('University of Leeds');
    expect(window.__oc.selections).toEqual({ oc3: 'University of Leeds' });
  });

  it('leaves the search field empty when no suggestion is close enough', async () => {
    const r = byQ('School or university');
    expect(await fillField(r, 'Imperial College London')).toMatchObject({ status: 'optionMissing' });
    expect(input('oc3').value).toBe('');
    expect(window.__oc.selections).toEqual({});
    expect(noListOpen()).toBe(true);
  });

  it('fills an Oracle JET select and verifies its displayed value', async () => {
    const r = byQ('Preferred work location');
    expect(await fillField(r, 'Leeds')).toMatchObject({ status: 'ok' });
    expect(input('oc4-input').value).toBe('Leeds');
    expect(window.__oc.selections).toEqual({ oc4: 'Leeds' });
    expect(document.getElementById('__oj_zorder_container')!.children).toHaveLength(0);
  });

  it('reports a dropdown that does not open, and leaves it alone', async () => {
    expect(await fillField(byQ('How did you hear about this position?'), 'LinkedIn')).toMatchObject({ status: 'failed', detail: expect.stringContaining('did not open') });
    expect(input('oc5').value).toBe('');
  });

  it('fills the listbox button through the press guard', async () => {
    expect(await fillField(byQ('What is your notice period?'), 'Immediately')).toMatchObject({ status: 'ok' });
    expect(document.getElementById('oc6')!.textContent).toBe('Immediately');
    expect(pressLog().at(-1)).toMatchObject({ allowed: true, question: 'What is your notice period?' });
    untouched();
  });

  it('cannot clear a read-only cx-select (strict mode marks it "fix by hand")', async () => {
    const r = byQ('Highest level of education');
    await fillField(r, 'Doctorate');
    expect(await clearField(byQ('Highest level of education'))).toBe(false);
    expect(input('oc1').value).toBe('Doctorate');
    untouched();
  });
});
