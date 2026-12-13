// Data model for everything the extension stores, plus the shape of detected fields.

import type { KnockoutAnswers, KnockoutFamily, ScopedAnswer } from './knockout';

export const SCHEMA_VERSION = 4 as const;
/** Newest bank this build can read: its own schema. */
export const READABLE_SCHEMA_VERSION = SCHEMA_VERSION;

export type LanguageLevel = 'native' | 'fluent' | 'professional' | 'basic';
export type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export interface Profile {
  firstName: string;
  lastName: string;
  preferredName: string;
  email: string;
  phone: string;
  linkedin: string;
  github: string;
  website: string;
  location: { city: string; country: string; postcode: string };
  university: string;
  degree: string;
  graduation: { month: number | null; year: number | null };
  highSchool: string;
  visaStatus: string;
  needsSponsorship: 'yes' | 'no' | '';
  salaryExpectation: string;
  startDate: string;
  languages: { name: string; level: LanguageLevel }[];
  skills: { name: string; level: SkillLevel }[];
}

export type SensitiveCategory =
  | 'right_to_work'
  | 'sponsorship'
  | 'criminal'
  | 'disability'
  | 'demographic'
  | 'experience_years'
  | 'credit'
  | 'previous_application'
  | 'degree_completion';

export const SENSITIVE_LABELS: Record<SensitiveCategory, string> = {
  right_to_work: 'Right to work',
  sponsorship: 'Sponsorship',
  criminal: 'Criminal record',
  disability: 'Disability',
  demographic: 'Demographic',
  experience_years: 'Years of experience',
  credit: 'Credit / CCJ',
  previous_application: 'Already applied',
  degree_completion: 'Degree requirement',
};

export type AnswerKind = 'text' | 'choice' | 'boolean';
export type AnswerScope = { type: 'global' } | { type: 'company'; company: string } | { type: 'unassigned' };

export type AnswerSource = 'manual' | 'page' | 'panel' | 'ai' | 'import';
export interface AnswerVersion {
  revision: number;
  answer: string;
  values?: string[];
  source: AnswerSource;
  updatedAt: number;
}

export interface AnswerEntry {
  revision?: number;
  source?: AnswerSource;
  history?: AnswerVersion[];
  id: string;
  /** Every wording seen for this question. Matching scores against all of them. */
  questions: string[];
  /** For choice questions, the preferred option text. */
  answer: string;
  values?: string[];
  scope?: AnswerScope;
  kind: AnswerKind;
  tags: string[];
  sensitive?: SensitiveCategory;
  createdAt: number;
  updatedAt: number;
  timesUsed: number;
  lastUsedAt: number | null;
  /** Legacy v1 import field; expanded into company-scoped entries during migration. */
  companyOverrides?: { company: string; answer: string; updatedAt: number }[];
}

export type LlmProvider = 'anthropic' | 'openai' | 'gemini';

export interface Settings {
  learning: { enabled: boolean };
  automatic: Record<KnockoutFamily, boolean>;
  matching: { highConfidence: number; minShow: number; useEmbeddings: boolean };
  llm: { enabled: boolean; provider: LlmProvider; model: string };
}

export interface Bank {
  schemaVersion: typeof SCHEMA_VERSION;
  profile: Profile;
  answers: AnswerEntry[];
  settings: Settings;
  /** Strict mode: one explicit answer per knockout sub-category (src/shared/knockout.ts). */
  knockout: KnockoutAnswers;
  scopedAnswers: ScopedAnswer[];
}

/** Stored under a separate key so exports leave them out by default. */
export interface Secrets {
  apiKeys: Partial<Record<LlmProvider, string>>;
}

// ---- Detected fields (content script -> panel) ----

export type FieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'checkboxGroup'
  | 'combobox'
  | 'file';

export interface CharLimit {
  max: number;
  unit: 'chars' | 'words';
}

export interface DetectedField {
  /** Value of the data-aa-id attribute stamped on the control (or group anchor). */
  id: string;
  question: string;
  /** Help text under the question, if any. Shown in the panel; not used for matching. */
  description?: string;
  kind: FieldKind;
  required: boolean;
  options: string[];
  multiple: boolean;
  limit: CharLimit | null;
  currentValue: string;
  currentValues?: string[];
  /** Custom dropdown whose suggestions only appear after typing (school or location search). */
  typeahead?: boolean;
  /** Options were read from an opened menu but reading stopped early (cap or endless loading). */
  optionsPartial?: boolean;
  /** Pressing the dropdown did not open a listbox; it will not be pressed again. Needs the user. */
  couldNotOpen?: boolean;
  sensitive: SensitiveCategory | null;
  section?: string;
  /** Autocomplete hint from the page (e.g. "given-name"), used for profile matching. */
  autocomplete?: string;
  inputType?: string;
}

export interface PageInfo {
  url: string;
  ats: string;
  company: string;
  jobTitle: string;
  jobCountry?: string;
}

// ---- Defaults ----

export function emptyProfile(): Profile {
  return {
    firstName: '',
    lastName: '',
    preferredName: '',
    email: '',
    phone: '',
    linkedin: '',
    github: '',
    website: '',
    location: { city: '', country: '', postcode: '' },
    university: '',
    degree: '',
    graduation: { month: null, year: null },
    highSchool: '',
    visaStatus: '',
    needsSponsorship: '',
    salaryExpectation: '',
    startDate: '',
    languages: [],
    skills: [],
  };
}

export function defaultSettings(): Settings {
  return {
    learning: { enabled: true },
    automatic: { right_to_work: true, degree: true, previous_application: true, criminal: false, credit: false, disability: false, demographic: false },
    matching: { highConfidence: 0.85, minShow: 0.5, useEmbeddings: false },
    llm: { enabled: false, provider: 'anthropic', model: '' },
  };
}

export function emptyBank(): Bank {
  return { schemaVersion: SCHEMA_VERSION, profile: emptyProfile(), answers: [], settings: defaultSettings(), knockout: {}, scopedAnswers: [] };
}

export function newAnswerId(): string {
  return 'a_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
