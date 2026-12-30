/*
 * render-board.js: turns an issue and its items into the news board.
 *
 * Pure functions only: no DOM, no network, no globals. It runs in the
 * browser (as window.N350) and in Node (require('./render-board.js')),
 * so the tests can check exactly what gets published.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.N350 = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // No category: the Form doesn't ask for one any more, and an older Sheet's
  // Category column is ignored (never shown or published).
  var TEXT_FIELDS = ['id', 'team', 'headline', 'summary', 'blurb', 'linkLabel', 'imageAlt'];
  // What teams write for readers. An email address typed here is one the team
  // wants people to use ("RSVP to events@..."), so it is kept and published.
  // Everywhere else (team, id, links, picture addresses, and any
  // contact/email column such as the Form's Contact Email) addresses are
  // still removed.
  var WRITTEN_FIELDS = ['headline', 'summary', 'blurb', 'linkLabel', 'imageAlt'];
  var URL_FIELDS = ['link', 'image'];
  var KNOWN_FIELDS = TEXT_FIELDS.concat(URL_FIELDS);
  var SUMMARY_MAX = 160;
  var BLURB_MAX_WORDS = 150;
  var MIN_ITEMS = 3;
  var RECAP_MAX_WORDS = 120;

  // An email address: something@domain.tld. File names such as
  // photo@2x.png are not treated as addresses.
  var EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
  var FILE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|tiff?|pdf)$/i;

  // A Google Drive share link (drive.google.com/file/d/<id>/view, open?id=,
  // uc?id=, thumbnail?id=) opens Drive's viewer page, not the picture, so a
  // tile can't show it. Turn it into the picture's direct address. The file
  // must be shared as "Anyone with the link". Anything else is left alone.
  var DRIVE_HOST_RE = /^(drive|docs)\.google\.com$/i;
  var DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
  function driveImageUrl(value) {
    var s = String(value == null ? '' : value).trim();
    var m = /^https?:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(s);
    if (!m || !DRIVE_HOST_RE.test(m[1])) return s;
    var id = '';
    var path = /\/file\/(?:u\/\d+\/)?d\/([^/?#]+)/.exec(m[2]);
    if (path) id = path[1];
    else if (m[3]) {
      var q = /[?&]id=([^&]+)/.exec(m[3]);
      if (q) id = q[1];
    }
    if (!DRIVE_ID_RE.test(id)) return s;
    return 'https://lh3.googleusercontent.com/d/' + id + '=w1600';
  }

  function findEmails(text) {
    var found = String(text).match(EMAIL_RE) || [];
    return found.filter(function (m) { return !FILE_EXT_RE.test(m); });
  }

  function removeEmails(text) {
    return String(text).replace(EMAIL_RE, function (m) {
      return FILE_EXT_RE.test(m) ? m : '[email removed]';
    });
  }

  function containsEmail(text) {
    if (findEmails(text).length) return true;
    var decoded;
    try { decoded = decodeURIComponent(String(text)); } catch (e) { decoded = String(text); }
    return findEmails(decoded).length > 0 || /^\s*mailto:/i.test(decoded);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      // Text like "javascript:" is harmless once escaped, but encode the
      // colon so the published HTML never contains the string at all.
      .replace(/(javascript|vbscript|data)\s*:/gi, '$1&#58;');
  }

  function slugify(value) {
    return String(value == null ? '' : value)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function parseUrl(value, base) {
    try {
      return base ? new URL(String(value), base) : new URL(String(value));
    } catch (e) {
      return null;
    }
  }

  function isHttpUrl(value, base) {
    var u = parseUrl(value, base);
    return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
  }

  function isHttpsUrl(value) {
    var u = parseUrl(value);
    return !!u && u.protocol === 'https:';
  }

  /*
   * Adds UTM parameters to a link. Keeps the link's own query string
   * exactly as it was (any old utm_* values are replaced) and its #hash.
   */
  function tagUrl(url, params) {
    var u = parseUrl(url);
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
    var keep = u.search.replace(/^\?/, '').split('&').filter(function (pair) {
      if (!pair) return false;
      var key = pair.split('=')[0];
      try { key = decodeURIComponent(key.replace(/\+/g, ' ')); } catch (e) { /* keep raw */ }
      return !Object.prototype.hasOwnProperty.call(params, key);
    });
    var added = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
    });
    u.search = '?' + keep.concat(added).join('&');
    return u.toString();
  }

  function utmContent(item) {
    return slugify(item.team) + '-' + item.id;
  }

  function boardLink(issue, item) {
    return tagUrl(item.link, {
      utm_source: 'website',
      utm_medium: 'newsletter-board',
      utm_campaign: issue.slug,
      utm_content: utmContent(item)
    });
  }

  function emailLink(issue, item) {
    return tagUrl(item.link, {
      utm_source: 'everyaction',
      utm_medium: 'email',
      utm_campaign: issue.slug,
      utm_content: utmContent(item)
    });
  }

  function previewImageLink(issue, boardUrl) {
    return tagUrl(boardUrl, {
      utm_source: 'everyaction',
      utm_medium: 'email',
      utm_campaign: issue.slug,
      utm_content: 'preview-image'
    });
  }

  function cleanString(value) {
    if (value == null) return '';
    if (typeof value === 'object') return '';
    return String(value).replace(/\r\n?/g, '\n').trim();
  }

  /*
   * Keeps only the known fields, as plain strings, and removes every
   * email address. Returns warnings describing anything removed.
   */
  function sanitizeIssue(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    var warnings = [];
    var issue = {
      title: cleanString(raw.title),
      slug: cleanString(raw.slug),
      date: cleanString(raw.date),
      weekSummary: cleanString(raw.weekSummary)
    };
    var names = { title: 'issue title', slug: 'issue slug', date: 'issue date', weekSummary: 'weekly summary' };
    Object.keys(issue).forEach(function (k) {
      if (containsEmail(issue[k])) {
        issue[k] = removeEmails(issue[k]);
        warnings.push({ id: null, field: k, message: 'An email address was removed from the ' + names[k] + '. Email addresses are never shown or published.' });
      }
    });
    if (!issue.slug) issue.slug = slugify(issue.title) || 'newsletter';
    return { issue: issue, warnings: warnings };
  }

  function sanitizeItems(rawItems) {
    var warnings = [];
    var list = Array.isArray(rawItems) ? rawItems : [];
    var items = list.map(function (raw, index) {
      raw = raw && typeof raw === 'object' ? raw : {};
      var item = {};
      KNOWN_FIELDS.forEach(function (f) { item[f] = cleanString(raw[f]); });
      // The size the team asked for on the Form ('' if none or unknown).
      item.size = SIZES.indexOf(raw.size) !== -1 ? raw.size : '';
      if (!item.id) item.id = 'item-' + (index + 1);
      var label = item.headline || item.id;

      Object.keys(raw).forEach(function (key) {
        if (KNOWN_FIELDS.indexOf(key) !== -1 || key === 'size') return;
        var v = raw[key];
        if (/mail|contact/i.test(key) || (typeof v === 'string' && containsEmail(v))) {
          if (v != null && String(v).trim() !== '') {
            warnings.push({ id: item.id, field: key, message: 'Removed a contact/email field ("' + key + '") from "' + label + '". Email addresses are never shown or published.' });
          }
        }
      });

      TEXT_FIELDS.forEach(function (f) {
        if (WRITTEN_FIELDS.indexOf(f) !== -1) return;
        if (containsEmail(item[f])) {
          item[f] = removeEmails(item[f]);
          warnings.push({ id: item.id, field: f, message: 'Removed an email address from the ' + f + ' of "' + label + '".' });
        }
      });
      if (item.image) item.image = driveImageUrl(item.image);
      URL_FIELDS.forEach(function (f) {
        if (item[f] && containsEmail(item[f])) {
          item[f] = '';
          warnings.push({ id: item.id, field: f, message: 'Removed a ' + f + ' from "' + label + '" because it contained an email address.' });
        }
      });
      return item;
    });
    return { items: items, warnings: warnings };
  }

  // The volunteer's "everything happening this week" text, never with an
  // email address in it (even if the caller forgot to sanitize).
  function weekSummaryOf(issue) {
    return removeEmails(cleanString(issue && issue.weekSummary));
  }

  function wordCount(text) {
    var t = String(text || '').trim();
    return t ? t.split(/\s+/).length : 0;
  }

  /*
   * Checks the included items. Errors block publishing; warnings don't.
   */
  function validate(issue, items) {
    var errors = [];
    var warnings = [];
    var seen = {};
    items = items || [];

    if (!items.length) {
      errors.push({ id: null, message: 'No items are included. Include at least one item in step 2.' });
    }

    items.forEach(function (item) {
      var name = item.headline ? '"' + item.headline + '"' : 'Item ' + item.id;
      if (seen[item.id]) {
        errors.push({ id: item.id, message: 'Two items share the id "' + item.id + '". Each row in the Sheet needs its own id.' });
      }
      seen[item.id] = true;
      if (!item.headline) errors.push({ id: item.id, message: name + ' has no headline.' });
      if (!item.summary) errors.push({ id: item.id, message: name + ' has no one-sentence summary.' });
      if (!item.link) {
        errors.push({ id: item.id, message: name + ' has no link.' });
      } else if (!isHttpsUrl(item.link)) {
        errors.push({ id: item.id, message: name + ' has a link that is not a secure web address (it must start with https://): ' + item.link });
      }

      if (item.summary && item.summary.length > SUMMARY_MAX) {
        warnings.push({ id: item.id, message: name + ' has a summary of ' + item.summary.length + ' characters (aim for ' + SUMMARY_MAX + ' or fewer).' });
      }
      var words = wordCount(item.blurb);
      if (words > BLURB_MAX_WORDS) {
        warnings.push({ id: item.id, message: name + ' has a blurb of ' + words + ' words (aim for ' + BLURB_MAX_WORDS + ' or fewer).' });
      }
      if (!item.image) {
        warnings.push({ id: item.id, message: name + ' has no image, so it will show as a blue text tile.' });
      } else if (!item.imageAlt) {
        warnings.push({ id: item.id, message: name + ' has an image but no alt text (a short description for people using screen readers).' });
      }
    });

    var recap = weekSummaryOf(issue);
    if (!recap) {
      warnings.push({ id: null, field: 'weekSummary', message: 'There is no weekly summary yet. Add a few sentences about everything happening this week in step 2.' });
    } else {
      var recapWords = wordCount(recap);
      if (recapWords > RECAP_MAX_WORDS) {
        warnings.push({ id: null, field: 'weekSummary', message: 'The weekly summary is ' + recapWords + ' words (aim for ' + RECAP_MAX_WORDS + ' or fewer).' });
      }
      if (/https?:\/\/|www\./i.test(recap)) {
        warnings.push({ id: null, field: 'weekSummary', message: 'The weekly summary contains a web address. It will show as plain text and clicks on it are not tracked; put links in the items instead.' });
      }
    }

    if (items.length > 0 && items.length < MIN_ITEMS) {
      warnings.push({ id: null, message: 'Only ' + items.length + ' item' + (items.length === 1 ? ' is' : 's are') + ' included. Boards look best with at least ' + MIN_ITEMS + '.' });
    }
    return { errors: errors, warnings: warnings };
  }

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'];
    var v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  // "2026-12-01" -> "December 1st, 2026" (no time zones involved).
  function formatDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return '';
    var month = MONTHS[parseInt(m[2], 10) - 1];
    if (!month) return '';
    return month + ' ' + ordinal(parseInt(m[3], 10)) + ', ' + m[1];
  }

  /*
   * Board order: the featured item first, then the rest in the order given.
   */
  function boardOrder(items) {
    var featured = items.filter(function (i) { return i.featured; }).slice(0, 1);
    return featured.concat(items.filter(function (i) { return featured.indexOf(i) === -1; }));
  }

  function paragraphs(text) {
    return String(text || '').split(/\n\s*\n/).map(function (p) {
      return p.trim();
    }).filter(Boolean).map(function (p) {
      return '<p>' + escapeHtml(p).replace(/\n/g, '<br>') + '</p>';
    }).join('');
  }

  function cssUrlSafe(base) {
    return /^[^"'()\\\s<>]*$/.test(base) ? base : '';
  }

  /*
   * Prepares styles/board.css for publishing: points the font files at
   * fontBaseUrl and drops the optional real-font blocks that are off.
   */
  function processCss(css, opts) {
    opts = opts || {};
    var realFonts = opts.realFonts || {};
    var out = String(css || '').replace(/\/\* n350:font (\w+) \*\/([\s\S]*?)\/\* n350:end \*\//g, function (all, name, body) {
      return realFonts[name] ? body.trim() : '';
    });
    var base = cssUrlSafe(opts.fontBaseUrl || '');
    if (base) {
      if (!/\/$/.test(base)) base += '/';
      out = out.replace(/url\("\.\.\/fonts\//g, 'url("' + base);
    }
    return out.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function fontFaceRules(css) {
    return (String(css).match(/@font-face\s*\{[^}]*\}/g) || []).join('\n');
  }

  /*
   * Tile sizes, chosen per item in the Arrange step.
   *   small     one column, shorter (square image)
   *   standard  one column (the usual tile)
   *   wide      two columns
   *   full      the whole width of the board
   * With no size given, the featured item is wide and the rest standard.
   * On a phone the board is one column, so every size is full width there.
   */
  var SIZES = ['small', 'standard', 'wide', 'full'];
  /*
   * A size set by dragging a tile's corner in the Arrange step:
   *   span   how many of the board's 12 columns the tile covers (3 to 12)
   *   ratio  the picture's height divided by its width (0.25 to 2); for a
   *          tile without a picture, the shape of the coloured block
   * Both are checked here, so nothing else can reach the page.
   */
  var MIN_SPAN = 3, MAX_SPAN = 12, MIN_RATIO = 0.25, MAX_RATIO = 2;
  function customSpan(item) {
    var n = Number(item && item.span);
    return n === Math.round(n) && n >= MIN_SPAN && n <= MAX_SPAN ? n : 0;
  }
  function customRatio(item) {
    var r = Number(item && item.ratio);
    return isFinite(r) && r >= MIN_RATIO && r <= MAX_RATIO ? Math.round(r * 100) / 100 : 0;
  }

  function tileSize(item) {
    var s = item && typeof item.size === 'string' ? item.size : '';
    if (SIZES.indexOf(s) !== -1) return s;
    return item && item.featured ? 'wide' : 'standard';
  }

  function renderTile(issue, item, opts) {
    var imageUrl = item.image ? parseUrl(item.image, opts.assetBaseUrl || undefined) : null;
    var hasImage = !!imageUrl && (imageUrl.protocol === 'http:' || imageUrl.protocol === 'https:');
    var classes = ['n350-tile', hasImage ? 'n350-tile--image' : 'n350-tile--text'];
    if (item.featured) classes.push('n350-tile--featured');
    classes.push('n350-size-' + tileSize(item));
    var span = customSpan(item);
    var ratio = customRatio(item);
    if (span) classes.push('n350-span-' + span);
    if (ratio) classes.push('n350-custom-h');
    var styleAttr = ratio ? ' style="--n350-ratio: ' + ratio + '"' : '';

    var media = hasImage
      ? '<span class="n350-media"><img src="' + escapeHtml(imageUrl.toString()) + '" alt="' +
        escapeHtml(item.imageAlt) + '" loading="lazy" decoding="async"></span>'
      : '';

    var link = isHttpUrl(item.link) ? boardLink(issue, item) : null;
    var label = item.linkLabel || 'Read more';
    var button = link
      ? '<p><a class="n350-button" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(label) + '<span class="n350-sr"> about ' + escapeHtml(item.headline) +
        ' (opens in a new tab)</span></a></p>'
      : '';

    return (
      '<li class="' + classes.join(' ') + '"' + styleAttr + '>' +
        '<details class="n350-details">' +
          '<summary class="n350-summary">' +
            media +
            '<span class="n350-caption">' +
              (item.featured ? '<span class="n350-badge">Featured</span>' : '') +
              '<span class="n350-meta"><span class="n350-team">' + escapeHtml(item.team) + '</span></span>' +
              '<span class="n350-headline">' + escapeHtml(item.headline) + '</span>' +
              '<span class="n350-toggle" aria-hidden="true"><span class="n350-toggle-open">Read the update +</span></span>' +
            '</span>' +
          '</summary>' +
          // The card that covers the board when the tile is open. Its top
          // repeats the tile for sighted readers; screen readers already
          // heard it in the summary, so that part is hidden from them.
          '<div class="n350-body"><div class="n350-card">' +
            '<span class="n350-close" aria-hidden="true">&times;</span>' +
            '<div class="n350-card-panel">' +
              '<div class="n350-card-head' + (hasImage ? ' n350-card-head--image' : '') + '" aria-hidden="true">' +
                (hasImage ? '<img src="' + escapeHtml(imageUrl.toString()) + '" alt="" loading="lazy" decoding="async">' : '') +
                '<div><span class="n350-card-team">' + escapeHtml(item.team) + '</span>' +
                  '<span class="n350-card-headline">' + escapeHtml(item.headline) + '</span></div>' +
              '</div>' +
              '<div class="n350-card-text">' + paragraphs(item.blurb) + button + '</div>' +
            '</div>' +
          '</div></div>' +
        '</details>' +
      '</li>'
    );
  }

  /*
   * render(issue, items, opts) -> { html, css, fragment }
   *   items: the included items, in order; one may have featured: true.
   *   opts.css: the text of styles/board.css
   *   opts.fontBaseUrl: where the fonts live (absolute URL for publishing)
   *   opts.assetBaseUrl: base for relative image paths (sample data)
   *   opts.realFonts: { newKansas: bool, avantGarde: bool }
   * fragment = '<style>css</style>' + html, which is what gets published.
   */
  function render(issue, items, opts) {
    opts = opts || {};
    issue = issue || {};
    var ordered = boardOrder(items || []);
    var css = processCss(opts.css || '', opts)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/<\/style/gi, '<\\/style')
      .trim() + '\n';
    var dateText = formatDate(issue.date) || issue.title || '';
    var label = '350 Seattle Newsletter' + (issue.title ? ', ' + issue.title : '');
    var recap = weekSummaryOf(issue);

    var html =
      '<div class="n350-board" lang="en">' +
        '<header class="n350-masthead">' +
          '<p class="n350-org">350 Seattle</p>' +
          '<p class="n350-kicker">Newsletter</p>' +
          (dateText ? '<p class="n350-date">' + escapeHtml(dateText) + '</p>' : '') +
        '</header>' +
        '<section class="n350-section" aria-label="' + escapeHtml(label) + ' news board">' +
          '<h2 class="n350-heading">News Board</h2>' +
          '<ul class="n350-grid">' +
            ordered.map(function (item) { return renderTile(issue, item, opts); }).join('') +
          '</ul>' +
        '</section>' +
        (recap
          ? '<section class="n350-recap" aria-label="This week in summary">' +
              '<h2 class="n350-heading">In summary&hellip;</h2>' +
              '<div class="n350-recap-text">' + paragraphs(recap) + '</div>' +
            '</section>'
          : '') +
      '</div>';

    return { html: html, css: css, fragment: '<style>\n' + css + '</style>\n' + html };
  }

  /*
   * Every link on the board, for the "test each link" list.
   */
  function boardLinks(issue, items) {
    return boardOrder(items || []).map(function (item) {
      return { id: item.id, headline: item.headline, url: isHttpUrl(item.link) ? boardLink(issue, item) : null, raw: item.link };
    });
  }

  /*
   * Email summary for EveryAction: every item in board order.
   * Returns { html, text, links, previewUrl }.
   */
  function buildEmail(issue, items, boardUrl) {
    var groups = [];
    var byName = {};
    boardOrder(items || []).forEach(function (item) {
      var key = item.category || 'Updates';
      if (!byName[key]) {
        byName[key] = { category: key, items: [] };
        groups.push(byName[key]);
      }
      byName[key].items.push(item);
    });

    var links = [];
    var htmlParts = [];
    var textParts = [];
    var recap = weekSummaryOf(issue);
    if (recap) {
      htmlParts.push('<h3 style="font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:1.3;color:#4254B0;margin:0 0 8px;">In summary&hellip;</h3>');
      recap.split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (p) {
        htmlParts.push('<p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#000000;margin:0 0 16px;">' +
          escapeHtml(p).replace(/\n/g, '<br>') + '</p>');
      });
      textParts.push('IN SUMMARY…');
      textParts.push('');
      textParts.push(recap);
      textParts.push('');
      textParts.push('');
    }
    groups.forEach(function (g) {
      g.items.forEach(function (item) {
        var url = isHttpUrl(item.link) ? emailLink(issue, item) : null;
        if (url) links.push({ id: item.id, team: item.team, url: url });
        htmlParts.push(
          '<p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#000000;margin:0 0 16px;">' +
            '<strong>' + escapeHtml(item.headline) + '</strong><br>' +
            escapeHtml(item.summary) +
            (url ? '<br><a href="' + escapeHtml(url) + '" style="color:#0068A5;">Read more</a>' : '') +
          '</p>');
        textParts.push('');
        textParts.push(item.headline);
        textParts.push(item.summary);
        if (url) textParts.push('Read more: ' + url);
      });
      textParts.push('');
      textParts.push('');
    });

    return {
      html: htmlParts.join('\n'),
      text: textParts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n',
      links: links,
      previewUrl: boardUrl ? previewImageLink(issue, boardUrl) : null
    };
  }

  function previewAltText(issue, items) {
    var heads = boardOrder(items || []).map(function (i) { return i.headline; }).filter(Boolean);
    return '350 Seattle news board' + (issue && issue.title ? ' for ' + issue.title : '') +
      (heads.length ? ': ' + heads.join('; ') : '') + '. Click to read the full board.';
  }

  /*
   * Turns the Google Sheet address from config.js into the address used
   * inside the builder and an "open in a new tab" address.
   * Only private Sheet links are accepted. "Publish to web" links are
   * refused: they make the whole Sheet, submitter emails included,
   * readable by anyone on the internet.
   *   -> { ok: true, id, embedUrl, openUrl } or { ok: false, reason }
   *      reason: 'missing' | 'not-a-sheet' | 'published'
   */
  function sheetLinks(url) {
    var raw = String(url == null ? '' : url).trim();
    if (!raw) return { ok: false, reason: 'missing' };
    var u = parseUrl(raw);
    if (!u || u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return { ok: false, reason: 'not-a-sheet' };
    if (/^\/spreadsheets\/d\/e\//.test(u.pathname) || /\/pub(html)?\/?$/.test(u.pathname)) {
      return { ok: false, reason: 'published' };
    }
    var m = /^\/spreadsheets(?:\/u\/\d+)?\/d\/([A-Za-z0-9_-]{20,})(?:\/|$)/.exec(u.pathname);
    if (!m) return { ok: false, reason: 'not-a-sheet' };
    var gid = /(?:^|[#&?])gid=(\d+)/.exec(u.hash + '&' + u.search);
    var base = 'https://docs.google.com/spreadsheets/d/' + m[1] + '/edit';
    var tab = gid ? '#gid=' + gid[1] : '';
    return { ok: true, id: m[1], embedUrl: base + '?rm=minimal' + tab, openUrl: base + tab };
  }

  /*
   * The whole email for EveryAction, as one HTML document to paste into
   * its HTML editor. Email programs ignore most CSS, so it uses tables
   * and inline styles, 600px wide, with fonts every computer has.
   *   opts.boardUrl  the published board's address (required)
   *   opts.imageUrl  https address of the uploaded preview image (required)
   *   opts.imageAlt  alt text for the image (optional)
   * Returns { html, missing, links: { image, button, items } }.
   * missing lists what's needed first: 'boardUrl' and/or 'imageUrl'.
   */
  // EveryAction (CAN-SPAM) needs an unsubscribe link and the organization's
  // mailing address in every email, as its own merge fields. Only a plain
  // merge code like {{UnsubscribeLink}} is accepted; anything else falls
  // back to the default.
  var FOOTER_DEFAULTS = { unsubscribe: '{{UnsubscribeLink}}', address: '{{OrganizationAddress}}' };
  function mergeCode(v, fallback) {
    var s = String(v == null ? '' : v).trim();
    return /^\{\{\s*[A-Za-z][A-Za-z0-9_.]*\s*\}\}$/.test(s) ? s : fallback;
  }

  function buildEmailHtml(issue, items, opts) {
    opts = opts || {};
    issue = issue || {};
    var boardUrl = isHttpUrl(opts.boardUrl) ? String(opts.boardUrl) : null;
    var imageUrl = isHttpsUrl(opts.imageUrl) && !containsEmail(opts.imageUrl) ? String(opts.imageUrl) : null;
    var f = opts.footer || {};
    var footer = { unsubscribe: mergeCode(f.unsubscribe, FOOTER_DEFAULTS.unsubscribe), address: mergeCode(f.address, FOOTER_DEFAULTS.address) };
    var missing = [];
    if (!boardUrl) missing.push('boardUrl');
    if (!imageUrl) missing.push('imageUrl');

    var text = buildEmail(issue, items, boardUrl);
    var imageLink = text.previewUrl;
    var buttonUrl = boardUrl ? tagUrl(boardUrl, {
      utm_source: 'everyaction',
      utm_medium: 'email',
      utm_campaign: issue.slug,
      utm_content: 'newsletter-button'
    }) : null;
    var alt = opts.imageAlt ? String(opts.imageAlt) : previewAltText(issue, items);
    var recap = weekSummaryOf(issue);
    var title = issue.title || formatDate(issue.date) || '';

    var FONT = 'Arial, Helvetica, sans-serif';
    var esc = escapeHtml;
    function para(t, style) {
      return String(t).split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) {
        return '<p style="margin:0 0 14px;' + style + '">' + esc(p).replace(/\n/g, '<br>') + '</p>';
      }).join('\n');
    }
    var body = 'font-family:' + FONT + ';font-size:16px;line-height:1.55;color:#000000;';
    var h2 = 'margin:0 0 10px;font-family:' + FONT + ';font-size:24px;line-height:1.2;font-weight:bold;color:#000000;';
    var h3 = 'margin:22px 0 8px;font-family:' + FONT + ';font-size:18px;line-height:1.3;font-weight:bold;color:#4254B0;';

    // Items in board order (same as the plain email text).
    var groups = [];
    var byName = {};
    boardOrder(items || []).forEach(function (item) {
      var key = item.category || 'Updates';
      if (!byName[key]) { byName[key] = { name: key, items: [] }; groups.push(byName[key]); }
      byName[key].items.push(item);
    });
    var itemLinks = [];
    var itemsHtml = groups.map(function (g) {
      return g.items.map(function (item) {
        var url = isHttpUrl(item.link) ? emailLink(issue, item) : null;
        if (url) itemLinks.push({ id: item.id, url: url });
        return '<p style="margin:0 0 16px;' + body + '"><strong>' + esc(item.headline) + '</strong><br>' +
          esc(item.summary) +
          (url ? '<br><a href="' + esc(url) + '" target="_blank" style="color:#0068A5;text-decoration:underline;font-weight:bold;">Read more</a>' : '') +
          '</p>';
      }).join('\n');
    }).join('\n');

    var image = imageUrl
      ? '<img src="' + esc(imageUrl) + '" width="568" alt="' + esc(alt) + '" style="display:block;width:100%;max-width:568px;height:auto;border:0;outline:none;text-decoration:none;">'
      : '<p style="margin:0;padding:40px 16px;border:2px dashed #9A9B9A;text-align:center;' + body + '">The news board image goes here once its address is added in the builder.</p>';
    var imageBlock = imageLink && imageUrl
      ? '<a href="' + esc(imageLink) + '" target="_blank" style="display:block;text-decoration:none;">' + image + '</a>'
      : image;
    // A small note above the board: the picture is one link to this issue on the website.
    if (imageLink && imageUrl) {
      imageBlock = '<p style="margin:0 0 10px;font-family:' + FONT + ';font-size:14px;line-height:1.4;color:#4B4F5A;text-align:center;">' +
        'Click any tile on the news board to read this issue on our website.</p>\n' + imageBlock;
    }
    var button = buttonUrl
      ? '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">\n' +
        '<tr><td align="center" bgcolor="#4254B0" style="border-radius:999px;background:#4254B0;">' +
        '<a href="' + esc(buttonUrl) + '" target="_blank" style="display:inline-block;padding:14px 28px;font-family:' + FONT +
        ';font-size:17px;line-height:1.2;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:999px;">Read the full newsletter on our website</a>' +
        '</td></tr>\n</table>'
      : '';
    // The line inbox previews show: the summary's first sentence.
    var firstSentence = recap ? (/^[\s\S]*?[.!?](?=\s|$)/.exec(recap) || [recap])[0] : '';
    var preheader = firstSentence || (title ? '350 Seattle newsletter, ' + title : '350 Seattle newsletter');

    var html =
      '<!doctype html>\n' +
      '<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<meta name="x-apple-disable-message-reformatting">\n' +
      '<title>' + esc('350 Seattle Newsletter' + (title ? ': ' + title : '')) + '</title>\n' +
      '<style>\n@media only screen and (max-width: 620px) {\n  .n350e-wrap { width: 100% !important; }\n  .n350e-pad { padding-left: 16px !important; padding-right: 16px !important; }\n}\n</style>\n' +
      '</head>\n' +
      '<body style="margin:0;padding:0;background:#E8E6E0;">\n' +
      '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc(preheader) + '</div>\n' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#E8E6E0" style="background:#E8E6E0;">\n' +
      '<tr><td align="center" style="padding:24px 8px;">\n' +
      '<table role="presentation" class="n350e-wrap" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:600px;max-width:600px;background:#FFFFFF;border-radius:16px;">\n' +
      // Title
      '<tr><td class="n350e-pad" align="center" style="padding:32px 16px 20px;border-bottom:1px solid #9A9B9A;">\n' +
      '<h1 style="margin:0;font-family:' + FONT + ';font-size:40px;line-height:1.05;font-weight:bold;letter-spacing:-0.5px;color:#000000;">350 Seattle</h1>\n' +
      '<p style="margin:4px 0 6px;font-family:Georgia, \'Times New Roman\', serif;font-style:italic;font-size:32px;line-height:1.1;color:#000000;">Newsletter</p>\n' +
      (title ? '<p style="margin:0;font-family:' + FONT + ';font-size:18px;line-height:1.3;color:#000000;">' + esc(title) + '</p>\n' : '') +
      '</td></tr>\n' +
      // News board image, linked to the board on the website
      '<tr><td class="n350e-pad" style="padding:24px 16px 8px;">\n' + imageBlock + '\n</td></tr>\n' +
      // Summary and items
      '<tr><td class="n350e-pad" style="padding:16px 24px 8px;">\n' +
      '<h2 style="' + h2 + '">' + (recap ? 'In summary&hellip;' : 'In this issue') + '</h2>\n' +
      (recap ? para(recap, body) + '\n' : '') +
      itemsHtml + '\n' +
      '</td></tr>\n' +
      // Button to the newsletter on the website
      (button ? '<tr><td class="n350e-pad" align="center" style="padding:16px 24px 36px;">\n' + button + '\n</td></tr>\n' : '') +
      '</table>\n' +
      // Footer: mailing address and unsubscribe link (EveryAction fills these in)
      '<table role="presentation" class="n350e-wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">\n' +
      '<tr><td class="n350e-pad" align="center" style="padding:20px 24px 8px;font-family:' + FONT + ';font-size:13px;line-height:1.5;color:#4B4F5A;">\n' +
      '<p style="margin:0 0 6px;">350 Seattle<br>' + footer.address + '</p>\n' +
      '<p style="margin:0;">Don&rsquo;t want these emails? ' + footer.unsubscribe + '</p>\n' +
      '</td></tr>\n</table>\n' +
      '</td></tr>\n</table>\n' +
      '</body>\n</html>\n';

    return { html: html, missing: missing, links: { image: imageLink, button: buttonUrl, items: itemLinks } };
  }

  return {
    buildEmailHtml: buildEmailHtml,
    sheetLinks: sheetLinks,
    render: render,
    processCss: processCss,
    fontFaceRules: fontFaceRules,
    sanitizeIssue: sanitizeIssue,
    sanitizeItems: sanitizeItems,
    validate: validate,
    tagUrl: tagUrl,
    SIZES: SIZES,
    customSpan: customSpan,
    customRatio: customRatio,
    SPAN_LIMITS: [MIN_SPAN, MAX_SPAN],
    RATIO_LIMITS: [MIN_RATIO, MAX_RATIO],
    tileSize: tileSize,
    slugify: slugify,
    escapeHtml: escapeHtml,
    isHttpUrl: isHttpUrl,
    isHttpsUrl: isHttpsUrl,
    formatDate: formatDate,
    boardOrder: boardOrder,
    boardLinks: boardLinks,
    buildEmail: buildEmail,
    previewImageLink: previewImageLink,
    previewAltText: previewAltText,
    containsEmail: containsEmail,
    removeEmails: removeEmails,
    driveImageUrl: driveImageUrl,
    wordCount: wordCount,
    LIMITS: { SUMMARY_MAX: SUMMARY_MAX, BLURB_MAX_WORDS: BLURB_MAX_WORDS, MIN_ITEMS: MIN_ITEMS, RECAP_MAX_WORDS: RECAP_MAX_WORDS }
  };
});
