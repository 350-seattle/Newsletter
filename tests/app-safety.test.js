// Static checks on the builder code (part of acceptance check 8 and the
// "no AI, no CDN" constraints). The browser test in tests/e2e checks the
// running page.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('app.js');
const render = read('render-board.js');
const index = read('index.html');

test('no console output in the builder code', () => {
  for (const [name, src] of [['app.js', app], ['render-board.js', render]]) {
    assert.ok(!/\bconsole\s*\./.test(src), name + ' uses console');
  }
});

test('nothing is written to localStorage or cookies', () => {
  assert.ok(!/localStorage/.test(app), 'app.js must not use localStorage');
  assert.ok(!/document\.cookie/.test(app), 'app.js must not use cookies');
});

test('the sign-in is never put in storage, the URL or the page', () => {
  const lines = app.split('\n');
  lines.forEach((line, i) => {
    if (/sessionStorage\.setItem|history\.(push|replace)State|location\.(href|search)\s*=|\.innerHTML\s*=|textContent\s*=|setAttribute\(/.test(line)) {
      assert.ok(!/idToken|credential\.id/.test(line), 'line ' + (i + 1) + ' mixes the sign-in into storage/URL/DOM: ' + line.trim());
    }
  });
  // The saved state object has no sign-in field.
  const emptyState = app.slice(app.indexOf('function emptyState'), app.indexOf('// Small helpers'));
  assert.ok(!/token|credential/i.test(emptyState));
  // The credential is a plain in-memory variable.
  assert.match(app, /var credential = null;/);
});

test('there is no token form that could leak into a URL', () => {
  assert.ok(!/<form id="load-form"/.test(index));
  assert.ok(!/type="password"/.test(index));
});

test('requests use text/plain and send the sign-in in the body', () => {
  assert.match(app, /'Content-Type': 'text\/plain'/);
  assert.match(app, /action: 'items', idToken: credential\.idToken/);
  assert.match(app, /action: 'publish',\s*idToken: credential\.idToken/);
  assert.ok(!/\btoken: /.test(app), 'old token field is gone');
});

test('sign-in uses Google OpenID with state, nonce and the 350 domain, and no Google script', () => {
  assert.match(app, /response_type', 'id_token'/);
  assert.match(app, /q\.set\('state'/);
  assert.match(app, /q\.set\('nonce'/);
  assert.match(app, /q\.set\('hd', emailDomain\(\)\)/);
  assert.match(app, /claims\.nonce !== pendingSignIn\.nonce/);
  assert.match(app, /claims\.aud !== /);
  assert.match(app, /event\.origin === window\.location\.origin/);
  assert.ok(!/accounts\.google\.com\/gsi/.test(index + app), 'no Google Identity Services script');
  const cb = read('auth-callback.js');
  assert.match(cb, /history\.replaceState\(null, '', window\.location\.pathname\)/, 'callback wipes its own URL');
  assert.match(cb, /postMessage\(msg, window\.location\.origin\)/, 'callback only talks to this site');
  assert.ok(!/console|localStorage|sessionStorage|cookie/.test(cb));
});

test('no remote scripts, stylesheets or AI services', () => {
  assert.ok(!/<script[^>]+src="https?:/i.test(index), 'no CDN scripts');
  assert.ok(!/<link[^>]+href="https?:/i.test(index), 'no CDN stylesheets');
  for (const src of [app, render, index]) {
    assert.ok(!/openai|anthropic|claude|gemini|generativelanguage/i.test(src), 'no AI calls');
  }
});

test('sample mode never sends a real publish; its draft uses its own request, address and title', () => {
  const fn = app.slice(app.indexOf('function publishSampleDraft'), app.indexOf('// Sample mode only: a made-up address'));
  assert.match(fn, /action: 'publishDraft'/);
  assert.ok(!/action: 'publish'[,\s]/.test(fn), 'the sample path never asks for a real publish');
  assert.match(fn, /slug: sampleSlug\(\)/);
  assert.match(fn, /title: sampleTitle\(\)/);
  assert.match(app, /return \('sample-' \+ slug\)/);
  assert.match(app, /'Sample \(not public\): '/);
  // In sample mode the real publish request is never reached.
  const publish = app.slice(app.indexOf('  function publish() {'), app.indexOf('  function publishSampleDraft'));
  assert.ok(publish.indexOf('publishSampleDraft(btn, fragment);') < publish.indexOf("action: 'publish'"));
  assert.ok(publish.indexOf('if (state.demo) {') < publish.indexOf("action: 'publish'"), 'pretend publish returns first');
});

// ---- Setup and reminders: lead, admin and submitter emails stay private
// Code only: comments that explain the rules ("never localStorage") don't count.
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const setupJs = code(read('setup.js'));
const setupHelpers = code(read('setup-helpers.js'));
const setupFake = code(read('setup-fake.js'));

test('setup code stores nothing and logs nothing', () => {
  for (const [name, src] of [['setup.js', setupJs], ['setup-helpers.js', setupHelpers], ['setup-fake.js', setupFake]]) {
    assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(src), name + ' must not use browser storage');
    assert.ok(!/\bconsole\s*\./.test(src), name + ' must not log');
  }
  // The saved arrangement (sessionStorage) has no place for people's details.
  const emptyState = app.slice(app.indexOf('function emptyState'), app.indexOf('// Small helpers'));
  assert.ok(!/lead|admin|you|email/i.test(code(emptyState).replace(/emailImageUrl/g, '')), 'saved state has no lead/admin/email fields');
  // Who you are is a plain in-memory variable.
  assert.match(app, /var you = null;\s+\/\/ \{ email, isAdmin \} from the Apps Script, memory only/);
});

test('setup code never builds HTML from text and never puts details in the address bar', () => {
  assert.ok(!/\.innerHTML\s*=/.test(setupJs), 'setup.js uses textContent/el() only');
  assert.ok(!/insertAdjacentHTML|outerHTML\s*=|document\.write/.test(setupJs));
  assert.ok(!/location\.(href|search)\s*=|history\.(push|replace)State/.test(setupJs), 'setup.js never changes the URL');
  // The only addresses app.js puts in the hash are the page names.
  const hashWrites = code(app).match(/location\.hash\s*=(?!=)\s*[^;]+/g) || [];
  hashWrites.forEach((h) => assert.match(h, /=\s*'#(setup|steps|home)'$/, h));
});

test('home page code builds no HTML from text, never changes the address, shows no emails', () => {
  const homeJs = read('home.js');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|document\.write/.test(homeJs), 'home.js uses textContent/el() only');
  assert.ok(!/location\.|history\.(push|replace)State/.test(code(homeJs)), 'home.js never changes the URL');
  assert.ok(!/\bfetch\s*\(|localStorage|sessionStorage|console\./.test(code(homeJs)), 'talks only through api.call, stores nothing, logs nothing');
  assert.ok(/\^https:/.test(homeJs), 'issue links must be https');
});

test('the browser never sends email or calls Google services other than sign-in', () => {
  for (const [name, src] of [['setup.js', setupJs], ['app.js', app]]) {
    assert.ok(!/mailto:|gmail|sendBeacon|XMLHttpRequest|googleapis\.com|script\.google\.com/i.test(src), name);
  }
  assert.ok(!/\bfetch\s*\(/.test(setupJs), 'setup.js talks to the server only through api.call');
  // setup-fake.js never sends anything: no network at all.
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|sendBeacon|UrlFetchApp|MailApp|GmailApp/.test(setupFake));
});

test('the browser never chooses who an email goes to', () => {
  // Sending only names the kind (and force); recipients come from what the server saved.
  const sends = setupJs.match(/'sendReminders',\s*\{[^}]*\}/g) || [];
  assert.equal(sends.length, 1);
  assert.match(sends[0], /\{ kind: kind, force: force === true \}/);
  const previews = setupJs.match(/'reminderPreview',\s*\{[^}]*\}/g) || [];
  assert.equal(previews.length, 1);
  assert.match(previews[0], /\{ kind: kind \}/);
  assert.match(setupJs, /'sendTestReminder'\)/, 'the test reminder sends no address');
});

test('nothing reads submitters\' contact emails', () => {
  for (const src of [setupJs, app, setupFake]) {
    assert.ok(!/contactEmail|Contact Email|submitterEmail/i.test(src));
  }
  // Part F sends only ids and headlines.
  assert.match(app, /includedItems\(\)\.map\(function \(i\) \{ return \{ id: i\.id, headline: i\.headline \}; \}\)/);
});

test('server error text never shows an email address', () => {
  assert.match(app, /function replyError\(data\) \{\s+var said = typeof data\.error === 'string' \? N350\.removeEmails\(/);
  const N350 = require('../render-board.js');
  assert.equal(N350.removeEmails('Could not reach ana@example.org.'), 'Could not reach [email removed].');
});

test('no secrets in the new files', () => {
  for (const src of [setupJs, setupHelpers, setupFake]) {
    assert.ok(!/AKfycb|apps\.googleusercontent\.com|password\s*[:=]\s*['"][^'"]+/i.test(src));
  }
});

test('every browser script parses', () => {
  const vm = require('vm');
  for (const f of ['app.js', 'setup.js', 'setup-helpers.js', 'setup-fake.js', 'home.js', 'render-board.js', 'config.js']) {
    const p = require('path').join(__dirname, '..', f);
    if (!require('fs').existsSync(p)) continue;
    assert.doesNotThrow(() => new vm.Script(require('fs').readFileSync(p, 'utf8'), { filename: f }), f);
  }
});
