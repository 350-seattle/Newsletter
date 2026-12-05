// Tile sizes chosen in the Arrange step: Small, Standard, Wide, Full width.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const N350 = require('../render-board.js');

const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'sample-data.json'), 'utf8'));
const css = fs.readFileSync(path.join(__dirname, '..', 'styles', 'board.css'), 'utf8');

function tiles(html) {
  return [...html.matchAll(/<li class="([^"]+)"/g)].map((m) => m[1]);
}

test('each tile gets its chosen size; featured defaults to wide, the rest to standard', () => {
  const items = N350.sanitizeItems(sample.items).items.slice(0, 5);
  items[0].featured = true;
  items[1].size = 'small';
  items[2].size = 'full';
  items[3].size = 'wide';
  items[4].size = 'nonsense" onclick="x';
  const out = tiles(N350.render(sample.issue, items, { css }).html);
  assert.match(out[0], /n350-tile--featured/);
  assert.match(out[0], /n350-size-wide/);
  assert.match(out[1], /n350-size-small/);
  assert.match(out[2], /n350-size-full/);
  assert.match(out[3], /n350-size-wide/);
  assert.match(out[4], /n350-size-standard/, 'an unknown size falls back to standard');
  assert.ok(!/onclick/.test(out.join(' ')));
});

test('a featured tile can be made smaller', () => {
  const items = N350.sanitizeItems(sample.items).items.slice(0, 2);
  items[1].featured = true;
  items[1].size = 'standard';
  const out = tiles(N350.render(sample.issue, items, { css }).html);
  assert.match(out[0], /n350-tile--featured .*n350-size-standard|n350-size-standard.*n350-tile--featured/);
});

test('the board CSS has a rule for every size, and wide/full span columns', () => {
  N350.SIZES.forEach((s) => assert.ok(css.includes('.n350-size-' + s), s));
  assert.match(css, /\.n350-tile\.n350-size-wide\s*\{\s*grid-column: span 2;/);
  assert.match(css, /\.n350-tile\.n350-size-full\s*\{\s*grid-column: 1 \/ -1;/);
  // Small and Standard undo the featured tile's two columns.
  assert.match(css, /\.n350-tile\.n350-size-small,\s*\.n350-board \.n350-tile\.n350-size-standard\s*\{\s*grid-column: auto;/);
});
