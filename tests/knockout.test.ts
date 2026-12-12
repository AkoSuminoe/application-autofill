import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanPage } from '../src/content/detect/registry';
import { classifyKnockout, planKnockout, strictMapOption, type KnockoutAnswers } from '../src/shared/knockout';
import { emptyBank } from '../src/shared/schema';

const at = 1;
const MY_ANSWERS: KnockoutAnswers = {
  authorised_to_work_now: { answer: 'Yes', updatedAt: at },
  work_without_sponsorship_long_term: { answer: 'No', updatedAt: at },
  needs_sponsorship_now_or_future: { answer: 'Yes', updatedAt: at },
  eligible_3_years_plus: { answer: 'No', updatedAt: at },
};

const key = (q: string) => {
  const c = classifyKnockout(q);
  return c.status === 'matched' ? c.key : c.status;
};

describe('classifyKnockout: right to work sub-categories', () => {
  it.each([
    ['Are you legally authorised to work in the UK?', 'authorised_to_work_now'],
    ['Do you currently have the right to work in the UK?', 'authorised_to_work_now'],
    ['Can you work in the UK for the duration of the programme without a visa or sponsorship?', 'work_without_sponsorship_long_term'],
    ['Do you have the right to work in the UK permanently?', 'work_without_sponsorship_long_term'],
    ['Are you eligible to work in the UK without requiring sponsorship?', 'work_without_sponsorship_long_term'],
    ['Will you now or in the future require sponsorship for employment visa status (e.g., H-1B)?', 'needs_sponsorship_now_or_future'],
    ['Is visa sponsorship required for you to work in the UK?', 'needs_sponsorship_now_or_future'],
    ['Are you eligible to work in the UK for at least 3 years?', 'eligible_3_years_plus'],
    // Ambiguous: two sub-categories in one question.
    ['Are you authorised to work in the UK and do you need a visa?', 'ambiguous'],
    ['Are you eligible to work in the UK for 3+ years without visa sponsorship?', 'ambiguous'],
    // No sub-category with confidence.
    ['What is your visa status?', 'none'],
    ['Are you able to work weekends?', 'none'],
  ])('%s → %s', (q, expected) => expect(key(q)).toBe(expected));
});

describe('classifyKnockout: other knockout families', () => {
  it.each([
    ['Have you achieved, or are you predicted to achieve, a 2:1 or above?', 'degree_min_grade_met'],
    ['What is your predicted degree classification?', 'degree_classification'],
    ['What grade did you get in A-level Maths?', 'none'],
    ['Have you applied to us in the last 12 months?', 'previously_applied'],
    ['Do you have any unspent criminal convictions?', 'unspent_convictions'],
    ['Have you ever been convicted of a criminal offence?', 'criminal_record_ever'],
    ['Do you have any unspent convictions, or have you ever been cautioned?', 'ambiguous'],
    ['Do you have any County Court Judgments (CCJs), defaults or IVAs?', 'adverse_credit'],
    ['Do you wish to be considered under the Disability Confident Scheme (DCS)?', 'disability_confident_interview'],
    ['Do you require any reasonable adjustments for the assessment centre?', 'needs_adjustments'],
    ['Do you consider yourself to have a disability?', 'has_disability'],
    ['Do you have a disability and need any adjustments?', 'ambiguous'],
    ['What is your gender?', 'gender'],
    ['Is your gender identity the same as the sex you were assigned at birth?', 'gender_same_as_birth'],
    ['What is your ethnic group?', 'ethnicity'],
    ['What is your sexual orientation?', 'sexual_orientation'],
    ['What is your religion or belief?', 'religion'],
    ['What is your age range?', 'age_range'],
  ])('%s → %s', (q, expected) => expect(key(q)).toBe(expected));

  it('uses the surrounding paragraph only when the question itself says nothing', () => {
    expect(classifyKnockout('Select One', 'Do you have any unspent criminal convictions?')).toMatchObject({ key: 'unspent_convictions' });
    expect(classifyKnockout('What is your gender?', 'We ask about ethnicity and religion in the next section.')).toMatchObject({ key: 'gender' });
  });
});

describe('strictMapOption', () => {
  it('maps a saved No only to an option that starts with No', () => {
    expect(strictMapOption('No', ['Yes', 'No'])).toEqual({ option: 'No', confidence: 1 });
    expect(strictMapOption('No', ['Yes, I will require sponsorship', 'No, I will not require sponsorship'])).toEqual({ option: 'No, I will not require sponsorship', confidence: 0.95 });
    expect(strictMapOption('No', ['I do not require sponsorship', 'I require sponsorship']).option).toBeNull();
    expect(strictMapOption('Yes', ['Yes', 'Yes - with restrictions', 'No'])).toMatchObject({ option: null, reason: expect.stringContaining('More than one') });
  });

  it('never maps across "Prefer not to say"', () => {
    expect(strictMapOption('Yes', ['Prefer not to say', 'Yes - prefer not to say', 'Yes', 'No']).option).toBe('Yes');
    expect(strictMapOption('No', ['Yes', 'I prefer not to say']).option).toBeNull();
    expect(strictMapOption('Prefer not to say', ['Male', 'Female', 'I do not wish to disclose'])).toMatchObject({ option: null });
    expect(strictMapOption('Prefer not to say', ['Male', 'Female', 'Prefer not to say'])).toEqual({ option: 'Prefer not to say', confidence: 1 });
    expect(strictMapOption('Female', ['Male', 'Female', 'Prefer not to say'])).toEqual({ option: 'Female', confidence: 1 });
  });

  it('demands 95% for non yes/no answers', () => {
    expect(strictMapOption('2:1', ['First', '2:1', '2:2', 'Third']).option).toBe('2:1');
    expect(strictMapOption('2:1', ['First', 'Upper Second Class (2:1)', 'Lower Second Class (2:2)']).option).toBe('Upper Second Class (2:1)');
    expect(strictMapOption('Upper second', ['1st', '2:1', '2:2'])).toMatchObject({ option: null, reason: expect.stringContaining('95%') });
    expect(strictMapOption('White British', ['White', 'Mixed', 'Asian'])).toMatchObject({ option: null });
  });
});

describe('planKnockout', () => {
  const field = (question: string, options: string[], extra = {}) => ({ question, kind: 'radio', options, multiple: false, ...extra });
  it('fills only from the saved sub-category answer', () => {
    expect(planKnockout(field('Are you legally authorised to work in the UK?', ['Yes', 'No']), MY_ANSWERS)).toEqual({ status: 'ready', key: 'authorised_to_work_now', option: 'Yes', confidence: 1 });
    expect(planKnockout(field('Do you have any unspent criminal convictions?', ['Yes', 'No']), MY_ANSWERS)).toMatchObject({ status: 'needsYou', key: 'unspent_convictions', reason: expect.stringContaining('No saved answer') });
  });
  it('leaves demographics empty unless that exact field has a saved answer', () => {
    expect(planKnockout(field('What is your gender?', ['Male', 'Female', 'Prefer not to say']), MY_ANSWERS)).toMatchObject({ status: 'needsYou', key: 'gender' });
    expect(planKnockout(field('What is your gender?', ['Male', 'Female', 'Prefer not to say']), { gender: { answer: 'Female', updatedAt: at } })).toMatchObject({ status: 'ready', option: 'Female' });
    expect(planKnockout(field('What is your ethnic group?', ['White', 'Mixed']), { gender: { answer: 'Female', updatedAt: at } })).toMatchObject({ status: 'needsYou', key: 'ethnicity' });
  });
  it('refuses text answers, unknown option lists and unopened dropdowns', () => {
    expect(planKnockout({ ...field('Are you legally authorised to work in the UK?', []), kind: 'text' }, MY_ANSWERS).status).toBe('needsYou');
    expect(planKnockout({ ...field('Are you legally authorised to work in the UK?', []), kind: 'combobox', typeahead: true }, MY_ANSWERS).status).toBe('needsYou');
    expect(planKnockout({ ...field('Are you legally authorised to work in the UK?', ['Yes', 'No']), kind: 'combobox', couldNotOpen: true }, MY_ANSWERS).status).toBe('needsYou');
  });
});

// ---- Mixed wordings fixture ----

const FIXTURE = 'tests/fixtures/smart-select/right-to-work-mixed.html';
const html = readFileSync(resolve(FIXTURE), 'utf8');
const provenance = /Recreat/i.test(html.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreation' : 'real snapshot';

describe(`[${provenance}] mixed right-to-work wordings (Lloyds, Amex, DV Trading, Stripe, Sigma Labs styles)`, () => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const scanned = scanPage(doc, new URL('https://example.test/apply') as unknown as Location, { isVisible: () => true }).raw;
  const cases = Array.from(doc.querySelectorAll<HTMLElement>('.question')).map((q) => {
    const control = q.querySelector('select, input')!;
    const raw = scanned.find((r) => r.controls.includes(control as HTMLElement))!;
    return { style: q.closest('section')!.dataset.style!, expect: q.dataset.expect!, option: q.dataset.expectOption!, raw };
  });

  it('finds every question as a flagged knockout', () => {
    expect(cases).toHaveLength(14);
    for (const c of cases) expect(c.raw?.field.sensitive, c.raw?.field.question).toBeTruthy();
  });

  it.each(Array.from({ length: 14 }, (_, i) => i))('question %i maps to the right sub-category and answer, or is left empty', (i) => {
    const c = cases[i];
    const f = c.raw.field;
    const cls = classifyKnockout(f.question, f.description);
    expect(cls.status === 'matched' ? cls.key : cls.status, `${c.style}: ${f.question}`).toBe(c.expect);
    const plan = planKnockout(f, MY_ANSWERS);
    if (c.option) expect(plan, `${c.style}: ${f.question}`).toMatchObject({ status: 'ready', option: c.option });
    else expect(plan.status, `${c.style}: ${f.question}`).toBe('needsYou');
  });
});

// ---- Storage ----

describe('saved knockout answers', () => {
  it('are validated: known sub-categories kept, unknown ones refused', async () => {
    const { validateBank } = await import('../src/shared/validation');
    const raw = { ...emptyBank(), knockout: { authorised_to_work_now: { answer: ' Yes ', updatedAt: 5 }, made_up: { answer: 'Yes', updatedAt: 5 }, gender: { answer: '', updatedAt: 5 } } };
    expect(validateBank(raw).knockout).toEqual({ authorised_to_work_now: { answer: 'Yes', updatedAt: 5 } });
    expect(() => validateBank(raw, true)).toThrow(/knockout\.made_up/);
  });

  it('merge on import keeps the newer answer per sub-category', async () => {
    const { mergeBanks } = await import('../src/shared/storage');
    const current = { ...emptyBank(), knockout: { authorised_to_work_now: { answer: 'Yes', updatedAt: 10 }, gender: { answer: 'Female', updatedAt: 10 } } };
    const incoming = { ...emptyBank(), knockout: { authorised_to_work_now: { answer: 'No', updatedAt: 5 }, gender: { answer: 'Prefer not to say', updatedAt: 20 }, religion: { answer: 'None', updatedAt: 1 } } };
    expect(mergeBanks(current, incoming).knockout).toEqual({
      authorised_to_work_now: { answer: 'Yes', updatedAt: 10 }, gender: { answer: 'Prefer not to say', updatedAt: 20 }, religion: { answer: 'None', updatedAt: 1 },
    });
  });

  it('are saved and cleared through the store, one sub-category at a time', async () => {
    const { createStore } = await import('../src/background/store');
    const data: Record<string, unknown> = { bank: emptyBank() };
    const run = createStore({
      get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((k) => [k, structuredClone(data[k])])),
      set: async (values: Record<string, unknown>) => { Object.assign(data, structuredClone(values)); },
    } as unknown as Pick<typeof chrome.storage.local, 'get' | 'set'>);
    expect((await run({ kind: 'knockout', key: 'needs_sponsorship_now_or_future', answer: 'Yes' })).bank.knockout).toMatchObject({ needs_sponsorship_now_or_future: { answer: 'Yes' } });
    expect((await run({ kind: 'knockout', key: 'needs_sponsorship_now_or_future', answer: null })).bank.knockout).toEqual({});
    await expect(run({ kind: 'knockout', key: 'nope' as never, answer: 'Yes' })).rejects.toThrow(/Unknown knockout/);
  });
});
