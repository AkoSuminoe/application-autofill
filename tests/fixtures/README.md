# Form fixtures

## Right-to-work classification corpus

`right-to-work-public.json` contains 114 distinct English-language prompts extracted from public employer application forms on Greenhouse and Lever. Each record retains its source URL and expected **question classification**. Required markers and tracking parameters are omitted. Pages were indexed or accessed on 12 December 2026. Forms may later close. The corpus stores question text only. A matched question still requires its own country, saved answer, eligible control and unique option mapping before it can be filled.

| Expected classifier result | Distinct public prompts |
| --- | ---: |
| Current authorisation | 33 |
| Long-term or without sponsorship | 32 |
| Sponsorship needed now or in the future | 34 |
| Three-year eligibility | 0 |
| Ambiguous or unsupported qualification | 14 |
| Unrelated question | 1 |

The three-year requirement remains a sourcing gap. Public graduate recruitment pages found in the search described programme length, visa duration or eligibility policy, without displaying the actual three-year application question. Those pages are excluded. The 30 authored three-year combinations in `tests/right-to-work-corpus.test.ts` exercise six phrasings and five duration expressions. They count as synthetic regression coverage only. Existing HTML recreations in `smart-select/` are also excluded from the public totals.

- `greenhouse-figma.html` and `greenhouse-monzo.html` are saved public job-form snapshots for detection regressions. They are not current vacancies or user applications. Embedded Remix data retains only the job title, company, description and question definitions used by the adapter. Runtime environment configuration, provider keys, telemetry settings and submission routing metadata are removed. Recruitment contact addresses are replaced with `example.com` addresses.
- `demo-application.html` is an authored fictional vacancy used by the media recorder. It contains no personal applicant details. The recorder imports a fictional profile into a fresh browser and fulfills the form URL locally, with other external HTTP(S) requests blocked.

When adding fixtures, remove applicant values, credentials, session identifiers, runtime configuration and unrelated scripts. Keep only the markup and question metadata needed for the regression. Do not capture a personal browser session or use an answer-bank export as a fixture.
