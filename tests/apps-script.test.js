// Runs the Apps Script backend (apps-script/*.gs) in Node with fake Google
// and WordPress services, to check publishing and sample drafts.
//   node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'apps-script');
const CLIENT_ID = '197875624232-dcao2v3b8ti4tdj5ja4s5cqlee0qke97.apps.googleusercontent.com';

// A fresh backend with fake services. `site.posts` is the fake WordPress.
function backend({ props = {}, claims = {}, posts = [] } = {}) {
  const site = { posts: posts.map((p) => Object.assign({}, p)), requests: [], nextId: 500 };
  const properties = Object.assign({
    CLIENT_ID, WP_URL: 'https://350seattle.org', WP_USER: 'newsletter', WP_APP_PASSWORD: 'xxxx', WP_STATUS: 'publish'
  }, props);
  const tokenClaims = Object.assign({
    aud: CLIENT_ID, iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600),
    email: 'robin@350seattle.org', email_verified: 'true', hd: '350seattle.org'
  }, claims);
  const reply = (code, data) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(data) });
  const sandbox = {
    console: { log() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in properties ? properties[k] : null), setProperty() {} }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { base64Encode: (s) => Buffer.from(s).toString('base64') },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ text: s }) }) },
    UrlFetchApp: {
      fetch(url, opts = {}) {
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
          return url.endsWith('good-token') ? reply(200, tokenClaims) : reply(400, { error: 'invalid_token' });
        }
        const u = new URL(url);
        const route = u.pathname.replace('/wp-json/wp/v2', '');
        site.requests.push({ method: opts.method, route, payload: opts.payload ? JSON.parse(opts.payload) : null });
        if (opts.method === 'get' && route === '/posts') {
          return reply(200, site.posts.filter((p) => p.slug === u.searchParams.get('slug')));
        }
        if (opts.method === 'post' && route === '/posts') {
          const p = JSON.parse(opts.payload);
          const post = { id: site.nextId++, slug: p.slug, status: p.status, date_gmt: new Date().toISOString().slice(0, 19) };
          post.link = post.status === 'draft' ? 'https://350seattle.org/?p=' + post.id : 'https://350seattle.org/2026/12/06/' + p.slug + '/';
          site.posts.push(post);
          return reply(201, post);
        }
        const m = /^\/posts\/(\d+)$/.exec(route);
        if (opts.method === 'post' && m) {
          const post = site.posts.find((p) => p.id === Number(m[1]));
          Object.assign(post, JSON.parse(opts.payload).status ? { status: JSON.parse(opts.payload).status } : {});
          return reply(200, post);
        }
        return reply(404, { message: 'not found' });
      }
    }
  };
  vm.createContext(sandbox);
  for (const f of ['Api.gs', 'Wordpress.gs']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
  const post = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(Object.assign({ idToken: 'good-token' }, body)) } }).text);
  return { post, site };
}

const BOARD = { title: 'Sample (not public): December 2026', html: '<style>.n350-board{}</style><div class="n350-board">x</div>' };
const writes = (site) => site.requests.filter((r) => r.method === 'post');

test('the Apps Script files are plain, valid JavaScript with no secrets in them', () => {
  for (const f of ['Api.gs', 'Wordpress.gs']) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    new vm.Script(src, { filename: f });
    assert.ok(!/WP_APP_PASSWORD\s*[:=]\s*['"][^'"]+['"]/.test(src), f + ' has no password value');
    assert.ok(!/AKfycb|apps\.googleusercontent\.com/.test(src), f + ' has no deployment or client ID values');
  }
});

test('publishDraft saves a new sample as a draft, even when WP_STATUS is publish', () => {
  const { post, site } = backend();
  const r = post(Object.assign({ action: 'publishDraft', slug: 'sample-dec-26-newsletter' }, BOARD));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.status, 'draft');
  assert.match(r.url, /\?p=\d+$/);
  const created = writes(site);
  assert.equal(created.length, 1);
  assert.equal(created[0].payload.status, 'draft');
  assert.equal(created[0].payload.slug, 'sample-dec-26-newsletter');
});

test('publishDraft only accepts sample- addresses, and sends nothing otherwise', () => {
  const { post, site } = backend();
  const r = post(Object.assign({ action: 'publishDraft', slug: 'dec-26-newsletter' }, BOARD));
  assert.equal(r.ok, false);
  assert.match(r.error, /must use an address starting with "sample-"/);
  assert.equal(site.requests.length, 0, 'no WordPress requests at all');
});

test('publishDraft never changes a post that is already published', () => {
  const { post, site } = backend({ posts: [{ id: 42, slug: 'sample-dec-26-newsletter', status: 'publish', link: 'https://350seattle.org/2026/12/01/sample-dec-26-newsletter/', date_gmt: new Date().toISOString().slice(0, 19) }] });
  const r = post(Object.assign({ action: 'publishDraft', slug: 'sample-dec-26-newsletter' }, BOARD));
  assert.equal(r.ok, false);
  assert.match(r.error, /already uses the address/);
  assert.equal(writes(site).length, 0, 'no update sent');
});

test('publishDraft updates an existing sample draft and keeps it a draft', () => {
  const { post, site } = backend({ posts: [{ id: 43, slug: 'sample-dec-26-newsletter', status: 'draft', link: 'https://350seattle.org/?p=43' }] });
  const r = post(Object.assign({ action: 'publishDraft', slug: 'sample-dec-26-newsletter' }, BOARD));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.status, 'draft');
  assert.equal(r.postId, 43);
  assert.equal(writes(site)[0].payload.status, 'draft');
});

test('real publish is unchanged: uses WP_STATUS (publish or draft)', () => {
  const live = backend();
  const r1 = live.post({ action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html });
  assert.equal(r1.status, 'publish');
  assert.equal(writes(live.site)[0].payload.status, 'publish');
  const testing = backend({ props: { WP_STATUS: 'draft' } });
  assert.equal(testing.post({ action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html }).status, 'draft');
});

test('unknown requests are refused before anything is sent', () => {
  const { post, site } = backend();
  const r = post({ action: 'deleteEverything' });
  assert.deepEqual(r, { ok: false, error: 'That request wasn\'t recognized.' });
  assert.equal(site.requests.length, 0);
});

test('sign-in: wrong app, wrong Workspace or a bad token are refused', () => {
  assert.equal(backend().post({ action: 'items', idToken: 'bad-token' }).error, 'Please sign in again.');
  for (const claims of [{ aud: 'someone-else.apps.googleusercontent.com' }, { hd: '' }, { hd: 'gmail.com', email: 'robin@gmail.com' }, { email_verified: 'false' }]) {
    const r = backend({ claims }).post(Object.assign({ action: 'publishDraft', slug: 'sample-x' }, BOARD));
    assert.deepEqual(r, { ok: false, error: 'Please sign in with your 350 Seattle email.', reauth: true }, JSON.stringify(claims));
  }
  const noClient = backend({ props: { CLIENT_ID: '' } }).post({ action: 'items' });
  assert.match(noClient.error, /CLIENT_ID is missing/);
});
