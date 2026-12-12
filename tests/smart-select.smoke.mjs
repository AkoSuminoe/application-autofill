// Smart select end to end: real extension, local fixture with paragraphs above bare "Select One" dropdowns.
// Bulk fill must map saved answers onto the form's own options and leave every knockout question alone.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const extensionPath = path.resolve('dist');
const html = readFileSync(path.resolve('tests/fixtures/smart-select/lloyds-graduate.html'), 'utf8');
// "real snapshot" unless the fixture's header comment says it was recreated.
const lloydsSource = /Recreat/i.test(html.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreated fixture' : 'real snapshot';
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
});
context.setDefaultTimeout(10000);
const errors = [];
context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).hostname;

  const options = await context.newPage();
  // On install the extension opens its options page itself, which can take over this navigation; retry once.
  await options.goto(`chrome-extension://${id}/options.html`).catch(e => {
    if (!/interrupted by another navigation/.test(e.message)) throw e;
    return options.goto(`chrome-extension://${id}/options.html`);
  });
  await options.getByRole('button', { name: 'Save profile', exact: true }).waitFor();
  await options.evaluate(async () => {
    const now = Date.now();
    const add = async (id, question, answer) => {
      const result = await chrome.runtime.sendMessage({ type: 'bankMutation', operation: { kind: 'addAnswer', entry: {
        id, questions: [question], answer, kind: 'choice', tags: [], scope: { type: 'global' },
        createdAt: now, updatedAt: now, timesUsed: 0, lastUsedAt: null,
      } } });
      if (!result.ok) throw new Error(result.error);
    };
    await add('country', 'Country of residence', 'United Kingdom');
    await add('studying', 'Are you currently studying towards a degree?', 'Yes');
    // Knockouts with saved answers: shown for review, never bulk-filled.
    await add('rtw', 'Do you currently have the unrestricted right to work in the UK?', 'Yes');
    await add('criminal', 'Do you have any unspent criminal convictions?', 'No');
  });

  await context.route('https://job-boards.greenhouse.io/smart-select/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  const form = await context.newPage();
  await form.goto('https://job-boards.greenhouse.io/smart-select/apply');
  await form.locator('#q_10450[data-aa-id]').waitFor();
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://job-boards.greenhouse.io/smart-select/*' }))[0].id);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await panel.locator('.card').first().waitFor();
  const cardText = await panel.locator('#app').innerText();
  for (const q of [
    'Do you currently have the unrestricted right to work in the UK?',
    'Have you already applied to one of our programmes this campaign?',
    'Do you have any CCJs, defaults or bankruptcies registered against you?',
    'Would you like to apply under the Disability Confident Scheme?',
  ]) assert.ok(cardText.includes(q), `panel shows "${q}"`);
  assert.ok(!cardText.includes('Select One'), 'placeholders never shown as questions or options');
  assert.equal(await panel.locator('.card.sensitive').count(), 8, 'every knockout card is highlighted');

  await panel.getByRole('button', { name: /^Fill all safe/ }).click();
  await panel.getByText(/Filled 2 of 2 fields/).waitFor();
  const selected = id => form.locator(`#${id}`).evaluate(el => el.selectedOptions[0]?.text ?? '');
  assert.equal(await selected('q_10450'), 'UK');
  assert.equal(await selected('q_10444'), 'Yes – I am currently enrolled');
  for (const knockout of ['q_10441', 'q_10442', 'q_10443', 'q_10445', 'q_10446', 'q_10447', 'q_10449']) {
    assert.equal(await form.locator(`#${knockout}`).inputValue(), '', `${knockout} left for review`);
  }
  assert.equal(await form.locator('input[name="q_10448"]:checked').count(), 0);
  assert.equal(new URL(form.url()).pathname, '/smart-select/apply', 'never navigated or submitted');
  await panel.close();

  // ---- React-Select (real library) — fixture: RECREATION ----
  const bundle = await esbuild.build({
    entryPoints: [path.resolve('tests/fixtures/smart-select/react-select-form.tsx')],
    bundle: true, write: false, format: 'iife', jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const rsHtml = `<!doctype html><html><head><meta charset="utf-8"><title>React-Select form</title></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  await options.evaluate(async () => {
    const now = Date.now();
    for (const [id, question, answer] of [
      ['rs-country', 'Preferred working location', 'UK'],
      ['rs-school', 'Which university do you attend?', 'University of Leeds'],
      ['rs-office', 'Preferred office', 'Office 042'],
      ['rs-sponsor', 'Will you now or in the future require sponsorship to work in the UK?', 'No'],
    ]) {
      const result = await chrome.runtime.sendMessage({ type: 'bankMutation', operation: { kind: 'addAnswer', entry: {
        id, questions: [question], answer, kind: 'choice', tags: [], scope: { type: 'global' }, createdAt: now, updatedAt: now, timesUsed: 0, lastUsedAt: null,
      } } });
      if (!result.ok) throw new Error(result.error);
    }
  });
  await context.route('https://job-boards.greenhouse.io/react-select/**', route => route.fulfill({ contentType: 'text/html', body: rsHtml }));
  const rsForm = await context.newPage();
  await rsForm.goto('https://job-boards.greenhouse.io/react-select/apply');
  await rsForm.locator('#root [role="combobox"][data-aa-id]').first().waitFor();
  const rsTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://job-boards.greenhouse.io/react-select/*' }))[0].id);
  const rsPanel = await context.newPage();
  await rsPanel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${rsTab}`);
  // Opening the panel lets the page read each dropdown's options once; bulk fill waits until it has.
  await rsPanel.getByRole('button', { name: 'Reading dropdown options…' }).waitFor();
  await rsPanel.getByRole('button', { name: 'Fill all safe (3)' }).waitFor({ timeout: 15000 });
  // The saved "UK" now shows as the form's own "United Kingdom": the portalled menu was read.
  await rsPanel.locator('.card').filter({ hasText: 'Preferred working location' }).getByText('United Kingdom').first().waitFor();
  assert.equal(await rsForm.evaluate(() => JSON.stringify(window.__values)), '{}', 'reading options selected nothing');
  // The panel updates while later dropdowns are still being read; wait for the last one to close.
  await rsForm.waitForFunction(() => !document.querySelector('[role="listbox"]'), null, { timeout: 10000 }).catch(async (e) => {
    console.error('Still open:', await rsForm.evaluate(() => [...document.querySelectorAll('[role="listbox"]')].map(l => l.outerHTML.slice(0, 300)).join('\n')));
    throw e;
  });
  assert.equal(await rsForm.evaluate(() => JSON.stringify(window.__values)), '{}', 'reading options selected nothing');

  await rsPanel.getByRole('button', { name: /^Fill all safe/ }).click();
  await rsPanel.getByText(/Filled 3 of 3 fields/).waitFor({ timeout: 20000 }).catch(async (e) => {
    console.error("NOTICE:", await rsPanel.locator(".notice").allInnerTexts(), "VALUES:", await rsForm.evaluate(() => JSON.stringify(window.__values)));
    for (const c of await rsPanel.locator(".card").all()) console.error("CARD:", (await c.innerText()).split(/\s+/).join(" ").slice(0, 400));
    throw e;
  });
  assert.deepEqual(await rsForm.evaluate(() => window.__values), {
    country: 'United Kingdom',
    school: 'University of Leeds',
    office: 'Office 042',
  });
  for (const shown of ['United Kingdom', 'University of Leeds', 'Office 042']) {
    assert.equal(await rsForm.locator('[class*="singleValue"], [class*="single-value"]').filter({ hasText: shown }).count(), 1, `page shows ${shown}`);
  }
  assert.equal(await rsForm.evaluate(() => window.__values.sponsor), undefined, 'knockout left for review');
  assert.equal(await rsForm.evaluate(() => window.__submitted), undefined, 'never submitted');
  await rsPanel.close();

  // ---- Workday — fixture provenance read from its header ----
  const wdHtml = readFileSync(path.resolve('tests/fixtures/smart-select/workday.html'), 'utf8');
  const wdSource = /Recreat/i.test(wdHtml.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreated fixture' : 'real snapshot';
  await options.evaluate(async () => {
    const now = Date.now();
    for (const [id, question, answer] of [
      ['wd-edu', 'What is the highest level of education you have completed?', "Bachelor's degree"],
      ['wd-office', 'Which office would you prefer?', 'Leeds'],
      ['wd-source', 'How did you hear about us?', 'LinkedIn'],
      ['wd-school', 'School or University', 'University of Leeds'],
      ['wd-auth', 'Are you legally authorized to work in the country in which this job is located?', 'Yes'],
      ['wd-start', 'When could you start?', 'Immediately'],
    ]) {
      const result = await chrome.runtime.sendMessage({ type: 'bankMutation', operation: { kind: 'addAnswer', entry: {
        id, questions: [question], answer, kind: 'choice', tags: [], scope: { type: 'global' }, createdAt: now, updatedAt: now, timesUsed: 0, lastUsedAt: null,
      } } });
      if (!result.ok) throw new Error(result.error);
    }
  });
  await context.route('https://job-boards.greenhouse.io/workday/**', route => route.fulfill({ contentType: 'text/html', body: wdHtml }));
  const wdForm = await context.newPage();
  await wdForm.goto('https://job-boards.greenhouse.io/workday/apply');
  await wdForm.locator('#input-q6[data-aa-id]').waitFor();
  // Count presses on the dropdown that never opens, and on anything in the footer.
  await wdForm.evaluate(() => {
    window.__q6 = 0;
    document.getElementById('input-q6').addEventListener('click', () => window.__q6++);
  });
  const wdTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://job-boards.greenhouse.io/workday/*' }))[0].id);
  const wdPanel = await context.newPage();
  await wdPanel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${wdTab}`);
  const wdDump = async (e) => {
    console.error('NOTICE:', await wdPanel.locator('.notice').allInnerTexts(), 'WD:', await wdForm.evaluate(() => JSON.stringify({ ...window.__wd, q6: window.__q6 })));
    for (const c of await wdPanel.locator('.card').all()) console.error('CARD:', (await c.innerText()).split(/\s+/).join(' ').slice(0, 300));
    console.error('LOG:', (await wdPanel.locator('.press-log').innerText()).split(/\s+/).join(' ').slice(0, 1500));
    throw e;
  };
  await wdPanel.getByRole('button', { name: 'Fill all safe (4)' }).waitFor({ timeout: 15000 }).catch(wdDump);
  await wdForm.waitForFunction(() => !document.querySelector('[role="listbox"]'), null, { timeout: 10000 });
  assert.deepEqual(await wdForm.evaluate(() => window.__wd.selections), {}, 'reading options selected nothing');
  assert.equal(await wdForm.evaluate(() => window.__q6), 1, 'the broken dropdown was pressed once');
  await wdPanel.locator('.card').filter({ hasText: 'When could you start?' }).getByText('Could not open').waitFor();
  // Audit trail: every press with its reason; the footer language button was refused, never pressed.
  await wdPanel.locator('.press-log summary').click();
  const log = (await wdPanel.locator('.press-log').innerText()).split(/\s+/).join(' ');
  assert.match(log, /Pressed: "Select One" → opened .*Field: What is the highest level of education you have completed\? .*Allowed because: aria-haspopup="listbox"; type="button"/);
  assert.match(log, /Pressed: "Select One" → opened .*Field: Which office would you prefer\? .*Allowed because: Workday data-automation-id="selectWidget"/);
  assert.match(log, /Pressed: "Select One" → could not open .*Field: When could you start\?/);
  assert.doesNotMatch(log, /English/, 'the unlabelled footer language button is not a field, so it is never considered');

  await wdPanel.getByRole('button', { name: 'Rescan' }).click();
  await wdPanel.getByRole('button', { name: /^Fill all safe/ }).click();
  await wdPanel.getByText(/Filled 4 of 4 fields/).waitFor({ timeout: 20000 }).catch(wdDump);
  assert.deepEqual(await wdForm.evaluate(() => window.__wd.selections), {
    'input-q2': "Bachelor's Degree",
    'input-q5': 'Leeds',
    'input-source': 'LinkedIn',
    'input-school': 'University of Leeds',
  });
  assert.equal(await wdForm.locator('#input-q2').innerText(), "Bachelor's Degree", 'button shows the choice');
  assert.equal(await wdForm.locator('#input-q1').innerText(), 'Select One', 'knockout left for review');
  assert.equal(await wdForm.evaluate(() => window.__q6), 1, 'never pressed again, even after Rescan and Fill all');
  assert.deepEqual(await wdForm.evaluate(() => window.__wd.footerClicks), [], 'footer never clicked');
  assert.equal(new URL(wdForm.url()).pathname, '/workday/apply', 'never navigated or submitted');
  await wdPanel.close();

  // ---- Fill everything (strict) on mixed right-to-work wordings ----
  const rtwHtml = readFileSync(path.resolve('tests/fixtures/smart-select/right-to-work-mixed.html'), 'utf8');
  const rtwSource = /Recreat/i.test(rtwHtml.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreated fixture' : 'real snapshot';
  // Knockout answers are set on the settings page, one per sub-category.
  await options.reload();
  for (const [key, answer] of [['authorised_to_work_now', 'Yes'], ['work_without_sponsorship_long_term', 'No'], ['needs_sponsorship_now_or_future', 'Yes'], ['eligible_3_years_plus', 'No']]) {
    const row = options.locator('.knockout-row').filter({ has: options.locator(`[data-knockout="${key}"]`) });
    await row.locator('select').selectOption(answer);
    await row.getByText('Saved').waitFor();
  }
  await context.route('https://job-boards.greenhouse.io/rtw/**', route => route.fulfill({ contentType: 'text/html', body: rtwHtml }));
  const rtwForm = await context.newPage();
  await rtwForm.goto('https://job-boards.greenhouse.io/rtw/apply');
  await rtwForm.locator('#x4[data-aa-id]').waitFor();
  const rtwTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://job-boards.greenhouse.io/rtw/*' }))[0].id);
  const rtwPanel = await context.newPage();
  await rtwPanel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${rtwTab}`);
  await rtwPanel.getByRole('button', { name: 'Fill everything (strict)' }).click();
  const confirm = rtwPanel.locator('.strict-confirm');
  await confirm.waitFor();
  assert.equal(await confirm.locator('.strict-row').count(), 14, 'every knockout question is listed');
  assert.equal(await confirm.locator('.strict-row.needs-you').count(), 4, 'ambiguous wording, no sub-category, two Yes options: needs you');
  const dv = (await confirm.locator('.strict-row').filter({ hasText: 'Do you require a visa to work in the UK?' }).innerText()).split(/\s+/).join(' ');
  assert.match(dv, /→ Yes, I require a visa .*Needs sponsorship now or in future \(needs_sponsorship_now_or_future\) · 95% confidence/);
  // The answer bank holds "No" for a similar sponsorship question; strict mode must use the saved knockout answer instead.
  assert.match((await confirm.locator('.strict-row').filter({ hasText: 'at any time in the future, require sponsorship' }).innerText()), /→ Yes/);
  await confirm.locator('.strict-row').filter({ hasText: 'Will you require the company to sponsor your work visa' }).getByRole('checkbox').uncheck();
  await confirm.getByRole('button', { name: /^Confirm and fill \(9 knockout/ }).click();
  await rtwPanel.getByText(/Strict fill: \d+ safe and 9 knockout fields filled\. 5 need you\./).waitFor({ timeout: 20000 }).catch(async (e) => {
    console.error('NOTICE:', await rtwPanel.locator('.notice').allInnerTexts());
    for (const c of await rtwPanel.locator('.card').all()) console.error('CARD:', (await c.innerText()).split(/\s+/).join(' ').slice(0, 300));
    throw e;
  });
  const values = await rtwForm.evaluate(() => {
    const v = (id) => document.getElementById(id).value;
    const r = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value ?? '';
    return { l1: v('l1'), l2: v('l2'), a1: r('a1'), a2: r('a2'), d1: v('d1'), d2: v('d2'), s1: r('s1'), s2: r('s2'), g1: v('g1'), g2: v('g2'), x1: r('x1'), x2: v('x2'), x3: r('x3'), x4: v('x4') };
  });
  assert.deepEqual(values, {
    l1: 'No', l2: 'No', a1: 'Y', a2: 'Y', d1: 'Yes, I require a visa', d2: 'No', s1: 'yes', s2: '', g1: 'No',
    g2: '', x1: '', x2: '', x3: '', x4: 'Yes',
  });
  assert.equal(await rtwPanel.locator('.card .badge', { hasText: 'Needs you' }).count(), 5, 'unfilled knockouts are marked "Needs you"');
  assert.equal(await rtwPanel.locator('.card.mismatch').count(), 0, 'every filled field shows exactly the chosen option');
  assert.equal(await rtwForm.evaluate(() => window.__submitted), undefined, 'never submitted');
  assert.equal(new URL(rtwForm.url()).pathname, '/rtw/apply');

  // ---- Oracle Recruiting Cloud — fixture provenance read from its header ----
  const ocHtml = readFileSync(path.resolve('tests/fixtures/smart-select/oracle-cloud.html'), 'utf8');
  const ocSource = /Recreat/i.test(ocHtml.match(/^\s*<!DOCTYPE html>\s*<!--([\s\S]*?)-->/i)?.[1] ?? '') ? 'recreated fixture' : 'real snapshot';
  await options.evaluate(async () => {
    const now = Date.now();
    for (const [id, question, answer] of [
      ['oc-edu', 'Highest level of education completed', "Bachelor's degree"],
      ['oc-country', 'Country of residence', 'UK'],
      ['oc-location', 'Preferred work location', 'Leeds'],
      ['oc-notice', 'What is your notice period?', 'Immediately'],
      ['oc-source', 'How did you hear about this position?', 'LinkedIn'],
    ]) {
      const result = await chrome.runtime.sendMessage({ type: 'bankMutation', operation: { kind: 'addAnswer', entry: {
        id, questions: [question], answer, kind: 'choice', tags: [], scope: { type: 'global' }, createdAt: now, updatedAt: now, timesUsed: 0, lastUsedAt: null,
      } } });
      if (!result.ok) throw new Error(result.error);
    }
  });
  await context.route('https://job-boards.greenhouse.io/oracle/**', route => route.fulfill({ contentType: 'text/html', body: ocHtml }));
  const ocForm = await context.newPage();
  await ocForm.goto('https://job-boards.greenhouse.io/oracle/apply');
  await ocForm.locator('#oc1[data-aa-id]').waitFor();
  const ocTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://job-boards.greenhouse.io/oracle/*' }))[0].id);
  const ocPanel = await context.newPage();
  await ocPanel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${ocTab}`);
  const ocDump = async (e) => {
    console.error('NOTICE:', await ocPanel.locator('.notice').allInnerTexts(), 'OC:', await ocForm.evaluate(() => JSON.stringify(window.__oc)));
    for (const c of await ocPanel.locator('.card').all()) console.error('CARD:', (await c.innerText()).split(/\s+/).join(' ').slice(0, 300));
    throw e;
  };
  await ocPanel.getByRole('button', { name: /^Fill all safe \(\d+\)$/ }).waitFor({ timeout: 15000 }).catch(ocDump);
  await ocForm.waitForFunction(() => [...document.querySelectorAll('[role="listbox"]')].every((l) => l.hidden), null, { timeout: 10000 });
  assert.deepEqual(await ocForm.evaluate(() => window.__oc.selections), {}, 'reading options selected nothing');
  await ocPanel.getByRole('button', { name: /^Fill all safe/ }).click();
  await ocPanel.getByText(/Filled \d+ of \d+ fields/).waitFor({ timeout: 30000 }).catch(ocDump);
  const ocSelections = await ocForm.evaluate(() => window.__oc.selections);
  assert.deepEqual(ocSelections, { oc1: "Bachelor's Degree", oc2: 'United Kingdom', oc3: 'University of Leeds', oc4: 'Leeds', oc6: 'Immediately' }, 'every safe dropdown filled');
  for (const [sel, shown] of [['#oc1', "Bachelor's Degree"], ['#oc2', 'United Kingdom'], ['#oc3', 'University of Leeds'], ['#oc4-input', 'Leeds']]) {
    assert.equal(await ocForm.locator(sel).inputValue(), shown, `page shows ${shown}`);
  }
  assert.equal(await ocForm.locator('#oc6').innerText(), 'Immediately');
  assert.equal(await ocForm.locator('input[name="oc7"]:checked').count(), 0, 'knockout left for review by Fill all safe');
  assert.match(await ocPanel.locator('.card').filter({ hasText: 'How did you hear about this position?' }).innerText(), /did not open|Could not open|not open/i);
  await ocPanel.locator('.press-log summary').click();
  assert.match((await ocPanel.locator('.press-log').innerText()).split(/\s+/).join(' '), /Pressed: "Select an Option" → opened .*Field: What is your notice period\? .*Allowed because: aria-haspopup="listbox"/);
  // Strict mode fills the visa knockout from the saved sub-category answer, after confirmation.
  await ocPanel.getByRole('button', { name: 'Fill everything (strict)' }).click();
  const ocConfirm = ocPanel.locator('.strict-confirm');
  await ocConfirm.waitFor();
  assert.match((await ocConfirm.locator('.strict-row').filter({ hasText: 'require visa sponsorship' }).innerText()).split(/\s+/).join(' '), /→ Yes .*needs_sponsorship_now_or_future/);
  await ocConfirm.getByRole('button', { name: /^Confirm and fill \(1 knockout/ }).click();
  await ocPanel.getByText(/Strict fill: \d+ safe and 1 knockout fields filled/).waitFor({ timeout: 30000 }).catch(ocDump);
  assert.equal(await ocForm.locator('input[name="oc7"]:checked').getAttribute('value'), 'Y');
  assert.equal(await ocPanel.locator('.card.mismatch').count(), 0, 'every filled field shows exactly the chosen option');
  assert.deepEqual(await ocForm.evaluate(() => ({ footer: window.__oc.footerClicks, submitted: window.__oc.submitted })), { footer: [], submitted: false }, 'Back/Next/Submit never clicked');
  assert.equal(new URL(ocForm.url()).pathname, '/oracle/apply', 'never navigated or submitted');
  await ocPanel.close();

  assert.deepEqual(errors, []);
  console.log(`SMART SELECT PASS (${lloydsSource}): ` + 'paragraph questions, placeholders stripped, synonym/polarity option mapping, knockouts highlighted and never bulk-filled, no submit.');
  console.log('REACT-SELECT PASS (recreated fixture, real react-select 5): options read from a portalled menu and a lazy list without selecting, synonym mapping, async typeahead, displayed values verified, knockout skipped, no submit.');
  console.log(`STRICT PASS (${rtwSource}): knockout answers set on the settings page, 14 mixed right-to-work wordings listed for confirmation, 10 mapped to the right sub-category and option, 4 ambiguous left as "needs you", an unticked row left empty, saved answer-bank reuse ignored, values re-read and verified, no submit.`);
  console.log(`ORACLE PASS (${ocSource}): read-only cx-select, long scrolled list, Loading... search typeahead and JET popup-layer select read without selecting, filled and displayed values verified; listbox button pressed only through the press guard and logged; broken dropdown left alone; visa knockout filled only by strict mode from the saved sub-category answer; footer never clicked, no submit.`);
  console.log(`WORKDAY PASS (${wdSource}): dropdown buttons pressed only under the press rules and logged, footer never touched, broken dropdown given up after 500 ms and never pressed again, prompt and Enter-search typeahead filled, displayed values verified, knockout skipped, no submit.`);
} finally {
  await context.close();
}
