// Smart select end to end: real extension, local fixture with paragraphs above bare "Select One" dropdowns.
// Bulk fill must map saved answers onto the form's own options and leave every knockout question alone.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const extensionPath = path.resolve('dist');
const html = readFileSync(path.resolve('tests/fixtures/smart-select/lloyds-graduate.html'), 'utf8');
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
  await options.goto(`chrome-extension://${id}/options.html`);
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

  assert.deepEqual(errors, []);
  console.log('SMART SELECT PASS: paragraph questions, placeholders stripped, synonym/polarity option mapping, knockouts highlighted and never bulk-filled, no submit.');
} finally {
  await context.close();
}
