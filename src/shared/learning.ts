import { newAnswerId, type AnswerEntry, type AnswerKind, type AnswerScope, type AnswerSource, type Bank, type SensitiveCategory } from './schema';
import { normalizeText } from './normalize';
import { scopeFor, scopeKey } from './scope';
import { effectiveSensitive } from './sensitive';

export interface CaptureInfo {
  question: string;
  description?: string;
  section?: string;
  sensitive?: SensitiveCategory | null;
  company: string;
  kind: AnswerKind;
  source: 'page' | 'panel';
}
export interface AnswerDraft extends CaptureInfo {
  key: string;
  scope: AnswerScope;
  entryId?: string;
  baseRevision: number | null;
  answer: string;
  values?: string[];
  status: 'draft' | 'conflict';
  updatedAt: number;
}
export type CaptureStatus = 'draft' | 'saved' | 'conflict' | 'ignored';

export function validateCapture(info: CaptureInfo): void {
  if (!info || typeof info.question !== 'string' || !info.question.trim() || info.question.length > 2000 ||
      typeof info.company !== 'string' || info.company.length > 500 ||
      !['text', 'choice', 'boolean'].includes(info.kind) || !['page', 'panel'].includes(info.source) ||
      (info.description !== undefined && (typeof info.description !== 'string' || info.description.length > 10000)) ||
      (info.section !== undefined && typeof info.section !== 'string')) throw new Error('Invalid captured question.');
}
export function captureSensitive(info: CaptureInfo): boolean {
  return !!effectiveSensitive([info.question, info.description ?? ''], info.sensitive, info.section);
}
export function findCapturedEntry(bank: Bank, question: string, scope: AnswerScope): AnswerEntry | undefined {
  return bank.answers.find(a => scopeKey(a) === scopeKey({ questions: [question], scope }) &&
    a.questions.some(q => normalizeText(q) === normalizeText(question)));
}
export function beginCapture(bank: Bank, key: string, info: CaptureInfo, expectedRevision?: number | null): AnswerDraft | null {
  validateCapture(info);
  if (captureSensitive(info)) return null;
  const scope = scopeFor(info.question, { company: info.company });
  const existing = findCapturedEntry(bank, info.question, scope);
  if (existing && effectiveSensitive(existing.questions, existing.sensitive)) return null;
  return { ...info, key, scope, entryId: existing?.id, baseRevision: expectedRevision === undefined ? existing?.revision ?? (existing ? 1 : null) : expectedRevision,
    answer: '', status: 'draft', updatedAt: Date.now() };
}

export function rememberVersion(entry: AnswerEntry, source: AnswerSource): void {
  entry.history = [...(entry.history ?? []), {
    revision: entry.revision ?? 1, answer: entry.answer, values: entry.values ? [...entry.values] : undefined,
    source: entry.source ?? 'manual', updatedAt: entry.updatedAt,
  }].slice(-20);
  entry.revision = (entry.revision ?? 1) + 1;
  entry.source = source;
  entry.updatedAt = Date.now();
}

export function completeCapture(bank: Bank, draft: AnswerDraft, force = false): CaptureStatus {
  if (!draft.answer.trim()) return 'ignored';
  if (captureSensitive(draft)) return 'ignored';
  const entry = findCapturedEntry(bank, draft.question, draft.scope);
  if (entry && effectiveSensitive(entry.questions, entry.sensitive)) return 'ignored';
  if (!force && ((draft.entryId && entry?.id !== draft.entryId) || (entry ? entry.revision ?? 1 : null) !== draft.baseRevision)) {
    draft.status = 'conflict'; return 'conflict';
  }
  if (entry) {
    if (entry.answer !== draft.answer || JSON.stringify(entry.values) !== JSON.stringify(draft.values)) {
      rememberVersion(entry, draft.source);
      entry.answer = draft.answer;
      entry.values = draft.values;
      entry.kind = draft.kind;
    }
  } else {
    bank.answers.push({ id: newAnswerId(), questions: [draft.question], answer: draft.answer, values: draft.values,
      scope: draft.scope, kind: draft.kind, tags: [], source: draft.source, revision: 1, history: [],
      createdAt: Date.now(), updatedAt: Date.now(), timesUsed: 0, lastUsedAt: null });
  }
  return 'saved';
}
