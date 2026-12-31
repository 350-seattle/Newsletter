/*
 * Newsletter Builder: the page's behavior.
 *
 * Rules this file follows:
 * - Volunteers sign in with their 350 Seattle Google account. The
 *   proof of sign-in (Google's ID token) lives only in the `credential`
 *   variable below. It is never written to this page's URL, storage,
 *   cookies, the page, or a log. The Apps Script checks it with Google.
 * - The arrangement (items, order, choices) is kept in sessionStorage
 *   so a refresh doesn't lose it. Failures never clear it.
 * - Nothing is ever logged.
 * - Admins get the Setup and reminders page (setup.js, at #setup). Who is
 *   an admin comes from the Apps Script ("me"); it is kept in memory only.
 *   Lead and admin emails are never stored, logged or put in the URL.
 */
(function () {
  'use strict';

  var CONFIG = window.N350_CONFIG || {};
  var N350 = window.N350;
  var STORE_KEY = 'n350-arrangement';
  var PNG_WIDTH = 600;
  var PNG_RATIO = 2;
  var PLACEHOLDER_IMG = 'data:image/svg+xml;base64,' + btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="10"><rect width="8" height="10" fill="#4254B0"/></svg>');

  var credential = null;   // { idToken, name, domain, exp }, memory only
  var you = null;          // { email, isAdmin } from the Apps Script, memory only
  var mePromise = null;
  var setupPage = null;
  var homePage = null;
  var currentView = 'steps';
  var ignoreHash = false;
  var pendingSignIn = null;
  var expiryTimer = null;
  var boardCss = '';       // text of styles/board.css
  var state = emptyState();

  function emptyState() {
    return {
      version: 2,
      demo: false,
      issue: null,
      items: [],           // sanitized items, in the order they arrived
      categories: [],      // [{ name, keys: [item index, ...] }]
      excluded: {},        // { key: true } for left-out items
      featured: null,      // key of the featured item
      sizes: {},           // { key: 'small' | 'standard' | 'wide' | 'full' } tile sizes picked in Arrange
      custom: {},          // { key: { span: 2-12, ratio: height/width } } set by dragging a tile's corner
      sourceWarnings: [],  // warnings from sanitizing (emails removed, etc.)
      weekSummary: '',     // "This week in summary", written by the volunteer
      weekSummaryEdited: false,
      step: 1,
      maxStep: 1,
      publishedUrl: null,
      publishedStatus: null, // 'publish' or 'draft', from the website's reply
      publishMode: 'publish', // the volunteer's choice: 'publish' (public now) or 'draft'
      emailImageUrl: ''      // where the volunteer uploaded the board image (for the email)
    };
  }

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'className') node.className = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function hasData() {
    return !!state.issue && state.items.length > 0;
  }

  // The issue as it will be published, including the volunteer's summary.
  function currentIssue() {
    return Object.assign({}, state.issue, { weekSummary: state.weekSummary });
  }

  function localFontBase() {
    return new URL('fonts/', window.location.href).toString();
  }

  function publishFontBase() {
    var configured = String(CONFIG.FONT_BASE_URL || '').trim();
    return N350.isHttpUrl(configured) ? configured : localFontBase();
  }

  // The board's address is only known once WordPress sends it back
  // (post addresses include the date), so it is never guessed.
  function boardUrl() {
    return state.publishedUrl || null;
  }

  // A draft is not public: its link only works for people signed in to
  // WordPress. A reply without a status counts as published.
  function isDraft(url, status) {
    return status === 'draft' || status === 'pending' || status === 'future' || status === 'private' || /[?&]p=\d+/.test(String(url || ''));
  }

  function publishedLive() {
    return !!state.publishedUrl && state.publishedStatus !== 'draft';
  }

  // ------------------------------------------------------------------
  // Messages (plain English, never technical details or the sign-in)
  // ------------------------------------------------------------------
  var MSG = {
    forbidden: 'Only newsletter admins can do that.',
    signInNotSetUp: 'Signing in with your 350 email isn\'t set up yet. Whoever looks after the builder needs to add the Google client ID to config.js (see README). Until then you can try the sample data.',
    popupBlocked: 'Your browser blocked the Google sign-in window. Allow pop-ups for this site, then click "Sign in" again.',
    signInCancelled: 'Sign-in was cancelled. Click "Sign in" to try again.',
    signInFailed: 'Sign-in didn\'t work. Please try again.',
    signInTimeout: 'Sign-in took too long. Click "Sign in" to try again.',
    signInAgain: 'Your sign-in has expired. Please sign in with your 350 email again. Your arrangement has been kept.',
    notConnected: 'This builder isn\'t connected to the newsletter sheet yet. Whoever set it up needs to add the Apps Script web app address (APPS_SCRIPT_URL) to config.js. Until then you can try the sample data.',
    offline: 'You appear to be offline. Check your internet connection, then try again. Your arrangement has been kept.',
    unreachable: 'We couldn\'t reach the newsletter sheet. Check your internet connection and try again. Your arrangement has been kept.',
    notJson: 'The newsletter sheet sent back something unexpected. Try signing out and in again. If it keeps happening, the Apps Script address in config.js may be wrong. Your arrangement has been kept.',
    badShape: 'The newsletter sheet\'s reply was missing the information we need. Ask the person who looks after the Sheet to check it. Your arrangement has been kept.',
    wrongAccount: 'That account isn\'t a 350 Seattle email. Please sign in with your @'
  };

  function UserError(message, extra) {
    this.message = message;
    var self = this;
    Object.keys(extra || {}).forEach(function (k) { self[k] = extra[k]; });
  }

  // Turns an {ok:false} reply into a plain-language error. Text from the
  // server never shows an email address.
  function replyError(data) {
    var said = typeof data.error === 'string' ? N350.removeEmails(data.error.trim()).slice(0, 300) : '';
    if (data.forbidden === true) return new UserError(MSG.forbidden, { forbidden: true, said: said });
    if (data.needsForce === true) return new UserError(said || 'That was already done for this issue.', { needsForce: true, said: said });
    if (said) return new UserError('The newsletter sheet said: "' + said + '". Your arrangement has been kept.', { said: said });
    return new UserError(MSG.badShape);
  }

  function showMessage(kind, text, opts) {
    opts = opts || {};
    var box = $('#messages');
    if (opts.replace !== false) box.textContent = '';
    var msg = el('div', { className: 'nb-msg nb-msg--' + kind, role: kind === 'error' ? 'alert' : 'status' }, [
      el('p', { text: text }),
      el('button', { type: 'button', className: 'nb-msg-close', text: 'Dismiss' })
    ]);
    msg.querySelector('button').addEventListener('click', function () {
      msg.remove();
      var h = $('#step-' + state.step + '-title');
      if (h) h.focus();
    });
    box.appendChild(msg);
    return msg;
  }

  function clearMessages() {
    $('#messages').textContent = '';
  }

  // ------------------------------------------------------------------
  // Saving and restoring the arrangement (never the token)
  // ------------------------------------------------------------------
  function save() {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      /* storage full or blocked: the tool still works, just no refresh safety */
    }
  }

  function restore() {
    try {
      var raw = sessionStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || s.version !== 2 || !s.issue || !Array.isArray(s.items) || !Array.isArray(s.categories)) return null;
      // Re-sanitize in case the stored copy was tampered with.
      var items = N350.sanitizeItems(s.items).items;
      var issue = N350.sanitizeIssue(s.issue).issue;
      var merged = emptyState();
      merged.demo = !!s.demo;
      merged.issue = issue;
      merged.items = items;
      merged.categories = s.categories.filter(function (c) {
        return c && typeof c.name === 'string' && Array.isArray(c.keys);
      }).map(function (c) {
        return { name: c.name, keys: c.keys.filter(function (k) { return typeof k === 'number' && items[k]; }) };
      });
      merged.excluded = s.excluded && typeof s.excluded === 'object' ? s.excluded : {};
      merged.featured = typeof s.featured === 'number' && items[s.featured] ? s.featured : null;
      merged.sizes = {};
      if (s.sizes && typeof s.sizes === 'object') {
        Object.keys(s.sizes).forEach(function (k) {
          if (items[Number(k)] && N350.SIZES.indexOf(s.sizes[k]) !== -1) merged.sizes[Number(k)] = s.sizes[k];
        });
      }
      merged.custom = {};
      if (s.custom && typeof s.custom === 'object') {
        Object.keys(s.custom).forEach(function (k) {
          var c = s.custom[k] || {};
          var span = N350.customSpan(c);
          var ratio = N350.customRatio(c);
          if (items[Number(k)] && span && ratio) merged.custom[Number(k)] = { span: span, ratio: ratio };
        });
      }
      merged.sourceWarnings = Array.isArray(s.sourceWarnings) ? s.sourceWarnings.filter(function (w) { return w && typeof w.message === 'string'; }) : [];
      merged.step = Math.min(Math.max(parseInt(s.step, 10) || 1, 1), 5);
      merged.maxStep = Math.min(Math.max(parseInt(s.maxStep, 10) || 1, merged.step), 5);
      merged.publishedUrl = s.publishedUrl && N350.isHttpUrl(s.publishedUrl) ? s.publishedUrl : null;
      merged.publishedStatus = merged.publishedUrl ? (isDraft(merged.publishedUrl, s.publishedStatus) ? 'draft' : 'publish') : null;
      merged.publishMode = s.publishMode === 'draft' ? 'draft' : 'publish';
      merged.weekSummary = typeof s.weekSummary === 'string' ? N350.sanitizeIssue({ weekSummary: s.weekSummary }).issue.weekSummary : '';
      merged.weekSummaryEdited = !!s.weekSummaryEdited;
      merged.emailImageUrl = typeof s.emailImageUrl === 'string' && N350.isHttpsUrl(s.emailImageUrl) && !N350.containsEmail(s.emailImageUrl) ? s.emailImageUrl : '';
      return merged;
    } catch (e) {
      return null;
    }
  }

  // ------------------------------------------------------------------
  // Talking to the Apps Script web app
  // ------------------------------------------------------------------
  function callScript(payload) {
    var url = String(CONFIG.APPS_SCRIPT_URL || '').trim();
    if (!N350.isHttpsUrl(url)) return Promise.reject(new UserError(MSG.notConnected));
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      referrerPolicy: 'no-referrer'
    }).catch(function () {
      throw new UserError(navigator.onLine === false ? MSG.offline : MSG.unreachable);
    }).then(function (res) {
      if (!res.ok) {
        throw new UserError('The newsletter sheet had a problem (error ' + res.status + '). Wait a minute and try again. Your arrangement has been kept.');
      }
      return res.text().catch(function () {
        throw new UserError(navigator.onLine === false ? MSG.offline : MSG.unreachable);
      });
    }).then(function (text) {
      var data;
      try { data = JSON.parse(text); } catch (e) { throw new UserError(MSG.notJson); }
      if (!data || typeof data !== 'object') throw new UserError(MSG.notJson);
      if (data.ok !== true) {
        // The Apps Script says the sign-in is missing, expired or not
        // allowed: forget it so the next click signs in again.
        if (data.ok === false && data.reauth === true) {
          credential = null;
          updateSignInUi();
          var said = typeof data.error === 'string' ? N350.removeEmails(data.error.trim()).slice(0, 300) : '';
          throw new UserError(said
            ? 'The newsletter sheet said: "' + said + '". Please sign in again. Your arrangement has been kept.'
            : MSG.signInAgain, { reauth: true });
        }
        if (data.ok === false) throw replyError(data);
        throw new UserError(MSG.badShape);
      }
      return data;
    });
  }

  function asUserError(err) {
    return err instanceof UserError ? err.message : 'Something went wrong. Please try again. Your arrangement has been kept.';
  }

  // ------------------------------------------------------------------
  // Loading data (from the Sheet or the sample file)
  // ------------------------------------------------------------------
  function acceptData(data, isDemo) {
    if (!data || typeof data !== 'object' || !data.issue || typeof data.issue !== 'object' || !Array.isArray(data.items)) {
      throw new UserError(MSG.badShape);
    }
    var cleanIssue = N350.sanitizeIssue(data.issue);
    var cleanItems = N350.sanitizeItems(data.items);
    var previous = state;
    var next = emptyState();
    next.demo = isDemo;
    next.issue = cleanIssue.issue;
    next.items = cleanItems.items;
    next.sourceWarnings = cleanIssue.warnings.concat(cleanItems.warnings);
    // Approved updates the Sheet left out: sent from an address that isn't
    // allowed. Only the team and headline come back (never the address).
    // One notice for all of them, naming up to 5, so the list stays short.
    if (Array.isArray(data.leftOut) && data.leftOut.length) {
      var names = data.leftOut.slice(0, 5).map(function (o) {
        var team = N350.removeEmails(String((o && o.team) || '')).slice(0, 100);
        var headline = N350.removeEmails(String((o && o.headline) || '')).slice(0, 120);
        return '"' + (headline || 'an update') + '"' + (team ? ' (' + team + ')' : '');
      });
      var more = data.leftOut.length - names.length;
      next.sourceWarnings.push({ id: null, field: 'sender', message: 'Left out ' +
        (data.leftOut.length === 1 ? '1 update' : data.leftOut.length + ' updates') + ' for this issue: ' + names.join(', ') +
        (more > 0 ? ' and ' + more + ' more' : '') +
        '. They were sent from an email address that isn\'t a team lead, a 350seattle.org address or on the allowed list. To use one, add the sender under Setup → Form → "Who else can send updates", then load again.' });
    }
    // The Sheet may send a draft summary; the volunteer can rewrite it.
    next.weekSummary = cleanIssue.issue.weekSummary;

    // Group by category in the order they first appear.
    var byName = {};
    next.items.forEach(function (item, key) {
      var name = item.category || 'Updates';
      if (!byName[name]) {
        byName[name] = { name: name, keys: [] };
        next.categories.push(byName[name]);
      }
      byName[name].keys.push(key);
    });

    // Reloading the same issue keeps the volunteer's choices.
    if (previous.issue && previous.issue.slug === next.issue.slug && previous.demo === isDemo) {
      carryOver(previous, next);
    }
    next.step = 3;
    next.maxStep = Math.max(3, previous.issue && previous.issue.slug === next.issue.slug ? previous.maxStep : 3);
    state = next;
    save();
  }

  function carryOver(prev, next) {
    var keyById = {};
    next.items.forEach(function (item, key) { keyById[item.id] = key; });
    function idOf(s, key) { return s.items[key] && s.items[key].id; }

    // Category order, then item order within categories.
    var catOrder = prev.categories.map(function (c) { return c.name; });
    next.categories.sort(function (a, b) {
      var ia = catOrder.indexOf(a.name), ib = catOrder.indexOf(b.name);
      return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib);
    });
    var prevPos = {};
    prev.categories.forEach(function (c) {
      c.keys.forEach(function (k, i) { prevPos[idOf(prev, k)] = i; });
    });
    next.categories.forEach(function (c) {
      c.keys.sort(function (a, b) {
        var pa = prevPos[next.items[a].id], pb = prevPos[next.items[b].id];
        return (pa == null ? 1e6 : pa) - (pb == null ? 1e6 : pb);
      });
    });
    Object.keys(prev.excluded).forEach(function (k) {
      var id = idOf(prev, Number(k));
      if (prev.excluded[k] && id != null && keyById[id] != null) next.excluded[keyById[id]] = true;
    });
    var fid = prev.featured != null ? idOf(prev, prev.featured) : null;
    if (fid != null && keyById[fid] != null) next.featured = keyById[fid];
    Object.keys(prev.sizes || {}).forEach(function (k) {
      var id = idOf(prev, Number(k));
      if (id != null && keyById[id] != null) next.sizes[keyById[id]] = prev.sizes[k];
    });
    Object.keys(prev.custom || {}).forEach(function (k) {
      var id = idOf(prev, Number(k));
      if (id != null && keyById[id] != null) next.custom[keyById[id]] = prev.custom[k];
    });
    next.publishedUrl = prev.publishedUrl;
    next.publishedStatus = prev.publishedStatus;
    next.publishMode = prev.publishMode === 'draft' ? 'draft' : 'publish';
    if (prev.weekSummaryEdited) {
      next.weekSummary = prev.weekSummary;
      next.weekSummaryEdited = true;
    }
  }

  // ------------------------------------------------------------------
  // Signing in with a 350 Seattle Google account (OpenID Connect).
  // No Google script is loaded: a sign-in window goes to Google, Google
  // sends the result to auth-callback.html on this site, and that page
  // passes it back here. This page only reads the name and checks the
  // details; the Apps Script verifies the token with Google.
  // ------------------------------------------------------------------
  function signInConfigured() {
    return !!String(CONFIG.GOOGLE_CLIENT_ID || '').trim();
  }

  function emailDomain() {
    return String(CONFIG.EMAIL_DOMAIN || '').trim().toLowerCase();
  }

  function signedIn() {
    return !!credential && credential.exp * 1000 > Date.now() + 60000;
  }

  function randomString() {
    var bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function decodeJwtPayload(jwt) {
    var parts = String(jwt).split('.');
    if (parts.length !== 3) return null;
    try {
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var bin = atob(b64);
      var pct = Array.prototype.map.call(bin, function (c) { return '%' + ('0' + c.charCodeAt(0).toString(16)).slice(-2); }).join('');
      return JSON.parse(decodeURIComponent(pct));
    } catch (e) {
      return null;
    }
  }

  // Call straight from a click, so the browser allows the window.
  function signIn() {
    if (!signInConfigured()) return Promise.reject(new UserError(MSG.signInNotSetUp));
    var stateParam = randomString();
    var nonce = randomString();
    var url;
    try {
      url = new URL(String(CONFIG.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth'));
    } catch (e) {
      return Promise.reject(new UserError(MSG.signInNotSetUp));
    }
    var q = url.searchParams;
    q.set('client_id', String(CONFIG.GOOGLE_CLIENT_ID).trim());
    q.set('redirect_uri', new URL('auth-callback.html', window.location.href).toString());
    q.set('response_type', 'id_token');
    q.set('scope', 'openid email profile');
    q.set('nonce', nonce);
    q.set('state', stateParam);
    q.set('prompt', 'select_account');
    if (emailDomain()) q.set('hd', emailDomain());

    var popup = window.open(url.toString(), 'n350-signin', 'popup,width=520,height=680');
    if (!popup) return Promise.reject(new UserError(MSG.popupBlocked));
    return new Promise(function (resolve, reject) {
      if (pendingSignIn) window.clearTimeout(pendingSignIn.timer);
      pendingSignIn = {
        state: stateParam,
        nonce: nonce,
        resolve: resolve,
        reject: reject,
        timer: window.setTimeout(function () { finishSignIn(new UserError(MSG.signInTimeout)); }, 5 * 60 * 1000)
      };
      updateSignInUi();
    });
  }

  function finishSignIn(error, cred) {
    var p = pendingSignIn;
    if (!p) return;
    pendingSignIn = null;
    window.clearTimeout(p.timer);
    if (error) {
      p.reject(error);
    } else {
      credential = cred;
      // When the sign-in runs out, lock the Sheet again.
      window.clearTimeout(expiryTimer);
      expiryTimer = window.setTimeout(updateSignInUi, Math.max(0, cred.exp * 1000 - Date.now() - 59000));
      you = null;
      mePromise = null;
      if (setupPage) setupPage.reset();
      p.resolve(cred);
      refreshMe();
    }
    updateSignInUi();
  }

  function onAuthMessage(data) {
    if (!pendingSignIn || !data || data.type !== 'n350-auth' || data.state !== pendingSignIn.state) return;
    if (data.error || !data.idToken) {
      finishSignIn(new UserError(data.error === 'access_denied' ? MSG.signInCancelled : MSG.signInFailed));
      return;
    }
    var claims = decodeJwtPayload(data.idToken);
    if (!claims || claims.nonce !== pendingSignIn.nonce ||
        claims.aud !== String(CONFIG.GOOGLE_CLIENT_ID).trim() ||
        !(Number(claims.exp) * 1000 > Date.now())) {
      finishSignIn(new UserError(MSG.signInFailed));
      return;
    }
    var email = String(claims.email || '').toLowerCase();
    var domain = emailDomain();
    var verified = claims.email_verified === true || claims.email_verified === 'true';
    if (!verified || (domain && email.slice(-(domain.length + 1)) !== '@' + domain)) {
      finishSignIn(new UserError(MSG.wrongAccount + (domain || '350') + ' account.'));
      return;
    }
    finishSignIn(null, {
      idToken: data.idToken,
      name: String(claims.given_name || claims.name || 'you').slice(0, 60),
      domain: email.split('@')[1] || domain,
      exp: Number(claims.exp)
    });
  }

  function listenForSignIn() {
    window.addEventListener('message', function (event) {
      if (event.origin === window.location.origin) onAuthMessage(event.data);
    });
    try {
      var channel = new BroadcastChannel('n350-auth');
      channel.onmessage = function (event) { onAuthMessage(event.data); };
    } catch (e) { /* older browser: the window message still works */ }
  }

  function signOut() {
    credential = null;
    you = null;
    mePromise = null;
    if (setupPage) setupPage.reset();
    if (homePage) homePage.reset();
    updateAdminUi();
    if (currentView === 'setup') setupPage.enter();
    if (currentView === 'home') { showSignInPage(); }
    updateSignInUi();
    announce('Signed out.');
    $('#signin-btn').focus();
  }

  function onSignInClick() {
    var btn = $('#signin-btn');
    if (btn.getAttribute('aria-disabled') === 'true') {
      showMessage('error', MSG.signInNotSetUp);
      return;
    }
    signIn().then(function () {
      announce('Signed in.');
      if (currentView === 'steps' && state.step === 1) { goHome(); return; }
      $('#load-btn').focus();
    }).catch(function (err) {
      showMessage('error', asUserError(err));
    });
  }

  function updateSignInUi() {
    var help = $('#signin-help');
    var status = $('#signin-status');
    var btn = $('#signin-btn');
    var out = $('#signout-btn');
    var domain = emailDomain();
    if (!signInConfigured()) {
      help.textContent = MSG.signInNotSetUp;
      btn.setAttribute('aria-disabled', 'true');
      btn.hidden = false;
      status.hidden = true;
      out.hidden = true;
    } else if (signedIn()) {
      btn.removeAttribute('aria-disabled');
      status.textContent = 'Signed in as ' + credential.name + ' (@' + credential.domain + ').';
      status.hidden = false;
      help.textContent = 'You stay signed in while this tab is open, for up to an hour. Nothing about your account is saved.';
      btn.hidden = true;
      out.hidden = false;
    } else {
      btn.removeAttribute('aria-disabled');
      status.hidden = true;
      out.hidden = true;
      btn.hidden = false;
      btn.textContent = pendingSignIn ? 'Open the sign-in window again' : 'Sign in with your 350 email';
      help.textContent = pendingSignIn
        ? 'Finish signing in in the Google window that opened.'
        : 'Use your @' + (domain || '350') + ' Google account. Nothing about your account is saved.';
    }
    $('#to-home-btn').hidden = !signedIn();
    var note = $('#publish-signin-note');
    if (note) note.hidden = signedIn() || (state.demo && !samplePublishesForReal());
    renderSheetPanel();
    updateAdminUi();
  }

  function loadFromSheet() {
    var btn = $('#load-btn');
    if (btn.dataset.busy) return;
    var ready = signedIn() ? Promise.resolve() : signIn();
    ready.then(function () {
      setBusy(btn, true, 'Loading…');
      return callScript({ action: 'items', idToken: credential.idToken }).then(function (data) {
        you = readYou(data.you); // missing = not an admin
        updateAdminUi();
        acceptData(data, false);
        afterLoad();
      });
    }).catch(function (err) {
      showMessage('error', asUserError(err));
    }).then(function () {
      if (btn.dataset.busy) setBusy(btn, false);
      updateSignInUi();
    });
  }

  function loadSample() {
    return fetch('sample-data.json', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new UserError('The sample data file couldn\'t be loaded.');
      return res.json();
    }).then(function (data) {
      acceptData(data, true);
      afterLoad();
    }).catch(function (err) {
      showMessage('error', err instanceof UserError ? err.message : 'The sample data file couldn\'t be loaded. Open the builder from a web address (see README), not by double-clicking the file.');
    });
  }

  function afterLoad() {
    clearMessages();
    var count = state.items.length;
    showMessage('success', 'Loaded ' + count + ' approved item' + (count === 1 ? '' : 's') + ' for ' + (state.issue.title || 'this issue') + '.');
    state.sourceWarnings.forEach(function (w) {
      showMessage('warning', w.message, { replace: false });
    });
    renderAll();
    goTo(3);
  }

  function setBusy(btn, busy, label) {
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = label;
      btn.setAttribute('aria-disabled', 'true');
      btn.dataset.busy = '1';
    } else {
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
      btn.removeAttribute('aria-disabled');
      delete btn.dataset.busy;
    }
  }

  // ------------------------------------------------------------------
  // The arrangement
  // ------------------------------------------------------------------
  function includedItems() {
    var out = [];
    state.categories.forEach(function (c) {
      c.keys.forEach(function (k) {
        if (state.excluded[k]) return;
        var item = Object.assign({}, state.items[k]);
        item.featured = state.featured === k;
        item.size = sizeOf(k);
        item.key = k;
        if (state.custom[k]) { item.span = state.custom[k].span; item.ratio = state.custom[k].ratio; }
        out.push(item);
      });
    });
    return out;
  }

  function renderBoard(forPublishing) {
    return N350.render(currentIssue(), includedItems(), {
      css: boardCss,
      fontBaseUrl: forPublishing ? publishFontBase() : localFontBase(),
      assetBaseUrl: window.location.href,
      realFonts: CONFIG.REAL_FONTS || {}
    });
  }

  function itemIssues() {
    var check = N350.validate(currentIssue(), includedItems());
    var byId = {};
    function add(list, kind) {
      list.forEach(function (p) {
        if (p.id == null) return;
        byId[p.id] = byId[p.id] || { errors: 0, warnings: 0 };
        byId[p.id][kind] += 1;
      });
    }
    add(check.errors, 'errors');
    add(check.warnings, 'warnings');
    return { check: check, byId: byId };
  }

  function moveButton(id, label, enabled) {
    return el('button', {
      type: 'button',
      className: 'nb-btn nb-btn--secondary nb-btn--small',
      id: id,
      'aria-label': label,
      'aria-disabled': enabled ? null : 'true'
    }, [id.indexOf('up-') !== -1 ? '↑ Up' : '↓ Down']);
  }

  var SIZE_CHOICES = [['small', 'Small'], ['standard', 'Standard'], ['wide', 'Wide'], ['full', 'Full width']];
  var SIZE_NAMES = { small: 'Small', standard: 'Standard', wide: 'Wide', full: 'Full width' };

  // A tile's size: what the editor picked here, else Wide for the featured
  // item and Standard for the rest. (The Form no longer asks teams for a
  // size; an older Sheet's Preferred Tile Size answers are ignored.)
  function sizeOf(key) {
    return N350.tileSize({ featured: state.featured === key, size: state.sizes[key] });
  }

  function renderArrangeList() {
    var root = $('#arrange-list');
    var focusedId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
    root.textContent = '';
    var issues = itemIssues();

    root.appendChild(el('p', { className: 'nb-help nb-feature-note', id: 'feature-note' },
      ['Tick "Featured" on one item to make it the first tile, with a Featured label. Only one item can be featured. Use Size to make any tile smaller or bigger: Small, Standard (one column), Wide (two columns) or Full width. Or drag the handle on the bottom-right corner of a tile in the Live preview to make it any width and height (with the keyboard: Tab to the handle, then use the arrow keys). On phones every tile is full width.']));

    state.categories.forEach(function (cat, ci) {
      var hid = 'cat-h-' + ci;
      var section = el('section', { className: 'nb-cat', 'aria-labelledby': hid });
      var head = el('div', { className: 'nb-cat-head' }, [
        el('h2', { className: 'nb-h3', id: hid, text: cat.name }),
        el('div', { className: 'nb-move' }, [
          moveButton('cat-up-' + ci, 'Move the ' + cat.name + ' group up', ci > 0),
          moveButton('cat-down-' + ci, 'Move the ' + cat.name + ' group down', ci < state.categories.length - 1)
        ])
      ]);
      // One list (no categories): no group heading or group buttons.
      if (state.categories.length > 1) section.appendChild(head);
      else { section.removeAttribute('aria-labelledby'); section.setAttribute('aria-label', 'Updates'); }

      var list = el('ol', { className: 'nb-items' });
      cat.keys.forEach(function (key, pos) {
        var item = state.items[key];
        var excluded = !!state.excluded[key];
        var featured = state.featured === key;
        var flags = issues.byId[item.id] || { errors: 0, warnings: 0 };
        var headline = item.headline || '(no headline)';
        var li = el('li', {
          className: 'nb-item' + (excluded ? ' is-excluded' : '') + (featured ? ' is-featured' : ''),
          id: 'row-' + key
        }, [
          el('span', { className: 'nb-item-headline', id: 'head-' + key, text: headline }),
          el('span', { className: 'nb-item-team', text: item.team }),
          (!excluded && (flags.errors || flags.warnings)) ? el('span', { className: 'nb-item-flags' }, [
            flags.errors ? el('span', { className: 'nb-flag nb-flag--error', text: flags.errors + ' problem' + (flags.errors > 1 ? 's' : '') }) : null,
            flags.warnings ? el('span', { className: 'nb-flag nb-flag--warning', text: flags.warnings + ' warning' + (flags.warnings > 1 ? 's' : '') }) : null
          ]) : null,
          el('div', { className: 'nb-item-controls' }, [
            el('label', { className: 'nb-check' }, [
              el('input', { type: 'checkbox', id: 'inc-' + key, checked: !excluded, 'aria-describedby': 'head-' + key }),
              'Include'
            ]),
            el('label', { className: 'nb-check' }, [
              el('input', { type: 'checkbox', id: 'feat-' + key, checked: featured, disabled: excluded, 'aria-describedby': 'head-' + key + ' feature-note' }),
              'Featured'
            ]),
            el('label', { className: 'nb-size', 'for': 'size-' + key }, ['Size',
              el('select', { className: 'nb-select', id: 'size-' + key, disabled: excluded, 'aria-describedby': 'head-' + key + ' feature-note' },
                (state.custom[key] ? [el('option', { value: 'custom', selected: true, text: 'Custom (' + state.custom[key].span + ' of 12 wide)' })] : []).concat(
                SIZE_CHOICES.map(function (c) {
                  return el('option', { value: c[0], selected: !state.custom[key] && sizeOf(key) === c[0], text: c[1] });
                })))
            ]),
            el('div', { className: 'nb-move' }, [
              moveButton('up-' + key, 'Move "' + headline + '" up', pos > 0),
              moveButton('down-' + key, 'Move "' + headline + '" down', pos < cat.keys.length - 1)
            ])
          ])
        ]);
        list.appendChild(li);
      });
      section.appendChild(list);
      root.appendChild(section);
    });

    if (focusedId) {
      var again = document.getElementById(focusedId);
      if (again) again.focus();
    }
  }

  function onArrangeClick(event) {
    var btn = event.target.closest('button');
    if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
    var m = /^(cat-)?(up|down)-(\d+)$/.exec(btn.id);
    if (!m) return;
    var dir = m[2] === 'up' ? -1 : 1;
    var n = Number(m[3]);
    var focusId = btn.id;
    if (m[1]) {
      var to = n + dir;
      if (to < 0 || to >= state.categories.length) return;
      var moved = state.categories.splice(n, 1)[0];
      state.categories.splice(to, 0, moved);
      focusId = 'cat-' + m[2] + '-' + to;
      announce('Moved the ' + moved.name + ' group ' + m[2] + '.');
    } else {
      state.categories.some(function (cat) {
        var i = cat.keys.indexOf(n);
        if (i === -1) return false;
        var j = i + dir;
        if (j < 0 || j >= cat.keys.length) return true;
        cat.keys.splice(i, 1);
        cat.keys.splice(j, 0, n);
        announce('Moved "' + (state.items[n].headline || 'item') + '" ' + m[2] + ' to position ' + (j + 1) + ' of ' + cat.keys.length + '.');
        return true;
      });
    }
    changed();
    var target = document.getElementById(focusId);
    if (target && target.getAttribute('aria-disabled') === 'true') {
      target = document.getElementById(focusId.replace(m[2], m[2] === 'up' ? 'down' : 'up'));
    }
    if (target) target.focus();
  }

  function onArrangeChange(event) {
    var input = event.target;
    var m = /^(inc|feat|size)-(\d+)$/.exec(input.id);
    if (!m) return;
    var key = Number(m[2]);
    if (m[1] === 'size') {
      if (N350.SIZES.indexOf(input.value) === -1) return;
      delete state.custom[key];
      state.sizes[key] = input.value;
      announce('"' + (state.items[key].headline || 'Item') + '" is now ' + input.options[input.selectedIndex].text.toLowerCase() + '.');
    } else if (m[1] === 'inc') {
      if (input.checked) delete state.excluded[key];
      else {
        state.excluded[key] = true;
        if (state.featured === key) state.featured = null;
      }
    } else {
      state.featured = input.checked ? key : (state.featured === key ? null : state.featured);
    }
    changed();
    var again = document.getElementById(input.id);
    if (again) again.focus();
  }

  var liveRegion;
  function announce(text) {
    if (!liveRegion) {
      liveRegion = el('div', { className: 'nb-sr', 'aria-live': 'polite', role: 'status' });
      document.body.appendChild(liveRegion);
    }
    liveRegion.textContent = '';
    window.setTimeout(function () { liveRegion.textContent = text; }, 30);
  }

  function changed() {
    save();
    renderArrangeList();
    renderPreview('#preview-arrange', false);
    if (state.maxStep >= 4) renderCheck();
    if (state.maxStep >= 5) renderShare();
  }

  // ------------------------------------------------------------------
  // "This week in summary" (written by the volunteer)
  // ------------------------------------------------------------------
  var recapTimer = null;

  function fillRecap() {
    var ta = $('#week-summary');
    if (document.activeElement !== ta) ta.value = state.weekSummary;
    updateRecapCount();
  }

  function updateRecapCount() {
    var words = N350.wordCount(state.weekSummary);
    var max = N350.LIMITS.RECAP_MAX_WORDS;
    var count = $('#recap-count');
    count.textContent = words + ' word' + (words === 1 ? '' : 's') + '. Aim for ' + max + ' or fewer.' +
      (words > max ? ' This is a bit long.' : '');
    count.classList.toggle('is-over', words > max);
  }

  function onRecapInput() {
    var clean = N350.sanitizeIssue({ weekSummary: $('#week-summary').value }).issue.weekSummary;
    state.weekSummary = clean;
    state.weekSummaryEdited = true;
    save();
    updateRecapCount();
    window.clearTimeout(recapTimer);
    recapTimer = window.setTimeout(function () {
      renderPreview('#preview-arrange', false);
      if (state.maxStep >= 4) renderCheck();
      if (state.maxStep >= 5) renderShare();
    }, 250);
  }

  function onRecapChange() {
    var ta = $('#week-summary');
    if (N350.containsEmail(ta.value)) {
      ta.value = state.weekSummary;
      showMessage('warning', 'Email addresses can\'t go in the weekly summary, so it was removed. Point readers to an item\'s link instead.');
    }
  }

  // ------------------------------------------------------------------
  // Previews (inside a shadow root so the builder's CSS can't leak in)
  // ------------------------------------------------------------------
  function renderPreview(selector, forPublishing) {
    var host = $(selector);
    if (!host || !hasData()) return;
    var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    root.innerHTML = renderBoard(forPublishing).fragment;
    if (selector === '#preview-arrange') addResizeHandles(root);
  }

  // ------------------------------------------------------------------
  // Resizing tiles by dragging their corner (Arrange step's live preview)
  // ------------------------------------------------------------------
  // Each tile in the Arrange preview gets a corner handle. Dragging it
  // sideways changes how many of the board's 12 columns the tile covers;
  // dragging up or down changes its height. The handle also works from the
  // keyboard: Left/Right for width, Up/Down for height. The result is saved
  // as state.custom[key] = { span, ratio } and published like any size.
  // The handles exist only in this preview, never in the published board.
  var SIZE_SPAN = { small: 3, standard: 4, wide: 8, full: 12 };
  var HANDLE_CSS =
    '.n350-section{position:relative}' +
    '.nb-handles{position:absolute;inset:0;pointer-events:none;z-index:3}' +
    '.n350-section:has(details[open]) .nb-handles{display:none}' +
    '.nb-handle{position:absolute;width:30px;height:30px;padding:0;margin:0;pointer-events:auto;cursor:nwse-resize;touch-action:none;' +
      'border:2px solid #000;border-radius:8px;background:#fff linear-gradient(135deg,transparent 46%,#000 46%,#000 54%,transparent 54%,transparent 66%,#000 66%,#000 74%,transparent 74%);' +
      'box-shadow:0 1px 4px rgba(0,0,0,.25)}' +
    '.nb-handle:hover{background-color:#E8E6E0}' +
    '.nb-handle:focus{outline:none}' +
    '.nb-handle:focus-visible{outline:3px solid #000;outline-offset:3px;box-shadow:0 0 0 3px #fff}' +
    '.nb-resizing{outline:3px dashed #4254B0;outline-offset:3px}' +
    '.nb-size-tip{position:absolute;pointer-events:none;background:#000;color:#fff;font:700 13px/1.2 Arial,sans-serif;padding:5px 8px;border-radius:6px;white-space:nowrap}';

  function boardKeys() {
    return N350.boardOrder(includedItems()).map(function (i) { return i.key; });
  }

  function gridInfo(grid) {
    var cs = getComputedStyle(grid);
    var cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    var gap = parseFloat(cs.columnGap) || 0;
    var inner = grid.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    return { cols: cols, gap: gap, colW: (inner - gap * (cols - 1)) / cols, unit: 12 / cols };
  }

  function shapeOf(tile) {
    return tile.querySelector('.n350-media img') || tile.querySelector('.n350-summary');
  }

  // The tile's size now, in 12ths of the board and picture height / width.
  function currentSize(key, tile, info) {
    var c = state.custom[key];
    var span = c ? c.span : SIZE_SPAN[sizeOf(key)] || 4;
    if (!c && info.cols > 1) span = Math.max(N350.SPAN_LIMITS[0], Math.min(12, Math.round((tile.offsetWidth + info.gap) / (info.colW + info.gap)) * info.unit));
    var shape = shapeOf(tile);
    var ratio = c ? c.ratio : (shape && tile.offsetWidth ? shape.getBoundingClientRect().height / tile.getBoundingClientRect().width : 1);
    return { span: span, ratio: clampRatio(ratio) };
  }

  function clampRatio(r) {
    var lim = N350.RATIO_LIMITS;
    return Math.round(Math.min(lim[1], Math.max(lim[0], r)) * 100) / 100;
  }

  function showSize(tile, size) {
    Array.prototype.slice.call(tile.classList).forEach(function (c) {
      if (c.indexOf('n350-span-') === 0) tile.classList.remove(c);
    });
    tile.classList.add('n350-span-' + size.span, 'n350-custom-h');
    tile.style.setProperty('--n350-ratio', String(size.ratio));
  }

  function sizeWords(size) {
    return 'width ' + size.span + ' of 12 columns, height ' + Math.round(size.ratio * 100) + '% of its width';
  }

  function commitSize(key, size, how) {
    delete state.sizes[key];
    state.custom[key] = { span: size.span, ratio: size.ratio };
    changed();
    var again = $('#preview-arrange').shadowRoot.querySelector('.nb-handle[data-key="' + key + '"]');
    if (again && how === 'keyboard') again.focus();
    announce('"' + (state.items[key].headline || 'Item') + '" resized: ' + sizeWords(size) + '.');
  }

  function addResizeHandles(shadow) {
    var grid = shadow.querySelector('.n350-grid');
    var section = shadow.querySelector('.n350-section');
    if (!grid || !section) return;
    var style = document.createElement('style');
    style.textContent = HANDLE_CSS;
    shadow.appendChild(style);
    var layer = el('div', { className: 'nb-handles' });
    section.appendChild(layer);
    var tiles = Array.prototype.slice.call(grid.children).filter(function (t) { return t.classList.contains('n350-tile'); });
    var keys = boardKeys();
    var pairs = tiles.map(function (tile, i) {
      var key = keys[i];
      var headline = state.items[key] ? state.items[key].headline || 'this tile' : 'this tile';
      var h = el('button', { type: 'button', className: 'nb-handle', 'data-key': key,
        'aria-label': 'Resize "' + headline + '". Drag the corner, or use the arrow keys: left and right for width, up and down for height.',
        title: 'Drag to resize' });
      layer.appendChild(h);
      wireHandle(h, key, tile, grid, shadow);
      return [h, tile];
    });
    function place() {
      var base = section.getBoundingClientRect();
      pairs.forEach(function (p) {
        var r = p[1].getBoundingClientRect();
        p[0].style.left = (r.right - base.left - 22) + 'px';
        p[0].style.top = (r.bottom - base.top - 22) + 'px';
      });
    }
    place();
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(place);
      ro.observe(grid);
      tiles.forEach(function (t) { ro.observe(t); });
    }
    Array.prototype.slice.call(grid.querySelectorAll('img')).forEach(function (img) { img.addEventListener('load', place); });
    layer.place = place;
  }

  function wireHandle(h, key, tile, grid, shadow) {
    var drag = null;
    var tip = null;
    h.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      var info = gridInfo(grid);
      var start = currentSize(key, tile, info);
      var shape = shapeOf(tile);
      drag = { x: e.clientX, y: e.clientY, info: info, start: start, w0: tile.getBoundingClientRect().width,
        h0: shape ? shape.getBoundingClientRect().height : tile.getBoundingClientRect().height, size: start };
      try { h.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      tile.classList.add('nb-resizing');
      tip = el('div', { className: 'nb-size-tip', 'aria-hidden': 'true' });
      h.parentNode.appendChild(tip);
    });
    h.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var info = drag.info;
      var span = drag.start.span;
      var width = drag.w0;
      if (info.cols > 1) {
        var units = Math.round((drag.w0 + (e.clientX - drag.x) + info.gap) / (info.colW + info.gap));
        units = Math.max(Math.ceil(N350.SPAN_LIMITS[0] / info.unit), Math.min(info.cols, units));
        span = Math.max(N350.SPAN_LIMITS[0], Math.min(12, units * info.unit));
        width = units * info.colW + (units - 1) * info.gap;
      }
      var size = { span: span, ratio: clampRatio((drag.h0 + (e.clientY - drag.y)) / width) };
      drag.size = size;
      showSize(tile, size);
      var place = h.parentNode.place;
      if (place) place();
      tip.textContent = span + ' of 12 wide';
      tip.style.left = (parseFloat(h.style.left) - 70) + 'px';
      tip.style.top = (parseFloat(h.style.top) + 34) + 'px';
    });
    function end() {
      if (!drag) return;
      var size = drag.size;
      var moved = size.span !== drag.start.span || size.ratio !== drag.start.ratio;
      drag = null;
      tile.classList.remove('nb-resizing');
      if (tip && tip.parentNode) tip.parentNode.removeChild(tip);
      if (moved) commitSize(key, size, 'drag');
    }
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    h.addEventListener('keydown', function (e) {
      var k = e.key;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(k) === -1) return;
      e.preventDefault();
      var info = gridInfo(grid);
      var size = currentSize(key, tile, info);
      var step = info.cols === 6 ? 2 : 1;
      if (k === 'ArrowRight') size.span = Math.min(12, size.span + step);
      if (k === 'ArrowLeft') size.span = Math.max(N350.SPAN_LIMITS[0], size.span - step);
      if (k === 'ArrowDown') size.ratio = clampRatio(size.ratio + 0.05);
      if (k === 'ArrowUp') size.ratio = clampRatio(size.ratio - 0.05);
      commitSize(key, size, 'keyboard');
    });
  }


  function installFontFaces() {
    // @font-face inside a shadow root is ignored by some browsers, so the
    // board's fonts are also declared once on the page itself.
    var css = N350.processCss(boardCss, { fontBaseUrl: localFontBase(), realFonts: CONFIG.REAL_FONTS || {} });
    $('#n350-fonts').textContent = N350.fontFaceRules(css);
  }

  // ------------------------------------------------------------------
  // Step 3: final check
  // ------------------------------------------------------------------
  function renderCheck() {
    if (!hasData()) return;
    var items = includedItems();
    var check = N350.validate(currentIssue(), items);
    var warnings = state.sourceWarnings.map(function (w) { return w; }).concat(check.warnings);

    var summary = $('#check-summary');
    summary.textContent = '';
    if (check.errors.length) {
      summary.appendChild(el('p', { className: 'nb-msg nb-msg--error' }, [
        el('span', { text: check.errors.length + ' problem' + (check.errors.length > 1 ? 's' : '') + ' must be fixed before publishing. Fix them in the Google Sheet and load again, or leave those items out in step 2.' })
      ]));
    } else {
      summary.appendChild(el('p', { className: 'nb-msg nb-msg--success' }, [
        el('span', { text: 'Ready to publish: ' + items.length + ' item' + (items.length === 1 ? '' : 's') + (warnings.length ? ', with ' + warnings.length + ' warning' + (warnings.length > 1 ? 's' : '') + ' to look over.' : ' and no warnings.') })
      ]));
    }

    function listCard(id, title, list, emptyText, cls) {
      var card = $(id);
      card.textContent = '';
      card.appendChild(el('h2', { className: 'nb-h2', text: title + ' (' + list.length + ')' }));
      if (!list.length) {
        card.appendChild(el('p', { text: emptyText }));
        return;
      }
      var ul = el('ul', { className: 'nb-list ' + cls });
      list.forEach(function (p) { ul.appendChild(el('li', { text: p.message })); });
      card.appendChild(ul);
    }
    listCard('#check-errors', 'Problems that block publishing', check.errors, 'None. Nice work.', 'nb-list--errors');
    listCard('#check-warnings', 'Warnings (you can still publish)', warnings, 'None.', 'nb-list--warnings');

    var linksCard = $('#check-links');
    linksCard.textContent = '';
    linksCard.appendChild(el('h2', { className: 'nb-h2', text: 'Test every link' }));
    linksCard.appendChild(el('p', { className: 'nb-help', text: 'Each link opens in a new tab, exactly as readers will get it (with tracking tags added).' }));
    var table = el('table', { className: 'nb-links-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'Item' }), el('th', { scope: 'col', text: 'Link' })])])
    ]);
    var tbody = el('tbody');
    N350.boardLinks(state.issue, items).forEach(function (l) {
      var cell = l.url
        ? el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.url })
        : el('span', { text: l.raw ? 'Not a web link: ' + l.raw : 'No link' });
      tbody.appendChild(el('tr', {}, [el('td', { text: l.headline || l.id }), el('td', {}, [cell])]));
    });
    table.appendChild(tbody);
    linksCard.appendChild(table);

    renderPreview('#preview-final', true);
  }

  // ------------------------------------------------------------------
  // Step 4: publish and share
  // ------------------------------------------------------------------
  function currentEmail() {
    return N350.buildEmail(currentIssue(), includedItems(), boardUrl());
  }

  function renderShare() {
    if (!hasData()) return;
    var items = includedItems();
    var check = N350.validate(currentIssue(), items);
    var publishBtn = $('#publish-btn');
    var note = $('#publish-note');

    if (check.errors.length) {
      publishBtn.setAttribute('aria-disabled', 'true');
      note.textContent = 'Publishing is turned off until the problems in step 3 are fixed. You can still download the HTML to look at it.';
    } else if (state.demo && samplePublishesForReal()) {
      publishBtn.removeAttribute('aria-disabled');
      note.textContent = 'Sample mode: this saves the sample board on the website as a private draft called "' + sampleTitle() + '". It isn\'t public: only people signed in to WordPress can see it.';
    } else if (state.demo) {
      publishBtn.removeAttribute('aria-disabled');
      note.textContent = 'Sample mode: nothing will be sent to the website. You\'ll see what happens after a real publish.';
    } else {
      publishBtn.removeAttribute('aria-disabled');
      note.textContent = 'Sends the board to the WordPress site as the post for ' + (state.issue.title || 'this issue') + '. You\'ll be asked to confirm first.';
    }
    $('#publish-signin-note').hidden = signedIn() || (state.demo && !samplePublishesForReal());
    renderPublishMode();

    var draft = !!state.publishedUrl && state.publishedStatus === 'draft';
    $('#found-box').hidden = publishedLive() || state.demo;
    $('#found-note').textContent = draft
      ? 'Published the draft in WordPress? Press Check the website and the builder picks up the public link (it also checks each time you open this step).'
      : 'Already published this issue another way? The builder can look for it on the website, or you can paste its link.';
    if (state.publishedUrl) {
      $('#publish-result').hidden = false;
      $('#published-url').value = state.publishedUrl;
      $('#published-label-text').textContent = draft
        ? 'Draft preview link (only works while you\'re signed in to WordPress)'
        : 'The board is published at';
      $('#draft-badge').hidden = !draft;
    } else {
      $('#publish-result').hidden = true;
      $('#published-url').value = '';
    }

    // The email's image link only exists once the board is public.
    var email = currentEmail();
    var live = publishedLive() && !!email.previewUrl;
    $('#preview-link-row').hidden = !live;
    $('#preview-link').value = live ? email.previewUrl : '';
    $('#preview-link-wait').hidden = live;
    $('#preview-link-wait').textContent = draft
      ? 'The board is only a draft on the website, so there\'s no public link for the email yet. The link appears here once the board is published.'
      : 'Publish first. The link appears here once the board is published.';
    $('#preview-alt').value = N350.previewAltText(state.issue, items);
    $('#email-text').value = email.text;
    renderEmailCard();
  }

  // Publish now, or save as a draft. A live issue can't go back to a draft
  // from here (that is done in WordPress). Sample mode is always a draft.
  function publishMode() {
    return state.publishMode === 'draft' && !publishedLive() ? 'draft' : 'publish';
  }

  function renderPublishMode() {
    var box = $('#publish-mode');
    box.hidden = !!state.demo;
    var mode = publishMode();
    Array.prototype.forEach.call(document.querySelectorAll('input[name="publish-mode"]'), function (r) { r.checked = r.value === mode; });
    $('#publish-mode-draft').disabled = publishedLive();
    $('#publish-mode-live-note').hidden = !publishedLive();
    var btn = $('#publish-btn');
    if (btn.dataset.busy) return;
    btn.textContent = state.demo ? 'Publish to website…'
      : mode === 'draft' ? (state.publishedUrl ? 'Update the draft on the website…' : 'Save as a draft on the website…')
      : (publishedLive() ? 'Update the website…' : 'Publish to website…');
  }

  function onPublishModeChange(e) {
    if (!e.target || e.target.name !== 'publish-mode') return;
    state.publishMode = e.target.value === 'draft' ? 'draft' : 'publish';
    save();
    renderPublishMode();
  }

  function askToPublish() {
    var btn = $('#publish-btn');
    if (btn.getAttribute('aria-disabled') === 'true') {
      if (!btn.dataset.busy) showMessage('error', 'Publishing is turned off until the problems in step 3 are fixed.');
      return;
    }
    if ((!state.demo || samplePublishesForReal()) && !signedIn()) {
      signIn().then(openPublishDialog).catch(function (err) {
        showMessage('error', asUserError(err));
      });
      return;
    }
    openPublishDialog();
  }

  function openPublishDialog() {
    var dialog = $('#confirm-dialog');
    $('#confirm-body').textContent = state.demo
      ? (samplePublishesForReal()
        ? 'This saves the sample board on the 350 website as a private draft called "' + sampleTitle() + '". It won\'t be public: only people signed in to WordPress can see it. Doing it again updates the same draft.'
        : 'This is sample mode, so nothing will actually be published. Continue to see what happens after publishing?')
      : publishMode() === 'draft'
        ? 'This saves "' + (state.issue.title || 'this issue') + '" (' + includedItems().length + ' items) on the 350 website as a draft. It won\'t be public: only people signed in to WordPress can see it. Publish it in WordPress (or here) when it\'s ready.'
        : 'This puts "' + (state.issue.title || 'this issue') + '" (' + includedItems().length + ' items) on the 350 website, public right away. If this issue was published in the last 45 days, this updates it instead of making a second one.';
    $('#confirm-title').textContent = !state.demo && publishMode() === 'draft' ? 'Save as a draft on the website?' : 'Publish to the website?';
    $('#confirm-yes').textContent = !state.demo && publishMode() === 'draft' ? 'Yes, save the draft' : 'Yes, publish';
    dialog.returnValue = '';
    dialog.showModal();
    $('#confirm-yes').focus();
  }

  function onDialogClose() {
    var dialog = $('#confirm-dialog');
    if (dialog.returnValue === 'publish') publish();
    else $('#publish-btn').focus();
  }

  function publish() {
    var btn = $('#publish-btn');
    var fragment = renderBoard(true).fragment;
    if (state.demo && samplePublishesForReal()) {
      publishSampleDraft(btn, fragment);
      return;
    }
    if (state.demo) {
      state.publishedUrl = sampleBoardUrl();
      state.publishedStatus = 'publish';
      save();
      renderShare();
      showMessage('success', 'Sample mode: nothing was sent. In real use, the link to the new post appears below, ready to copy.');
      $('#published-url').focus();
      return;
    }
    if (!signedIn()) {
      showMessage('error', MSG.signInAgain);
      updateSignInUi();
      return;
    }
    setBusy(btn, true, 'Publishing…');
    callScript({
      action: 'publish',
      idToken: credential.idToken,
      slug: state.issue.slug,
      title: state.issue.title,
      html: fragment,
      status: publishMode()
    }).then(function (data) {
      if (typeof data.url !== 'string' || !N350.isHttpUrl(data.url)) throw new UserError(MSG.badShape);
      var draft = isDraft(data.url, data.status);
      state.publishedUrl = data.url;
      state.publishedStatus = draft ? 'draft' : 'publish';
      save();
      renderShare();
      showMessage('success', draft
        ? 'Saved as a draft on the website. It isn\'t public yet, and this link only works while you\'re signed in to WordPress.'
        : 'Published! The board is live on the website. Copy its link below. The picture for the email is being put on the website too, for the email in B.');
      $('#published-url').focus();
      if (!draft) putImageOnWebsite(true);
    }).catch(function (err) {
      showMessage('error', asUserError(err) + ' If it keeps failing, use "Download HTML" and paste the board into WordPress yourself.');
    }).then(function () {
      setBusy(btn, false);
      renderShare();
    });
  }

  // ------------------------------------------------------------------
  // Already published? The builder only learns the address from its own
  // Publish reply. If the issue went up another way (pasted into WordPress,
  // or the reply never arrived), it asks the Apps Script to look for the
  // issue's post (by its address, in the Newsletters category), or takes
  // a pasted link. Runs by itself on entering this step when signed in.
  // ------------------------------------------------------------------
  var checkingSite = false;
  function foundOnSite(url, status, how, quiet) {
    var draft = isDraft(url, status);
    state.publishedUrl = url;
    state.publishedStatus = draft ? 'draft' : 'publish';
    save();
    renderShare();
    // Live, and no picture for the email yet: put it on the website now.
    if (!draft) ensurePicture();
    if (quiet) return;
    showMessage('success', (how === 'pasted' ? 'Using the link you pasted. ' : 'Found this issue on the website. ') +
      (draft ? 'It\'s a draft there, so the email\'s image link waits until it\'s published.'
        : 'Its link is below, and the email in B is being made ready. Publishing again updates the same post.'));
    $('#published-url').focus();
  }

  function checkWebsite(auto) {
    if (state.demo || publishedLive() || !hasData() || checkingSite) return;
    if (!signedIn()) {
      if (!auto) { showMessage('error', MSG.signInAgain); updateSignInUi(); }
      return;
    }
    var btn = $('#check-site-btn');
    checkingSite = true;
    if (!auto) setBusy(btn, true, 'Checking…');
    callScript({ action: 'findIssue', idToken: credential.idToken, slug: state.issue.slug }).then(function (data) {
      if (publishedLive()) return;
      var wasDraft = !!state.publishedUrl;
      if (data.found === true && typeof data.url === 'string' && N350.isHttpUrl(data.url)) {
        var stillDraft = isDraft(data.url, data.status);
        if (stillDraft && wasDraft) {
          foundOnSite(data.url, data.status, 'found', true);
          if (!auto) showMessage('warning', 'The website still has this issue as a draft (' + (data.status || 'draft') + '). In WordPress, open the post and press Publish, then press Check the website again.');
        } else {
          foundOnSite(data.url, data.status, 'found');
        }
      } else if (wasDraft) {
        if (!auto) showMessage('warning', 'Couldn\'t find a published post for "' + state.issue.slug + '" in Newsletters. If it went live under another address or category, paste its link below.');
      } else if (!auto) {
        showMessage('warning', 'This issue isn\'t on the website yet (looked for the address "' + state.issue.slug + '" in Newsletters). If you published it under another address, paste its link below.');
      }
    }).catch(function (err) {
      if (auto) return;
      var msg = asUserError(err);
      if (/wasn.t recognized/i.test(msg)) msg = 'The Apps Script can\'t look up issues yet. Update Wordpress.gs and Api.gs and deploy a new version (see README), or paste the issue\'s link below.';
      showMessage('error', msg);
    }).then(function () {
      checkingSite = false;
      if (!auto) setBusy(btn, false);
    });
  }

  function useManualUrl() {
    var input = $('#manual-url');
    var value = String(input.value || '').trim();
    var host = '';
    try { host = new URL(value).hostname.toLowerCase(); } catch (e) { host = ''; }
    var site = String(CONFIG.EMAIL_DOMAIN || '350seattle.org').toLowerCase();
    if (!N350.isHttpsUrl(value) || N350.containsEmail(value) || !(host === site || host.slice(-(site.length + 1)) === '.' + site)) {
      showMessage('error', 'That isn\'t a link on the 350 website. Paste the issue\'s full address, starting with https://' + site + '/');
      input.focus();
      return;
    }
    input.value = '';
    foundOnSite(value, 'publish', 'pasted');
  }

  // ------------------------------------------------------------------
  // Sample mode: a private draft on the real website.
  // Uses its own address (sample-<slug>) and title, so it can never touch
  // a real issue, and its own request, "publishDraft": an Apps Script
  // that doesn't know it refuses it, so a sample can't go public by
  // accident. Only when sign-in and the Apps Script are set up.
  // ------------------------------------------------------------------
  function samplePublishesForReal() {
    return signInConfigured() && N350.isHttpsUrl(String(CONFIG.APPS_SCRIPT_URL || '').trim());
  }

  function sampleSlug() {
    var slug = N350.slugify(state.issue && state.issue.slug) || 'newsletter';
    return ('sample-' + slug).slice(0, 80).replace(/-+$/, '');
  }

  function sampleTitle() {
    var t = String((state.issue && state.issue.title) || 'newsletter').replace(/\s*\(sample\)\s*/i, ' ').trim();
    return 'Sample (not public): ' + t;
  }

  function publishSampleDraft(btn, fragment) {
    if (!signedIn()) {
      showMessage('error', MSG.signInAgain);
      updateSignInUi();
      return;
    }
    setBusy(btn, true, 'Saving the draft…');
    callScript({
      action: 'publishDraft',
      idToken: credential.idToken,
      slug: sampleSlug(),
      title: sampleTitle(),
      html: fragment
    }).then(function (data) {
      if (typeof data.url !== 'string' || !N350.isHttpUrl(data.url)) throw new UserError(MSG.badShape);
      state.publishedUrl = data.url;
      state.publishedStatus = 'draft';
      save();
      renderShare();
      if (!isDraft(data.url, data.status)) {
        showMessage('error', 'The website saved the sample but says it is public, not a draft. In WordPress, find "' + sampleTitle() + '" under Posts and switch it to Draft, then update the Apps Script (see README, "Sample drafts").');
      } else {
        showMessage('success', 'Saved the sample as a private draft on the website, called "' + sampleTitle() + '". Only people signed in to WordPress can open the link below. Delete it in WordPress (Posts) when you\'re done.');
      }
      $('#published-url').focus();
    }).catch(function (err) {
      var msg = asUserError(err);
      if (/wasn.t recognized/i.test(msg)) {
        msg = 'The newsletter sheet\'s Apps Script doesn\'t know how to save sample drafts yet, so nothing was sent to the website. It needs a small addition (see README, "Sample drafts").';
      }
      showMessage('error', msg);
    }).then(function () {
      setBusy(btn, false);
      renderShare();
    });
  }

  // Sample mode only: a made-up address shaped like a real post's,
  // with the issue date in it.
  function sampleBoardUrl() {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(state.issue.date || ''));
    var d = m ? m[1] + '/' + m[2] + '/' + m[3] : new Date().toISOString().slice(0, 10).replace(/-/g, '/');
    return 'https://example.org/' + d + '/' + (N350.slugify(state.issue.slug) || 'newsletter') + '/';
  }

  // File names: "dec-26-newsletter.html", or "newsletter-<slug>.html"
  // when the slug doesn't already say newsletter.
  function fileSlug() {
    var slug = N350.slugify(state.issue && state.issue.slug) || 'newsletter';
    return /(^|-)newsletter(-|$)/.test(slug) ? slug : 'newsletter-' + slug;
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: name });
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function downloadHtml() {
    var fragment = renderBoard(true).fragment;
    var name = fileSlug() + '.html';
    downloadBlob(new Blob([fragment], { type: 'text/html;charset=utf-8' }), name);
    $('#html-status').textContent = 'Downloaded ' + name + '.';
  }

  function waitForImages(root) {
    return Promise.all($all('img', root).map(function (img) {
      if (img.complete && img.naturalWidth) return Promise.resolve();
      return new Promise(function (resolve) {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        window.setTimeout(resolve, 8000);
      });
    }));
  }

  // Makes the picture of the news board tiles (PNG_WIDTH wide, at
  // PNG_RATIO). kind 'png' for the download in B, 'jpeg' for the website
  // (much smaller, so it can be sent to the Media Library).
  // Resolves { dataUrl, width, height, external }.
  var capturing = false;
  function captureBoard(kind) {
    if (!window.htmlToImage) return Promise.reject(new UserError('The image tool didn\'t load. Refresh the page and try again.'));
    if (capturing) return Promise.reject(new UserError('The picture is already being made. Wait a moment and try again.'));
    capturing = true;
    var stage = $('#png-stage');
    stage.setAttribute('inert', '');
    stage.innerHTML = renderBoard(false).fragment.replace(/ loading="lazy"/g, '');
    var board = stage.querySelector('.n350-board');
    // The image is only the news board itself: the rounded panel of tiles.
    // No masthead, date, "News Board" heading or "In summary…".
    $all('.n350-masthead, .n350-heading, .n350-recap', board).forEach(function (n) { n.style.display = 'none'; });
    board.style.width = PNG_WIDTH + 'px';
    board.style.maxWidth = PNG_WIDTH + 'px';
    board.style.padding = '0';
    // Capture a plain white wrapper around the panel: the image tool paints
    // its background colour onto the captured element, which would hide the
    // panel's own Foggy background. White then only shows past the panel's
    // rounded corners.
    var panel = board.querySelector('.n350-grid');
    var grid = document.createElement('div');
    grid.style.background = '#FFFFFF';
    grid.style.width = PNG_WIDTH + 'px';
    panel.parentNode.insertBefore(grid, panel);
    grid.appendChild(panel);
    var external = $all('img', board).some(function (img) {
      return new URL(img.src).origin !== window.location.origin;
    });

    return Promise.resolve(document.fonts ? document.fonts.ready : null).then(function () {
      return waitForImages(grid);
    }).then(function () {
      // A whole number of pixels tall, so the picture ends exactly on the
      // panel's border (a fraction would leave a thin white line under it).
      panel.style.boxSizing = 'border-box';
      panel.style.height = Math.ceil(panel.getBoundingClientRect().height) + 'px';
      var opts = {
        width: PNG_WIDTH,
        height: Math.ceil(grid.getBoundingClientRect().height),
        pixelRatio: PNG_RATIO,
        backgroundColor: '#FFFFFF',
        cacheBust: false,
        imagePlaceholder: PLACEHOLDER_IMG
      };
      if (kind === 'jpeg') {
        opts.quality = 0.88;
        return window.htmlToImage.toJpeg(grid, opts);
      }
      return window.htmlToImage.toPng(grid, opts);
    }).then(function (dataUrl) {
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () { resolve({ dataUrl: dataUrl, width: img.naturalWidth, height: img.naturalHeight, external: external }); };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }).then(function (pic) {
      if (pic.width !== PNG_WIDTH * PNG_RATIO) throw new Error('size');
      return pic;
    }).then(function (pic) {
      stage.textContent = '';
      stage.removeAttribute('inert');
      capturing = false;
      return pic;
    }, function (err) {
      stage.textContent = '';
      stage.removeAttribute('inert');
      capturing = false;
      throw err;
    });
  }

  var EXTERNAL_NOTE = ' If any photo shows as a plain blue box, that website doesn\'t allow its pictures to be copied; the published board still shows it.';

  function makePng() {
    var btn = $('#png-btn');
    var status = $('#png-status');
    if (btn.dataset.busy) return;
    setBusy(btn, true, 'Making the image…');
    status.textContent = 'Making the image…';
    captureBoard('png').then(function (png) {
      return fetch(png.dataUrl).then(function (r) { return r.blob(); }).then(function (blob) {
        var name = fileSlug() + '-preview.png';
        downloadBlob(blob, name);
        status.textContent = 'Downloaded ' + name + ' (' + png.width + ' × ' + png.height + ' pixels).' + (png.external ? EXTERNAL_NOTE : '');
      });
    }).catch(function (err) {
      status.textContent = err instanceof UserError ? err.message
        : 'The image couldn\'t be made. Try again, or take a screenshot of the preview in step 3 instead.';
    }).then(function () {
      setBusy(btn, false);
    });
  }

  // Puts the news board picture in the website's Media Library and fills in
  // the email's picture address with it (step E), so nobody has to upload
  // it by hand. Runs by itself after publishing live, or from the button.
  var MAX_UPLOAD_CHARS = 2600000; // the same limit as Wordpress.gs
  function putImageOnWebsite(auto) {
    var btn = $('#email-image-upload');
    var status = $('#email-image-status');
    if (btn.dataset.busy || state.demo || !hasData()) return Promise.resolve();
    if (!signedIn()) {
      if (!auto) { showMessage('error', MSG.signInAgain); updateSignInUi(); }
      return Promise.resolve();
    }
    setBusy(btn, true, 'Putting the picture on the website…');
    status.textContent = 'Making the picture and putting it on the website…';
    return captureBoard('jpeg').then(function (pic) {
      var data = pic.dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      if (data === pic.dataUrl) throw new UserError('The picture couldn\'t be made. Try again.');
      if (data.length > MAX_UPLOAD_CHARS) {
        throw new UserError('The picture is too large to send to the website. Download it under "Doing it by hand", upload it to EveryAction, then paste its address under "The news board picture" in B.');
      }
      return callScript({
        action: 'uploadBoardImage',
        idToken: credential.idToken,
        slug: state.issue.slug,
        title: state.issue.title,
        alt: N350.previewAltText(state.issue, includedItems()),
        type: 'image/jpeg',
        image: data
      }).then(function (reply) {
        if (typeof reply.url !== 'string' || !N350.isHttpsUrl(reply.url) || N350.containsEmail(reply.url)) throw new UserError(MSG.badShape);
        state.emailImageUrl = reply.url;
        save();
        $('#email-image-url').value = reply.url;
        renderEmailCard();
        status.textContent = 'The picture is on the website and its address is filled in below.' + (pic.external ? EXTERNAL_NOTE : '');
      });
    }).catch(function (err) {
      // Shown where the picture is, as well as at the top.
      var why = asUserError(err);
      // An older backend doesn't know this request yet.
      if (/wasn't recognized/.test(why)) why = 'The Apps Script doesn\'t know how to do this yet. Whoever looks after it should paste in the latest Api.gs and Wordpress.gs and deploy a New version.';
      status.textContent = 'The picture couldn\'t be put on the website: ' + why;
      $('#email-picture').open = true;
      showMessage('error', why + ' Try "Put the picture on the website" again (under "The news board picture" in B), or download the picture under "Doing it by hand", upload it to EveryAction and paste its address.');
    }).then(function () {
      setBusy(btn, false);
    });
  }

  function copyRich(html, text) {
    if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
      return navigator.clipboard.write([new window.ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' })
      })]).catch(function () { return copyRichFallback(html); });
    }
    return copyRichFallback(html);
  }

  function copyRichFallback(html) {
    return new Promise(function (resolve, reject) {
      var holder = el('div', { contenteditable: 'true', 'aria-hidden': 'true' });
      holder.style.position = 'fixed';
      holder.style.left = '-10000px';
      holder.innerHTML = html; // our own escaped output from buildEmail
      document.body.appendChild(holder);
      var range = document.createRange();
      range.selectNodeContents(holder);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      sel.removeAllRanges();
      holder.remove();
      if (ok) resolve(); else reject(new Error('copy'));
    });
  }

  function copyPlain(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return copyPlainFallback(text); });
    }
    return copyPlainFallback(text);
  }

  function copyPlainFallback(text) {
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { 'aria-hidden': 'true' });
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-10000px';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) resolve(); else reject(new Error('copy'));
    });
  }

  // ------------------------------------------------------------------
  // E. The whole email for EveryAction
  // ------------------------------------------------------------------
  // A saved picture address that is really a page (pasted before the
  // builder checked for that) is dropped, so the email never shows a
  // broken picture.
  function dropBadPicture() {
    if (state.emailImageUrl && imageAddressProblem(state.emailImageUrl)) {
      state.emailImageUrl = '';
      var input = $('#email-image-url');
      if (input && document.activeElement !== input) input.value = '';
      save();
    }
  }

  // Live on the website but no picture for the email yet: put it there.
  function ensurePicture() {
    dropBadPicture();
    if (publishedLive() && !state.emailImageUrl && !state.demo) putImageOnWebsite(true);
  }

  function currentEmailHtml() {
    dropBadPicture();
    var items = includedItems();
    return N350.buildEmailHtml(currentIssue(), items, {
      boardUrl: publishedLive() ? state.publishedUrl : null,
      imageUrl: state.emailImageUrl,
      imageAlt: N350.previewAltText(state.issue, items),
      footer: CONFIG.EVERYACTION_FOOTER || {}
    });
  }

  // The picture's own address is needed here. A web page (such as the board
  // link from B, which is where the picture should lead) shows as a broken
  // image in EveryAction, so say so instead of building the email.
  var IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp)$/i;
  function imageAddressProblem(value) {
    var u;
    try { u = new URL(value); } catch (e) { return ''; }
    var path = u.pathname.replace(/\/+$/, '');
    if (state.publishedUrl) {
      var b;
      try { b = new URL(state.publishedUrl); } catch (e) { b = null; }
      if (b && b.host === u.host && b.pathname.replace(/\/+$/, '') === path) {
        return 'That\'s the link to the newsletter page (where the picture leads), not the picture. ' +
          'Press "Put the picture on the website", or paste the address of the picture itself.';
      }
    }
    if (/(^|\.)350seattle\.org$/i.test(u.host) && !IMAGE_EXT_RE.test(path)) {
      return 'That\'s a page on the website, not a picture. Paste the address of the picture itself: it usually ends in .png or .jpg.';
    }
    return '';
  }

  // Loads the email's picture once in this browser. If it can't load here,
  // say so beside the picture, with a link to open it directly, so a
  // blocked or missing picture is never a silent broken icon.
  var probed = '';
  function probePicture(url) {
    var box = $('#email-image-check');
    if (!url) { probed = ''; box.hidden = true; box.textContent = ''; return; }
    if (url === probed) return;
    probed = url;
    box.hidden = true;
    var img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = function () {
      if (probed !== url) return;
      box.hidden = true;
      box.textContent = '';
    };
    img.onerror = function () {
      if (probed !== url) return;
      box.textContent = '';
      box.appendChild(document.createTextNode('This browser couldn\'t load the picture, so the preview shows a broken image. '));
      box.appendChild(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the picture in a new tab' }));
      box.appendChild(document.createTextNode('. If it opens there, a browser extension (such as an ad blocker) or the website\'s security settings are stopping it here; try turning the extension off for this site. If it doesn\'t open, press "Put the picture on the website" again.'));
      box.hidden = false;
      $('#email-picture').open = true;
    };
    img.src = url;
  }

  var lastPreview = null;
  function renderEmailCard() {
    var input = $('#email-image-url');
    if (document.activeElement !== input) input.value = state.emailImageUrl || '';
    var result = currentEmailHtml();
    var wait = $('#email-html-wait');
    var reason = '';
    if (result.missing.indexOf('boardUrl') !== -1) {
      reason = state.publishedUrl && state.publishedStatus === 'draft'
        ? 'The board is only a draft on the website, so the email can\'t link to it yet. Publish it in WordPress, then press Check the website in A.'
        : 'Publish first. The email can be made once the board is published, because the image and button link to it.';
    } else if (result.missing.indexOf('imageUrl') !== -1) {
      var problem = input.value.trim() ? imageAddressProblem(N350.driveImageUrl(input.value.trim())) : '';
      reason = problem || (input.value.trim()
        ? 'That image address doesn\'t look right. It must be a full web address starting with https://.'
        : 'The email needs the news board picture. Press "Put the picture on the website" under "The news board picture" below.');
    }
    wait.textContent = reason;
    wait.hidden = !reason;
    // A picture problem: show the picture controls.
    if (result.missing.indexOf('boardUrl') === -1 && result.missing.indexOf('imageUrl') !== -1) $('#email-picture').open = true;
    ['#email-html-copy', '#email-html-download'].forEach(function (sel) {
      if (reason) $(sel).setAttribute('aria-disabled', 'true');
      else $(sel).removeAttribute('aria-disabled');
    });
    probePicture(result.missing.indexOf('imageUrl') === -1 ? state.emailImageUrl : '');
    if (result.html !== lastPreview) {
      lastPreview = result.html;
      $('#email-preview').setAttribute('srcdoc', result.html);
    }
  }

  function onEmailImageInput() {
    // A Google Drive share link becomes the picture's direct address.
    var value = N350.driveImageUrl($('#email-image-url').value.trim());
    state.emailImageUrl = N350.isHttpsUrl(value) && !N350.containsEmail(value) && !imageAddressProblem(value) ? value : '';
    save();
    renderEmailCard();
  }

  function emailHtmlReady(statusSel) {
    var result = currentEmailHtml();
    if (result.missing.length) {
      $(statusSel).textContent = $('#email-html-wait').textContent;
      return null;
    }
    return result.html;
  }

  function copyEmailHtml() {
    var html = emailHtmlReady('#email-html-status');
    if (!html) return;
    copyPlain(html).then(function () {
      $('#email-html-status').textContent = 'Copied. In EveryAction, open the email\'s HTML (code) editor, select everything in it, and paste.';
    }).catch(function () {
      $('#email-html-status').textContent = 'Your browser blocked copying. Use "Download email HTML" instead and open the file in a text editor.';
    });
  }

  function downloadEmailHtml() {
    var html = emailHtmlReady('#email-html-status');
    if (!html) return;
    var name = fileSlug() + '-email.html';
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), name);
    $('#email-html-status').textContent = 'Downloaded ' + name + '.';
  }

  function copyEmail() {
    var email = currentEmail();
    var status = $('#email-status');
    var btn = $('#email-btn');
    copyRich(email.html, email.text).then(function () {
      status.textContent = 'Copied! Paste it into the EveryAction email. Links keep their formatting.';
    }).catch(function () {
      status.textContent = 'Your browser blocked copying. Select the text in the box below and copy it yourself (Ctrl+C or Cmd+C).';
      $('#email-text').focus();
      $('#email-text').select();
    }).then(function () { btn.focus(); });
  }

  function onCopyField(event) {
    var btn = event.target.closest('[data-copy]');
    if (!btn) return;
    var field = document.getElementById(btn.getAttribute('data-copy'));
    if (!field || !field.value) return;
    var original = btn.dataset.original || btn.textContent;
    btn.dataset.original = original;
    copyPlain(field.value).then(function () {
      btn.textContent = 'Copied!';
      announce('Copied to the clipboard.');
    }).catch(function () {
      btn.textContent = 'Select and copy';
      field.focus();
      field.select();
    }).then(function () {
      window.setTimeout(function () { btn.textContent = original; }, 2500);
    });
  }

  // ------------------------------------------------------------------
  // Steps
  // ------------------------------------------------------------------
  function renderSteps() {
    $all('.nb-step').forEach(function (btn) {
      var n = Number(btn.getAttribute('data-step'));
      var reachable = n <= 2 || hasData();
      if (n === state.step) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
      if (reachable) btn.removeAttribute('aria-disabled');
      else btn.setAttribute('aria-disabled', 'true');
      btn.classList.toggle('is-done', n < state.step);
    });
    $('#sample-badge').hidden = !state.demo;
  }

  function goTo(n, opts) {
    opts = opts || {};
    if (n > 2 && !hasData()) n = 1;
    state.step = n;
    state.maxStep = Math.max(state.maxStep, n);
    save();
    $all('.nb-step-panel').forEach(function (p) {
      p.hidden = Number(p.getAttribute('data-step')) !== n;
    });
    if (n !== 2) lockPageScroll(false);
    if (n === 1) updateSignInUi();
    if (n === 2) { updateSignInUi(); loadSheetFrame(); }
    if (n === 3) { fillRecap(); renderArrangeList(); renderPreview('#preview-arrange', false); }
    if (n === 4) renderCheck();
    if (n === 5) { renderShare(); checkWebsite(true); ensurePicture(); }
    renderSteps();
    $('.nb-steps-nav').hidden = currentView !== 'steps' || n === 1;
    if (currentView !== 'steps') {
      // Loading in the background while Setup or Home is showing: keep it.
      $all('.nb-step-panel').forEach(function (p) { p.hidden = true; });
      return;
    }
    if (opts.focus !== false) {
      var h = $('#step-' + n + '-title');
      if (h) h.focus();
      window.scrollTo(0, 0);
    }
  }

  // ------------------------------------------------------------------
  // The newsletter Google Sheet, shown in step 2. The builder never
  // reads it: Google shows it inside the frame only to people the Sheet
  // is shared with.
  // ------------------------------------------------------------------
  var SHEET_PLACEHOLDER = {
    missing: 'Once the newsletter Sheet is set up, add its address to config.js (SHEET_URL) and it will show here, so you can review and approve blurbs without leaving the builder.',
    published: 'The Sheet address in config.js is a "Publish to web" link, which makes the whole Sheet public, including submitters\' email addresses. Use the Sheet\'s normal address instead, and in Google Sheets choose File → Share → Publish to web → Stop publishing.',
    'not-a-sheet': 'The Sheet address in config.js doesn\'t look like a Google Sheets link. It should start with https://docs.google.com/spreadsheets/d/'
  };

  // Three modes: 'placeholder' (no Sheet address yet), 'locked' (signed
  // out: no frame and no link to the Sheet anywhere on the page) and
  // 'frame' (signed in). Only rebuilt when the mode changes, so the Sheet
  // doesn't reload while you work in it.
  var sheetMode = null;

  function renderSheetPanel() {
    var links = N350.sheetLinks(CONFIG.SHEET_URL);
    var mode = !links.ok ? 'placeholder' : (signedIn() ? 'frame' : 'locked');
    if (mode === sheetMode) return;
    sheetMode = mode;
    lockPageScroll(false); // the frame is being replaced or removed
    var body = $('#sheet-body');
    var link = $('#sheet-link');
    var hadFocus = body.contains(document.activeElement);
    body.textContent = '';
    if (mode === 'locked') {
      body.appendChild(el('div', { className: 'nb-sheet-placeholder', id: 'sheet-locked' }, [
        el('div', {}, [
          el('p', { className: 'nb-h3', text: 'Sign in to see the Sheet' }),
          el('p', { text: signInConfigured()
            ? 'The newsletter Sheet is only shown to volunteers signed in with their 350 email.'
            : 'The newsletter Sheet is only shown to signed-in volunteers, and signing in isn\'t set up yet (see README).' }),
          signInConfigured()
            ? el('button', { type: 'button', className: 'nb-btn', id: 'sheet-signin-btn', text: 'Sign in with your 350 email' })
            : null
        ])
      ]));
      link.href = '#step-2';
      link.textContent = 'Google Sheet (step 1)';
      link.removeAttribute('target');
      link.removeAttribute('rel');
    } else if (mode === 'frame') {
      body.appendChild(el('iframe', {
        className: 'nb-sheet-frame',
        id: 'sheet-frame',
        title: 'The newsletter Google Sheet',
        'data-src': links.embedUrl,
        referrerpolicy: 'no-referrer',
        allow: 'clipboard-read; clipboard-write'
      }));
      body.appendChild(el('p', { className: 'nb-help' }, [
        'Sheet not showing, or asking you to sign in? ',
        el('a', { href: links.openUrl, target: '_blank', rel: 'noopener noreferrer' }, [
          'Open the Google Sheet in a new tab',
          el('span', { className: 'nb-sr', text: ' (opens in a new tab)' })
        ]),
        '. Some browsers block Google sign-in inside other websites.'
      ]));
      link.href = links.openUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Google Sheet';
      link.appendChild(el('span', { className: 'nb-sr', text: ' (opens in a new tab)' }));
    } else {
      body.appendChild(el('div', { className: 'nb-sheet-placeholder', id: 'sheet-placeholder' }, [
        el('div', {}, [
          el('p', { className: 'nb-h3', text: 'The Google Sheet will appear here' }),
          el('p', { text: SHEET_PLACEHOLDER[links.reason] || SHEET_PLACEHOLDER.missing })
        ])
      ]));
      link.href = '#step-2';
      link.textContent = 'Google Sheet (step 1)';
      link.removeAttribute('target');
      link.removeAttribute('rel');
    }
    loadSheetFrame();
    if (hadFocus) $('#step-2-title').focus();
  }

  // ------------------------------------------------------------------
  // Scrolling over the Sheet scrolls the Sheet, not the page.
  // When Google's Sheet doesn't use a wheel turn (at its edges, or while
  // it loads), the browser passes it on to the page. The page can't
  // reach inside Google's frame, but it does see the pointer arrive on
  // and leave the frame, so it pauses its own scrolling in between.
  // Mouse and pen only; touch scrolling is unchanged.
  // ------------------------------------------------------------------
  var pageScrollLocked = false;

  function lockPageScroll(lock) {
    if (lock === pageScrollLocked) return;
    pageScrollLocked = lock;
    document.documentElement.classList.toggle('nb-scroll-locked', lock);
  }

  function isSheetFrame(node) {
    return !!node && node.id === 'sheet-frame';
  }

  function wireSheetScrollLock() {
    var body = $('#sheet-body');
    body.addEventListener('pointerover', function (event) {
      if (event.pointerType !== 'touch' && isSheetFrame(event.target)) lockPageScroll(true);
    });
    body.addEventListener('pointerout', function (event) {
      if (isSheetFrame(event.target)) lockPageScroll(false);
    });
    // Any pointer movement or wheel the page itself receives means the
    // pointer is not over the Sheet (those go to Google's frame).
    document.addEventListener('pointermove', function (event) {
      if (pageScrollLocked && !isSheetFrame(event.target)) lockPageScroll(false);
    }, { passive: true });
    document.addEventListener('wheel', function (event) {
      if (pageScrollLocked && !isSheetFrame(event.target)) lockPageScroll(false);
    }, { passive: true });
  }

  function onSheetSignIn(event) {
    if (!event.target.closest('#sheet-signin-btn')) return;
    signIn().then(function () {
      announce('Signed in. The Sheet is now showing.');
      $('#step-2-title').focus();
    }).catch(function (err) {
      showMessage('error', asUserError(err));
    });
  }

  // The frame only loads once step 2 is showing, and only when signed in.
  function loadSheetFrame() {
    var frame = $('#sheet-frame');
    if (frame && !frame.getAttribute('src') && !$('#step-2').hidden && signedIn()) {
      frame.setAttribute('src', frame.getAttribute('data-src'));
    }
  }

  function onSheetLink(event) {
    var link = event.currentTarget;
    if (link.getAttribute('href') !== '#step-2') return; // real Sheet link: opens a new tab
    event.preventDefault();
    goTo(2);
  }

  function renderAll() {
    renderSteps();
    if (!hasData()) return;
    renderArrangeList();
    renderPreview('#preview-arrange', false);
    if (state.maxStep >= 4) renderCheck();
    if (state.maxStep >= 5) renderShare();
  }

  function startOver() {
    if (hasData() && !window.confirm('Start over? This clears the current arrangement in this tab. Nothing on the website changes.')) return;
    try { sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
    credential = null;
    state = emptyState();
    $('#week-summary').value = '';
    ['#preview-arrange', '#preview-final'].forEach(function (s) {
      var host = $(s);
      if (host.shadowRoot) host.shadowRoot.innerHTML = '';
    });
    clearMessages();
    if (window.location.search || window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    if (homePage) homePage.reset();
    if (currentView !== 'steps') showStepsView(false);
    goTo(1);
  }

  function onDemoLink(event) {
    event.preventDefault();
    if (hasData() && !state.demo && !window.confirm('Replace the blurbs you loaded with the sample data?')) return;
    window.history.replaceState(null, '', '?demo=1');
    loadSample();
  }

  // ------------------------------------------------------------------
  // Start up
  // ------------------------------------------------------------------
  // ------------------------------------------------------------------
  // Who you are, and the Setup and reminders page
  // ------------------------------------------------------------------
  function isDemoMode() {
    return state.demo || /(?:^|[?&])demo=1(?:&|$)/.test(window.location.search);
  }

  function readYou(v) {
    return v && typeof v === 'object'
      ? { email: typeof v.email === 'string' ? v.email : '', isAdmin: v.isAdmin === true }
      : { email: '', isAdmin: false };
  }

  function currentYou() {
    return you;
  }

  // Asks the Apps Script who is signed in and whether they're an admin.
  // An older script that doesn't know "me" means: not an admin.
  function refreshMe() {
    if (!signedIn()) { you = null; updateAdminUi(); return Promise.resolve(null); }
    if (mePromise) return mePromise;
    mePromise = callScript({ action: 'me', idToken: credential.idToken }).then(function (d) {
      you = readYou(d.you);
    }, function () {
      you = { email: '', isAdmin: false };
    }).then(function () {
      mePromise = null;
      updateAdminUi();
      return you;
    });
    return mePromise;
  }

  // Anyone signed in with a 350 email can use Setup. It always talks to the
  // real Sheet. The Apps Script can still refuse an action; the page then says so.
  function updateAdminUi() {
    var admin = signedIn();
    $('#setup-link').hidden = !admin || currentView === 'setup';
    $('#steps-link').hidden = currentView !== 'setup';
    $('#home-link').hidden = !admin || currentView === 'home';
  }

  // Setup and reminder actions: always the real Apps Script.
  function callAdmin(action, payload) {
    if (!signedIn()) return Promise.reject(new UserError(MSG.signInAgain, { reauth: true }));
    var body = Object.assign({}, payload || {});
    body.action = action;
    body.idToken = credential.idToken;
    return callScript(body);
  }

  // A confirmation dialog. Resolves true (confirm) or false (cancel, Esc).
  // Focus stays inside while it's open and goes back where it was after.
  var pendingAsk = null;
  function openConfirm(opts) {
    var dialog = $('#ask-dialog');
    if (dialog.open) return Promise.resolve(false);
    $('#ask-title').textContent = opts.title || 'Are you sure?';
    var body = $('#ask-body');
    body.textContent = '';
    (Array.isArray(opts.body) ? opts.body : [el('p', { text: String(opts.body || '') })]).forEach(function (n) { body.appendChild(n); });
    var yes = $('#ask-confirm');
    yes.textContent = opts.confirmText || 'OK';
    yes.disabled = !!opts.confirmDisabled;
    return new Promise(function (resolve) {
      pendingAsk = { resolve: resolve, returnFocus: opts.returnFocus || document.activeElement };
      dialog.returnValue = '';
      dialog.showModal();
      (yes.disabled ? $('#ask-cancel') : yes).focus();
    });
  }

  function onAskClose() {
    var p = pendingAsk;
    pendingAsk = null;
    if (!p) return;
    var target = p.returnFocus;
    if (target && target.id && !document.body.contains(target)) target = document.getElementById(target.id);
    if (target && document.body.contains(target)) target.focus();
    p.resolve($('#ask-dialog').returnValue === 'yes');
  }

  // #home: the home page; #setup (or #setup-reminders): Setup; anything
  // else: the builder steps, where "step 1" is the sign-in page.
  function routeFromHash() {
    var h = window.location.hash;
    if (h === '#home') return 'home';
    return h === '#setup' || h === '#setup-reminders' ? 'setup' : 'steps';
  }

  function hideViews() {
    $('.nb-steps-nav').hidden = true;
    $all('.nb-step-panel').forEach(function (p) { p.hidden = true; });
    $('#setup-page').hidden = true;
    $('#home-page').hidden = true;
  }

  function showSetupView() {
    currentView = 'setup';
    hideViews();
    $('#setup-page').hidden = false;
    updateAdminUi();
    setupPage.enter(window.location.hash === '#setup-reminders' ? 'sec-reminders' : '');
    $('#setup-title').focus();
    window.scrollTo(0, 0);
  }

  // The home page needs a sign-in; without one, the sign-in page shows
  // instead, and signing in there comes back here.
  function showHomeView() {
    if (!signedIn()) { showSignInPage(); return; }
    currentView = 'home';
    hideViews();
    $('#home-page').hidden = false;
    updateAdminUi();
    homePage.enter();
    $('#home-title').focus();
    window.scrollTo(0, 0);
  }

  function showSignInPage() {
    currentView = 'steps';
    hideViews();
    updateAdminUi();
    goTo(1);
  }

  function goHome() {
    if (window.location.hash === '#home') showHomeView();
    else window.location.hash = '#home';
  }

  function showStepsView(focus) {
    currentView = 'steps';
    hideViews();
    updateAdminUi();
    goTo(state.step, { focus: focus !== false });
  }

  function applyRoute(focus) {
    var view = routeFromHash();
    if (view === 'setup') showSetupView();
    else if (view === 'home') showHomeView();
    else showStepsView(focus);
  }

  // Home page buttons.
  function issueInProgress() {
    if (!hasData()) return '';
    return state.demo ? 'the sample issue' : ((state.issue && state.issue.title) || 'this issue');
  }

  function continueIssue() {
    if (state.step < 2) { state.step = 2; save(); }
    if (window.location.hash === '#steps') showStepsView();
    else window.location.hash = '#steps';
  }

  // "Open <issue>" on the home page: the issue Setup is collecting for.
  // If it's already open in this tab, carry on; otherwise start it fresh
  // and load its updates from the Sheet.
  function openCurrentIssue(title) {
    var open = hasData() && !state.demo && state.issue && state.issue.title;
    if (open && title && String(state.issue.title).trim() === String(title).trim()) {
      continueIssue();
      return;
    }
    newIssue({ load: true, returnFocus: $('#home-open-current') });
  }

  function newIssue(opts) {
    opts = opts || {};
    var btn = opts.returnFocus || $('#home-new-issue');
    var go = hasData() ? openConfirm({
      title: 'Create a new issue?',
      body: [el('p', { text: 'This clears ' + issueInProgress() + ' from this tab. Anything already published stays on the website, and the blurbs stay in the Sheet.' })],
      confirmText: 'Create a new issue',
      returnFocus: btn
    }) : Promise.resolve(true);
    go.then(function (ok) {
      if (!ok) return;
      try { sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
      state = emptyState();
      state.step = 2;
      $('#week-summary').value = '';
      ['#preview-arrange', '#preview-final'].forEach(function (s) {
        var host = $(s);
        if (host.shadowRoot) host.shadowRoot.innerHTML = '';
      });
      clearMessages();
      if (window.location.search) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      continueIssue();
      if (opts.load) loadFromSheet();
    });
  }

  function onHashChange() {
    if (ignoreHash) { ignoreHash = false; return; }
    var view = routeFromHash();
    if (view === currentView && view !== 'setup') return;
    if (currentView === 'setup' && view !== 'setup' && setupPage.isDirty() &&
        !window.confirm('You have unsaved changes on the Setup page. Leave without saving them?')) {
      ignoreHash = true;
      window.location.hash = '#setup';
      return;
    }
    applyRoute();
  }

  function onBeforeUnload(event) {
    if (setupPage && setupPage.isDirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  // Step 5, part F: after the EveryAction email goes out.
  function markSentClick() {
    var btn = $('#mark-sent-btn');
    var status = $('#mark-sent-status');
    if (btn.dataset.busy) return;
    if (!hasData()) { status.textContent = 'Load this issue\'s blurbs first.'; return; }
    var items = includedItems().map(function (i) { return { id: i.id, headline: i.headline }; });
    if (!items.length) { status.textContent = 'No blurbs are included, so there\'s nothing to mark.'; return; }
    // Signing in must start straight from the click.
    var ready = isDemoMode() || signedIn() ? Promise.resolve() : signIn();
    ready.then(function () {
      return openConfirm({
        title: 'Mark ' + items.length + ' blurb' + (items.length === 1 ? '' : 's') + ' as sent?',
        body: [el('p', { text: 'Do this after the EveryAction email has gone out.' }),
          el('p', { text: 'These blurbs won\'t appear in the next issue. They stay in the Sheet.' })],
        confirmText: 'Mark ' + items.length + ' as sent',
        returnFocus: btn
      });
    }).then(function (ok) {
      if (!ok) { status.textContent = 'Nothing was changed.'; return; }
      setBusy(btn, true, 'Marking…');
      status.textContent = 'Marking…';
      if (isDemoMode()) {
        status.textContent = 'Sample mode: these blurbs aren\'t in the Sheet, so nothing was changed.';
        return;
      }
      return callAdmin('markSent', { items: items }).then(function (r) {
        var marked = Number(r.marked) || 0;
        var skipped = Number(r.skipped) || 0;
        status.textContent = 'Marked ' + marked + ' blurb' + (marked === 1 ? '' : 's') + ' as sent.' +
          (skipped ? ' ' + skipped + ' couldn\'t be matched in the Sheet.' : '');
      }, function (err) {
        status.textContent = asUserError(err);
      }).then(function () { setBusy(btn, false); });
    }).catch(function (err) {
      status.textContent = asUserError(err);
    });
  }

  function wire() {
    $('#load-btn').addEventListener('click', loadFromSheet);
    $('#signin-btn').addEventListener('click', onSignInClick);
    $('#signout-btn').addEventListener('click', signOut);
    $('#sheet-link').addEventListener('click', onSheetLink);
    $('#sheet-body').addEventListener('click', onSheetSignIn);
    wireSheetScrollLock();
    listenForSignIn();
    renderSheetPanel();
    updateSignInUi();
    $('#demo-link').addEventListener('click', onDemoLink);
    $('#start-over').addEventListener('click', startOver);
    $all('.nb-step').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-disabled') === 'true') return;
        goTo(Number(btn.getAttribute('data-step')));
      });
    });
    $all('[data-goto]').forEach(function (btn) {
      btn.addEventListener('click', function () { goTo(Number(btn.getAttribute('data-goto'))); });
    });
    $('#arrange-list').addEventListener('click', onArrangeClick);
    $('#arrange-list').addEventListener('change', onArrangeChange);
    $('#publish-btn').addEventListener('click', askToPublish);
    $('#check-site-btn').addEventListener('click', function () { checkWebsite(false); });
    $('#publish-mode').addEventListener('change', onPublishModeChange);
    // Back from publishing in WordPress (another tab)? Look again.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.step === 5 && !publishedLive()) checkWebsite(true);
    });
    $('#manual-url-btn').addEventListener('click', useManualUrl);
    $('#manual-url').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); useManualUrl(); } });
    $('#confirm-dialog').addEventListener('close', onDialogClose);
    $('#png-btn').addEventListener('click', makePng);
    $('#email-btn').addEventListener('click', copyEmail);
    $('#html-btn').addEventListener('click', downloadHtml);
    $('#email-image-url').addEventListener('input', onEmailImageInput);
    $('#email-image-upload').addEventListener('click', function () { putImageOnWebsite(false); });
    $('#email-html-copy').addEventListener('click', copyEmailHtml);
    $('#email-html-download').addEventListener('click', downloadEmailHtml);
    $('#week-summary').addEventListener('input', onRecapInput);
    $('#week-summary').addEventListener('change', onRecapChange);
    document.addEventListener('click', onCopyField);
    $('#mark-sent-btn').addEventListener('click', markSentClick);
    $('#home-signout').addEventListener('click', signOut);
    ['#to-home-btn', '#back-home-btn'].forEach(function (s) {
      $(s).addEventListener('click', function (event) { event.preventDefault(); goHome(); });
    });
    $('#ask-cancel').addEventListener('click', function () { $('#ask-dialog').close('no'); });
    $('#ask-confirm').addEventListener('click', function () {
      if (this.disabled || !$('#ask-dialog').open) return;
      $('#ask-dialog').close('yes');
    });
    $('#ask-dialog').addEventListener('close', onAskClose);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    homePage = window.N350HomePage.create({
      el: el,
      call: callAdmin,
      who: function () { return signedIn() ? { name: credential.name } : null; },
      asUserError: asUserError,
      issueInProgress: issueInProgress,
      continueIssue: continueIssue,
      newIssue: function () { newIssue(); },
      openCurrentIssue: openCurrentIssue
    });
    setupPage = window.N350SetupPage.create({
      el: el,
      helpers: window.N350Setup,
      call: callAdmin,
      signedIn: signedIn,
      signIn: signIn,
      you: currentYou,
      refreshMe: refreshMe,
      confirm: openConfirm,
      copyText: copyPlain,
      asUserError: asUserError,
      today: function () { return window.N350Setup.todayIso(); }
    });
  }

  function start() {
    wire();
    fetch('styles/board.css', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('css');
      return res.text();
    }).then(function (css) {
      boardCss = css;
      installFontFaces();
    }).catch(function () {
      showMessage('error', 'The board styles couldn\'t be loaded. Open the builder from a web address (see README), not by double-clicking the file.');
    }).then(function () {
      var wantsDemo = /(?:^|[?&])demo=1(?:&|$)/.test(window.location.search);
      var saved = restore();
      if (saved) {
        state = saved;
        renderAll();
        goTo(state.step, { focus: false });
        if (wantsDemo && !saved.demo) {
          showMessage('info', 'You have an issue in progress, so the sample data wasn\'t loaded. Use "Start over" first if you want to try the sample.');
        }
      } else if (wantsDemo) {
        loadSample();
      } else {
        goTo(1, { focus: false });
      }
      updateAdminUi();
      if (routeFromHash() !== 'steps') applyRoute();
    });
  }

  start();
})();
