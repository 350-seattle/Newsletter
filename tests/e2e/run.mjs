// Browser acceptance checks for the Newsletter Builder.
//
//   cd tests/e2e
//   npm install          (once; dev-only tools)
//   node run.mjs
//
// Uses the Chrome already installed on this computer (set CHROME_PATH to
// override). Starts its own local web server and fakes the Apps Script
// web app, so nothing leaves this computer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { snapshot, navigation } from 'lighthouse';
import { createRequire } from 'node:module';
const requireCjs = createRequire(import.meta.url);
const SetupFake = requireCjs('../../setup-fake.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = path.join(here, 'output');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].find((p) => fs.existsSync(p));

const FAKE_SCRIPT = 'https://script.google.com/macros/s/TEST-DEPLOYMENT/exec';
// Fake Google sign-in, served by the test server (see /__fake-google-auth).
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const fakeAuth = { email: 'volunteer@350seattle.org', hd: '350seattle.org', issued: [] };
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const results = [];
const sheetResult = { ok: true, withUrl: null };
function record(n, name, pass, detail) {
  results.push({ n, name, pass, detail });
  process.stdout.write(`${pass ? 'PASS' : 'FAIL'}  ${n}. ${name}${detail ? ' :: ' + detail : ''}\n`);
}

// ---------------------------------------------------------------- server
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  if (url.pathname === '/__fake-google-auth') {
    // Stands in for accounts.google.com: sends an ID token back to the
    // builder's callback page, the way Google does.
    const q = url.searchParams;
    const redirect = q.get('redirect_uri') || '';
    if (!redirect.startsWith(ORIGIN + '/') || q.get('response_type') !== 'id_token') { res.writeHead(400); res.end('bad request'); return; }
    const claims = { iss: 'https://accounts.google.com', aud: q.get('client_id'), sub: '1234567890', email: fakeAuth.email,
      email_verified: true, given_name: 'Robin', name: 'Robin Volunteer', nonce: q.get('nonce'),
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
    if (fakeAuth.hd) claims.hd = fakeAuth.hd;
    const idToken = b64url({ alg: 'RS256', typ: 'JWT' }) + '.' + b64url(claims) + '.fake-signature-' + Math.random().toString(36).slice(2);
    fakeAuth.issued.push(idToken);
    const hash = new URLSearchParams({ id_token: idToken, state: q.get('state') || '', authuser: '0' }).toString();
    res.writeHead(302, { Location: redirect + '#' + hash, 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (url.pathname.startsWith('/__e2e/')) file = path.join(out, url.pathname.slice(7));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://localhost:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-first-run', '--no-default-browser-check', '--disable-features=Translate']
});

// --------------------------------------------------------------- helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage({ width = 1280, height = 900, mock = null, downloads = null, notSetUp = false } = {}) {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(ORIGIN, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const page = await context.newPage();
  await page.setViewport({ width, height });
  page.consoleLog = [];
  page.on('console', (m) => page.consoleLog.push(m.text()));
  page.on('pageerror', (e) => page.consoleLog.push('PAGEERROR ' + e.message));
  page.requests = [];
  if (downloads) {
    fs.mkdirSync(downloads, { recursive: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: context.id });
  }
  if (notSetUp) {
    // The builder before any setup: no Google client ID, no Sheet address.
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (!req.url().startsWith(ORIGIN + '/config.js')) return req.continue();
      const cfg = fs.readFileSync(path.join(root, 'config.js'), 'utf8')
        .replace(/GOOGLE_CLIENT_ID: '[^']*'/, "GOOGLE_CLIENT_ID: ''")
        .replace(/SHEET_URL: '[^']*'/, "SHEET_URL: ''")
        .replace(/APPS_SCRIPT_URL: '[^']*'/, "APPS_SCRIPT_URL: ''");
      return req.respond({ status: 200, contentType: 'text/javascript', body: cfg });
    });
  }
  if (mock) {
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      const u = req.url();
      if (u.startsWith(ORIGIN + '/config.js')) {
        const cfg = fs.readFileSync(path.join(root, 'config.js'), 'utf8')
          .replace(/APPS_SCRIPT_URL: '[^']*'/, `APPS_SCRIPT_URL: '${FAKE_SCRIPT}'`)
          .replace(/GOOGLE_CLIENT_ID: '[^']*'/, `GOOGLE_CLIENT_ID: '${CLIENT_ID}'`)
          .replace(/GOOGLE_AUTH_URL: '[^']*'/, `GOOGLE_AUTH_URL: '${ORIGIN}/__fake-google-auth'`)
          .replace(/SHEET_URL: '[^']*'/, `SHEET_URL: 'https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=7'`);
        return req.respond({ status: 200, contentType: 'text/javascript', body: cfg });
      }
      if (u.startsWith('https://docs.google.com/')) {
        page.sheetRequests = (page.sheetRequests || []).concat(u);
        return req.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Fake Sheet</title><p>Fake Google Sheet</p>' });
      }
      if (u.startsWith(FAKE_SCRIPT)) {
        page.requests.push({ url: u, method: req.method(), headers: req.headers(), body: req.postData() });
        const reply = mock(JSON.parse(req.postData() || '{}'));
        if (reply === 'abort') return req.abort('internetdisconnected');
        return req.respond(Object.assign({ status: 200, contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' } }, reply));
      }
      return req.continue();
    });
  }
  return page;
}

async function waitStep(page, n) {
  await page.waitForFunction((n) => {
    const s = document.getElementById('step-' + n);
    return s && !s.hidden;
  }, { timeout: 15000 }, n);
}

async function waitForFile(dir, re, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const f = fs.existsSync(dir) && fs.readdirSync(dir).find((x) => re.test(x) && !x.endsWith('.crdownload'));
    if (f) { await sleep(300); return path.join(dir, f); }
    await sleep(200);
  }
  return null;
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// Describes the focused element, looking inside shadow roots, and
// whether a focus indicator is visible on it.
async function focusInfo(page) {
  return page.evaluate(() => {
    let a = document.activeElement;
    let shadow = false;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) { a = a.shadowRoot.activeElement; shadow = true; }
    if (!a || a === document.body) return { tag: 'BODY' };
    const cs = getComputedStyle(a);
    const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
    const ring = cs.boxShadow && cs.boxShadow !== 'none';
    const rect = a.getBoundingClientRect();
    return {
      tag: a.tagName, id: a.id, cls: a.className && String(a.className), shadow,
      text: (a.textContent || a.value || '').trim().replace(/\s+/g, ' ').slice(0, 50),
      visibleRing: outline || ring, focusVisible: a.matches(':focus-visible'),
      onScreen: rect.width > 0 && rect.height > 0
    };
  });
}

const focusProblems = [];
async function tabTo(page, predicate, label, max = 250) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const f = await focusInfo(page);
    if (f.tag !== 'BODY' && (!f.visibleRing || !f.onScreen)) {
      focusProblems.push(`${label}: ${f.tag}#${f.id}.${f.cls} "${f.text}" ring=${f.visibleRing} onScreen=${f.onScreen}`);
    }
    if (predicate(f)) return f;
  }
  throw new Error('Could not reach ' + label + ' with Tab');
}

function shadowCount(page, host, sel) {
  return page.evaluate((h, s) => {
    const el = document.querySelector(h);
    return el && el.shadowRoot ? el.shadowRoot.querySelectorAll(s).length : -1;
  }, host, sel);
}

async function noHorizontalScroll(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    ok: document.documentElement.scrollWidth <= window.innerWidth
  }));
}

const sample = JSON.parse(fs.readFileSync(path.join(root, 'sample-data.json'), 'utf8'));
let fragmentFile = null;
let pngFile = null;

// ========================================================== CHECK 1 + 6
try {
  const dl = path.join(out, 'downloads-demo');
  // Sign-in and the Apps Script are set up (fake), so sample mode saves a
  // private draft through "publishDraft".
  const page = await newPage({ downloads: dl, mock: (body) => body.action === 'publishDraft'
    ? { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/?p=777', postId: 777, status: 'draft' }) }
    : { body: JSON.stringify({ ok: false, error: 'That request wasn\'t recognized.' }) } });
  await page.goto(ORIGIN + '/index.html?demo=1', { waitUntil: 'networkidle0' });
  await waitStep(page, 3);
  const tiles0 = await shadowCount(page, '#preview-arrange', '.n350-tile');
  // arrange: leave one out, feature one, move one (one list: no category groups)
  const ids = await page.$$eval('#arrange-list input[id^="inc-"]', (els) => els.map((e) => e.id));
  await page.click('#' + ids[1]);
  await page.click('#feat-4');
  await page.click('#down-0');
  if (await page.$('#cat-down-0')) throw new Error('category group buttons should be gone');
  const tiles1 = await shadowCount(page, '#preview-arrange', '.n350-tile');
  const featuredFirst = await page.evaluate(() => {
    const first = document.querySelector('#preview-arrange').shadowRoot.querySelector('.n350-tile');
    return first.classList.contains('n350-tile--featured');
  });
  // refresh keeps the arrangement
  const before = await page.evaluate(() => sessionStorage.getItem('n350-arrangement'));
  // weekly summary: prefilled from the sample, then rewritten by the volunteer
  const prefilled = await page.$eval('#week-summary', (t) => t.value.startsWith('This week is packed'));
  const RECAP = 'A big week for climate action.\n\nCome say hi at Community Night!';
  await page.click('#week-summary', { clickCount: 3 });
  await page.evaluate(() => { document.getElementById('week-summary').value = ''; });
  await page.type('#week-summary', RECAP);
  await sleep(500);
  const recapInPreview = await page.evaluate(() => {
    const r = document.querySelector('#preview-arrange').shadowRoot.querySelector('.n350-recap');
    return !!r && r.textContent.includes('A big week for climate action.') && r.querySelectorAll('p').length === 2;
  });
  const recapCount = await page.$eval('#recap-count', (e) => e.textContent);

  await page.reload({ waitUntil: 'networkidle0' });
  await waitStep(page, 3);
  const recapAfterRefresh = await page.$eval('#week-summary', (t) => t.value);
  const after = await page.evaluate(() => sessionStorage.getItem('n350-arrangement'));
  const keptAfterRefresh = JSON.parse(before).categories[0].name === JSON.parse(after).categories[0].name &&
    JSON.stringify(JSON.parse(before).excluded) === JSON.stringify(JSON.parse(after).excluded);

  await page.click('#step-3 [data-goto="4"]');
  await waitStep(page, 4);
  const finalTiles = await shadowCount(page, '#preview-final', '.n350-tile');
  const linkRows = await page.$$eval('#check-links tbody tr', (r) => r.length);
  const opened = await page.evaluate(() => {
    const s = document.querySelector('#preview-final').shadowRoot.querySelector('summary');
    s.click();
    return s.parentElement.open;
  });
  await page.screenshot({ path: path.join(out, 'step3-1280.png'), fullPage: true });

  await page.click('#step-4 [data-goto="5"]');
  await waitStep(page, 5);
  // The backup tools live under "Doing it by hand" (collapsed)
  const byHandClosed = await page.evaluate(() => !document.getElementById('share-by-hand').open);
  const letters = await page.evaluate(() => Array.from(document.querySelectorAll('#step-5 .nb-letter')).map((l) => l.textContent).join(' '));
  await page.evaluate(() => { document.getElementById('share-by-hand').open = true; });
  await page.click('#html-btn');
  fragmentFile = await waitForFile(dl, /newsletter.*\.html$/);
  await page.click('#png-btn');
  pngFile = await waitForFile(dl, /\.png$/, 40000);
  await page.click('#email-btn');
  await page.waitForFunction(() => document.getElementById('email-status').textContent.length > 0, { timeout: 10000 });
  const emailStatus = await page.$eval('#email-status', (e) => e.textContent);
  const clip = await page.evaluate(async () => {
    try {
      const items = await navigator.clipboard.read();
      const types = items[0].types;
      const html = types.includes('text/html') ? await (await items[0].getType('text/html')).text() : '';
      const text = types.includes('text/plain') ? await (await items[0].getType('text/plain')).text() : '';
      return { types, html, text };
    } catch (e) { return { error: String(e) }; }
  });
  const emailText = await page.$eval('#email-text', (e) => e.value);
  fs.writeFileSync(path.join(out, 'email-text.txt'), emailText);
  fs.writeFileSync(path.join(out, 'email-clipboard.json'), JSON.stringify(clip, null, 2));

  // publish in sample mode: signs in, then saves a private draft
  await page.click('#publish-btn');
  await page.waitForSelector('#confirm-dialog[open]', { timeout: 15000 });
  const sampleConfirm = await page.$eval('#confirm-body', (e) => e.textContent);
  await page.click('#confirm-yes');
  await page.waitForFunction(() => !document.getElementById('publish-result').hidden, { timeout: 15000 });
  const pubUrl = await page.$eval('#published-url', (e) => e.value);
  const sampleMsg = await page.$eval('#messages', (e) => e.textContent);
  const sampleDraftLabel = await page.evaluate(() => !document.getElementById('draft-badge').hidden);
  const sentDraft = page.requests.filter((r) => JSON.parse(r.body).action === 'publishDraft').map((r) => JSON.parse(r.body));

  const checks = {
    loaded: tiles0 === sample.items.length,
    leftOut: tiles1 === sample.items.length - 1,
    featuredFirst, keptAfterRefresh,
    summaryPrefilled: prefilled,
    summaryInPreview: recapInPreview,
    summaryWordCount: /^12 words\./.test(recapCount),
    summaryKeptAfterRefresh: recapAfterRefresh === RECAP,
    summaryInEmail: emailText.startsWith('IN SUMMARY…\n\nA big week for climate action.'),
    summaryInDownload: !!fragmentFile && fs.readFileSync(fragmentFile, 'utf8').includes('Come say hi at Community Night!'),
    finalTiles: finalTiles === sample.items.length - 1,
    linkRows: linkRows === sample.items.length - 1,
    tileOpens: opened,
    byHandCollapsed: byHandClosed,
    threeSteps: letters === 'A B C',
    html: !!fragmentFile,
    png: !!pngFile,
    emailCopied: /Copied!/.test(emailStatus),
    clipboardHasHtmlAndText: !!(clip.types && clip.types.includes('text/html') && clip.types.includes('text/plain') && /utm_source=everyaction/.test(clip.html)),
    emailTextShowsUrls: /Read more: https:\/\/example\.org\/.*utm_source=everyaction/.test(emailText),
    sampleSavedAsPrivateDraft: pubUrl === 'https://350seattle.org/?p=777' && sampleDraftLabel &&
      /private draft on the website, called "Sample \(not public\): December 2026"/.test(sampleMsg) &&
      /only people signed in to WordPress can see it/.test(sampleConfirm),
    sampleUsesItsOwnRequest: sentDraft.length === 1 && sentDraft[0].slug === 'sample-dec-26-newsletter' &&
      sentDraft[0].title === 'Sample (not public): December 2026' && typeof sentDraft[0].idToken === 'string' &&
      !page.requests.some((r) => JSON.parse(r.body).action === 'publish'),
    noPageErrors: !page.consoleLog.some((l) => l.startsWith('PAGEERROR'))
  };
  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  record(1, 'Demo works end to end with no backend', failed.length === 0, failed.length ? 'failed: ' + failed.join(', ') + (clip.error ? ' clipboard: ' + clip.error : '') : `${tiles0} items; html, png, email copied (${clip.types && clip.types.join(' + ')})`);

  if (pngFile) {
    const size = pngSize(pngFile);
    fs.copyFileSync(pngFile, path.join(out, 'preview.png'));
    // Only the tile panel: just inside its top and bottom edges is the panel's
    // Foggy background (#E8E6E0), and its dark border is at the very edge.
    // With the masthead or summary included, those spots would be white.
    const px = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
      const mid = Math.floor(img.naturalWidth / 2);
      return { topInside: at(mid, 20), bottomInside: at(mid, img.naturalHeight - 20), topEdge: at(mid, 1), bottomEdge: at(mid, img.naturalHeight - 2) };
    }, fs.readFileSync(pngFile).toString('base64'));
    const near = (rgb, hex, tol = 6) => rgb.every((v, i) => Math.abs(v - parseInt(hex.slice(i * 2, i * 2 + 2), 16)) <= tol);
    const tilesOnly = near(px.topInside, 'E8E6E0') && near(px.bottomInside, 'E8E6E0') && near(px.topEdge, '1D1D1B', 40) && near(px.bottomEdge, '1D1D1B', 40);
    record(6, 'PNG is 1200 px wide (news board tiles only)', size && size.width === 1200 && tilesOnly,
      size ? `${size.width} × ${size.height}px (600 CSS px at 2x); starts and ends on the tile panel, no masthead or summary: ${tilesOnly}` +
        (tilesOnly ? '' : ' ' + JSON.stringify(px)) + '; saved tests/e2e/output/preview.png' : 'not a PNG');
  } else {
    record(6, 'PNG is 1200 px wide', false, 'no PNG downloaded');
  }
  await page.browserContext().close();
} catch (e) {
  record(1, 'Demo works end to end with no backend', false, String(e && e.stack || e));
}

// ============================================================== CHECK 2
// Fragment safety is covered by tests/render.test.js; here we re-check
// the file the builder actually downloaded.
if (fragmentFile) {
  const f = fs.readFileSync(fragmentFile, 'utf8');
  const bad = [];
  if (/<script/i.test(f)) bad.push('<script>');
  if (/<[^>]*\son[a-z]+\s*=/i.test(f)) bad.push('on* attribute');
  if (/javascript:/i.test(f)) bad.push('javascript:');
  if (/[A-Z0-9._%+-]+@[A-Z0-9-]+\.[A-Z]{2,}/i.test(f.replace(/@(font-face|container|media|supports)/g, ''))) bad.push('email');
  if (!/^<style>/.test(f) || /<(html|head|body)\b/i.test(f)) bad.push('not a bare fragment');
  record(2, 'Downloaded fragment: no script, on*, javascript:, email', bad.length === 0, bad.join(', ') || 'also covered by tests/render.test.js');
  const page = await newPage();
  const doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Published board</title></head><body style="margin:0">' + f + '</body></html>';
  fs.writeFileSync(path.join(out, 'board-page.html'), doc);
  await page.browserContext().close();
} else {
  record(2, 'Downloaded fragment: no script, on*, javascript:, email', false, 'no fragment downloaded');
}

// ============================================================== CHECK 3
try {
  const page = await newPage({ width: 1280 });
  await page.setJavaScriptEnabled(false);
  await page.goto(ORIGIN + '/__e2e/board-page.html', { waitUntil: 'networkidle0' });
  const count = await page.$$eval('summary', (s) => s.length);
  let toggled = 0;
  const problems = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press('Tab');
    let f = await focusInfo(page);
    while (f.tag === 'A') { await page.keyboard.press('Tab'); f = await focusInfo(page); }
    if (f.tag !== 'SUMMARY') { problems.push('tab ' + i + ' reached ' + f.tag); break; }
    if (!f.visibleRing) problems.push('no focus ring on tile ' + i);
    await page.keyboard.press('Enter');
    const openA = await page.evaluate(() => document.activeElement.parentElement.open);
    const blurbShown = await page.evaluate(() => {
      const b = document.activeElement.parentElement.querySelector('.n350-body');
      return b.getBoundingClientRect().height > 0;
    });
    if (i === 0) await page.screenshot({ path: path.join(out, 'js-off-open-tile.png'), fullPage: true });
    await page.keyboard.press('Space');
    const openB = await page.evaluate(() => document.activeElement.parentElement.open);
    if (openA && blurbShown && !openB) toggled++;
    else problems.push(`tile ${i}: enter→${openA}, blurb ${blurbShown}, space→${openB}`);
  }
  const jsOff = await page.evaluate(() => typeof window.N350 === 'undefined' && document.scripts.length === 0);
  record(3, 'With JavaScript off, every tile expands and collapses', toggled === count && count > 0 && jsOff,
    `${toggled}/${count} tiles toggled by Enter/Space with JS disabled` + (problems.length ? '; ' + problems.join('; ') : ''));
  await page.browserContext().close();
} catch (e) {
  record(3, 'With JavaScript off, every tile expands and collapses', false, String(e));
}

// ============================================================= CHECK 14
// An open tile is a card over the whole board; the × and a click outside
// the card close it. Pure CSS, so this runs with JavaScript turned off.
try {
  const notes = [];
  let ok = true;
  for (const width of [1280, 375]) {
    const page = await newPage({ width, height: 800 });
    await page.setJavaScriptEnabled(false);
    await page.goto(ORIGIN + '/__e2e/board-page.html', { waitUntil: 'networkidle0' });
    // Element handles don't work with JavaScript off; click by position.
    const last = { click: async () => {
      const p = await page.evaluate(() => {
        const all = document.querySelectorAll('summary');
        const el = all[all.length - 1];
        el.scrollIntoView({ block: 'center' });
        const b = el.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + Math.min(b.height / 2, 40) };
      });
      await page.mouse.click(p.x, p.y);
    } };
    const openCount = () => page.evaluate(() => document.querySelectorAll('details[open]').length);
    const geometry = () => page.evaluate(() => {
      const d = document.querySelector('details[open]');
      const r = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, left: b.left, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
      return { grid: r(document.querySelector('.n350-grid')), body: r(d.querySelector('.n350-body')), panel: r(d.querySelector('.n350-card-panel')),
        x: r(d.querySelector('.n350-close')), vw: window.innerWidth, vh: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth };
    });

    // Open the lowest tile, so the card has to come into view.
    await last.click();
    await sleep(250);
    const g = await geometry();
    const covers = Math.abs(g.body.left - g.grid.left) <= 4 && Math.abs(g.body.width - g.grid.width) <= 6 && Math.abs(g.body.top - g.grid.top) <= 4 && g.body.height >= g.grid.height - 6;
    const inView = g.panel.top >= 0 && g.panel.top < g.vh && g.panel.bottom <= g.vh + 1 && g.panel.left >= 0 && g.panel.right <= g.vw;
    const xTopRight = g.x.left > g.panel.right - 70 && g.x.bottom <= g.panel.top + 1;
    await page.screenshot({ path: path.join(out, 'card-open-' + width + '.png') });

    // The × closes it.
    await page.mouse.click(g.x.left + g.x.width / 2, g.x.top + g.x.height / 2);
    await sleep(200);
    const closedByX = (await openCount()) === 0;

    // A click inside the card leaves it open; a click outside closes it.
    await last.click();
    await sleep(250);
    const g2 = await geometry();
    await page.mouse.click(g2.panel.left + g2.panel.width / 2, g2.panel.top + Math.min(g2.panel.height / 2, 60));
    await sleep(200);
    const insideKeepsOpen = (await openCount()) === 1;
    // Beside the card, level with its middle (away from the board's rounded corners).
    const outsideX = Math.round((g2.grid.left + 2 + g2.panel.left) / 2);
    const outsideY = Math.round(Math.max(0, g2.panel.top) + Math.min(g2.panel.height, g2.vh) / 2);
    const outsideIsBackdrop = outsideX < g2.panel.left && outsideX > g2.grid.left;
    await page.mouse.click(outsideX, outsideY);
    await sleep(200);
    const closedByOutside = (await openCount()) === 0;
    const noSideScroll = g.scrollWidth <= g.vw;

    const pass = covers && inView && xTopRight && closedByX && insideKeepsOpen && outsideIsBackdrop && closedByOutside && noSideScroll;
    if (!pass) ok = false;
    notes.push(`${width}px: covers board ${covers}, card in view ${inView}, × top right ${xTopRight}, × closes ${closedByX}, click inside stays ${insideKeepsOpen}, click outside closes ${closedByOutside}` +
      (pass ? '' : ' ' + JSON.stringify({ g, outsideX, outsideY })));
    await page.browserContext().close();
  }
  record(14, 'Open tile: card over the board, × and click outside close it (JS off)', ok, notes.join('; ') + '; screenshots card-open-*.png');
} catch (e) {
  record(14, 'Open tile: card over the board, × and click outside close it (JS off)', false, String(e && e.stack || e));
}

// ============================================================== CHECK 4
try {
  const notes = [];
  let ok = true;
  for (const width of [375, 768, 1280]) {
    const page = await newPage({ width, height: 900 });
    await page.goto(ORIGIN + '/index.html?demo=1', { waitUntil: 'networkidle0' });
    await waitStep(page, 3);
    for (const step of [3, 4, 5, 2]) {
      await page.click(`.nb-step[data-step="${step}"]`);
      await waitStep(page, step);
      await sleep(150);
      const s = await noHorizontalScroll(page);
      if (!s.ok) { ok = false; notes.push(`${width}px step ${step}: scrollWidth ${s.scrollWidth}`); }
      if (step === 2 || step === 3) await page.screenshot({ path: path.join(out, `step${step}-${width}.png`), fullPage: true });
    }
    await page.click('.nb-step[data-step="4"]');
    await waitStep(page, 4);
    const cols = await page.evaluate(() => {
      const g = document.querySelector('#preview-final').shadowRoot.querySelector('.n350-grid');
      const t = [...g.querySelectorAll('.n350-tile')];
      return t.filter((x) => Math.abs(x.getBoundingClientRect().top - t[0].getBoundingClientRect().top) < 2).length;
    });
    const want = width === 375 ? 1 : 3;
    if (cols !== want) { ok = false; notes.push(`${width}px: ${cols} board columns (expected ${want})`); }
    else notes.push(`${width}px: ${cols} col`);
    // the sign-in page ("Back to home" while signed out)
    await page.click('.nb-step[data-step="2"]');
    await waitStep(page, 2);
    await page.click('#back-home-btn');
    await waitStep(page, 1);
    const s1 = await noHorizontalScroll(page);
    if (!s1.ok) { ok = false; notes.push(`${width}px sign-in page: scrollWidth ${s1.scrollWidth}`); }
    await page.screenshot({ path: path.join(out, `signin-${width}.png`), fullPage: true });
    // the published board on its own page
    const board = await newPage({ width, height: 900 });
    await board.goto(ORIGIN + '/__e2e/board-page.html', { waitUntil: 'networkidle0' });
    const bs = await noHorizontalScroll(board);
    if (!bs.ok) { ok = false; notes.push(`board page ${width}px: scrollWidth ${bs.scrollWidth}`); }
    await board.screenshot({ path: path.join(out, `board-${width}.png`), fullPage: true });
    await board.browserContext().close();
    await page.browserContext().close();
  }
  record(4, 'Layout at 375/768/1280 with no horizontal scroll', ok, notes.join('; ') + '; screenshots in tests/e2e/output');
} catch (e) {
  record(4, 'Layout at 375/768/1280 with no horizontal scroll', false, String(e));
}

// ============================================================== CHECK 5
try {
  const dl = path.join(out, 'downloads-keyboard');
  const page = await newPage({ downloads: dl, notSetUp: true });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  // The sign-in page: no steps bar; the sample data link by keyboard
  const signInPageOk = await page.evaluate(() => document.querySelector('.nb-steps-nav').hidden && !document.getElementById('step-1').hidden);
  await tabTo(page, (f) => f.id === 'demo-link', 'sample data link');
  await page.keyboard.press('Enter');
  await waitStep(page, 3);
  await tabTo(page, (f) => f.id === 'inc-2', 'include checkbox');
  await page.keyboard.press('Space');
  await tabTo(page, (f) => f.id === 'feat-3', 'featured checkbox');
  await page.keyboard.press('Space');
  await tabTo(page, (f) => f.id === 'down-3', 'move down button');
  await page.keyboard.press('Enter');
  const afterMove = await focusInfo(page);
  const arranged = await page.evaluate(() => {
    const s = JSON.parse(sessionStorage.getItem('n350-arrangement'));
    return s.excluded['2'] === true && s.featured === 3;
  });
  await tabTo(page, (f) => f.text === 'Next: Final check', 'next to final check');
  await page.keyboard.press('Enter');
  await waitStep(page, 4);
  await tabTo(page, (f) => f.tag === 'SUMMARY' && f.shadow, 'first tile in final preview');
  await page.keyboard.press('Enter');
  const tileOpen = await page.evaluate(() => document.querySelector('#preview-final').shadowRoot.querySelector('details').open);
  await tabTo(page, (f) => f.text === 'Next: Publish and share', 'next to publish');
  await page.keyboard.press('Enter');
  await waitStep(page, 5);
  await tabTo(page, (f) => f.id === 'publish-btn', 'publish button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#confirm-dialog[open]');
  const dialogFocus = await focusInfo(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('publish-result').hidden);
  await tabTo(page, (f) => f.id === 'share-by-hand-summary', 'Doing it by hand');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('share-by-hand').open, { timeout: 5000 });
  await tabTo(page, (f) => f.id === 'png-btn', 'png button');
  await page.keyboard.press('Enter');
  const png = await waitForFile(dl, /\.png$/, 40000);
  await tabTo(page, (f) => f.id === 'email-btn', 'email button');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Copied/.test(document.getElementById('email-status').textContent), { timeout: 10000 });
  await tabTo(page, (f) => f.id === 'html-btn', 'html button');
  await page.keyboard.press('Enter');
  const html = await waitForFile(dl, /\.html$/);
  const done = signInPageOk && arranged && tileOpen && dialogFocus.id === 'confirm-yes' && png && html && afterMove.id && afterMove.id.includes('-3');
  record(5, 'Keyboard only: all five steps, focus always visible', done && focusProblems.length === 0,
    (done ? 'completed sign-in page → Sheet → sample load → arrange → check → publish/png/email/html with Tab/Enter/Space' : `incomplete (arranged ${arranged}, tileOpen ${tileOpen}, dialog ${dialogFocus.id}, png ${!!png}, html ${!!html}, focus after move ${afterMove.id})`) +
    (focusProblems.length ? '; focus not visible on: ' + focusProblems.slice(0, 6).join(' | ') : '; focus ring visible on every stop'));
  await page.browserContext().close();
} catch (e) {
  record(5, 'Keyboard only: all five steps, focus always visible', false, String(e) + (focusProblems.length ? '; ' + focusProblems.slice(0, 5).join(' | ') : ''));
}

// ============================================================== CHECK 7
// UTM rules are covered by tests/utm.test.js; also check what the page shows.
try {
  const text = fs.readFileSync(path.join(out, 'email-text.txt'), 'utf8');
  const urls = text.match(/https?:\/\/\S+/g) || [];
  const bad = urls.filter((u) => {
    const p = new URL(u).searchParams;
    return p.get('utm_source') !== 'everyaction' || p.get('utm_medium') !== 'email' || p.get('utm_campaign') !== 'dec-26-newsletter' ||
      !/^[a-z0-9-]+-row-\d+$/.test(p.get('utm_content') || '');
  });
  record(7, 'Email text UTM links follow the rules', urls.length >= 7 && bad.length === 0,
    `${urls.length} links checked on the page` + (bad.length ? '; bad: ' + bad.join(' ') : '; also covered by tests/utm.test.js'));
} catch (e) {
  record(7, 'Email text UTM links follow the rules', false, String(e));
}

// ======================================================== CHECKS 8 + 9
try {
  const dl = path.join(out, 'downloads-real');
  let mode = 'ok';
  const itemsReply = JSON.parse(JSON.stringify(sample));
  itemsReply.issue.title = 'December 2026';
  itemsReply.items[0].email = 'team.lead@example.org';
  itemsReply.items[1].blurb += ' Questions? Write to organizer@example.org.';
  const page = await newPage({
    downloads: dl,
    mock: (body) => {
      if (mode === 'offline') return 'abort';
      if (body.action === 'items') {
        if (mode === 'items-500') return { status: 500, contentType: 'text/html', body: '<h1>Error</h1>' };
        return { body: JSON.stringify(itemsReply) };
      }
      if (body.action === 'publish') {
        if (mode === 'publish-500') return { status: 500, contentType: 'text/html', body: '<h1>Server error</h1>' };
        if (mode === 'publish-html') return { status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in</title>' };
        if (mode === 'publish-fail') return { body: JSON.stringify({ ok: false, error: 'WordPress rejected the post.' }) };
        if (mode === 'publish-old') return { body: JSON.stringify({ ok: false, error: 'This issue was published more than 45 days ago, so it can\'t be updated. Make a new issue instead.' }) };
        if (mode === 'publish-draft') return { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/?p=123', postId: 123, status: 'draft' }) };
        if (mode === 'publish-nostatus') return { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/2026/12/06/dec-26-newsletter/', postId: 123 }) };
        return { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/2026/12/06/dec-26-newsletter/', postId: 123, status: 'publish' }) };
      }
      if (body.action === 'uploadBoardImage') {
        return { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/wp-content/uploads/2026/12/dec-26-newsletter-news-board.jpg', mediaId: 77 }) };
      }
      return { body: JSON.stringify({ ok: false, error: 'unknown' }) };
    }
  });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  // Step 1: sign in with the fake Google window
  const issuedBefore8 = fakeAuth.issued.length; // other checks sign in too
  await page.click('#signin-btn');
  await page.waitForFunction(() => !document.getElementById('signin-status').hidden, { timeout: 15000 });
  const signedInText = await page.$eval('#signin-status', (e) => e.textContent);
  await page.waitForFunction(() => !document.getElementById('home-page').hidden, { timeout: 10000 });
  const focusAfterSignIn = await page.evaluate(() => document.activeElement && document.activeElement.id);
  // Step 2: the Sheet (extra check 11: the frame shows the private Sheet link), then load
  await page.waitForFunction(() => document.getElementById('home-new-issue'), { timeout: 10000 });
  await page.click('#home-new-issue');
  await waitStep(page, 2);
  const sheet = await page.evaluate(() => {
    const f = document.getElementById('sheet-frame');
    return f && { src: f.getAttribute('src'), title: f.title, placeholder: !!document.getElementById('sheet-placeholder') };
  });
  await page.click('#load-btn');
  await waitStep(page, 3);
  const emailWarnings = await page.$$eval('#messages .nb-msg--warning', (m) => m.map((x) => x.textContent));
  // The contact field never reaches the page; an address the team wrote in its blurb is kept.
  const emailLeak = await page.evaluate(() => /team\.lead@/.test(document.documentElement.outerHTML + sessionStorage.getItem('n350-arrangement')));

  // arrange something distinctive
  await page.click('#down-0');
  await page.click('#feat-5');
  await page.click('#inc-6');
  const arrangement = (await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem('n350-arrangement')); return JSON.stringify([s.items, s.categories, s.excluded, s.featured]); }));
  const orderOf = () => page.$$eval('#arrange-list .nb-item-headline', (e) => e.map((x) => x.textContent).join('|'));
  const order0 = await orderOf();

  // CHECK 12 (a): before publishing there is no board link anywhere.
  await page.click('.nb-step[data-step="5"]');
  await waitStep(page, 5);
  await page.evaluate(() => { document.getElementById('share-by-hand').open = true; });
  const beforePublish = await page.evaluate(() => {
    const dom = document.documentElement.outerHTML;
    const fields = Array.from(document.querySelectorAll('input, textarea')).map((i) => i.value).join('\n');
    const wait = document.getElementById('preview-link-wait');
    return {
      noGuess: !/350seattle\.org\/(newsletter|\d{4}\/)|utm_content=preview-image/.test(dom + fields + sessionStorage.getItem('n350-arrangement')),
      waitShown: !wait.hidden && wait.getBoundingClientRect().height > 0 && /^Publish first\. The link appears here once the board is published\.$/.test(wait.textContent),
      rowHidden: document.getElementById('preview-link-row').getBoundingClientRect().height === 0,
      resultHidden: document.getElementById('publish-result').hidden
    };
  });
  const check12 = { before: beforePublish };

  const scenarios = [];
  // Each attempt must read its own message, not the previous one.
  const clearMessages = () => page.evaluate(() => { document.getElementById('messages').textContent = ''; });
  async function tryPublish(m, expect) {
    mode = m;
    await page.click('.nb-step[data-step="5"]').catch(() => {});
    if (!(await page.$eval('#step-5', (s) => !s.hidden))) {
      await page.click('.nb-step[data-step="4"]');
      await waitStep(page, 4);
      await page.click('#step-4 [data-goto="5"]');
    }
    await waitStep(page, 5);
    await clearMessages();
    await page.click('#publish-btn');
    await page.waitForSelector('#confirm-dialog[open]');
    await page.click('#confirm-yes');
    await page.waitForFunction(() => document.querySelector('#messages .nb-msg--error'), { timeout: 10000 });
    const msg = await page.$eval('#messages .nb-msg--error', (e) => e.textContent);
    const same = (await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem('n350-arrangement')); return JSON.stringify([s.items, s.categories, s.excluded, s.featured]); })) === arrangement;
    await page.click('.nb-step[data-step="3"]');
    await waitStep(page, 3);
    const sameOrder = (await orderOf()) === order0;
    scenarios.push({ m, ok: expect.test(msg) && same && sameOrder, msg: msg.replace('Dismiss', '').trim() + (same && sameOrder ? '' : ' [arrangement changed: saved ' + same + ', order ' + sameOrder + ']') });
  }
  await tryPublish('publish-500', /error 500/);
  await tryPublish('publish-html', /something unexpected/);
  await tryPublish('publish-fail', /WordPress rejected the post/);
  await tryPublish('publish-old', /more than 45 days ago/);
  await page.setOfflineMode(true);
  await tryPublish('offline', /offline|couldn't reach/i);
  // reloading the blurbs while offline also keeps everything
  await page.click('.nb-step[data-step="2"]');
  await waitStep(page, 2);
  await clearMessages();
  await page.click('#load-btn');
  await page.waitForFunction(() => document.querySelector('#messages .nb-msg--error'), { timeout: 10000 });
  const offlineLoadMsg = await page.$eval('#messages .nb-msg--error', (e) => e.textContent);
  const sameAfterLoad = (await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem('n350-arrangement')); return JSON.stringify([s.items, s.categories, s.excluded, s.featured]); })) === arrangement;
  scenarios.push({ m: 'offline load', ok: /offline/i.test(offlineLoadMsg) && sameAfterLoad, msg: offlineLoadMsg.replace('Dismiss', '').trim() });
  await page.setOfflineMode(false);
  mode = 'items-500';
  await clearMessages();
  await page.click('#load-btn');
  await page.waitForFunction(() => /error 500/.test(document.querySelector('#messages').textContent), { timeout: 10000 });
  scenarios.push({ m: 'load 500', ok: (await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem('n350-arrangement')); return JSON.stringify([s.items, s.categories, s.excluded, s.featured]); })) === arrangement, msg: 'error 500 on load' });

  const failed9 = scenarios.filter((s) => !s.ok);
  record(9, 'Server error or offline: plain message, arrangement kept', failed9.length === 0,
    scenarios.map((s) => `${s.ok ? 'ok' : 'BAD'} ${s.m} → "${s.msg.slice(0, 70)}…"`).join(' | '));

  // CHECK 12 (b): a draft reply says draft, never "live", and gives no email link.
  async function publishAs(m) {
    mode = m;
    await page.click('.nb-step[data-step="5"]');
    await waitStep(page, 5);
    await clearMessages();
    await page.click('#publish-btn');
    await page.waitForSelector('#confirm-dialog[open]');
    const confirmText = await page.$eval('#confirm-body', (e) => e.textContent);
    await page.click('#confirm-yes');
    await page.waitForFunction(() => document.querySelector('#messages .nb-msg--success'), { timeout: 10000 });
    return page.evaluate((confirmText) => ({
      confirmText,
      msg: document.querySelector('#messages .nb-msg--success').textContent.replace('Dismiss', '').trim(),
      url: document.getElementById('published-url').value,
      label: document.getElementById('published-label-text').textContent,
      draftBadge: !document.getElementById('draft-badge').hidden && document.getElementById('draft-badge').getBoundingClientRect().height > 0,
      previewLink: document.getElementById('preview-link').value,
      rowShown: document.getElementById('preview-link-row').getBoundingClientRect().height > 0,
      wait: document.getElementById('preview-link-wait').hidden ? '' : document.getElementById('preview-link-wait').textContent
    }), confirmText);
  }
  check12.draft = await publishAs('publish-draft');
  check12.noStatus = await publishAs('publish-nostatus');

  // CHECK 12 (c), and the successful publish used by check 8 below.
  check12.live = await publishAs('ok');
  const publishedUrl = check12.live.url;
  const d = check12.draft, n = check12.noStatus, l = check12.live, b = check12.before;
  const draftOk = d.msg === 'Saved as a draft on the website. It isn\'t public yet, and this link only works while you\'re signed in to WordPress.' &&
    !/live/i.test(d.msg) && d.draftBadge && /^Draft preview link/.test(d.label) && d.url === 'https://350seattle.org/?p=123' &&
    !d.rowShown && d.previewLink === '' && /only a draft/.test(d.wait);
  const liveOk = /^Published! The board is live/.test(l.msg) && !l.draftBadge && l.label === 'The board is published at' &&
    l.url === 'https://350seattle.org/2026/12/06/dec-26-newsletter/' && l.rowShown &&
    l.previewLink === 'https://350seattle.org/2026/12/06/dec-26-newsletter/?utm_source=everyaction&utm_medium=email&utm_campaign=dec-26-newsletter&utm_content=preview-image' &&
    /last 45 days, this updates it instead of making a second one/.test(l.confirmText);
  const noStatusOk = /^Published! The board is live/.test(n.msg) && !n.draftBadge && n.rowShown;
  const beforeOk = b.noGuess && b.waitShown && b.rowHidden && b.resultHidden;
  record(12, 'Publishing as a post: no early link, draft vs live', beforeOk && draftOk && liveOk && noStatusOk,
    `before publishing: no guessed link ${b.noGuess}, "Publish first" shown ${b.waitShown}` +
    `; draft: "${d.msg}" + Draft label ${d.draftBadge}, no email link ${!d.rowShown}` +
    `; no status counts as live ${noStatusOk}` +
    `; live: "${l.msg.slice(0, 40)}…", link ${l.url}, image link filled ${l.rowShown}` +
    (beforeOk && draftOk && liveOk && noStatusOk ? '' : ' :: ' + JSON.stringify(check12)));
  await page.click('#html-btn');
  const html = await waitForFile(dl, /newsletter\.html$/);

  // CHECK 13: the whole EveryAction email (published live, image address added)
  // Publishing live put the picture on the website and filled in its address.
  const UPLOADED = 'https://350seattle.org/wp-content/uploads/2026/12/dec-26-newsletter-news-board.jpg';
  const autoFilled = await page.waitForFunction((u) => document.getElementById('email-image-url').value === u &&
    document.getElementById('email-html-copy').getAttribute('aria-disabled') !== 'true', { timeout: 15000 }, UPLOADED).then(() => true, () => false);
  const uploads = page.requests.map((r) => JSON.parse(r.body || '{}')).filter((b) => b.action === 'uploadBoardImage');
  const lastUpload = uploads[uploads.length - 1] || {};
  const uploadOk = autoFilled && lastUpload.type === 'image/jpeg' && /^\/9j\//.test(lastUpload.image || '') &&
    lastUpload.slug === 'dec-26-newsletter' && !!lastUpload.idToken && !/@/.test(lastUpload.alt || '') &&
    (await page.evaluate((u) => document.getElementById('email-preview').getAttribute('srcdoc').includes('src="' + u + '"'), UPLOADED));
  await page.evaluate(() => { const i = document.getElementById('email-image-url'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); });
  const emailNoImage = await page.evaluate(() => ({
    disabled: document.getElementById('email-html-copy').getAttribute('aria-disabled') === 'true',
    wait: document.getElementById('email-html-wait').textContent
  }));
  // The board link from B pasted as the picture: refused, with a clear reason
  const boardLink = await page.evaluate(() => document.getElementById('preview-link').value);
  await page.type('#email-image-url', boardLink);
  await sleep(250);
  const pagePasted = await page.evaluate(() => ({
    disabled: document.getElementById('email-html-copy').getAttribute('aria-disabled') === 'true',
    wait: document.getElementById('email-html-wait').textContent
  }));
  await page.evaluate(() => { const i = document.getElementById('email-image-url'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); });
  const IMG = 'https://example.org/uploads/dec-26-board.png';
  await page.type('#email-image-url', IMG);
  await sleep(250);
  const emailReady = await page.evaluate(() => ({
    disabled: document.getElementById('email-html-copy').getAttribute('aria-disabled') === 'true',
    waitHidden: document.getElementById('email-html-wait').hidden,
    preview: document.getElementById('email-preview').getAttribute('srcdoc') || '',
    included: document.querySelectorAll('#arrange-list input[id^="inc-"]:checked').length
  }));
  // The test picture address does not exist: the builder says the picture could not load, with a link
  const pictureCheck = await page.waitForFunction((u) => { const c = document.getElementById('email-image-check'); return !c.hidden && /couldn.t load the picture/.test(c.textContent) && c.querySelector('a').href === u; }, { timeout: 15000 }, IMG).then(() => true, () => false);
  await page.click('#email-html-download');
  const emailFile = await waitForFile(dl, /-email\.html$/);
  const eh = emailFile ? fs.readFileSync(emailFile, 'utf8') : '';
  if (emailFile) fs.copyFileSync(emailFile, path.join(out, 'everyaction-email.html'));
  const POST = 'https://350seattle.org/2026/12/06/dec-26-newsletter/';
  const tag = (c) => POST + '?utm_source=everyaction&amp;utm_medium=email&amp;utm_campaign=dec-26-newsletter&amp;utm_content=' + c;
  const emailChecks = {
    autoUploaded: uploadOk,
    brokenPictureExplained: pictureCheck,
    offWithoutImage: emailNoImage.disabled && /picture/.test(emailNoImage.wait),
    pageLinkRefused: pagePasted.disabled && /not the picture/.test(pagePasted.wait),
    onWithImage: !emailReady.disabled && emailReady.waitHidden && emailReady.preview.includes('src="' + IMG + '"'),
    downloaded: !!emailFile && /^<!doctype html>/.test(eh),
    title: /<h1[^>]*>350 Seattle<\/h1>/.test(eh) && eh.includes('December 2026'),
    imageLinksToBoard: eh.includes('<a href="' + tag('preview-image') + '" target="_blank" style="display:block;text-decoration:none;"><img src="' + IMG + '"'),
    summaryAndItems: /In summary&hellip;/.test(eh) && (eh.match(/>Read more<\/a>/g) || []).length === emailReady.included,
    buttonLast: eh.includes('<a href="' + tag('newsletter-button') + '"') && eh.lastIndexOf('newsletter-button') > eh.lastIndexOf('Read more'),
    noEmails: !/team\.lead@/.test(eh)
  };
  const emailFailed = Object.entries(emailChecks).filter(([, v]) => !v).map(([k]) => k);
  // Picture of the email for a visual check
  if (eh) {
    const shot = await newPage({ width: 700, height: 900 });
    // The test image address doesn't exist; show the real board image instead.
    const realPng = pngFile && fs.existsSync(pngFile) ? 'data:image/png;base64,' + fs.readFileSync(pngFile).toString('base64') : IMG;
    await shot.setContent(eh.split(IMG).join(realPng), { waitUntil: 'load' });
    await shot.screenshot({ path: path.join(out, 'everyaction-email.png'), fullPage: true });
    await shot.browserContext().close();
  }
  record(13, 'Whole EveryAction email: title, linked board image, summary, button', emailFailed.length === 0,
    emailFailed.length ? 'failed: ' + emailFailed.join(', ') + ' :: wait="' + emailNoImage.wait + '"'
      : `publishing put the picture on the website (JPEG) and filled in its address; off until an image address is added ("${emailNoImage.wait.slice(0, 50)}…"); image links to the board (preview-image), ${emailReady.included} "Read more" links, button last (newsletter-button); saved tests/e2e/output/everyaction-email.html and .png`);

  const where = await page.evaluate(() => {
    const ls = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
    const ss = {}; for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); ss[k] = sessionStorage.getItem(k); }
    const inputs = Array.from(document.querySelectorAll('input, textarea')).map((i) => i.value).join('\n');
    return { url: location.href, localStorage: JSON.stringify(ls), sessionStorage: JSON.stringify(ss), cookie: document.cookie,
      dom: document.documentElement.outerHTML, inputs, history: history.length };
  });
  // The sign-in proof (ID token) must never appear anywhere on this page.
  const issued = fakeAuth.issued.slice(issuedBefore8);
  const has = (s) => issued.some((t) => String(s).includes(t) || String(s).includes(t.split('.')[2]));
  const leaks = [];
  if (has(page.url()) || has(where.url)) leaks.push('URL');
  if (has(where.localStorage)) leaks.push('localStorage');
  if (has(where.sessionStorage)) leaks.push('sessionStorage');
  if (has(where.cookie)) leaks.push('cookie');
  if (has(where.dom) || has(where.inputs)) leaks.push('page');
  if (has(page.consoleLog.join('\n'))) leaks.push('console');
  if (html && has(fs.readFileSync(html, 'utf8'))) leaks.push('downloaded HTML');
  if (eh && has(eh)) leaks.push('email HTML');
  if (/volunteer@350seattle\.org/.test(where.dom)) leaks.push('signed-in email shown on page');
  const sentInBody = issued.length === 1 && page.requests.every((r) => r.method === 'POST' &&
    JSON.parse(r.body).idToken === issued[0] && !('token' in JSON.parse(r.body)) && !has(r.url));
  const plain = page.requests.every((r) => /^text\/plain/.test(r.headers['content-type'] || ''));
  const signedInOk = /^Signed in as Robin \(@350seattle\.org\)\.$/.test(signedInText);
  // after a refresh the sign-in is gone but the arrangement stays
  await page.reload({ waitUntil: 'networkidle0' });
  await waitStep(page, 5);
  const afterRefresh = await page.evaluate(() => ({
    asksToSignIn: !document.getElementById('publish-signin-note').hidden,
    kept: !!sessionStorage.getItem('n350-arrangement')
  }));
  // publishing after the refresh signs in again first
  await page.click('#publish-btn');
  await page.waitForSelector('#confirm-dialog[open]', { timeout: 15000 });
  const signedInAgain = fakeAuth.issued.length - issuedBefore8 === 2;
  await page.keyboard.press('Escape');
  record(8, 'Sign-in proof never in URL, localStorage or console', leaks.length === 0 && sentInBody && plain && signedInOk &&
    afterRefresh.asksToSignIn && afterRefresh.kept && signedInAgain,
    (leaks.length ? 'LEAKED to: ' + leaks.join(', ') : 'ID token not found in URL, localStorage, sessionStorage, cookies, page, console or downloads') +
    `; ${page.requests.length} requests sent it only as idToken in a text/plain POST body (${sentInBody})` +
    `; showed "${signedInText}"` +
    `; after refresh signed out (asks again: ${afterRefresh.asksToSignIn}), arrangement kept (${afterRefresh.kept}), publish re-signed in (${signedInAgain})` +
    `; published URL ${publishedUrl}` +
    `; email handling: ${emailWarnings.length} warnings shown, address leaked: ${emailLeak}`);

  // A page link saved as the picture before the builder checked for it is
  // dropped on entering the step, and the picture is put on the website.
  const uploadsBefore = page.requests.filter((r) => JSON.parse(r.body || '{}').action === 'uploadBoardImage').length;
  await page.evaluate((post) => {
    const s = JSON.parse(sessionStorage.getItem('n350-arrangement'));
    s.emailImageUrl = post;
    sessionStorage.setItem('n350-arrangement', JSON.stringify(s));
  }, POST);
  await page.reload({ waitUntil: 'networkidle0' });

  await page.evaluate(() => document.getElementById('signin-btn').click());
  await page.waitForFunction(() => !document.getElementById('signin-status').hidden, { timeout: 15000 });
  await page.evaluate(() => { window.location.hash = '#steps'; });
  await page.waitForFunction(() => document.querySelector('.nb-step[data-step="5"]') && !document.querySelector('.nb-steps-nav').hidden, { timeout: 10000 });
  await page.evaluate(() => document.querySelector('.nb-step[data-step="5"]').click());
  await waitStep(page, 5);
  const staleFixed = await page.waitForFunction((u) => document.getElementById('email-image-url').value === u, { timeout: 15000 }, UPLOADED).then(() => true, () => false);
  record(29, 'A saved page link is never used as the email picture', staleFixed && page.requests.filter((r) => JSON.parse(r.body || '{}').action === 'uploadBoardImage').length === uploadsBefore + 1,
    'old page link dropped on entering the step; picture put on the website and its address filled in');

  const sheetOk = !!sheet && sheet.src === `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?rm=minimal#gid=7` &&
    sheet.title === 'The newsletter Google Sheet' && !sheet.placeholder && focusAfterSignIn === 'home-title';
  sheetResult.withUrl = sheetOk ? 'frame shows the private Sheet link' : 'frame wrong: ' + JSON.stringify(sheet);
  sheetResult.ok = sheetResult.ok && sheetOk;
  await page.browserContext().close();
} catch (e) {
  record(8, 'Sign-in proof never in URL, localStorage or console', false, String(e && e.stack || e));
  if (!results.find((r) => r.n === 9)) record(9, 'Server error or offline: plain message, arrangement kept', false, 'not run');
}

// ====================================================== CHECK 11 (extra)
// Sheet panel placeholder, sign-in not set up, and a non-350 account.
try {
  const notes = [];
  // Before setup: no Sheet address, no Google client ID.
  const page = await newPage({ width: 1280, notSetUp: true });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await openSheetStep(page);
  const placeholder = await page.evaluate(() => {
    const p = document.getElementById('sheet-placeholder');
    return !!p && p.offsetHeight > 0 && /appear here/.test(p.textContent) && !document.getElementById('sheet-frame');
  });
  notes.push('placeholder shown on step 2: ' + placeholder);
  if (!placeholder) sheetResult.ok = false;
  // "Back to home" while signed out shows the sign-in page.
  await page.click('#back-home-btn');
  await waitStep(page, 1);
  await page.click('#signin-btn');
  await page.waitForFunction(() => /isn't set up yet/.test(document.getElementById('messages').textContent), { timeout: 5000 });
  notes.push('"not set up" message: true');
  // From Arrange (step 3), the "Google Sheet (step 2)" link goes back to step 2.
  await page.click('#demo-link');
  await waitStep(page, 3);
  await page.click('#sheet-link');
  await waitStep(page, 2);
  const panelFocused = await page.evaluate(() => document.activeElement === document.getElementById('step-2-title'));
  notes.push('Arrange link returns to step 2: ' + panelFocused);
  if (!panelFocused) sheetResult.ok = false;
  await page.screenshot({ path: path.join(out, 'step2-sheet-placeholder.png'), fullPage: true });
  await page.browserContext().close();

  // With a Sheet address set, the Sheet stays locked until sign-in.
  const p1 = await newPage({ mock: () => ({ body: JSON.stringify({ ok: false, error: 'not used' }) }) });
  await p1.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await openSheetStep(p1);
  await sleep(300);
  const sheetState = () => p1.evaluate(() => ({
    locked: !!document.getElementById('sheet-locked') && document.getElementById('sheet-locked').offsetHeight > 0,
    frame: !!document.getElementById('sheet-frame'),
    src: document.getElementById('sheet-frame') && document.getElementById('sheet-frame').getAttribute('src'),
    sheetInPage: /docs\.google\.com\/spreadsheets/.test(document.body.innerHTML)
  }));
  const signedOut = await sheetState();
  const noRequestBefore = !(p1.sheetRequests || []).length;
  await p1.screenshot({ path: path.join(out, 'step2-sheet-locked.png'), fullPage: true });
  await p1.click('#sheet-signin-btn');
  await p1.waitForFunction(() => { const f = document.getElementById('sheet-frame'); return f && f.getAttribute('src'); }, { timeout: 15000 });
  const signedInState = await sheetState();
  const focusAfter = await p1.evaluate(() => document.activeElement && document.activeElement.id);
  // Mouse-wheel over the Sheet must not scroll the page; elsewhere it must.
  await p1.evaluate(() => window.scrollTo(0, 0));
  const box = await (await p1.$('#sheet-frame')).boundingBox();
  const canScroll = await p1.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 50);
  await p1.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 300));
  await sleep(150);
  for (let i = 0; i < 4; i++) { await p1.mouse.wheel({ deltaY: 300 }); await sleep(120); }
  await sleep(400);
  const scrolledOverSheet = await p1.evaluate(() => window.scrollY);
  const lockedNoShift = await p1.evaluate(() => document.documentElement.clientWidth);
  await p1.mouse.move(40, 40);
  await sleep(150);
  for (let i = 0; i < 4; i++) { await p1.mouse.wheel({ deltaY: 300 }); await sleep(120); }
  await sleep(400);
  const scrolledElsewhere = await p1.evaluate(() => window.scrollY);
  const unlockedWidth = await p1.evaluate(() => document.documentElement.clientWidth);
  const wheelOk = canScroll && scrolledOverSheet === 0 && scrolledElsewhere > 0 && lockedNoShift === unlockedWidth;
  notes.push(`wheel over the Sheet leaves the page still: ${scrolledOverSheet === 0} (moved ${scrolledOverSheet}px), wheel elsewhere scrolls the page: ${scrolledElsewhere > 0}, no layout shift: ${lockedNoShift === unlockedWidth}`);
  if (!wheelOk) sheetResult.ok = false;
  await p1.evaluate(() => window.scrollTo(0, 0));
  // Signed in, "Back to home" opens the home page; sign out there.
  await p1.click('#back-home-btn');
  await p1.waitForFunction(() => !document.getElementById('home-page').hidden, { timeout: 10000 });
  await p1.click('#home-signout');
  await waitStep(p1, 1);
  await openSheetStep(p1);
  const afterSignOut = await sheetState();
  const lockOk = signedOut.locked && !signedOut.frame && !signedOut.sheetInPage && noRequestBefore &&
    !signedInState.locked && /rm=minimal/.test(signedInState.src || '') && focusAfter === 'step-2-title' &&
    afterSignOut.locked && !afterSignOut.frame && !afterSignOut.sheetInPage;
  notes.push('Sheet locked until sign-in, then shown, then locked again on sign out: ' + lockOk +
    (lockOk ? '' : ' ' + JSON.stringify({ signedOut, noRequestBefore, signedInState, focusAfter, afterSignOut })));
  if (!lockOk) sheetResult.ok = false;
  await p1.browserContext().close();

  // A Google account outside 350 Seattle is turned away.
  fakeAuth.email = 'someone@gmail.com';
  fakeAuth.hd = null;
  const before = fakeAuth.issued.length;
  const p2 = await newPage({ mock: () => ({ body: JSON.stringify({ ok: false, error: 'should not be called' }) }) });
  await p2.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await p2.click('#signin-btn');
  await p2.waitForFunction(() => /isn't a 350 Seattle email/.test(document.getElementById('messages').textContent), { timeout: 15000 });
  // Signed out and not in sample mode: no status, no Sign out button, no badge on screen.
  const stillOut = await p2.evaluate(() => ['signin-status', 'signout-btn', 'sample-badge']
    .every((id) => document.getElementById(id).getBoundingClientRect().height === 0));
  const wrong = stillOut && fakeAuth.issued.length === before + 1 && p2.requests.length === 0;
  notes.push('non-350 account refused: ' + wrong);
  await p2.screenshot({ path: path.join(out, 'step1-sheet-frame.png'), fullPage: true });
  await p2.browserContext().close();
  fakeAuth.email = 'volunteer@350seattle.org';
  fakeAuth.hd = '350seattle.org';

  record(11, 'Extra: Sheet panel and 350-only sign-in', sheetResult.ok && wrong,
    notes.join('; ') + '; with SHEET_URL set: ' + (sheetResult.withUrl || 'not run'));
} catch (e) {
  record(11, 'Extra: Sheet panel and 350-only sign-in', false, String(e && e.stack || e));
}

// ============================================================= CHECK 10
try {
  const flags = { onlyCategories: ['accessibility'], output: 'json', logLevel: 'error' };
  const config = { extends: 'lighthouse:default', settings: { onlyCategories: ['accessibility'] } };
  const page = await newPage({ width: 1280 });
  await page.goto(ORIGIN + '/index.html?demo=1', { waitUntil: 'networkidle0' });
  await waitStep(page, 3);
  await page.click('.nb-step[data-step="4"]');
  await waitStep(page, 4);
  const snap = await snapshot(page, { config, flags });
  const snapScore = Math.round(snap.lhr.categories.accessibility.score * 100);
  const snapFails = Object.values(snap.lhr.audits).filter((a) => a.score === 0 && a.scoreDisplayMode === 'binary').map((a) => a.id);
  fs.writeFileSync(path.join(out, 'lighthouse-step3.json'), JSON.stringify(snap.lhr, null, 1));
  await page.browserContext().close();

  const page2 = await newPage({ width: 1280 });
  const nav = await navigation(page2, ORIGIN + '/__e2e/board-page.html', { config, flags });
  const navScore = Math.round(nav.lhr.categories.accessibility.score * 100);
  const navFails = Object.values(nav.lhr.audits).filter((a) => a.score === 0 && a.scoreDisplayMode === 'binary').map((a) => a.id);
  fs.writeFileSync(path.join(out, 'lighthouse-board.json'), JSON.stringify(nav.lhr, null, 1));
  await page2.browserContext().close();
  record(10, 'Lighthouse accessibility ≥ 95 on the preview', snapScore >= 95 && navScore >= 95,
    `final-check preview page ${snapScore}${snapFails.length ? ' (failing: ' + snapFails.join(', ') + ')' : ''}; published board ${navScore}${navFails.length ? ' (failing: ' + navFails.join(', ') + ')' : ''}`);
} catch (e) {
  record(10, 'Lighthouse accessibility ≥ 95 on the preview', false, String(e && e.stack || e));
}

// ================================================= SETUP AND REMINDERS
// Checks 15-20 drive the Setup page against a fake Apps Script built on
// setup-fake.js, with state kept between calls.
const ADMIN_EMAIL = 'admin@350seattle.org';

function emailFromToken(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString()).email || ''; } catch (e) { return ''; }
}

// A fake web app: setup actions go to the fake; "items" returns the sample
// blurbs. overrides[action] = reply sends that reply once instead.
function setupMock(fake, overrides = {}) {
  return (body) => {
    const once = overrides[body.action];
    if (once) { delete overrides[body.action]; return { body: JSON.stringify(once) }; }
    const email = emailFromToken(body.idToken);
    if (body.action === 'uploadBoardImage') {
      return { body: JSON.stringify({ ok: true, url: 'https://350seattle.org/wp-content/uploads/2026/12/' + body.slug + '-news-board.jpg', mediaId: 78 }) };
    }
    if (body.action === 'items') {
      const reply = JSON.parse(JSON.stringify(sample));
      reply.you = fake.handle('me', {}, email).you;
      return { body: JSON.stringify(reply) };
    }
    return { body: JSON.stringify(fake.handle(body.action, body, email)) };
  };
}

const countOf = (page, action, pred) => page.requests.filter((r) => {
  const b = JSON.parse(r.body || '{}');
  return b.action === action && (!pred || pred(b));
}).length;

// The Sheet step without going through the home page (its panel asks for a
// sign-in itself). People reach it from the home page's "Create a new issue".
async function openSheetStep(page) {
  await page.evaluate(() => document.querySelector('.nb-step[data-step="2"]').click());
  await waitStep(page, 2);
}

async function signInHere(page) {
  await page.click('#signin-btn');
  await page.waitForFunction(() => !document.getElementById('signin-status').hidden, { timeout: 15000 });
}

async function openSetup(page) {
  await page.evaluate(() => { window.location.hash = '#setup'; });
  await page.waitForFunction(() => !document.getElementById('setup-page').hidden, { timeout: 10000 });
}

async function waitStatus(page, sec, re, timeout = 10000) {
  await page.waitForFunction((sec, src) => new RegExp(src).test(document.querySelector('#' + sec + ' .nb-status').textContent),
    { timeout }, sec, re.source);
  return page.$eval('#' + sec + ' .nb-status', (e) => e.textContent);
}

async function setValue(page, sel, value) {
  await page.evaluate((sel, value) => {
    const el = document.querySelector(sel);
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, sel, value);
}

// True when none of the given details is in storage, the address or the console.
async function noPeopleLeak(page, secrets) {
  const where = await page.evaluate(() => {
    const dump = (st) => { const o = {}; for (let i = 0; i < st.length; i++) o[st.key(i)] = st.getItem(st.key(i)); return JSON.stringify(o); };
    return [dump(localStorage), dump(sessionStorage), document.cookie, location.href, document.title].join('\n');
  });
  const all = where + '\n' + page.consoleLog.join('\n') + '\n' + page.url();
  return !secrets.some((x) => all.includes(x));
}

// Clicks a button found at click time (the page may have just redrawn it).
async function clickId(page, id) {
  await page.waitForFunction((id) => document.getElementById(id), { timeout: 10000 }, id);
  await page.evaluate((id) => document.getElementById(id).click(), id);
}

async function waitDialog(page) {
  await page.waitForSelector('#ask-dialog[open]', { timeout: 10000 });
  return page.evaluate(() => ({
    title: document.getElementById('ask-title').textContent,
    body: document.getElementById('ask-body').textContent,
    confirm: document.getElementById('ask-confirm').textContent,
    disabled: document.getElementById('ask-confirm').disabled
  }));
}

async function closedDialog(page) {
  await page.waitForFunction(() => !document.getElementById('ask-dialog').open, { timeout: 10000 });
}

// ============================================================= CHECK 15
// Not an admin: no setup link, and the address shows "only admins".
try {
  fakeAuth.email = 'volunteer@350seattle.org';
  const state = SetupFake.emptyState();
  state.settings.adminEmails = ADMIN_EMAIL;
  const fake = SetupFake.create({ state });
  const page = await newPage({ mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html#setup', { waitUntil: 'networkidle0' });
  const before = await page.evaluate(() => document.getElementById('setup-gate').textContent);
  await page.evaluate(() => { window.location.hash = '#steps'; });
  await page.waitForFunction(() => document.getElementById('setup-page').hidden);
  await signInHere(page);
  await page.waitForFunction(() => document.getElementById('signin-status').textContent.length > 0);
  await sleep(500);
  // Anyone signed in gets the link and the page.
  const linkShown = await page.evaluate(() => document.getElementById('setup-link').getBoundingClientRect().height > 0);
  await page.click('#setup-link');
  // This fake Apps Script only lists another admin, so it refuses: the page says so.
  await page.waitForFunction(() => /Only newsletter admins can use this page/.test(document.getElementById('setup-gate').textContent), { timeout: 10000 });
  const refusedShown = await page.evaluate(() => document.getElementById('setup-body').hidden);
  const asked = countOf(page, 'adminState') === 1;
  await page.browserContext().close();
  // An Apps Script that lets everyone in: the same volunteer sees the Sheet's data.
  const open = SetupFake.emptyState();
  open.settings.adminEmails = 'volunteer@350seattle.org';
  const p2 = await newPage({ mock: setupMock(SetupFake.create({ state: open })) });
  await p2.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(p2);
  await p2.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await p2.click('#setup-link');
  await p2.waitForFunction(() => !document.getElementById('setup-body').hidden && document.querySelector('#sec-start .nb-checklist'), { timeout: 10000 });
  const loaded = true;
  await p2.browserContext().close();
  const ok = /Sign in with your 350 email to use this page/.test(before) && linkShown && refusedShown && asked && loaded;
  record(15, 'Setup: anyone signed in gets it; a server refusal is shown', ok,
    `signed out: asks to sign in ${/Sign in/.test(before)}; signed in (any 350 account): header link ${linkShown}, page loads the Sheet ${loaded}; when the Apps Script refuses: "Only newsletter admins can use this page." ${refusedShown}`);
} catch (e) {
  record(15, 'Setup: anyone signed in gets it; a server refusal is shown', false, String(e && e.stack || e));
}
fakeAuth.email = ADMIN_EMAIL;

// ============================================================= CHECK 16
// An admin completes "Get started" from an empty Sheet; saves persist.
try {
  const state = SetupFake.emptyState();
  state.settings.adminEmails = ADMIN_EMAIL + ', other@350seattle.org';
  const fake = SetupFake.create({ state });
  const page = await newPage({ mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await page.click('#setup-link');
  await page.waitForFunction(() => !document.getElementById('setup-body').hidden && document.querySelector('#sec-start .nb-checklist'), { timeout: 10000 });
  const notes = {};
  notes.fourToDo = await page.$$eval('#sec-start .nb-checklist li:not(.is-done)', (l) => l.length) === 4;
  // Create the Form: off with no teams, and clicking sends nothing.
  notes.createOff = await page.$eval('#form-create', (b) => b.getAttribute('aria-disabled') === 'true');
  await page.click('#form-create');
  await sleep(300);
  notes.noCreateCall = countOf(page, 'createForm') === 0;
  // Build the tabs
  await page.click('#start-build-tabs');
  notes.tabs = /Built the Sheet's tabs/.test(await waitStatus(page, 'sec-start', /Built|existed/));
  // Add a team (a bad email first)
  await page.click('#team-add');
  await setValue(page, '#team-0-name', 'Climate Action');
  await setValue(page, '#team-0-leadNames', 'Ana, Ben');
  await setValue(page, '#team-0-leadEmails', 'ana@example.org, nope');
  notes.dirtyShown = /not saved yet/.test(await page.$eval('#sec-teams .nb-status', (e) => e.textContent));
  await page.click('#teams-save');
  notes.badEmail = /isn't a complete email address/.test(await page.$eval('#team-0-leadEmails-err', (e) => e.textContent)) && countOf(page, 'saveTeams') === 0;
  await setValue(page, '#team-0-leadEmails', 'ana@example.org, ben@example.org');
  await page.click('#teams-save');
  notes.teamSaved = /^Saved\.$/.test(await waitStatus(page, 'sec-teams', /^Saved/));
  // Create the Form
  await page.waitForFunction(() => document.getElementById('form-create').getAttribute('aria-disabled') !== 'true');
  await page.click('#form-create');
  notes.formMade = /The Form is ready/.test(await waitStatus(page, 'sec-form', /ready|said/));
  const formUrl = await page.$eval('#form-url', (e) => e.value);
  notes.formUrl = /^https:\/\/forms\.gle\//.test(formUrl);
  notes.noEditLink = !(await page.evaluate(() => /docs\.google\.com\/forms\/[^"'\s]*\/edit/.test(document.body.innerHTML)));
  // Saving teams now reports the Form update
  await setValue(page, '#team-0-leadNames', 'Ana, Ben; Cam');
  await page.click('#teams-save');
  notes.formUpdated = /Form's team list was updated/.test(await waitStatus(page, 'sec-teams', /Saved/));
  // Close and reopen the Form
  await page.click('#form-toggle');
  notes.closed = /The Form is closed/.test(await waitStatus(page, 'sec-form', /closed|open again/));
  // This issue: slug suggested from the title
  await setValue(page, '#issue-title', 'January 2027');
  notes.slug = await page.$eval('#issue-slug', (e) => e.value) === 'jan-27-newsletter';
  await setValue(page, '#issue-deadline', '2027-01-15');
  await page.click('#issue-save');
  notes.issueSaved = /^Saved\.$/.test(await waitStatus(page, 'sec-issue', /^Saved|said/));
  notes.startHidden = await page.$eval('#sec-start', (e) => e.hidden);
  // Start a new issue (confirm)
  await page.click('#issue-new');
  const d = await waitDialog(page);
  notes.newIssueDialog = /Last issue's blurbs stay in the Sheet/.test(d.body) && /from today on count/.test(d.body);
  await page.click('#ask-confirm');
  await closedDialog(page);
  notes.started = /Started "January 2027" today/.test(await waitStatus(page, 'sec-issue', /Started|said/));
  // Reload: saves are still there (fresh sign-in, data from the fake)
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => { window.location.hash = '#steps'; });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await openSetup(page);
  await page.waitForFunction(() => document.getElementById('issue-title') && document.getElementById('team-0-name'), { timeout: 10000 });
  const after = await page.evaluate(() => ({
    title: document.getElementById('issue-title').value, slug: document.getElementById('issue-slug').value,
    team: document.getElementById('team-0-name').value, leads: document.getElementById('team-0-leadNames').value,
    formState: document.getElementById('form-state').textContent
  }));
  notes.persisted = after.title === 'January 2027' && after.slug === 'jan-27-newsletter' && after.team === 'Climate Action' &&
    after.leads === 'Ana; Ben; Cam' && /Closed/.test(after.formState);
  notes.noLeak = await noPeopleLeak(page, ['ana@example.org', 'ben@example.org', 'Ana; Ben; Cam', ADMIN_EMAIL, 'other@350seattle.org']);
  await page.screenshot({ path: path.join(out, 'setup-admin-1280.png'), fullPage: true });
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(16, 'Setup: an admin completes Get started; saves persist', failed.length === 0,
    failed.length ? 'failed: ' + failed.join(', ') + ' ' + JSON.stringify(after)
      : 'tabs built, Create off until a team exists, bad email caught, team saved, Form created (public link only), Form update reported, Form closed, slug jan-27-newsletter suggested, new issue confirmed, all still there after reload');
  await page.browserContext().close();
} catch (e) {
  record(16, 'Setup: an admin completes Get started; saves persist', false, String(e && e.stack || e));
}

// ============================================================= CHECK 17
// A failed Form update shows the warning; forbidden and reauth replies.
try {
  const state = SetupFake.sampleState(ADMIN_EMAIL);
  state.form = { exists: true, url: 'https://forms.gle/fake-existing', accepting: true };
  const fake = SetupFake.create({ state, options: { failFormUpdate: true } });
  const overrides = {};
  const page = await newPage({ mock: setupMock(fake, overrides) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await openSetup(page);
  await page.waitForFunction(() => document.getElementById('team-0-name'), { timeout: 10000 });
  await setValue(page, '#team-1-leadNames', 'Ben; Cam; Dee');
  await page.click('#teams-save');
  const warn = await waitStatus(page, 'sec-teams', /Saved|said/);
  const warnClass = await page.$eval('#sec-teams .nb-status', (e) => e.className);
  // forbidden on a save
  overrides.saveTeams = { ok: false, error: 'Only newsletter admins can do that.', forbidden: true };
  await setValue(page, '#team-1-leadNames', 'Ben; Cam');
  await page.click('#teams-save');
  const forbidden = await waitStatus(page, 'sec-teams', /admins/);
  // reauth on a save: the sign-in is forgotten
  overrides.saveSettings = { ok: false, error: 'Please sign in again.', reauth: true };
  await setValue(page, '#issue-title', 'January 2027');
  await page.click('#issue-save');
  const reauth = await waitStatus(page, 'sec-issue', /sign in again/i);
  const signedOut = await page.evaluate(() => document.getElementById('signin-status').hidden);
  const stillDirty = await page.evaluate(() => document.getElementById('sec-issue').classList.contains('is-dirty'));
  // forbidden when loading the page: "only admins"
  overrides.adminState = { ok: false, error: 'Only newsletter admins can do that.', forbidden: true };
  // Leaving with unsaved edits asks first (a browser prompt); accept it.
  let leavePrompt = '';
  page.once('dialog', (dlg) => { leavePrompt = dlg.message(); dlg.accept(); });
  await page.evaluate(() => { window.location.hash = '#steps'; });
  await page.waitForFunction(() => document.getElementById('setup-page').hidden, { timeout: 10000 });
  await signInHere(page);
  await openSetup(page);
  await page.waitForFunction(() => /Only newsletter admins can use this page/.test(document.getElementById('setup-gate').textContent), { timeout: 10000 });
  const ok = /couldn't be updated/.test(warn) && /nb-status--warn/.test(warnClass) && /Only newsletter admins can do that/.test(forbidden) &&
    /sign in again/i.test(reauth) && signedOut && stillDirty && /unsaved changes/.test(leavePrompt);
  record(17, 'Setup: failed Form update, forbidden and reauth replies', ok,
    `Form update failure: "${warn.slice(0, 70)}…" (${warnClass}); forbidden: "${forbidden}"; reauth: signed out ${signedOut}, edits kept ${stillDirty}; forbidden page load shows "only admins"`);
  await page.browserContext().close();
} catch (e) {
  record(17, 'Setup: failed Form update, forbidden and reauth replies', false, String(e && e.stack || e));
}

// ============================================================= CHECK 18
// Reminders: preview, cancel, send once, needsForce, test, automatic.
try {
  const fake = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
  const page = await newPage({ mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await openSetup(page);
  await page.waitForFunction(() => document.getElementById('rem-send-first'), { timeout: 10000 });
  const notes = {};
  // Preview then cancel: nothing sent, focus back on the button
  await clickId(page, 'rem-send-first');
  const d1 = await waitDialog(page);
  notes.preview = d1.confirm === 'Send 4 emails' && !d1.disabled && /Climate Justice/.test(d1.body) && /ben@example\.org; cam@example\.org/.test(d1.body) &&
    /Art Builds: No lead email/.test(d1.body) && /Emails left today: 1500/.test(d1.body) && /Hi Ana/.test(d1.body);
  // Focus stays inside the dialog
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  notes.trapped = await page.evaluate(() => document.getElementById('ask-dialog').contains(document.activeElement));
  await page.click('#ask-cancel');
  await closedDialog(page);
  notes.cancelSendsNothing = countOf(page, 'sendReminders') === 0 && /Nothing was sent/.test(await waitStatus(page, 'sec-reminders', /Nothing/));
  notes.focusBack = await page.evaluate(() => document.activeElement && document.activeElement.id === 'rem-send-first');
  // Confirm with a double click: exactly one send
  await clickId(page, 'rem-send-first');
  await waitDialog(page);
  await page.evaluate(() => { const b = document.getElementById('ask-confirm'); b.click(); b.click(); });
  const sent = await waitStatus(page, 'sec-reminders', /^Sent|said/);
  await sleep(400);
  notes.sentOnce = countOf(page, 'sendReminders') === 1 && /^Sent 4 emails to 3 teams\. Skipped 1\./.test(sent);
  // Again: the preview says it was already sent; the server asks for force
  await clickId(page, 'rem-send-first');
  const d2 = await waitDialog(page);
  notes.alreadyNote = /already sent for this issue/.test(d2.body);
  await page.click('#ask-confirm');
  // The "Send it again?" dialog can open the moment the first one closes.
  await page.waitForFunction(() => document.getElementById('ask-dialog').open && /again/.test(document.getElementById('ask-title').textContent), { timeout: 10000 });
  const d3 = await waitDialog(page);
  notes.forceDialog = /Send it again\?/.test(d3.title) && /already sent on/.test(d3.body);
  await page.click('#ask-cancel');
  await closedDialog(page);
  await waitStatus(page, 'sec-reminders', /Nothing was sent/);
  notes.noForceWithoutYes = countOf(page, 'sendReminders', (b) => b.force === true) === 0;
  await clickId(page, 'rem-send-first');
  await waitDialog(page);
  await page.click('#ask-confirm');
  await page.waitForFunction(() => document.getElementById('ask-dialog').open && /again/.test(document.getElementById('ask-title').textContent), { timeout: 10000 });
  await page.click('#ask-confirm');
  await waitStatus(page, 'sec-reminders', /^Sent/);
  notes.forced = countOf(page, 'sendReminders', (b) => b.force === true) === 1;
  // Double click on a send button: one preview
  const previews = countOf(page, 'reminderPreview');
  await page.evaluate(() => { const b = document.getElementById('rem-send-final'); b.click(); b.click(); });
  const d4 = await waitDialog(page);
  notes.onePreview = countOf(page, 'reminderPreview') === previews + 1;
  notes.finalSkipsSubmitted = /Climate Justice: Already sent an update/.test(d4.body) && d4.confirm === 'Send 3 emails';
  await page.click('#ask-cancel');
  await closedDialog(page);
  // Send me a test
  await clickId(page, 'rem-test');
  notes.test = new RegExp('Sent a test reminder to your own address \\(' + ADMIN_EMAIL.replace('.', '\\.') + '\\)').test(await waitStatus(page, 'sec-reminders', /^Sent a test|said/));
  // Automatic reminders
  await clickId(page, 'rem-auto');
  await waitStatus(page, 'sec-reminders', /Automatic reminders are/);
  notes.automatic = await page.evaluate(() => document.getElementById('rem-auto').getAttribute('aria-checked') === 'true' &&
    /On\. Next run: 2026-12-06 09:00/.test(document.getElementById('rem-auto-state').textContent));
  // The log shows what was sent, without anyone's email
  notes.log = await page.evaluate(() => {
    const t = document.querySelector('[aria-label="Recent reminders table"]');
    return !!t && /Civic Action Team/.test(t.textContent) && !/@/.test(t.textContent);
  });
  // Nothing went to an email service from the browser
  notes.noEmailFromBrowser = !page.requests.some((r) => !r.url.startsWith(FAKE_SCRIPT));
  // Lead emails, lead names and admin emails never reach storage, the URL or the console.
  notes.noLeak = await noPeopleLeak(page, ['ana@example.org', 'ben@example.org', 'cam@example.org', 'eli@example.org', 'Ben; Cam', ADMIN_EMAIL]);
  await page.screenshot({ path: path.join(out, 'setup-reminders.png'), fullPage: true });
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(18, 'Setup: reminders are previewed, sent once, resend needs a second yes', failed.length === 0,
    failed.length ? 'failed: ' + failed.join(', ') + ' :: ' + JSON.stringify(d1).slice(0, 400)
      : 'preview lists teams/emails/skipped/quota ("Send 4 emails"), focus kept in the dialog and returned, cancel sends nothing, double click sends once, already-sent needs a second confirmation, test reports its address, automatic shows next run, log has no emails');
  await page.browserContext().close();
} catch (e) {
  record(18, 'Setup: reminders are previewed, sent once, resend needs a second yes', false, String(e && e.stack || e));
}

// ============================================================= CHECK 19
// Mark as sent (step 5, F), and the arrangement survives a trip to Setup.
try {
  const fake = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
  const page = await newPage({ mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => document.getElementById('home-new-issue'), { timeout: 10000 });
  await page.click('#home-new-issue');
  await waitStep(page, 2);
  await page.click('#load-btn');
  await waitStep(page, 3);
  await page.click('#down-0');
  await page.click('#inc-6');
  const arrangement = () => page.evaluate(() => {
    const s = JSON.parse(sessionStorage.getItem('n350-arrangement'));
    return JSON.stringify([s.categories, s.excluded, s.featured, s.step]);
  });
  const before = await arrangement();
  const order = () => page.$$eval('#arrange-list .nb-item-headline', (e) => e.map((x) => x.textContent).join('|'));
  const orderBefore = await order();
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await page.click('#setup-link');
  await page.waitForFunction(() => !document.getElementById('setup-body').hidden, { timeout: 10000 });
  const navHidden = await page.$eval('.nb-steps-nav', (n) => n.hidden);
  await page.click('#steps-link');
  await waitStep(page, 3);
  const kept = (await arrangement()) === before && (await order()) === orderBefore;
  // Part F
  await page.click('.nb-step[data-step="5"]');
  await waitStep(page, 5);
  await page.click('#mark-sent-btn');
  const d = await waitDialog(page);
  const dialogOk = /Mark 7 blurbs as sent\?/.test(d.title) && /won't appear in the next issue/.test(d.body);
  await page.click('#ask-confirm');
  await page.waitForFunction(() => /^Marked/.test(document.getElementById('mark-sent-status').textContent), { timeout: 10000 });
  const status = await page.$eval('#mark-sent-status', (e) => e.textContent);
  const call = page.requests.map((r) => JSON.parse(r.body)).filter((b) => b.action === 'markSent');
  const callOk = call.length === 1 && call[0].items.length === 7 && call[0].items.every((i) => /^row-\d+$/.test(i.id) && typeof i.headline === 'string') &&
    Object.keys(call[0].items[0]).sort().join() === 'headline,id';
  const ok = navHidden && kept && dialogOk && /^Marked 7 blurbs as sent\.$/.test(status) && callOk;
  record(19, 'Mark as sent (step 5, F); arrangement kept across Setup', ok,
    `arrangement and order unchanged after Setup and back: ${kept}; "${d.title}" → "${status}"; sent ids and headlines only: ${callOk}`);
  await page.browserContext().close();
} catch (e) {
  record(19, 'Mark as sent (step 5, F); arrangement kept across Setup', false, String(e && e.stack || e));
}

// ============================================================= CHECK 20
// No sample mode on Setup: it always uses the real Sheet (here, the fake
// Apps Script). Keyboard reaches every control; Lighthouse 100; phone width.
try {
  const notes = {};
  // Sample mode, signed out: no Setup link, the page asks to sign in, nothing is made up.
  const demo = await newPage({ width: 1280 });
  await demo.goto(ORIGIN + '/index.html?demo=1#setup', { waitUntil: 'networkidle0' });
  await demo.waitForFunction(() => !document.getElementById('setup-gate').hidden, { timeout: 10000 });
  notes.demoAsksSignIn = await demo.evaluate(() => /Sign in with your 350 email to use this page/.test(document.getElementById('setup-gate').textContent) &&
    document.getElementById('setup-body').hidden && !document.getElementById('setup-demo-banner') && !document.getElementById('sec-admins') &&
    !window.N350SetupFake && document.getElementById('setup-link').hidden);
  await demo.browserContext().close();

  const fake = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
  const page = await newPage({ width: 1280, mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await openSetup(page);
  await page.waitForFunction(() => document.getElementById('rem-send-first'), { timeout: 10000 });
  notes.realValues = await page.evaluate(() => document.getElementById('issue-title').value === 'December 2026' &&
    document.getElementById('team-0-name').value === 'Climate Justice');
  // Keyboard only: every control on the page reachable, focus always visible
  await page.evaluate(() => { document.getElementById('setup-title').focus(); window.scrollTo(0, 0); });
  const seen = new Set();
  const invisible = [];
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press('Tab');
    const f = await focusInfo(page);
    if (f.tag === 'BODY') continue;
    if (!f.visibleRing || !f.onScreen) invisible.push(f.tag + '#' + f.id);
    if (f.id) seen.add(f.id);
    if (f.id === 'rem-send-final') break;
  }
  const needed = ['issue-title', 'issue-slug', 'issue-deadline', 'issue-save', 'issue-new', 'form-create', 'team-0-name', 'team-0-active', 'team-0-remove',
    'team-add', 'teams-save', 'rem-first', 'rem-body', 'rem-save', 'rem-auto', 'rem-test',
    'rem-send-first', 'rem-send-final'];
  const missed = needed.filter((id) => !seen.has(id));
  notes.keyboard = missed.length === 0 && invisible.length === 0;
  // Lighthouse accessibility on the Setup page
  const flags = { onlyCategories: ['accessibility'], output: 'json', logLevel: 'error' };
  const config = { extends: 'lighthouse:default', settings: { onlyCategories: ['accessibility'] } };
  const snap = await snapshot(page, { config, flags });
  const score = Math.round(snap.lhr.categories.accessibility.score * 100);
  const fails = Object.values(snap.lhr.audits).filter((a) => a.score === 0 && a.scoreDisplayMode === 'binary').map((a) => a.id);
  fs.writeFileSync(path.join(out, 'lighthouse-setup.json'), JSON.stringify(snap.lhr, null, 1));
  notes.lighthouse = score === 100;
  // Phone width: no sideways scrolling (the teams table scrolls inside its box).
  await page.setViewport({ width: 375, height: 800 });
  await sleep(300);
  notes.phoneNoSideScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.screenshot({ path: path.join(out, 'setup-375.png'), fullPage: true });
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(20, 'Setup: no sample mode; real values; keyboard; Lighthouse 100', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + `sample mode signed out asks to sign in; keyboard reached ${seen.size} controls` +
    (missed.length ? ', missed ' + missed.join(',') : '') + (invisible.length ? ', focus not visible on ' + invisible.slice(0, 5).join(',') : '') +
    `; Lighthouse accessibility ${score}` + (fails.length ? ' (failing: ' + fails.join(', ') + ')' : ''));
  await page.browserContext().close();
} catch (e) {
  record(20, 'Setup: no sample mode; real values; keyboard; Lighthouse 100', false, String(e && e.stack || e));
}

// ============================================================= CHECK 21
// Sign-in page → home page: past issues, every reminder, create a new issue,
// send a reminder. Keyboard only; Lighthouse 100; phone width.
try {
  const notes = {};
  const state = SetupFake.sampleState(ADMIN_EMAIL);
  state.reminders.log.push({ when: '2026-12-06 9:00 AM', kind: 'final', team: 'Art Builds', result: 'failed', by: 'you', issue: 'December 2026' });
  const fake = SetupFake.create({ state });
  const page = await newPage({ width: 1280, mock: setupMock(fake) });
  // Opening the home address signed out shows the sign-in page, with no steps bar.
  await page.goto(ORIGIN + '/index.html#home', { waitUntil: 'networkidle0' });
  notes.signInFirst = await page.evaluate(() => !document.getElementById('step-1').hidden && document.getElementById('home-page').hidden &&
    document.querySelector('.nb-steps-nav').hidden && document.getElementById('home-link').hidden);
  notes.noHomeCallSignedOut = countOf(page, 'home') === 0;
  // Sign in by keyboard
  await tabTo(page, (f) => f.id === 'signin-btn', 'sign in button');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('home-page').hidden && document.querySelector('[aria-label="Past issues table"]'), { timeout: 15000 });
  notes.focusTitle = await page.evaluate(() => document.activeElement.id === 'home-title');
  const home = await page.evaluate(() => ({
    issues: [...document.querySelectorAll('[aria-label="Past issues table"] tbody tr')].map((r) => r.textContent),
    links: [...document.querySelectorAll('[aria-label="Past issues table"] a')].map((a) => [a.href, a.target, a.rel]),
    reminders: [...document.querySelectorAll('[aria-label="Reminders sent table"] tbody tr')].map((r) => r.textContent),
    current: document.querySelector('#home-issues .nb-home-current').textContent,
    text: document.getElementById('home-page').textContent
  }));
  notes.issues = home.issues.length === 3 && /November 2026.*Nov 6, 2026.*Live/.test(home.issues[0]) && /Sample draft/.test(home.issues[2]);
  notes.linksNewTab = home.links.every(([href, target, rel]) => /^https:/.test(href) && target === '_blank' && /noopener/.test(rel));
  notes.reminders = home.reminders.length === 2 && /December 2026.*Final.*Art Builds.*Failed/.test(home.reminders[0]) && /November 2026.*First.*Civic Action Team.*Sent.*Automatic/.test(home.reminders[1]);
  notes.oneSetupButton = await page.evaluate(() => !document.getElementById('home-send-reminder') &&
    document.querySelectorAll('#home-reminders .nb-btn').length === 1 && document.getElementById('home-setup').textContent === 'Setup and reminders');
  notes.current = /December 2026, due Dec 11, 2026/.test(home.current);
  notes.noEmails = !/@/.test(home.text);
  notes.headerLinks = await page.evaluate(() => document.getElementById('home-link').hidden && !document.getElementById('setup-link').hidden);
  // Keyboard: every control reachable with a visible focus ring
  const seen = new Set();
  const invisible = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const f = await focusInfo(page);
    if (f.tag === 'BODY') continue;
    if (!f.visibleRing || !f.onScreen) invisible.push(f.tag + '#' + f.id);
    if (f.id) seen.add(f.id);
    if (f.id === 'home-signout') break;
  }
  notes.keyboard = ['home-new-issue', 'home-setup', 'home-signout'].every((id) => seen.has(id)) && invisible.length === 0;
  // Lighthouse
  const snap = await snapshot(page, { config: { extends: 'lighthouse:default', settings: { onlyCategories: ['accessibility'] } }, flags: { onlyCategories: ['accessibility'], output: 'json', logLevel: 'error' } });
  const score = Math.round(snap.lhr.categories.accessibility.score * 100);
  const fails = Object.values(snap.lhr.audits).filter((a) => a.score === 0 && a.scoreDisplayMode === 'binary').map((a) => a.id);
  notes.lighthouse = score === 100;
  fs.writeFileSync(path.join(out, 'lighthouse-home.json'), JSON.stringify(snap.lhr, null, 1));
  // Phone width
  await page.setViewport({ width: 375, height: 800 });
  await sleep(300);
  notes.phone = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.screenshot({ path: path.join(out, 'home-375.png'), fullPage: true });
  await page.setViewport({ width: 1280, height: 900 });
  await page.screenshot({ path: path.join(out, 'home-1280.png'), fullPage: true });
  // Setup and reminders → the Setup page
  await page.click('#home-setup');
  await page.waitForFunction(() => !document.getElementById('setup-page').hidden && document.getElementById('sec-reminders-title'), { timeout: 10000 });
  notes.sendReminder = true;
  // Home again from the header, then Create a new issue → Review in the Sheet (shown as step 1 of 4)
  await page.click('#home-link');
  await page.waitForFunction(() => !document.getElementById('home-page').hidden && document.getElementById('home-new-issue'), { timeout: 10000 });
  await page.click('#home-new-issue');
  await waitStep(page, 2);
  notes.newIssue = await page.evaluate(() => !document.querySelector('.nb-steps-nav').hidden &&
    document.querySelectorAll('.nb-step').length === 4 &&
    document.querySelector('.nb-step[aria-current="step"] .nb-step-num').textContent === '1');
  // Load blurbs, go home: "Continue" is offered; a new issue asks first
  await page.click('#load-btn');
  await waitStep(page, 3);
  await page.click('#home-link');
  await page.waitForFunction(() => document.getElementById('home-continue'), { timeout: 10000 });
  await page.click('#home-new-issue');
  const d = await waitDialog(page);
  notes.newAsks = /Create a new issue\?/.test(d.title);
  await page.click('#ask-cancel');
  await closedDialog(page);
  await page.click('#home-continue');
  await waitStep(page, 3);
  notes.continueKeeps = await page.evaluate(() => document.querySelectorAll('#arrange-list .nb-item-headline').length > 0);
  // "Open <issue>" beside "Collecting updates for": opens the issue Setup is collecting for, with its updates loaded
  await page.click('#home-link');
  await page.waitForFunction(() => document.getElementById('home-open-current'), { timeout: 10000 });
  notes.openLabel = await page.evaluate(() => /^Open \S/.test(document.getElementById('home-open-current').textContent));
  await page.evaluate(() => document.getElementById('home-open-current').click());
  const asked = await page.waitForFunction(() => document.getElementById('ask-dialog').open || document.getElementById('home-page').hidden, { timeout: 10000 }).then(() => page.evaluate(() => !!document.querySelector('#ask-dialog[open]')));
  if (asked) { await page.click('#ask-confirm'); await closedDialog(page); }
  await waitStep(page, 3);
  notes.openCurrent = await page.evaluate(() => document.querySelectorAll('#arrange-list .nb-item-headline').length > 0);
  // Sign out from home → the sign-in page
  await page.click('#home-link');
  await page.waitForFunction(() => !document.getElementById('home-page').hidden, { timeout: 10000 });
  await page.click('#home-signout');
  await waitStep(page, 1);
  notes.signOut = await page.evaluate(() => document.getElementById('home-page').hidden && !document.getElementById('signin-btn').hidden);
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(21, 'Sign-in page → home: past issues, reminders, create, send', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + ' :: ' + JSON.stringify(home).slice(0, 500) + '; ' : '') +
    `${home.issues.length} issues, ${home.reminders.length} reminders, no emails shown; keyboard reached ${seen.size} controls` +
    (invisible.length ? ', focus not visible on ' + invisible.join(',') : '') + `; Lighthouse ${score}` + (fails.length ? ' (failing: ' + fails.join(', ') + ')' : '') +
    '; screenshots home-1280.png, home-375.png');
  await page.browserContext().close();
} catch (e) {
  record(21, 'Sign-in page → home: past issues, reminders, create, send', false, String(e && e.stack || e));
}

// ============================================================= CHECK 22
// Arrange: each tile's size can be changed (Small / Standard / Wide / Full
// width), by keyboard too; the preview follows; the choice survives a refresh.
try {
  const notes = {};
  const page = await newPage({ width: 1280 });
  await page.goto(ORIGIN + '/index.html?demo=1', { waitUntil: 'networkidle0' });
  await waitStep(page, 3);
  const selects = await page.$$eval('#arrange-list select[id^="size-"]', (els) => els.map((e) => ({ id: e.id, value: e.value, label: e.labels[0] && e.labels[0].textContent })));
  const incs = await page.$$eval('#arrange-list input[id^="inc-"]', (els) => els.length);
  notes.onePerItem = selects.length === incs && selects.every((s) => /^Size/.test(s.label));
  // Every tile starts Standard: the Form no longer asks teams for a size, and an
  // old answer (the sample item asked for Small) is ignored.
  notes.defaults = selects.every((s) => s.value === 'standard');
  notes.noAskedNote = await page.evaluate(() => !document.querySelector('.nb-item-asked'));
  // Featuring an item makes it wide by default
  const k0 = selects[0].id.slice(5);
  const k1 = selects[1].id.slice(5);
  const k2 = selects[2].id.slice(5);
  await page.click('#feat-' + k0);
  notes.featuredWide = await page.$eval('#size-' + k0, (e) => e.value === 'wide');
  // Keyboard: focus the second item's size and pick "Full width"
  await page.focus('#size-' + k1);
  await page.keyboard.press('End');
  await sleep(200);
  notes.keyboard = await page.evaluate((id) => document.activeElement.id === id && document.activeElement.value === 'full', 'size-' + k1);
  await page.select('#size-' + k2, 'small');
  await page.select('#size-' + k0, 'standard');
  await sleep(300);
  const widths = async (sel) => page.evaluate((sel) => {
    const root = document.querySelector(sel).shadowRoot;
    const grid = root.querySelector('.n350-grid');
    const cs = getComputedStyle(grid);
    const inner = grid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return { inner, tiles: [...root.querySelectorAll('.n350-tile')].map((t) => ({ cls: t.className, w: t.getBoundingClientRect().width })) };
  }, sel);
  await page.click('.nb-step[data-step="4"]');
  await waitStep(page, 4);
  const w = await widths('#preview-final');
  const find = (size) => w.tiles.find((t) => t.cls.includes('n350-size-' + size));
  const std = find('standard'), full = find('full'), small = find('small');
  notes.preview = !!(std && full && small) && Math.abs(full.w - w.inner) < 2 && full.w > std.w * 2.5 && small.w < std.w * 0.85;
  notes.featuredSmaller = /n350-tile--featured/.test(w.tiles[0].cls) && /n350-size-standard/.test(w.tiles[0].cls) && Math.abs(w.tiles[0].w - std.w) < 2;
  // Wide spans two of three columns
  await page.click('.nb-step[data-step="3"]');
  await waitStep(page, 3);
  await page.select('#size-' + k0, 'wide');
  await page.click('.nb-step[data-step="4"]');
  await waitStep(page, 4);
  const w2 = await widths('#preview-final');
  const wide = w2.tiles.find((t) => t.cls.includes('n350-size-wide'));
  const std2 = w2.tiles.find((t) => t.cls.includes('n350-size-standard'));
  notes.wide = !!(wide && std2) && wide.w > std2.w * 1.8 && wide.w < w2.inner - 10;
  // Phone width: one column, nothing scrolls sideways
  await page.setViewport({ width: 375, height: 800 });
  await sleep(300);
  notes.phone = (await noHorizontalScroll(page)).ok;
  await page.setViewport({ width: 1280, height: 900 });
  // The published fragment carries the sizes
  notes.fragment = await page.evaluate(() => /n350-size-full/.test(document.querySelector('#preview-final').shadowRoot.innerHTML));
  // Refresh keeps the sizes
  await page.reload({ waitUntil: 'networkidle0' });
  await page.click('.nb-step[data-step="3"]');
  await waitStep(page, 3);
  notes.kept = await page.evaluate((ids) => ids.map((id) => document.getElementById(id).value).join(','), ['size-' + k0, 'size-' + k1, 'size-' + k2]) === 'wide,full,small';
  // Left-out items can't be resized
  await page.click('#inc-' + k2);
  notes.excludedDisabled = await page.$eval('#size-' + k2, (e) => e.disabled);
  await page.screenshot({ path: path.join(out, 'arrange-sizes.png'), fullPage: true });
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(22, 'Arrange: tile sizes adjustable, previewed, kept', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + ' :: ' + JSON.stringify({ selects, w: w.tiles.slice(0, 4), inner: w.inner }).slice(0, 600) + '; ' : '') +
    `${selects.length} size pickers; full width ${Math.round(full ? full.w : 0)}px of ${Math.round(w.inner)}px, standard ${Math.round(std ? std.w : 0)}px, wide ${Math.round(wide ? wide.w : 0)}px; kept after refresh; screenshot arrange-sizes.png`);
  await page.browserContext().close();
} catch (e) {
  record(22, 'Arrange: tile sizes adjustable, previewed, kept', false, String(e && e.stack || e));
}


// ============================================================= CHECK 23
// Setup: nothing about the removed Form questions (tile size, Category sections).
try {
  const notes = {};
  const state = SetupFake.sampleState(ADMIN_EMAIL);
  state.form = { exists: true, url: 'https://forms.gle/fake-form', accepting: true };
  const fake = SetupFake.create({ state });
  const page = await newPage({ width: 1280, mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await page.click('#setup-link');
  await page.waitForSelector('#form-url', { timeout: 10000 });
  notes.noButton = await page.evaluate(() => !document.getElementById('form-add-size') && !document.getElementById('form-size-state'));
  notes.noSections = await page.evaluate(() => !document.getElementById('sec-sections') && !/tile size|Category/i.test(document.getElementById('sec-form').textContent));
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(23, 'Setup: nothing about the removed tile size and Category questions', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + 'no tile size note or button, no Sections box, the Form section mentions neither');
  await page.browserContext().close();
} catch (e) {
  record(23, 'Setup: nothing about the removed tile size and Category questions', false, String(e && e.stack || e));
}

// ============================================================= CHECK 24
// Arrange: drag a tile's corner to make it wider/narrower and taller/shorter;
// the arrow keys do the same; Size shows "Custom"; kept after refresh; a
// standard size undoes it; the published board carries it.
try {
  const notes = {};
  const page = await newPage({ width: 1440, height: 1000 });
  await page.goto(ORIGIN + '/index.html?demo=1', { waitUntil: 'networkidle0' });
  await waitStep(page, 3);
  await sleep(400);
  const handles = await page.evaluate(() => [...document.querySelector('#preview-arrange').shadowRoot.querySelectorAll('.nb-handle')].map((h) => h.dataset.key));
  const tiles = await page.evaluate(() => document.querySelector('#preview-arrange').shadowRoot.querySelectorAll('.n350-tile').length);
  notes.handlePerTile = handles.length === tiles && tiles > 0;
  const key = handles[0];
  const measure = () => page.evaluate((key) => {
    const r = document.querySelector('#preview-arrange').shadowRoot;
    const h = r.querySelector('.nb-handle[data-key="' + key + '"]');
    const i = [...r.querySelectorAll('.nb-handle')].indexOf(h);
    const t = r.querySelectorAll('.n350-tile')[i];
    const hb = h.getBoundingClientRect();
    const tb = t.getBoundingClientRect();
    const g = r.querySelector('.n350-grid').getBoundingClientRect();
    return { hx: hb.x + hb.width / 2, hy: hb.y + hb.height / 2, w: tb.width, h: tb.height, gridW: g.width,
      nearCorner: Math.abs(hb.right - tb.right) < 20 && Math.abs(hb.bottom - tb.bottom) < 20 };
  }, key);
  // Bring the first tile into view
  await page.evaluate(() => document.querySelector('#preview-arrange').scrollIntoView());
  await sleep(200);
  const before = await measure();
  notes.atCorner = before.nearCorner;
  // Drag right and down
  await page.mouse.move(before.hx, before.hy);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(before.hx + i * 25, before.hy + i * 15);
  await page.mouse.up();
  await sleep(400);
  const bigger = await measure();
  notes.wider = bigger.w > before.w + 40;
  notes.taller = bigger.h > before.h + 40;
  notes.handleFollows = bigger.nearCorner;
  const custom1 = await page.evaluate((k) => JSON.parse(sessionStorage.getItem('n350-arrangement')).custom[k], key);
  notes.saved = !!(custom1 && custom1.span >= 2 && custom1.span <= 12 && custom1.ratio > 0);
  notes.selectCustom = await page.$eval('#size-' + key, (s) => s.value === 'custom' && /Custom/.test(s.options[s.selectedIndex].text));
  // Drag back left and up: smaller
  const b2 = await measure();
  await page.mouse.move(b2.hx, b2.hy);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(b2.hx - i * 25, b2.hy - i * 20);
  await page.mouse.up();
  await sleep(400);
  const smaller = await measure();
  notes.narrower = smaller.w < bigger.w - 40;
  notes.shorter = smaller.h < bigger.h - 40;
  // Keyboard: focus the handle, Right twice, Down twice
  const kb0 = await page.evaluate((k) => JSON.parse(sessionStorage.getItem('n350-arrangement')).custom[k], key);
  await page.evaluate((k) => document.querySelector('#preview-arrange').shadowRoot.querySelector('.nb-handle[data-key="' + k + '"]').focus(), key);
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown']) { await page.keyboard.press(k); await sleep(80); }
  const kb1 = await page.evaluate((k) => JSON.parse(sessionStorage.getItem('n350-arrangement')).custom[k], key);
  notes.keyboard = kb1.span === Math.min(12, kb0.span + 2) && Math.abs(kb1.ratio - Math.min(2, kb0.ratio + 0.1)) < 0.011;
  notes.keyboardFocusKept = await page.evaluate((k) => {
    const r = document.querySelector('#preview-arrange').shadowRoot;
    return r.activeElement && r.activeElement.dataset.key === k;
  }, key);
  const fv = await focusInfo(page);
  notes.focusVisible = fv.visibleRing;
  // The published board (Final check preview) carries the size
  await page.click('.nb-step[data-step="4"]');
  await waitStep(page, 4);
  notes.published = await page.evaluate((span) => {
    const r = document.querySelector('#preview-final').shadowRoot;
    const t = r.querySelector('.n350-tile.n350-span-' + span);
    return !!t && /--n350-ratio/.test(t.getAttribute('style') || '') && !r.querySelector('.nb-handle');
  }, kb1.span);
  // Refresh keeps it
  await page.reload({ waitUntil: 'networkidle0' });
  await page.click('.nb-step[data-step="3"]');
  await waitStep(page, 3);
  notes.kept = await page.$eval('#size-' + key, (s) => s.value === 'custom');
  // A standard size undoes it
  await page.select('#size-' + key, 'standard');
  await sleep(200);
  notes.reset = await page.evaluate((k) => !JSON.parse(sessionStorage.getItem('n350-arrangement')).custom[k] &&
    !document.querySelector('#preview-arrange').shadowRoot.querySelector('.n350-custom-h'), key);
  // Opening a tile hides the handles (they'd sit on top of the card)
  await page.evaluate(() => document.querySelector('#preview-arrange').shadowRoot.querySelector('summary').click());
  notes.hiddenWhenOpen = await page.evaluate(() => getComputedStyle(document.querySelector('#preview-arrange').shadowRoot.querySelector('.nb-handles')).display === 'none');
  await page.screenshot({ path: path.join(out, 'arrange-drag.png') });
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(24, 'Arrange: drag a tile corner (or arrow keys) to resize', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + ' :: ' + JSON.stringify({ before, bigger, smaller, kb0, kb1 }).slice(0, 600) + '; ' : '') +
    `${handles.length} handles; drag ${Math.round(before.w)}×${Math.round(before.h)} → ${Math.round(bigger.w)}×${Math.round(bigger.h)} → ${Math.round(smaller.w)}×${Math.round(smaller.h)}; keys ${kb0.span}→${kb1.span} cols; kept, undone by Standard, published with the size`);
  await page.browserContext().close();
} catch (e) {
  record(24, 'Arrange: drag a tile corner (or arrow keys) to resize', false, String(e && e.stack || e));
}

// ============================================================= CHECK 25
// Published outside the builder: on the publish step the builder asks the
// website and picks up the issue's link; or a pasted link is used.
try {
  const notes = {};
  const LIVE = 'https://350seattle.org/2026/12/09/dec-26-newsletter/';
  async function toPublishStep(overrides) {
    const fake = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
    const page = await newPage({ mock: setupMock(fake, overrides) });
    await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
    await signInHere(page);
    await page.waitForFunction(() => document.getElementById('home-new-issue'), { timeout: 10000 });
    await page.click('#home-new-issue');
    await waitStep(page, 2);
    await page.click('#load-btn');
    await waitStep(page, 3);
    await page.click('.nb-step[data-step="5"]');
    await waitStep(page, 5);
    return page;
  }
  // 1. Found automatically
  const p1 = await toPublishStep({ findIssue: { ok: true, found: true, url: LIVE, status: 'publish', postId: 90 } });
  await p1.waitForFunction(() => !document.getElementById('publish-result').hidden, { timeout: 10000 });
  notes.autoFound = await p1.evaluate((u) => document.getElementById('published-url').value === u &&
    document.getElementById('found-box').hidden && /Found this issue on the website/.test(document.getElementById('messages').textContent), LIVE);
  notes.emailLinkReady = await p1.evaluate(() => !document.getElementById('preview-link-row').hidden && /utm_content=preview-image/.test(document.getElementById('preview-link').value));
  notes.askedOnce = countOf(p1, 'findIssue', (b) => b.slug && b.idToken) === 1;
  await p1.browserContext().close();
  // 2. Not found: "Check the website" says so; a pasted link is used; a link elsewhere is refused
  const p2 = await toPublishStep({ findIssue: { ok: true, found: false } });
  await sleep(800);
  notes.boxShown = await p2.evaluate(() => !document.getElementById('found-box').hidden && document.getElementById('publish-result').hidden);
  await p2.click('#manual-url');
  await p2.keyboard.type('https://example.com/not-ours/');
  await p2.keyboard.press('Enter');
  notes.refusesOtherSites = await p2.evaluate(() => /isn.t a link on the 350 website/.test(document.getElementById('messages').textContent) && document.getElementById('publish-result').hidden);
  await p2.$eval('#manual-url', (i) => { i.value = ''; });
  await p2.type('#manual-url', LIVE);
  await p2.click('#manual-url-btn');
  notes.pasted = await p2.evaluate((u) => document.getElementById('published-url').value === u && document.getElementById('found-box').hidden &&
    JSON.parse(sessionStorage.getItem('n350-arrangement')).publishedUrl === u, LIVE);
  await p2.browserContext().close();
  // 3. Draft first, then published in WordPress: the builder keeps checking
  const DRAFT = 'https://350seattle.org/?p=91';
  const ov = { findIssue: { ok: true, found: true, url: DRAFT, status: 'draft', postId: 91 } };
  const p3 = await toPublishStep(ov);
  await p3.waitForFunction(() => !document.getElementById('draft-badge').hidden, { timeout: 10000 });
  notes.draftKeepsBox = await p3.evaluate(() => !document.getElementById('found-box').hidden && /Published the draft in WordPress/.test(document.getElementById('found-note').textContent) &&
    document.getElementById('preview-link-row').hidden);
  ov.findIssue = { ok: true, found: true, url: DRAFT, status: 'draft', postId: 91 };
  await p3.click('#check-site-btn');
  await p3.waitForFunction(() => /still has this issue as a draft/.test(document.getElementById('messages').textContent), { timeout: 10000 });
  notes.stillDraftSaid = true;
  ov.findIssue = { ok: true, found: true, url: LIVE, status: 'publish', postId: 91 };
  await p3.click('.nb-step[data-step="3"]');
  await waitStep(p3, 3);
  await p3.click('.nb-step[data-step="5"]');
  await waitStep(p3, 5);
  await p3.waitForFunction((u) => document.getElementById('published-url').value === u, { timeout: 10000 }, LIVE);
  notes.draftUpgradedOnReturn = await p3.evaluate(() => document.getElementById('draft-badge').hidden && document.getElementById('found-box').hidden &&
    !document.getElementById('preview-link-row').hidden && JSON.parse(sessionStorage.getItem('n350-arrangement')).publishedStatus === 'publish');
  await p3.browserContext().close();
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(25, 'Published elsewhere: builder finds the issue on the website, or takes a pasted link', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + 'found automatically on the publish step (email image link ready); pasted link used; links off the 350 site refused; a draft keeps being checked and turns into the public link once published');
} catch (e) {
  record(25, 'Published elsewhere: builder finds the issue on the website, or takes a pasted link', false, String(e && e.stack || e));
}

// ============================================================= CHECK 26
// Publish now or save as a draft; a draft published in WordPress is picked
// up when the volunteer comes back to the tab.
try {
  const notes = {};
  const LIVE = 'https://350seattle.org/2026/12/09/dec-26-newsletter/';
  const DRAFT = 'https://350seattle.org/?p=91';
  const ov = { findIssue: { ok: true, found: false } };
  const fake = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
  const page = await newPage({ mock: setupMock(fake, ov) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => document.getElementById('home-new-issue'), { timeout: 10000 });
  await page.click('#home-new-issue');
  await waitStep(page, 2);
  await page.click('#load-btn');
  await waitStep(page, 3);
  await page.click('.nb-step[data-step="5"]');
  await waitStep(page, 5);
  await sleep(600);
  notes.defaultNow = await page.evaluate(() => !document.getElementById('publish-mode').hidden &&
    document.querySelector('input[name="publish-mode"][value="publish"]').checked && /^Publish to website/.test(document.getElementById('publish-btn').textContent));
  await page.click('input[name="publish-mode"][value="draft"]');
  notes.draftLabel = await page.evaluate(() => /Save as a draft/.test(document.getElementById('publish-btn').textContent) &&
    JSON.parse(sessionStorage.getItem('n350-arrangement')).publishMode === 'draft');
  ov.publish = { ok: true, url: DRAFT, status: 'draft', postId: 91 };
  await page.click('#publish-btn');
  await page.waitForFunction(() => document.getElementById('confirm-dialog').open, { timeout: 5000 });
  notes.draftDialog = await page.evaluate(() => /draft/i.test(document.getElementById('confirm-title').textContent) && /save the draft/i.test(document.getElementById('confirm-yes').textContent));
  await page.click('#confirm-yes');
  await page.waitForFunction(() => !document.getElementById('draft-badge').hidden, { timeout: 10000 });
  notes.sentDraft = countOf(page, 'publish', (b) => b.status === 'draft') === 1;
  notes.draftNoEmailLink = await page.evaluate(() => document.getElementById('preview-link-row').hidden && !document.getElementById('found-box').hidden);
  // Published in WordPress in another tab, then back here
  ov.findIssue = { ok: true, found: true, url: LIVE, status: 'publish', postId: 91 };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction((u) => document.getElementById('published-url').value === u, { timeout: 10000 }, LIVE);
  notes.pickedUpOnReturn = await page.evaluate(() => document.getElementById('draft-badge').hidden && !document.getElementById('preview-link-row').hidden &&
    /Found this issue on the website/.test(document.getElementById('messages').textContent));
  notes.liveLocksDraft = await page.evaluate(() => document.getElementById('publish-mode-draft').disabled && !document.getElementById('publish-mode-live-note').hidden &&
    document.querySelector('input[name="publish-mode"][value="publish"]').checked && /Update the website/.test(document.getElementById('publish-btn').textContent));
  ov.publish = { ok: true, url: LIVE, status: 'publish', postId: 91 };
  await page.click('#publish-btn');
  await page.waitForFunction(() => document.getElementById('confirm-dialog').open, { timeout: 5000 });
  await page.click('#confirm-yes');
  await page.waitForFunction(() => /Published!/.test(document.getElementById('messages').textContent), { timeout: 10000 });
  notes.sentPublish = countOf(page, 'publish', (b) => b.status === 'publish') === 1;
  await page.browserContext().close();
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(26, 'Publish now or save as a draft; a draft published in WordPress is picked up', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + 'default Publish now; draft choice kept, confirmed, sent as status draft (no email link); back on the tab: public link picked up, draft choice locked; update sent as publish');
} catch (e) {
  record(26, 'Publish now or save as a draft; a draft published in WordPress is picked up', false, String(e && e.stack || e));
}

// ============================================================= CHECK 27
// Who can send updates: Setup's Form section keeps an allowed list; the
// builder says which approved updates were left out (never the address).
try {
  const notes = {};
  const state = SetupFake.sampleState(ADMIN_EMAIL);
  state.form = { exists: true, url: 'https://forms.gle/fake-form', accepting: true };
  const fake = SetupFake.create({ state });
  const page = await newPage({ width: 1280, mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await page.click('#setup-link');
  await page.waitForSelector('#form-allowed', { timeout: 10000 });
  notes.fieldShown = await page.evaluate(() => /350seattle\.org address/.test(document.getElementById('sec-form').textContent));
  await page.type('#form-allowed', 'guest@elsewhere.example; not-an-email');
  await page.click('#form-allowed-save');
  notes.badRefused = /Fix the highlighted box/.test(await waitStatus(page, 'sec-form', /Fix|Saved/)) &&
    await page.evaluate(() => document.getElementById('form-allowed').getAttribute('aria-invalid') === 'true') &&
    countOf(page, 'saveSettings') === 0;
  await page.$eval('#form-allowed', (i) => { i.value = ''; });
  await page.type('#form-allowed', 'guest@elsewhere.example, Pat <pat@x.org>');
  await page.click('#form-allowed-save');
  notes.saved = /Saved\. Updates from 2 extra addresses/.test(await waitStatus(page, 'sec-form', /Saved|said/)) &&
    countOf(page, 'saveSettings', (b) => b.settings && b.settings.allowedEmails === 'guest@elsewhere.example; pat@x.org') === 1;
  await page.browserContext().close();

  // The builder: approved updates from unknown senders are named, without the address
  const reply = JSON.parse(JSON.stringify(sample));
  reply.leftOut = [{ team: 'Rainier Beach Neighbors', headline: 'Block party' }];
  const fake2 = SetupFake.create({ state: SetupFake.sampleState(ADMIN_EMAIL) });
  const p2 = await newPage({ mock: setupMock(fake2, { items: Object.assign({ ok: true }, reply) }) });
  await p2.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(p2);
  await p2.waitForFunction(() => document.getElementById('home-new-issue'), { timeout: 10000 });
  await p2.click('#home-new-issue');
  await waitStep(p2, 2);
  await p2.click('#load-btn');
  await waitStep(p2, 3);
  notes.leftOutShown = await p2.evaluate(() => /Left out 1 update for this issue: "Block party" \(Rainier Beach Neighbors\)/.test(document.getElementById('messages').textContent) &&
    /Who else can send updates/.test(document.getElementById('messages').textContent) && !/@/.test(document.getElementById('messages').textContent));
  await p2.browserContext().close();
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(27, 'Who can send updates: allowed list in Setup; left-out updates named in the builder', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + 'bad address refused (nothing sent); list saved cleaned; builder names left-out updates without any address');
} catch (e) {
  record(27, 'Who can send updates: allowed list in Setup; left-out updates named in the builder', false, String(e && e.stack || e));
}

// ============================================================= CHECK 28
// Reminders: choose the day and time each one goes out.
try {
  const notes = {};
  const state = SetupFake.sampleState(ADMIN_EMAIL);
  state.form = { exists: true, url: 'https://forms.gle/fake-form', accepting: true };
  const fake = SetupFake.create({ state });
  const page = await newPage({ width: 1280, mock: setupMock(fake) });
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'networkidle0' });
  await signInHere(page);
  await page.waitForFunction(() => !document.getElementById('setup-link').hidden, { timeout: 10000 });
  await page.click('#setup-link');
  await page.waitForSelector('#rem-first-time', { timeout: 10000 });
  notes.prefilled = await page.evaluate(() => document.getElementById('rem-first').type === 'date' && document.getElementById('rem-first-time').type === 'time' &&
    document.getElementById('rem-first').value === '2026-12-06' && document.getElementById('rem-final').value === '2026-12-10' &&
    document.getElementById('rem-first-time').value === '09:00');
  // First after final is refused, nothing sent
  await setValue(page, '#rem-first', '2026-12-10');
  await setValue(page, '#rem-first-time', '18:00');
  await clickId(page, 'rem-save');
  notes.orderChecked = /Fix the highlighted/.test(await waitStatus(page, 'sec-reminders', /Fix|Saved/)) &&
    await page.evaluate(() => document.getElementById('rem-first').getAttribute('aria-invalid') === 'true' && /before the final one/.test(document.getElementById('rem-first-err').textContent)) &&
    countOf(page, 'saveSettings') === 0;
  await setValue(page, '#rem-first', '2026-12-04');
  await setValue(page, '#rem-first-time', '17:30');
  await setValue(page, '#rem-final-time', '07:15');
  await clickId(page, 'rem-save');
  notes.saved = /^Saved/.test(await waitStatus(page, 'sec-reminders', /^Saved|said/)) &&
    countOf(page, 'saveSettings', (b) => b.settings && b.settings.firstReminderDate === '2026-12-04' && b.settings.firstReminderTime === '17:30' &&
      b.settings.finalReminderDate === '2026-12-10' && b.settings.finalReminderTime === '07:15') === 1;
  await clickId(page, 'rem-auto');
  await waitStatus(page, 'sec-reminders', /Automatic reminders are/);
  notes.nextRun = await page.evaluate(() => /Next run: 2026-12-04 17:30/.test(document.getElementById('rem-auto-state').textContent));
  await page.browserContext().close();
  const failed = Object.entries(notes).filter(([, v]) => !v).map(([k]) => k);
  record(28, 'Reminders: choose the day and time each one goes out', failed.length === 0,
    (failed.length ? 'failed: ' + failed.join(', ') + '; ' : '') + 'days filled in from the deadline; first after final refused (nothing sent); chosen days and times saved; next run shows them');
} catch (e) {
  record(28, 'Reminders: choose the day and time each one goes out', false, String(e && e.stack || e));
}

await browser.close();
server.close();
results.sort((a, b) => a.n - b.n);
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
process.stdout.write(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed\n`);
process.exit(results.every((r) => r.pass) ? 0 : 1);
