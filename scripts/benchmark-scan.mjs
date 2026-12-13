// Recreated large application. Run on both revisions with the same Chromium build.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
const bundle = await build({
  entryPoints: ['src/content/index.ts'], bundle: true, write: false,
  plugins: [{ name: 'count-scans', setup(build) {
    build.onLoad({ filter: /content[\\/]index\.ts$/ }, async ({path}) => ({
      loader: 'ts', contents: (await readFile(path, 'utf8'))
        .replace('const res = scanPage(', 'const started = performance.now(); const res = scanPage(')
        .replace('if (res.adapter', 'window.samples.push(performance.now() - started); if (res.adapter')
    }));
  }}]
});
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage();
  await page.setContent('<aside id="ticker"></aside><form>' + Array.from({length: 150}, (_, i) =>
    '<fieldset><legend>Question ' + i + '</legend><label><input type="radio" name="q' + i + '">Yes</label><label><input type="radio" name="q' + i + '">No</label></fieldset>').join('') + '</form>');
  await page.evaluate(() => {
    window.samples = [];
    window.chrome = {runtime: {onMessage: {addListener(fn) {window.message = fn;}}, async sendMessage(msg) {window.last = msg;}}};
  });
  await page.addScriptTag({content: bundle.outputFiles[0].text});
  const result = await page.evaluate(async () => {
    for (let i=0;i<31;i++) window.message({type:'scan'}, {}, () => {});
    const durations = window.samples.slice(-30).sort((a,b)=>a-b);
    const before = window.samples.length;
    for (let i=0;i<5;i++) {
      document.querySelector('#ticker').textContent = String(i);
      await new Promise(resolve=>setTimeout(resolve,550));
    }
    const rescans = window.samples.length-before;
    document.querySelector('form').insertAdjacentHTML('beforeend','<input aria-label="New field">');
    await new Promise(resolve=>setTimeout(resolve,700));
    if (window.last.fields.length!==151) throw new Error('Dynamic field missing');
    return {fields:150, samples:30, medianMs:durations[14], p95Ms:durations[28], rescans, menuOpens:window.last.presses.filter(p=>p.outcome==='opened').length};
  });
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
