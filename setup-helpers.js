/*
 * setup-helpers.js: small, pure helpers for the Setup and reminders page.
 * No DOM, no network. Runs in the browser (window.N350Setup) and in Node
 * (require('./setup-helpers.js')) so the tests can check them.
 * Every message is plain language and never repeats an email address.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.N350Setup = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    TITLE: 80,
    SLUG: 80,
    TEAM_NAME: 80,
    SECTIONS: 15,
    SECTION: 40,
    SUBJECT: 200,
    BODY: 5000
  };
  var PLACEHOLDERS = ['team', 'leadNames', 'deadline', 'issueTitle', 'formLink'];
  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
    'august', 'september', 'october', 'november', 'december'];
  var SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function str(v) {
    return v == null ? '' : String(v);
  }

  /*
   * "December 2026" -> "dec-26-newsletter", matching past issues.
   * A title without a month name and a four-digit year gives '' (no
   * suggestion).
   */
  function slugFromTitle(title) {
    var m = /(^|[^a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*,?\s+(\d{4})(?!\d)/i.exec(str(title));
    if (!m) return '';
    var word = m[2].toLowerCase().slice(0, 3);
    var full = /^[a-z]+/i.exec(str(title).slice(m.index + m[1].length))[0].toLowerCase();
    var index = SHORT.indexOf(word);
    // The word must be a real month name or its start ("Dec", "Decem…").
    if (index === -1 || MONTHS[index].indexOf(full) !== 0) return '';
    return SHORT[index] + '-' + m[3].slice(2) + '-newsletter';
  }

  var EMAIL_RE = /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[A-Za-z]{2,}$/;

  function isEmail(value) {
    return EMAIL_RE.test(str(value).trim());
  }

  // "Ana Ruiz <ana@x.org>" and "mailto:ana@x.org" count as ana@x.org.
  function emailOf(part) {
    var s = str(part).trim();
    var m = /<([^<>]+)>/.exec(s);
    if (m) s = m[1].trim();
    s = s.replace(/^mailto:/i, '').trim();
    return isEmail(s) ? s : '';
  }

  /*
   * "ana@x.org; ben@x.org" -> { emails: [...], invalidCount: 0 }.
   * Separated by semicolons, as in the Sheet (commas and new lines are accepted too).
   * Duplicates (ignoring capitals) are dropped.
   */
  function parseEmailList(text) {
    var seen = {};
    var emails = [];
    var invalidCount = 0;
    str(text).split(/[,;\n]/).forEach(function (part) {
      if (!part.trim()) return;
      var e = emailOf(part);
      if (!e) { invalidCount++; return; }
      var key = e.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      emails.push(e);
    });
    return { emails: emails, invalidCount: invalidCount };
  }

  function realDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(iso).trim());
    if (!m) return false;
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }

  // Today's date as yyyy-mm-dd on this computer (no time zone maths).
  function todayIso(date) {
    var d = date || new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // "2026-12-11" -> "December 11, 2026" (for previews only).
  function prettyDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(iso).trim());
    if (!m || !realDate(iso)) return str(iso);
    var month = MONTHS[+m[2] - 1];
    return month.charAt(0).toUpperCase() + month.slice(1) + ' ' + (+m[3]) + ', ' + m[1];
  }

  /*
   * { issueTitle, issueSlug, deadline } -> { errors: {field: msg}, warnings: {field: msg} }
   */
  function validateIssue(v, today) {
    v = v || {};
    var errors = {};
    var warnings = {};
    var title = str(v.issueTitle).trim();
    var slug = str(v.issueSlug).trim();
    var deadline = str(v.deadline).trim();
    if (!title) errors.issueTitle = 'Give the issue a title, for example "December 2026".';
    else if (title.length > LIMITS.TITLE) errors.issueTitle = 'Keep the title to ' + LIMITS.TITLE + ' characters or fewer.';
    if (!slug) errors.issueSlug = 'Give the issue a web address name, for example dec-26-newsletter.';
    else if (slug.length > LIMITS.SLUG) errors.issueSlug = 'Keep this to ' + LIMITS.SLUG + ' characters or fewer.';
    else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      errors.issueSlug = 'Use only lowercase letters, numbers and single hyphens, with no spaces (for example dec-26-newsletter).';
    }
    if (!deadline) errors.deadline = 'Choose the deadline for submissions.';
    else if (!realDate(deadline)) errors.deadline = 'That isn\'t a real date. Use the date picker, or write it as yyyy-mm-dd.';
    else if (today && deadline < today) warnings.deadline = 'This deadline is in the past. That\'s fine if you meant it.';
    return { errors: errors, warnings: warnings };
  }

  /*
   * rows: [{ name, leadNames, leadEmails, active }]
   * -> { rows: [{field: msg}], count }
   */
  function validateTeams(rows) {
    var out = [];
    var count = 0;
    var seen = {};
    (rows || []).forEach(function (row, i) {
      var e = {};
      var name = str(row && row.name).trim();
      var key = name.toLowerCase();
      if (!name) e.name = 'Give this team a name, or remove the row.';
      else if (name.length > LIMITS.TEAM_NAME) e.name = 'Keep team names to ' + LIMITS.TEAM_NAME + ' characters or fewer.';
      else if (/\(replace\)\s*$/i.test(name)) e.name = 'Replace this example row with a real team name.';
      else if (seen[key] !== undefined) e.name = 'Another team already has this name (row ' + (seen[key] + 1) + ').';
      if (name && seen[key] === undefined) seen[key] = i;
      var parsed = parseEmailList(row && row.leadEmails);
      if (parsed.invalidCount) {
        e.leadEmails = parsed.invalidCount === 1
          ? 'One of these isn\'t a complete email address. Separate several with semicolons.'
          : parsed.invalidCount + ' of these aren\'t complete email addresses. Separate several with semicolons.';
      }
      out.push(e);
      count += Object.keys(e).length;
    });
    return { rows: out, count: count };
  }

  /*
   * list of section names -> { items: [msg|''], general: msg|'', clean: [...] }
   * Blank entries are ignored.
   */
  function validateSections(list) {
    var items = [];
    var clean = [];
    var seen = {};
    var bad = 0;
    (list || []).forEach(function (raw) {
      var s = str(raw).trim();
      var msg = '';
      if (!s) { items.push(''); return; }
      if (s.length > LIMITS.SECTION) msg = 'Keep section names to ' + LIMITS.SECTION + ' characters or fewer.';
      else if (seen[s.toLowerCase()]) msg = 'This section is already in the list.';
      if (msg) bad++;
      else { seen[s.toLowerCase()] = true; clean.push(s); }
      items.push(msg);
    });
    var general = clean.length + bad > LIMITS.SECTIONS
      ? 'Use at most ' + LIMITS.SECTIONS + ' suggestions.' : '';
    return { items: items, general: general, clean: clean, count: bad + (general ? 1 : 0) };
  }

  /*
   * { firstReminderDays, finalReminderDays, coordinatorEmail, reminderSubject, reminderBody }
   * -> { errors: {field: msg} }
   */
  // "9:00" or "09:00" -> "09:00"; null if it isn't a 24-hour time.
  function timeOf(v) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(str(v).trim());
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return ('0' + m[1]).slice(-2) + ':' + m[2];
  }

  function validateReminders(v) {
    v = v || {};
    var errors = {};
    ['first', 'final'].forEach(function (k) {
      var d = str(v[k + 'ReminderDate']).trim();
      if (!d) errors[k + 'ReminderDate'] = 'Choose the day this reminder goes out.';
      else if (!realDate(d)) errors[k + 'ReminderDate'] = 'That isn\'t a real date.';
      if (!timeOf(v[k + 'ReminderTime'])) errors[k + 'ReminderTime'] = 'Choose a time, like 09:00 or 17:30.';
    });
    if (!errors.firstReminderDate && !errors.finalReminderDate && !errors.firstReminderTime && !errors.finalReminderTime) {
      var a = str(v.firstReminderDate).trim() + ' ' + timeOf(v.firstReminderTime);
      var b = str(v.finalReminderDate).trim() + ' ' + timeOf(v.finalReminderTime);
      if (!(a < b)) errors.firstReminderDate = 'The first reminder must go out before the final one.';
      else if (realDate(str(v.deadline).trim()) && str(v.finalReminderDate).trim() > str(v.deadline).trim()) {
        errors.finalReminderDate = 'The final reminder should go out on or before the deadline.';
      }
    }
    var coord = parseEmailList(v.coordinatorEmail);
    if (coord.invalidCount) errors.coordinatorEmail = 'That isn\'t a complete email address. Separate several with semicolons.';
    else if (!coord.emails.length) errors.coordinatorEmail = 'Add the email address that gets the summary after reminders go out.';
    var subject = str(v.reminderSubject).trim();
    if (!subject) errors.reminderSubject = 'Write a subject line.';
    else if (subject.length > LIMITS.SUBJECT) errors.reminderSubject = 'Keep the subject to ' + LIMITS.SUBJECT + ' characters or fewer.';
    var body = str(v.reminderBody).trim();
    if (!body) errors.reminderBody = 'Write the message.';
    else if (body.length > LIMITS.BODY) errors.reminderBody = 'Keep the message to ' + LIMITS.BODY + ' characters or fewer.';
    else if (body.indexOf('{formLink}') === -1) errors.reminderBody = 'Include {formLink} so teams can find the Form.';
    return { errors: errors };
  }

  function validateAdmins(text) {
    var parsed = parseEmailList(text);
    if (parsed.invalidCount) return 'One of these isn\'t a complete email address. Separate several with semicolons.';
    if (!parsed.emails.length) return 'Add at least one admin, or nobody will be able to use this page.';
    return '';
  }

  /*
   * "Ana; Ben; Cam" (the Sheet's Lead Name cell) -> ["Ana", "Ben", "Cam"].
   * Semicolons separate names (commas and new lines are accepted too).
   */
  function splitNames(text) {
    var out = [];
    str(text).split(/[;,\n]/).forEach(function (part) {
      var n = part.trim();
      if (n && out.indexOf(n) === -1) out.push(n);
    });
    return out;
  }

  // For the Sheet: "Ana; Ben; Cam".
  function joinNames(text) {
    return splitNames(text).join('; ');
  }

  // For a greeting: "Ana", "Ana and Ben", "Ana, Ben and Cam".
  function greetingNames(text) {
    var n = splitNames(text);
    if (n.length < 2) return n[0] || '';
    return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  }

  /*
   * Fills {team}, {leadNames}, {deadline}, {issueTitle} and {formLink}.
   * Unknown {words} are left as they are. Plain text only.
   */
  function renderPlaceholders(template, values) {
    values = values || {};
    return str(template).replace(/\{([A-Za-z]+)\}/g, function (all, key) {
      return PLACEHOLDERS.indexOf(key) !== -1 && values[key] != null ? str(values[key]) : all;
    });
  }

  return {
    LIMITS: LIMITS,
    PLACEHOLDERS: PLACEHOLDERS,
    slugFromTitle: slugFromTitle,
    isEmail: isEmail,
    parseEmailList: parseEmailList,
    splitNames: splitNames,
    joinNames: joinNames,
    greetingNames: greetingNames,
    realDate: realDate,
    todayIso: todayIso,
    prettyDate: prettyDate,
    validateIssue: validateIssue,
    validateTeams: validateTeams,
    validateSections: validateSections,
    validateReminders: validateReminders,
    timeOf: timeOf,
    validateAdmins: validateAdmins,
    renderPlaceholders: renderPlaceholders
  };
});
