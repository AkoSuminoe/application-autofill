import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifyKnockout } from '../src/shared/knockout';

function result(question: string, description = ''): string {
  const match = classifyKnockout(question, description);
  return match.status === 'matched' ? match.key : match.status;
}

const publicQuestions: { question: string; expected: string; source: string }[] =
  JSON.parse(readFileSync('tests/fixtures/right-to-work-public.json', 'utf8'));

describe('verified public application wording (extracted text, no page simulation)', () => {
  it.each(publicQuestions)('$question', ({ question, expected }) => expect(result(question)).toBe(expected));
});

describe('authored recreations of three-year eligibility wording', () => {
  const stems = [
    'Are you eligible to work in the UK', 'Do you have permission to work in Germany',
    'Are you legally authorised to work in Canada', 'Can you work in Ireland',
    'Do you have the right to work in Australia', 'Are you entitled to work in Japan',
  ];
  const durations = ['for at least three years', 'for a minimum of 3 years', 'for the next three years', 'for 3+ years', 'for three or more years'];
  it.each(stems.flatMap(s => durations.map(d => s + ' ' + d + '?')))('%s', q => {
    expect(result(q)).toBe('eligible_3_years_plus');
  });
});

describe('authored recreations of qualifiers and unrelated employer notices', () => {
  it.each([
    ['Do you have the right to work in the UK?', 'Do not enter your passport number.', 'authorised_to_work_now'],
    ['Do you have the right to work in the UK?', 'We cannot sponsor visas for this position.', 'authorised_to_work_now'],
    ['Do you have the right to work in the UK?', 'Select Yes only if you do not need sponsorship.', 'ambiguous'],
    ['Are you eligible to work for less than three years?', '', 'ambiguous'],
    ['Do you have the right to work in the UK and are you willing to relocate?', '', 'ambiguous'],
    ['Do you have permission to work and three years of relevant experience?', '', 'ambiguous'],
    ['Will you never require employer sponsorship?', '', 'ambiguous'],
  ])('%s (%s)', (q, d, expected) => expect(result(q, d)).toBe(expected));
});
