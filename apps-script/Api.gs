/**
 * Api.gs  -  350 Newsletter Builder backend (web app entry point)
 * ------------------------------------------------------------------
 * The builder site (https://350-seattle.github.io/Newsletter/) calls this
 * web app. Every call is a POST with Content-Type text/plain and a JSON body
 * that includes "idToken", the signed-in volunteer's Google ID token.
 *
 *   {"action":"items",   "idToken": "..."}
 *       -> {ok, issue:{title,slug,date,weekSummary?}, items:[...]}
 *   {"action":"publish", "idToken": "...", "slug": "...", "title": "...", "html": "...", "status": "publish" or "draft"}
 *       -> {ok, url, postId, status}
 *   {"action":"uploadBoardImage", "idToken": "...", "slug": "...", "title": "...", "alt": "...",
 *    "type": "image/jpeg" or "image/png", "image": "<base64>"}
 *       -> {ok, url, mediaId}   (the picture's address in the Media Library)
 *   {"action":"publishDraft", "idToken": "...", "slug": "sample-...", "title": "...", "html": "..."}
 *       -> {ok, url, postId, status:"draft"}
 *       Sample mode in the builder. Always a draft, only for addresses that
 *       start with "sample-", and never changes a published post.
 *   Setup and reminders actions (me, adminState, saveTeams, sendReminders, ...)
 *       are in Admin.gs; see README.md, "Appendix: backend contract".
 *   On any failure: {ok:false, error:"..."} and, when the sign-in is the
 *   problem, reauth:true so the builder asks the volunteer to sign in again.
 *
 * Settings live in Script Properties (Project Settings > Script properties),
 * never in this file. See README.md for the full list:
 *   CLIENT_ID      the Google OAuth client ID (same as GOOGLE_CLIENT_ID in config.js)
 *   DOMAIN         email domain allowed to use the builder (default 350seattle.org)
 *   SHEET_ID       filled in by checkSetup(); the Sheet this script reads
 *   WP_*           WordPress settings, used in Wordpress.gs
 *
 * Privacy rules this file keeps:
 *   - the ID token is never logged or stored;
 *   - submitters' contact emails are never read into the reply;
 *   - errors shown to volunteers are plain words, with no stack traces.
 * ------------------------------------------------------------------
 */

var API = {
  RESPONSE_TAB: 'Form Responses 1',
  SETTINGS_TAB: 'Settings',
  DEFAULT_DOMAIN: '350seattle.org',
  MAX_BODY_CHARS: 3000000,
  TOKENINFO_URL: 'https://oauth2.googleapis.com/tokeninfo?id_token=',
  // Column titles on the response tab (the Form's question titles). Found by title, not position.
  COLS: {
    team: 'Team Name',
    headline: 'Headline',
    summary: 'One-Sentence Summary',
    blurb: 'Blurb',
    link: 'Link',
    image: 'Image Link',
    imageAlt: 'Image Description',
    otherTeam: 'Team or group name (if you chose Other)',
    contact: 'Contact Email',
    approved: 'Approved',
    sent: 'Sent'
  }
};

/* ================================================================
 * Entry points
 * ================================================================ */
function doGet() {
  // Lets you check a new deployment in a browser. Reveals nothing.
  return json_({ ok: true, service: '350 Newsletter Builder backend', note: 'Use the builder site to talk to this.' });
}

function doPost(e) {
  try {
    var body = parseBody_(e);
    var user = verifyUser_(body.idToken);
    if (body.action === 'items') {
      var items = listItems_();
      items.you = { email: user.email, isAdmin: true };
      return json_(items);
    }
    if (body.action === 'publish') return json_(publishBoard_(body, user));
    if (body.action === 'publishDraft') return json_(publishBoard_(body, user, true));
    if (body.action === 'findIssue') return json_(findIssue_(body));
    if (body.action === 'uploadBoardImage') return json_(uploadBoardImage_(body, user));
    // Setup and reminders page (Admin.gs).
    if (typeof handleAdmin_ === 'function') {
      var adminReply = handleAdmin_(body.action, body, user);
      if (adminReply) return json_(adminReply);
    }
    throw apiError_('That request wasn\'t recognized.', false);
  } catch (err) {
    return json_(errorReply_(err));
  }
}

/* ================================================================
 * Sign-in check: Google verifies the token's signature and expiry,
 * we check who it is for and who it belongs to.
 * ================================================================ */
function verifyUser_(idToken) {
  var props = PropertiesService.getScriptProperties();
  var clientId = String(props.getProperty('CLIENT_ID') || '').trim();
  var domain = String(props.getProperty('DOMAIN') || API.DEFAULT_DOMAIN).trim().toLowerCase();
  if (!clientId) throw apiError_('The newsletter sheet isn\'t set up for sign-in yet (CLIENT_ID is missing).', false);

  if (typeof idToken !== 'string' || !idToken || idToken.length > 4096) {
    throw apiError_('Please sign in again.', true);
  }
  var res = UrlFetchApp.fetch(API.TOKENINFO_URL + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw apiError_('Please sign in again.', true);

  var c;
  try { c = JSON.parse(res.getContentText()); } catch (e) { throw apiError_('Please sign in again.', true); }

  var email = String(c.email || '').toLowerCase();
  var issuerOk = c.iss === 'accounts.google.com' || c.iss === 'https://accounts.google.com';
  var notExpired = Number(c.exp) * 1000 > Date.now();
  var allowed = c.aud === clientId &&
    issuerOk &&
    notExpired &&
    String(c.email_verified) === 'true' &&
    String(c.hd || '').toLowerCase() === domain &&
    email.length > domain.length + 1 &&
    email.slice(-(domain.length + 1)) === '@' + domain;
  if (!allowed) throw apiError_('Please sign in with your 350 Seattle email.', true);
  return { email: email };
}

/* ================================================================
 * items: approved, not-yet-sent blurbs from the response tab
 * ================================================================ */
function listItems_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(API.RESPONSE_TAB);
  if (!sheet) throw apiError_('The Sheet has no "' + API.RESPONSE_TAB + '" tab yet. Has the Form been created?', false);

  var values = sheet.getDataRange().getValues();
  var col = columnIndexes_(values[0] || []);
  var missing = [];
  Object.keys(API.COLS).forEach(function (k) {
    if (col[k] === undefined && k !== 'image' && k !== 'imageAlt' && k !== 'otherTeam' && k !== 'contact' && k !== 'sent') missing.push(API.COLS[k]);
  });
  if (missing.length) throw apiError_('The Sheet is missing a column named: ' + missing.join(', ') + '.', false);

  // Only updates from allowed addresses (see senderFilter_ in Admin.gs).
  // The address itself is never sent to the builder.
  var isAllowed = col.contact !== undefined && typeof senderFilter_ === 'function' ? senderFilter_(ss) : null;
  var leftOut = [];
  var items = [];
  // Left-out notices are only for this issue: updates sent on or after
  // "Issue Opens" in Settings. Older ones are old issues' leftovers.
  var tsCol = (values[0] || []).map(function (h) { return String(h).trim().toLowerCase(); }).indexOf('timestamp');
  var opens = '';
  var tz = '';
  if (typeof readSettings_ === 'function' && typeof isoDate_ === 'function' && typeof tz_ === 'function') {
    opens = readSettings_(ss).issueOpens || '';
    tz = tz_(ss);
  }
  var thisIssue = function (row) {
    if (!opens || tsCol === -1) return true;
    var day = isoDate_(row[tsCol], tz);
    return !day || day >= opens;
  };
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (!isTrue_(row[col.approved])) continue;
    if (col.sent !== undefined && isTrue_(row[col.sent])) continue;
    var headline = text_(row[col.headline]);
    if (!headline && !text_(row[col.blurb])) continue; // an empty row
    if (isAllowed && !isAllowed(row[col.contact])) {
      if (thisIssue(row)) leftOut.push({ team: text_(row[col.team]).slice(0, 100), headline: headline.slice(0, 120) });
      continue;
    }
    items.push({
      id: 'row-' + (r + 1),
      team: teamName_(text_(row[col.team]), col.otherTeam === undefined ? '' : text_(row[col.otherTeam])),
      headline: headline,
      summary: text_(row[col.summary]),
      blurb: text_(row[col.blurb]),
      link: text_(row[col.link]),
      linkLabel: 'Read more',
      image: col.image === undefined ? '' : text_(row[col.image]),
      imageAlt: col.imageAlt === undefined ? '' : text_(row[col.imageAlt])
    });
  }
  return { ok: true, issue: issueInfo_(ss), items: items, leftOut: leftOut };
}

// "Other" on the Form: use the name written in the follow-up question.
function teamName_(team, written) {
  if (/^other$/i.test(team) && written) return written.slice(0, 80);
  return team;
}

function issueInfo_(ss) {
  var tz = ss.getSpreadsheetTimeZone() || 'America/Los_Angeles';
  var now = new Date();
  var title = setting_(ss, 'Issue Title') || Utilities.formatDate(now, tz, 'MMMM yyyy');
  var slug = setting_(ss, 'Issue Slug');
  var issue = { title: title, slug: slug, date: Utilities.formatDate(now, tz, 'yyyy-MM-dd') };
  var summary = setting_(ss, 'Week Summary'); // optional row; pre-fills the builder's weekly summary box
  if (summary) issue.weekSummary = summary;
  return issue;
}

/* ================================================================
 * After the EveryAction email goes out: stop these blurbs from
 * showing up again. Run from the Newsletter Setup menu.
 * ================================================================ */
function markApprovedAsSent() {
  var ui = SpreadsheetApp.getUi();
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(API.RESPONSE_TAB);
  if (!sheet) { ui.alert('No "' + API.RESPONSE_TAB + '" tab found.'); return; }
  var values = sheet.getDataRange().getValues();
  var col = columnIndexes_(values[0] || []);
  if (col.approved === undefined || col.sent === undefined) {
    ui.alert('The response tab needs columns named "Approved" and "Sent".');
    return;
  }
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    if (isTrue_(values[r][col.approved]) && !isTrue_(values[r][col.sent])) rows.push(r + 1);
  }
  if (!rows.length) { ui.alert('Nothing to mark', 'There are no approved blurbs that haven\'t been sent.', ui.ButtonSet.OK); return; }
  var answer = ui.alert('Mark ' + rows.length + ' blurb' + (rows.length === 1 ? '' : 's') + ' as sent?',
    'Do this after the email has gone out. These blurbs will no longer appear in the builder.', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  rows.forEach(function (rowNumber) { sheet.getRange(rowNumber, col.sent + 1).setValue(true); });
  ui.alert('Done', 'Marked ' + rows.length + ' as sent.', ui.ButtonSet.OK);
}

/* ================================================================
 * Helpers
 * ================================================================ */
function getSpreadsheet_() {
  var id = String(PropertiesService.getScriptProperties().getProperty('SHEET_ID') || '').trim();
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  if (!ss) throw apiError_('The newsletter sheet couldn\'t be opened (SHEET_ID is missing).', false);
  return ss;
}

function columnIndexes_(headerRow) {
  var wanted = {};
  Object.keys(API.COLS).forEach(function (k) { wanted[API.COLS[k].toLowerCase()] = k; });
  var out = {};
  headerRow.forEach(function (h, i) {
    var key = wanted[String(h).trim().toLowerCase()];
    if (key && out[key] === undefined) out[key] = i;
  });
  return out;
}

function setting_(ss, name) {
  var sh = ss.getSheetByName(API.SETTINGS_TAB);
  if (!sh || sh.getLastRow() < 1) return '';
  var rows = sh.getRange(1, 1, sh.getLastRow(), 2).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === name) return text_(rows[i][1]);
  }
  return '';
}

function isTrue_(v) {
  if (v === true) return true;
  var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'x';
}

function text_(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return '';
  return String(v).replace(/\r\n?/g, '\n').trim();
}

function parseBody_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw || typeof raw !== 'string') throw apiError_('That request was empty.', false);
  if (raw.length > API.MAX_BODY_CHARS) throw apiError_('That request was too large.', false);
  var body;
  try { body = JSON.parse(raw); } catch (err) { throw apiError_('That request wasn\'t understood.', false); }
  if (!body || typeof body !== 'object') throw apiError_('That request wasn\'t understood.', false);
  return body;
}

function apiError_(message, reauth) {
  return { apiError: true, error: message, reauth: !!reauth };
}

function errorReply_(err) {
  if (err && err.apiError) {
    var out = { ok: false, error: err.error };
    if (err.reauth) out.reauth = true;
    if (err.needsForce) out.needsForce = true;
    return out;
  }
  // Unexpected problem: log the message only (never the request), and keep the reply plain.
  console.error('Unexpected error: ' + (err && err.message ? err.message : String(err)));
  return { ok: false, error: 'Something went wrong on the newsletter sheet. Try again, and tell whoever looks after the builder if it keeps happening.' };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
