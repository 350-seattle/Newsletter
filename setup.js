/*
 * setup.js: the "Setup and reminders" page (anyone signed in).
 *
 * app.js creates it with N350SetupPage.create(api) and shows it at #setup.
 * Everything goes through api.call(action, payload): the real Apps Script,
 * which reads and writes the newsletter Sheet (apps-script/Admin.gs).
 *
 * Rules this file follows:
 * - Text from the Sheet (team names, lead names, emails) only ever goes
 *   into the page with textContent or input values, never innerHTML.
 * - Lead emails and lead names are never stored (no
 *   localStorage/sessionStorage), never put in the address bar, never
 *   logged, and never put into a status or error message.
 * - The browser never sends email and never decides who gets one: it
 *   saves teams with saveTeams, and the server sends to what it saved.
 * - Every button that talks to the server ignores clicks while its
 *   request is running, so a double click can't send twice.
 */
(function (root) {
  'use strict';

  function create(api) {
    var H = api.helpers;
    var el = api.el;
    var data = null;          // the last adminState reply
    var dirty = {};           // section id -> true when it has unsaved edits
    var teamsDraft = [];
    var sectionsDraft = [];
    var lastSuggestion = '';
    var sending = false;

    function byId(id) { return document.getElementById(id); }
    function copy(x) { return JSON.parse(JSON.stringify(x)); }
    function content(id) { return byId(id).querySelector('.nb-setup-content'); }
    function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

    function status(id, text, kind) {
      var p = byId(id).querySelector('.nb-status');
      p.textContent = text || '';
      p.className = 'nb-status' + (kind ? ' nb-status--' + kind : '');
    }

    function errorText(err) {
      if (err && err.forbidden) return 'Only newsletter admins can do that.';
      if (err && err.said) return 'The newsletter sheet said: "' + err.said + '"';
      return api.asUserError(err);
    }

    function busy(btn, on, label) {
      if (!btn) return;
      if (on) {
        btn.dataset.busy = '1';
        btn.dataset.label = btn.textContent;
        if (label) btn.textContent = label;
        btn.setAttribute('aria-disabled', 'true');
      } else {
        delete btn.dataset.busy;
        if (btn.dataset.label) btn.textContent = btn.dataset.label;
        delete btn.dataset.label;
        if (!btn.dataset.off) btn.removeAttribute('aria-disabled');
      }
    }

    function blocked(btn) {
      return !!btn && (!!btn.dataset.busy || btn.getAttribute('aria-disabled') === 'true');
    }

    // Turns a button off for a reason other than a running request.
    function off(btn, isOff) {
      if (isOff) { btn.dataset.off = '1'; btn.setAttribute('aria-disabled', 'true'); }
      else { delete btn.dataset.off; if (!btn.dataset.busy) btn.removeAttribute('aria-disabled'); }
    }

    function button(id, text, cls, onClick) {
      var b = el('button', { type: 'button', className: 'nb-btn' + (cls ? ' ' + cls : ''), id: id, text: text });
      b.addEventListener('click', onClick);
      return b;
    }

    // One call to the server. Resolves { reply } or { err }; never throws.
    function run(btn, sectionId, workingText, action, payload) {
      if (blocked(btn)) return Promise.resolve({ skipped: true });
      busy(btn, true, workingText);
      if (sectionId && workingText) status(sectionId, workingText);
      return api.call(action, payload || {}).then(function (reply) {
        busy(btn, false);
        return { reply: reply };
      }, function (err) {
        busy(btn, false);
        if (sectionId) status(sectionId, errorText(err), 'error');
        return { err: err };
      });
    }

    function setDirty(id, on) {
      var was = !!dirty[id];
      dirty[id] = !!on;
      byId(id).classList.toggle('is-dirty', !!on);
      if (on && !was) status(id, 'Changed, not saved yet.', 'dirty');
    }

    function anyDirty() {
      return Object.keys(dirty).some(function (k) { return dirty[k]; });
    }

    // A labelled field with help text and a message line for problems.
    function field(o) {
      var input = o.textarea
        ? el('textarea', { className: 'nb-input' + (o.big ? ' nb-textarea-big' : ''), id: o.id, rows: o.rows || 4 })
        : el('input', { className: 'nb-input', id: o.id, type: o.type || 'text', inputmode: o.inputmode, autocomplete: 'off',
          spellcheck: o.spellcheck === false ? 'false' : null, min: o.min, max: o.max, step: o.step, maxlength: o.maxlength });
      input.value = o.value == null ? '' : String(o.value);
      var describedBy = [];
      var wrap = el('div', { className: 'nb-field' }, [el('label', { className: 'nb-label', for: o.id, text: o.label })]);
      if (o.help) {
        wrap.appendChild(el('p', { className: 'nb-help', id: o.id + '-help', text: o.help }));
        describedBy.push(o.id + '-help');
      }
      wrap.appendChild(input);
      wrap.appendChild(el('p', { className: 'nb-field-msg', id: o.id + '-err' }));
      describedBy.push(o.id + '-err');
      input.setAttribute('aria-describedby', describedBy.join(' '));
      if (o.onInput) input.addEventListener('input', o.onInput);
      return wrap;
    }

    function fieldMessage(id, msg, kind) {
      var m = byId(id + '-err');
      var input = byId(id);
      if (!m || !input) return;
      m.textContent = msg || '';
      m.className = 'nb-field-msg' + (msg ? ' nb-field-msg--' + (kind || 'error') : '');
      if (msg && kind !== 'warn') input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }

    function showErrors(ids, errors, warnings) {
      var first = null;
      ids.forEach(function (id) {
        var key = id.split('|')[1];
        var fid = id.split('|')[0];
        if (errors[key]) { fieldMessage(fid, errors[key], 'error'); if (!first) first = fid; }
        else if (warnings && warnings[key]) fieldMessage(fid, warnings[key], 'warn');
        else fieldMessage(fid, '');
      });
      return first;
    }

    function activeTeamCount() {
      return ((data && data.teams) || []).filter(function (t) { return t.active; }).length;
    }

    function issueFilled() {
      var s = (data && data.settings) || {};
      return !!(s.issueTitle && s.issueSlug && s.deadline);
    }

    function niceDate(iso) {
      return iso ? H.prettyDate(iso) : '';
    }

    // ----------------------------------------------------------------
    // Gate: who can see this page
    // ----------------------------------------------------------------
    function showGate(kind) {
      var gate = byId('setup-gate');
      byId('setup-body').hidden = true;
      gate.hidden = false;
      clear(gate);
      if (kind === 'signin') {
        gate.appendChild(el('p', { text: 'Sign in with your 350 email to use this page.' }));
        var b = button('setup-signin', 'Sign in with your 350 email', '', function () {
          api.signIn().then(function () { return api.refreshMe(); }).then(enter, function (err) {
            gate.appendChild(el('p', { className: 'nb-status nb-status--error', role: 'alert', text: errorText(err) }));
          });
        });
        gate.appendChild(b);
      } else if (kind === 'checking') {
        gate.appendChild(el('p', { role: 'status', text: 'Checking your account…' }));
      } else {
        gate.appendChild(el('p', { className: 'nb-gate-title', text: 'Only newsletter admins can use this page.' }));
        gate.appendChild(el('p', { text: 'The newsletter Sheet refused your account. Ask whoever looks after the builder.' }));
        gate.appendChild(el('a', { href: '#steps', text: 'Back to the newsletter steps' }));
      }
    }

    var focusSection = '';
    function enter(section) {
      if (section !== undefined) focusSection = section || '';
      // Anyone signed in with a 350 email can use this page. If the Apps
      // Script refuses (forbidden), load() shows "Only newsletter admins…".
      if (!api.signedIn()) { showGate('signin'); return; }
      byId('setup-gate').hidden = true;
      byId('setup-body').hidden = false;
      if (!data || !anyDirty()) load();
    }

    function load() {
      status('sec-start', 'Loading…');
      byId('sec-start').hidden = false;
      return api.call('adminState', {}).then(function (reply) {
        data = reply;
        teamsDraft = copy(reply.teams || []);
        sectionsDraft = (reply.sections || []).slice();
        Object.keys(dirty).forEach(function (k) { setDirty(k, false); });
        dirty = {};
        renderAll();
        status('sec-start', '');
        if (focusSection && byId(focusSection + '-title')) {
          byId(focusSection + '-title').focus();
          byId(focusSection).scrollIntoView();
          focusSection = '';
        }
      }, function (err) {
        if (err && err.forbidden) { showGate('notAdmin'); return; }
        status('sec-start', errorText(err), 'error');
      });
    }

    // Reloads after a send or a new issue, without touching unsaved edits.
    function refresh() {
      return api.call('adminState', {}).then(function (reply) {
        data = reply;
        if (!dirty['sec-teams']) teamsDraft = copy(reply.teams || []);
        if (!dirty['sec-sections']) sectionsDraft = (reply.sections || []).slice();
        renderStart();
        renderForm();
        if (!dirty['sec-issue']) renderIssue();
        if (!dirty['sec-teams']) renderTeams();
        renderRemindersLive();
      }, function () { /* the page keeps what it shows */ });
    }

    function renderAll() {
      renderStart();
      renderIssue();
      renderForm();
      renderTeams();
      renderSections();
      renderReminders();
    }

    // ----------------------------------------------------------------
    // Get started
    // ----------------------------------------------------------------
    function renderStart() {
      var steps = [
        { done: !!data.sheet.tabsBuilt, text: 'Build the Sheet\'s tabs' },
        { done: activeTeamCount() > 0, text: 'Add at least one active team (under Teams)' },
        { done: !!data.form.exists, text: 'Create the submission Form (under Submission Form)' },
        { done: issueFilled(), text: 'Fill in this issue\'s title, web address name and deadline (under This issue)' }
      ];
      var allDone = steps.every(function (s) { return s.done; });
      byId('sec-start').hidden = allDone;
      var c = clear(content('sec-start'));
      if (allDone) return;
      c.appendChild(el('p', { className: 'nb-help', text: 'These one-time steps get the newsletter ready. This list disappears once they\'re all done.' }));
      var ul = el('ul', { className: 'nb-checklist' });
      steps.forEach(function (s, i) {
        var li = el('li', { className: s.done ? 'is-done' : '' }, [
          el('span', { className: 'nb-check-mark', 'aria-hidden': 'true', text: s.done ? '✓' : '' }),
          el('span', { className: 'nb-sr', text: s.done ? 'Done: ' : 'To do: ' }),
          el('span', { className: 'nb-check-text', text: s.text })
        ]);
        if (i === 0 && !s.done) {
          li.appendChild(button('start-build-tabs', 'Build the Sheet\'s tabs', 'nb-btn--small', function () {
            run(this, 'sec-start', 'Building the tabs…', 'buildTabs').then(function (r) {
              if (!r.reply) return;
              data.sheet.tabsBuilt = true;
              var made = r.reply.created || [];
              renderStart();
              status('sec-start', made.length ? 'Built the Sheet\'s tabs: ' + made.join(', ') + '.' : 'All the Sheet\'s tabs already existed. Nothing was changed.', 'ok');
              byId(byId('sec-start').hidden ? 'sec-issue-title' : 'sec-start-title').focus();
            });
          }));
        }
        ul.appendChild(li);
      });
      c.appendChild(ul);
    }

    // ----------------------------------------------------------------
    // This issue
    // ----------------------------------------------------------------
    function renderIssue() {
      var s = data.settings || {};
      lastSuggestion = H.slugFromTitle(s.issueTitle);
      var c = clear(content('sec-issue'));
      c.appendChild(field({ id: 'issue-title', label: 'Issue title', help: 'For example "December 2026". Up to 80 characters.', value: s.issueTitle, maxlength: 80,
        onInput: function () {
          setDirty('sec-issue', true);
          var slugInput = byId('issue-slug');
          var suggestion = H.slugFromTitle(this.value);
          if (slugInput.value === '' || slugInput.value === lastSuggestion) slugInput.value = suggestion;
          lastSuggestion = suggestion;
        } }));
      c.appendChild(field({ id: 'issue-slug', label: 'Web address name', spellcheck: false, maxlength: 80,
        help: 'Part of the issue\'s address on the website, like past issues: month, two-digit year, then "newsletter" (for example dec-26-newsletter). It\'s filled in from the title; you can change it.',
        value: s.issueSlug, onInput: function () { setDirty('sec-issue', true); } }));
      c.appendChild(field({ id: 'issue-deadline', label: 'Deadline for submissions', type: 'date', value: s.deadline,
        onInput: function () { setDirty('sec-issue', true); } }));
      c.appendChild(el('p', { className: 'nb-help', text: s.issueOpens
        ? 'This issue started on ' + niceDate(s.issueOpens) + '. Updates sent from that day on count for it.'
        : 'No issue has been started yet. Use "Start a new issue" to begin one.' }));
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [
        button('issue-save', 'Save issue details', '', function () { saveIssue(this, false); }),
        button('issue-new', 'Start a new issue', 'nb-btn--secondary', function () { saveIssue(this, true); })
      ]));
    }

    function issueValues() {
      return { issueTitle: byId('issue-title').value.trim(), issueSlug: byId('issue-slug').value.trim(), deadline: byId('issue-deadline').value.trim() };
    }

    function saveIssue(btn, startNew) {
      if (blocked(btn)) return;
      var v = issueValues();
      var check = H.validateIssue(v, api.today());
      var first = showErrors(['issue-title|issueTitle', 'issue-slug|issueSlug', 'issue-deadline|deadline'], check.errors, check.warnings);
      if (first) {
        status('sec-issue', 'Fix the highlighted fields, then try again.', 'error');
        byId(first).focus();
        return;
      }
      var go = startNew
        ? api.confirm({
          title: 'Start a new issue?',
          body: [
            el('p', { text: 'This saves "' + v.issueTitle + '" and starts it today.' }),
            el('p', { text: 'Last issue\'s blurbs stay in the Sheet. Only updates sent from today on count for this issue, so every team\'s "Sent an update" mark starts over.' })
          ],
          confirmText: 'Start the new issue',
          returnFocus: btn
        })
        : Promise.resolve(true);
      go.then(function (ok) {
        if (!ok) { status('sec-issue', 'No new issue was started.'); return; }
        if (startNew) v.issueOpens = api.today();
        run(btn, 'sec-issue', startNew ? 'Starting the new issue…' : 'Saving…', 'saveSettings', { settings: v }).then(function (r) {
          if (!r.reply) return;
          data.settings = r.reply.settings || Object.assign(data.settings, v);
          setDirty('sec-issue', false);
          renderIssue();
          renderStart();
          status('sec-issue', startNew ? 'Started "' + v.issueTitle + '" today.' : 'Saved.', 'ok');
          if (startNew) refresh();
          byId(btn.id).focus();
        });
      });
    }

    // ----------------------------------------------------------------
    // Submission Form
    // ----------------------------------------------------------------
    function renderForm() {
      var f = data.form || {};
      var c = clear(content('sec-form'));
      if (!f.exists) {
        c.appendChild(el('p', { text: 'Create the Google Form that teams use to send their updates. It lists your active teams, suggests the sections below, and puts every answer in the Sheet. You only do this once.' }));
        var create = button('form-create', 'Create the Form', '', createForm);
        var noTeams = activeTeamCount() === 0;
        off(create, noTeams);
        if (noTeams) {
          create.setAttribute('aria-describedby', 'form-create-why');
          c.appendChild(el('p', { className: 'nb-help', id: 'form-create-why', text: 'Add at least one active team under Teams and save it first.' }));
        }
        c.appendChild(create);
        return;
      }
      c.appendChild(field({ id: 'form-url', label: 'Form link to share with teams', value: f.url }));
      byId('form-url').readOnly = true;
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [
        button('form-copy', 'Copy the link', 'nb-btn--secondary', function () {
          api.copyText(f.url).then(function () { status('sec-form', 'Copied the Form link.', 'ok'); },
            function () { byId('form-url').select(); status('sec-form', 'Your browser blocked copying. The link is selected; copy it with Ctrl+C.'); });
        })
      ]));
      c.appendChild(el('p', { className: 'nb-form-state ' + (f.accepting ? 'is-open' : 'is-closed'), id: 'form-state',
        text: f.accepting ? 'Open: teams can send updates.' : 'Closed: the Form isn\'t accepting updates.' }));
      c.appendChild(button('form-toggle', f.accepting ? 'Close the Form' : 'Reopen the Form', 'nb-btn--secondary', function () {
        var open = !data.form.accepting;
        var btn = this;
        run(btn, 'sec-form', open ? 'Reopening…' : 'Closing…', 'setFormOpen', { open: open }).then(function (r) {
          if (!r.reply) return;
          data.form.accepting = r.reply.accepting === true;
          renderForm();
          status('sec-form', data.form.accepting ? 'The Form is open again.' : 'The Form is closed. Teams can\'t send updates until you reopen it.', 'ok');
          byId('form-toggle').focus();
        });
      }));
      // Who else can send updates (besides team leads and 350 addresses)
      var s = data.settings || {};
      c.appendChild(field({ id: 'form-allowed', label: 'Who else can send updates', textarea: true, rows: 3, spellcheck: false,
        value: s.allowedEmails || '', onInput: function () { setDirty('sec-form', true); },
        help: 'Anyone can open the Form, but an update is only used if the email address its sender typed belongs to a team lead (Teams below), a 350seattle.org address, or listed here. Add people from one-off groups who pick "Other". Separate addresses with semicolons.' }));
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [button('form-allowed-save', 'Save who can send updates', 'nb-btn--secondary', saveAllowed)]));
      if (f.sizeQuestion === true) {
        c.appendChild(el('p', { className: 'nb-help', id: 'form-size-state', text: 'The Form asks teams for a preferred tile size (Small, Standard, Wide or Full width), with a picture of each. In Arrange, each tile starts at the size its team asked for.' }));
      } else if (f.sizeQuestion === false) {
        c.appendChild(el('p', { className: 'nb-help', id: 'form-size-state', text: 'The Form doesn\'t ask for a preferred tile size yet. To add the question, run addSizeQuestion in Apps Script (or use the Sheet\'s Newsletter Setup menu).' }));
      }
    }

    function saveAllowed() {
      var btn = this;
      if (blocked(btn)) return;
      var parsed = H.parseEmailList(byId('form-allowed').value);
      if (parsed.invalidCount) {
        fieldMessage('form-allowed', parsed.invalidCount === 1 ? 'One of these isn\'t a complete email address. Separate several with semicolons.'
          : parsed.invalidCount + ' of these aren\'t complete email addresses. Separate several with semicolons.', 'error');
        status('sec-form', 'Fix the highlighted box, then save again.', 'error');
        byId('form-allowed').focus();
        return;
      }
      fieldMessage('form-allowed', '');
      var value = parsed.emails.join('; ');
      run(btn, 'sec-form', 'Saving…', 'saveSettings', { settings: { allowedEmails: value } }).then(function (r) {
        if (!r.reply) return;
        data.settings = r.reply.settings || Object.assign(data.settings || {}, { allowedEmails: value });
        setDirty('sec-form', false);
        renderForm();
        status('sec-form', parsed.emails.length ? 'Saved. Updates from ' + parsed.emails.length + ' extra address' + (parsed.emails.length === 1 ? '' : 'es') + ' will be used.' : 'Saved. Only team leads and 350seattle.org addresses can send updates.', 'ok');
        byId('form-allowed-save').focus();
      });
    }

    function createForm() {
      var btn = this;
      if (activeTeamCount() === 0) {
        status('sec-form', 'Add at least one active team under Teams and save it first.', 'error');
        return;
      }
      run(btn, 'sec-form', 'Creating the Form…', 'createForm').then(function (r) {
        if (!r.reply) return;
        data.form = { exists: true, url: r.reply.url, accepting: true };
        renderForm();
        renderStart();
        var warnings = r.reply.warnings || [];
        status('sec-form', 'The Form is ready. Share its link with the teams.' + (warnings.length ? ' Check these by hand: ' + warnings.join(' ') : ''), warnings.length ? 'warn' : 'ok');
        byId('form-copy').focus();
      });
    }

    // ----------------------------------------------------------------
    // Teams
    // ----------------------------------------------------------------
    function renderTeams(focusId) {
      var c = clear(content('sec-teams'));
      c.appendChild(el('p', { className: 'nb-help', id: 'teams-help',
        text: 'One row per team. A team with several leads lists them in one box, separated by semicolons, the same as in the Sheet (for example "Ana; Ben" and "ana@example.org; ben@example.org", up to 5 emails). Lead emails are only used for reminders and are never published. To pause a team without deleting it, untick Active.' }));
      var table = el('table', { className: 'nb-table nb-teams-table' }, [
        el('caption', { className: 'nb-sr', text: 'Teams' }),
        el('thead', {}, [el('tr', {}, [
          el('th', { scope: 'col', text: 'Team name' }),
          el('th', { scope: 'col', text: 'Lead names' }),
          el('th', { scope: 'col', text: 'Lead emails' }),
          el('th', { scope: 'col', text: 'Active' }),
          el('th', { scope: 'col', text: 'Sent an update for this issue' }),
          el('th', { scope: 'col' }, [el('span', { className: 'nb-sr', text: 'Remove' })])
        ])])
      ]);
      var tbody = el('tbody');
      teamsDraft.forEach(function (t, i) {
        var n = i + 1;
        function cellInput(key, label, extra) {
          var id = 'team-' + i + '-' + key;
          var input = el('input', Object.assign({ className: 'nb-input', id: id, type: 'text', autocomplete: 'off',
            'aria-label': label + ', row ' + n, 'aria-describedby': id + '-err' }, extra || {}));
          input.value = t[key] || '';
          input.addEventListener('input', function () { teamsDraft[i][key] = this.value; setDirty('sec-teams', true); });
          return el('td', {}, [input, el('p', { className: 'nb-field-msg', id: id + '-err' })]);
        }
        var active = el('input', { type: 'checkbox', id: 'team-' + i + '-active', checked: t.active !== false });
        active.addEventListener('change', function () { teamsDraft[i].active = this.checked; setDirty('sec-teams', true); });
        var sent = t.isNew ? '—' : (t.submitted ? 'Yes' : (t.lastSubmitted ? 'Not yet (last: ' + niceDate(t.lastSubmitted) + ')' : 'Not yet'));
        var remove = button('team-' + i + '-remove', 'Remove', 'nb-btn--secondary nb-btn--small', function () { removeTeam(i, this); });
        remove.setAttribute('aria-label', 'Remove row ' + n + (t.name ? ' (' + t.name + ')' : ''));
        tbody.appendChild(el('tr', {}, [
          cellInput('name', 'Team name', { maxlength: 80 }),
          cellInput('leadNames', 'Lead names'),
          cellInput('leadEmails', 'Lead emails', { inputmode: 'email', spellcheck: 'false' }),
          el('td', { className: 'nb-td-center' }, [el('label', { className: 'nb-check' }, [active, el('span', { className: 'nb-sr', text: 'Active, row ' + n })])]),
          el('td', { text: sent }),
          el('td', {}, [remove])
        ]));
      });
      table.appendChild(tbody);
      var wrap = el('div', { className: 'nb-table-wrap', role: 'region', tabindex: '0', 'aria-label': 'Teams table (scrolls sideways on small screens)' }, [table]);
      c.appendChild(wrap);
      if (!teamsDraft.length) c.appendChild(el('p', { className: 'nb-help', text: 'No teams yet. Add the first one.' }));
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [
        button('team-add', 'Add a team', 'nb-btn--secondary', function () {
          teamsDraft.push({ name: '', leadNames: '', leadEmails: '', active: true, isNew: true });
          setDirty('sec-teams', true);
          renderTeams('team-' + (teamsDraft.length - 1) + '-name');
        }),
        button('teams-save', 'Save teams', '', saveTeams)
      ]));
      if (focusId && byId(focusId)) byId(focusId).focus();
    }

    function removeTeam(i, btn) {
      var name = teamsDraft[i].name || 'this row';
      api.confirm({
        title: 'Remove ' + (teamsDraft[i].name ? '"' + name + '"' : name) + '?',
        body: [el('p', { text: 'If the team is only taking a break, untick Active instead: it stays in the list, but gets no reminders and leaves the Form.' }),
          el('p', { text: 'Removing takes effect when you save the teams.' })],
        confirmText: 'Remove the row',
        returnFocus: btn
      }).then(function (ok) {
        if (!ok) return;
        teamsDraft.splice(i, 1);
        setDirty('sec-teams', true);
        renderTeams(teamsDraft.length ? 'team-' + Math.min(i, teamsDraft.length - 1) + '-name' : 'team-add');
        status('sec-teams', 'Row removed. Save the teams to keep the change.', 'dirty');
      });
    }

    function saveTeams() {
      var btn = this;
      if (blocked(btn)) return;
      var check = H.validateTeams(teamsDraft);
      var first = null;
      teamsDraft.forEach(function (t, i) {
        ['name', 'leadNames', 'leadEmails'].forEach(function (k) {
          var msg = check.rows[i][k] || '';
          fieldMessage('team-' + i + '-' + k, msg);
          if (msg && !first) first = 'team-' + i + '-' + k;
        });
      });
      if (first) {
        status('sec-teams', 'Fix the highlighted boxes, then save again.', 'error');
        byId(first).focus();
        return;
      }
      var payload = teamsDraft.map(function (t) {
        return { name: String(t.name || '').trim(), leadNames: H.joinNames(t.leadNames),
          leadEmails: H.parseEmailList(t.leadEmails).emails.join('; '), active: t.active !== false };
      });
      run(btn, 'sec-teams', 'Saving the teams…', 'saveTeams', { teams: payload }).then(function (r) {
        if (!r.reply) return;
        data.teams = r.reply.teams || payload;
        teamsDraft = copy(data.teams);
        setDirty('sec-teams', false);
        renderTeams();
        renderStart();
        renderForm();
        renderRemindersLive();
        renderPreview();
        if (r.reply.warning) status('sec-teams', 'Saved. ' + r.reply.warning, 'warn');
        else status('sec-teams', r.reply.formUpdated ? 'Saved. The Form\'s team list was updated too.'
          : (data.form.exists ? 'Saved. The Form\'s team list was not changed.' : 'Saved.'), 'ok');
        byId('teams-save').focus();
      });
    }

    // ----------------------------------------------------------------
    // Sections
    // ----------------------------------------------------------------
    function renderSections(focusId) {
      var c = clear(content('sec-sections'));
      c.appendChild(el('p', { className: 'nb-help', text: 'Suggestions for the Form\'s "Category" question, in this order. People filling in the Form can still type any section name. Up to 15, each up to 40 characters.' }));
      var ol = el('ol', { className: 'nb-section-list' });
      sectionsDraft.forEach(function (s, i) {
        var id = 'section-' + i;
        var input = el('input', { className: 'nb-input', id: id, type: 'text', maxlength: 40, autocomplete: 'off',
          'aria-label': 'Section ' + (i + 1), 'aria-describedby': id + '-err' });
        input.value = s;
        input.addEventListener('input', function () { sectionsDraft[i] = this.value; setDirty('sec-sections', true); });
        var remove = button(id + '-remove', 'Remove', 'nb-btn--secondary nb-btn--small', function () {
          sectionsDraft.splice(i, 1);
          setDirty('sec-sections', true);
          renderSections(sectionsDraft.length ? 'section-' + Math.min(i, sectionsDraft.length - 1) : 'section-add');
        });
        remove.setAttribute('aria-label', 'Remove section ' + (i + 1));
        ol.appendChild(el('li', {}, [el('div', { className: 'nb-copy-row' }, [input, remove]), el('p', { className: 'nb-field-msg', id: id + '-err' })]));
      });
      c.appendChild(ol);
      var add = button('section-add', 'Add a section', 'nb-btn--secondary', function () {
        if (blocked(this)) return;
        sectionsDraft.push('');
        setDirty('sec-sections', true);
        renderSections('section-' + (sectionsDraft.length - 1));
      });
      off(add, sectionsDraft.length >= H.LIMITS.SECTIONS);
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [add, button('sections-save', 'Save sections', '', saveSections)]));
      if (focusId && byId(focusId)) byId(focusId).focus();
    }

    function saveSections() {
      var btn = this;
      if (blocked(btn)) return;
      var check = H.validateSections(sectionsDraft);
      var first = null;
      sectionsDraft.forEach(function (s, i) {
        fieldMessage('section-' + i, check.items[i] || '');
        if (check.items[i] && !first) first = 'section-' + i;
      });
      if (first || check.general) {
        status('sec-sections', check.general || 'Fix the highlighted sections, then save again.', 'error');
        if (first) byId(first).focus();
        return;
      }
      run(btn, 'sec-sections', 'Saving the sections…', 'saveSections', { sections: check.clean }).then(function (r) {
        if (!r.reply) return;
        data.sections = r.reply.sections || check.clean;
        sectionsDraft = data.sections.slice();
        setDirty('sec-sections', false);
        renderSections();
        if (r.reply.warning) status('sec-sections', 'Saved. ' + r.reply.warning, 'warn');
        else status('sec-sections', r.reply.formUpdated ? 'Saved. The Form\'s suggestions were updated too.'
          : (data.form.exists ? 'Saved. The Form\'s suggestions were not changed.' : 'Saved.'), 'ok');
        byId('sections-save').focus();
      });
    }

    // ----------------------------------------------------------------
    // Reminders
    // ----------------------------------------------------------------
    function renderReminders() {
      var s = data.settings || {};
      var c = clear(content('sec-reminders'));
      var mark = function () { setDirty('sec-reminders', true); renderPreview(); };
      c.appendChild(el('p', { className: 'nb-help', id: 'rem-when-help', text: 'Choose the day and time each reminder goes out (in the Sheet\'s time zone). They\'re sent then when Automatic reminders is on, below. Starting a new issue with a new deadline resets them to 5 days and 1 day before it.' }));
      c.appendChild(el('div', { className: 'nb-two-col' }, [
        field({ id: 'rem-first', label: 'First reminder: day', type: 'date', value: s.firstReminderDate, help: 'Goes to every active team.', onInput: mark }),
        field({ id: 'rem-first-time', label: 'First reminder: time', type: 'time', step: 60, value: s.firstReminderTime || '09:00', onInput: mark })
      ]));
      c.appendChild(el('div', { className: 'nb-two-col' }, [
        field({ id: 'rem-final', label: 'Final reminder: day', type: 'date', value: s.finalReminderDate, help: 'Goes only to teams that haven\'t sent an update yet.', onInput: mark }),
        field({ id: 'rem-final-time', label: 'Final reminder: time', type: 'time', step: 60, value: s.finalReminderTime || '09:00', onInput: mark })
      ]));
      c.appendChild(field({ id: 'rem-coordinator', label: 'Who gets the summary', spellcheck: false, value: s.coordinatorEmail,
        help: 'After each round of reminders, this address gets a short summary of who was reminded. Separate several with semicolons.', onInput: mark }));
      c.appendChild(field({ id: 'rem-subject', label: 'Subject', value: s.reminderSubject, maxlength: 200, onInput: mark }));
      c.appendChild(field({ id: 'rem-body', label: 'Message', textarea: true, big: true, rows: 7, value: s.reminderBody, onInput: mark,
        help: 'You can use {team}, {leadNames}, {deadline}, {issueTitle} and {formLink}. Each team gets its own details filled in. Include {formLink} so teams can find the Form.' }));
      c.appendChild(el('div', { className: 'nb-reminder-preview', id: 'rem-preview' }));
      c.appendChild(el('div', { className: 'nb-setup-actions' }, [button('rem-save', 'Save reminder settings', '', saveReminders)]));
      c.appendChild(el('div', { id: 'rem-live', className: 'nb-rem-live' }));
      renderPreview();
      renderRemindersLive();
    }

    // A live preview of the message for the first team (plain text only).
    function renderPreview() {
      var box = byId('rem-preview');
      if (!box || !byId('rem-subject')) return;
      var team = ((data && data.teams) || []).filter(function (t) { return t.active; })[0] || (data.teams || [])[0];
      var s = data.settings || {};
      var values = {
        team: team ? team.name : 'Your team',
        leadNames: team && H.greetingNames(team.leadNames) ? H.greetingNames(team.leadNames) : 'there',
        deadline: s.deadline ? H.prettyDate(s.deadline) : '(the deadline)',
        issueTitle: s.issueTitle || '(the issue title)',
        formLink: data.form && data.form.url ? data.form.url : '(the Form link)'
      };
      clear(box);
      box.appendChild(el('h3', { className: 'nb-h3', text: 'Preview' + (team ? ' for ' + team.name : '') }));
      var subject = el('p', { className: 'nb-preview-subject' });
      subject.textContent = H.renderPlaceholders(byId('rem-subject').value, values);
      var body = el('div', { className: 'nb-preview-body' });
      body.textContent = H.renderPlaceholders(byId('rem-body').value, values);
      box.appendChild(subject);
      box.appendChild(body);
    }

    function saveReminders() {
      var btn = this;
      if (blocked(btn)) return;
      var v = {
        firstReminderDate: byId('rem-first').value, firstReminderTime: byId('rem-first-time').value,
        finalReminderDate: byId('rem-final').value, finalReminderTime: byId('rem-final-time').value,
        deadline: (data.settings || {}).deadline,
        coordinatorEmail: byId('rem-coordinator').value, reminderSubject: byId('rem-subject').value, reminderBody: byId('rem-body').value
      };
      var check = H.validateReminders(v);
      var first = showErrors(['rem-first|firstReminderDate', 'rem-first-time|firstReminderTime', 'rem-final|finalReminderDate', 'rem-final-time|finalReminderTime', 'rem-coordinator|coordinatorEmail',
        'rem-subject|reminderSubject', 'rem-body|reminderBody'], check.errors);
      if (first) {
        status('sec-reminders', 'Fix the highlighted fields, then save again.', 'error');
        byId(first).focus();
        return;
      }
      var settings = {
        firstReminderDate: v.firstReminderDate, firstReminderTime: H.timeOf(v.firstReminderTime),
        finalReminderDate: v.finalReminderDate, finalReminderTime: H.timeOf(v.finalReminderTime),
        coordinatorEmail: H.parseEmailList(v.coordinatorEmail).emails.join('; '),
        reminderSubject: v.reminderSubject.trim(), reminderBody: v.reminderBody.trim()
      };
      run(btn, 'sec-reminders', 'Saving…', 'saveSettings', { settings: settings }).then(function (r) {
        if (!r.reply) return;
        data.settings = r.reply.settings || Object.assign(data.settings, settings);
        setDirty('sec-reminders', false);
        status('sec-reminders', 'Saved.', 'ok');
        refresh();
      });
    }

    function renderRemindersLive() {
      var live = byId('rem-live');
      if (!live) return;
      var rem = data.reminders || {};
      var focused = document.activeElement && live.contains(document.activeElement) ? document.activeElement.id : null;
      clear(live);
      live.appendChild(el('h3', { className: 'nb-h3', text: 'Sending' }));
      var sw = el('button', { type: 'button', className: 'nb-switch', id: 'rem-auto', role: 'switch',
        'aria-checked': rem.automatic ? 'true' : 'false', 'aria-describedby': 'rem-auto-state' }, [
        el('span', { className: 'nb-switch-track', 'aria-hidden': 'true' }, [el('span', { className: 'nb-switch-thumb' })]),
        el('span', { text: 'Automatic reminders' })
      ]);
      sw.addEventListener('click', toggleAutomatic);
      live.appendChild(sw);
      live.appendChild(el('p', { className: 'nb-help', id: 'rem-auto-state', text: rem.automatic
        ? 'On. Next run: ' + (rem.nextRun || 'nothing scheduled (both reminders were sent, or their times have passed).')
        : 'Off. Reminders only go out when you send them below.' }));
      live.appendChild(el('div', { className: 'nb-setup-actions' }, [
        button('rem-test', 'Send me a test', 'nb-btn--secondary', sendTest),
        button('rem-send-first', 'Send first reminder now', '', function () { previewAndSend('first', this); }),
        button('rem-send-final', 'Send final reminder now', '', function () { previewAndSend('final', this); })
      ]));
      live.appendChild(el('p', { className: 'nb-help', id: 'rem-quota', text: 'Emails left today: ' + (rem.quotaLeft == null ? 'unknown' : rem.quotaLeft) + '.' }));

      live.appendChild(el('h3', { className: 'nb-h3', text: 'Teams this issue' }));
      var teams = (data.teams || []);
      if (!teams.length) live.appendChild(el('p', { className: 'nb-help', text: 'No teams yet.' }));
      else {
        var tb = el('tbody');
        teams.forEach(function (t) {
          tb.appendChild(el('tr', {}, [
            el('th', { scope: 'row', text: t.name }),
            el('td', { text: t.active ? 'Yes' : 'No' }),
            el('td', { text: t.submitted ? 'Yes' : 'Not yet' }),
            el('td', { text: t.lastSubmitted ? niceDate(t.lastSubmitted) : '—' })
          ]));
        });
        live.appendChild(el('div', { className: 'nb-table-wrap', role: 'region', tabindex: '0', 'aria-label': 'Team status table' }, [
          el('table', { className: 'nb-table' }, [
            el('caption', { className: 'nb-sr', text: 'Team status for this issue' }),
            el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'Team' }), el('th', { scope: 'col', text: 'Active' }),
              el('th', { scope: 'col', text: 'Sent an update' }), el('th', { scope: 'col', text: 'Last update' })])]),
            tb
          ])
        ]));
      }

      live.appendChild(el('h3', { className: 'nb-h3', text: 'Recent reminders' }));
      live.appendChild(el('p', { className: 'nb-help', text: 'The latest 20. Every reminder ever sent is saved in the Reminder Log tab of the Sheet and listed on the home page.' }));
      var log = (rem.log || []).slice(-20).reverse();
      if (!log.length) live.appendChild(el('p', { className: 'nb-help', text: 'No reminders sent yet.' }));
      else {
        var lb = el('tbody');
        log.forEach(function (l) {
          lb.appendChild(el('tr', {}, [
            el('td', { text: l.when }), el('td', { text: l.issue || '' }), el('td', { text: l.kind === 'final' ? 'Final' : (l.kind === 'test' ? 'Test' : 'First') }),
            el('td', { text: l.team || '' }), el('td', { text: l.result === 'sent' ? 'Sent' : (l.result === 'failed' ? 'Failed' : String(l.result || '')) }),
            el('td', { text: l.by === 'automatic' ? 'Automatic' : 'By hand' })
          ]));
        });
        live.appendChild(el('div', { className: 'nb-table-wrap', role: 'region', tabindex: '0', 'aria-label': 'Recent reminders table' }, [
          el('table', { className: 'nb-table' }, [
            el('caption', { className: 'nb-sr', text: 'The last 20 reminders' }),
            el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'When' }), el('th', { scope: 'col', text: 'Issue' }), el('th', { scope: 'col', text: 'Reminder' }),
              el('th', { scope: 'col', text: 'Team' }), el('th', { scope: 'col', text: 'Result' }), el('th', { scope: 'col', text: 'Sent' })])]),
            lb
          ])
        ]));
      }
      if (focused && byId(focused)) byId(focused).focus();
    }

    function toggleAutomatic() {
      var btn = this;
      var on = !data.reminders.automatic;
      run(btn, 'sec-reminders', on ? 'Turning on…' : 'Turning off…', 'setAutomaticReminders', { on: on }).then(function (r) {
        if (!r.reply) return;
        data.reminders.automatic = r.reply.automatic === true;
        data.reminders.nextRun = r.reply.nextRun || '';
        renderRemindersLive();
        status('sec-reminders', data.reminders.automatic
          ? 'Automatic reminders are on.' + (data.reminders.nextRun ? ' Next run: ' + data.reminders.nextRun + '.' : '')
          : 'Automatic reminders are off.', 'ok');
        byId('rem-auto').focus();
      });
    }

    function sendTest() {
      var btn = this;
      run(btn, 'sec-reminders', 'Sending you a test…', 'sendTestReminder').then(function (r) {
        if (!r.reply) return;
        status('sec-reminders', 'Sent a test reminder to your own address' + (r.reply.sentTo ? ' (' + r.reply.sentTo + ')' : '') + '.', 'ok');
        refresh();
      });
    }

    function previewAndSend(kind, btn) {
      if (blocked(btn) || sending) return;
      if (dirty['sec-reminders']) {
        status('sec-reminders', 'Save your reminder changes first, so the email uses them.', 'error');
        byId('rem-save').focus();
        return;
      }
      run(btn, 'sec-reminders', 'Getting the preview…', 'reminderPreview', { kind: kind }).then(function (r) {
        if (!r.reply) return;
        status('sec-reminders', '');
        confirmSend(kind, r.reply, btn);
      });
    }

    function confirmSend(kind, p, btn) {
      var recipients = p.recipients || [];
      var skipped = p.skipped || [];
      var count = recipients.reduce(function (n, r) { return n + (r.emails || []).length; }, 0);
      var quota = p.quotaLeft;
      var tooMany = typeof quota === 'number' && count > quota;
      var name = kind === 'final' ? 'final' : 'first';
      var body = [];
      if (p.alreadySent) {
        body.push(el('p', { className: 'nb-msg nb-msg--warning', text: 'The ' + name + ' reminder was already sent for this issue' + (p.alreadySent.when ? ' (' + p.alreadySent.when + ')' : '') + '. Sending again means teams get it twice.' }));
      }
      body.push(el('h3', { className: 'nb-h3', text: 'Subject' }));
      body.push(el('p', { className: 'nb-preview-subject', text: p.subject || '' }));
      body.push(el('h3', { className: 'nb-h3', text: 'Message' }));
      var msg = el('div', { className: 'nb-preview-body' });
      msg.textContent = p.body || '';
      body.push(msg);
      body.push(el('p', { className: 'nb-help', text: 'Shown for the first team. Each team gets its own name and details.' }));
      body.push(el('h3', { className: 'nb-h3', text: 'Who gets it (' + count + ' email' + (count === 1 ? '' : 's') + ', ' + recipients.length + ' team' + (recipients.length === 1 ? '' : 's') + ')' }));
      if (recipients.length) {
        body.push(el('ul', { className: 'nb-recipients' }, recipients.map(function (r) {
          var people = (r.emails || []).length;
          return el('li', {}, [el('strong', { text: r.team }), el('span', { text: ': ' + (r.emails || []).join('; ') +
            (people > 50 ? ' (' + people + ' leads, sent in ' + Math.ceil(people / 50) + ' emails of up to 50 people)' : people > 1 ? ' (' + people + ' leads, one email to all of them)' : '') +
            (r.leftOut ? '. ' + r.leftOut + (r.leftOut === 1 ? ' entry isn\'t' : ' entries aren\'t') + ' a complete email address and was left out; fix it under Teams.' : '') })]);
        })));
      } else {
        body.push(el('p', { text: 'Nobody: no team needs this reminder right now.' }));
      }
      if (skipped.length) {
        body.push(el('h3', { className: 'nb-h3', text: 'Skipped (' + skipped.length + ')' }));
        body.push(el('ul', { className: 'nb-recipients' }, skipped.map(function (s) {
          return el('li', {}, [el('strong', { text: s.team }), el('span', { text: ': ' + s.reason })]);
        })));
      }
      body.push(el('p', { className: tooMany ? 'nb-msg nb-msg--error' : 'nb-help', text: 'Emails left today: ' + (quota == null ? 'unknown' : quota) + '.' +
        (tooMany ? ' That isn\'t enough for this reminder; try again tomorrow.' : '') }));
      api.confirm({
        title: 'Send the ' + name + ' reminder?',
        body: body,
        confirmText: count ? 'Send ' + count + ' email' + (count === 1 ? '' : 's') : 'No one to send to',
        confirmDisabled: !count || tooMany,
        returnFocus: btn
      }).then(function (ok) {
        if (!ok) { status('sec-reminders', 'Nothing was sent.'); return; }
        doSend(kind, false, btn);
      });
    }

    function doSend(kind, force, btn) {
      if (sending) return;
      sending = true;
      busy(btn, true, 'Sending…');
      status('sec-reminders', 'Sending…');
      api.call('sendReminders', { kind: kind, force: force === true }).then(function (r) {
        sending = false;
        busy(btn, false);
        var sent = r.sent || [];
        var emailsSent = sent.reduce(function (n, x) { return n + (x.emails || []).length; }, 0);
        var failed = r.failed || [];
        var skipped = r.skipped || [];
        status('sec-reminders', 'Sent ' + emailsSent + ' email' + (emailsSent === 1 ? '' : 's') + ' to ' + sent.length + ' team' + (sent.length === 1 ? '' : 's') + '.' +
          (skipped.length ? ' Skipped ' + skipped.length + '.' : '') +
          (failed.length ? ' Couldn\'t send to: ' + failed.map(function (f) { return f.team; }).join(', ') + '.' : '') +
          (r.summarySentTo ? ' A summary went to the coordinator.' : ''), failed.length ? 'warn' : 'ok');
        refresh();
      }, function (err) {
        sending = false;
        busy(btn, false);
        if (err && err.needsForce && !force) {
          api.confirm({
            title: 'Send it again?',
            body: [el('p', { text: err.said || 'This reminder was already sent for this issue.' }),
              el('p', { text: 'If you send it again, teams get it a second time.' })],
            confirmText: 'Yes, send it again',
            returnFocus: btn
          }).then(function (ok) {
            if (!ok) { status('sec-reminders', 'Nothing was sent.'); return; }
            doSend(kind, true, btn);
          });
          return;
        }
        status('sec-reminders', errorText(err), 'error');
      });
    }

    return {
      enter: enter,
      isDirty: anyDirty,
      // Signing out (or a new sign-in) forgets everything shown here.
      reset: function () {
        data = null;
        Object.keys(dirty).forEach(function (k) { if (byId(k)) setDirty(k, false); });
        dirty = {};
        teamsDraft = [];
        sectionsDraft = [];
      }
    };
  }

  root.N350SetupPage = { create: create };
})(typeof self !== 'undefined' ? self : this);
