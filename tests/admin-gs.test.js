// Runs apps-script/Admin.gs (with Api.gs and Setup.gs) in Node against a
// fake Sheet laid out like the real one (Teams, Lists, Settings, Form
// Responses 1), to check the Setup page reads and writes real values.
//   node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'apps-script');
const CLIENT_ID = 'test-client.apps';

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.rows[this.r - 1 + i] || [];
      out.push(Array.from({ length: this.nc }, (_, j) => (row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j])));
    }
    return out;
  }
  setValues(v) {
    v.forEach((row, i) => row.forEach((x, j) => this.sheet.set(this.r + i, this.c + j, x)));
    return this;
  }
  setValue(x) { this.sheet.set(this.r, this.c, x); return this; }
  getValue() { return this.getValues()[0][0]; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet.set(this.r + i, this.c + j, ''); return this; }
}
['setNumberFormat', 'setBackground', 'setFontWeight', 'setFontColor', 'setWrap', 'setVerticalAlignment',
  'setFontStyle', 'setDataValidation', 'setFontSize', 'merge', 'setHorizontalAlignment'].forEach((m) => { Range.prototype[m] = function () { return this; }; });

class Sheet {
  constructor(name, rows) { this.name = name; this.rows = (rows || []).map((r) => r.slice()); }
  getName() { return this.name; }
  set(r, c, x) { while (this.rows.length < r) this.rows.push([]); const row = this.rows[r - 1]; while (row.length < c) row.push(''); row[c - 1] = x; }
  getLastRow() { let n = 0; this.rows.forEach((r, i) => { if (r.some((x) => x !== '' && x !== undefined)) n = i + 1; }); return n; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => r.length)); }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
  appendRow(v) { const r = this.getLastRow() + 1; v.forEach((x, j) => this.set(r, j + 1, x)); }
  getProtections() { return this.protections || []; }
  protect() { const pr = { warningOnly: false, setDescription() { return pr; }, setWarningOnly(w) { pr.warningOnly = w; return pr; } }; (this.protections = this.protections || []).push(pr); return pr; }
  setFrozenRows() {} setColumnWidth() {} setRowHeight() {} setHiddenGridlines() {}
}

function realSheet() {
  return {
    Teams: [
      ['Team Name', 'Lead Name', 'Lead Email', 'Active', 'Submitted This Issue'],
      ['Climate Justice', 'Ana', 'ana@example.org', 'Yes', '=FORMULA'],
      ['Civic Action Team', 'Ben; Cam', 'ben@example.org; cam@example.org', 'Yes', '=FORMULA'],
      ['Art Builds', 'Dee', '', 'Yes', '=FORMULA'],
      ['Book Club', 'Fay', 'fay@example.org', 'No', '=FORMULA']
    ],
    Lists: [['Category'], ['Take action'], ['Events'], [''], ['Team news']],
    Settings: [
      ['Setting', 'Value', 'Notes'],
      ['Deadline', new Date(Date.UTC(2026, 11, 11, 12)), ''],
      ['Issue Title', 'December 2026', ''],
      ['Issue Slug', 'dec-26-newsletter', ''],
      ['Coordinator Email', 'news@example.org', ''],
      ['First Reminder Days', 5, ''],
      ['Form Link', 'https://forms.gle/real', ''],
      ['Form Edit Link', 'https://docs.google.com/forms/d/x/edit', '']
    ],
    'Form Responses 1': [
      ['Timestamp', 'Team Name', 'Contact Email', 'Category', 'Headline', 'One-Sentence Summary', 'Blurb', 'Link', 'Image Link', 'Image Description', 'Status', 'Approved', 'Sent', 'Editor Notes'],
      [new Date(Date.UTC(2026, 10, 4, 18)), 'Civic Action Team', 'submitter-one@350seattle.org', 'Events', 'Old news', 's', 'b', 'https://a.org', '', '', '', 'Yes', 'Yes', ''],
      [new Date(Date.UTC(2026, 11, 2, 18)), 'Climate Justice', 'submitter-two@350seattle.org', 'Events', 'Rally Friday', 's', 'b', 'https://b.org', '', '', '', 'Yes', '', '']
    ]
  };
}

function backend({ tabs = realSheet(), email = 'anyone@350seattle.org', quota = 100 } = {}) {
  const sheets = Object.keys(tabs).map((n) => new Sheet(n, tabs[n]));
  const ss = {
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    getSheets: () => sheets,
    getNumSheets: () => sheets.length,
    insertSheet: (n) => { const s = new Sheet(n, []); sheets.push(s); return s; },
    getSpreadsheetTimeZone: () => 'UTC',
    getFormUrl: () => 'https://docs.google.com/forms/d/x/viewform',
    getId: () => 'sheet-id'
  };
  const lists = { 'Team Name': ['Climate Justice', 'Civic Action Team', 'Art Builds'], Category: ['Take action', 'Events', 'Team news'] };
  const form = {
    accepting: true,
    getPublishedUrl: () => 'https://docs.google.com/forms/d/e/real/viewform',
    isAcceptingResponses() { return this.accepting; },
    setAcceptingResponses(v) { this.accepting = v; },
    added: [],
    helps: {},
    getItems(type) {
      const form = this;
      const listItems = Object.keys(lists).map((t, i) => ({ list: t, getTitle: () => t, getType: () => 'LIST', getIndex: () => i,
        getHelpText: () => form.helps[t] || '', setHelpText: (h) => { form.helps[t] = h; },
        asListItem: () => ({ setChoiceValues: (v) => { lists[t] = JSON.parse(JSON.stringify(v)); }, getChoices: () => lists[t].map((v) => ({ getValue: () => v })) }) }));
      const TYPES = { text: 'TEXT', section: 'SECTION_HEADER', image: 'IMAGE', choice: 'MULTIPLE_CHOICE' };
      const added = this.added.map((a) => ({ ref: a, getTitle: () => a.title, kind: a.kind, getType: () => TYPES[a.kind],
        getHelpText: () => a.help, setHelpText: (h) => { a.help = h; } }));
      if (type === 'LIST') return listItems;
      if (type) return added.filter((a) => a.getType() === type);
      return listItems.concat(added);
    },
    deleteItem(it) {
      if (it.list) delete lists[it.list];
      else this.added.splice(this.added.indexOf(it.ref), 1);
    },
    item(kind) {
      const a = { kind, title: '', help: '', image: null, choices: [], required: null };
      const api = {
        setTitle: (t) => { a.title = t; return api; }, setHelpText: (t) => { a.help = t; return api; },
        setImage: (b) => { a.image = b; return api; }, setAlignment: () => api, setWidth: () => api,
        getIndex: () => 100 + this.added.indexOf(a),
        createChoice: (v) => v, setChoices: (c) => { a.choices = JSON.parse(JSON.stringify(c)); return api; }, setRequired: (r) => { a.required = r; return api; }
      };
      this.added.push(a);
      return api;
    },
    addSectionHeaderItem() { return this.item('section'); },
    addImageItem() { return this.item('image'); },
    addMultipleChoiceItem() { return this.item('choice'); },
    addTextItem() { return this.item('text'); },
    moved: [],
    moveItem(from, to) { this.moved.push([from, to]); }
  };
  const images = { fail: false, urls: [] };
  const props = { CLIENT_ID, SHEET_ID: 'sheet-id', WP_URL: 'https://350seattle.org', WP_USER: 'newsletter', WP_APP_PASSWORD: 'xxxx' };
  const wpCalls = [];
  const wp = { down: false, posts: [
    { id: 9, link: 'https://350seattle.org/2026/11/06/nov-26-newsletter/', status: 'publish', slug: 'nov-26-newsletter', date: '2026-11-06T10:00:00', title: { raw: 'November 2026', rendered: 'November 2026' } },
    { id: 12, link: 'https://350seattle.org/?p=12', status: 'draft', slug: 'sample-dec-26-newsletter', date: '2026-12-02T10:00:00', title: { raw: 'Sample (not public): December 2026' } }
  ] };
  const mail = [];
  const triggers = [];
  const pad = (n) => String(n).padStart(2, '0');
  const sandbox = {
    console: { log() {}, error() {} },
    Logger: { log() {} },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }),
      getDocumentProperties: () => ({ getProperty: () => null, setProperty() {} })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { ProtectionType: { SHEET: 'SHEET' }, openById: () => ss, getActive: () => ss, flush() {} },
    FormApp: { ItemType: { LIST: 'LIST', TEXT: 'TEXT', IMAGE: 'IMAGE' }, Alignment: { CENTER: 'CENTER' }, openByUrl: () => form, openById: () => form },
    MailApp: { sendEmail: (m) => { mail.push(m); }, getRemainingDailyQuota: () => quota - mail.length },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => ({ timeBased: () => ({
        everyDays: () => ({ atHour: () => ({ create: () => triggers.push({ getHandlerFunction: () => fn, daily: true }) }) }),
        at: (d) => ({ create: () => triggers.push({ getHandlerFunction: () => fn, at: d }) })
      }) })
    },
    Utilities: {
      formatDate: (d, tz, f) => {
        const s = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
        if (f === 'HH:mm') return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
        return f === 'yyyy-MM-dd' ? s : s + ' 9:00 AM';
      },
      // The Sheet's time zone is UTC in these tests.
      parseDate: (str) => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(str); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null; }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ text: s }) }) },
    UrlFetchApp: {
      fetch: (url) => {
        if (url.includes('/form-examples/')) {
          images.urls.push(url);
          if (images.fail) throw new Error('fetch failed');
          return { getBlob: () => ({ name: url }) };
        }
        if (url.includes('/wp-json/wp/v2/posts')) {
          wpCalls.push(url);
          if (wp.down) return { getResponseCode: () => 500, getContentText: () => '{}' };
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(wp.posts) };
        }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({
          aud: CLIENT_ID, iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600),
          email, email_verified: 'true', hd: '350seattle.org' }) };
      }
    }
  };
  sandbox.Utilities.base64Encode = (s) => Buffer.from(s).toString('base64');
  vm.createContext(sandbox);
  for (const f of ['Api.gs', 'Setup.gs', 'Admin.gs', 'Wordpress.gs']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
  const post = (action, body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(Object.assign({ idToken: 't', action }, body || {})) } }).text);
  return { post, ss, lists, form, images, mail, props, triggers, wp, wpCalls, tab: (n) => ss.getSheetByName(n), sandbox };
}

test('anyone signed in with a 350 account counts as an admin', () => {
  const b = backend({ email: 'volunteer@350seattle.org' });
  assert.deepEqual(b.post('me').you, { email: 'volunteer@350seattle.org', isAdmin: true });
  assert.equal(b.post('adminState').ok, true);
});

test('adminState reads the real Teams, Lists, Settings and Form', () => {
  const b = backend();
  b.post('saveSettings', { settings: { issueOpens: '2026-12-01' } });
  const s = b.post('adminState');
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.sheet.tabsBuilt, true);
  assert.deepEqual(s.form, { exists: true, url: 'https://docs.google.com/forms/d/e/real/viewform', accepting: true });
  assert.equal(s.settings.issueTitle, 'December 2026');
  assert.equal(s.settings.deadline, '2026-12-11', 'a real date cell becomes yyyy-mm-dd');
  assert.equal(s.settings.firstReminderDays, 5);
  assert.equal(s.settings.finalReminderDays, 1, 'missing rows fall back to defaults');
  assert.match(s.settings.reminderSubject, /\{issueTitle\}/);
  assert.equal(s.settings.adminEmails, undefined, 'no admin list any more');
  assert.deepEqual(s.sections, ['Take action', 'Events', 'Team news']);
  assert.deepEqual(s.teams.map((t) => [t.name, t.leadNames, t.leadEmails, t.active, t.submitted, t.lastSubmitted]), [
    ['Climate Justice', 'Ana', 'ana@example.org', true, true, '2026-12-02'],
    ['Civic Action Team', 'Ben; Cam', 'ben@example.org; cam@example.org', true, false, '2026-11-04'],
    ['Art Builds', 'Dee', '', true, false, ''],
    ['Book Club', 'Fay', 'fay@example.org', false, false, '']
  ]);
  assert.ok(!JSON.stringify(s).includes('submitter-one@350seattle.org') && !JSON.stringify(s).includes('submitter-two@350seattle.org'), 'submitters\' contact emails are never read into the reply');
  assert.ok(!JSON.stringify(s).includes('/edit'), 'the Form edit link is never sent');
});

test('saveTeams writes the Teams tab, keeps other columns, and updates the Form', () => {
  const b = backend();
  const r = b.post('saveTeams', { teams: [
    { name: 'Climate Justice', leadNames: 'Ana', leadEmails: 'ana@example.org', active: true },
    { name: 'Transportation', leadNames: 'Eli, Eve', leadEmails: 'eli@example.org, eve@example.org', active: true },
    { name: 'Book Club', leadNames: 'Fay', leadEmails: '', active: false }
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.formUpdated, true);
  const rows = b.tab('Teams').rows;
  assert.deepEqual(rows.slice(1, 4).map((x) => x.slice(0, 4)), [
    ['Climate Justice', 'Ana', 'ana@example.org', 'Yes'],
    ['Transportation', 'Eli; Eve', 'eli@example.org; eve@example.org', 'Yes'],
    ['Book Club', 'Fay', '', 'No']
  ]);
  assert.deepEqual(rows[4].slice(0, 4), ['', '', '', ''], 'the old fourth team is cleared');
  assert.equal(rows[4][4], '=FORMULA', 'column E is left alone');
  assert.deepEqual(b.lists['Team Name'], ['Climate Justice', 'Transportation', 'Other'], 'the Form lists active teams only, then Other');
});

test('saveTeams refuses a bad email without repeating it', () => {
  const b = backend();
  const r = b.post('saveTeams', { teams: [{ name: 'Art', leadNames: '', leadEmails: 'not-an-email', active: true }] });
  assert.equal(r.ok, false);
  assert.ok(!r.error.includes('not-an-email'));
  assert.equal(b.tab('Teams').rows[1][0], 'Climate Justice', 'nothing written');
});

test('saveSections writes the Lists tab and the Form\'s Category dropdown', () => {
  const b = backend();
  const r = b.post('saveSections', { sections: ['Events', ' Get involved ', 'Events', ''] });
  assert.deepEqual(r.sections, ['Events', 'Get involved']);
  assert.deepEqual(b.lists.Category, ['Events', 'Get involved']);
  assert.equal(b.tab('Lists').getLastRow(), 3);
});

test('saveSettings updates existing rows and adds the new ones', () => {
  const b = backend();
  const r = b.post('saveSettings', { settings: { issueTitle: 'January 2027', deadline: '2027-01-15', issueOpens: '2026-12-20', finalReminderDays: 2, adminEmails: 'x@y.org' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.settings.issueTitle, 'January 2027');
  assert.equal(r.settings.deadline, '2027-01-15');
  const rows = b.tab('Settings').rows;
  assert.equal(rows.find((x) => x[0] === 'Issue Title')[1], 'January 2027');
  assert.equal(rows.find((x) => x[0] === 'Issue Opens')[1], '2026-12-20');
  assert.equal(rows.find((x) => x[0] === 'Final Reminder Days')[1], 2);
  assert.ok(!rows.some((x) => /admin/i.test(x[0])), 'unknown settings are ignored');
  assert.equal(b.post('saveSettings', { settings: { deadline: 'next Friday' } }).ok, false);
});

test('reminders go only to saved lead emails; a repeat needs force', () => {
  const b = backend();
  b.post('saveSettings', { settings: { issueOpens: '2026-12-01' } });
  const prev = b.post('reminderPreview', { kind: 'final' });
  assert.deepEqual(prev.recipients.map((r) => r.team), ['Civic Action Team']);
  assert.deepEqual(prev.skipped.map((s) => s.team + ': ' + s.reason), ['Climate Justice: Already sent an update', 'Art Builds: No lead email']);
  assert.match(prev.body, /Civic Action Team/);
  assert.match(prev.body, /^Hi Ben and Cam,/, 'several leads are greeted by name');
  assert.deepEqual(prev.recipients[0].emails, ['ben@example.org', 'cam@example.org'], 'each lead email is separate');
  assert.equal(prev.alreadySent, null);

  const r = b.post('sendReminders', { kind: 'final', to: ['attacker@evil.example'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(b.mail.map((m) => m.to), ['ben@example.org,cam@example.org', 'news@example.org']);
  assert.equal(r.summarySentTo, 'news@example.org');
  assert.ok(!b.tab('Reminder Log').rows.flat().some((x) => /@/.test(String(x))), 'the log has no emails');

  const again = b.post('sendReminders', { kind: 'final' });
  assert.equal(again.ok, false);
  assert.equal(again.needsForce, true);
  assert.equal(b.mail.length, 2, 'nothing sent the second time');
  assert.equal(b.post('sendReminders', { kind: 'final', force: true }).ok, true);
  assert.equal(b.post('adminState').reminders.log.length, 2);
});

test('the test reminder goes only to the signed-in person', () => {
  const b = backend({ email: 'me@350seattle.org' });
  const r = b.post('sendTestReminder');
  assert.equal(r.sentTo, 'me@350seattle.org');
  assert.deepEqual(b.mail.map((m) => m.to), ['me@350seattle.org']);
});

test('reminders are scheduled for a chosen day and time; turning off removes them', () => {
  const b = backend();
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  let r = b.post('saveSettings', { settings: { deadline: day(10), issueOpens: day(-5) } });
  assert.equal(r.settings.firstReminderDate, day(5), 'blank dates follow the deadline');
  assert.equal(r.settings.firstReminderTime, '09:00');
  r = b.post('saveSettings', { settings: { firstReminderDate: day(3), firstReminderTime: '17:30', finalReminderDate: day(8), finalReminderTime: '7:05' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.settings.firstReminderDate, r.settings.firstReminderTime, r.settings.finalReminderTime], [day(3), '17:30', '07:05']);
  const on = b.post('setAutomaticReminders', { on: true });
  assert.equal(on.automatic, true);
  assert.match(on.nextRun, / at 5:30 PM \(first reminder\)$/);
  assert.deepEqual(b.triggers.map((t) => t.at.toISOString()), [day(3) + 'T17:30:00.000Z', day(8) + 'T07:05:00.000Z']);
  b.post('setAutomaticReminders', { on: true });
  assert.equal(b.triggers.length, 2, 'never doubled');
  // Changing the schedule moves the triggers
  b.post('saveSettings', { settings: { finalReminderTime: '12:00' } });
  assert.equal(b.triggers[1].at.toISOString(), day(8) + 'T12:00:00.000Z');
  // First must come before final
  const bad = b.post('saveSettings', { settings: { firstReminderDate: day(9) } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /before the final one/);
  assert.equal(b.post('saveSettings', { settings: { finalReminderTime: '25:00' } }).ok, false);
  assert.equal(b.post('adminState').reminders.automatic, true);
  b.post('setAutomaticReminders', { on: false });
  assert.equal(b.triggers.length, 0);
  assert.equal(b.post('adminState').reminders.automatic, false);
  // A new deadline resets the chosen days
  r = b.post('saveSettings', { settings: { deadline: day(20) } });
  assert.deepEqual([r.settings.firstReminderDate, r.settings.finalReminderDate], [day(15), day(19)]);
});

test('the scheduled run sends a reminder whose time has come, once', () => {
  const b = backend();
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const hhmm = (d) => d.toISOString().slice(11, 16);
  const soon = new Date(Date.now() - 60000);
  b.post('saveSettings', { settings: { deadline: day(3), issueOpens: day(-5), firstReminderDate: soon.toISOString().slice(0, 10), firstReminderTime: hhmm(soon), finalReminderDate: day(2) } });
  b.post('setAutomaticReminders', { on: true });
  assert.equal(b.triggers.length, 1, 'only the final one is still to come');
  b.sandbox.runAutomaticReminders();
  const sent = b.mail.length;
  assert.ok(sent > 0, 'the first reminder went out');
  b.sandbox.runAutomaticReminders();
  assert.equal(b.mail.length, sent, 'not sent twice');
  assert.equal(b.triggers.length, 1);
  // An old daily trigger (before this change) keeps working and is replaced
  const old = backend();
  old.triggers.push({ getHandlerFunction: () => 'runAutomaticReminders', daily: true });
  old.post('saveSettings', { settings: { deadline: day(10), issueOpens: day(-5) } });
  assert.equal(old.post('adminState').reminders.automatic, true);
  old.sandbox.runAutomaticReminders();
  assert.ok(old.triggers.every((t) => !t.daily) && old.triggers.length === 2);
});

test('the Form can be closed and reopened', () => {
  const b = backend();
  assert.equal(b.post('setFormOpen', { open: false }).accepting, false);
  assert.equal(b.post('adminState').form.accepting, false);
  assert.equal(b.post('setFormOpen', { open: true }).accepting, true);
});

test('markSent marks only approved rows whose headline still matches', () => {
  const b = backend();
  const r = b.post('markSent', { items: [{ id: 'row-3', headline: 'Rally Friday' }, { id: 'row-3', headline: 'Something else' }, { id: 'row-99', headline: 'x' }] });
  assert.deepEqual([r.marked, r.skipped], [1, 2]);
  assert.equal(b.tab('Form Responses 1').rows[2][12], true);
});

test('the items reply says the person can use Setup', () => {
  const b = backend();
  const r = b.post('items');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.you.isAdmin, true);
  assert.deepEqual(r.items.map((i) => i.headline), ['Rally Friday']);
});

test('home lists past issues from the website and every reminder sent', () => {
  const b = backend();
  b.post('saveSettings', { settings: { issueOpens: '2026-12-01' } });
  b.post('sendReminders', { kind: 'first' });
  b.post('sendReminders', { kind: 'final' });
  const h = b.post('home');
  assert.equal(h.ok, true, JSON.stringify(h));
  assert.deepEqual(h.current, { title: 'December 2026', slug: 'dec-26-newsletter', deadline: '2026-12-11', issueOpens: '2026-12-01' });
  assert.deepEqual(h.issues.map((i) => [i.title, i.status, i.date, i.sample]), [
    ['November 2026', 'publish', '2026-11-06', false],
    ['Sample (not public): December 2026', 'draft', '2026-12-02', true]
  ]);
  assert.match(b.wpCalls[0], /categories=16&status=publish,draft/);
  assert.equal(h.reminders.log.length, 3, 'two first reminders and one final');
  assert.equal(h.reminders.log[0].kind, 'final', 'newest first');
  assert.equal(h.reminders.log[0].issue, 'December 2026', 'each reminder records its issue');
  assert.ok(!JSON.stringify(h).includes('@'), 'no email addresses on the home page');
});

test('home still loads when the website is down', () => {
  const b = backend();
  b.wp.down = true;
  const h = b.post('home');
  assert.equal(h.ok, true);
  assert.deepEqual(h.issues, []);
  assert.match(h.issuesError, /website had a problem/);
});

test('every reminder is kept: the log only grows, keeps old rows, and is protected', () => {
  const b = backend();
  // A log from before the Issue column existed
  b.ss.insertSheet('Reminder Log').rows = [['When', 'Kind', 'Team', 'Result', 'By'], ['2026-10-01 9:00 AM', 'first', 'Old Team', 'sent', 'automatic']];
  for (let i = 0; i < 30; i++) b.sandbox.logReminder_(b.ss, 'first', 'Team ' + i, 'sent', 'you', 'December 2026');
  const log = b.tab('Reminder Log');
  assert.deepEqual(log.rows[0], ['When', 'Reminder', 'Team', 'Result', 'How', 'Issue']);
  assert.equal(log.rows.length, 32, 'nothing removed');
  assert.equal(log.rows[1][2], 'Old Team', 'old rows kept as they were');
  assert.equal(log.getProtections().length, 1);
  assert.equal(log.getProtections()[0].warningOnly, true, 'editing by hand asks first');
  const h = b.post('home');
  assert.equal(h.reminders.log.length, 31, 'the home page shows every reminder, not just recent ones');
  assert.deepEqual([h.reminders.log[30].team, h.reminders.log[30].issue], ['Old Team', '']);
  assert.equal(b.post('adminState').reminders.log.length, 20, 'Setup shows the latest 20');
});

test('updateForm removes Category and the tile size question, adds Other and an example on every question', () => {
  const b = backend();
  const add = (kind, title, help) => { b.form.added.push({ kind, title, help: help || '', image: null, choices: [], required: null }); };
  add('text', 'Headline', 'Up to 70 characters.');
  add('text', 'Contact Email', 'old');
  add('section', 'How big should your tile be?');
  ['Small', 'Standard', 'Wide', 'Full width'].forEach((t) => add('image', t));
  add('choice', 'Preferred Tile Size');
  const msg = b.sandbox.updateForm();
  assert.match(msg, /removed the Category question/);
  assert.match(msg, /removed the Preferred Tile Size question/);
  assert.match(msg, /Past answers are still in the Sheet/);
  assert.equal(b.lists.Category, undefined, 'Category question gone');
  assert.deepEqual(b.form.added.filter((x) => x.kind === 'image' || x.kind === 'section' || x.kind === 'choice'), [], 'tile size heading, pictures and question gone');
  assert.deepEqual(b.lists['Team Name'].slice(-1), ['Other']);
  const helpOf = (t) => (b.form.added.find((x) => x.title === t) || {}).help || b.form.helps[t];
  ['Team Name', 'Headline', 'Contact Email', 'Team or group name (if you chose Other)'].forEach((t) => assert.match(helpOf(t), /Example: /, t));
  assert.match(b.sandbox.updateForm(), /already up to date/, 'running again changes nothing');
});

test('the items reply ignores old Category and Preferred Tile Size answers (they stay in the Sheet)', () => {
  const b = backend();
  const sh = b.tab('Form Responses 1');
  sh.rows[0].push('Preferred Tile Size');
  sh.rows[2].push('Full width');
  const r = b.post('items');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].size, undefined);
  assert.equal(r.items[0].category, undefined);
  assert.equal(sh.rows[2][sh.rows[0].indexOf('Category')], 'Events', 'past answers are untouched');
});

test('leads separated by semicolons are separate people, each emailed; odd entries handled', () => {
  const b = backend();
  const teams = b.tab('Teams');
  // Civic Action Team: a named address, a repeat in capitals, a mailto, and one that isn't an address
  teams.rows[2][1] = 'Ben;Cam ; Dana';
  teams.rows[2][2] = 'Ben Ortiz <ben@example.org>;cam@example.org ; BEN@example.org;mailto:dana@example.org; not an address';
  const s = b.post('adminState');
  const civic = s.teams.find((t) => t.name === 'Civic Action Team');
  assert.equal(civic.leadNames, 'Ben; Cam; Dana');
  assert.equal(civic.leadEmails, 'ben@example.org; cam@example.org; dana@example.org; not an address', 'the Setup page shows the bad entry so it can be fixed');
  const prev = b.post('reminderPreview', { kind: 'final' });
  const rcp = prev.recipients.find((r) => r.team === 'Civic Action Team');
  assert.deepEqual(rcp.emails, ['ben@example.org', 'cam@example.org', 'dana@example.org']);
  assert.equal(rcp.leftOut, 1);
  assert.equal(b.sandbox.greetingNames_(teams.rows[2][1]), 'Ben, Cam and Dana');
  b.post('sendReminders', { kind: 'final' });
  const civicMail = b.mail.find((m) => /ben@/.test(m.to));
  assert.equal(civicMail.to, 'ben@example.org,cam@example.org,dana@example.org', 'every lead gets the reminder, once');
  assert.match(civicMail.body, /^Hi Ben, Cam and Dana,/);
  // A team whose only entry isn't an address is skipped with a reason
  teams.rows[2][2] = 'ben at example';
  const p2 = b.post('reminderPreview', { kind: 'first' });
  assert.ok(p2.skipped.some((x) => x.team === 'Civic Action Team' && /isn't a complete email address/.test(x.reason)));
});

test('"Other" is always the last team on the Form, with a write-in question after Team Name', () => {
  const b = backend();
  b.post('saveTeams', { teams: [
    { name: 'other', leadNames: '', leadEmails: '', active: true },
    { name: 'Climate Justice', leadNames: 'Ana', leadEmails: 'ana@example.org', active: true }
  ] });
  assert.deepEqual(b.lists['Team Name'], ['Climate Justice', 'Other'], 'never twice');
  const texts = b.form.added.filter((a) => a.kind === 'text');
  assert.equal(texts.length, 1);
  assert.equal(texts[0].title, 'Team or group name (if you chose Other)');
  assert.equal(texts[0].required, false);
  assert.deepEqual(b.form.moved[0], [100, 1], 'moved right after Team Name');
  b.post('saveTeams', { teams: [{ name: 'Art Builds', leadNames: 'Bo', leadEmails: 'bo@example.org', active: true }] });
  assert.deepEqual(b.lists['Team Name'], ['Art Builds', 'Other']);
  assert.equal(b.form.added.filter((a) => a.kind === 'text').length, 1, 'the question is added once');
});

test('addOtherTeam can be run from Apps Script; items use the written team name for Other', () => {
  const b = backend();
  const msg = b.sandbox.addOtherTeam();
  assert.match(msg, /last Team Name choice/);
  assert.deepEqual(b.lists['Team Name'], ['Climate Justice', 'Civic Action Team', 'Art Builds', 'Other']);
  const sh = b.tab('Form Responses 1');
  const teamCol = sh.rows[0].indexOf('Team Name');
  sh.rows[0].push('Team or group name (if you chose Other)');
  sh.rows[2][teamCol] = 'Other';
  sh.rows[2][sh.rows[0].length - 1] = 'Rainier Beach Neighbors';
  const first = b.post('items').items[0];
  assert.equal(first.team, 'Rainier Beach Neighbors');
  sh.rows[2][sh.rows[0].length - 1] = '';
  assert.equal(b.post('items').items[0].team, 'Other');
});

test('only updates from team leads, 350 addresses or the allowed list are used; addresses never sent', () => {
  const b = backend();
  const sh = b.tab('Form Responses 1');
  const contact = sh.rows[0].indexOf('Contact Email');
  sh.rows[2][contact] = 'Stranger <stranger@elsewhere.example>';
  let r = b.post('items');
  assert.equal(r.items.length, 0);
  assert.deepEqual(r.leftOut, [{ team: 'Climate Justice', headline: 'Rally Friday' }]);
  assert.ok(!JSON.stringify(r).includes('stranger@'), 'the address is never sent');
  // A team lead's address counts (capitals ignored)
  sh.rows[2][contact] = 'ANA@example.org';
  assert.equal(b.post('items').items.length, 1);
  // Allowed list, saved from Setup
  sh.rows[2][contact] = 'guest@elsewhere.example';
  assert.equal(b.post('items').items.length, 0);
  const saved = b.post('saveSettings', { settings: { allowedEmails: 'guest@elsewhere.example, other@x.org' } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.settings.allowedEmails, 'guest@elsewhere.example; other@x.org');
  assert.equal(b.post('items').items.length, 1);
  assert.equal(b.post('saveSettings', { settings: { allowedEmails: 'not an email' } }).ok, false);
  // Reminders: an update from an unknown address doesn't count for its team
  sh.rows[2][contact] = 'stranger@elsewhere.example';
  b.post('saveSettings', { settings: { issueOpens: '2026-12-01' } });
  const teams = b.post('adminState').teams;
  assert.equal(teams.find((t) => t.name === 'Climate Justice').submitted, false);
  sh.rows[2][contact] = 'someone@350seattle.org';
  assert.equal(b.post('adminState').teams.find((t) => t.name === 'Climate Justice').submitted, true);
});

test('no limit on team leads: 120 leads are saved and reminded in emails of up to 50 people', () => {
  const many = Array.from({ length: 120 }, (_, i) => 'lead' + i + '@example.org');
  const names = Array.from({ length: 120 }, (_, i) => 'Lead Number ' + i);
  const b = backend({ quota: 1000 });
  const saved = b.post('saveTeams', { teams: [{ name: 'Big Team', leadNames: names.join('; '), leadEmails: many.join('; '), active: true }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const row = b.tab('Teams').rows[1];
  assert.equal(row[1].split('; ').length, 120, 'every lead name kept');
  assert.equal(row[2].split('; ').length, 120, 'every lead email kept');
  const r = b.post('sendReminders', { kind: 'first' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const toTeam = b.mail.filter((m) => m.to !== 'news@example.org').map((m) => m.to.split(','));
  assert.deepEqual(toTeam.map((t) => t.length), [50, 50, 20]);
  assert.deepEqual(toTeam.flat(), many, 'every lead once');
  // The daily limit counts people: 120 leads + 1 summary
  const tight = backend({ quota: 100 });
  tight.post('saveTeams', { teams: [{ name: 'Big Team', leadNames: 'x', leadEmails: many.join('; '), active: true }] });
  const refused = tight.post('sendReminders', { kind: 'first' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /daily email limit/);
  assert.equal(tight.mail.length, 0);
});

test('Form help texts use the real April 2026 Make Polluters Pay entry and the requested wording', () => {
  const b = backend();
  const help = b.sandbox.ADMIN.QUESTION_HELP;
  assert.match(help['Headline'], /Example: Make Polluters Pay$/);
  assert.match(help['One-Sentence Summary'], /Example: We're hosting a virtual campaign welcome call on Monday, April 13th, 5:30-6:30pm that you don't want to miss\.$/);
  assert.equal(help['Link'], 'Paste your RSVP link here.');
  assert.equal(help['Image Link'], 'Add a poster or picture of past engagement. This will make your post pop.');
  assert.match(help['Image Description'], /Example: About 20 Make Polluters Pay volunteers/);
  assert.match(help['Blurb'], /City Council votes on next year's transit budget/, 'blurb example kept');
});

test('left-out notices only cover updates sent since "Issue Opens"; older ones stay quiet', () => {
  const b = backend();
  const sh = b.tab('Form Responses 1');
  const contact = sh.rows[0].indexOf('Contact Email');
  sh.rows[2][contact] = 'stranger@elsewhere.example'; // sent 2026-12-02
  // No Issue Opens yet: it is named
  assert.equal(b.post('items').leftOut.length, 1);
  // The issue opened after it was sent: an old issue's leftover, not named
  b.tab('Settings').rows.push(['Issue Opens', '2026-12-05', '']);
  let r = b.post('items');
  assert.deepEqual(r.leftOut, []);
  assert.equal(r.items.length, 0, 'still not used');
  // Opened on or before the day it was sent: named
  b.tab('Settings').rows.find((x) => x[0] === 'Issue Opens')[1] = '2026-12-02';
  r = b.post('items');
  assert.deepEqual(r.leftOut, [{ team: 'Climate Justice', headline: 'Rally Friday' }]);
});
