// Maps a saved answer onto the options a dropdown / radio group actually offers.
// Shared by matching (side panel) and filling (content script), so both agree on the pick.

import { dice, normalizeText, tokenize } from './normalize';

// ---- Placeholders ----

/** "Select One", "— Make a Selection —", "-- Please select --", "Choose…", "" and dash-only labels. */
export function isPlaceholderOption(text: string, value?: string): boolean {
  if (value === '') return true;
  const t = text.replace(/[\s\-–—_.…*:|]+/g, ' ').trim().toLowerCase();
  if (!t) return true;
  return /^(please )?(select|choose|pick|make an? (selection|choice))\b/.test(t);
}

// ---- Synonyms ----

/**
 * Equivalence groups, tested against normalizeText() output of a whole option/answer variant.
 * normalizeText turns "2:1" and "2.1" into "2 1". Anchored patterns must match the whole variant;
 * the "prefer not to say" family is matched anywhere because its wordings are long and varied.
 */
const SYNONYM_GROUPS: { id: string; re: RegExp }[] = [
  { id: 'uk', re: /^(the )?(uk|u k|united kingdom( of great britain and northern ireland)?|great britain|gb|britain)$/ },
  { id: 'uk', re: /^(england|scotland|wales|northern ireland)$/ },
  { id: 'us', re: /^(the )?(us|u s|usa|u s a|united states( of america)?|america)$/ },
  { id: 'first', re: /^(1st|first|first class)( class)?( honours| degree| hons)?$/ },
  { id: '2_1', re: /^(2 1|21|2i|ii i|upper second|upper second class|upper 2nd|2nd upper)( class)?( honours| degree| hons)?$/ },
  { id: '2_2', re: /^(2 2|22|2ii|ii ii|lower second|lower second class|lower 2nd|2nd lower)( class)?( honours| degree| hons)?$/ },
  { id: 'third', re: /^(3rd|third|third class)( class)?( honours| degree| hons)?$/ },
  { id: 'male', re: /^(male|man|m)$/ },
  { id: 'female', re: /^(female|woman|f)$/ },
  { id: 'nonbinary', re: /^non ?binary$/ },
  {
    id: 'decline',
    re: /prefer not to (say|answer|disclose|state|specify)|(do not|not) (wish|want) to (provide|disclose|answer|say|state|specify|declare|self identify)|decline to (answer|state|disclose|self identify|identify)|rather not (say|answer|disclose)|choose not to (disclose|answer|say)|^not (declared|disclosed|specified)$/,
  },
];

function synonymGroups(variant: string): Set<string> {
  const out = new Set<string>();
  for (const g of SYNONYM_GROUPS) if (g.re.test(variant)) out.add(g.id);
  return out;
}

/** The whole label plus its parts: "Upper Second Class (2:1)" -> also "Upper Second Class" and "2:1". */
export function optionVariants(text: string): string[] {
  const raw = [text];
  const paren = text.match(/^(.*?)\(([^)]*)\)(.*)$/);
  if (paren) raw.push(`${paren[1]} ${paren[3]}`, paren[2]);
  for (const r of [...raw]) {
    const parts = r.split(/\s+\/\s+|\/|\s+[-–—]\s+/);
    if (parts.length > 1) raw.push(...parts);
  }
  return [...new Set(raw.map(normalizeText).filter(Boolean))];
}

// ---- Polarity ----

const YES = /^(yes|y|true|i do|i am|i have|i can|i will|correct|agree|i agree)\b/;
const NO = /^(no|n|false|i do not|i am not|i have not|i cannot|i will not|none)\b/;
// Options only count as yes/no when they literally say so; "I'm a citizen…" is a statement, not a Yes.
// normalizeText drops the separator, so "Yes – I am currently enrolled" reads "yes i am currently enrolled".
const OPTION_YES = /^(yes|y|true)\b/;
const OPTION_NO = /^(no|n|false)\b/;

export function polarityOf(s: string, strict = false): 'yes' | 'no' | null {
  const n = normalizeText(s);
  if ((strict ? OPTION_NO : NO).test(n)) return 'no';
  if ((strict ? OPTION_YES : YES).test(n)) return 'yes';
  return null;
}

// ---- Mapping ----

export type MappingMethod = 'exact' | 'variant' | 'synonym' | 'polarity' | 'contains' | 'tokens';

export interface OptionMapping {
  option: string;
  /** 0..1: 1 exact, .95 part of the label, .9 synonym or yes/no, .85 containment, below that token overlap. */
  confidence: number;
  method: MappingMethod;
}

export const MIN_MAPPING_CONFIDENCE = 0.6;

/** Pick the option that best represents `answer`. Null when nothing is close enough or two options tie. */
export function mapAnswerToOption(answer: string, options: string[]): OptionMapping | null {
  if (!answer.trim() || options.length === 0) return null;
  const na = normalizeText(answer);
  const answerVariants = optionVariants(answer);
  const answerGroups = new Set(answerVariants.flatMap((v) => [...synonymGroups(v)]));
  // A "prefer not to say" answer starts with "I do not…" but is not a No.
  const pa = answerGroups.has('decline') ? null : polarityOf(answer);
  const ta = new Set(tokenize(answer));

  let best: OptionMapping | null = null;
  let tied = false;
  const consider = (option: string, confidence: number, method: MappingMethod) => {
    if (!best || confidence > best.confidence) {
      best = { option, confidence, method };
      tied = false;
    } else if (confidence === best.confidence && option !== best.option) tied = true;
  };

  for (const option of options) {
    const no = normalizeText(option);
    if (!no) continue;
    if (no === na) {
      consider(option, 1, 'exact');
      continue;
    }
    const po = polarityOf(option, true);
    if (pa && po) {
      // Never map across polarity, whatever the remaining words share.
      if (pa === po) consider(option, 0.9, 'polarity');
      continue;
    }
    const variants = optionVariants(option);
    if (variants.some((v) => answerVariants.includes(v))) {
      consider(option, 0.95, 'variant');
      continue;
    }
    if (answerGroups.size && variants.some((v) => [...synonymGroups(v)].some((g) => answerGroups.has(g)))) {
      consider(option, 0.9, 'synonym');
      continue;
    }
    // Whole words only: "no" must not be found inside "prefer not to say".
    if (no.length >= 3 && (` ${na} `.includes(` ${no} `) || ` ${no} `.includes(` ${na} `))) consider(option, 0.85, 'contains');
    consider(option, dice(ta, new Set(tokenize(option))) * 0.9, 'tokens');
  }
  const b = best as OptionMapping | null;
  return b && b.confidence >= MIN_MAPPING_CONFIDENCE && !tied ? b : null;
}

/** Map several saved values (multi-select); null unless every value maps to a distinct option. */
export function mapAnswersToOptions(values: string[], options: string[]): { options: string[]; confidence: number } | null {
  const picks = values.map((v) => mapAnswerToOption(v, options));
  if (!picks.length || picks.some((p) => !p)) return null;
  const chosen = [...new Set(picks.map((p) => p!.option))];
  if (chosen.length !== picks.length) return null;
  return { options: chosen, confidence: Math.min(...picks.map((p) => p!.confidence)) };
}
