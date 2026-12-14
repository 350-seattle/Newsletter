/*
 * setup-fake.js: an in-memory stand-in for the Apps Script's setup and
 * reminder actions (see README, "Appendix: backend contract").
 *
 * Used in two places:
 *   - sample mode (?demo=1) in the browser, so the Setup page can be
 *     clicked through with nothing sent anywhere;
 *   - the browser tests' fake web app (tests/e2e/run.mjs), with state
 *     kept between calls and switches for the awkward replies.
 *
 * It never sends email. "Sending" only writes to its own log.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.N350SetupFake = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ADMIN_ONLY = ['adminState', 'buildTabs', 'saveSettings', 'saveTeams', 'saveSections', 'createForm',
    'setFormOpen', 'reminderPreview', 'sendReminders', 'sendTestReminder', 'setAutomaticReminders'];
  var SETTING_KEYS = ['issueTitle', 'issueSlug', 'deadline', 'issueOpens', 'coordinatorEmail', 'firstReminderDays',
    'finalReminderDays', 'reminderSubject', 'reminderBody', 'adminEmails', 'allowedEmails',
    'firstReminderDate', 'firstReminderTime', 'finalReminderDate', 'finalReminderTime'];
  var TABS = ['Start Here', 'Teams', 'Settings', 'Lists', 'Style Guide', 'Results'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function copy(x) { return JSON.parse(JSON.stringify(x)); }

  function emails(text) {
    return String(text || '').split(/[,;\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function shortDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? MONTHS[+m[2] - 1] + ' ' + (+m[3]) : String(iso || '');
  }

  function addDays(iso, n) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
    return d.toISOString().slice(0, 10);
  }

  function fill(template, values) {
    return String(template || '').replace(/\{(team|leadNames|deadline|issueTitle|formLink)\}/g, function (all, k) {
      return values[k] != null ? String(values[k]) : all;
    });
  }

  function emptyState() {
    return {
      sheet: { tabsBuilt: false },
      form: { exists: false, url: '', accepting: false, sizeQuestion: false },
      settings: {
        issueTitle: '', issueSlug: '', deadline: '', issueOpens: '',
        coordinatorEmail: '', firstReminderDays: 5, finalReminderDays: 1,
        firstReminderDate: '', firstReminderTime: '09:00', finalReminderDate: '', finalReminderTime: '09:00',
        reminderSubject: '{issueTitle}: your update is due {deadline}',
        reminderBody: 'Hi {leadNames},\n\nPlease send {team}\'s update for {issueTitle} by {deadline}: {formLink}\n\nThank you!',
        adminEmails: ''
      },
      teams: [],
      sections: [],
      reminders: { automatic: false, nextRun: '', quotaLeft: 1500, log: [] }
    };
  }

  // A filled-in state for sample mode: everything made up.
  function sampleState(adminEmail) {
    var s = emptyState();
    s.sheet.tabsBuilt = true;
    s.settings.issueTitle = 'December 2026';
    s.settings.issueSlug = 'dec-26-newsletter';
    s.settings.deadline = '2026-12-11';
    s.settings.issueOpens = '2026-12-01';
    s.settings.coordinatorEmail = 'newsletter@example.org';
    s.settings.adminEmails = adminEmail || 'you@example.org';
    s.teams = [
      { name: 'Climate Justice', leadNames: 'Ana', leadEmails: 'ana@example.org', active: true, submitted: true, lastSubmitted: '2026-12-02' },
      { name: 'Civic Action Team', leadNames: 'Ben; Cam', leadEmails: 'ben@example.org; cam@example.org', active: true, submitted: false, lastSubmitted: '2026-11-04' },
      { name: 'Art Builds', leadNames: 'Dee', leadEmails: '', active: true, submitted: false, lastSubmitted: '' },
      { name: 'Transportation', leadNames: 'Eli', leadEmails: 'eli@example.org', active: true, submitted: false, lastSubmitted: '' },
      { name: 'Book Club', leadNames: 'Fay', leadEmails: 'fay@example.org', active: false, submitted: false, lastSubmitted: '' }
    ];
    s.sections = ['Take action', 'Events', 'Team news', 'Get involved'];
    s.issues = [
      { title: 'November 2026', url: 'https://example.org/2026/11/06/nov-26-newsletter/', date: '2026-11-06', status: 'publish', slug: 'nov-26-newsletter', sample: false },
      { title: 'October 2026', url: 'https://example.org/2026/10/02/oct-26-newsletter/', date: '2026-10-02', status: 'publish', slug: 'oct-26-newsletter', sample: false },
      { title: 'Sample (not public): December 2026', url: 'https://example.org/?p=12', date: '2026-12-02', status: 'draft', slug: 'sample-dec-26-newsletter', sample: true }
    ];
    s.reminders.log = [
      { when: '2026-11-06 9:00 AM', kind: 'first', team: 'Civic Action Team', result: 'sent', by: 'automatic', issue: 'November 2026' }
    ];
    return s;
  }

  /*
   * create({ state, options }) -> { handle(action, body, callerEmail), state() }
   * options.failFormUpdate: saving teams/sections reports the Form couldn't be updated
   * options.failTeams: [team names] whose reminder fails to send
   * options.now: function returning a display time for the log
   */
  function create(config) {
    config = config || {};
    var st = config.state ? copy(config.state) : emptyState();
    var options = config.options || {};
    var sentKinds = {}; // issueOpens + kind -> when
    var formCount = 0;
    function now() { return options.now ? options.now() : '2026-12-03 10:00 AM'; }

    function isAdmin(email) {
      var e = String(email || '').toLowerCase();
      return !!e && emails(st.settings.adminEmails).some(function (a) { return a.toLowerCase() === e; });
    }

    function issueValues(team) {
      return {
        team: team ? team.name : 'your team',
        leadNames: team ? (team.leadNames || 'there') : 'there',
        deadline: shortDate(st.settings.deadline) || 'the deadline',
        issueTitle: st.settings.issueTitle || 'the next newsletter',
        formLink: st.form.url || '(the Form link)'
      };
    }

    function plan(kind) {
      var recipients = [];
      var skipped = [];
      st.teams.forEach(function (t) {
        if (!t.active) return;
        var list = emails(t.leadEmails);
        if (kind === 'final' && t.submitted) skipped.push({ team: t.name, reason: 'Already sent an update' });
        else if (!list.length) skipped.push({ team: t.name, reason: 'No lead email' });
        else recipients.push({ team: t.name, emails: list });
      });
      return { recipients: recipients, skipped: skipped };
    }

    function adminState() {
      return {
        ok: true,
        sheet: copy(st.sheet),
        form: { exists: st.form.exists, url: st.form.url, accepting: st.form.accepting, sizeQuestion: st.form.exists ? st.form.sizeQuestion === true : undefined },
        settings: copy(st.settings),
        teams: copy(st.teams),
        sections: copy(st.sections),
        reminders: { automatic: st.reminders.automatic, nextRun: st.reminders.nextRun,
          quotaLeft: st.reminders.quotaLeft, log: st.reminders.log.slice(-20) }
      };
    }

    // Blank reminder days follow the deadline, like the real Sheet.
    function fillDays() {
      var s = st.settings;
      if (!s.firstReminderDate && s.deadline) s.firstReminderDate = addDays(s.deadline, -Number(s.firstReminderDays || 0));
      if (!s.finalReminderDate && s.deadline) s.finalReminderDate = addDays(s.deadline, -Number(s.finalReminderDays || 0));
    }

    function nextRun() {
      fillDays();
      if (!st.reminders.automatic || !st.settings.firstReminderDate) return '';
      return st.settings.firstReminderDate + ' ' + (st.settings.firstReminderTime || '09:00');
    }

    function fail(error, extra) {
      var out = { ok: false, error: error };
      Object.keys(extra || {}).forEach(function (k) { out[k] = extra[k]; });
      return out;
    }

    function handle(action, body, callerEmail) {
      fillDays();
      body = body || {};
      if (action === 'me') return { ok: true, you: { email: callerEmail, isAdmin: isAdmin(callerEmail) } };
      if (ADMIN_ONLY.indexOf(action) !== -1 && !isAdmin(callerEmail)) {
        return fail('Only newsletter admins can do that.', { forbidden: true });
      }
      switch (action) {
        case 'adminState':
          return adminState();

        case 'home':
          return {
            ok: true,
            current: { title: st.settings.issueTitle, slug: st.settings.issueSlug, deadline: st.settings.deadline, issueOpens: st.settings.issueOpens },
            issues: copy(st.issues || []),
            reminders: { automatic: st.reminders.automatic, nextRun: st.reminders.nextRun, log: st.reminders.log.slice().reverse() }
          };

        case 'buildTabs': {
          var created = st.sheet.tabsBuilt ? [] : TABS.slice();
          st.sheet.tabsBuilt = true;
          return { ok: true, created: created };
        }

        case 'saveSettings': {
          var incoming = body.settings || {};
          var oldOpens = st.settings.issueOpens;
          if ('deadline' in incoming && incoming.deadline !== st.settings.deadline) {
            if (!('firstReminderDate' in incoming)) st.settings.firstReminderDate = '';
            if (!('finalReminderDate' in incoming)) st.settings.finalReminderDate = '';
          }
          SETTING_KEYS.forEach(function (k) {
            if (Object.prototype.hasOwnProperty.call(incoming, k)) st.settings[k] = incoming[k];
          });
          if (st.settings.issueOpens !== oldOpens) {
            st.teams.forEach(function (t) { t.submitted = false; });
          }
          st.reminders.nextRun = nextRun();
          return { ok: true, settings: copy(st.settings) };
        }

        case 'saveTeams': {
          var before = {};
          st.teams.forEach(function (t) { before[t.name.toLowerCase()] = t; });
          st.teams = (body.teams || []).map(function (t) {
            var old = before[String(t.name || '').toLowerCase()] || {};
            return { name: String(t.name || '').trim(), leadNames: String(t.leadNames || ''), leadEmails: String(t.leadEmails || ''),
              active: t.active !== false, submitted: !!old.submitted, lastSubmitted: old.lastSubmitted || '' };
          });
          var reply = { ok: true, teams: copy(st.teams), formUpdated: st.form.exists && !options.failFormUpdate };
          if (st.form.exists && options.failFormUpdate) {
            reply.warning = 'The teams were saved, but the Form\'s team list couldn\'t be updated. Try saving again in a minute.';
          }
          return reply;
        }

        case 'saveSections': {
          st.sections = (body.sections || []).map(function (s) { return String(s).trim(); }).filter(Boolean);
          var r = { ok: true, sections: copy(st.sections), formUpdated: st.form.exists && !options.failFormUpdate };
          if (st.form.exists && options.failFormUpdate) {
            r.warning = 'The sections were saved, but the Form\'s suggestions couldn\'t be updated. Try saving again in a minute.';
          }
          return r;
        }

        case 'createForm': {
          if (st.form.exists) return fail('The Form already exists.');
          if (!st.teams.some(function (t) { return t.active; })) return fail('Add at least one active team before creating the Form.');
          formCount++;
          st.form = { exists: true, url: 'https://forms.gle/fake-newsletter-form-' + formCount, accepting: true, sizeQuestion: true };
          return { ok: true, url: st.form.url, warnings: [] };
        }

        case 'setFormOpen':
          if (!st.form.exists) return fail('There is no Form yet.');
          st.form.accepting = body.open === true;
          return { ok: true, accepting: st.form.accepting };

        case 'reminderPreview': {
          var kind = body.kind === 'final' ? 'final' : 'first';
          var p = plan(kind);
          var first = p.recipients.length ? st.teams.filter(function (t) { return t.name === p.recipients[0].team; })[0] : st.teams[0];
          var when = sentKinds[st.settings.issueOpens + '|' + kind];
          return {
            ok: true,
            subject: fill(st.settings.reminderSubject, issueValues(first)),
            body: fill(st.settings.reminderBody, issueValues(first)),
            recipients: p.recipients,
            skipped: p.skipped,
            alreadySent: when ? { when: when } : null,
            quotaLeft: st.reminders.quotaLeft
          };
        }

        case 'sendReminders': {
          var k = body.kind === 'final' ? 'final' : 'first';
          var key = st.settings.issueOpens + '|' + k;
          if (sentKinds[key] && body.force !== true) {
            return fail((k === 'first' ? 'First' : 'Final') + ' reminders were already sent on ' + shortDate(sentKinds[key]) + '.', { needsForce: true });
          }
          var plan2 = plan(k);
          var sent = [];
          var failed = [];
          plan2.recipients.forEach(function (rcp) {
            if ((options.failTeams || []).indexOf(rcp.team) !== -1) {
              failed.push({ team: rcp.team, error: 'The email service refused this message.' });
              st.reminders.log.push({ when: now(), kind: k, team: rcp.team, result: 'failed', by: 'you', issue: st.settings.issueTitle });
              return;
            }
            sent.push(rcp);
            st.reminders.quotaLeft -= rcp.emails.length;
            st.reminders.log.push({ when: now(), kind: k, team: rcp.team, result: 'sent', by: 'you', issue: st.settings.issueTitle });
          });
          sentKinds[key] = now().slice(0, 10);
          return { ok: true, sent: sent, skipped: plan2.skipped, failed: failed,
            summarySentTo: emails(st.settings.coordinatorEmail)[0] || '' };
        }

        case 'sendTestReminder':
          st.reminders.quotaLeft -= 1;
          return { ok: true, sentTo: callerEmail };

        case 'setAutomaticReminders':
          st.reminders.automatic = body.on === true;
          st.reminders.nextRun = nextRun();
          return { ok: true, automatic: st.reminders.automatic, nextRun: st.reminders.nextRun };

        case 'markSent': {
          var list = Array.isArray(body.items) ? body.items : [];
          var marked = list.filter(function (i) { return i && /^row-\d+$/.test(String(i.id)); }).length;
          return { ok: true, marked: marked, skipped: list.length - marked };
        }

        default:
          return fail('That request wasn\'t recognized.');
      }
    }

    return { handle: handle, state: function () { return copy(st); } };
  }

  return { create: create, emptyState: emptyState, sampleState: sampleState };
});
