import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanPage } from '../src/content/detect/registry';
import type { DetectedField } from '../src/shared/schema';

/** "real snapshot" unless the fixture says it was recreated, so saving a real page over it relabels the tests. */
function provenance(name: string): string {
  const html = readFileSync(resolve("tests/fixtures/smart-select", name), "utf8");
  const header = html.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '';
  return /Recreat/i.test(header) ? 'recreation' : 'real snapshot';
}

function load(name: string) {
  const html = readFileSync(resolve('tests/fixtures/smart-select', name), 'utf8');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const loc = { hostname: 'example.com', href: 'https://example.com/apply' } as Location;
  return scanPage(doc, loc, { isVisible: () => true }).raw.map((r) => r.field);
}

const byQ = (fields: DetectedField[], q: string) => {
  const f = fields.find((x) => x.question === q);
  if (!f) throw new Error(`No field "${q}". Got: ${fields.map((x) => x.question).join(' | ')}`);
  return f;
};

describe(`[${provenance("lloyds-graduate.html")}] graduate form with paragraphs above bare "Select One" dropdowns`, () => {
  const fields = load('lloyds-graduate.html');

  it('uses the question sentence, not the placeholder or the whole paragraph', () => {
    expect(fields.map((f) => f.question)).toEqual([
      'Do you currently have the unrestricted right to work in the UK?',
      'Will you now or in the future require sponsorship to work in the UK?',
      'What is your achieved or predicted degree classification?',
      'Are you currently studying towards a degree?',
      'Have you already applied to one of our programmes this campaign?',
      'Do you have any unspent criminal convictions?',
      'Do you have any CCJs, defaults or bankruptcies registered against you?',
      'Would you like to apply under the Disability Confident Scheme?',
      'What is your gender?',
      'Country of residence',
      'How did you hear about our programmes? (select all that apply)',
    ]);
  });

  it('keeps the explanatory paragraphs as the description', () => {
    const rtw = byQ(fields, 'Do you currently have the unrestricted right to work in the UK?');
    expect(rtw.description).toContain('right to work in the UK for the full duration');
    expect(rtw.description).toContain('Graduate visa');
    expect(byQ(fields, 'What is your achieved or predicted degree classification?').description).toContain('mitigating circumstances');
  });

  it('strips every placeholder variant from the options', () => {
    expect(byQ(fields, 'Do you currently have the unrestricted right to work in the UK?').options).toEqual(['Yes', 'No']);
    expect(byQ(fields, 'Will you now or in the future require sponsorship to work in the UK?').options).toEqual(['Yes, I will require sponsorship', 'No, I do not']);
    expect(byQ(fields, 'What is your achieved or predicted degree classification?').options[0]).toBe('First Class Honours (1st)');
    expect(byQ(fields, 'What is your gender?').options).toEqual(['Man', 'Woman', 'Non-binary', 'I do not wish to provide this information']);
    expect(byQ(fields, 'Country of residence').options).toEqual(['Ireland', 'UK', 'USA']);
  });

  it('reads required flags and kinds', () => {
    expect(byQ(fields, 'Country of residence')).toMatchObject({ kind: 'select', required: true });
    expect(byQ(fields, 'What is your gender?').required).toBe(false);
    expect(byQ(fields, 'Would you like to apply under the Disability Confident Scheme?')).toMatchObject({
      kind: 'radio',
      options: ['Yes', 'No', 'I do not wish to provide this information'],
    });
    expect(byQ(fields, 'How did you hear about our programmes? (select all that apply)')).toMatchObject({ kind: 'checkboxGroup', multiple: true });
  });

  it('flags every knockout question', () => {
    const flags = Object.fromEntries(fields.map((f) => [f.question, f.sensitive]));
    expect(flags).toMatchObject({
      'Do you currently have the unrestricted right to work in the UK?': 'right_to_work',
      'Will you now or in the future require sponsorship to work in the UK?': 'sponsorship',
      'What is your achieved or predicted degree classification?': 'degree_completion',
      'Have you already applied to one of our programmes this campaign?': 'previous_application',
      'Do you have any unspent criminal convictions?': 'criminal',
      'Do you have any CCJs, defaults or bankruptcies registered against you?': 'credit',
      'Would you like to apply under the Disability Confident Scheme?': 'disability',
      'What is your gender?': 'demographic',
      'Country of residence': null,
    });
  });

  it('never picks up the navigation buttons', () => {
    expect(fields.some((f) => /continue|back/i.test(f.question))).toBe(false);
  });
});

describe(`[${provenance("workday.html")}] Workday application questions (native parts)`, () => {
  const fields = load('workday.html');
  it('groups native radios under their legend and flags sponsorship', () => {
    expect(byQ(fields, 'Will you now or in the future require sponsorship for employment visa status?')).toMatchObject({
      kind: 'radio',
      options: ['Yes', 'No'],
      required: true,
      sensitive: 'sponsorship',
    });
    expect(byQ(fields, 'Have you previously been employed by us?').required).toBe(false);
  });
  it('ignores the hidden validation mirror inputs behind button dropdowns', () => {
    expect(fields.every((f) => f.question)).toBe(true);
    expect(fields.filter((f) => f.kind === 'text')).toEqual([]);
  });
});

describe(`[${provenance("oracle-amex.html")}] Oracle Recruiting Cloud supporting questions (native parts)`, () => {
  const fields = load('oracle-amex.html');
  it('reads pill radios and checkbox groups', () => {
    expect(byQ(fields, 'Are you legally eligible to work in the country for which you are applying?')).toMatchObject({
      kind: 'radio',
      options: ['Yes', 'No'],
      required: true,
      sensitive: 'right_to_work',
    });
    expect(byQ(fields, 'Which locations would you consider? (select all that apply)').options).toEqual(['London', 'Brighton', 'Remote']);
  });
  it('finds the readonly comboboxes with their labels (options come in phase 2)', () => {
    expect(byQ(fields, 'In which country are you currently residing?')).toMatchObject({ kind: 'combobox', required: true });
  });
});
