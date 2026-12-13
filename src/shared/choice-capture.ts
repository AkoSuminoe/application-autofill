import { classifyKnockout, DECLINE, knockoutInfo, planKnockout, type ScopedAnswer } from './knockout';
import { eligibilityScope, savedFor } from './eligibility';
import { beginCapture, findCapturedEntry, type AnswerDraft } from './learning';
import type { Bank, DetectedField, PageInfo } from './schema';

export interface PageChoice { field: DetectedField; page: PageInfo; country?: string }
export type PendingChoice =
  | { id: string; type: 'ordinary'; draft: AnswerDraft }
  | { id: string; type: 'eligibility'; entry: ScopedAnswer; before: ScopedAnswer | null };
export function captureChoice(bank: Bank, id: string, {field, page, country}: PageChoice): PendingChoice | null {
  if (!bank.settings.learning.enabled || !field || !page || typeof field.question !== 'string' ||
      !Array.isArray(field.options) || !field.question.trim() || field.question.length > 2000 ||
      !['radio','select','combobox','checkboxGroup','checkbox'].includes(field.kind) ||
      field.couldNotOpen || field.typeahead || field.optionsPartial) return null;
  const value = field.currentValue;
  if (!value || DECLINE.test(value) || value.length > 2000) return null;
  const match = classifyKnockout(field.question,field.description);
  if (match.status === 'ambiguous') return null;
  if (match.status === 'matched') {
    const key = match.key;
    const scope = eligibilityScope(key,field,page,country);
    if (!scope || value.length > 200) return null;
    const polarity = value.match(/^(yes|no)\b/i)?.[1].toLowerCase();
    if (knockoutInfo(key).answer === 'yesno' && !polarity) return null;
    const answer = knockoutInfo(key).answer === 'yesno' ? (polarity === 'yes' ? 'Yes' : 'No') : value;
    const entry = { key, scope, answer, updatedAt: Date.now(), sourceQuestion: field.question };
    const plan = planKnockout(field,{[key]:entry});
    if (plan.status !== 'ready' || plan.option !== value) return null;
    const before = savedFor(bank,key,scope) ?? null;
    if (before?.answer === answer) return null;
    return { id, type:'eligibility', entry, before };
  }
  const values = field.multiple || field.kind === 'checkboxGroup' ? field.currentValues : undefined;
  if (field.multiple || field.kind === 'checkboxGroup') {
    if (!values?.length || values.some(v => !field.options.includes(v) || DECLINE.test(v))) return null;
  } else if (field.kind !== 'checkbox' && !field.options.includes(value)) return null;
  const draft = beginCapture(bank,id,{question:field.question,description:field.description,section:field.section,
    sensitive:field.sensitive, company:page.company,kind:field.kind === 'checkbox' ? 'boolean':'choice',source:'page'});
  if (!draft) return null;
  draft.answer = values ? values.join(', ') : value;
  draft.values = values;
  const existing = findCapturedEntry(bank,draft.question,draft.scope);
  if (existing?.answer === draft.answer && JSON.stringify(existing.values) === JSON.stringify(values)) return null;
  return {id,type:'ordinary',draft};
}
