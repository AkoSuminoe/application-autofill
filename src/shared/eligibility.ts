import { classifyKnockout, knockoutInfo, planKnockout, type KnockoutKey, type KnockoutPlan, type ScopedAnswer } from './knockout';
import { companyKey } from './scope';
import type { Bank, DetectedField, PageInfo } from './schema';

// Region names are read from the browser's local ICU data. Short abbreviations
// like "in", "us" and "no" must not match ordinary words in questions.
const display = new Intl.DisplayNames(['en'], { type: 'region' });
export const countries = new Map<string, string>();
for (let first = 65; first <= 90; first++) {
  for (let last = 65; last <= 90; last++) {
    const code = String.fromCharCode(first, last);
    const name = display.of(code);
    if (name && name !== code && code !== 'ZZ') countries.set(code, name);
  }
}
const aliases = new Map([...countries].map(([code, name]) => [name.toLowerCase(), code]));
for (const [name, code] of Object.entries({uk:'GB', britain:'GB', england:'GB', scotland:'GB', wales:'GB', 'northern ireland':'GB', usa:'US', 'united states of america':'US'})) aliases.set(name, code);
const names = new RegExp('\\b(?:' + [...aliases.keys()].sort((a,b) => b.length-a.length).map(name => name.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')).join('|') + ')\\b','giu');

export function countryIn(text: string): string | undefined {
  const found = new Set<string>();
  for (const match of text.matchAll(names)) found.add(aliases.get(match[0].toLowerCase())!);
  if (/\b(?:US|U\.S\.A?)(?=\W|$)/.test(text)) found.add('US');
  if (/\bU\.K\.(?=\W|$)/i.test(text)) found.add('GB');
  return found.size === 1 ? [...found][0] : found.size ? 'ambiguous' : undefined;
}

export function eligibilityScope(key: KnockoutKey, field: Pick<DetectedField,'question'|'description'>, page: PageInfo, selectedCountry?: string): string | undefined {
  const family = knockoutInfo(key).family;
  if (family === 'right_to_work') {
    const explicit = countryIn([field.question, field.description].filter(Boolean).join(' '));
    const asksAboutResidence = /\b(?:country of residence|country (?:where|in which) you (?:live|reside)|your current location)\b/i.test(field.question);
    const location = asksAboutResidence ? undefined : page.jobCountry;
    if (explicit === 'ambiguous' || (explicit && location && explicit !== location)) return;
    const country = explicit || selectedCountry || location;
    if (country && countries.has(country)) return country;
    return;
  }
  if (family === 'previous_application') {
    // Exact wording retains employer, time window and programme qualifiers.
    if (!page.company.trim()) return;
    return JSON.stringify([companyKey(page.company), field.question.toLowerCase().trim(), field.description?.trim() || '']);
  }
  if (key === 'degree_min_grade_met') {
    // A Yes for a 2:2 requirement says nothing about a first-class requirement.
    return field.question.toLowerCase().trim();
  }
  return 'global';
}

export function savedFor(bank: Bank, key: KnockoutKey, scope: string): ScopedAnswer | undefined {
  return bank.scopedAnswers.find(a => a.key === key && a.scope === scope);
}

export function eligibilityPlan(field: DetectedField, page: PageInfo, bank: Bank, country?: string, reviewed = false): KnockoutPlan {
  const match = classifyKnockout(field.question, field.description);
  if (match.status !== 'matched') return planKnockout(field, {});
  const key = match.key;
  const family = knockoutInfo(key).family;
  if (!reviewed && (!bank.settings.automatic[family] ||
      (field.sensitive && ['demographic','disability','credit','criminal','experience_years'].includes(field.sensitive) && field.sensitive !== family))) {
    return {status:'needsYou', key, reason:'This question requires review.'};
  }
  if (field.currentValue) return {status:'needsYou', key, reason:'This field already has a value.'};
  const scope = eligibilityScope(key, field, page, country);
  const saved = scope && savedFor(bank,key,scope);
  if (saved) return planKnockout(field, {[key]:saved});
  // Legacy answers are still available in the explicit confirmation list.
  if (reviewed || scope === 'global') return planKnockout(field, bank.knockout);
  return {status:'needsYou', key, reason:!scope && family === 'right_to_work' ? 'Choose the job country or review this question.' : 'No answer saved for this scope.'};
}
