// Browser E2E for the demo (headless chromium):
// SW registration -> /api/dicts -> parse -> cached second parse -> nbest -> 413.
// MECAB_E2E=site serves the site.sh build under /mecab-wasm/ — the exact
// GitHub Pages condition (sub-path SW scope, filtered index.json, root redirect).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw;

const REPO = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const SITE = process.env.MECAB_E2E === 'site';
const ROOT = SITE ? path.join(REPO, 'site') : REPO;
const BASE = SITE ? '/mecab-wasm' : '';
const DICT_COUNT = SITE ? 1 : 2;   // site/ index.json is filtered to ipadic
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css',
  '.def': 'text/plain', '.txt': 'text/plain', '.md': 'text/plain' };

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (BASE) {
    if (url === '/' || url === BASE) { res.writeHead(301, { Location: BASE + '/' }); res.end(); return; }
    if (url === BASE + '/') url = '/index.html';   // site/ root redirect page
    else if (url.startsWith(BASE + '/')) url = url.slice(BASE.length);
    else { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<!DOCTYPE html>404'); return; }
  }
  let p = path.normalize(path.join(ROOT, url));
  if (!p.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  if (p.endsWith('/demo') || p.endsWith('/demo/')) p = path.join(p, 'index.html');
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<!DOCTYPE html>404'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext();
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
const api404s = [];   // any /api/* that reaches the static server = SW not controlling the page
page.on('response', (r) => { if (r.status() === 404 && r.url().includes('/api/')) api404s.push(r.url()); });

try {
  if (SITE) {
    // site mode: hitting the deployment root must land on /demo/ (meta refresh)
    await page.goto(`${base}${BASE}/`, { waitUntil: 'load' });
    await page.waitForURL(/\/demo\/$/, { timeout: 10000 });
    console.log('ok - root URL redirects to /demo/');
  } else {
    await page.goto(`${base}/demo/`, { waitUntil: 'load' });
  }

  // SW registered + /api/dicts served (repo mode: ipadic + unidic-lite;
  // site mode: filtered to ipadic only — a 404 dictionary is never listed)
  await page.waitForFunction((n) => document.querySelector('#dic')?.options.length === n,
    DICT_COUNT, { timeout: 30000 });
  const dic = await page.textContent('#dic option');
  if (dic.trim() !== 'ipadic') throw new Error('dic list wrong: ' + dic);
  console.log(`ok - SW active, /api/dicts lists ${DICT_COUNT} dictionary/dictionaries, default ipadic`);

  // first parse (dictionary download + init: loopback, allow 3 min)
  await page.fill('#input', '東京で新しいアプリを作る');
  await page.click('#go');
  await page.waitForSelector('#results table tbody tr.surface', { timeout: 180000 });
  const first = await page.textContent('#results table tbody tr.surface td');
  if (first.trim() !== '東京') throw new Error('first cell: ' + first);
  const st1 = await page.textContent('#status');
  if (!/語・\d+ms/.test(st1)) throw new Error('status: ' + st1);
  console.log('ok - parse #1:', st1.trim());

  // second parse: no progress bar, fast
  const t0 = Date.now();
  await page.click('#go');
  await page.waitForFunction(() => {
    const t = document.querySelector('#status')?.textContent || '';
    return /語・\d+ms/.test(t);
  }, null, { timeout: 10000 });
  const ms2 = await page.evaluate(() => /・(\d+)ms/.exec(document.querySelector('#status').textContent)[1]);
  if (Date.now() - t0 > 5000 || Number(ms2) > 1000) throw new Error('cached parse slow: ' + ms2 + 'ms');
  console.log('ok - parse #2 (cached):', ms2 + 'ms');

  // expand-row detail (a11y: keyboard)
  await page.focus('#results table tbody tr.surface');
  await page.keyboard.press('Enter');
  const detail = await page.textContent('#results tr.detail td');
  if (!detail.includes('全フィールド')) throw new Error('detail row missing');
  console.log('ok - keyboard row expand works');

  // n-best
  await page.check('#nbest');
  await page.fill('#input', 'すもももももももものうち');
  await page.click('#go');
  await page.waitForSelector('#results .nbest h3', { timeout: 15000 });
  const nb = await page.locator('#results .nbest h3').count();
  if (nb < 2) throw new Error('nbest count: ' + nb);
  console.log('ok - nbest:', nb, 'candidates');

  // input over limit -> error message
  await page.uncheck('#nbest');
  await page.fill('#input', 'あ'.repeat(4000));
  await page.click('#go');
  await page.waitForSelector('#status .error', { timeout: 10000 });
  const err = await page.textContent('#status');
  if (!err.includes('10KB')) throw new Error('413 msg: ' + err);
  console.log('ok - 10KB limit error shown');

  // SW + dictionary come from Cache Storage after reload
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction((n) => document.querySelector('#dic')?.options.length === n,
    DICT_COUNT, { timeout: 15000 });
  await page.fill('#input', 'GitHubでmecab-wasmを検索する');
  await page.click('#go');
  await page.waitForSelector('#results table tbody tr.surface', { timeout: 60000 });
  console.log('ok - after reload, parse works from cache');

  // HARD reload (ignoreCache): the reloaded document is uncontrolled (no
  // controller, fetches would 404 on the static server); the demo must ask
  // the SW to re-claim it and the dictionary list must recover by itself.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.reload', { ignoreCache: true });
  await page.waitForLoadState('load');
  await page.waitForFunction((n) => document.querySelector('#dic')?.options.length === n,
    DICT_COUNT, { timeout: 15000 });
  console.log('ok - hard reload (ignoreCache): dict list recovers (SW re-claim)');

  if (api404s.length) throw new Error('api request bypassed the SW (uncontrolled page?): ' + api404s.join(', '));
  if (consoleErrors.length) {
    console.log('note - console errors:', consoleErrors.slice(0, 5));
  }
  console.log('BROWSER E2E OK');
} finally {
  await browser.close();
  server.close();
}
