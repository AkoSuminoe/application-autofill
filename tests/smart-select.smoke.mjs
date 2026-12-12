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

  await panel.getByRole('button', { name: /^Fill all high-confidence/ }).click();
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
  await rsPanel.getByRole('button', { name: 'Fill all high-confidence (3)' }).waitFor({ timeout: 15000 });
  // The saved "UK" now shows as the form's own "United Kingdom": the portalled menu was read.
  await rsPanel.locator('.card').filter({ hasText: 'Preferred working location' }).getByText('United Kingdom').first().waitFor();
  assert.equal(await rsForm.evaluate(() => JSON.stringify(window.__values)), '{}', 'reading options selected nothing');
  // The panel updates while later dropdowns are still being read; wait for the last one to close.
  await rsForm.waitForFunction(() => !document.querySelector('[role="listbox"]'), null, { timeout: 10000 }).catch(async (e) => {
    console.error('Still open:', await rsForm.evaluate(() => [...document.querySelectorAll('[role="listbox"]')].map(l => l.outerHTML.slice(0, 300)).join('\n')));
    throw e;
  });
  assert.equal(await rsForm.evaluate(() => JSON.stringify(window.__values)), '{}', 'reading options selected nothing');

  await rsPanel.getByRole('button', { name: /^Fill all high-confidence/ }).click();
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
  await wdPanel.getByRole('button', { name: 'Fill all high-confidence (4)' }).waitFor({ timeout: 15000 }).catch(wdDump);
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
  await wdPanel.getByRole('button', { name: /^Fill all high-confidence/ }).click();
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

  assert.deepEqual(errors, []);
  console.log(`SMART SELECT PASS (${lloydsSource}): ` + 'paragraph questions, placeholders stripped, synonym/polarity option mapping, knockouts highlighted and never bulk-filled, no submit.');
  console.log('REACT-SELECT PASS (recreated fixture, real react-select 5): options read from a portalled menu and a lazy list without selecting, synonym mapping, async typeahead, displayed values verified, knockout skipped, no submit.');
  console.log(`WORKDAY PASS (${wdSource}): dropdown buttons pressed only under the press rules and logged, footer never touched, broken dropdown given up after 500 ms and never pressed again, prompt and Enter-search typeahead filled, displayed values verified, knockout skipped, no submit.`);
} finally {
  await context.close();
}
