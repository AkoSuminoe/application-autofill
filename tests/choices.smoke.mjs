// Recreation, all application URLs intercepted. No employer site or submission.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const ext = path.resolve('dist');
const ctx = await chromium.launchPersistentContext('', {
  channel:'chromium', headless:true, args:['--disable-extensions-except=' + ext,'--load-extension=' + ext],
});
try {
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  const origin = 'chrome-extension://' + new URL(worker.url()).hostname;
  const form = await ctx.newPage();
  const cdp = await ctx.newCDPSession(form);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'deny'});
  let version;
  cdp.on('ServiceWorker.workerVersionUpdated',({versions}) => {
    const active = versions.find(v => v.scriptURL === worker.url() && v.runningStatus === 'running');
    if (active) version = active.versionId;
  });
  await cdp.send('ServiceWorker.enable');
  const host = 'https://job-boards.greenhouse.io';
  await ctx.route('https://**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== host) return route.abort();
    const first = url.pathname.endsWith('/first');
    const country = url.pathname.endsWith('/different') ? 'CA' : 'GB';
    const question = first ? 'Will you now or in the future require visa sponsorship?' : 'Do you require sponsorship for employment?';
    return route.fulfill({contentType:'text/html',body:'<title>Recreated application</title><script type="application/ld+json">' +
      JSON.stringify({'@type':'JobPosting',jobLocation:{address:{addressCountry:country}}}) +
      '</script><form id="application-form"><label for="visa">' + question + '</label><select id="visa"><option value="">Select One</option><option>Yes</option><option>No</option></select>' +
      '<label for="shift">Preferred shift</label><select id="shift"><option value="">Select One</option><option>Morning</option><option>Evening</option></select></form>'});
  });
  await form.goto(host + '/recreated/first');
  await form.locator('#visa[data-aa-id]').waitFor();
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({url:'https://job-boards.greenhouse.io/*'}))[0].id);
  const panel = await ctx.newPage();
  await panel.goto(origin + '/sidepanel.html?tabId=' + tab);
  await panel.locator('.card').first().waitFor();
  await form.locator('#visa').press('ArrowDown');
  await panel.waitForFunction(async () => (await chrome.storage.local.get('bank')).bank?.scopedAnswers.some(r => r.scope === 'GB' && r.answer === 'Yes'));
  await form.locator('#shift').press('ArrowDown');
  await panel.getByRole('button',{name:'Remember choice'}).click();
  await panel.waitForFunction(async () => (await chrome.storage.local.get('bank')).bank.answers.some(a => a.source === 'page' && a.answer === 'Morning'));
  const snapshot = () => panel.evaluate(async () => {
    const data = await chrome.storage.local.get(['bank','pendingChoices']);
    return {answers:data.bank.scopedAnswers,pending:data.pendingChoices};
  });
  const before = await snapshot();
  await form.goto(host + '/recreated/second');
  const fill = panel.getByRole('button',{name:'Fill all safe (2)'});
  await fill.waitFor();
  assert.equal(await form.locator('#visa').inputValue(),'');
  assert.ok(version,'Observed running MV3 worker');
  // Stop the actual extension worker after the first DOM write.
  const stop = form.waitForEvent('console',m => m.text() === 'fixture-visa-change').then(() =>
    cdp.send('ServiceWorker.stopWorker',{versionId:version}));
  await form.locator('#visa').evaluate(el => el.addEventListener('change',()=>console.log('fixture-visa-change'),{once:true}));
  await fill.click();
  await stop;
  await panel.getByText(/Filled 2 of 2 fields/).waitFor();
  assert.equal(await form.locator('#visa').inputValue(),'Yes');
  assert.equal(await form.locator('#shift').inputValue(),'Morning');
  assert.deepEqual(await snapshot(),before,'Extension selections must not become new lessons');
  await form.locator('#visa').press('End');
  await panel.getByRole('button',{name:'Update saved answer'}).waitFor();
  await panel.getByRole('button',{name:'Undo',exact:true}).click();
  assert.equal(await form.locator('#visa').inputValue(),'No','Undo preserved manual correction');
  await form.goto(host + '/recreated/different');
  await panel.getByRole('button',{name:'Fill all safe (1)'}).click();
  await panel.getByText(/Filled 1 of 1 fields/).waitFor();
  assert.equal(await form.locator('#visa').inputValue(),'','UK answer isolated from Canada');
  console.log('Two-form choice learning, worker restart during bulk fill, correction and country isolation passed (recreation).');
} finally { await ctx.close(); }
