/**
 * Wordpress.gs  -  publish a finished board to the 350 website
 * ------------------------------------------------------------------
 * Creates (or updates) a WordPress POST for the issue in the "Newsletters"
 * category, the same place past issues live
 * (https://350seattle.org/the-latest/filter/category:16/). WordPress gives
 * the post a dated address such as /2026/12/06/dec-26-newsletter/, so the
 * address is only known after publishing; it is sent back to the builder.
 *
 * Sample drafts: the builder's sample mode calls "publishDraft", which
 * comes here with draftOnly = true. Then the post is always saved as a
 * draft (only people signed in to WordPress can see it), its address must
 * start with "sample-", and a post that is already published is never
 * changed.
 *
 * Uses WordPress's REST API with an application password that belongs to a
 * dedicated Editor-role user. The password lives only in Script Properties.
 *
 * A deleted issue: WordPress keeps deleted posts in its Trash, where they
 * can still hold the issue's address, so a new post would get
 * "dec-26-newsletter-2". Before creating a post, any Newsletters post in the
 * Trash with the same address is deleted for good (it was already deleted
 * once by a person). Live posts, drafts and other categories are never touched.
 *
 * The board is saved inside a "Custom HTML" block. That stops WordPress from
 * adding its own paragraph and line-break tags into the board's markup.
 *
 * Script Properties used here:
 *   WP_URL               site address, https, no trailing slash  (https://350seattle.org)
 *   WP_USER              the newsletter user's WordPress username
 *   WP_APP_PASSWORD      that user's application password (a secret)
 *   WP_CATEGORY_ID       optional: the Newsletters category ID (default 16)
 *   WP_STATUS            optional: "publish" (default) or "draft". Only used when
 *                        the builder does not say; the builder now always sends
 *                        the volunteer's choice (Publish now / Save as a draft).
 *   WP_FEATURED_MEDIA_ID optional: ID of an image in the Media Library to use
 *                        as the featured image of every new issue
 * ------------------------------------------------------------------
 */

var WP = {
  MAX_HTML_CHARS: 2000000,
  MAX_TITLE_CHARS: 200,
  MAX_SLUG_CHARS: 80,
  DEFAULT_CATEGORY_ID: 16,
  // A published issue older than this is never overwritten (see assertCanUpdate_).
  MAX_UPDATE_AGE_DAYS: 45,
  SAMPLE_PREFIX: 'sample-',
  // The news board picture for the email, as base64 (about 1.9 MB of image).
  MAX_IMAGE_CHARS: 2600000,
  MAX_ALT_CHARS: 300,
  POST_FIELDS: 'id,link,status,slug,date_gmt'
};

/* ================================================================
 * publish (draftOnly = true for the builder's sample drafts)
 * ================================================================ */
function publishBoard_(body, user, draftOnly) {
  draftOnly = draftOnly === true;
  var slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  var title = typeof body.title === 'string' ? body.title.trim() : '';
  var html = typeof body.html === 'string' ? body.html : '';

  if (!slug || slug.length > WP.MAX_SLUG_CHARS || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw apiError_('The issue slug must be lowercase letters, numbers and hyphens only (for example dec-26-newsletter).', false);
  }
  if (!title || title.length > WP.MAX_TITLE_CHARS) throw apiError_('The issue needs a title of 200 characters or fewer.', false);
  if (!html.trim()) throw apiError_('There is no board to publish.', false);
  if (html.length > WP.MAX_HTML_CHARS) throw apiError_('The board is too large to publish.', false);
  if (draftOnly && slug.indexOf(WP.SAMPLE_PREFIX) !== 0) {
    throw apiError_('Sample drafts must use an address starting with "' + WP.SAMPLE_PREFIX + '".', false);
  }
  if (/<\s*(script|iframe|object|embed)\b/i.test(html) || /\son[a-z]+\s*=/i.test(html) || /javascript\s*:/i.test(html) || /<!--\s*\/?wp:/i.test(html)) {
    throw apiError_('The board contains something that isn\'t allowed on the website (script, an embedded frame or WordPress block markers). Use "Download HTML" and ask whoever looks after the website.', false);
  }

  var cfg = wpConfig_();
  // The builder says which one the volunteer chose: "publish" (public now)
  // or "draft" (only people signed in to WordPress see it). That choice wins
  // over WP_STATUS, which is only used when the request doesn't say.
  var requested = body.status === 'draft' || body.status === 'publish' ? body.status : '';
  var status = draftOnly ? 'draft' : (requested || cfg.status);
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    throw apiError_('Another publish is in progress. Wait a minute and try again.', false);
  }
  try {
    var existing = findPost_(cfg, slug);
    var content = wrapHtmlBlock_(html);
    var post;
    if (existing) {
      if (draftOnly && existing.status === 'publish') {
        throw apiError_('A published post already uses the address "' + slug + '", so the sample was not saved.', false);
      }
      if (!draftOnly && requested === 'draft' && existing.status === 'publish') {
        throw apiError_('This issue is already live on the website, so it was not changed. Choose "Publish to website now" to update it, or switch it to Draft in WordPress to take it down.', false);
      }
      assertCanUpdate_(existing, slug);
      var changes = { title: title, content: content };
      // Never unpublish a live issue; a draft or scheduled one takes the chosen status.
      if (existing.status !== 'publish') changes.status = status;
      post = wpRequest_(cfg, 'post', '/posts/' + existing.id, changes);
    } else {
      var cleared = clearTrashed_(cfg, slug);
      var payload = { title: title, content: content, slug: slug, status: status, categories: [cfg.categoryId] };
      if (cfg.featuredMedia) payload.featured_media = cfg.featuredMedia;
      post = wpRequest_(cfg, 'post', '/posts', payload);
    }
    if (!post || !post.id || typeof post.link !== 'string' || !/^https?:\/\//i.test(post.link)) {
      throw apiError_('WordPress answered, but not with the new post\'s address. Check the site, or use "Download HTML".', false);
    }
    console.log((draftOnly ? 'Saved sample draft' : 'Published') + ' slug=' + slug + ' id=' + post.id + ' status=' + post.status +
      (cleared ? ' cleared-from-trash=' + cleared : '') + ' by=' + user.email);
    return { ok: true, url: post.link, postId: post.id, status: post.status };
  } finally {
    lock.releaseLock();
  }
}

/* ================================================================
 * uploadBoardImage: puts the news board picture (made by the builder)
 * in the WordPress Media Library and returns its address, so the
 * EveryAction email can show it without anyone uploading it by hand.
 * Only PNG or JPEG pictures are accepted, checked by their first bytes.
 * Each upload is a new file (named after the issue); earlier ones are
 * kept, because an email already sent may still show them.
 * ================================================================ */
function uploadBoardImage_(body, user) {
  var slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (!slug || slug.length > WP.MAX_SLUG_CHARS || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw apiError_('The issue slug must be lowercase letters, numbers and hyphens only.', false);
  }
  var type = body.type === 'image/png' ? 'image/png' : (body.type === 'image/jpeg' ? 'image/jpeg' : '');
  if (!type) throw apiError_('The picture must be a PNG or JPEG.', false);
  var data = typeof body.image === 'string' ? body.image : '';
  if (!data) throw apiError_('There is no picture to put on the website.', false);
  if (data.length > WP.MAX_IMAGE_CHARS) throw apiError_('The picture is too large to put on the website. Upload it to EveryAction by hand instead.', false);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw apiError_('The picture didn\'t arrive whole. Try again.', false);
  var bytes;
  try { bytes = Utilities.base64Decode(data); } catch (e) { throw apiError_('The picture didn\'t arrive whole. Try again.', false); }
  var b = function (i) { return bytes[i] & 255; };
  var isPng = bytes.length > 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47;
  var isJpeg = bytes.length > 3 && b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF;
  if ((type === 'image/png' && !isPng) || (type === 'image/jpeg' && !isJpeg)) {
    throw apiError_('That isn\'t a picture the website can take.', false);
  }
  var alt = typeof body.alt === 'string' ? body.alt.replace(/\s+/g, ' ').trim().slice(0, WP.MAX_ALT_CHARS) : '';
  var title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim().slice(0, WP.MAX_TITLE_CHARS) : '';
  var name = slug + '-news-board.' + (type === 'image/png' ? 'png' : 'jpg');

  var cfg = wpConfig_();
  var media = wpSend_(cfg, '/media', {
    method: 'post',
    muteHttpExceptions: true,
    followRedirects: false,
    contentType: type,
    payload: bytes,
    headers: {
      Authorization: wpAuth_(cfg),
      Accept: 'application/json',
      'Content-Disposition': 'attachment; filename="' + name + '"'
    }
  });
  var url = media && typeof media.source_url === 'string' ? media.source_url : '';
  if (!media || !media.id || !/^https:\/\//i.test(url)) {
    throw apiError_('The website took the picture but didn\'t say where it is. Look for it in the WordPress Media Library.', false);
  }
  // Alt text and a title for the Media Library. If this fails the picture still works.
  try {
    wpRequest_(cfg, 'post', '/media/' + media.id, { alt_text: alt, title: (title ? title + ' ' : '') + 'news board' });
  } catch (e) { /* not essential */ }
  console.log('Uploaded board image slug=' + slug + ' media=' + media.id + ' bytes=' + bytes.length + ' by=' + user.email);
  return { ok: true, url: url, mediaId: media.id };
}

/* ================================================================
 * findIssue: is this issue already on the website? (read only)
 * Lets the builder notice an issue that was published some other way, or
 * whose publish reply never came back. Looks only in the Newsletters
 * category, by the issue's address.
 * ================================================================ */
function findIssue_(body) {
  var slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (!slug || slug.length > WP.MAX_SLUG_CHARS || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw apiError_('The issue slug must be lowercase letters, numbers and hyphens only.', false);
  }
  // Also looks at "<slug>-2" and "<slug>-3" (WordPress adds these when the
  // address is taken), and prefers a published post over a draft, so a
  // leftover draft never hides the issue that went live.
  var cfg = wpConfig_();
  var slugs = [slug, slug + '-2', slug + '-3'];
  var path = '/posts?slug=' + slugs.map(encodeURIComponent).join(',') +
    '&categories=' + cfg.categoryId +
    '&status=publish,draft,pending,private,future&context=edit&_fields=' + WP.POST_FIELDS;
  var found = (wpRequest_(cfg, 'get', path) || []).filter(function (p) {
    return p && slugs.indexOf(p.slug) !== -1 && typeof p.link === 'string' && /^https?:\/\//i.test(p.link);
  });
  if (!found.length) return { ok: true, found: false };
  found.sort(function (a, b) {
    var live = (b.status === 'publish' ? 1 : 0) - (a.status === 'publish' ? 1 : 0);
    return live || slugs.indexOf(a.slug) - slugs.indexOf(b.slug);
  });
  var post = found[0];
  return { ok: true, found: true, url: post.link, status: post.status, postId: post.id };
}

// Saves the board as a Custom HTML block so WordPress leaves its markup alone.
function wrapHtmlBlock_(html) {
  return '<!-- wp:html -->\n' + html + '\n<!-- /wp:html -->';
}

// Finds an issue post by its slug, in the Newsletters category only, so a
// blog post or press release with the same slug is never touched.
function findPost_(cfg, slug) {
  var path = '/posts?slug=' + encodeURIComponent(slug) +
    '&categories=' + cfg.categoryId +
    '&status=publish,draft,pending,private,future&context=edit&_fields=' + WP.POST_FIELDS;
  var found = wpRequest_(cfg, 'get', path);
  return found && found.length ? found[0] : null;
}

// Deletes for good any Newsletters post in the Trash that still holds this
// address (WordPress renames trashed slugs to "<slug>__trashed", but older
// posts may keep the plain slug). Returns how many were removed. If this
// fails, publishing carries on; WordPress then adds "-2" to the address.
function clearTrashed_(cfg, slug) {
  var removed = 0;
  try {
    var path = '/posts?slug=' + encodeURIComponent(slug) + ',' + encodeURIComponent(slug + '__trashed') +
      '&categories=' + cfg.categoryId + '&status=trash&context=edit&_fields=id,slug,status';
    var found = wpRequest_(cfg, 'get', path) || [];
    found.forEach(function (p) {
      if (!p || p.status !== 'trash' || !p.id) return;
      if (p.slug !== slug && p.slug !== slug + '__trashed') return;
      wpRequest_(cfg, 'delete', '/posts/' + p.id + '?force=true');
      removed++;
    });
  } catch (e) { /* not allowed or not reachable: publish anyway */ }
  return removed;
}

// A forgotten Issue Slug must not overwrite last month's published issue.
// Re-publishing a recent issue (a correction) is fine.
function assertCanUpdate_(existing, slug) {
  if (existing.status !== 'publish') return;
  var published = new Date(String(existing.date_gmt || '') + 'Z');
  var ageDays = (Date.now() - published.getTime()) / 86400000;
  if (isNaN(ageDays) || ageDays > WP.MAX_UPDATE_AGE_DAYS) {
    var when = isNaN(ageDays) ? 'earlier' : 'on ' + String(existing.date_gmt).slice(0, 10);
    throw apiError_('An issue with the address "' + slug + '" was already published ' + when + ', so it was left alone. ' +
      'Change the Issue Slug in the Settings tab (for example dec-26-newsletter) and try again.', false);
  }
}

/* ================================================================
 * Past issues, for the builder's home page: every post in the
 * Newsletters category, newest first (published, drafts, scheduled).
 * ================================================================ */
function listIssues_() {
  var cfg = wpConfig_();
  var path = '/posts?categories=' + cfg.categoryId +
    '&status=publish,draft,pending,private,future&context=edit&orderby=date&order=desc&per_page=100' +
    '&_fields=id,link,status,slug,date,title';
  var posts = wpRequest_(cfg, 'get', path);
  if (!Array.isArray(posts)) return [];
  return posts.map(function (p) {
    var title = p.title && typeof p.title === 'object' ? (p.title.raw || p.title.rendered || '') : String(p.title || '');
    var slug = String(p.slug || '');
    return {
      title: String(title).replace(/<[^>]*>/g, '').trim().slice(0, 200) || '(no title)',
      url: /^https?:\/\//i.test(String(p.link || '')) ? String(p.link) : '',
      date: String(p.date || '').slice(0, 10),
      status: String(p.status || ''),
      slug: slug,
      sample: slug.indexOf(WP.SAMPLE_PREFIX) === 0
    };
  });
}

/* ================================================================
 * WordPress REST helper
 * ================================================================ */
function wpConfig_() {
  var p = PropertiesService.getScriptProperties();
  var base = String(p.getProperty('WP_URL') || '').trim().replace(/\/+$/, '');
  var user = String(p.getProperty('WP_USER') || '').trim();
  var password = String(p.getProperty('WP_APP_PASSWORD') || '');
  if (!base || !user || !password) {
    throw apiError_('Publishing isn\'t set up yet (WordPress settings are missing). Use "Download HTML" for now.', false);
  }
  if (!/^https:\/\//i.test(base)) throw apiError_('The WordPress address must start with https://.', false);
  var status = String(p.getProperty('WP_STATUS') || 'publish').trim().toLowerCase();
  if (status !== 'publish' && status !== 'draft') status = 'publish';

  var categoryText = String(p.getProperty('WP_CATEGORY_ID') || WP.DEFAULT_CATEGORY_ID).trim();
  if (!/^[1-9][0-9]{0,8}$/.test(categoryText)) throw apiError_('WP_CATEGORY_ID must be a number (the Newsletters category ID).', false);
  var mediaText = String(p.getProperty('WP_FEATURED_MEDIA_ID') || '').trim();
  if (mediaText && !/^[1-9][0-9]{0,8}$/.test(mediaText)) throw apiError_('WP_FEATURED_MEDIA_ID must be a number (an image\'s ID in the Media Library).', false);

  return {
    base: base, user: user, password: password, status: status,
    categoryId: Number(categoryText),
    featuredMedia: mediaText ? Number(mediaText) : 0
  };
}

function wpAuth_(cfg) {
  return 'Basic ' + Utilities.base64Encode(cfg.user + ':' + cfg.password);
}

function wpRequest_(cfg, method, path, payload) {
  var options = {
    method: method,
    muteHttpExceptions: true,
    followRedirects: false,
    headers: { Authorization: wpAuth_(cfg), Accept: 'application/json' }
  };
  if (payload) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  return wpSend_(cfg, path, options);
}

function wpSend_(cfg, path, options) {
  var res;
  try {
    res = UrlFetchApp.fetch(cfg.base + '/wp-json/wp/v2' + path, options);
  } catch (e) {
    throw apiError_('Couldn\'t reach the website. Try again in a minute, or use "Download HTML".', false);
  }
  var code = res.getResponseCode();
  var data = null;
  try { data = JSON.parse(res.getContentText()); } catch (e) { /* not JSON */ }
  if (code >= 200 && code < 300) {
    if (data === null) throw apiError_('The website answered with something unexpected. Use "Download HTML" and ask whoever looks after the website.', false);
    return data;
  }
  var why = data && typeof data.message === 'string' ? ' (' + data.message.replace(/<[^>]*>/g, '').slice(0, 160) + ')' : '';
  if (code === 401 || code === 403) {
    throw apiError_('The website didn\'t accept the newsletter login' + why + '. Whoever looks after the website should check the application password and that the user is an Editor.', false);
  }
  if (code === 404) {
    throw apiError_('The website\'s API wasn\'t found' + why + '. Whoever looks after the website should check the WordPress address.', false);
  }
  if (code >= 300 && code < 400) {
    throw apiError_('The website sent the request somewhere else. Check that WP_URL is the exact address, including https://.', false);
  }
  throw apiError_('The website had a problem (error ' + code + ')' + why + '. Try again, or use "Download HTML".', false);
}

/* ================================================================
 * Run this by hand from the Apps Script editor (select checkSetup, Run)
 * after filling in Script Properties. It shows what's still missing and
 * tests the WordPress login without publishing anything. It logs names
 * and counts only, never a password.
 * ================================================================ */
function checkSetup() {
  var props = PropertiesService.getScriptProperties();
  var report = [];
  var missing = [];

  ['CLIENT_ID', 'WP_URL', 'WP_USER', 'WP_APP_PASSWORD'].forEach(function (k) {
    if (!String(props.getProperty(k) || '').trim()) missing.push(k);
  });
  report.push(missing.length ? 'MISSING Script properties: ' + missing.join(', ') : 'Script properties: all required ones are set.');
  report.push('DOMAIN: ' + (props.getProperty('DOMAIN') || API.DEFAULT_DOMAIN + ' (default)'));

  // Remember which Sheet this script belongs to (not a secret).
  try {
    var active = SpreadsheetApp.getActive();
    if (active && !props.getProperty('SHEET_ID')) {
      props.setProperty('SHEET_ID', active.getId());
      report.push('SHEET_ID: saved from this Sheet.');
    } else {
      report.push('SHEET_ID: ' + (props.getProperty('SHEET_ID') ? 'set.' : 'NOT SET (open the script from the Sheet, then run again).'));
    }
    var ss = getSpreadsheet_();
    var tab = ss.getSheetByName(API.RESPONSE_TAB);
    report.push(tab ? 'Response tab "' + API.RESPONSE_TAB + '": found (' + Math.max(0, tab.getLastRow() - 1) + ' response rows).' : 'Response tab "' + API.RESPONSE_TAB + '": NOT FOUND. Run "Create the Form" first.');
  } catch (e) {
    report.push('Sheet check failed: ' + (e && e.error ? e.error : e.message));
  }

  if (!missing.some(function (k) { return k.indexOf('WP_') === 0; })) {
    try {
      var cfg = wpConfig_();
      var me = wpRequest_(cfg, 'get', '/users/me?context=edit&_fields=id,name,roles');
      var roles = (me.roles || []).join(', ') || 'none';
      report.push('WordPress login works as "' + me.name + '" (roles: ' + roles + ').');
      if (!(me.roles || []).some(function (r) { return r === 'editor' || r === 'administrator'; })) {
        report.push('WARNING: this user is not an Editor or Administrator, so it probably can\'t publish posts.');
      }
      try {
        var cat = wpRequest_(cfg, 'get', '/categories/' + cfg.categoryId + '?_fields=id,name,slug');
        report.push('Category found: "' + cat.name + '" (ID ' + cfg.categoryId + '). Issues will be saved with status "' + cfg.status + '".');
        if (!/newsletter/i.test(String(cat.name) + ' ' + String(cat.slug))) {
          report.push('WARNING: that category is not named Newsletters. Check WP_CATEGORY_ID.');
        }
      } catch (e) {
        report.push('CATEGORY: could not read category ID ' + cfg.categoryId + '. Check WP_CATEGORY_ID (Newsletters was 16 on the current site). ' + (e && e.error ? e.error : e.message));
      }
    } catch (e) {
      report.push('WordPress check failed: ' + (e && e.error ? e.error : e.message));
    }
  }
  Logger.log(report.join('\n'));
  return report;
}
