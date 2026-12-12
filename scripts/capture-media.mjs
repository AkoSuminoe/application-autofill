// Capture the built extension against two bundled fictional forms. All HTTP(S) traffic
// is intercepted: the fixtures are fulfilled locally and every other request is blocked.
// Uses an isolated Chromium profile, never the user's browser or saved answer bank.
// npm run media (requires Playwright Chromium and ffmpeg on PATH).
//
// Produces in docs/media/:
//   demo.gif / demo.mp4 / demo.vtt        Fill all safe; a sensitive question reviewed on its own
//   strict.gif / strict.mp4 / strict.vtt  dropdowns read, Fill everything (strict) confirmed, re-read
//   panel.png, options.png, knockout-answers.png, strict-confirm.png
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (process.argv.length > 2) throw new Error('This recorder only uses the bundled offline fixtures; URL arguments are not accepted.');
execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
const pages = {
  'https://job-boards.greenhouse.io/autofill-demo/jobs/1': readFileSync('tests/fixtures/demo-application.html', 'utf8'),
  'https://job-boards.greenhouse.io/autofill-demo/jobs/2': readFileSync('tests/fixtures/demo-strict.html', 'utf8'),
};
const [jobUrl, strictUrl] = Object.keys(pages);
const out = path.resolve('docs/media');
const frames = mkdtempSync(path.join(tmpdir(), 'aa-frames-'));
mkdirSync(out, { recursive: true });

const answer = (id, question, text) => ({
  id, questions: [question], answer: text, kind: 'choice', tags: [], scope: { type: 'global' },
  createdAt: 1, updatedAt: 1, timesUsed: 0, lastUsedAt: null,
});
const demoBank = {
  app: 'application-autofill',
  bank: {
    schemaVersion: 2,
    profile: {
      firstName: 'Alex', lastName: 'Example', preferredName: 'Alex',
      email: 'alex@example.com', phone: '07700 900123',
      linkedin: '', github: '', website: 'https://portfolio.example',
      location: { city: 'London', country: 'United Kingdom', postcode: '' },
      university: 'Example University', degree: 'BSc Software Engineering',
      graduation: { month: 6, year: 2026 }, highSchool: '', visaStatus: '',
      needsSponsorship: 'no', salaryExpectation: '', startDate: '',
      languages: [{ name: 'English', level: 'native' }],
      skills: [{ name: 'TypeScript', level: 'advanced' }],
    },
    answers: [
      answer('demo-country', 'Country of residence', 'UK'),
      answer('demo-source', 'How did you hear about this role?', 'LinkedIn'),
    ],
    // Fictional knockout answers, one per sub-category, as saved on the options page.
    knockout: {
      authorised_to_work_now: { answer: 'Yes', updatedAt: 1 },
      needs_sponsorship_now_or_future: { answer: 'No', updatedAt: 1 },
      work_without_sponsorship_long_term: { answer: 'Yes', updatedAt: 1 },
      eligible_3_years_plus: { answer: 'Yes', updatedAt: 1 },
    },
  },
};

const ffmpeg = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { windowsHide: true });
const stamp = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(3).padStart(6, '0')}`;

/** Two-pane recording: the form on the left, the side panel on the right. Captions double as subtitles. */
function recorder(name, job, panel) {
  const list = [];
  return {
    async caption(step, title, text) {
      await job.evaluate(({ step, title, text }) => {
        document.querySelector('#demo-step').textContent = step;
        document.querySelector('#demo-title').textContent = title;
        document.querySelector('#demo-caption').textContent = text;
      }, { step, title, text });
    },
    async frame(seconds, subtitle) {
      const i = `${name}-${String(list.length).padStart(3, '0')}`;
      await job.screenshot({ path: path.join(frames, `${i}-a.png`) });
      await panel.screenshot({ path: path.join(frames, `${i}-b.png`) });
      list.push({ i, seconds, subtitle });
    },
    encode() {
      const concat = [];
      for (const { i, seconds } of list) {
        // Relative filenames keep machine paths out of the playlist.
        ffmpeg(['-i', path.join(frames, `${i}-a.png`), '-i', path.join(frames, `${i}-b.png`), '-filter_complex', 'hstack=inputs=2', '-frames:v', '1', path.join(frames, `${i}.png`)]);
        concat.push(`file '${i}.png'`, `duration ${seconds}`);
      }
      concat.push(`file '${list.at(-1).i}.png'`);
      const listFile = path.join(frames, `${name}.txt`);
      writeFileSync(listFile, concat.join('\n'));
      const source = ['-f', 'concat', '-safe', '1', '-i', listFile];
      const duration = String(list.reduce((total, f) => total + f.seconds, 0));
      ffmpeg([...source, '-t', duration, '-vf', 'fps=10,scale=1200:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', '-loop', '0', path.join(out, `${name}.gif`)]);
      ffmpeg([...source, '-t', duration, '-vf', 'fps=24,scale=1340:820', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-map_metadata', '-1', path.join(out, `${name}.mp4`)]);
      let t = 0;
      const cues = list.map(({ seconds, subtitle }) => { const cue = `${stamp(t)} --> ${stamp(t + seconds)}\n${subtitle}`; t += seconds; return cue; });
      writeFileSync(path.join(out, `${name}.vtt`), `WEBVTT\n\n${cues.join('\n\n')}\n`);
    },
  };
}

let context;
try {
  const ext = path.resolve('dist');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, deviceScaleFactor: 1, colorScheme: 'light',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  context.setDefaultTimeout(15000);
  let blockedWrites = 0;
  await context.route(/^https?:\/\//, route => {
    const request = route.request();
    if (!['GET', 'HEAD'].includes(request.method())) blockedWrites++;
    const body = request.method() === 'GET' ? pages[request.url()] : undefined;
    return body ? route.fulfill({ contentType: 'text/html', body }) : route.abort();
  });

  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).hostname;
  // The extension opens its options page on install; let that settle before navigating our own.
  await new Promise(r => setTimeout(r, 500));
  const options = await context.newPage();
  await options.setViewportSize({ width: 1100, height: 1000 });
  await options.goto(`chrome-extension://${id}/options.html`).catch(() => options.goto(`chrome-extension://${id}/options.html`));
  const imported = await options.evaluate(text => chrome.runtime.sendMessage({
    type: 'bankMutation', operation: { kind: 'import', text, mode: 'merge' },
  }), JSON.stringify(demoBank));
  assert.equal(imported?.ok, true, 'Fictional demo profile must import');
  await options.reload();
  await options.getByLabel('First name', { exact: true }).waitFor();
  assert.equal(await options.getByLabel('First name', { exact: true }).inputValue(), 'Alex');
  await options.screenshot({ path: path.join(out, 'options.png') });
  const knockout = options.locator('#knockout-section');
  await knockout.locator('[data-knockout="authorised_to_work_now"]').waitFor();
  assert.equal(await knockout.locator('[data-knockout="needs_sponsorship_now_or_future"]').inputValue(), 'No');
  // The section heading, explanation and the right-to-work group only.
  const clip = await options.evaluate(() => {
    const section = document.getElementById('knockout-section').getBoundingClientRect();
    const group = document.querySelector('#knockout-section .knockout-list').getBoundingClientRect();
    return { x: section.left, y: section.top + window.scrollY, width: section.width, height: group.bottom - section.top + 8 };
  });
  await options.screenshot({ path: path.join(out, 'knockout-answers.png'), fullPage: true, clip });
  await options.close();

  const openPanel = async (url, firstField) => {
    const job = await context.newPage();
    await job.setViewportSize({ width: 900, height: 820 });
    await job.goto(url);
    await job.locator(`${firstField}[data-aa-id]`).waitFor();
    const tabId = await worker.evaluate(async u => (await chrome.tabs.query({ url: u }))[0]?.id, url);
    assert.ok(Number.isInteger(tabId));
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 440, height: 820 });
    await panel.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
    return { job, panel };
  };

  // ---- Demo 1: Fill all safe, then review a sensitive question on its own ----
  {
    const { job, panel } = await openPanel(jobUrl, '#first');
    const rec = recorder('demo', job, panel);
    await panel.getByRole('button', { name: 'Fill all safe (5)', exact: true }).waitFor();
    await panel.screenshot({ path: path.join(out, 'panel.png'), fullPage: true });
    await rec.frame(3, 'The extension matches a fictional form against a local answer bank.');
    await panel.getByRole('button', { name: 'Fill all safe (5)', exact: true }).click();
    await panel.getByText(/Filled 5 of 5 fields/).waitFor();
    for (const [selector, expected] of [['#first', 'Alex'], ['#last', 'Example'], ['#email', 'alex@example.com'], ['#university', 'Example University'], ['#graduation', '2026']]) {
      assert.equal(await job.locator(selector).inputValue(), expected);
    }
    assert.equal(await job.locator('#sponsorship').inputValue(), '');
    await rec.caption('02', 'Five fields. One click.', 'Safe answers are filled; sponsorship stays empty.');
    await rec.frame(3.5, 'Fill all safe fills five fields in one click. Sponsorship stays empty.');
    const sponsorship = panel.locator('article.card').filter({ hasText: 'Will you require visa sponsorship?' });
    await sponsorship.scrollIntoViewIfNeeded();
    await rec.caption('03', 'Sensitive answers stay in your hands.', 'Check the flagged answer, then choose Fill for this question.');
    await rec.frame(3, 'Review the flagged sponsorship answer and fill it individually.');
    await sponsorship.getByRole('button', { name: 'Fill', exact: true }).click();
    await sponsorship.locator('p.ok').waitFor();
    assert.equal(await job.locator('#sponsorship').inputValue(), 'No');
    await rec.caption('04', 'Ready for your final review.', 'The form is filled. The application has not been submitted.');
    await rec.frame(4, 'The form is ready for final review. Nothing has been submitted.');
    assert.equal(await job.locator('body').getAttribute('data-submitted'), null);
    rec.encode();
    await panel.close(); await job.close();
  }

  // ---- Demo 2: dropdowns, then Fill everything (strict) with a confirmation list ----
  {
    const { job, panel } = await openPanel(strictUrl, '#country');
    const rec = recorder('strict', job, panel);
    // Waits until the custom dropdown's options have been read (the button is disabled meanwhile).
    await panel.getByRole('button', { name: 'Fill all safe (2)', exact: true }).waitFor();
    assert.equal(await job.locator('#country').inputValue(), '', 'reading options selected nothing');
    await rec.frame(3.5, 'Options are read from each dropdown, including custom ones, without selecting anything.');
    await panel.getByRole('button', { name: 'Fill everything (strict)' }).click();
    const confirm = panel.locator('.strict-confirm');
    await confirm.waitFor();
    assert.equal(await confirm.locator('.strict-row').count(), 3);
    assert.equal(await confirm.locator('.strict-row.needs-you').count(), 1);
    await confirm.screenshot({ path: path.join(out, 'strict-confirm.png') });
    await rec.caption('02', 'Confirm every knockout answer.', 'Each one comes from your saved answer for that exact sub-category.');
    await rec.frame(4.5, 'Strict mode lists each knockout question with the option, sub-category and confidence. Untick any row.');
    await confirm.getByRole('button', { name: /^Confirm and fill \(2 knockout \+ 2 safe\)/ }).click();
    await panel.getByText(/Strict fill: 2 safe and 2 knockout fields filled\. 1 need you\./).waitFor({ timeout: 30000 });
    assert.deepEqual(await job.evaluate(() => ({
      country: document.getElementById('country').value,
      source: document.getElementById('source').value,
      authorised: document.querySelector('input[name="authorised"]:checked')?.value ?? '',
      sponsorship: document.getElementById('sponsorship').value,
      combined: document.getElementById('combined').value,
    })), { country: 'United Kingdom', source: 'LinkedIn', authorised: 'Yes', sponsorship: 'No', combined: '' });
    assert.equal(await panel.locator('.card.mismatch').count(), 0);
    await rec.caption('03', 'Filled, then read back.', 'UK became United Kingdom. Every value was checked on the page.');
    await rec.frame(3.5, 'Four fields are filled and read back from the page. UK maps to United Kingdom.');
    const left = panel.locator('article.card').filter({ hasText: 'at least 3 years without sponsorship' });
    await left.scrollIntoViewIfNeeded();
    await left.getByText('Needs you').first().waitFor();
    await rec.caption('04', 'Unclear wording is left for you.', 'Two sub-categories match this question, so it stays empty. Nothing is submitted.');
    await rec.frame(4.5, 'A question matching two sub-categories is left empty and marked Needs you. Nothing is submitted.');
    assert.equal(await job.locator('body').getAttribute('data-submitted'), null);
    rec.encode();
  }

  assert.equal(blockedWrites, 0, 'The extension must never attempt a network write');
  console.log('MEDIA PASS: demo (5 safe fields, sensitive one reviewed individually) and strict (2 safe + 2 knockout filled and verified, 1 ambiguous left for you); no submission or network writes.');
  console.log('Created docs/media/{demo,strict}.{gif,mp4,vtt}, panel.png, options.png, knockout-answers.png, strict-confirm.png using fictional data only.');
} finally {
  await context?.close();
  // Only the exact directory created by mkdtemp above is removed.
  const tempRoot = path.resolve(tmpdir());
  if (path.dirname(path.resolve(frames)) !== tempRoot || !path.basename(frames).startsWith('aa-frames-')) throw new Error('Unexpected temporary directory');
  rmSync(frames, { recursive: true, force: true });
}
