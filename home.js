/*
 * home.js: the newsletter home page (#home), shown after signing in.
 *
 * Shows every past issue on the website (the WordPress Newsletters
 * category, read by the Apps Script), this issue's title and deadline,
 * and every reminder sent (from the Sheet's Reminder Log tab), with
 * buttons to create a new issue and to send reminders.
 *
 * app.js creates it with N350HomePage.create(api) and calls enter().
 *
 * Rules this file follows:
 * - Everything from the server goes into the page with textContent (or
 *   an href checked to be https), never innerHTML.
 * - It shows no email addresses; the server sends none for this page.
 */
(function (root) {
  'use strict';

  var STATUS = { publish: 'Live', draft: 'Draft', future: 'Scheduled', pending: 'Waiting for review', private: 'Private' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function niceDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1] : String(iso || '');
  }

  function create(api) {
    var el = api.el;
    var loading = false;
    var data = null;

    function byId(id) { return document.getElementById(id); }
    function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

    function status(text, kind) {
      var s = byId('home-status');
      s.textContent = text || '';
      s.className = 'nb-status' + (kind ? ' nb-status--' + kind : '');
    }

    function button(id, text, cls, onClick) {
      var b = el('button', { type: 'button', id: id, className: 'nb-btn' + (cls ? ' ' + cls : ''), text: text });
      b.addEventListener('click', onClick);
      return b;
    }

    function enter() {
      var who = api.who();
      byId('home-greeting').textContent = who
        ? 'Hi ' + who.name + '. Here are all the newsletter\'s past issues and reminders, and where to start the next ones.'
        : 'Here are all the newsletter\'s past issues and reminders, and where to start the next ones.';
      renderIssueActions();
      load();
    }

    function load() {
      if (loading) return;
      loading = true;
      status('Loading past issues and reminders…');
      api.call('home', {}).then(function (reply) {
        data = reply;
        status('');
        renderIssues();
        renderReminders();
      }, function (err) {
        status(api.asUserError(err), 'error');
        if (!data) {
          clear(byId('home-issues-list'));
          clear(byId('home-reminders-list'));
        }
      }).then(function () { loading = false; });
    }

    /* ---------------- Issues ---------------- */
    function renderIssueActions() {
      var box = clear(byId('home-issue-actions'));
      var current = api.issueInProgress();
      if (current) {
        box.appendChild(el('p', { className: 'nb-help', text: 'In progress in this tab: ' + current + '.' }));
        box.appendChild(el('div', { className: 'nb-home-buttons' }, [
          button('home-continue', 'Continue ' + current, '', api.continueIssue),
          button('home-new-issue', 'Create a new issue', 'nb-btn--secondary', api.newIssue)
        ]));
      } else {
        box.appendChild(el('div', { className: 'nb-home-buttons' }, [
          button('home-new-issue', 'Create a new issue', '', api.newIssue)
        ]));
      }
    }

    function renderIssues() {
      renderIssueActions();
      var c = clear(byId('home-issues-list'));
      var cur = data.current || {};
      if (cur.title || cur.deadline) {
        c.appendChild(el('p', { className: 'nb-home-current', text: 'Collecting updates for: ' + (cur.title || '(no title yet)') +
          (cur.deadline ? ', due ' + niceDate(cur.deadline) : '') + '. Change this under Setup and reminders.' }));
        if (cur.title) {
          c.appendChild(el('div', { className: 'nb-home-buttons' }, [
            button('home-open-current', 'Open ' + cur.title, '', function () { api.openCurrentIssue(cur.title); })
          ]));
        }
      }
      if (data.issuesError) {
        c.appendChild(el('p', { className: 'nb-msg nb-msg--warning', text: 'Past issues couldn\'t be loaded from the website: ' + data.issuesError }));
      }
      var issues = Array.isArray(data.issues) ? data.issues : [];
      if (!issues.length) {
        if (!data.issuesError) c.appendChild(el('p', { text: 'No issues are on the website yet. Your first one will appear here once it\'s published.' }));
        return;
      }
      var live = issues.filter(function (i) { return i.status === 'publish'; }).length;
      c.appendChild(el('p', { className: 'nb-help', text: issues.length + ' on the website (' + live + ' live), newest first.' }));
      var rows = issues.map(function (i) {
        var link = /^https:\/\//i.test(String(i.url || ''))
          ? el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer', text: i.title })
          : el('span', { text: i.title });
        var label = i.sample ? 'Sample draft' : (STATUS[i.status] || i.status || '');
        return el('tr', {}, [
          el('td', {}, [link]),
          el('td', { text: niceDate(i.date) }),
          el('td', {}, [el('span', { className: 'nb-pill nb-pill--' + (i.status === 'publish' && !i.sample ? 'live' : 'other'), text: label })])
        ]);
      });
      c.appendChild(el('div', { className: 'nb-table-wrap nb-home-scroll', role: 'region', tabindex: '0', 'aria-label': 'Past issues table' }, [
        el('table', { className: 'nb-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'Issue' }), el('th', { scope: 'col', text: 'Date' }), el('th', { scope: 'col', text: 'Status' })])]),
          el('tbody', {}, rows)
        ])
      ]));
    }

    /* ---------------- Reminders ---------------- */
    function renderReminders() {
      var c = clear(byId('home-reminders-list'));
      var r = data.reminders || {};
      c.appendChild(el('p', { className: 'nb-home-current', text: r.automatic
        ? 'Automatic reminders are on.' + (r.nextRun ? ' Next: ' + r.nextRun + '.' : ' Nothing else is due for this issue.')
        : 'Automatic reminders are off. You can send them by hand, or turn them on.' }));
      var log = Array.isArray(r.log) ? r.log : [];
      if (!log.length) {
        c.appendChild(el('p', { text: 'No reminders have been sent yet.' }));
        return;
      }
      c.appendChild(el('p', { className: 'nb-help', text: log.length + ' sent, newest first. One row per team. Every reminder is saved in the Reminder Log tab of the Sheet.' }));
      var rows = log.map(function (l) {
        return el('tr', {}, [
          el('td', { text: l.when || '' }),
          el('td', { text: l.issue || '' }),
          el('td', { text: l.kind === 'final' ? 'Final' : 'First' }),
          el('td', { text: l.team || '' }),
          el('td', { text: l.result === 'sent' ? 'Sent' : (l.result === 'failed' ? 'Failed' : String(l.result || '')) }),
          el('td', { text: l.by === 'automatic' ? 'Automatic' : 'By hand' })
        ]);
      });
      c.appendChild(el('div', { className: 'nb-table-wrap nb-home-scroll', role: 'region', tabindex: '0', 'aria-label': 'Reminders sent table' }, [
        el('table', { className: 'nb-table' }, [
          el('thead', {}, [el('tr', {}, ['When', 'Issue', 'Reminder', 'Team', 'Result', 'How'].map(function (h) { return el('th', { scope: 'col', text: h }); }))]),
          el('tbody', {}, rows)
        ])
      ]));
    }

    return {
      enter: enter,
      reset: function () { data = null; }
    };
  }

  root.N350HomePage = { create: create };
})(typeof self !== 'undefined' ? self : this);
