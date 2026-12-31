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
    Utilities: {
      base64Encode: (s) => Buffer.from(s).toString('base64'),
      // Like Apps Script: signed bytes (-128..127)
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')).map((x) => (x > 127 ? x - 256 : x))
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ text: s }) }) },
    UrlFetchApp: {
      fetch(url, opts = {}) {
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
          return url.endsWith('good-token') ? reply(200, tokenClaims) : reply(400, { error: 'invalid_token' });
        }
        const u = new URL(url);
        const route = u.pathname.replace('/wp-json/wp/v2', '');
        const binary = /^image\//.test(opts.contentType || '');
        site.requests.push({ method: opts.method, route, payload: opts.payload && !binary ? JSON.parse(opts.payload) : null,
          binary: binary ? { type: opts.contentType, length: opts.payload.length, disposition: opts.headers['Content-Disposition'] } : null });
        if (opts.method === 'post' && route === '/media') {
          if (site.refuseMedia) return reply(403, { message: 'Sorry, you are not allowed to upload files.' });
          const id = site.nextId++;
          const file = /filename="([^"]+)"/.exec(opts.headers['Content-Disposition'])[1];
          return reply(201, { id, source_url: 'https://350seattle.org/wp-content/uploads/2026/12/' + file });
        }
        if (opts.method === 'post' && /^\/media\/\d+$/.test(route)) return reply(200, { id: Number(route.split('/')[2]) });
        if (opts.method === 'get' && route === '/posts') {
          const slugs = (u.searchParams.get('slug') || '').split(',');
          const statuses = (u.searchParams.get('status') || 'publish').split(',');
          return reply(200, site.posts.filter((p) => slugs.includes(p.slug) && statuses.includes(p.status || 'publish') &&
            (!u.searchParams.get('categories') || !p.categories || p.categories.includes(Number(u.searchParams.get('categories'))))));
        }
        const del = /^\/posts\/(\d+)$/.exec(route);
        if (opts.method === 'delete' && del) {
          if (site.refuseDelete) return reply(403, { message: 'Sorry, you are not allowed to delete this post.' });
          const i = site.posts.findIndex((p) => p.id === Number(del[1]));
          const gone = site.posts.splice(i, 1)[0];
          return reply(200, { deleted: true, previous: gone });
        }
        if (opts.method === 'post' && route === '/posts') {
          const p = JSON.parse(opts.payload);
          // Like WordPress: an address still held by another post gets "-2".
          const taken = site.posts.some((x) => x.slug === p.slug);
          const post = { id: site.nextId++, slug: taken ? p.slug + '-2' : p.slug, status: p.status, categories: p.categories, date_gmt: new Date().toISOString().slice(0, 19) };
          post.link = post.status === 'draft' ? 'https://350seattle.org/?p=' + post.id : 'https://350seattle.org/2026/12/06/' + post.slug + '/';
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

test('publish follows the builder choice (now or draft) over WP_STATUS', () => {
  const pub = { action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html };
  const a = backend({ props: { WP_STATUS: 'draft' } });
  assert.equal(a.post(Object.assign({ status: 'publish' }, pub)).status, 'publish');
  const b = backend();
  assert.equal(b.post(Object.assign({ status: 'draft' }, pub)).status, 'draft');
  // A saved draft then published from the builder goes live (same post).
  const c = backend({ posts: [{ id: 50, slug: 'dec-26-newsletter', status: 'draft', categories: [16], link: 'https://350seattle.org/?p=50' }] });
  const r = c.post(Object.assign({ status: 'publish' }, pub));
  assert.deepEqual([r.ok, r.postId, writes(c.site)[0].payload.status], [true, 50, 'publish']);
  // A live issue is never turned back into a draft.
  const d = backend({ posts: [{ id: 51, slug: 'dec-26-newsletter', status: 'publish', categories: [16], link: 'https://350seattle.org/2026/12/09/dec-26-newsletter/', date_gmt: new Date().toISOString().slice(0, 19) }] });
  const r2 = d.post(Object.assign({ status: 'draft' }, pub));
  assert.equal(r2.ok, false);
  assert.match(r2.error, /already live/);
  assert.equal(writes(d.site).length, 0);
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

test('a deleted issue in the WordPress Trash is cleared, so the new post gets the same address', () => {
  const { post, site } = backend({ posts: [
    { id: 70, slug: 'dec-26-newsletter__trashed', status: 'trash', categories: [16] },
    { id: 71, slug: 'dec-26-newsletter', status: 'trash', categories: [16] },
    { id: 72, slug: 'dec-26-newsletter__trashed', status: 'trash', categories: [99] }
  ] });
  const r = post({ action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.url, 'https://350seattle.org/2026/12/06/dec-26-newsletter/', 'the address has no -2');
  const deletes = site.requests.filter((q) => q.method === 'delete').map((q) => q.route);
  assert.deepEqual(deletes, ['/posts/70', '/posts/71'], 'only Newsletters posts in the Trash, never another category');
  assert.ok(site.posts.some((p) => p.id === 72), 'the other category is left alone');
});

test('live posts and drafts are never deleted; a refused delete still publishes', () => {
  const recent = new Date().toISOString().slice(0, 19);
  const live = backend({ posts: [{ id: 80, slug: 'dec-26-newsletter', status: 'publish', categories: [16], date_gmt: recent, link: 'https://350seattle.org/2026/12/03/dec-26-newsletter/' }] });
  assert.equal(live.post({ action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html }).postId, 80, 'updates the live post');
  assert.equal(live.site.requests.filter((q) => q.method === 'delete').length, 0);
  const refused = backend({ posts: [{ id: 81, slug: 'dec-26-newsletter', status: 'trash', categories: [16] }] });
  refused.site.refuseDelete = true;
  const r = refused.post({ action: 'publish', slug: 'dec-26-newsletter', title: 'December 2026', html: BOARD.html });
  assert.equal(r.ok, true, 'publishing carries on');
  assert.match(r.url, /dec-26-newsletter-2\/$/, 'WordPress adds -2 when the Trash still holds the address');
});

test('findIssue looks up this issue on the website without changing anything', () => {
  const { post, site } = backend({ posts: [{ id: 90, slug: 'dec-26-newsletter', status: 'publish', categories: [16], link: 'https://350seattle.org/2026/12/09/dec-26-newsletter/' }] });
  const r = post({ action: 'findIssue', slug: 'dec-26-newsletter' });
  assert.deepEqual([r.ok, r.found, r.url, r.status, r.postId], [true, true, 'https://350seattle.org/2026/12/09/dec-26-newsletter/', 'publish', 90]);
  assert.equal(post({ action: 'findIssue', slug: 'jan-27-newsletter' }).found, false);
  assert.equal(post({ action: 'findIssue', slug: 'Bad Slug!' }).ok, false);
  assert.ok(site.requests.every((q) => q.method === 'get'), 'read only');
});

test('findIssue prefers the published post over a leftover draft, including a "-2" address', () => {
  const { post } = backend({ posts: [
    { id: 91, slug: 'dec-26-newsletter', status: 'draft', categories: [16], link: 'https://350seattle.org/?p=91' },
    { id: 92, slug: 'dec-26-newsletter-2', status: 'publish', categories: [16], link: 'https://350seattle.org/2026/12/09/dec-26-newsletter-2/' },
    { id: 93, slug: 'dec-26-newsletter', status: 'publish', categories: [3], link: 'https://350seattle.org/2026/12/09/other/' }
  ] });
  const r = post({ action: 'findIssue', slug: 'dec-26-newsletter' });
  assert.deepEqual([r.found, r.status, r.postId], [true, 'publish', 92]);
  const { post: post2 } = backend({ posts: [{ id: 91, slug: 'dec-26-newsletter', status: 'draft', categories: [16], link: 'https://350seattle.org/?p=91' }] });
  const d = post2({ action: 'findIssue', slug: 'dec-26-newsletter' });
  assert.deepEqual([d.found, d.status], [true, 'draft']);
});

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6]).toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 9]).toString('base64');
const upload = (extra) => Object.assign({ action: 'uploadBoardImage', slug: 'jan-27-newsletter', title: 'January 2027', alt: 'Tiles: Make Polluters Pay', type: 'image/jpeg', image: JPEG }, extra);

test('uploadBoardImage puts the picture in the Media Library and returns its address', () => {
  const { post, site } = backend();
  const r = post(upload());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.url, 'https://350seattle.org/wp-content/uploads/2026/12/jan-27-newsletter-news-board.jpg');
  const sent = site.requests.find((q) => q.route === '/media');
  assert.deepEqual(sent.binary, { type: 'image/jpeg', length: 10, disposition: 'attachment; filename="jan-27-newsletter-news-board.jpg"' });
  const meta = site.requests.find((q) => /^\/media\/\d+$/.test(q.route));
  assert.equal(meta.payload.alt_text, 'Tiles: Make Polluters Pay');
  assert.equal(meta.payload.title, 'January 2027 news board');
  assert.equal(post(upload({ type: 'image/png', image: PNG })).url.endsWith('-news-board.png'), true);
});

test('uploadBoardImage refuses anything that is not a PNG or JPEG, and sends nothing', () => {
  const { post, site } = backend();
  const bad = [
    upload({ type: 'image/gif' }),
    upload({ type: 'image/png' }), // JPEG bytes labelled PNG
    upload({ image: Buffer.from('<svg onload=alert(1)>').toString('base64') }),
    upload({ image: 'not base64!' }),
    upload({ image: '' }),
    upload({ image: 'A'.repeat(2600004) }),
    upload({ slug: '../etc' })
  ];
  bad.forEach((b) => assert.equal(post(b).ok, false, JSON.stringify(b).slice(0, 80)));
  assert.equal(site.requests.filter((q) => q.route.startsWith('/media')).length, 0);
});

test('uploadBoardImage explains a refused upload', () => {
  const { post, site } = backend();
  site.refuseMedia = true;
  const r = post(upload());
  assert.equal(r.ok, false);
  assert.match(r.error, /didn't accept the newsletter login.*not allowed to upload files/);
});
