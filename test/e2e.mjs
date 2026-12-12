// End-to-end test: serves the built site, drops files in a real Chrome,
// converts them and checks the results. Usage: node test/e2e.mjs [files...]
// Set CHROME to a Chrome/Chromium binary (default /usr/bin/google-chrome).
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node test/e2e.mjs file [file...]  (optionally file=target)'); process.exit(2); }
const BASE = process.env.BASE_URL || 'http://localhost:4173/';
const server = process.env.BASE_URL ? { kill() {} } : spawn('node_modules/.bin/vite', ['preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const outDir = path.resolve('test/out'); fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let failed = 0;
try {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  if (process.env.DEBUG) { const t0 = Date.now(); page.on('console', (m) => { const t = m.text(); if (/lok_document(Load|SaveAs)|Set SAL_LOG|Unipoll mode enabled/.test(t)) console.log(((Date.now() - t0) / 1000).toFixed(1), t.slice(0, 90)); }); page.context().on('requestfinished', (r) => { if (/soffice\.(wasm|data)$/.test(r.url())) console.log(((Date.now() - t0) / 1000).toFixed(1), 'FIN', r.url()); }); }
  await page.goto(BASE);
  await page.waitForFunction(() => crossOriginIsolated && navigator.serviceWorker.controller, null, { timeout: 30000 });
  console.log('isolated + service worker active');
  const specs = files.map((f) => { const [file, target] = f.split('='); return { file, target }; });
  await page.setInputFiles('#picker', specs.map((s) => s.file));
  const rows = page.locator('#queue .item');
  for (let i = 0; i < specs.length; i++) if (specs[i].target) await rows.nth(i).locator('select.target').selectOption(specs[i].target);
  const t0 = Date.now();
  await page.click('#convert');
  await page.waitForFunction(() => window.__fc.items().every((i) => !['queued', 'working'].includes(i.status)), null, { timeout: 15 * 60 * 1000, polling: 500 });
  console.log(`all finished in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (let i = 0; i < specs.length; i++) {
    const row = rows.nth(i);
    const status = await row.getAttribute('data-status');
    const detail = await row.locator('.status').textContent();
    let saved = '';
    if (status === 'done') {
      const [dl] = await Promise.all([page.waitForEvent('download'), row.locator('.download').click()]);
      saved = path.join(outDir, dl.suggestedFilename()); await dl.saveAs(saved);
      saved = `${saved} (${fs.statSync(saved).size} bytes)`;
    } else failed++;
    console.log(`${status.padEnd(6)} ${path.basename(specs[i].file)} -> ${specs[i].target || 'default'}: ${detail} ${saved}`);
  }
  if (process.env.COMBINE) {
    await page.click('#combine');
    await page.waitForFunction(() => window.__fc.items().filter((i) => i.combined).every((i) => i.status !== 'working'));
    console.log('combine:', await rows.last().locator('.status').textContent());
  }
  await page.screenshot({ path: path.join(outDir, 'screenshot.png'), fullPage: true });
} finally {
  await browser.close(); server.kill();
}
process.exit(failed ? 1 : 0);
