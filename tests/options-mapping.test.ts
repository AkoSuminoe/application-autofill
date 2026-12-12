import { describe, expect, it } from 'vitest';
import { isPlaceholderOption, mapAnswerToOption, mapAnswersToOptions } from '../src/shared/options';
import { matchField } from '../src/shared/matcher';
import { classifySensitive } from '../src/shared/sensitive';
import { bankWith, entry, field } from './helpers';

const pick = (answer: string, options: string[]) => mapAnswerToOption(answer, options)?.option ?? null;

describe('isPlaceholderOption', () => {
  it.each(['Select One', '— Make a Selection —', '-- Please select --', 'Please choose', 'Choose…', 'Select...', '', '---', 'Select an Option'])(
    'treats %j as a placeholder',
    (t) => expect(isPlaceholderOption(t)).toBe(true),
  );
  it.each(['Yes', 'No', 'None of the above', 'Selection panel member', 'UK'])('keeps %j', (t) => expect(isPlaceholderOption(t)).toBe(false));
  it('treats an empty value as a placeholder whatever its text', () => expect(isPlaceholderOption('Yes', '')).toBe(true));
});

describe('mapAnswerToOption', () => {
  it('maps yes/no onto wordy options', () => {
    expect(pick('Yes', ['Yes – I am currently enrolled', 'No – I have already graduated'])).toBe('Yes – I am currently enrolled');
    expect(pick('No', ['Yes, I will require sponsorship', 'No, I do not'])).toBe('No, I do not');
    expect(mapAnswerToOption('No', ['Yes, I do not'])?.option).toBeUndefined();
  });

  it('never maps across polarity, even when the words overlap', () => {
    expect(pick('No', ['Yes, I do not require sponsorship', 'Prefer not to say'])).toBeNull();
    expect(pick('No, I do not require sponsorship', ['Yes, I do not require sponsorship', 'No, I require sponsorship'])).toBe('No, I require sponsorship');
  });

  it('maps degree classifications', () => {
    const opts = ['First Class Honours (1st)', 'Upper Second Class (2:1)', 'Lower Second Class (2:2)', 'Third Class Honours'];
    expect(pick('2:1', opts)).toBe('Upper Second Class (2:1)');
    expect(pick('2.1', opts)).toBe('Upper Second Class (2:1)');
    expect(pick('2:2', opts)).toBe('Lower Second Class (2:2)');
    expect(pick('First', opts)).toBe('First Class Honours (1st)');
    expect(pick('2:1', ['2:1 / Upper Second', '2:2 / Lower Second'])).toBe('2:1 / Upper Second');
    expect(pick('Upper second', ['1st', '2:1', '2:2'])).toBe('2:1');
    expect(pick('Upper Second Class Honours', ['First', '2:1', '2:2'])).toBe('2:1');
  });

  it('maps countries through synonyms, preferring an exact option', () => {
    expect(pick('United Kingdom', ['Ireland', 'UK', 'USA'])).toBe('UK');
    expect(pick('UK', ['UK', 'United Kingdom'])).toBe('UK');
    expect(pick('United States', ['UK', 'USA'])).toBe('USA');
    expect(pick('UK', ['England', 'Scotland', 'Wales'])).toBeNull(); // ambiguous
  });

  it('maps "prefer not to say" wordings onto each other, not onto No', () => {
    const opts = ['Yes', 'No', 'I do not wish to provide this information'];
    expect(pick('Prefer not to say', opts)).toBe('I do not wish to provide this information');
    expect(pick('I do not wish to provide this information', ['Yes', 'No', 'Prefer not to say'])).toBe('Prefer not to say');
    expect(pick('Decline to self identify', ['Man', 'Woman', "I don't wish to answer"])).toBe("I don't wish to answer");
  });

  it('maps gender synonyms', () => {
    expect(pick('Female', ['Man', 'Woman', 'Non-binary'])).toBe('Woman');
    expect(pick('Non binary', ['Man', 'Woman', 'Non-binary'])).toBe('Non-binary');
  });

  it('refuses ambiguous yes answers', () => {
    expect(pick('Yes', ['Yes, full time', 'Yes, part time', 'No'])).toBeNull();
  });

  it('reports a confidence and method', () => {
    expect(mapAnswerToOption('UK', ['UK'])).toEqual({ option: 'UK', confidence: 1, method: 'exact' });
    expect(mapAnswerToOption('2:1', ['Upper Second Class (2:1)'])).toMatchObject({ confidence: 0.95, method: 'variant' });
    expect(mapAnswerToOption('United Kingdom', ['UK'])).toMatchObject({ confidence: 0.9, method: 'synonym' });
    expect(mapAnswerToOption('No', ['No, I do not'])).toMatchObject({ confidence: 0.9, method: 'polarity' });
  });

  it('returns null when nothing fits', () => {
    expect(pick('Blue', ['Yes', 'No'])).toBeNull();
    expect(pick('', ['Yes'])).toBeNull();
  });
});

describe('mapAnswersToOptions (multi-select)', () => {
  it('maps every value or nothing', () => {
    expect(mapAnswersToOptions(['UK', 'Remote'], ['United Kingdom', 'Remote', 'USA'])?.options).toEqual(['United Kingdom', 'Remote']);
    expect(mapAnswersToOptions(['UK', 'Mars'], ['United Kingdom', 'Remote'])).toBeNull();
  });
});

describe('matching with mapped options', () => {
  it('fills a saved "No" into "No, I do not" with a confident score', () => {
    const b = bankWith([entry(['Have you previously worked for us?'], 'No', { kind: 'choice' })]);
    const [top] = matchField(field('Have you previously worked for us?', { kind: 'select', options: ['Yes, I have', 'No, I do not'] }), b);
    expect(top).toMatchObject({ answer: 'No, I do not', mappingConfidence: 0.9, mappingMethod: 'polarity', optionMissing: false });
    expect(top.score).toBeCloseTo(0.9);
  });

  it('caps the score at the mapping confidence and asks for review on weak mappings', () => {
    const b = bankWith([entry(['Which office would you prefer?'], 'London office please', { kind: 'choice' })]);
    const [top] = matchField(field('Which office would you prefer?', { kind: 'select', options: ['London', 'Leeds'] }), b);
    expect(top.answer).toBe('London');
    expect(top.score).toBeLessThan(0.9);
    expect(top.reviewRequired).toBe(true);
  });

  it('maps a saved degree class onto the form\'s wording', () => {
    const b = bankWith([entry(['What degree classification did you achieve?'], '2:1', { kind: 'choice' })]);
    const [top] = matchField(field('What is your achieved or predicted degree classification?', { kind: 'select', options: ['First Class Honours (1st)', 'Upper Second Class (2:1)'] }), b);
    expect(top.answer).toBe('Upper Second Class (2:1)');
  });
});

describe('knockout categories', () => {
  it.each([
    ['Do you have any CCJs, defaults or bankruptcies registered against you?', 'credit'],
    ['Have you already applied to one of our programmes this campaign?', 'previous_application'],
    ['Have you applied to us in the last 12 months?', 'previous_application'],
    ['What is your achieved or predicted degree classification?', 'degree_completion'],
    ['Will you have completed your degree by September 2027?', 'degree_completion'],
    ['Would you like to apply under the Disability Confident Scheme?', 'disability'],
    ['Do you require any reasonable adjustments for the assessment?', 'disability'],
    ['Do you have any unspent criminal convictions?', 'criminal'],
    ['Do you have the right to work in the UK?', 'right_to_work'],
  ])('%s -> %s', (q, cat) => expect(classifySensitive(q)).toBe(cat));

  it.each(['Have you completed the online assessment?', 'When do you expect to graduate?', 'Why are you applying for this role?'])(
    'does not flag %j',
    (q) => expect(classifySensitive(q)).toBeNull(),
  );
});
