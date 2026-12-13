<div align="center">

# Application Autofill

### Your answers. Your browser. Your final say.

Fill repetitive job application fields, including awkward custom dropdowns, from a local answer bank.<br>
Eligibility questions are answered only from rules you set. Nothing is ever submitted for you.

[![Checks](https://github.com/AkoSuminoe/application-autofill/actions/workflows/ci.yml/badge.svg)](https://github.com/AkoSuminoe/application-autofill/actions/workflows/ci.yml)
![Chrome](https://img.shields.io/badge/Chrome-116%2B-4285F4?logo=googlechrome&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-2f6f4f)
[![License](https://img.shields.io/badge/license-MIT-2f6f4f)](LICENSE)

[See it work](#see-it-work) · [Get started](#get-started) · [Safety rules](#safety-rules) · [Support](#current-support) · [Tests](#tests-you-can-run) · [Privacy](#privacy-and-permissions)

</div>

## See it work

**1. Fill all safe.** Matching answers fill in one click; a sensitive question waits for you.

<img src="docs/media/demo.gif" alt="Offline demo: six fields detected, five safe matches filled together, the sponsorship question reviewed and filled on its own, and the application left unsubmitted." width="1100">

[MP4](docs/media/demo.mp4) · [captions](docs/media/demo.vtt)

**2. Dropdowns and Fill everything (strict).** Options are read from each dropdown without selecting anything. Knockout questions are filled only from your saved answers, after you confirm a list. Unclear wording is left for you.

<img src="docs/media/strict.gif" alt="Offline demo: a custom dropdown and a native dropdown are read; strict mode lists two knockout questions with their option, sub-category and confidence, and marks a third as Needs you; after confirming, four fields are filled and read back, UK is mapped to United Kingdom, and the ambiguous question stays empty." width="1100">

[MP4](docs/media/strict.mp4) · [captions](docs/media/strict.vtt)

Both recordings run the **real built extension** against bundled fictional vacancies in a fresh browser profile. The pages are served locally, every other request is blocked, and the recorder fails if anything is submitted or sent. All names and details shown are fictional.

## Why I built it

Job applications keep asking the same questions in slightly different words. Browser autofill handles contact details, but leaves repeated free-text answers, education fields and eligibility questions to be entered again. On Workday, Oracle and React-based forms, even a simple dropdown can take several clicks.

I built Application Autofill to reuse answers I have already written, show why each answer matches, and keep the final review in my hands. It works without an account, a backend or an AI subscription.

## What you can do

| Feature | What it does |
| --- | --- |
| **Reuse your profile** | Match names, contact details, links, education and other saved profile fields. |
| **Build an answer bank** | Save answers with several question wordings, tags and company-specific scopes. |
| **Review before filling** | See the suggested answer, matching score, limits and warnings beside the form. Scores are heuristics, not probabilities. |
| **Fill all safe** | Fill empty fields with high-confidence bank matches and enabled, scoped eligibility answers. |
| **Handle real dropdowns** | Reads the options of native selects, radio groups, React-Select, Workday and Oracle dropdowns, including long lists, lists in pop-up layers and search-as-you-type fields, without selecting anything. |
| **Map answers to options** | "2:1" finds "Upper Second Class (2:1)", "UK" finds "United Kingdom", "Prefer not to say" finds "I do not wish to provide this information". Never maps across Yes/No polarity. |
| **Verify every fill** | Reads the page back after filling. A value that did not stick is reported, not counted as done. |
| **Fill everything (strict)** | Also fills knockout questions (right to work, sponsorship, degree, criminal record, demographics), but only from the answer you saved for that exact sub-category, and only after you confirm a list. |
| **Audit every button press** | The only buttons ever pressed are dropdown triggers that pass the [press rules](#safety-rules). Each decision is logged in the side panel with its reason. |
| **Keep company answers separate** | Motivation and other company-dependent answers need the matching company scope for automatic reuse. |
| **Back up your work** | Export JSON; merge or replace an imported bank with validation and conflict checks. API keys are excluded by default. |

<table>
  <tr>
    <td width="38%" valign="top">
      <b>Review beside the application</b><br><br>
      <img src="docs/media/panel.png" alt="Side panel showing six detected fields, five eligible for Fill all safe and one flagged sponsorship question." width="100%">
    </td>
    <td width="62%" valign="top">
      <b>Your profile and answer bank</b><br><br>
      <img src="docs/media/options.png" alt="Options page populated with fictional example details." width="100%">
    </td>
  </tr>
  <tr>
    <td width="38%" valign="top">
      <b>Confirm knockout answers</b><br><br>
      <img src="docs/media/strict-confirm.png" alt="Strict mode confirmation list: two knockout questions ticked with option, sub-category and 100% confidence, one marked Needs you because its wording matches two sub-categories." width="100%">
    </td>
    <td width="62%" valign="top">
      <b>One saved answer per knockout sub-category</b><br><br>
      <img src="docs/media/knockout-answers.png" alt="Options page Knockout answers section with Yes/No answers for four right-to-work sub-categories." width="100%">
    </td>
  </tr>
</table>

## Upgrade an existing installation

Export your bank from the currently loaded extension **before** switching to the fixed-ID build. After importing it, select the job country in **Options > Knockout answers** and choose **Use existing** for each working-rights answer you want to reuse there. [Backup and migration guide](docs/backup.md)

## Remember choices

Select an eligibility answer on a permitted page to remember it locally. **Fill all safe** reuses a verified, unambiguous saved answer for the same scope. The panel offers a country selector if the job country is unclear. Criminal, credit, disability and demographic questions require review by default. Review ordinary choices and conflicting corrections in the panel or **Options > Knockout answers**. Settings lets you disable learning. An automatic fill has an **Undo** action while its value is still the one the extension wrote.

## Get started

**Requirements:** Node.js 24, npm and Chrome 116 or newer. The extension is loaded unpacked from this repository.

```sh
git clone https://github.com/AkoSuminoe/application-autofill.git
cd application-autofill
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select the generated `dist/` folder.
3. On the options page, add your details and click **Save profile**. Optionally set **Knockout answers**, one per sub-category; anything left unset is always left for you.
4. Open an application form and click the extension icon or press **Alt+Shift+F**. Greenhouse works straight away; on any other HTTPS site, choose **Enable on this site** once.
5. Review the suggestions. Use **Fill** for one answer, **Fill all safe** for eligible fields including enabled saved eligibility answers, or **Fill everything (strict)** to review the full confirmation list.
6. Check the completed form, upload any files yourself, and submit from the employer's page when you are ready.

After code changes, run `npm run build`, reload the extension at `chrome://extensions` and refresh the application page. `npm run watch` rebuilds TypeScript automatically; restart it after changing files in `static/`.

## Safety rules

These hold in every mode. Each one has tests.

- **Never clicks Next, Continue or Submit** and never navigates. The only Enter it sends goes to a Workday search box, and a script-generated Enter cannot submit a form.
- **Buttons are pressed only to open a dropdown**, and only when all of these hold:
  - it declares a listbox popup (`aria-haspopup="listbox"`, or Workday's documented select widget)
  - it is not a submit button, and not in a footer, navigation bar or Next/Submit button bar
  - its visible text, and its `aria-label` with the question text removed, contain none of *next, continue, submit, apply, save, review, back, sign in, upload, delete, remove*
  - a label links it to a detected question

  If no list appears within 500 ms, it presses Escape, restores focus, marks the field **Could not open** and never presses that element again on the page. Every decision appears under **Debug: dropdown button presses** in the side panel.
- **Eligibility questions use a dedicated matching rule.** Both bulk actions check that:
  - the answer comes from your saved answer for that exact sub-category, never from a similar question or a guess
  - the wording matches exactly one sub-category (right-to-work questions are split into four)
  - exactly one option fits, with at least 95% confidence and the right Yes/No polarity
  - the family is enabled and the scope matches, or you explicitly confirmed the entry in the strict list

  Demographic and disability questions are filled only if you saved an answer for them. Each filled field is then read back; a mismatch is cleared and marked red, and fields that cannot be cleared are listed at the top of the panel.
- **No AI.** No model requests are made. Any future AI drafting will never receive demographic, disability, health, criminal, credit or visa questions.

## Current support

| Area | Status |
| --- | --- |
| Greenhouse | Dedicated adapter, saved-page fixtures and Chromium checks with the real extension. Live sites can change. |
| React-Select dropdowns | Read and filled on any enabled site, including portalled menus, lazily loaded lists and search-as-you-type. Tested with the real react-select 5 library. |
| Workday | Dropdown buttons, prompts and Enter-to-search fields: read, filled and verified. Tested on a **recreated** page only, not yet against a live Workday site. |
| Oracle Recruiting Cloud | `cx-select` dropdowns (read-only, long lists, search) and Oracle JET selects: read, filled and verified. Tested on a **recreated** page only. Multi-selects and answer "pills" drawn as plain buttons are left for you. |
| Other HTTPS forms | Generic detection after per-site permission, including questions written as long paragraphs above a bare "Select One". |
| Lever, Ashby, Workable, SmartRecruiters, LinkedIn Easy Apply | No dedicated adapters or verified end-to-end support yet. |
| CV and file uploads | Manual. |
| AI drafting | Not implemented. No API key is needed. |
| Application submission | Always manual. |

Sensitive detection is rule based and can miss unfamiliar wording. Closed shadow roots, cross-origin frames without permission and unusual widgets may need manual completion. Always review the actual form before submitting.

## Privacy and permissions

The extension has **no backend, telemetry or analytics**. Profile, answers, knockout answers and optional stored keys live in `chrome.storage.local`, which is restricted to trusted extension contexts. Page content scripts receive only the answer requested for a fill; they cannot read the bank or keys.

**Filling a field shares its value with that website.** A site can observe input events or autosave before you press Submit. Local storage and exported JSON are not encrypted by this extension, and backups contain personal answers.

| Permission | Purpose |
| --- | --- |
| `downloads`, `alarms` | Write and reschedule daily local backups. |
| `storage` | Save your local profile, answers and settings. |
| `sidePanel` | Display the review panel. |
| `scripting` | Enable the content script on a site you approved. |
| `activeTab` | Temporarily identify the tab after you invoke the extension. |
| Four Greenhouse hosts | Detect forms automatically on Greenhouse's US and EU job-board hosts. |
| Optional HTTPS host access | Requested for one specific site when you choose **Enable on this site**. Nothing else is granted at install. |

The Greenhouse adapter may fetch the current job page once to recover dropdown definitions removed during hydration.

## Tests you can run

```sh
npm test                          # unit, regression and jsdom widget tests
npm run typecheck                 # strict TypeScript checks
npx playwright install chromium   # one-time browser install
npm run test:mv3                  # builds, then drives the real extension in Chromium
```

| Layer | What it covers |
| --- | --- |
| **Unit and regression** | Normalisation, matching, polarity, option mapping, company scope, limits, imports, migrations, write races and privacy filters. |
| **Dropdown widgets** | React-Select, Workday and Oracle widgets run inside jsdom: reading without selecting, focus restored, typeahead, scrolled lists, displayed value verified. |
| **Press guard** | Each press rule on both sides: question words allowed, real Submit/Next/footer buttons refused, a dropdown that never opens pressed exactly once. |
| **Strict mode** | Mixed right-to-work wordings in several employers' styles mapped to the right sub-category; ambiguous or unmatched wording left empty; mismatches cleared after re-reading. |
| **Chromium smoke** | Real service worker, options page and side panel on each fixture, including strict mode set up from the settings page, the press log, and checks that nothing is submitted and no footer button is clicked. |
| **Offline demos** | `npm run media` asserts every value in both recordings before writing them. |

Every smart-select test prints whether it ran on a **real snapshot** or a **recreation**, read from the fixture's header. The Workday, Oracle, paragraph-question and right-to-work fixtures in [`tests/fixtures/smart-select/`](tests/fixtures/smart-select/) are recreations today; a real saved page dropped in under the same name is picked up automatically.

The [GitHub Actions workflow](.github/workflows/ci.yml) runs type checking, the test suite and the Chromium smoke test on pushes and pull requests. Native toolbar interaction and the permission prompt are covered with API mocks; check them by hand before a release.

### Reproduce the animations and screenshots

Install **FFmpeg** on your PATH and Playwright Chromium, then run:

```sh
npm run media
```

This builds the extension, records both walkthroughs against [`demo-application.html`](tests/fixtures/demo-application.html) and [`demo-strict.html`](tests/fixtures/demo-strict.html), and writes `demo` and `strict` (GIF, MP4, captions) plus `panel.png`, `options.png`, `strict-confirm.png` and `knockout-answers.png` to `docs/media/`. It accepts no URLs and uses fictional data only. The MP4s have no audio; captions are supplied separately.

## How it works

```mermaid
flowchart LR
    Form["Application form"] --> Detect["Detect questions, help text and controls"]
    Detect --> Read["Read dropdown options<br>(press guard for buttons)"]
    Read --> Panel["Match and review in side panel"]
    Panel -->|"Fill / Fill all safe"| Fill["Fill and read back"]
    Panel -->|"Fill everything (strict)"| Confirm["Confirm knockout list"] --> Fill
    Fill --> Form
    Options["Profile, answers,<br>knockout answers"] --> Worker["Service worker"]
    Panel -->|"Save or learn wording"| Worker
    Worker <--> Bank[("Local storage")]
```

Detection combines a generic DOM scanner with an ATS adapter. Dropdown options are read by opening the menu as a mouse would, scrolling long lists, and closing it again with focus restored. Matching uses normalised wording, factual concepts and fuzzy scoring, with guards for negation, ambiguous answers and company scope. Saved answers are mapped onto the page's own options with synonyms and polarity checks. Native setters and input events support controlled forms, and every fill is verified against what the page shows.

All bank writes pass through a service-worker queue. Field-level patches preserve unrelated edits, conflicts keep the draft for review, and schema migration backs up older data first. See [the design notes](docs/DESIGN.md) for details.

<details>
<summary><b>Project structure and stack</b></summary>

```text
src/
  background/     service worker and serialized storage operations
  content/        detection adapters, dropdown reading, press guard, filling and verification
  shared/         matching, option mapping, knockout rules, schema, validation, privacy, storage
  sidepanel/      review, fill and strict-mode interface
  options/        profile, answers, knockout answers, settings and backup
  llm/            future drafting interface and context filters
tests/            unit, jsdom widget, browser smoke and HTML fixtures
scripts/          offline demo recorder
static/           manifest, HTML, CSS and extension icons
docs/             design notes, review results and demo media
```

TypeScript · Manifest V3 · esbuild · Vitest · jsdom · Playwright. React and react-select are used only in tests; the extension itself has no runtime dependencies or UI framework.

</details>

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| No fields appear | Open the application form, refresh after loading the extension, then select **Rescan**. |
| A site cannot be enabled | Click the extension icon on that tab first. Use an HTTPS page and accept the host permission. |
| An answer is skipped | Check the sensitivity, company, ambiguity, length or already-filled note on its card. |
| A dropdown shows **Could not open** | No list appeared within 500 ms, so it will not be pressed again on this page. Choose the value yourself. |
| A knockout question shows **Needs you** | Its wording matched no sub-category or several, no answer is saved for it, or no single option fits. Answer it yourself, or save an answer under **Knockout answers**. |
| A field is marked red | The page did not keep the chosen value. It was cleared if possible; fields listed at the top of the panel could not be cleared and need fixing by hand. |
| Saving reports a conflict | Keep your draft, compare it with the latest saved data, then reapply the change. |
| Browser tests cannot launch | Run `npx playwright install chromium`; on Linux CI, use `npx playwright install --with-deps chromium`. |
| Media recording cannot start | Check `ffmpeg -version` and install Playwright Chromium. |

## Roadmap

- [x] Greenhouse adapter and generic form detection
- [x] Profile, company-scoped answer bank and validated backups
- [x] Reviewed filling with regression and browser checks
- [x] Option mapping for native selects and radios
- [x] React-Select, Workday and Oracle Recruiting Cloud dropdowns
- [x] Fill everything (strict) with per-sub-category knockout answers
- [x] Reproducible offline animations
- [ ] Check Workday and Oracle against real saved pages
- [ ] Opt-in AI suggestions for choice fields, never for knockout questions
- [ ] Dedicated adapters for more application platforms
- [ ] Application tracker and CSV export

## Author and license

Built and maintained by **[AkoSuminoe](https://github.com/AkoSuminoe)**. Licensed under [MIT](LICENSE).
