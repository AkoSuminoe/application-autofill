// Message protocol between the side panel and content scripts.
// Panel -> content: chrome.tabs.sendMessage(tabId, msg, { frameId }).
// Content -> panel: chrome.runtime.sendMessage(FieldsUpdated); the panel reads sender.frameId.

import type { DetectedField, PageInfo } from './schema';

export interface ScanRequest {
  type: 'scan';
}

export interface FillRequest {
  type: 'fill';
  id: string;
  /** Text, or the option label for select/radio/combobox. Checkbox: "Yes"/"No". */
  value: string;
  /** Option labels for multi-selects and checkbox groups. */
  values?: string[];
  pageUrl?: string;
  question?: string;
  onlyIfEmpty?: boolean;
  /** Strict mode knockout fill: the field must still be empty and `value` must be one of its options exactly. */
  knockout?: boolean;
  eligibility?: { key: import('./knockout').KnockoutKey; scope?: string; answer: string; sensitive: DetectedField['sensitive']; description?: string };

}

/** Strict mode: re-read a filled field; if it does not show exactly `expected`, clear it. */
export interface VerifyRequest {
  type: 'verify';
  id: string;
  expected: string;
  pageUrl?: string;
}

export interface VerifyResult {
  ok: boolean;
  /** What the page shows now (before any clearing). */
  shown: string;
  /** Set when the value was wrong: whether clearing it worked. */
  cleared?: boolean;
  detail?: string;
}

export interface FocusRequest {
  type: 'focus';
  id: string;
}

export interface JobDescriptionRequest {
  type: 'jobDescription';
}

export type ToContent = {type:'jobCountry'; country:string; pageUrl:string} | {type:'undo'; id:string; expected:string; pageUrl:string; question:string} | ScanRequest | FillRequest | FocusRequest | JobDescriptionRequest | VerifyRequest;

export interface FieldsUpdated {
  type: 'fieldsUpdated';
  page: PageInfo;
  fields: DetectedField[];
  /** The page is still opening dropdowns to read their options; bulk fill should wait. */
  readingOptions?: boolean;
  /** Audit trail of every dropdown button the page considered pressing (debug view). */
  presses?: PressLogEntry[];
}

export interface PressLogEntry {
  at: number;
  /** The button's own visible text and aria-label. */
  text: string;
  ariaLabel?: string;
  question?: string;
  allowed: boolean;
  /** Why it was allowed, or which rule refused it. */
  reason: string;
  outcome?: 'opened' | 'could not open' | 'refused';
}

export type FillStatus = 'ok' | 'notFound' | 'optionMissing' | 'tooLong' | 'failed' | 'refused';

export interface FillResult {
  status: FillStatus;
  detail?: string;
  /** After a successful fill: what the page shows for the field. */
  shown?: string;
}
