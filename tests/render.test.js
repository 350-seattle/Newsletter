// Acceptance check 2: the board fragment has no scripts, no event
// handlers, no javascript: URLs and no email addresses. Plus escaping,
// link safety and CSS scoping.
//   node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const N350 = require('../render-board.js');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles', 'board.css'), 'utf8');
const sample = JSON.parse(fs.readFileSync(path.join(root, 'sample-data.json'), 'utf8'));
const OPTS = { css, fontBaseUrl: 'https://fonts.example.org/fonts/', assetBaseUrl: 'https://builder.example.org/' };

// Hostile data: every trick we could think of.
const hostileRaw = [
  {
    id: 'x1', team: '<script>alert(1)</script>', category: 'Take action',
    headline: '<img src=x onerror=alert(1)>Headline', summary: 'Write to jane.doe@example.org today',
    blurb: 'Para one "quoted" & <b>bold</b>\n\nContact: bob@example.com or <a href="javascript:alert(1)">click</a>',
    link: 'javascript:alert(1)', linkLabel: '" onmouseover="alert(1)', image: 'javascript:alert(2)', imageAlt: '"><script>x</script>',
    email: 'lead@example.org', contactEmail: 'someone@example.org'
  },
  {
    id: 'x2', team: 'Team', category: 'Events', headline: 'Data URL', summary: 's',
    blurb: 'b', link: 'data:text/html,<script>alert(1)</script>', image: 'data:image/svg+xml,<svg onload=alert(1)>'
  },
  {
    id: 'x3', team: 'Team', category: 'Events', headline: 'Mailto link', summary: 's', blurb: 'b',
    link: 'mailto:organizer@example.org', image: 'https://example.org/photo@2x.png', imageAlt: '"><script>x</script>'
  },
  {
    id: 'x4', team: 'Team', category: 'Events', headline: 'Email in URL', summary: 's', blurb: 'b',
    link: 'https://example.org/form?who=someone%40example.org', image: 'samples/bus.svg', imageAlt: 'Bus'
  },
  { id: 'x5', team: 'Team', category: 'Events', headline: 'VBScript', summary: 's', blurb: 'b', link: ' JaVaScRiPt:alert(1)' },
  { id: 'x6', team: 'Team', category: 'Events', headline: 'Normal', summary: 's', blurb: 'Say "javascript:" out loud',
    link: 'https://example.org/ok', linkLabel: '<b>Go</b>', image: 'http://example.org/old.jpg', imageAlt: 'ok' }
];

function renderAll(raw) {
  const issue = N350.sanitizeIssue({ title: 'Test issue', slug: 'test', date: '2026-12-01' }).issue;
  const clean = N350.sanitizeItems(raw);
  const items = clean.items.map((it, i) => Object.assign({}, it, { featured: i === 0 }));
  return { out: N350.render(issue, items, OPTS), warnings: clean.warnings, items };
}

function assertSafeFragment(fragment, allowed) {
  const lower = fragment.toLowerCase();
  assert.ok(!/<script/i.test(fragment), 'no <script> tags');
  assert.ok(!/<\/?(iframe|object|embed|form|input|button|meta|link|base)\b/i.test(fragment), 'no other active elements');
  // Any attribute whose name starts with "on", e.g. onerror= / onclick=
  assert.ok(!/<[^>]*\son[a-z]+\s*=/i.test(fragment), 'no on* attributes');
  assert.ok(!lower.includes('javascript:'), 'no javascript: URLs');
  assert.ok(!lower.includes('vbscript:'), 'no vbscript: URLs');
  assert.ok(!/(href|src)\s*=\s*"\s*data:/i.test(fragment), 'no data: URLs in links or images');
  const emails = fragment.match(/[A-Z0-9._%+'-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi) || [];
  assert.deepEqual(emails.filter((e) => !/\.(png|jpe?g|gif|webp|svg)$/i.test(e) && !(allowed || []).includes(e)), [], 'no email addresses except ones teams wrote in their text');
  assert.ok(!/%40[a-z0-9-]+\.[a-z]{2,}/i.test(fragment), 'no URL-encoded email addresses');
}

test('sample data board fragment is safe', () => {
  const issue = N350.sanitizeIssue(sample.issue).issue;
  const items = N350.sanitizeItems(sample.items).items;
  const { fragment } = N350.render(issue, items, OPTS);
  assertSafeFragment(fragment);
});

test('hostile data board fragment is safe', () => {
  const { out } = renderAll(hostileRaw);
  const written = ['jane.doe@example.org', 'bob@example.com'];
  assertSafeFragment(out.fragment, written);
  assertSafeFragment(out.html, written);
});

test('fragment is one <style> block followed by the board div, no page wrapper', () => {
  const { out } = renderAll(hostileRaw);
  assert.match(out.fragment, /^<style>\n[\s\S]*<\/style>\n<div class="n350-board"/);
  assert.equal((out.fragment.match(/<style/g) || []).length, 1, 'exactly one <style>');
  assert.ok(!/<(html|head|body)\b/i.test(out.fragment), 'no html/head/body');
  assert.ok(out.fragment.trim().endsWith('</div>'));
});

test('addresses teams write in their text are kept; contact fields and links still lose them', () => {
  const { warnings, items, out } = renderAll(hostileRaw);
  const json = JSON.stringify(items);
  assert.equal(items[0].summary, 'Write to jane.doe@example.org today', 'kept in the summary');
  assert.match(items[0].blurb, /Contact: bob@example\.com or/, 'kept in the blurb');
  assert.ok(out.html.includes('bob@example.com'), 'published on the board');
  assert.ok(!json.includes('lead@example.org'), 'unknown email field dropped');
  assert.ok(!json.includes('someone@example.org'));
  assert.ok(!('email' in items[0]) && !('contactEmail' in items[0]));
  assert.equal(items[2].link, '', 'mailto link removed');
  assert.equal(items[3].link, '', 'link containing an encoded email removed');
  assert.equal(items[2].image, 'https://example.org/photo@2x.png', 'file names with @ are not emails');
  const fields = warnings.map((w) => w.id + ':' + w.field);
  for (const f of ['x1:email', 'x1:contactEmail', 'x3:link', 'x4:link']) {
    assert.ok(fields.includes(f), 'warning for ' + f);
  }
  assert.ok(!fields.includes('x1:summary') && !fields.includes('x1:blurb'), 'no warning for addresses teams wrote');
  assert.ok(!JSON.stringify(warnings).match(/@example\.(org|com)/), 'warnings never repeat the address');
});

test('text is escaped, not interpreted', () => {
  const { out } = renderAll(hostileRaw);
  assert.ok(out.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(out.html.includes('&lt;img src=x onerror=alert(1)&gt;Headline'));
  assert.ok(out.html.includes('&quot;quoted&quot; &amp; &lt;b&gt;bold&lt;/b&gt;'));
  assert.ok(out.html.includes('alt="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"'));
});

test('only http(s) links and images are rendered; external links are safe', () => {
  const { out } = renderAll(hostileRaw);
  const hrefs = [...out.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  const srcs = [...out.html.matchAll(/src="([^"]*)"/g)].map((m) => m[1]);
  for (const u of hrefs.concat(srcs)) assert.match(u, /^https?:\/\//, u);
  const anchors = out.html.match(/<a\b[^>]*>/g) || [];
  assert.ok(anchors.length > 0);
  for (const a of anchors) {
    assert.match(a, /target="_blank"/);
    assert.match(a, /rel="noopener noreferrer"/);
  }
  assert.ok(srcs.includes('https://builder.example.org/samples/bus.svg'), 'relative sample images become absolute');
});

test('tiles use <details>/<summary> with the required content', () => {
  const issue = N350.sanitizeIssue(sample.issue).issue;
  const items = N350.sanitizeItems(sample.items).items;
  const { html } = N350.render(issue, items, OPTS);
  const tiles = html.match(/<li class="n350-tile[\s\S]*?<\/li>/g);
  assert.equal(tiles.length, items.length);
  tiles.forEach((tile) => {
    assert.match(tile, /<details class="n350-details"><summary class="n350-summary">[\s\S]*<\/summary>/);
    assert.match(tile, /class="n350-team"/);
    assert.doesNotMatch(tile, /n350-category/, 'no category on tiles');
    assert.match(tile, /class="n350-headline"/);
    assert.match(tile, /<div class="n350-card-text"><p>/);
    assert.match(tile, /class="n350-button"/);
  });
  assert.equal((html.match(/n350-tile--text/g) || []).length, 1, 'one tile without an image');
  assert.ok(html.includes('December 1st, 2026'));
});

test('featured item comes first', () => {
  const issue = { title: 'T', slug: 't', date: '2026-12-01' };
  const items = N350.sanitizeItems(sample.items).items;
  items[5].featured = true;
  const { html } = N350.render(issue, items, OPTS);
  const first = html.match(/<li class="([^"]*)"[\s\S]*?n350-headline">([^<]*)/);
  assert.match(first[1], /n350-tile--featured/);
  assert.equal(first[2], N350.escapeHtml(items[5].headline));
});

// Minimal CSS walker: yields every selector list, descending into
// @media / @container / @supports blocks.
function selectors(cssText) {
  const out = [];
  const src = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  function walk(s) {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open === -1) break;
      const prelude = s.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < s.length && depth) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
      const body = s.slice(open + 1, j - 1);
      if (/^@(media|container|supports)/.test(prelude)) walk(body);
      else if (/^@font-face/.test(prelude)) { /* not a selector */ }
      else out.push(prelude);
      i = j;
    }
  }
  walk(src);
  return out;
}

test('every CSS selector is scoped to .n350-board', () => {
  const processed = N350.processCss(css, { realFonts: { newKansas: true, avantGarde: true } });
  const list = selectors(processed);
  assert.ok(list.length > 30);
  for (const sel of list) {
    for (const part of sel.split(',')) {
      assert.match(part.trim(), /^\.n350-board(?![\w-])/, 'unscoped selector: ' + part.trim());
    }
  }
});

test('CSS brand variables sit at the top of board.css', () => {
  const firstRule = css.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(firstRule, /^\.n350-board \{\s*--n350-clean-air: #0081CC;/);
  for (const v of ['--n350-no-more-coal: #000000', '--n350-clean-ocean: #4254B0', '--n350-foggy-seattle: #E8E6E0', '--n350-lichen: #D6E4DA', '--n350-font-header', '--n350-font-accent', '--n350-font-body']) {
    assert.ok(css.includes(v), v);
  }
});

test('font URLs point at FONT_BASE_URL and optional fonts are off by default', () => {
  const p = N350.processCss(css, { fontBaseUrl: 'https://fonts.example.org/fonts/' });
  assert.ok(p.includes('url("https://fonts.example.org/fonts/cal-sans-latin-400-normal.woff2")'));
  assert.ok(!p.includes('../fonts/'));
  assert.ok(!p.includes('new-kansas'), 'New Kansas block removed when off');
  const on = N350.processCss(css, { fontBaseUrl: 'https://f.example/', realFonts: { newKansas: true } });
  assert.ok(on.includes('https://f.example/new-kansas-extraswash.woff2'));
});

test('validate: errors and warnings', () => {
  const base = { id: 'a', team: 'T', category: 'C', headline: 'H', summary: 'S', blurb: 'B', link: 'https://e.org', image: 'https://e.org/i.jpg', imageAlt: 'alt' };
  const v = N350.validate({ slug: 's' }, [
    Object.assign({}, base),
    Object.assign({}, base, { headline: '', link: 'http://e.org' }),
    Object.assign({}, base, { id: 'c', summary: 'x'.repeat(161), blurb: Array(151).fill('w').join(' '), image: '', imageAlt: '' }),
    Object.assign({}, base, { id: 'd', imageAlt: '', summary: '', link: '' })
  ]);
  const errs = v.errors.map((e) => e.message).join('\n');
  assert.match(errs, /share the id "a"/);
  assert.match(errs, /no headline/);
  assert.match(errs, /not a secure web address/);
  assert.match(errs, /no one-sentence summary/);
  assert.match(errs, /no link/);
  const warns = v.warnings.map((w) => w.message).join('\n');
  assert.match(warns, /161 characters/);
  assert.match(warns, /151 words/);
  assert.match(warns, /no image/);
  assert.match(warns, /no alt text/);
  const few = N350.validate({}, [base]);
  assert.match(few.warnings.map((w) => w.message).join(), /Only 1 item is included/);
});

test('weekly summary: rendered under the board, escaped, emails removed', () => {
  const raw = { title: 'T', slug: 't', date: '2026-12-01',
    weekSummary: 'Big week! <script>alert(1)</script>\n\nEmail me at volunteer@example.org & join us.' };
  const clean = N350.sanitizeIssue(raw);
  assert.ok(clean.warnings.some((w) => w.field === 'weekSummary'), 'warns about the removed address');
  const items = N350.sanitizeItems(sample.items).items;
  const { html, fragment } = N350.render(clean.issue, items, OPTS);
  assertSafeFragment(fragment);
  assert.match(html, /<section class="n350-recap"[^>]*><h2 class="n350-heading">In summary&hellip;<\/h2><div class="n350-recap-text"><p>Big week! &lt;script&gt;/);
  assert.ok(html.indexOf('n350-recap') > html.indexOf('</ul>'), 'summary comes after the board');
  assert.equal((html.match(/<div class="n350-recap-text"><p>[\s\S]*?<\/div>/)[0].match(/<p>/g) || []).length, 2, 'two paragraphs');
  // even an unsanitized issue never leaks an address
  assert.ok(!N350.render(raw, items, OPTS).html.includes('volunteer@example.org'));
});

test('weekly summary: no section when empty; validation warnings', () => {
  const items = N350.sanitizeItems(sample.items).items;
  assert.ok(!N350.render({ slug: 't' }, items, OPTS).html.includes('n350-recap'));
  const msgs = (issue) => N350.validate(issue, items).warnings.map((w) => w.message).join('\n');
  assert.match(msgs({ slug: 't' }), /no weekly summary/);
  assert.match(msgs({ slug: 't', weekSummary: Array(121).fill('word').join(' ') }), /121 words/);
  assert.match(msgs({ slug: 't', weekSummary: 'See www.example.org' }), /contains a web address/);
  assert.equal(N350.validate({ slug: 't', weekSummary: 'A fine week.' }, items).errors.length, 0, 'never blocks publishing');
});

test('sheetLinks: private Sheet links only', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
  const ok = N350.sheetLinks(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing#gid=42`);
  assert.equal(ok.ok, true);
  assert.equal(ok.embedUrl, `https://docs.google.com/spreadsheets/d/${id}/edit?rm=minimal#gid=42`);
  assert.equal(ok.openUrl, `https://docs.google.com/spreadsheets/d/${id}/edit#gid=42`);
  assert.equal(N350.sheetLinks(`https://docs.google.com/spreadsheets/u/1/d/${id}/htmlview`).embedUrl,
    `https://docs.google.com/spreadsheets/d/${id}/edit?rm=minimal`);
  assert.deepEqual(N350.sheetLinks(''), { ok: false, reason: 'missing' });
  assert.equal(N350.sheetLinks(`https://docs.google.com/spreadsheets/d/e/2PACX-${id}/pubhtml`).reason, 'published');
  assert.equal(N350.sheetLinks(`https://docs.google.com/spreadsheets/d/${id}/pub?output=csv`).reason, 'published');
  for (const bad of ['http://docs.google.com/spreadsheets/d/' + id, 'https://evil.example/spreadsheets/d/' + id,
    'https://docs.google.com.evil.example/spreadsheets/d/' + id, 'javascript:alert(1)', 'https://docs.google.com/document/d/' + id]) {
    assert.equal(N350.sheetLinks(bad).reason, 'not-a-sheet', bad);
  }
});

test('whole EveryAction email: a complete, safe email document', () => {
  const issue = N350.sanitizeIssue({ title: 'December <b>2026</b>', slug: 'dec-26-newsletter', date: '2026-12-01',
    weekSummary: 'Big week! Write to me at volunteer@example.org.\n\nSecond paragraph.' }).issue;
  const items = N350.sanitizeItems(hostileRaw).items;
  const r = N350.buildEmailHtml(issue, items, { boardUrl: 'https://350seattle.org/2026/12/06/dec-26-newsletter/', imageUrl: 'https://example.org/board.png' });
  const html = r.html;
  assert.match(html, /^<!doctype html>\n<html lang="en">/);
  assert.match(html, /<title>350 Seattle Newsletter: December &lt;b&gt;2026&lt;\/b&gt;<\/title>/);
  assert.ok(!/<script/i.test(html), 'no script');
  // Look at attribute names only: quoted values (alt text, links) are
  // escaped text and may legitimately quote words like "onerror=".
  const tagsOnly = (html.match(/<[a-z][^>]*>/gi) || []).map((t) => t.replace(/"[^"]*"/g, '""')).join('\n');
  assert.ok(!/\son[a-z]+\s*=/i.test(tagsOnly), 'no on* attributes');
  assert.ok(!/<\s*img[^>]*\salt="[^"]*[<>][^"]*"/i.test(html), 'alt text has no raw angle brackets');
  assert.ok(!/javascript:/i.test(html), 'no javascript: URLs');
  const emails = (html.match(/[A-Z0-9._%+'-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi) || []).filter((e) => !/\.(png|jpe?g|gif)$/i.test(e));
  assert.deepEqual(emails.filter((e) => e !== 'jane.doe@example.org'), [], 'only the address a team wrote in its summary; none from the week summary or contact fields');
  assert.ok(html.includes('<strong>&lt;img src=x onerror=alert(1)&gt;Headline</strong>'), 'item text is escaped');
  const links = [...html.matchAll(/(href|src)="([^"]*)"/g)].map((m) => m[2]);
  links.forEach((u) => assert.match(u, /^https:\/\//, u));
  // Title, image with alt text, summary, button, email-safe layout
  assert.match(html, /<h1[^>]*>350 Seattle<\/h1>/);
  assert.match(html, /<img src="https:\/\/example\.org\/board\.png" width="568" alt="[^"]+"/);
  assert.match(html, /<h2[^>]*>In summary&hellip;<\/h2>/);
  assert.equal((html.match(/<p style="margin:0 0 14px;[^"]*">/g) || []).length, 2, 'summary paragraphs');
  assert.match(html, />Read the full newsletter on our website<\/a>/);
  assert.match(html, /role="presentation"/);
  assert.match(html, /width="600"/);
  assert.ok(!/<link\b|@import|<style>[\s\S]*url\(/i.test(html), 'no outside stylesheets or fonts');
});

test('the email has a small note above the linked news board saying tiles open the issue on the website', () => {
  const clean = N350.sanitizeItems(sample.items).items;
  const linked = N350.buildEmailHtml(sample.issue, clean, { boardUrl: 'https://350seattle.org/2026/12/06/dec-26-newsletter/', imageUrl: 'https://example.org/board.png' }).html;
  const note = linked.indexOf('Click any tile on the news board to read this issue on our website.');
  assert.ok(note > 0, 'note shown');
  assert.ok(note < linked.indexOf('<img src="https://example.org/board.png"'), 'note sits above the board');
  // Not shown until the board is published (the picture isn't a link yet)
  const unlinked = N350.buildEmailHtml(sample.issue, clean, { boardUrl: null, imageUrl: 'https://example.org/board.png' }).html;
  assert.ok(!/Click any tile/.test(unlinked));
});

test('the EveryAction email has the required unsubscribe and address merge codes', () => {
  const issue = { title: 'December 2026', slug: 'dec-26-newsletter' };
  const opts = { boardUrl: 'https://350seattle.org/2026/12/06/dec-26-newsletter/', imageUrl: 'https://example.org/board.png' };
  const r = N350.buildEmailHtml(issue, [], opts);
  assert.match(r.html, /\{\{UnsubscribeLink\}\}/);
  assert.match(r.html, /\{\{OrganizationAddress\}\}/);
  const custom = N350.buildEmailHtml(issue, [], Object.assign({ footer: { unsubscribe: '{{Unsubscribe}}', address: '{{Org.Address}}' } }, opts));
  assert.match(custom.html, /\{\{Unsubscribe\}\}/);
  assert.match(custom.html, /\{\{Org\.Address\}\}/);
  const bad = N350.buildEmailHtml(issue, [], Object.assign({ footer: { unsubscribe: '<a href="javascript:x">', address: 'Main St' } }, opts));
  assert.doesNotMatch(bad.html, /javascript:|Main St/);
  assert.match(bad.html, /\{\{UnsubscribeLink\}\}/);
});

test('category from an older Sheet is ignored everywhere (board, card, email)', () => {
  const raw = [{ id: 'row-2', team: 'Climate Justice', category: 'Secret Category Name', headline: 'Rally Friday', summary: 's', blurb: 'b', link: 'https://example.org/' }];
  const clean = N350.sanitizeItems(raw);
  assert.equal(clean.items[0].category, undefined);
  const out = N350.render({ title: 'December 2026', slug: 'dec-26-newsletter' }, clean.items, {});
  assert.ok(!out.html.includes('Secret Category Name'));
  const email = N350.buildEmailHtml({ title: 'December 2026', slug: 'dec-26-newsletter' }, clean.items, { boardUrl: 'https://350seattle.org/x/', imageUrl: 'https://example.org/b.png' });
  assert.ok(!email.html.includes('Secret Category Name'));
  assert.ok(!N350.buildEmail({ slug: 'dec-26-newsletter' }, clean.items, 'https://350seattle.org/x/').text.includes('SECRET'));
});

test('Google Drive share links become direct image addresses; other links are left alone', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123';
  const want = 'https://lh3.googleusercontent.com/d/' + id + '=w1600';
  [
    'https://drive.google.com/file/d/' + id + '/view?usp=sharing',
    'https://drive.google.com/file/d/' + id + '/view?usp=drive_link',
    'https://drive.google.com/file/u/0/d/' + id + '/view',
    'https://drive.google.com/open?id=' + id,
    'https://drive.google.com/uc?export=view&id=' + id,
    'https://docs.google.com/uc?id=' + id,
    'https://drive.google.com/thumbnail?id=' + id + '&sz=w1000'
  ].forEach((u) => assert.equal(N350.driveImageUrl(u), want, u));
  ['https://example.org/photo.jpg', 'https://drive.google.com/drive/folders/abc', 'https://evil.example/file/d/' + id + '/view', 'https://drive.google.com.evil.example/file/d/' + id]
    .forEach((u) => assert.equal(N350.driveImageUrl(u), u, u));
  const out = N350.sanitizeItems([{ id: 'a', headline: 'h', image: 'https://drive.google.com/file/d/' + id + '/view?usp=sharing' }]);
  assert.equal(out.items[0].image, want);
});
