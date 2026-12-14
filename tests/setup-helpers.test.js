// Pure helpers for the Setup and reminders page.
//   node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../setup-helpers.js');

test('slug from title: all twelve months', () => {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const short = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  months.forEach((m, i) => {
    assert.equal(S.slugFromTitle(m + ' 2026'), short[i] + '-26-newsletter', m);
    assert.equal(S.slugFromTitle(m.slice(0, 3) + ' 2027'), short[i] + '-27-newsletter', m + ' (short)');
  });
  assert.equal(S.slugFromTitle('December 2026 (sample)'), 'dec-26-newsletter');
  assert.equal(S.slugFromTitle('350 Seattle newsletter, Sept. 2030'), 'sep-30-newsletter');
});

test('slug from title: no suggestion when the title does not parse', () => {
  for (const t of ['', 'Holiday special', 'December', '2026', 'Dec 26', 'Decimal 2026', 'Mayhem 2026', 'Winter 2026']) {
    assert.equal(S.slugFromTitle(t), '', JSON.stringify(t));
  }
});

test('email lists: parsing and validation', () => {
  assert.deepEqual(S.parseEmailList('ana@example.org, ben@example.org'), { emails: ['ana@example.org', 'ben@example.org'], invalidCount: 0 });
  assert.deepEqual(S.parseEmailList(' ana@example.org ,, ANA@example.org ; cam@example.org\n'), { emails: ['ana@example.org', 'cam@example.org'], invalidCount: 0 });
  assert.equal(S.parseEmailList('ana@example, ben, @x.org, a b@x.org, ok@x.org').invalidCount, 4);
  assert.deepEqual(S.parseEmailList('Ben Ortiz <ben@example.org>;cam@example.org; mailto:dana@example.org;BEN@example.org'), { emails: ['ben@example.org', 'cam@example.org', 'dana@example.org'], invalidCount: 0 });
  assert.deepEqual(S.parseEmailList(''), { emails: [], invalidCount: 0 });
  assert.equal(S.isEmail('lead@350seattle.org'), true);
  assert.equal(S.isEmail('lead@350seattle'), false);
});

test('team validation', () => {
  const ok = { name: 'Climate Action', leadNames: 'Ana, Ben', leadEmails: 'ana@example.org, ben@example.org', active: true };
  assert.equal(S.validateTeams([ok]).count, 0);
  const r = S.validateTeams([
    ok,
    { name: 'climate action', leadEmails: '' },
    { name: '', leadEmails: 'x@example.org' },
    { name: 'Example Team 1 (replace)', leadEmails: '' },
    { name: 'x'.repeat(81), leadEmails: '' },
    { name: 'Many leads', leadNames: Array.from({ length: 80 }, (_, i) => 'Lead ' + i).join('; '), leadEmails: Array.from({ length: 80 }, (_, i) => 'lead' + i + '@x.org').join('; ') },
    { name: 'Bad email', leadEmails: 'a@x.org, nope' }
  ]);
  assert.match(r.rows[1].name, /already has this name \(row 1\)/);
  assert.match(r.rows[2].name, /Give this team a name/);
  assert.match(r.rows[3].name, /Replace this example row/);
  assert.match(r.rows[4].name, /80 characters/);
  assert.ok(!r.rows[5] || (!r.rows[5].leadEmails && !r.rows[5].leadNames), 'no limit on the number of leads');
  assert.match(r.rows[6].leadEmails, /isn't a complete email address/);
  // Messages never repeat an address.
  assert.ok(!/@/.test(JSON.stringify(r.rows)));
});

test('issue validation: title, slug, deadline', () => {
  const good = { issueTitle: 'December 2026', issueSlug: 'dec-26-newsletter', deadline: '2026-12-11' };
  assert.deepEqual(S.validateIssue(good, '2026-12-01'), { errors: {}, warnings: {} });
  assert.match(S.validateIssue(Object.assign({}, good, { deadline: '2026-11-30' }), '2026-12-01').warnings.deadline, /in the past/);
  assert.equal(Object.keys(S.validateIssue(Object.assign({}, good, { deadline: '2026-11-30' }), '2026-12-01').errors).length, 0, 'past is a warning only');
  for (const slug of ['Dec-26', 'dec--26', 'dec 26', '-dec', 'dec-', 'x'.repeat(81)]) {
    assert.ok(S.validateIssue(Object.assign({}, good, { issueSlug: slug })).errors.issueSlug, slug);
  }
  assert.ok(S.validateIssue(Object.assign({}, good, { deadline: '2026-02-30' })).errors.deadline);
  assert.ok(S.validateIssue(Object.assign({}, good, { issueTitle: 'x'.repeat(81) })).errors.issueTitle);
});

test('reminder validation', () => {
  const good = { firstReminderDate: '2026-12-06', firstReminderTime: '09:00', finalReminderDate: '2026-12-10', finalReminderTime: '17:30',
    deadline: '2026-12-11', coordinatorEmail: 'news@example.org',
    reminderSubject: '{issueTitle}: due {deadline}', reminderBody: 'Hi {leadNames}, form: {formLink}' };
  assert.deepEqual(S.validateReminders(good).errors, {});
  assert.deepEqual(S.validateReminders(Object.assign({}, good, { firstReminderTime: '9:00' })).errors, {}, 'one-digit hours are fine');
  assert.ok(S.validateReminders(Object.assign({}, good, { firstReminderDate: '' })).errors.firstReminderDate);
  assert.ok(S.validateReminders(Object.assign({}, good, { firstReminderDate: '2026-02-30' })).errors.firstReminderDate);
  assert.ok(S.validateReminders(Object.assign({}, good, { finalReminderTime: '25:00' })).errors.finalReminderTime);
  assert.ok(S.validateReminders(Object.assign({}, good, { firstReminderDate: '2026-12-10', firstReminderTime: '18:00' })).errors.firstReminderDate, 'first after final');
  assert.ok(S.validateReminders(Object.assign({}, good, { finalReminderDate: '2026-12-12' })).errors.finalReminderDate, 'after the deadline');
  assert.equal(S.timeOf('7:05'), '07:05');
  assert.ok(S.validateReminders(Object.assign({}, good, { coordinatorEmail: 'nope' })).errors.coordinatorEmail);
  assert.ok(S.validateReminders(Object.assign({}, good, { reminderBody: 'No link here' })).errors.reminderBody);
});

test('sections: up to 15 suggestions of up to 40 characters, no repeats', () => {
  assert.equal(S.validateSections(['Events', 'Action Alerts', '']).count, 0);
  assert.deepEqual(S.validateSections(['Events', '', ' Action Alerts ']).clean, ['Events', 'Action Alerts']);
  const r = S.validateSections(['Events', 'events', 'x'.repeat(41)]);
  assert.match(r.items[1], /already in the list/);
  assert.match(r.items[2], /40 characters/);
  assert.match(S.validateSections(Array.from({ length: 16 }, (_, i) => 'S' + i)).general, /at most 15/);
});

test('admin list', () => {
  assert.equal(S.validateAdmins('one@example.org, two@example.org'), '');
  assert.match(S.validateAdmins(''), /at least one admin/);
  assert.match(S.validateAdmins('one@example.org, oops'), /isn't a complete/);
});

test('placeholder rendering', () => {
  const values = { team: 'Climate Action', leadNames: 'Ana, Ben', deadline: 'December 11, 2026', issueTitle: 'December 2026', formLink: 'https://forms.gle/example' };
  assert.equal(S.renderPlaceholders('Hi {leadNames}, send {team}\'s update for {issueTitle} by {deadline}: {formLink}', values),
    'Hi Ana, Ben, send Climate Action\'s update for December 2026 by December 11, 2026: https://forms.gle/example');
  assert.equal(S.renderPlaceholders('{unknown} and {team}', values), '{unknown} and Climate Action');
  assert.equal(S.renderPlaceholders('<b>{team}</b>', { team: '<script>' }), '<b><script></b>', 'plain text: the page shows it with textContent');
  assert.equal(S.prettyDate('2026-12-11'), 'December 11, 2026');
  assert.equal(S.todayIso(new Date(2026, 0, 5)), '2026-01-05');
});
