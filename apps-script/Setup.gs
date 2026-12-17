/**
 * Setup.gs  -  350 Newsletter: one-time Sheet and Form builder
 * ------------------------------------------------------------------
 * Two ways to use this file:
 *
 *   A. Brand-new blank Google Sheet in the 350 account (one paste, no copying):
 *      Extensions > Apps Script, delete what's in Code.gs, paste this whole file,
 *      Save, reload the Sheet. Then use the "Newsletter Setup" menu:
 *        1. "Build the tabs (new blank Sheet only)"  - creates Start Here, Teams,
 *           Settings, Lists, Style Guide and Results.
 *        2. Fill in the yellow cells (real teams, real categories).
 *        3. "Create the Form (one time)".
 *
 *   B. The "350 Newsletter Data (template)" Sheet already has the tabs. Make a
 *      copy of it in the 350 account, paste this file in, and skip step 1.
 *
 * "Create the Form":
 *   - Builds the "350 Newsletter Submission" Google Form with the exact
 *     question titles the automation looks for, taking the Team Name and
 *     Category dropdown choices from the Teams and Lists tabs.
 *   - Links the Form to this Sheet, which creates the response tab
 *     ("Form Responses 1"), and adds the Status, Approved, Sent and
 *     Editor Notes headers (K to N).
 *   - If you choose Zapier: also adds the Yes/No dropdowns, the Board Feed
 *     tab, the Submitted This Issue column and the Last Sent setting that the
 *     Zapier version of the guide needs.
 *   - Writes the Form links into the Settings tab.
 *
 * Run "Create the Form" ONCE. Run "Refresh Form dropdowns" whenever the
 * Teams or Lists tab changes. Nothing here reads or sends email.
 *
 * NOTE FOR CLAUDE CODE / FUTURE EDITORS: this project may later get
 * another onOpen() (for example menu.gs in the automation scaffold).
 * Two onOpen functions in one project means only one runs. If you add
 * one, call addSetupMenu_(ui) from it and delete the onOpen below.
 * ------------------------------------------------------------------
 */

var SETUP = {
  FORM_TITLE: '350 Newsletter Submission',
  FORM_DESCRIPTION:
    'Share your team\'s update for the next 350 Seattle newsletter. ' +
    'Your contact email is only used if we need to follow up and is never published.',
  CONFIRMATION: 'Thanks! You\'ll get an email if anything is missing.',
  RESPONSE_TAB: 'Form Responses 1',
  TEAMS_TAB: 'Teams',
  LISTS_TAB: 'Lists',
  SETTINGS_TAB: 'Settings',
  BOARD_TAB: 'Board Feed',
  PROP_FORM_ID: 'FORM_ID',
  START_TAB: 'Start Here',
  STYLE_TAB: 'Style Guide',
  RESULTS_TAB: 'Results',
  PLACEHOLDER_MARK: '(replace)',
  MAX_ROWS: 2000
};

var BLUE = '#0081CC';   // 350 "Clean Air"
var YELLOW = '#FFF4CC'; // cells a person has to edit

function onOpen() {
  addSetupMenu_(SpreadsheetApp.getUi());
}

function addSetupMenu_(ui) {
  var menu = ui.createMenu('Newsletter Setup')
    .addItem('Build the tabs (new blank Sheet only)', 'buildTabs')
    .addItem('Create the Form (one time)', 'createNewsletterForm')
    .addItem('Refresh Form dropdowns', 'refreshFormChoices');
  // markApprovedAsSent lives in Api.gs (the builder's backend); shown once that file is in the project.
  if (typeof markApprovedAsSent === 'function') {
    menu.addSeparator().addItem('Mark approved blurbs as sent', 'markApprovedAsSent');
  }
  // updateForm lives in Admin.gs.
  if (typeof updateForm === 'function') {
    menu.addItem('Update the Form (remove Category and tile size, add examples)', 'updateForm');
  }
  // addOtherTeam lives in Admin.gs.
  if (typeof addOtherTeam === 'function') {
    menu.addItem('Add "Other" to the Form\'s team list', 'addOtherTeam');
  }
  menu.addToUi();
}

/* ================================================================
 * Create the Form
 * ================================================================ */
function createNewsletterForm() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var props = PropertiesService.getDocumentProperties();

  if (props.getProperty(SETUP.PROP_FORM_ID)) {
    ui.alert('The Form already exists',
      'This Sheet already has a Form linked to it (see Form Link on the Settings tab). ' +
      'To change the dropdown choices, use Newsletter Setup > Refresh Form dropdowns.',
      ui.ButtonSet.OK);
    return;
  }

  if (!ss.getSheetByName(SETUP.TEAMS_TAB) || !ss.getSheetByName(SETUP.LISTS_TAB) || !ss.getSheetByName(SETUP.SETTINGS_TAB)) {
    ui.alert('Build the tabs first',
      'This Sheet has no Teams, Lists or Settings tab. Choose Newsletter Setup > Build the tabs (new blank Sheet only), ' +
      'fill in the yellow cells, then run this again.', ui.ButtonSet.OK);
    return;
  }

  var teams = readTeams_(ss);
  var cats = readCategories_(ss);
  var problem = checkChoices_(teams, cats);
  if (problem) {
    ui.alert('Fill in the yellow cells first', problem, ui.ButtonSet.OK);
    return;
  }

  var answer = ui.alert('Which automation will you use?',
    'YES = Google Apps Script (the main path in the Build Guide).\n' +
    'NO = Zapier (adds dropdowns, a Board Feed tab and a few formulas the Zapier version needs).\n\n' +
    'If staff have not decided, choose YES. You can add the Zapier pieces later.',
    ui.ButtonSet.YES_NO);
  var zapier = (answer === ui.Button.NO);

  var warnings = [];
  var form = FormApp.create(SETUP.FORM_TITLE);
  // Remember the Form right away so a half-finished run can't create a second one.
  props.setProperty(SETUP.PROP_FORM_ID, form.getId());

  form.setDescription(SETUP.FORM_DESCRIPTION);
  form.setConfirmationMessage(SETUP.CONFIRMATION);
  // Sign-in must stay off: some team leads have no Google account.
  attempt_(function () { form.setCollectEmail(false); }, 'turn off "Collect email addresses"', warnings);
  attempt_(function () { form.setLimitOneResponsePerUser(false); }, 'turn off "Limit to 1 response"', warnings);
  attempt_(function () { form.setRequireLogin(false); }, 'turn off "Restrict to users in your organization"', warnings);

  addQuestions_(form, teams, cats, warnings);

  // Publish so the link works for anyone. setAcceptingResponses throws on an unpublished form,
  // so publish first.
  attempt_(function () {
    if (typeof form.setPublished === 'function') form.setPublished(true);
  }, 'publish the Form', warnings);
  attempt_(function () { form.setAcceptingResponses(true); }, 'turn on "Accepting responses"', warnings);

  // Link to this Sheet. Google adds a new response tab; find it by comparing tab names.
  var before = tabNames_(ss);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  var responseSheet = findNewTab_(ss, before);
  if (!responseSheet) {
    warnings.push('Couldn\'t find the new response tab. Open the Form, choose Responses > Link to Sheets, and pick this Sheet.');
  } else {
    prepareResponseTab_(responseSheet, zapier);
    if (responseSheet.getName() !== SETUP.RESPONSE_TAB) {
      warnings.push('The response tab is named "' + responseSheet.getName() + '", not "' + SETUP.RESPONSE_TAB +
        '". The automation looks for "' + SETUP.RESPONSE_TAB + '". Rename the tab' +
        (zapier ? ', and update the tab name in the Board Feed and Teams formulas' : '') + '.');
    }
  }

  writeFormLinks_(ss, form);
  if (zapier) addZapierPieces_(ss, responseSheet ? responseSheet.getName() : SETUP.RESPONSE_TAB);

  var msg = 'The Form is ready.\n\nForm link (share this): ' + form.getPublishedUrl() +
    '\n\nBoth links are saved on the Settings tab. The Form was created in this account\'s My Drive; ' +
    'move it into your newsletter folder if you like.\n\nNext: open the Form link in a private window, ' +
    'submit a test response, then delete the test row.';
  if (warnings.length) msg += '\n\nCheck these by hand:\n- ' + warnings.join('\n- ');
  ui.alert('Done', msg, ui.ButtonSet.OK);
}

/* ================================================================
 * Refresh the dropdown choices after Teams or Lists change
 * ================================================================ */
function refreshFormChoices() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var form = getLinkedForm_(ss);
  if (!form) {
    ui.alert('No Form found', 'Run Newsletter Setup > Create the Form (one time) first.', ui.ButtonSet.OK);
    return;
  }
  var teams = readTeams_(ss);
  var cats = readCategories_(ss);
  var problem = checkChoices_(teams, cats);
  if (problem) {
    ui.alert('Fill in the yellow cells first', problem, ui.ButtonSet.OK);
    return;
  }
  var updated = [];
  form.getItems(FormApp.ItemType.LIST).forEach(function (item) {
    var title = item.getTitle();
    if (title === 'Team Name') { item.asListItem().setChoiceValues(teamChoices_(teams)); ensureOtherQuestion_(form, item); updated.push('Team Name (' + teams.length + ' + Other)'); }
  });
  ui.alert('Dropdowns refreshed', updated.length ? 'Updated: ' + updated.join(', ') + '.' :
    'No Team Name dropdown found on the Form. Did someone rename the question?', ui.ButtonSet.OK);
}

/* ================================================================
 * Questions (titles must match exactly; the automation finds columns by title)
 * ================================================================ */
function addQuestions_(form, teams, cats, warnings) {
  var teamItem = form.addListItem().setTitle('Team Name').setChoiceValues(teamChoices_(teams)).setRequired(true)
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Team Name'] : ''));
  ensureOtherQuestion_(form, teamItem);

  var email = form.addTextItem().setTitle('Contact Email')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Contact Email'] : 'Used only for follow-up. It is never published.')).setRequired(true);
  validate_(email, 'Contact Email', warnings, function () {
    return FormApp.createTextValidation().setHelpText('Please enter a valid email address.').requireTextIsEmail().build();
  });


  var headline = form.addTextItem().setTitle('Headline')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Headline'] : 'Up to 70 characters. Say what to do or what happened.')).setRequired(true);
  validate_(headline, 'Headline (70-character limit)', warnings, function () {
    return FormApp.createTextValidation().setHelpText('Please keep the headline to 70 characters or fewer.')
      .requireTextLengthLessThanOrEqualTo(70).build();
  });

  var summary = form.addParagraphTextItem().setTitle('One-Sentence Summary')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['One-Sentence Summary'] : 'One sentence, up to 160 characters.')).setRequired(true);
  validate_(summary, 'One-Sentence Summary (160-character limit)', warnings, function () {
    return FormApp.createParagraphTextValidation().setHelpText('Please keep the summary to 160 characters or fewer.')
      .requireTextLengthLessThanOrEqualTo(160).build();
  });

  var blurb = form.addParagraphTextItem().setTitle('Blurb')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Blurb'] : 'Up to 150 words. The first sentence should say what and when.')).setRequired(true);
  validate_(blurb, 'Blurb (1,000-character limit)', warnings, function () {
    return FormApp.createParagraphTextValidation().setHelpText('Please keep the blurb to 1,000 characters (about 150 words) or fewer.')
      .requireTextLengthLessThanOrEqualTo(1000).build();
  });

  var link = form.addTextItem().setTitle('Link')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Link'] : 'Where "Read more" goes. Start with https://')).setRequired(true);
  validate_(link, 'Link', warnings, function () {
    return FormApp.createTextValidation().setHelpText('Please enter a full web address, starting with https://')
      .requireTextIsUrl().build();
  });

  var image = form.addTextItem().setTitle('Image Link')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Image Link'] : 'Optional. A direct link to the picture.')).setRequired(false);
  validate_(image, 'Image Link', warnings, function () {
    return FormApp.createTextValidation().setHelpText('Please enter a full web address, or leave this blank.')
      .requireTextIsUrl().build();
  });

  form.addTextItem().setTitle('Image Description')
    .setHelpText((typeof ADMIN === 'object' && ADMIN.QUESTION_HELP ? ADMIN.QUESTION_HELP['Image Description'] : 'Optional. Describe the picture for screen reader users.'))
    .setRequired(false);
}

/* ================================================================
 * Response tab and the K to N columns
 * ================================================================ */
function prepareResponseTab_(sheet, zapier) {
  var heads = ['Status', 'Approved', 'Sent', 'Editor Notes'];
  sheet.getRange(1, 11, 1, 4).setValues([heads]).setFontWeight('bold');
  if (zapier) {
    // Dropdowns, not checkboxes: checkboxes filled down a column can make Google Forms add new
    // responses below them. Empty dropdowns don't.
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).setAllowInvalid(false).build();
    sheet.getRange(2, 12, SETUP.MAX_ROWS, 2).setDataValidation(rule);
  }
  sheet.setFrozenRows(1);
}

/* ================================================================
 * Zapier-only pieces (Build Guide, Appendix A1)
 * ================================================================ */
function addZapierPieces_(ss, responseName) {
  var q = "'" + responseName + "'";

  // Last Sent setting
  var settings = ss.getSheetByName(SETUP.SETTINGS_TAB);
  if (settings && findRow_(settings, 'Last Sent') === 0) {
    settings.appendRow(['Last Sent', '', 'Type the date you send each issue. Teams that submitted after this date show as submitted.']);
    var row = settings.getLastRow();
    settings.getRange(row, 2).setValue(new Date(2026, 0, 1)).setNumberFormat('yyyy-mm-dd');
    settings.getRange(row, 1).setFontWeight('bold');
  }

  // Teams column E
  var teams = ss.getSheetByName(SETUP.TEAMS_TAB);
  if (teams) {
    teams.getRange('E1').setValue('Submitted This Issue').setFontWeight('bold');
    teams.setColumnWidth(5, 170);
    var f = '=IF(A2="","",COUNTIFS(' + q + '!B:B,A2,' + q + '!A:A,">"&VLOOKUP("Last Sent",Settings!A:B,2,FALSE))>0)';
    teams.getRange('E2').setFormula(f);
    teams.getRange('E2').copyTo(teams.getRange('E3:E200'));
  }

  // Board Feed tab: approved, unsent rows, leaving out column C (Contact Email)
  var feed = ss.getSheetByName(SETUP.BOARD_TAB) || ss.insertSheet(SETUP.BOARD_TAB);
  feed.getRange('A1').setFormula(
    '=QUERY(' + q + '!A1:N, "select A,B,D,E,F,G,H,I,J where L = \'Yes\' and K = \'Approved\' and (M is null or M <> \'Yes\')", 1)');
}

/* ================================================================
 * Build the tabs (only creates tabs that don't exist yet; never overwrites)
 * ================================================================ */
function buildTabs() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var made = [];

  if (!ss.getSheetByName(SETUP.START_TAB)) {
    var first = ss.getSheets()[0];
    var start;
    if (ss.getSheets().length === 1 && first.getLastRow() === 0) {
      first.setName(SETUP.START_TAB); // a brand-new Sheet has one empty tab; reuse it
      start = first;
    } else {
      start = ss.insertSheet(SETUP.START_TAB, 0);
    }
    buildStart_(start);
    made.push(SETUP.START_TAB);
  }

  [[SETUP.TEAMS_TAB, buildTeams_],
   [SETUP.SETTINGS_TAB, buildSettings_],
   [SETUP.LISTS_TAB, buildLists_],
   [SETUP.STYLE_TAB, buildStyle_],
   [SETUP.RESULTS_TAB, buildResults_]].forEach(function (t) {
    if (ss.getSheetByName(t[0])) return;
    t[1](ss.insertSheet(t[0], ss.getNumSheets()));
    made.push(t[0]);
  });

  ss.setActiveSheet(ss.getSheetByName(SETUP.START_TAB));
  ui.alert(made.length ? 'Tabs built' : 'Nothing to build',
    made.length ? 'Created: ' + made.join(', ') + '.\n\nNext: fill in the yellow cells on the Teams, Lists and Settings tabs, ' +
      'then choose Newsletter Setup > Create the Form (one time).' :
      'All the tabs already exist. Nothing was changed.', ui.ButtonSet.OK);
}

function header_(sh, labels) {
  sh.getRange(1, 1, 1, labels.length).setValues([labels])
    .setBackground(BLUE).setFontColor('#FFFFFF').setFontWeight('bold');
}

function widths_(sh, list) {
  list.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
}

function note_(range) {
  range.setFontStyle('italic').setFontColor('#555555').setWrap(true).setVerticalAlignment('top');
}

function buildStart_(sh) {
  sh.setHiddenGridlines(true);
  sh.getRange('A1').setValue('350 Newsletter Data: setup').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2:B2').merge().setWrap(true).setVerticalAlignment('top').setValue(
    'This Sheet holds the newsletter\'s team list, settings, style rules and results. ' +
    'The "Newsletter Setup" menu (next to Help) builds the submission Form from the Teams and Lists tabs.');
  sh.setRowHeight(2, 48);

  var steps = [
    ['Fill in the yellow cells',
     'Teams tab: 350\'s real teams, one per row, Active = Yes. Lists tab: the section names on the news board. ' +
     'Settings tab: Coordinator Email and the dates. The Form\'s dropdowns come from the Teams and Lists tabs, so finish these first.'],
    ['Create the Form',
     'Newsletter Setup > Create the Form (one time). Google asks you to authorize the script: choose this account, then ' +
     'Advanced > Go to project > Allow. It asks whether you are using Apps Script or Zapier for the automation. ' +
     'If staff haven\'t decided, choose Apps Script; the Zapier pieces can be added later.'],
    ['Test the Form signed out',
     'The Settings tab now shows the Form link. Open it in a private window where you aren\'t signed in to Google, submit a test response, ' +
     'and check that a row appears in the new response tab. Then delete the test row. If Google asks respondents to sign in, open the ' +
     'Form\'s edit link, go to Settings > Responses, and turn off any "Restrict to users in ..." option.'],
    ['Lock it down',
     'Share the Sheet and the Form only with the named volunteers who will edit, never "anyone with the link" (this Sheet will hold email addresses). ' +
     'On the response tab, protect row 1 and the Status column (Data > Protect sheets and ranges).'],
    ['Keep going',
     'The automation (reminders, blurb check, builder site, WordPress posting) comes from the Build Guide. When teams or categories change, ' +
     'edit the tab and choose Newsletter Setup > Refresh Form dropdowns.']
  ];
  sh.getRange(4, 1, 1, 2).setValues([['Step', 'What to do']]).setBackground(BLUE).setFontColor('#FFFFFF').setFontWeight('bold');
  steps.forEach(function (s, i) {
    var r = 5 + i;
    sh.getRange(r, 1).setValue(i + 1).setFontWeight('bold').setFontColor(BLUE).setHorizontalAlignment('center').setVerticalAlignment('top');
    sh.getRange(r, 2).setValue(s[0] + '\n' + s[1]).setWrap(true).setVerticalAlignment('top');
    sh.setRowHeight(r, 100);
  });

  var tabs = [
    ['Teams', 'One row per team that should submit each issue. The Form\'s Team Name dropdown and the reminders read this.'],
    ['Settings', 'Deadline, issue title and slug, coordinator email, reminder timing, and the Form links.'],
    ['Lists', 'The category names that appear in the Form\'s Category dropdown.'],
    ['Style Guide', 'The rules volunteers edit blurbs against.'],
    ['Results', 'Filled in by hand after each send.'],
    ['(response tab)', 'Created by "Create the Form". Google names it "Form Responses 1". Don\'t rename it; the automation looks for that name.']
  ];
  var t0 = 5 + steps.length + 1;
  sh.getRange(t0, 1).setValue('Tabs').setFontWeight('bold').setFontColor(BLUE);
  sh.getRange(t0 + 1, 1, tabs.length, 2).setValues(tabs).setWrap(true).setVerticalAlignment('top');
  sh.getRange(t0 + 1, 1, tabs.length, 1).setFontWeight('bold');
  widths_(sh, [120, 760]);
}

function buildTeams_(sh) {
  header_(sh, ['Team Name', 'Lead Name', 'Lead Email', 'Active']);
  sh.getRange(2, 1, 3, 4).setValues([
    ['Example Team 1 (replace)', '', '', 'Yes'],
    ['Example Team 2 (replace)', '', '', 'Yes'],
    ['Example Team 3 (replace)', '', '', 'Yes']
  ]).setBackground(YELLOW);
  sh.getRange('D2:D200').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).setAllowInvalid(false).build());
  sh.getRange('F1').setValue('Replace the yellow example rows. Set Active to No to take a team off the Form and the reminders ' +
    'without deleting it. Lead Email is private; it is only used for reminders.');
  note_(sh.getRange('F1'));
  widths_(sh, [250, 170, 250, 80, 30, 420]);
  sh.setFrozenRows(1);
}

function buildSettings_(sh) {
  header_(sh, ['Setting', 'Value', 'Notes']);
  var rows = [
    ['Deadline', '', 'Next submission deadline, as a date (for example 2026-12-11).'],
    ['Issue Title', '', 'Title of the issue being collected, for example "December 2026".'],
    ['Issue Slug', '', 'Lowercase, hyphens only, used in the website address, for example 2026-12-newsletter.'],
    ['Coordinator Email', '', 'Who gets the summary of who has and hasn\'t submitted. Use a shared address if there is one.'],
    ['First Reminder Days', 5, 'Days before the deadline that the first reminder goes to every team.'],
    ['Form Link', '', 'Filled in by "Create the Form". This is the link volunteers use to submit.'],
    ['Form Edit Link', '', 'Filled in by "Create the Form". Only editors can open this one.']
  ];
  sh.getRange(2, 1, rows.length, 3).setValues(rows).setVerticalAlignment('top');
  sh.getRange(2, 1, rows.length, 1).setFontWeight('bold');
  note_(sh.getRange(2, 3, rows.length, 1));
  sh.getRange('B2:B6').setBackground(YELLOW);
  sh.getRange('B2').setNumberFormat('yyyy-mm-dd');
  widths_(sh, [170, 340, 560]);
  sh.setFrozenRows(1);
}

function buildLists_(sh) {
  header_(sh, ['Category']);
  sh.getRange(2, 1, 3, 1).setValues([
    ['Example Category 1 (replace)'], ['Example Category 2 (replace)'], ['Example Category 3 (replace)']
  ]).setBackground(YELLOW);
  sh.getRange('C1').setValue('Replace the yellow rows with the section names on 350\'s news board, one per row. They become the Form\'s ' +
    'Category dropdown, in this order, and the categories the builder site groups by. Add as many rows as you need; blank rows are ignored.');
  note_(sh.getRange('C1'));
  widths_(sh, [280, 30, 520]);
  sh.setFrozenRows(1);
}

function buildStyle_(sh) {
  header_(sh, ['Rule']);
  sh.getRange(2, 1, 5, 1).setValues([
    ['Headline: up to 70 characters, sentence case, says what to do or what happened.'],
    ['Summary: exactly one sentence, up to 160 characters, understandable on its own in an email.'],
    ['Blurb: up to 150 words, short paragraphs, the first sentence says what and when.'],
    ['Spell out an acronym the first time, and avoid all caps.'],
    ['Every link opens, uses https, and goes to the page the blurb describes.']
  ]).setWrap(true).setVerticalAlignment('top');
  sh.getRange('A8').setValue('These are starting rules. Replace them with 350\'s own if it has them.');
  note_(sh.getRange('A8'));
  widths_(sh, [720]);
  sh.setFrozenRows(1);
}

function buildResults_(sh) {
  header_(sh, ['Issue', 'Link', 'EveryAction Clicks', 'Website Visits', 'Notes']);
  widths_(sh, [180, 320, 150, 130, 360]);
  sh.setFrozenRows(1);
}

/* ================================================================
 * Helpers
 * ================================================================ */
function readTeams_(ss) {
  var sh = ss.getSheetByName(SETUP.TEAMS_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  var out = [];
  rows.forEach(function (r) {
    var name = String(r[0]).trim();
    var active = String(r[3]).trim().toLowerCase();
    if (name && active !== 'no' && active !== 'false' && out.indexOf(name) === -1) out.push(name);
  });
  return out;
}

function readCategories_(ss) {
  var sh = ss.getSheetByName(SETUP.LISTS_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var out = [];
  vals.forEach(function (r) {
    var v = String(r[0]).trim();
    if (v && out.indexOf(v) === -1) out.push(v);
  });
  return out;
}

// The Form no longer asks for a category, so only the teams are checked.
function checkChoices_(teams) {
  var msgs = [];
  if (!teams.length) msgs.push('The Teams tab has no active teams.');
  var marker = SETUP.PLACEHOLDER_MARK;
  var hasExample = function (list) { return list.some(function (v) { return v.indexOf(marker) !== -1; }); };
  if (hasExample(teams)) msgs.push('The Teams tab still has an example row marked "' + marker + '". Replace it with a real team or set Active to No.');
  return msgs.join('\n');
}

function getLinkedForm_(ss) {
  var id = PropertiesService.getDocumentProperties().getProperty(SETUP.PROP_FORM_ID);
  if (id) {
    try { return FormApp.openById(id); } catch (e) { /* fall through */ }
  }
  var url = valueOf_(ss.getSheetByName(SETUP.SETTINGS_TAB), 'Form Edit Link');
  if (url) {
    try { return FormApp.openByUrl(url); } catch (e) { /* fall through */ }
  }
  return null;
}

function writeFormLinks_(ss, form) {
  var sh = ss.getSheetByName(SETUP.SETTINGS_TAB);
  if (!sh) return;
  setValueFor_(sh, 'Form Link', form.getPublishedUrl());
  setValueFor_(sh, 'Form Edit Link', form.getEditUrl());
}

function findRow_(sh, key) {
  var last = sh.getLastRow();
  if (last < 1) return 0;
  var col = sh.getRange(1, 1, last, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (String(col[i][0]).trim() === key) return i + 1;
  }
  return 0;
}

function valueOf_(sh, key) {
  if (!sh) return '';
  var row = findRow_(sh, key);
  return row ? String(sh.getRange(row, 2).getValue()).trim() : '';
}

function setValueFor_(sh, key, value) {
  var row = findRow_(sh, key);
  if (!row) {
    sh.appendRow([key, value]);
    return;
  }
  sh.getRange(row, 2).setValue(value);
}

function tabNames_(ss) {
  return ss.getSheets().map(function (s) { return s.getName(); });
}

function findNewTab_(ss, beforeNames) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (beforeNames.indexOf(sheets[i].getName()) === -1) return sheets[i];
  }
  return null;
}

function attempt_(fn, what, warnings) {
  try { fn(); } catch (e) { warnings.push('Couldn\'t ' + what + ' automatically (' + e.message + '). Do it in the Form\'s settings.'); }
}

function validate_(item, label, warnings, build) {
  try {
    item.setValidation(build());
  } catch (e) {
    warnings.push('Couldn\'t set the rule on ' + label + ' (' + e.message + '). Set it by hand in the Form.');
  }
}
