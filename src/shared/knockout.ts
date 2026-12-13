// Strict "Fill everything" mode: knockout questions are filled only from the answer the user saved
// for that exact sub-category, and only when wording and option are unambiguous. Never guesses.

import { mapAnswerToOption } from './options';

export type KnockoutFamily = 'right_to_work' | 'degree' | 'previous_application' | 'criminal' | 'credit' | 'disability' | 'demographic';

export interface KnockoutSubcategory {
  key: string;
  family: KnockoutFamily;
  label: string;
  /** Example wording, shown on the settings page. */
  example: string;
  /** yesno: the saved answer is Yes or No. choice: the saved answer is the option text (e.g. "2:1", "Male"). */
  answer: 'yesno' | 'choice';
}

export const KNOCKOUT_SUBCATEGORIES = [
  { key: 'authorised_to_work_now', family: 'right_to_work', label: 'Authorised to work now', example: 'Are you legally authorised to work in the UK?', answer: 'yesno' },
  { key: 'work_without_sponsorship_long_term', family: 'right_to_work', label: 'Can work long-term without sponsorship', example: 'Can you work in the UK for the duration of the programme / permanently, without a visa or sponsorship?', answer: 'yesno' },
  { key: 'needs_sponsorship_now_or_future', family: 'right_to_work', label: 'Needs sponsorship now or in future', example: 'Will you now or in the future require visa sponsorship?', answer: 'yesno' },
  { key: 'eligible_3_years_plus', family: 'right_to_work', label: 'Eligible to work 3+ years', example: 'Are you eligible to work in the UK for at least 3 years?', answer: 'yesno' },
  { key: 'degree_min_grade_met', family: 'degree', label: 'Meets the minimum degree grade', example: 'Have you achieved, or are you predicted, a 2:1 or above?', answer: 'yesno' },
  { key: 'degree_classification', family: 'degree', label: 'Degree classification', example: 'What is your predicted degree classification?', answer: 'choice' },
  { key: 'previously_applied', family: 'previous_application', label: 'Applied before', example: 'Have you applied to us in the last 12 months?', answer: 'yesno' },
  { key: 'unspent_convictions', family: 'criminal', label: 'Unspent criminal convictions', example: 'Do you have any unspent criminal convictions?', answer: 'yesno' },
  { key: 'criminal_record_ever', family: 'criminal', label: 'Ever convicted or cautioned', example: 'Have you ever been convicted of a criminal offence?', answer: 'yesno' },
  { key: 'adverse_credit', family: 'credit', label: 'CCJs, defaults or bankruptcy', example: 'Do you have any County Court Judgments, defaults or bankruptcies?', answer: 'yesno' },
  { key: 'has_disability', family: 'disability', label: 'Disability', example: 'Do you consider yourself to have a disability?', answer: 'choice' },
  { key: 'needs_adjustments', family: 'disability', label: 'Needs reasonable adjustments', example: 'Do you require any reasonable adjustments for the assessment?', answer: 'yesno' },
  { key: 'disability_confident_interview', family: 'disability', label: 'Disability Confident Scheme (DCS)', example: 'Do you wish to be considered under the Disability Confident Scheme?', answer: 'yesno' },
  { key: 'gender', family: 'demographic', label: 'Gender', example: 'What is your gender?', answer: 'choice' },
  { key: 'gender_same_as_birth', family: 'demographic', label: 'Gender identity same as at birth', example: 'Is your gender identity the same as the sex you were assigned at birth?', answer: 'choice' },
  { key: 'ethnicity', family: 'demographic', label: 'Ethnicity', example: 'What is your ethnic group?', answer: 'choice' },
  { key: 'sexual_orientation', family: 'demographic', label: 'Sexual orientation', example: 'What is your sexual orientation?', answer: 'choice' },
  { key: 'religion', family: 'demographic', label: 'Religion or belief', example: 'What is your religion or belief?', answer: 'choice' },
  { key: 'age_range', family: 'demographic', label: 'Age range', example: 'What is your age range?', answer: 'choice' },
] as const satisfies readonly KnockoutSubcategory[];

export type KnockoutKey = (typeof KNOCKOUT_SUBCATEGORIES)[number]['key'];
export const KNOCKOUT_KEYS: readonly KnockoutKey[] = KNOCKOUT_SUBCATEGORIES.map((s) => s.key);
export const knockoutInfo = (key: KnockoutKey): KnockoutSubcategory => KNOCKOUT_SUBCATEGORIES.find((s) => s.key === key)!;

export interface KnockoutAnswer {
  answer: string;
  updatedAt: number;
}
export interface ScopedAnswer extends KnockoutAnswer {
  key: KnockoutKey;
  scope: string;
  sourceQuestion: string;
}
export type KnockoutAnswers = Partial<Record<KnockoutKey, KnockoutAnswer>>;

// ---- Classification ----

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/authoriz/g, 'authoris').replace(/\s+/g, ' ');

const WORK_RIGHT = /\b(authorised|eligible|entitled|permitted|allowed|legally able)\s+to\s+(work|live and work|take up employment|be employed)\b|\bright to (work|live and work)\b|\b(?:legally eligible for employment|work authorisation|permission to work)\b/;
const WITHOUT_SPONSOR = /\bwithout\b[^.?;]{0,50}\b(sponsor\w*|visa|work permit)\b/;
const NEEDS_SPONSOR = [
  /\b(require|requires|need|needs|requiring|needing)\b[^.?;]{0,60}\b(sponsor\w*|visa|work permit)\b/,
  /\b(sponsor\w*|visa)\b[^.?;]{0,40}\b(required|needed)\b/,
  /\b(?:sponsor you|you (?:seek|expect to need) (?:visa )?sponsorship)\b/,
  /\bneed\b[^.?;]{0,30}\bto sponsor\b/,
];
const LONG_TERM = /\b(for the (full |entire |whole )?(duration|length)|permanent(ly)?|indefinite(ly)?|long[- ]term|on an on-?going basis|throughout|for the foreseeable future|without (any )?(time )?restriction)\b/;
const THREE_YEARS = /\b(3|three)\s*\+?\s*(or more\s+)?years?\b|\bat least (3|three) years\b|\bminimum (of )?(3|three) years\b/;

const DEGREE = /\b(degree|classification|honours)\b/;
const MIN_GRADE = /\b2[:.]?1\b|\bupper second\b|\bfirst class\b|\bor above\b|\bor higher\b|\bminimum\b|\bat least\b/;
const CLASSIFICATION_ASK = /\b(what|which|state|select)\b[^.?]{0,60}\b(classification|grade|result)\b|\b(predicted|expected|achieved|anticipated|final) (degree )?(classification|grade)\b/;

type Rule = [KnockoutKey, (t: string) => boolean];

const RULES: Rule[] = [
  // Right to work: a qualifier (duration, without sponsorship, 3 years) narrows "authorised to work".
  ['needs_sponsorship_now_or_future', (t) => NEEDS_SPONSOR.some((r) => r.test(t.replace(/\bwithout\b[^,.?;]*/g, '')))],
  ['work_without_sponsorship_long_term', (t) => WITHOUT_SPONSOR.test(t) || ((WORK_RIGHT.test(t) || /\bwork\b/.test(t)) && LONG_TERM.test(t))],
  ['eligible_3_years_plus', (t) => THREE_YEARS.test(t) && /\b(work|eligib|visa|right)\w*/.test(t)],
  ['authorised_to_work_now', (t) => WORK_RIGHT.test(t)],
  ['degree_min_grade_met', (t) => (DEGREE.test(t) && MIN_GRADE.test(t)) || /\b(2[:.]1|upper second( class)?|first class)\b[^.?]{0,30}\b(or above|or higher|or equivalent)\b/.test(t)],
  ['degree_classification', (t) => DEGREE.test(t) && CLASSIFICATION_ASK.test(t)],
  ['previously_applied', (t) => /\b(have|did) you\b[^.?]{0,50}\b(applied|submitted an application)\b|\bprevious(ly)? appl(ied|ication)/.test(t)],
  ['unspent_convictions', (t) => /\bunspent\b/.test(t)],
  // "Unspent" narrows a conviction question, unless it also asks about "ever" (two questions in one).
  ['criminal_record_ever', (t) => /\b(convicted|conviction|convictions|criminal record|criminal offence|cautioned|caution)\b/.test(t) && (!/\bunspent\b/.test(t) || /\bever\b/.test(t))],
  ['adverse_credit', (t) => /\b(ccjs?|county court judg\w*|bankrupt\w*|iva|individual voluntary arrangement|insolven\w*|debt relief|adverse credit|defaults?|credit (check|history|record))\b/.test(t)],
  ['disability_confident_interview', (t) => /\bdisability confident\b|\bguaranteed interview\b|\bdcs\b|\boffer an interview scheme\b/.test(t)],
  ['needs_adjustments', (t) => /\b(reasonable )?adjustments?\b|\baccommodations? (during|for|in) the (recruitment|application|interview|assessment)/.test(t)],
  ['has_disability', (t) => /\b(have|has) a disability\b|\b(consider yourself|regard yourself)[^.?]{0,30}disab|\bdisabled\b|\bdisability status\b|\blong[- ]term (health )?condition\b/.test(t)],
  ['gender_same_as_birth', (t) => /\btrans(gender)?\b|\bassigned at birth\b|\bgender identity\b[^.?]{0,40}\b(same|match)/.test(t)],
  ['gender', (t) => /\b(gender|sex)\b/.test(t) && !/\bsexual\b/.test(t)],
  ['ethnicity', (t) => /\b(ethnic\w*|race|racial)\b/.test(t)],
  ['sexual_orientation', (t) => /\bsexual (orientation|identity)\b|\bsexuality\b/.test(t)],
  ['religion', (t) => /\b(religion|religious|belief|faith)\b/.test(t)],
  ['age_range', (t) => /\b(age (range|group|band|bracket)|your age|how old|date of birth)\b/.test(t)],
];

/** A broader match that a narrower one in the same question replaces. */
const NARROWED_BY: Partial<Record<KnockoutKey, KnockoutKey[]>> = {
  authorised_to_work_now: ['work_without_sponsorship_long_term', 'eligible_3_years_plus'],
  gender: ['gender_same_as_birth'],
};

export type KnockoutClass =
  | { status: 'matched'; key: KnockoutKey; confidence: number }
  | { status: 'ambiguous'; keys: KnockoutKey[] }
  | { status: 'none' };

function classifyText(text: string): KnockoutClass {
  const t = norm(text);
  let hits = RULES.filter(([, test]) => test(t)).map(([k]) => k);
  hits = hits.filter((k) => !(NARROWED_BY[k] ?? []).some((n) => hits.includes(n)));
  if (hits.length === 1) return { status: 'matched', key: hits[0], confidence: 1 };
  if (hits.length > 1) return { status: 'ambiguous', keys: hits };
  return { status: 'none' };
}

/**
 * A held proposition must never reuse a positive answer. Keep explanatory employer
 * notices separate from instructions that qualify the applicant's answer.
 */
export function classifyKnockout(question: string, description = ''): KnockoutClass {
  const helperQualifiesAnswer = /(?:\?|^\s*(?:answer|select|choose|confirm|indicate|this (?:means|includes)|you must|only if)\b)/i.test(description);
  const own = classifyText(question);
  if (own.status === 'none' && description && /^(?:select(?: one| an option)?|please select|choose(?: one)?|yes\s*\/\s*no|answer)?[\s:*]*$/i.test(question)) {
    return classifyKnockout(description);
  }
  const text = norm(question + ' ' + (helperQualifiesAnswer ? description : ''));
  // A negative proposition or a different duration cannot reuse the positive answer.
  if (/\b(not|never|unable|ineligible|unauthorised|cannot|can't|don't|won't|wouldn't|isn't|aren't)\b/.test(text) &&
      /\b(work|sponsor\w*|visa|applied|degree)\b/.test(text)) {
    return { status: 'ambiguous', keys: own.status === 'matched' ? [own.key] : [] };
  }
  if (own.status === 'matched' && knockoutInfo(own.key).family === 'right_to_work') {
    const held: KnockoutClass = { status: 'ambiguous', keys: [own.key] };
    const propositions = norm(question).replace(/\b(?:do|will) you (?:now|currently),?\s*or (?:will|would) you (?:ever|(?:at (?:any|some) point )?in the future),?/g, 'will you');
    if (/\b(and|or)\s+(?:(?:do|can|will|would|are|have|did) you|(?:are )?willing to|able to relocate|hold a degree)\b|\?\s*(?:and |or )?(?:do|can|will|would|are|have|did) you\b/.test(propositions)) return held;
    if (/\b(less than|fewer than|up to|past|previous|last|exactly|more than|over|under|within)\s+(?:3|three)\s+years?\b|\b(?:\d+|one|two|four|five|six|seven|eight|nine|ten)\s*[- ]\s*years?\b/.test(text.replace(/\b3[- ]years?\b/g, 'three years'))) return held;
    if (own.key === 'eligible_3_years_plus' && /\b(experience|worked|lived|residen\w*|study|studied|employment history)\b/.test(text)) return held;
    if (/\b(as a freelancer|as an independent contractor|for any employer|self[- ]employed)\b/.test(text)) return held;
    if (['needs_sponsorship_now_or_future', 'work_without_sponsorship_long_term'].includes(own.key) && /\b(currently|presently|today|at present|at this time|now)\b/.test(text) && !/\b(future|ever|at any time|long[- ]term|permanent\w*|indefinite\w*)\b/.test(text)) return held;
    const helper = helperQualifiesAnswer ? classifyText(description) : { status: 'none' as const };
    if (helper.status === 'ambiguous' || (helper.status === 'matched' && helper.key !== own.key)) {
      return { status:'ambiguous', keys:helper.status === 'matched' ? [own.key,helper.key] : helper.keys };
    }
  }
  return own;
}

// ---- Strict option mapping ----

export const DECLINE = /\bprefer not\b|\brather not\b|\b(do not|don't|dont) wish\b|\bdecline\b|\bnot to (say|disclose|answer|state)\b|\bnot specified\b|\bchoose not\b|\bwithheld\b/i;
const YES = /^\s*(yes|y|true)\b/i;
const NO = /^\s*(no|n|false)\b/i;

function leadingPolarity(text: string): 'yes' | 'no' | null {
  if (YES.test(text)) return 'yes';
  if (NO.test(text)) return 'no';
  return null;
}

export type StrictMapping = { option: string; confidence: number } | { option: null; reason: string };

/**
 * Map a saved knockout answer onto the field's options, or refuse. Requires confidence >= 0.95 and
 * exactly one candidate. A saved Yes/No maps only to an option that starts with that word; a
 * "Prefer not to say" answer maps only to a decline option, and any other answer never does.
 */
export function strictMapOption(answer: string, options: string[]): StrictMapping {
  const a = answer.trim();
  if (!a) return { option: null, reason: 'No saved answer for this sub-category.' };
  if (!options.length) return { option: null, reason: 'The options could not be read.' };
  const declining = DECLINE.test(a);
  const usable = options.filter((o) => DECLINE.test(o) === declining);
  const polarity = /^(yes|no)$/i.test(a) ? (a.toLowerCase() as 'yes' | 'no') : null;
  if (polarity) {
    const candidates = usable.filter((o) => leadingPolarity(o) === polarity);
    if (candidates.length === 0) return { option: null, reason: `No option starts with "${a}".` };
    if (candidates.length > 1) return { option: null, reason: `More than one option starts with "${a}": ${candidates.map((c) => `"${c}"`).join(', ')}.` };
    const only = candidates[0];
    return { option: only, confidence: /^(yes|no)[.!]?$/i.test(only.trim()) ? 1 : 0.95 };
  }
  const m = mapAnswerToOption(a, usable);
  if (!m) return { option: null, reason: `No single option matches "${a}".` };
  if (m.confidence < 0.95) return { option: null, reason: `Closest option "${m.option}" is only ${Math.round(m.confidence * 100)}% sure (needs 95%).` };
  const answerPolarity = leadingPolarity(a);
  const optionPolarity = leadingPolarity(m.option);
  if (optionPolarity && optionPolarity !== answerPolarity) return { option: null, reason: `"${m.option}" has the opposite yes/no meaning.` };
  return { option: m.option, confidence: m.confidence };
}

// ---- Planning one field ----

export type KnockoutPlan =
  | { status: 'ready'; key: KnockoutKey; option: string; confidence: number }
  | { status: 'needsYou'; key?: KnockoutKey; reason: string };

export interface PlannableField {
  question: string;
  description?: string;
  kind: string;
  options: string[];
  multiple: boolean;
  typeahead?: boolean;
  optionsPartial?: boolean;
  couldNotOpen?: boolean;
}

const CHOICE_KINDS = new Set(['select', 'radio', 'combobox']);

/** Decide whether strict mode may fill this knockout field, and with which option. */
export function planKnockout(field: PlannableField, saved: KnockoutAnswers): KnockoutPlan {
  const c = classifyKnockout(field.question, field.description);
  if (c.status === 'ambiguous') return { status: 'needsYou', reason: `Wording matches several sub-categories (${c.keys.map((k) => knockoutInfo(k).label).join(', ')}).` };
  if (c.status === 'none') return { status: 'needsYou', reason: 'Wording matches no knockout sub-category with high confidence.' };
  const key = c.key;
  const label = knockoutInfo(key).label;
  if (!CHOICE_KINDS.has(field.kind) || field.multiple) return { status: 'needsYou', key, reason: 'Only single-choice questions are filled in strict mode.' };
  if (field.couldNotOpen) return { status: 'needsYou', key, reason: 'The dropdown could not be opened.' };
  if (field.typeahead || field.optionsPartial) return { status: 'needsYou', key, reason: 'The full list of options is not known.' };
  const answer = saved[key]?.answer?.trim();
  if (!answer) return { status: 'needsYou', key, reason: `No saved answer for "${label}". Add one in Settings → Knockout answers.` };
  const m = strictMapOption(answer, field.options);
  if (m.option === null) return { status: 'needsYou', key, reason: m.reason };
  return { status: 'ready', key, option: m.option, confidence: m.confidence };
}
