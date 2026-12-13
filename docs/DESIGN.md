# Design notes

Detailed behaviour of Application Autofill. For an overview, see the [README](../README.md).

## Side panel

- Each detected question is a card showing:
  - the matched answer and its confidence score
  - badges for required fields, character limits and sensitive questions
- **Fill** writes one answer into the page. **Copy** puts it on the clipboard. **Edit & save** stores it in the answer bank.
- **Fill all safe** uses the following checks for ordinary answer-bank matches. Scoped eligibility answers use the dedicated strict option mapper.
  - at or above the threshold (85% by default)
  - not flagged ⚠
  - not already filled
  - within the field's character limit
  - no ambiguous intent, competing answer or company-scope warning
  - dropdown options known (still reading, or **Could not open**, blocks it)
- **Fill everything (strict)** also fills knockout questions after a confirmation list. See [Knockout questions](#knockout-questions-fill-everything-strict).
- **Debug: dropdown button presses** at the bottom lists every dropdown button the page considered pressing, with the rule that allowed or refused it.
- A new wording is learned only after a successful, unambiguous fill within the answer's scope. Opposite-polarity, trimmed and other-company suggestions are never learned.
- Clicking a question scrolls the page to that field.

Scores are matching heuristics, not probabilities.
- Graduation year/month, university, degree, city and country are treated as separate fields.
- No street address or graduation day is invented from incomplete profile data.
- Bulk filling stops if the page navigates or the tab changes.
- The page rechecks each field before writing, so values you've just typed are kept.

## Company answers and multiple selections

- Every answer has a scope: `global`, `company` or `unassigned`, editable in the answer bank. Company names are compared exactly after Unicode, case and whitespace normalisation. Similar-looking names are never treated as the same company.
- Some answers are only used automatically when they're scoped to the current company:
  - motivation and cover letters
  - previous employment and previous applications
  - references

  This holds even when the question wording is identical at another company. If the page's company is unknown, these need to be reviewed and filled by hand.
- Existing company-dependent answers with no known company stay saved as `unassigned`. Assign a company in the answer bank to enable automatic reuse. Suggestions from another company carry a clear warning and are excluded from Fill all safe.
- For multiple-choice fields, each option is selected separately in the panel. The answer bank stores one complete option per line. Commas inside an option label are kept. Old comma-separated answers that can be read more than one way need editing.
- Selections are verified in full for:
  - checkboxes
  - native multiple selects
  - supported comboboxes

  If an existing combobox selection can't be removed safely, clear it on the page first. A partial result is reported as a failure.

## Sensitive questions

Ordinary bank matches for these topics are flagged ⚠ and never included in Fill all safe:
- right to work, sponsorship, visa status, US-person status
- criminal record
- disability
- demographics, including UK social-mobility questions
- years of experience

Anything in an EEOC or diversity-survey section counts as demographic, whatever its wording.
Question labels and descriptive help text both contribute to sensitivity, including descriptions attached to radio/checkbox groups. The content script rechecks these immediately before each bulk fill.

A single checkbox accepts only an explicit boolean answer such as Yes or No. Ambiguous prose is excluded from bulk fill and refused by the filler. Text filling reports failure when the page restores or changes the requested value; telephone punctuation changes are accepted only when all digits are preserved.

The AI context builder decides what can be sent to a model:
- **Sensitivity check:** it uses every saved wording of a question, plus its stored sensitivity label. Detected demographic and disability answers are excluded even when the label is missing.
- **Also excluded:**
  - contact questions
  - email and phone patterns
  - known profile contact values
  - answers outside the current company scope
- **Profile fields:** only an explicit education/skills allowlist is used.

These are rule-based safeguards, not a general detector for every possible personal detail. AI calls are currently disabled.

## Dropdowns

- **Reading options.** A custom dropdown is opened with the mouse events a user would produce, its options are collected (scrolling long or lazily loaded lists), and it is closed with Escape. Nothing is selected, typed or changed, and focus and scroll position are restored. Options are read once per field and cached; fields whose list only appears after typing are marked as search fields.
- **Placeholders** such as "Select One", "— Make a Selection —" and "Please choose" are never treated as options or values.
- **Mapping an answer to an option** tries, in order: exact text, synonyms ("2:1" / "Upper Second Class", "UK" / "United Kingdom", "Prefer not to say" / "I do not wish to provide this information"), Yes/No polarity, containment and fuzzy tokens. An answer never maps across polarity, and a tie maps to nothing. Search fields need a closer match (75%) than fixed lists.
- **Widgets.** Native selects and radios; React-Select (including portalled menus and its pre-v5 markup); Workday dropdown buttons, prompts and Enter-to-search fields; Oracle Recruiting Cloud `cx-select` (read-only lists are opened and picked from, never typed into) and Oracle JET selects whose list lives in a separate pop-up layer.
- **Verification.** After a pick, the page must show the chosen label. A short form is accepted only when it is a whole-word part of the clicked option ("+44" for "United Kingdom +44").

## Pressing buttons: the press guard

The extension never clicks a `<button>`, with one exception: a dropdown trigger that passes every rule in `src/content/press-guard.ts`:

1. `aria-haspopup="listbox"`, or Workday's `data-automation-id="selectWidget"`.
2. Not a submit button (a `<button>` without a type inside a form counts as one), not in a footer or navigation bar, and not in the form's Next/Submit button bar.
3. None of *next, continue, submit, apply, save, review, back, sign in, upload, delete, remove* (whole words) in its visible text, or in its `aria-label` once the text of its linked labels is removed. Workday repeats the question in the `aria-label`, and a question's own words do not make it a Submit button.
4. A `<label for>`, wrapping label or `aria-labelledby` links it to a detected question.

After a press, a listbox must appear within 500 ms. Otherwise the extension presses Escape, restores focus, marks the field **Could not open** and never presses that element again on the page. Listbox buttons with no linked label (language pickers, account menus) are not detected as fields at all.

## Knockout questions: Fill everything (strict)

Knockout questions are split into sub-categories (`src/shared/knockout.ts`). Right to work has four: authorised to work now, can work long-term without sponsorship, needs sponsorship now or in future, and eligible to work for 3+ years. Others cover degree grade, previous applications, criminal record, credit, disability and adjustments, and each demographic question. You save at most one answer per sub-category on the options page.

A knockout field is filled only when:
- its wording matches exactly one sub-category (several or none: **Needs you**)
- an answer is saved for that sub-category; demographic and disability fields are never filled otherwise
- it is a single-choice select, radio group or dropdown whose options are fully known and empty on the page
- exactly one option fits with at least 95% confidence and the right polarity, never across "Prefer not to say"
- you left its row ticked in the confirmation list

The plan is recomputed against the page just before filling. Afterwards every field filled in the run is read back; a mismatch is cleared and marked red. Workday dropdown buttons and read-only Oracle inputs cannot be cleared, so they are listed at the top of the panel to fix by hand. Answer-bank answers and fuzzy reuse are never used for knockout questions.

## Site access

- **Greenhouse** (`job-boards.greenhouse.io` and embeds; old `boards.greenhouse.io` links redirect there) works automatically.
- **Any other https site** uses generic detection once you allow that site:
  1. Click the toolbar icon or press **Alt+Shift+F**.
  2. Click **Enable on this site**.

  This uses temporary `activeTab` access to identify the site, then requests a host permission for that one site.

There is no broad `tabs` permission, so switching tabs with the panel already open may require invoking the extension again. The panel reports these cases without filling the wrong page:
- denied permission
- unsupported URLs
- navigation during the permission prompt

## Saving, backups and schema v4

Schema 4 retains answer revisions and adds scoped eligibility records and per-family bulk settings. Legacy working-rights answers can be assigned a country in Options. Manual ordinary choices remain drafts until approved. Conflicting eligibility selections also require review. Daily backup and fixed-ID migration instructions are in [Backup and restore](backup.md).

- **Single writer:** all writes go through one service-worker queue.
- **Storage boundary:** `chrome.storage.local` is restricted to `TRUSTED_CONTEXTS`. Content scripts cannot read the bank or API keys directly. The worker accepts bank operations only from this extension's options page and side panel, and waits for the access restriction before processing them.
- **Field-level saves:** profile and settings saves change only the edited fields, so an older options window can't erase answers added from the panel.
- **Conflicts:** conflicting edits or deletions produce an error and keep your draft. Unrelated edits can merge.

**Migration from v1:**
- Existing v1 data is backed up under the local `bankBackupV1` key first. If that backup can't be saved, migration stops.
- Company overrides become separate company-scoped answers.
- Existing answer text is kept alongside structured multiple-selection values.
- The backup is local recovery data and isn't included in normal JSON exports.

**JSON import:**
- Validates nested objects, arrays, enum values, timestamps, graduation dates, API keys and matching thresholds.
- Missing fields get defaults. Invalid values are rejected, with their field path, before anything is written.
- A replacement import refuses to overwrite a bank that changed while the import was being prepared.
- Merging never combines identical questions from different company scopes.

## Scan benchmark

Run `node scripts/benchmark-scan.mjs` for the offline Chromium recreation. On the same machine and 150-radio-group fixture, 30 warm scans had a median of 7.5 ms and p95 of 8.0 ms before the changes. After indexing radio groups and reducing repeated DOM work, the median was 5.9 ms and p95 was 7.2 ms. Five unrelated mutations outside the form caused five rescans before and zero afterward. Both builds detected a new form control. This radio-only workload opened zero menus in both runs. Dropdown behaviour is covered separately by the Chromium widget tests.

## Testing

The unit and regression suite covers:
- worker write races
- the real options and panel modules, run with Chrome API mocks
- scope-aware matching
- malformed imports
- multiple-selection verification
- privacy filtering
- content-side freshness checks

`npm run test:mv3` builds and loads `dist/` in an isolated headless Chromium profile and uses intercepted fixture pages. It never submits a real application. It runs the real worker, options page and panel, and checks:
- denied direct storage access and worker bank requests from an actual content-script context
- profile/answer concurrency
- graduation filling
- multiple selections
- company isolation
- missing site permission
- React-Select, Workday and Oracle dropdowns, the press log, and strict mode set up from the options page

Every smart-select test labels its fixture as a **real snapshot** or a **recreation**, read from the fixture's header comment.

Native toolbar activation and accepting the browser permission prompt are covered by mocked API tests. Verify those two by hand before packaging a release.

`npm run media` builds the extension and regenerates the README animations, captions and screenshots against `tests/fixtures/demo-application.html` and `tests/fixtures/demo-strict.html`. Their Greenhouse-shaped URLs are fulfilled locally; all other HTTP(S) requests are aborted. It uses a fresh Chromium profile and fictional answers. It asserts the five values filled by Fill all safe, that sponsorship stays empty until reviewed individually, that strict mode fills two safe and two knockout fields and leaves the ambiguous question empty, and it fails if submission or a network write is attempted. It requires Playwright Chromium and FFmpeg. It demonstrates fixture behaviour, not compatibility with a current live vacancy.

## Lessons from live Greenhouse pages

- Greenhouse wraps react-select so that the menu opens on **mouseup** or **keyup**, not on mousedown or input. The filler sends both.
- Remix removes the `__remixContext` script during hydration. The Greenhouse adapter caches it when it's still present, and otherwise re-fetches the page HTML once to read the question options.
- The phone widget keeps a hidden list of `role="option"` countries in the DOM at all times. Option lookup is therefore scoped to each combobox's own listbox.
- Some comboboxes display a short form of the chosen option ("+44" for "United Kingdom +44"). Verification accepts that only when the shown text is a whole-word part of the option that was clicked.
- Location autocompletes return many cities with the same name, so city comboboxes are searched with "City, Country".

## Adding an ATS

1. Save an application page into `tests/fixtures/` (Save page as, HTML only). Leave out the word "recreated" from its header comment so tests label it a real snapshot.
2. Write `src/content/detect/<ats>.ts`, implementing `AtsAdapter`. An adapter can fix up questions, options and sections, and supply page info and the job description.
3. Register it in `src/content/detect/registry.ts`.
4. Add its hosts to `static/manifest.json`.
5. Add `tests/detect.<ats>.test.ts`. Custom dropdowns reuse `src/content/dropdown.ts`; any dropdown button goes through the unchanged press guard.
