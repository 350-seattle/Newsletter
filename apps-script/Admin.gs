/**
 * Admin.gs  -  the builder's "Setup and reminders" page
 * ------------------------------------------------------------------
 * Reads and writes the real newsletter Sheet for the Setup page:
 *   Teams tab     Team Name | Lead Name | Lead Email | Active (Yes/No)
 *   Lists tab     Category: no longer used (the Form doesn't ask for a category)
 *   Settings tab  Setting | Value | Notes   (rows found by their name)
 *   the linked Form (Team Name dropdown, open/closed)
 *   Reminder Log  When | Reminder | Team | Result | How | Issue: one row per
 *                 team for every reminder ever sent, kept forever (rows are
 *                 only ever added, never changed or removed; no emails in it)
 *
 * Needs Api.gs (sign-in check, helpers) and Setup.gs (builds the tabs and
 * the Form) in the same Apps Script project.
 *
 * Who can use it: anyone Api.gs lets in (a verified 350 Seattle account).
 *
 * Privacy rules this file keeps:
 *   - lead emails are read only to send reminders and to show on the Setup
 *     page; they are never written to a log or put in an error message;
 *   - reminders go only to the lead emails saved on the Teams tab; the
 *     browser never chooses who gets an email;
 *   - the Form's edit link is never sent to the browser.
 *
 * After pasting this file, run authorizeAdmin() once from the editor
 * (it asks for the email and Forms permissions), then Deploy > Manage
 * deployments > edit > Version: New version > Deploy.
 * ------------------------------------------------------------------
 */

var ADMIN = {
  TEAMS_TAB: 'Teams',
  // Always the last Team Name choice on the Form, with a write-in question
  // right after it (a dropdown can't have its own write-in box).
  OTHER_TEAM: 'Other',
  OTHER_QUESTION: 'Team or group name (if you chose Other)',
  LISTS_TAB: 'Lists',
  SETTINGS_TAB: 'Settings',
  LOG_TAB: 'Reminder Log',
  // The old "Preferred Tile Size" question, its heading and its pictures:
  // updateForm() takes them off the Form (past answers stay in the Sheet).
  SIZE_QUESTION: 'Preferred Tile Size',
  SIZE_HEADER: 'How big should your tile be?',
  SIZE_PICTURES: ['Small', 'Standard', 'Wide', 'Full width'],
  // Help text, with an example, for each Form question (by title).
  QUESTION_HELP: {
    'Team Name': 'Pick your team. Not listed? Choose Other and write your group\'s name in the next question. Example: Climate Justice',
    'Team or group name (if you chose Other)': 'Only if you picked Other above. This name is shown on your tile. Example: Rainier Beach Neighbors',
    'Contact Email': 'Use your team lead email or your 350seattle.org address. Updates from other addresses aren\'t used unless an organizer has added you. Used only for checking and follow-up; it is never published. Example: yourname@350seattle.org',
    'Headline': 'Up to 70 characters. Say what to do or what happened. Example: Testify for clean buses at City Hall on Dec 9',
    'One-Sentence Summary': 'One sentence, up to 160 characters. It appears in the email under your headline. Example: Join us at City Hall on Tuesday, Dec 9 at 2 PM to ask the council to fund 50 electric buses.',
    'Blurb': 'Up to 150 words. The first sentence should say what and when. Example: On Tuesday, Dec 9 at 2 PM, the City Council votes on next year\'s transit budget. We\'re asking members to speak for one minute in support of 50 new electric buses. Sign up to testify at the link, or come watch and hold a sign. We\'ll meet in the lobby at 1:30 PM.',
    'Link': 'Where "Read more" goes. Start with https:// Example: https://350seattle.org/events/clean-buses-hearing/',
    'Image Link': 'Optional. A direct link to the picture (upload it to the WordPress media library and paste its link). A Google Drive sharing link will not display. Example: https://350seattle.org/wp-content/uploads/2026/12/bus-rally.jpg',
    'Image Description': 'Optional, but please add one whenever there is an image. Describe the picture for readers using a screen reader. Example: Five volunteers holding a "Fund Clean Buses" banner outside City Hall.'
  },
  LOG_COLS: ['When', 'Reminder', 'Team', 'Result', 'How', 'Issue'],
  NEEDED_TABS: ['Teams', 'Settings', 'Lists'],
  TEAM_COLS: ['Team Name', 'Lead Name', 'Lead Email', 'Active'],
  SETTINGS: {
    issueTitle: { row: 'Issue Title', note: 'Title of the issue being collected, for example "December 2026".' },
    issueSlug: { row: 'Issue Slug', note: 'Lowercase, hyphens only, used in the website address.' },
    deadline: { row: 'Deadline', note: 'Next submission deadline (yyyy-mm-dd).' },
    issueOpens: { row: 'Issue Opens', note: 'The day this issue started collecting updates. Teams that sent one since then count as submitted.' },
    coordinatorEmail: { row: 'Coordinator Email', note: 'Who gets the summary of who has and hasn\'t submitted.' },
    firstReminderDays: { row: 'First Reminder Days', note: 'Days before the deadline that the first reminder goes to every team.' },
    finalReminderDays: { row: 'Final Reminder Days', note: 'Days before the deadline that the final reminder goes to teams that haven\'t sent an update.' },
    firstReminderDate: { row: 'First Reminder Date', note: 'Day the first reminder is sent (yyyy-mm-dd). Blank = First Reminder Days before the deadline. Cleared when a new deadline is set.' },
    firstReminderTime: { row: 'First Reminder Time', note: 'Time of day for the first reminder (24-hour, e.g. 09:00), in the Sheet\'s time zone.' },
    finalReminderDate: { row: 'Final Reminder Date', note: 'Day the final reminder is sent (yyyy-mm-dd). Blank = Final Reminder Days before the deadline. Cleared when a new deadline is set.' },
    finalReminderTime: { row: 'Final Reminder Time', note: 'Time of day for the final reminder (24-hour, e.g. 09:00), in the Sheet\'s time zone.' },
    reminderSubject: { row: 'Reminder Subject', note: 'Placeholders: {team} {leadNames} {deadline} {issueTitle} {formLink}' },
    reminderBody: { row: 'Reminder Body', note: 'Placeholders: {team} {leadNames} {deadline} {issueTitle} {formLink}' },
    allowedEmails: { row: 'Allowed Form Emails', note: 'Besides team leads (Teams tab) and anyone @350seattle.org: other people whose Form updates count. Separate with semicolons.' }
  },
  DEFAULTS: {
    issueTitle: '', issueSlug: '', deadline: '', issueOpens: '', coordinatorEmail: '',
    firstReminderDays: 5, finalReminderDays: 1,
    firstReminderDate: '', finalReminderDate: '', firstReminderTime: '09:00', finalReminderTime: '09:00',
    reminderSubject: '{issueTitle}: your update is due {deadline}',
    reminderBody: 'Hi {leadNames},\n\nPlease send {team}\'s update for {issueTitle} by {deadline}: {formLink}\n\nThank you!',
    allowedEmails: ''
  },
  TRIGGER_FN: 'runAutomaticReminders',
  SEND_HOUR: 9,
  AUTO_PROP: 'AUTO_REMINDERS',
  TIME_RE: /^([01]\d|2[0-3]):[0-5]\d$/,
  SENDER_NAME: '350 Seattle Newsletter',
  MAX_TEAMS: 200,
  MAX_SECTIONS: 50,
  // Apps Script sends to at most 50 people per email; bigger teams get
  // the same reminder in several emails.
  MAX_RECIPIENTS_PER_EMAIL: 50,
  EMAIL_RE: /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[A-Za-z]{2,}$/,
  MONTHS: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
};

/* ================================================================
 * Called by doPost in Api.gs. Returns a reply, or null when the
 * action isn't one of these.
 * ================================================================ */
function handleAdmin_(action, body, user) {
  switch (action) {
    case 'me': return { ok: true, you: { email: user.email, isAdmin: true } };
    case 'home': return adminHome_();
    case 'adminState': return adminState_();
    case 'buildTabs': return adminBuildTabs_();
    case 'saveSettings': return adminSaveSettings_(body.settings);
    case 'saveTeams': return adminSaveTeams_(body.teams);
    case 'saveSections': return adminSaveSections_(body.sections);
    case 'createForm': return adminCreateForm_();
    case 'setFormOpen': return adminSetFormOpen_(body.open === true);
    case 'reminderPreview': return adminReminderPreview_(body.kind);
    case 'sendReminders': return withLock_(function () { return adminSendReminders_(body.kind, body.force === true, 'by hand'); });
    case 'sendTestReminder': return adminSendTest_(user);
    case 'setAutomaticReminders': return adminSetAutomatic_(body.on === true);
    case 'markSent': return withLock_(function () { return adminMarkSent_(body.items); });
    default: return null;
  }
}

/* ================================================================
 * The home page: past issues (from the website), this issue, and
 * every reminder sent (team names only, never emails).
 * ================================================================ */
function adminHome_() {
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  var out = {
    ok: true,
    current: { title: settings.issueTitle, slug: settings.issueSlug, deadline: settings.deadline, issueOpens: settings.issueOpens },
    issues: [],
    reminders: { automatic: hasTrigger_(), nextRun: nextRun_(ss, settings), log: readLog_(ss).reverse() }
  };
  try {
    out.issues = listIssues_();
  } catch (e) {
    out.issuesError = e && e.apiError ? e.error : 'The website couldn\'t be reached.';
  }
  return out;
}

/* ================================================================
 * Everything the Setup page shows
 * ================================================================ */
function adminState_() {
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  return {
    ok: true,
    sheet: { tabsBuilt: tabsBuilt_(ss) },
    form: formInfo_(ss),
    settings: settings,
    teams: readTeamRows_(ss, settings),
    sections: readSections_(ss),
    reminders: {
      automatic: hasTrigger_(),
      nextRun: nextRun_(ss, settings),
      quotaLeft: quotaLeft_(),
      log: readLog_(ss, 20)
    }
  };
}

function tabsBuilt_(ss) {
  return ADMIN.NEEDED_TABS.every(function (n) { return !!ss.getSheetByName(n); });
}

/* ---------------- Settings ---------------- */
function readSettings_(ss) {
  var tz = tz_(ss);
  var sh = ss.getSheetByName(ADMIN.SETTINGS_TAB);
  var found = {};
  if (sh && sh.getLastRow() >= 1) {
    sh.getRange(1, 1, sh.getLastRow(), 2).getValues().forEach(function (r) {
      var k = String(r[0]).trim();
      if (k && !(k in found)) found[k] = r[1];
    });
  }
  var out = {};
  Object.keys(ADMIN.SETTINGS).forEach(function (key) {
    var name = ADMIN.SETTINGS[key].row;
    var v = (name in found) ? found[name] : '';
    if (key === 'deadline' || key === 'issueOpens' || key === 'firstReminderDate' || key === 'finalReminderDate') out[key] = isoDate_(v, tz);
    else if (key === 'firstReminderTime' || key === 'finalReminderTime') out[key] = timeText_(v, tz) || ADMIN.DEFAULTS[key];
    else if (key === 'firstReminderDays' || key === 'finalReminderDays') {
      var n = parseInt(v, 10);
      out[key] = isNaN(n) ? ADMIN.DEFAULTS[key] : n;
    } else {
      var s = cellText_(v);
      out[key] = s || ADMIN.DEFAULTS[key];
    }
  });
  // Blank dates follow the deadline (days before it), so the Setup page
  // always shows the real day each reminder goes out.
  if (!out.firstReminderDate) out.firstReminderDate = addDays_(out.deadline, -Number(out.firstReminderDays || 0));
  if (!out.finalReminderDate) out.finalReminderDate = addDays_(out.deadline, -Number(out.finalReminderDays || 0));
  return out;
}

// "9:00", "09:00" or a time-formatted cell -> "09:00"; '' if it isn't a time.
function timeText_(v, tz) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz, 'HH:mm');
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(v).trim());
  if (!m) return '';
  var t = ('0' + m[1]).slice(-2) + ':' + m[2];
  return ADMIN.TIME_RE.test(t) ? t : '';
}

function adminSaveSettings_(incoming) {
  if (!incoming || typeof incoming !== 'object') throw apiError_('Nothing to save.', false);
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(ADMIN.SETTINGS_TAB);
  if (!sh) throw apiError_('The Sheet has no Settings tab yet. Build the Sheet\'s tabs first.', false);
  var clean = {};
  Object.keys(incoming).forEach(function (key) {
    if (!ADMIN.SETTINGS[key]) return;
    var v = incoming[key];
    if (key === 'deadline' || key === 'issueOpens' || key === 'firstReminderDate' || key === 'finalReminderDate') {
      v = String(v || '').trim();
      if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw apiError_('Dates must look like 2026-12-11.', false);
    } else if (key === 'firstReminderTime' || key === 'finalReminderTime') {
      v = timeText_(String(v || '').trim(), 'UTC');
      if (!v) throw apiError_('Times must look like 09:00 or 17:30.', false);
    } else if (key === 'firstReminderDays' || key === 'finalReminderDays') {
      v = parseInt(v, 10);
      if (isNaN(v) || v < 0 || v > 60) throw apiError_('Reminder days must be a whole number from 0 to 60.', false);
    } else if (key === 'coordinatorEmail') {
      var list = splitEmails_(v);
      if (list.bad) throw apiError_('The coordinator email doesn\'t look like an email address.', false);
      v = list.emails.join('; ');
    } else if (key === 'allowedEmails') {
      var allowed = splitEmails_(v);
      if (allowed.bad) throw apiError_(allowed.badCount === 1 ? 'One of the allowed emails isn\'t a complete email address.' : allowed.badCount + ' of the allowed emails aren\'t complete email addresses.', false);
      if (allowed.emails.length > 500) throw apiError_('Use at most 500 allowed emails.', false);
      v = allowed.emails.join('; ');
    } else if (key === 'issueSlug') {
      v = String(v || '').trim();
      if (v && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)) throw apiError_('The web address name can only use lowercase letters, numbers and hyphens.', false);
    } else {
      v = String(v == null ? '' : v).replace(/\r\n?/g, '\n');
      if (v.length > 5000) throw apiError_('That text is too long.', false);
      if (key !== 'reminderBody') v = v.trim();
    }
    clean[key] = v;
  });
  // A new deadline (a new issue) resets reminder days that weren't chosen in the same save.
  var before = readSettings_(ss);
  if ('deadline' in clean && clean.deadline !== before.deadline) {
    if (!('firstReminderDate' in clean)) clean.firstReminderDate = '';
    if (!('finalReminderDate' in clean)) clean.finalReminderDate = '';
  }
  var next = {};
  Object.keys(before).forEach(function (k) { next[k] = before[k]; });
  Object.keys(clean).forEach(function (k) { next[k] = clean[k]; });
  var firstAt = (next.firstReminderDate || addDays_(next.deadline, -Number(next.firstReminderDays || 0))) + ' ' + next.firstReminderTime;
  var finalAt = (next.finalReminderDate || addDays_(next.deadline, -Number(next.finalReminderDays || 0))) + ' ' + next.finalReminderTime;
  if (('firstReminderDate' in clean || 'finalReminderDate' in clean || 'firstReminderTime' in clean || 'finalReminderTime' in clean) &&
      firstAt.trim().length > 6 && finalAt.trim().length > 6 && !(firstAt < finalAt)) {
    throw apiError_('The first reminder must be scheduled before the final one.', false);
  }
  Object.keys(clean).forEach(function (key) { writeSetting_(sh, ADMIN.SETTINGS[key], clean[key]); });
  SpreadsheetApp.flush();
  var settings = readSettings_(ss);
  if (hasTrigger_()) scheduleReminders_(ss, settings);
  return { ok: true, settings: settings };
}

function writeSetting_(sh, def, value) {
  var last = sh.getLastRow();
  var col = last ? sh.getRange(1, 1, last, 1).getValues() : [];
  for (var i = 0; i < col.length; i++) {
    if (String(col[i][0]).trim() === def.row) {
      // Dates go in as plain text so they read back exactly as typed.
      sh.getRange(i + 1, 2).setNumberFormat('@').setValue(value);
      return;
    }
  }
  sh.appendRow([def.row, '', def.note || '']);
  sh.getRange(sh.getLastRow(), 2).setNumberFormat('@').setValue(value);
  sh.getRange(sh.getLastRow(), 1).setFontWeight('bold');
}

/* ---------------- Teams ---------------- */
function teamColumns_(sh) {
  var lastCol = Math.max(sh.getLastColumn(), 4);
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  return ADMIN.TEAM_COLS.map(function (title, i) {
    var at = head.indexOf(title.toLowerCase());
    return at === -1 ? i : at;
  });
}

function readTeamRows_(ss, settings) {
  var sh = ss.getSheetByName(ADMIN.TEAMS_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  var cols = teamColumns_(sh);
  var width = Math.max.apply(null, cols) + 1;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues();
  var subs = submissions_(ss, settings);
  var out = [];
  rows.forEach(function (r) {
    var name = cellText_(r[cols[0]]);
    if (!name) return;
    var active = String(r[cols[3]]).trim().toLowerCase();
    var s = subs[name.toLowerCase()] || {};
    out.push({
      name: name,
      leadNames: splitNames_(r[cols[1]]).join('; '),
      leadEmails: splitEmails_(r[cols[2]]).all.join('; '),
      active: active !== 'no' && active !== 'false',
      submitted: !!s.sinceOpen,
      lastSubmitted: s.last || ''
    });
  });
  return out;
}

// For each team: the last day it sent a response, and whether it sent
// one since the issue opened. Reads only the Timestamp and Team Name columns.
function submissions_(ss, settings) {
  var out = {};
  var sh = ss.getSheetByName(API.RESPONSE_TAB);
  if (!sh || sh.getLastRow() < 2) return out;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var teamCol = head.indexOf('team name');
  var tsCol = head.indexOf('timestamp');
  if (teamCol === -1) return out;
  if (tsCol === -1) tsCol = 0;
  var tz = tz_(ss);
  var opens = settings.issueOpens || '';
  // An update from an address that isn't allowed doesn't count for its team.
  var contactCol = head.indexOf('contact email');
  var isAllowed = contactCol === -1 ? null : senderFilter_(ss);
  sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach(function (r) {
    if (isAllowed && !isAllowed(r[contactCol])) return;
    var team = cellText_(r[teamCol]).toLowerCase();
    var day = isoDate_(r[tsCol], tz);
    if (!team || !day) return;
    var s = out[team] || (out[team] = { last: '', sinceOpen: false });
    if (day > s.last) s.last = day;
    if (opens && day >= opens) s.sinceOpen = true;
  });
  return out;
}

function adminSaveTeams_(teams) {
  if (!Array.isArray(teams)) throw apiError_('Nothing to save.', false);
  if (teams.length > ADMIN.MAX_TEAMS) throw apiError_('That\'s more teams than the Sheet can hold here.', false);
  var seen = {};
  var clean = teams.map(function (t, i) {
    t = t || {};
    var name = String(t.name || '').trim();
    if (!name) throw apiError_('Team ' + (i + 1) + ' has no name.', false);
    if (name.length > 100) throw apiError_('A team name is too long (100 characters at most).', false);
    if (seen[name.toLowerCase()]) throw apiError_('"' + name + '" is listed twice.', false);
    seen[name.toLowerCase()] = true;
    var list = splitEmails_(t.leadEmails);
    if (list.bad) throw apiError_('A lead email for ' + name + ' doesn\'t look like an email address.', false);
    // Several leads are kept in one cell, separated by semicolons ("Ana; Ben").
    return [name, splitNames_(t.leadNames).join('; '), list.emails.join('; '), t.active === false ? 'No' : 'Yes'];
  });

  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(ADMIN.TEAMS_TAB);
  if (!sh) throw apiError_('The Sheet has no Teams tab yet. Build the Sheet\'s tabs first.', false);
  var cols = teamColumns_(sh);
  var oldRows = Math.max(sh.getLastRow() - 1, 0);
  var height = Math.max(oldRows, clean.length);
  cols.forEach(function (c, k) {
    if (height) sh.getRange(2, c + 1, height, 1).clearContent();
    if (clean.length) {
      sh.getRange(2, c + 1, clean.length, 1).setValues(clean.map(function (r) { return [r[k]]; }));
    }
  });
  if (clean.length) sh.getRange(2, 1, clean.length, 4).setBackground(null);
  SpreadsheetApp.flush();

  var reply = { ok: true, teams: readTeamRows_(ss, readSettings_(ss)) };
  var active = clean.filter(function (r) { return r[3] === 'Yes'; }).map(function (r) { return r[0]; });
  return addFormUpdate_(reply, ss, 'Team Name', active, 'teams');
}

/* ---------------- Sections (Lists tab) ---------------- */
function readSections_(ss) {
  var sh = ss.getSheetByName(ADMIN.LISTS_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  var out = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) {
    var v = cellText_(r[0]);
    if (v && out.indexOf(v) === -1) out.push(v);
  });
  return out;
}

function adminSaveSections_(sections) {
  if (!Array.isArray(sections)) throw apiError_('Nothing to save.', false);
  var clean = [];
  sections.forEach(function (s) {
    var v = String(s == null ? '' : s).trim();
    if (v && clean.indexOf(v) === -1) clean.push(v.slice(0, 100));
  });
  if (clean.length > ADMIN.MAX_SECTIONS) throw apiError_('That\'s too many sections.', false);
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(ADMIN.LISTS_TAB);
  if (!sh) throw apiError_('The Sheet has no Lists tab yet. Build the Sheet\'s tabs first.', false);
  var oldRows = Math.max(sh.getLastRow() - 1, 0);
  if (oldRows) sh.getRange(2, 1, oldRows, 1).clearContent();
  if (clean.length) {
    sh.getRange(2, 1, clean.length, 1).setValues(clean.map(function (v) { return [v]; })).setBackground(null);
  }
  SpreadsheetApp.flush();
  return addFormUpdate_({ ok: true, sections: readSections_(ss) }, ss, 'Category', clean, 'sections');
}

/* ---------------- The Form ---------------- */
function linkedForm_(ss) {
  var tries = [
    function () { var u = ss.getFormUrl(); return u ? FormApp.openByUrl(u) : null; },
    function () { var id = PropertiesService.getScriptProperties().getProperty('FORM_ID'); return id ? FormApp.openById(id) : null; },
    function () { var id = PropertiesService.getDocumentProperties().getProperty('FORM_ID'); return id ? FormApp.openById(id) : null; },
    function () { var u = setting_(ss, 'Form Edit Link'); return u ? FormApp.openByUrl(u) : null; }
  ];
  for (var i = 0; i < tries.length; i++) {
    try { var f = tries[i](); if (f) return f; } catch (e) { /* try the next way */ }
  }
  return null;
}

function formInfo_(ss) {
  var form = linkedForm_(ss);
  var link = setting_(ss, 'Form Link');
  if (!form) return { exists: !!link, url: link, accepting: !!link };
  var url = link;
  try { url = form.getPublishedUrl() || link; } catch (e) { /* keep the Settings link */ }
  var accepting = true;
  try { accepting = form.isAcceptingResponses(); } catch (e) { /* assume open */ }
  return { exists: true, url: url, accepting: accepting };
}

function addFormUpdate_(reply, ss, title, choices, what) {
  var form = linkedForm_(ss);
  reply.formUpdated = false;
  if (!form) return reply;
  try {
    var done = false;
    form.getItems(FormApp.ItemType.LIST).forEach(function (item) {
      if (item.getTitle() !== title || !choices.length) return;
      if (title === 'Team Name') {
        item.asListItem().setChoiceValues(teamChoices_(choices));
        ensureOtherQuestion_(form, item);
      } else {
        item.asListItem().setChoiceValues(choices);
      }
      done = true;
    });
    reply.formUpdated = done;
    if (!done) {
      reply.warning = choices.length
        ? 'The ' + what + ' were saved, but the Form has no "' + title + '" dropdown to update.'
        : 'The ' + what + ' were saved. The Form\'s dropdown was left as it was, because it can\'t be empty.';
    }
  } catch (e) {
    reply.warning = 'The ' + what + ' were saved, but the Form couldn\'t be updated. Try saving again in a minute.';
  }
  return reply;
}

function adminCreateForm_() {
  needSetupFile_();
  var ss = getSpreadsheet_();
  if (linkedForm_(ss) || setting_(ss, 'Form Link')) throw apiError_('The Form already exists.', false);
  if (!tabsBuilt_(ss)) throw apiError_('Build the Sheet\'s tabs first.', false);
  var teams = readTeams_(ss);
  var cats = readCategories_(ss);
  var problem = checkChoices_(teams, cats);
  if (problem) throw apiError_(problem.replace(/\n/g, ' '), false);

  var warnings = [];
  var form = FormApp.create(SETUP.FORM_TITLE);
  // Remember the Form right away so a half-finished run can't create a second one.
  PropertiesService.getScriptProperties().setProperty('FORM_ID', form.getId());
  try { PropertiesService.getDocumentProperties().setProperty(SETUP.PROP_FORM_ID, form.getId()); } catch (e) { /* not bound to the Sheet */ }

  form.setDescription(SETUP.FORM_DESCRIPTION);
  form.setConfirmationMessage(SETUP.CONFIRMATION);
  attempt_(function () { form.setCollectEmail(false); }, 'turn off "Collect email addresses"', warnings);
  attempt_(function () { form.setLimitOneResponsePerUser(false); }, 'turn off "Limit to 1 response"', warnings);
  attempt_(function () { form.setRequireLogin(false); }, 'turn off "Restrict to users in your organization"', warnings);
  addQuestions_(form, teams, cats, warnings);
  attempt_(function () { if (typeof form.setPublished === 'function') form.setPublished(true); }, 'publish the Form', warnings);
  attempt_(function () { form.setAcceptingResponses(true); }, 'turn on "Accepting responses"', warnings);

  var before = tabNames_(ss);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  var responseSheet = findNewTab_(ss, before);
  if (!responseSheet) {
    warnings.push('Couldn\'t find the new response tab. Open the Form, choose Responses > Link to Sheets, and pick this Sheet.');
  } else {
    prepareResponseTab_(responseSheet, false);
    if (responseSheet.getName() !== API.RESPONSE_TAB) {
      try { responseSheet.setName(API.RESPONSE_TAB); } catch (e) {
        warnings.push('Rename the tab "' + responseSheet.getName() + '" to "' + API.RESPONSE_TAB + '".');
      }
    }
  }
  writeFormLinks_(ss, form);
  return { ok: true, url: form.getPublishedUrl(), warnings: warnings };
}

/* ---------------- Bring the existing Form up to date ----------------
 * Run once from the Apps Script editor (pick updateForm, then Run) or the
 * Sheet's Newsletter Setup menu. It:
 *   - takes off the Category question,
 *   - takes off the Preferred Tile Size question, its heading and pictures,
 *   - makes sure Other is the last team, with its write-in question,
 *   - puts the help text, with an example, on every question.
 * Past answers stay in the Sheet (Google keeps a deleted question's column);
 * the builder ignores the Category and Preferred Tile Size columns. */
function updateForm() {
  var form = linkedForm_(getSpreadsheet_());
  var message;
  if (!form) {
    message = 'Couldn\'t find the newsletter Form. Create it first (Newsletter Setup > Create the Form).';
  } else {
    var done = [];
    var removed = removeOldQuestions_(form);
    if (removed.category) done.push('removed the Category question');
    if (removed.size) done.push('removed the Preferred Tile Size question and its pictures');
    var team = form.getItems(FormApp.ItemType.LIST).filter(function (it) { return it.getTitle() === 'Team Name'; })[0];
    if (team) {
      var list = team.asListItem();
      list.setChoiceValues(teamChoices_(list.getChoices().map(function (c) { return c.getValue(); })));
      if (ensureOtherQuestion_(form, team)) done.push('added the Other write-in question');
    }
    var helped = setQuestionHelp_(form);
    if (helped) done.push('added examples to ' + helped + ' question' + (helped === 1 ? '' : 's'));
    message = done.length ? 'Form updated: ' + done.join('; ') + '. Past answers are still in the Sheet.' : 'The Form was already up to date.';
  }
  Logger.log(message);
  try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* run from the editor: the log shows it */ }
  return message;
}

// Deletes the Category and Preferred Tile Size questions (and the tile size
// heading and pictures). Returns what was removed.
function removeOldQuestions_(form) {
  var out = { category: 0, size: 0 };
  form.getItems().forEach(function (it) {
    var title = String(it.getTitle()).trim();
    var type = String(it.getType());
    if (title.toLowerCase() === 'category') { form.deleteItem(it); out.category++; return; }
    if (title === ADMIN.SIZE_QUESTION || title === ADMIN.SIZE_HEADER ||
        (type === String(FormApp.ItemType.IMAGE) && ADMIN.SIZE_PICTURES.indexOf(title) !== -1)) {
      form.deleteItem(it);
      out.size++;
    }
  });
  return out;
}

// Puts each question's help text (with its example) on the Form. Returns how
// many questions were changed.
function setQuestionHelp_(form) {
  var n = 0;
  form.getItems().forEach(function (it) {
    var help = ADMIN.QUESTION_HELP[String(it.getTitle()).trim()];
    if (!help || typeof it.setHelpText !== 'function' || it.getHelpText() === help) return;
    it.setHelpText(help);
    n++;
  });
  return n;
}

/* ---------------- Who can send updates ---------------- */
// The Form stays open to anyone with the link, but only updates sent from
// these addresses (the Form's Contact Email answer) are used: any Lead Email
// on the Teams tab, the Allowed Form Emails setting, and anyone at the
// 350 domain. Returns a test function; addresses are never returned.
function senderFilter_(ss) {
  var allowed = {};
  var add = function (text) { splitEmails_(text).emails.forEach(function (e) { allowed[e.toLowerCase()] = true; }); };
  var sh = ss.getSheetByName(ADMIN.TEAMS_TAB);
  if (sh && sh.getLastRow() >= 2) {
    var col = teamColumns_(sh)[2];
    sh.getRange(2, col + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { add(r[0]); });
  }
  add(readSettings_(ss).allowedEmails);
  var domain = String(PropertiesService.getScriptProperties().getProperty('DOMAIN') || API.DEFAULT_DOMAIN).trim().toLowerCase();
  return function (raw) {
    var e = emailOf_(raw).toLowerCase();
    if (!e) return false;
    return allowed[e] === true || (!!domain && e.slice(-(domain.length + 1)) === '@' + domain);
  };
}

// The Contact Email question tells people which address to use.
var CONTACT_HELP = ADMIN.QUESTION_HELP['Contact Email'];
function updateContactHelp_(form) {
  var done = false;
  form.getItems(FormApp.ItemType.TEXT).forEach(function (it) {
    if (it.getTitle() !== 'Contact Email') return;
    it.setHelpText(CONTACT_HELP);
    done = true;
  });
  return done;
}

/* ---------------- "Other" team ---------------- */
// The Teams tab's teams, then "Other" last (never twice, whatever capitals).
function teamChoices_(teams) {
  var other = ADMIN.OTHER_TEAM.toLowerCase();
  return (teams || []).filter(function (t) { return String(t).trim().toLowerCase() !== other; }).concat([ADMIN.OTHER_TEAM]);
}

// Adds the optional write-in question right after Team Name if it's missing.
function ensureOtherQuestion_(form, teamItem) {
  var has = form.getItems(FormApp.ItemType.TEXT).some(function (it) { return it.getTitle() === ADMIN.OTHER_QUESTION; });
  if (has) return false;
  var q = form.addTextItem().setTitle(ADMIN.OTHER_QUESTION)
    .setHelpText(ADMIN.QUESTION_HELP[ADMIN.OTHER_QUESTION]).setRequired(false);
  if (teamItem) {
    try { form.moveItem(q.getIndex(), teamItem.getIndex() + 1); } catch (e) { /* stays at the end */ }
  }
  return true;
}

// Run from the Apps Script editor (or the Sheet menu) to add "Other" to the
// Form's Team Name dropdown now, plus the write-in question.
function addOtherTeam() {
  var form = linkedForm_(getSpreadsheet_());
  var message;
  if (!form) {
    message = 'Couldn\'t find the newsletter Form. Create it first (Newsletter Setup > Create the Form), then run this again.';
  } else {
    var team = form.getItems(FormApp.ItemType.LIST).filter(function (it) { return it.getTitle() === 'Team Name'; })[0];
    if (!team) {
      message = 'The Form has no "Team Name" dropdown. Did someone rename the question?';
    } else {
      var list = team.asListItem();
      var current = list.getChoices().map(function (c) { return c.getValue(); });
      list.setChoiceValues(teamChoices_(current));
      var added = ensureOtherQuestion_(form, team);
      var helped = false;
      try { helped = updateContactHelp_(form); } catch (e) { /* the help text is optional */ }
      message = '"Other" is now the last Team Name choice.' + (added ? ' Added the question "' + ADMIN.OTHER_QUESTION + '" right after it.' : '') +
        (helped ? ' The Contact Email question now says which address to use.' : '');
    }
  }
  Logger.log(message);
  try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* run from the editor: the log shows it */ }
  return message;
}

function adminSetFormOpen_(open) {
  var form = linkedForm_(getSpreadsheet_());
  if (!form) throw apiError_('There is no Form yet, or this script can\'t open it.', false);
  form.setAcceptingResponses(open);
  return { ok: true, accepting: form.isAcceptingResponses() };
}

/* ---------------- Build the tabs ---------------- */
function adminBuildTabs_() {
  needSetupFile_();
  var ss = getSpreadsheet_();
  var made = [];
  if (!ss.getSheetByName(SETUP.START_TAB)) {
    buildStart_(ss.insertSheet(SETUP.START_TAB, 0));
    made.push(SETUP.START_TAB);
  }
  [[SETUP.TEAMS_TAB, buildTeams_], [SETUP.SETTINGS_TAB, buildSettings_], [SETUP.LISTS_TAB, buildLists_],
   [SETUP.STYLE_TAB, buildStyle_], [SETUP.RESULTS_TAB, buildResults_]].forEach(function (t) {
    if (ss.getSheetByName(t[0])) return;
    t[1](ss.insertSheet(t[0], ss.getNumSheets()));
    made.push(t[0]);
  });
  return { ok: true, created: made };
}

function needSetupFile_() {
  if (typeof SETUP === 'undefined' || typeof addQuestions_ !== 'function' || typeof buildTeams_ !== 'function') {
    throw apiError_('The Apps Script is missing Setup.gs. Add it to the project and deploy a new version.', false);
  }
}

/* ================================================================
 * Reminders
 * ================================================================ */
function fillTemplate_(template, values) {
  return String(template || '').replace(/\{(team|leadNames|deadline|issueTitle|formLink)\}/g, function (all, k) {
    return values[k] != null ? String(values[k]) : all;
  });
}

function shortDate_(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? ADMIN.MONTHS[+m[2] - 1] + ' ' + (+m[3]) : String(iso || '');
}

function addDays_(iso, n) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)).toISOString().slice(0, 10);
}

function templateValues_(settings, form, team) {
  return {
    team: team ? team.name : 'your team',
    leadNames: team && splitNames_(team.leadNames).length ? greetingNames_(team.leadNames) : 'there',
    deadline: shortDate_(settings.deadline) || 'the deadline',
    issueTitle: settings.issueTitle || 'the next newsletter',
    formLink: form.url || '(the Form link)'
  };
}

function reminderPlan_(teams, kind) {
  var recipients = [];
  var skipped = [];
  teams.forEach(function (t) {
    if (!t.active) return;
    var parsed = splitEmails_(t.leadEmails);
    var list = parsed.emails;
    if (kind === 'final' && t.submitted) skipped.push({ team: t.name, reason: 'Already sent an update' });
    else if (!list.length) skipped.push({ team: t.name, reason: parsed.badCount ? 'The lead email isn\'t a complete email address' : 'No lead email' });
    else recipients.push({ team: t.name, emails: list, row: t, leftOut: parsed.badCount });
  });
  return { recipients: recipients, skipped: skipped };
}

function sentKey_(settings, kind) {
  return 'REMINDER_SENT|' + (settings.issueOpens || settings.deadline || 'none') + '|' + kind;
}

function adminReminderPreview_(kind) {
  kind = kind === 'final' ? 'final' : 'first';
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  var form = formInfo_(ss);
  var teams = readTeamRows_(ss, settings);
  var plan = reminderPlan_(teams, kind);
  var first = plan.recipients.length ? plan.recipients[0].row : teams[0];
  var when = PropertiesService.getScriptProperties().getProperty(sentKey_(settings, kind));
  var values = templateValues_(settings, form, first);
  return {
    ok: true,
    subject: fillTemplate_(settings.reminderSubject, values),
    body: fillTemplate_(settings.reminderBody, values),
    recipients: plan.recipients.map(function (r) { return { team: r.team, emails: r.emails, leftOut: r.leftOut || 0 }; }),
    skipped: plan.skipped,
    alreadySent: when ? { when: when } : null,
    quotaLeft: quotaLeft_()
  };
}

function adminSendReminders_(kind, force, by) {
  kind = kind === 'final' ? 'final' : 'first';
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  var form = formInfo_(ss);
  if (!settings.deadline || !settings.issueTitle) throw apiError_('Fill in this issue\'s title and deadline first.', false);
  if (!form.url) throw apiError_('Create the submission Form first, so the reminder has a link.', false);
  var props = PropertiesService.getScriptProperties();
  var key = sentKey_(settings, kind);
  var when = props.getProperty(key);
  if (when && !force) {
    var e = apiError_((kind === 'first' ? 'First' : 'Final') + ' reminders were already sent on ' + shortDate_(when) + '.', false);
    e.needsForce = true;
    throw e;
  }
  var plan = reminderPlan_(readTeamRows_(ss, settings), kind);
  // Google's daily limit counts people, not emails: every lead, plus the summary.
  var needed = plan.recipients.reduce(function (n, r) { return n + r.emails.length; }, 0) +
    splitEmails_(settings.coordinatorEmail).emails.length;
  if (quotaLeft_() < needed) throw apiError_('Google\'s daily email limit for this account is nearly used up. Try again tomorrow.', false);

  var replyTo = splitEmails_(settings.coordinatorEmail).emails[0] || '';
  var sent = [];
  var failed = [];
  plan.recipients.forEach(function (r) {
    var values = templateValues_(settings, form, r.row);
    try {
      var subject = fillTemplate_(settings.reminderSubject, values);
      var text = fillTemplate_(settings.reminderBody, values);
      for (var at = 0; at < r.emails.length; at += ADMIN.MAX_RECIPIENTS_PER_EMAIL) {
        var msg = { to: r.emails.slice(at, at + ADMIN.MAX_RECIPIENTS_PER_EMAIL).join(','), subject: subject, body: text, name: ADMIN.SENDER_NAME };
        if (replyTo) msg.replyTo = replyTo;
        MailApp.sendEmail(msg);
      }
      sent.push({ team: r.team, emails: r.emails });
      logReminder_(ss, kind, r.team, 'sent', by, settings.issueTitle);
    } catch (err) {
      failed.push({ team: r.team, error: 'The email couldn\'t be sent.' });
      logReminder_(ss, kind, r.team, 'failed', by, settings.issueTitle);
    }
  });
  props.setProperty(key, Utilities.formatDate(new Date(), tz_(ss), 'yyyy-MM-dd'));

  var summaryTo = replyTo;
  if (summaryTo) {
    var lines = [(kind === 'first' ? 'First' : 'Final') + ' reminders for ' + settings.issueTitle + ' (' + by + ').', ''];
    lines.push('Sent to: ' + (sent.map(function (s) { return s.team; }).join(', ') || 'nobody'));
    if (plan.skipped.length) lines.push('Skipped: ' + plan.skipped.map(function (s) { return s.team + ' (' + s.reason + ')'; }).join(', '));
    if (failed.length) lines.push('Failed: ' + failed.map(function (f) { return f.team; }).join(', '));
    try {
      MailApp.sendEmail({ to: summaryTo, subject: 'Newsletter reminders sent: ' + settings.issueTitle, body: lines.join('\n'), name: ADMIN.SENDER_NAME });
    } catch (err) { summaryTo = ''; }
  }
  return { ok: true, sent: sent, skipped: plan.skipped, failed: failed, summarySentTo: summaryTo };
}

function adminSendTest_(user) {
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  var form = formInfo_(ss);
  var teams = readTeamRows_(ss, settings);
  var plan = reminderPlan_(teams, 'first');
  var values = templateValues_(settings, form, plan.recipients.length ? plan.recipients[0].row : teams[0]);
  if (quotaLeft_() < 1) throw apiError_('Google\'s daily email limit for this account is used up. Try again tomorrow.', false);
  MailApp.sendEmail({ to: user.email, subject: '[Test] ' + fillTemplate_(settings.reminderSubject, values),
    body: fillTemplate_(settings.reminderBody, values), name: ADMIN.SENDER_NAME });
  return { ok: true, sentTo: user.email };
}

/* ---------------- Automatic reminders ---------------- */
// Automatic reminders are on when the switch was turned on (or, from older
// versions, a daily trigger exists).
function hasTrigger_() {
  var on = PropertiesService.getScriptProperties().getProperty(ADMIN.AUTO_PROP);
  if (on === 'on') return true;
  if (on === 'off') return false;
  try {
    return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === ADMIN.TRIGGER_FN; });
  } catch (e) { return false; }
}

function adminSetAutomatic_(on) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === ADMIN.TRIGGER_FN) ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getScriptProperties().setProperty(ADMIN.AUTO_PROP, on ? 'on' : 'off');
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  if (on) scheduleReminders_(ss, settings);
  return { ok: true, automatic: on, nextRun: on ? nextRun_(ss, settings, true) : '' };
}

// When each reminder goes out: the chosen day and time, in the Sheet's time zone.
function reminderTimes_(ss, settings) {
  var tz = tz_(ss);
  var days = reminderDays_(settings);
  var out = {};
  ['first', 'final'].forEach(function (k) {
    var time = settings[k + 'ReminderTime'] || '09:00';
    if (!days[k]) return;
    var at = Utilities.parseDate(days[k] + ' ' + time, tz, 'yyyy-MM-dd HH:mm');
    if (at && !isNaN(at.getTime())) out[k] = { day: days[k], time: time, at: at };
  });
  return out;
}

// One trigger per reminder still to come, at its exact time. Rebuilt when the
// switch is turned on, when the schedule changes and after each run.
function scheduleReminders_(ss, settings) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === ADMIN.TRIGGER_FN) ScriptApp.deleteTrigger(t);
  });
  var props = PropertiesService.getScriptProperties();
  var times = reminderTimes_(ss, settings);
  var now = Date.now();
  ['first', 'final'].forEach(function (k) {
    var t = times[k];
    if (!t || props.getProperty(sentKey_(settings, k))) return;
    if (t.at.getTime() <= now) return;
    ScriptApp.newTrigger(ADMIN.TRIGGER_FN).timeBased().at(t.at).create();
  });
}

function reminderDays_(settings) {
  return {
    first: settings.firstReminderDate || addDays_(settings.deadline, -Number(settings.firstReminderDays || 0)),
    final: settings.finalReminderDate || addDays_(settings.deadline, -Number(settings.finalReminderDays || 0))
  };
}

function nextRun_(ss, settings, assumeOn) {
  if (!assumeOn && !hasTrigger_()) return '';
  var props = PropertiesService.getScriptProperties();
  var times = reminderTimes_(ss, settings);
  var now = Date.now();
  var next = ['first', 'final'].filter(function (k) {
    return times[k] && times[k].at.getTime() > now - 15 * 60000 && !props.getProperty(sentKey_(settings, k));
  }).map(function (k) { return { kind: k, day: times[k].day, time: times[k].time }; }).sort(function (a, b) { return a.day + a.time < b.day + b.time ? -1 : 1; })[0];
  return next ? shortDate_(next.day) + ' at ' + clock_(next.time) + ' (' + next.kind + ' reminder)' : '';
}

// "17:30" -> "5:30 PM"
function clock_(t) {
  var m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return String(t || '');
  var h = +m[1];
  return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM');
}

// Runs at each scheduled reminder time (and, from older versions, daily).
// Sends a reminder whose time has come (up to 15 minutes early, as Google's
// timed triggers may be), but never one more than 2 days late.
function runAutomaticReminders() {
  var ss = getSpreadsheet_();
  var settings = readSettings_(ss);
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty(ADMIN.AUTO_PROP)) props.setProperty(ADMIN.AUTO_PROP, 'on'); // an older daily trigger
  if (props.getProperty(ADMIN.AUTO_PROP) !== 'on') return;
  var times = reminderTimes_(ss, settings);
  var now = Date.now();
  ['first', 'final'].forEach(function (kind) {
    var t = times[kind];
    if (!t || now < t.at.getTime() - 15 * 60000 || now > t.at.getTime() + 2 * 86400000) return;
    try { withLock_(function () { return adminSendReminders_(kind, false, 'automatic'); }); } catch (e) { /* already sent, or nothing to send */ }
  });
  scheduleReminders_(ss, readSettings_(ss));
}

/* ---------------- Reminder log (team names only, never emails) ----------------
 * Every reminder is saved for good: one row per team, only ever appended.
 * The tab is protected with a warning, so anyone editing it by hand in the
 * Sheet is asked to confirm first. Logs made before the Issue column existed
 * still read fine (their Issue is blank). */
function logSheet_(ss) {
  var sh = ss.getSheetByName(ADMIN.LOG_TAB);
  if (!sh) {
    sh = ss.insertSheet(ADMIN.LOG_TAB, ss.getNumSheets());
    sh.setFrozenRows(1);
  }
  var head = sh.getRange(1, 1, 1, ADMIN.LOG_COLS.length);
  var have = head.getValues()[0];
  if (have.join('|') !== ADMIN.LOG_COLS.join('|')) head.setValues([ADMIN.LOG_COLS]).setFontWeight('bold');
  try {
    if (sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
      sh.protect().setDescription('Reminder history: every reminder sent. Please do not edit or delete rows.').setWarningOnly(true);
    }
  } catch (e) { /* protection is a nice-to-have; the log is still written */ }
  return sh;
}

function logReminder_(ss, kind, team, result, by, issue) {
  var sh = logSheet_(ss);
  sh.appendRow([Utilities.formatDate(new Date(), tz_(ss), 'yyyy-MM-dd h:mm a'), kind, team, result, by, issue || '']);
}

// All saved reminders, oldest first (or only the last `limit` of them).
function readLog_(ss, limit) {
  var sh = ss.getSheetByName(ADMIN.LOG_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  var total = sh.getLastRow() - 1;
  var n = limit ? Math.min(total, limit) : total;
  return sh.getRange(sh.getLastRow() - n + 1, 1, n, ADMIN.LOG_COLS.length).getValues().filter(function (r) {
    return cellText_(r[0]) || cellText_(r[2]);
  }).map(function (r) {
    return { when: cellText_(r[0]), kind: cellText_(r[1]), team: cellText_(r[2]), result: cellText_(r[3]),
      by: cellText_(r[4]) === 'automatic' ? 'automatic' : 'you', issue: cellText_(r[5]) };
  });
}

/* ================================================================
 * Step 5, part F: mark the blurbs on the board as sent
 * ================================================================ */
function adminMarkSent_(items) {
  if (!Array.isArray(items) || !items.length) throw apiError_('No blurbs were sent to mark.', false);
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(API.RESPONSE_TAB);
  if (!sh) throw apiError_('The Sheet has no "' + API.RESPONSE_TAB + '" tab.', false);
  var values = sh.getDataRange().getValues();
  var col = columnIndexes_(values[0] || []);
  if (col.sent === undefined || col.approved === undefined) throw apiError_('The response tab needs columns named "Approved" and "Sent".', false);
  var marked = 0;
  items.forEach(function (it) {
    var m = /^row-(\d+)$/.exec(String(it && it.id));
    var r = m ? Number(m[1]) - 1 : -1;
    var row = r >= 1 && r < values.length ? values[r] : null;
    // The headline must still match, so a sorted or edited Sheet can't mark the wrong row.
    if (!row || !isTrue_(row[col.approved]) || text_(row[col.headline]) !== String(it.headline || '').trim()) return;
    if (!isTrue_(row[col.sent])) sh.getRange(r + 1, col.sent + 1).setValue(true);
    marked++;
  });
  return { ok: true, marked: marked, skipped: items.length - marked };
}

/* ================================================================
 * Helpers
 * ================================================================ */
function tz_(ss) {
  return ss.getSpreadsheetTimeZone() || 'America/Los_Angeles';
}

function isoDate_(v, tz) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(v).trim());
  if (!m) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function cellText_(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\r\n?/g, '\n').trim();
}

// "Ana; Ben; Cam" -> ["Ana", "Ben", "Cam"]. Semicolons separate leads (commas and new lines work too).
function splitNames_(text) {
  var out = [];
  String(text == null ? '' : text).split(/[;,\n]/).forEach(function (p) {
    var n = p.trim();
    if (n && out.indexOf(n) === -1) out.push(n);
  });
  return out;
}

// For the reminder greeting: "Ana", "Ana and Ben", "Ana, Ben and Cam".
function greetingNames_(text) {
  var n = splitNames_(text);
  if (n.length < 2) return n[0] || '';
  return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}

// One entry from a Lead Email cell -> the address, or '' if it isn't one.
// Accepts "ana@x.org", "Ana Ruiz <ana@x.org>" and "mailto:ana@x.org".
function emailOf_(part) {
  var s = String(part || '').trim();
  var m = /<([^<>]+)>/.exec(s);
  if (m) s = m[1].trim();
  s = s.replace(/^mailto:/i, '').trim();
  return ADMIN.EMAIL_RE.test(s) ? s : '';
}

// A Lead Email cell: several leads are separated by semicolons ("ana@x.org;
// ben@x.org"; commas and new lines work too). Each lead is a separate person
// who gets the team's reminder.
//   emails:   the real addresses, each once (capitals ignored)
//   badCount: entries that aren't an email address
//   all:      the addresses plus the bad entries as typed, for the Setup page
function splitEmails_(text) {
  var seen = {};
  var emails = [];
  var all = [];
  var badCount = 0;
  String(text == null ? '' : text).split(/[,;\n]/).forEach(function (part) {
    var raw = part.trim();
    if (!raw) return;
    var e = emailOf_(raw);
    var key = (e || raw).toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    if (e) emails.push(e); else badCount++;
    all.push(e || raw);
  });
  return { emails: emails, bad: badCount > 0, badCount: badCount, all: all };
}

function quotaLeft_() {
  try { return MailApp.getRemainingDailyQuota(); } catch (e) { return 0; }
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (e) { throw apiError_('Someone else is doing this right now. Try again in a minute.', false); }
  try { return fn(); } finally { lock.releaseLock(); }
}

// Run once from the editor after pasting this file: Google asks for the
// email, Forms and trigger permissions the Setup page needs.
function authorizeAdmin() {
  var ss = getSpreadsheet_();
  linkedForm_(ss);
  MailApp.getRemainingDailyQuota();
  ScriptApp.getProjectTriggers();
  Logger.log('Authorized. Now deploy a new version (Deploy > Manage deployments > edit > New version).');
}
