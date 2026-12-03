// The in-memory fake of the setup/reminder backend (sample mode and the
// browser tests' fake web app). It must follow the contract.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../setup-fake.js');

const ADMIN = 'admin@350seattle.org';
function fresh(options) {
  const state = F.emptyState();
  state.settings.adminEmails = ADMIN;
  return F.create({ state, options });
}

test('me and admin-only actions', () => {
  const f = fresh();
  assert.deepEqual(f.handle('me', {}, ADMIN), { ok: true, you: { email: ADMIN, isAdmin: true } });
  assert.deepEqual(f.handle('me', {}, 'vol@350seattle.org').you.isAdmin, false);
  const r = f.handle('adminState', {}, 'vol@350seattle.org');
  assert.deepEqual(r, { ok: false, error: 'Only newsletter admins can do that.', forbidden: true });
  assert.equal(f.handle('markSent', { items: [{ id: 'row-2', headline: 'x' }] }, 'vol@350seattle.org').marked, 1, 'any 350 account can mark sent');
});

test('get started: tabs, teams, Form, issue', () => {
  const f = fresh();
  assert.deepEqual(f.handle('buildTabs', {}, ADMIN).created.length, 6);
  assert.deepEqual(f.handle('buildTabs', {}, ADMIN).created, [], 'only creates missing tabs');
  assert.match(f.handle('createForm', {}, ADMIN).error, /active team/);
  const t = f.handle('saveTeams', { teams: [{ name: 'Climate Action', leadNames: 'Ana', leadEmails: 'ana@example.org', active: true }] }, ADMIN);
  assert.equal(t.formUpdated, false, 'no Form yet');
  const form = f.handle('createForm', {}, ADMIN);
  assert.match(form.url, /^https:\/\/forms\.gle\//);
  assert.equal(f.handle('setFormOpen', { open: false }, ADMIN).accepting, false);
  assert.equal(f.handle('saveTeams', { teams: [{ name: 'Climate Action', active: true }] }, ADMIN).formUpdated, true);
  f.handle('saveSettings', { settings: { issueTitle: 'December 2026', issueSlug: 'dec-26-newsletter', deadline: '2026-12-11' } }, ADMIN);
  const s = f.handle('adminState', {}, ADMIN);
  assert.equal(s.sheet.tabsBuilt, true);
  assert.equal(s.form.exists, true);
  assert.equal(s.settings.issueSlug, 'dec-26-newsletter');
});

test('a failed Form update is reported as a warning', () => {
  const f = fresh({ failFormUpdate: true });
  f.handle('saveTeams', { teams: [{ name: 'A', active: true }] }, ADMIN);
  f.handle('createForm', {}, ADMIN);
  const r = f.handle('saveTeams', { teams: [{ name: 'A', active: true }, { name: 'B', active: true }] }, ADMIN);
  assert.equal(r.formUpdated, false);
  assert.match(r.warning, /couldn't be updated/);
});

test('reminders: preview, send, needsForce, test, automatic', () => {
  const f = F.create({ state: F.sampleState(ADMIN) });
  const p = f.handle('reminderPreview', { kind: 'first' }, ADMIN);
  assert.deepEqual(p.recipients.map((r) => r.team), ['Climate Justice', 'Civic Action Team', 'Transportation']);
  assert.deepEqual(p.skipped, [{ team: 'Art Builds', reason: 'No lead email' }]);
  assert.equal(p.alreadySent, null);
  assert.match(p.body, /Ana/);
  const final = f.handle('reminderPreview', { kind: 'final' }, ADMIN);
  assert.ok(final.skipped.some((s) => s.reason === 'Already sent an update'));
  const quota = p.quotaLeft;
  const sent = f.handle('sendReminders', { kind: 'first' }, ADMIN);
  assert.equal(sent.sent.length, 3);
  assert.equal(f.handle('adminState', {}, ADMIN).reminders.quotaLeft, quota - 4);
  const again = f.handle('sendReminders', { kind: 'first' }, ADMIN);
  assert.equal(again.ok, false);
  assert.equal(again.needsForce, true);
  assert.match(again.error, /already sent on/);
  assert.ok(f.handle('reminderPreview', { kind: 'first' }, ADMIN).alreadySent.when);
  assert.equal(f.handle('sendReminders', { kind: 'first', force: true }, ADMIN).ok, true);
  assert.equal(f.handle('sendTestReminder', {}, ADMIN).sentTo, ADMIN);
  const auto = f.handle('setAutomaticReminders', { on: true }, ADMIN);
  assert.equal(auto.automatic, true);
  assert.equal(auto.nextRun, '2026-12-06 9:00 AM');
  assert.equal(f.handle('setAutomaticReminders', { on: false }, ADMIN).nextRun, '');
});

test('starting a new issue resets who has submitted', () => {
  const f = F.create({ state: F.sampleState(ADMIN) });
  f.handle('saveSettings', { settings: { issueOpens: '2027-01-01' } }, ADMIN);
  assert.ok(f.handle('adminState', {}, ADMIN).teams.every((t) => !t.submitted));
});
