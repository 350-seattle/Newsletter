# Build progress (handoff notes)

Working notes so anyone (or any session) can pick up where the last one
stopped. Updated and committed after every milestone. The plan this
follows is the "Newsletter Builder" brief; decisions are listed below.

## Where it lives

Repository: https://github.com/350-seattle/Newsletter (remote `origin`, GitHub organization 350-seattle). Moved there on 2026-11-23 with full history and the reference/ folder. The old copy, cody-trinkaus/NewsletterBuilder (remote `personal`), is no longer updated.
Addresses in config.js, README and dist/ already point at the new site.
Site once GitHub Pages is on: https://350-seattle.github.io/Newsletter/

## How to check the state quickly

```
git status && git log --oneline -5
node --test tests/                 # unit tests (expect all pass)
node tools/build-dist.js           # regenerates dist/
cd tests/e2e && npm install && node run.mjs   # browser checks 1-10
```

## Milestones

- [x] Reference materials and brand guide (`reference/`)
- [x] Board renderer, styles, sample data, fonts, vendored html-to-image
- [x] Builder page (4 steps), app logic
- [x] Unit tests (`tests/*.test.js`) for checks 2 and 7
- [x] Browser test runner (`tests/e2e/run.mjs`) for checks 1-10
- [x] Check 9 fixed (the test read the previous scenario's message; app behavior was correct)
- [x] README.md for volunteers
- [x] Visual review: fixed category overflow in narrow tiles, centered text tiles, capped open-tile image height
- [x] Final full run: 25/25 unit tests, 10/10 browser checks; committed and pushed
- [x] (Owner) GitHub Pages on; APPS_SCRIPT_URL, GOOGLE_CLIENT_ID and SHEET_URL set in config.js (2026-11-27)

### Done: weekly summary (requested 2026-11-16)
The volunteer writes "everything happening this week" in the builder.
- [x] render-board.js: `issue.weekSummary` (sanitized, emails removed) rendered as an "In summary…" section under the grid (`.n350-recap`); added to the top of the email text; validate warns if empty, over 120 words, or contains web addresses (untracked)
- [x] board.css: `.n350-recap` styles
- [x] index.html/app.js: textarea in step 2 above the arrange list (static, not rebuilt), live word count, saved in sessionStorage as `state.weekSummary`; optional prefill from `issue.weekSummary` in the Apps Script reply
- [x] tests (28 unit; e2e check 1 types, refreshes, checks preview/email/download), README, dist rebuild, commit

### Done: Google Sheet panel (requested 2026-11-19)
Embed the submissions Sheet in the builder so the volunteer can review/approve without leaving it. No Sheet login yet, so it must work as a placeholder.
- [x] config.js `SHEET_URL` (blank = placeholder). Only normal private links (`/spreadsheets/d/<id>/...`); refuse "Publish to web" links (`/d/e/`, `pubhtml`) because they make the whole Sheet, including submitter emails, public
- [x] render-board.js `sheetLinks(url)`: pure, returns embed src (`/edit?rm=minimal`, keeps `#gid`) + open-in-new-tab link, or a reason
- [x] index.html/app.js/app.css: collapsible panel in step 1 under the load form (iframe loads only when opened); placeholder box when unset; "Open the Google Sheet" link in step 2 text
- [x] tests: unit for sheetLinks; e2e extra check (placeholder; iframe src/title with a faked SHEET_URL); README; commit

### Done: sign in with 350 email instead of access token (requested 2026-11-19)
Replaces the pasted token everywhere.
- [x] Google OpenID sign-in without any Google script (no-CDN rule): popup to `GOOGLE_AUTH_URL` with `response_type=id_token`, `hd=EMAIL_DOMAIN`, random `state` + `nonce`; `auth-callback.html/.js` (same origin) sends the result back via BroadcastChannel + opener.postMessage, clears its own URL, closes
- [x] app.js: credential `{idToken, name, domain, exp}` in memory only; checks state, nonce, aud, exp, email domain (UX only; server must verify); requests send `idToken` instead of `token`; sign in again when expired; sign out button; popup-blocked and wrong-account messages
- [x] config.js: `GOOGLE_CLIENT_ID` (blank = sign-in not set up yet), `EMAIL_DOMAIN` ('350seattle.org', assumed), `GOOGLE_AUTH_URL` (tests override)
- [x] README: volunteer wording; one-time Google Cloud setup (OAuth client, origins, redirect URIs); Apps Script must verify the ID token via tokeninfo (aud, email_verified, hd)
- [x] tests: app-safety (no credential in storage/URL/log), e2e fake Google sign-in endpoint on the test server; checks 8/9 use sign-in; wrong-domain test

## Last known results (browser checks)

All 20 PASS (10 from the brief; 11 Sheet and sign-in; 12 posts and drafts; 13 EveryAction email; 14 card over the board; 15-20 Setup and reminders). Lighthouse a11y 100/100 (preview, board, Setup page). 64 unit tests pass. (2026-12-03)

## Decisions made (approved plan)

- Collapsed tile: image plus a caption strip (team, category, headline). No-image items are solid Clean Ocean tiles.
- Open tile spans the full row in Clean Ocean, image left, text right (`<details>`, no JavaScript).
- Featured tile is first and spans 2 columns.
- Link text uses `#0068A5` (Clean Air darkened) because `#0081CC` fails WCAG AA on Foggy.
- Fonts: Cal Sans (real, OFL), Fraunces and Montserrat as stand-ins, vendored into `fonts/`. The licensed fonts can be switched on in `config.js`.
- The sign-in (Google ID token) lives in memory only (not sessionStorage). The access token was replaced by 350 email sign-in on 2026-11-19.
- `styles/board.css` is the single source for the board's look; `dist/` is generated.

## Open questions for the owner

- Is 350 Seattle's email domain `350seattle.org`, and are those Google Workspace accounts? Sign-in assumes both (`EMAIL_DOMAIN` in config.js).
- Google Cloud OAuth client (see README "One-time setup") and the Apps Script's ID-token check still need to be done by someone with 350 Workspace access.
- The Sheet holds submitter emails; it shows inside the builder only to people it is shared with. Consider moving contact emails to a separate tab.

### Done: five steps, Sheet as step 2 (requested 2026-11-19)
New order: 1 Sign in, 2 Review in the Sheet (+ "Load approved blurbs" at the bottom), 3 Arrange, 4 Final check, 5 Publish and share.
- [x] index.html: split step 1; renumber sections/ids/data-step/data-goto (old 2,3,4 -> 3,4,5)
- [x] app.js: steps 1-2 always reachable, 3-5 need data; loading goes to 3; saved-state version 2 (old saves are ignored); clamps to 5
- [x] app.css: 5-step indicator (wraps on phones)
- [x] tests/e2e/run.mjs: renumber steps; README: five steps
- [x] full test run, commit

### Done: Sheet protected by sign-in (requested 2026-11-19)
- [x] app.js renderSheetPanel: three modes, placeholder (no SHEET_URL) / locked (signed out: sign-in button, no iframe, no Sheet link anywhere) / frame (signed in). Re-render only when the mode changes; sign-out and expiry (timer at exp) remove the iframe
- [x] e2e check 11: locked with SHEET_URL set and signed out (no iframe, no docs.google.com request), unlocks after signing in from the panel, locks again on sign out
- [x] README; commit

### Done: publishing as WordPress posts (2026-11-25)
Backend now publishes each issue as a post in the Newsletters category; reply `{ok, url, postId, status}` ("publish" | "draft"); dated addresses (e.g. /2026/12/06/dec-26-newsletter/); drafts return `?p=123` preview links; slugs like `dec-26-newsletter`; re-publish updates within 45 days, refused after (plain error).
- [x] Remove BOARD_BASE_URL (config, README, app). `boardUrl()` = `state.publishedUrl` or null. Step 5 image link: "Publish first…" message until published (live); no guessed link anywhere
- [x] `status`: draft (or `?p=` in url) → draft message + "Draft" label, never "live", no image link for the email; missing status = published. Saved as `state.publishedStatus`
- [x] Demo: made-up dated example.org address. Confirm dialog: 45-day wording
- [x] Slugs `dec-26-newsletter` in sample data, docs, tests (utm_campaign); download names avoid "newsletter-…-newsletter"
- [x] Tests: utm.test, e2e mock reply with dated url + status; new e2e check 12 (no link before publishing; draft message; live message + link)
- [x] README, full test run, commit, push

Also fixed on 2026-11-25: step numbers left over from the five-step change in messages ("fix the problems in step 3" now step 4, "leave items out / write the summary in step 2" now step 3).

### Done: Google sign-in client added (2026-11-25)
- GOOGLE_CLIENT_ID set in config.js (public ID, not a secret). Checked against Google: the live redirect URI https://350-seattle.github.io/Newsletter/auth-callback.html is accepted; http://localhost:8000/auth-callback.html is NOT registered (only needed for local testing).
- Browser check 11 now blanks the client ID itself to test the "not set up yet" state.
- Still open: confirm volunteers sign in with @350seattle.org (EMAIL_DOMAIN); the Apps Script needs the same client ID for its token check.

### Done: Sheet address added (2026-11-25)
- SHEET_URL set in config.js. Signed out of Google, the Sheet answers 401 (sharing is restricted, good) and sends no frame-blocking header, so it can show in the step 2 panel for signed-in volunteers with access.

### Done: page scrolls while the cursor is over the Sheet (requested 2026-11-25)
Wheel scrolling over the Sheet frame chains to the page when Google's Sheet doesn't use it. Fix: while a mouse/pen pointer is over the frame (pointerover/pointerout on the iframe, plus any pointermove or wheel in the page outside it), add `nb-scroll-locked` to <html> (overflow hidden; `scrollbar-gutter: stable` so nothing shifts). Unlock on leaving step 2 or when the frame is removed. Touch is unchanged.
- [x] e2e check 11: wheel over the Sheet doesn't move the page; wheel elsewhere still does (write first, confirm it fails)
- [x] app.js + app.css fix, tests pass, README note, commit
- Result: the browser test reproduced it (page moved 301px under the Sheet); after the fix it moves 0px, the page still scrolls elsewhere, and nothing shifts sideways. 31 unit tests, 12/12 browser checks pass.

### Done: Apps Script connected (2026-11-27)
- APPS_SCRIPT_URL set. Checked from outside Google: a text/plain POST is redirected to script.googleusercontent.com, answers JSON with Access-Control-Allow-Origin: *, and refuses a fake idToken with {ok:false, error:"Please sign in again.", reauth:true}.
- Earlier the deployment was limited (answered 401 "Page Not Found"); fixed by redeploying with Who has access: Anyone.
- Next: a real end-to-end run (sign in, load approved blurbs, publish as draft, check on WordPress).

### Done: preview image = news board tiles only (requested 2026-11-27)
- [x] makePng captures only `.n350-grid` (the rounded tile panel) at 600 CSS px, 2x = 1200 px; no masthead, date, "News Board" heading or "In summary…"
- [x] help text + README; e2e check 6 also checks the image starts and ends inside the tile panel (Foggy background), not on the white masthead/summary
- [x] tests, commit
- Note: the image tool paints its background colour onto the captured element, so the panel is wrapped in a white div and the wrapper is captured (otherwise the Foggy panel came out white). Result 1200 x 2568 px for the sample. 31 unit tests, 12/12 browser checks.

### Done: full EveryAction email HTML (requested 2026-11-27)
Builder writes a complete email per issue: masthead + issue title, the board image (links to the published board), "In summary…" + weekly summary, items by category (headline, summary, Read more), and a bottom button to the newsletter on the website.
- [x] render-board.js `buildEmailHtml(issue, items, {boardUrl, imageUrl, imageAlt})`: full email document, tables + inline styles, 600px, escaped, https image only; button link `utm_content=newsletter-button` (everyaction/email/<slug>); image link = preview-image rule; items = existing Read more rule
- [x] step 5 card "E. Email for EveryAction": image-address field (uploaded PNG's https address, saved in session), Copy email HTML, Download email HTML, sandboxed preview; disabled with a plain reason until the board is published (live) and the image address is set
- [x] tests: unit (structure, safety, UTM rules incl. button), e2e (live publish → image address → download → links); README; commit
- Result: 34 unit tests; 13/13 browser checks (new check 13 downloads the email and checks title, linked image, Read more count, button last). Screenshot reviewed (tests/e2e/output/everyaction-email.png).

### Done: sample mode publishes a private draft (requested 2026-11-28)
- [x] When sign-in and APPS_SCRIPT_URL are set, sample-mode "Publish" signs in and sends `{action:"publishDraft", idToken, slug:"sample-<slug>", title:"Sample (not public): <title>", html}`. A backend without publishDraft refuses it ("not recognized"), so nothing can go public by accident; builder explains the Apps Script update. A reply that isn't a draft is reported as an error. Not set up = the old pretend publish.
- [x] Apps Script addition (user pastes): doPost handles publishDraft → publishBoard_(body, user, true): always draft, never touches a published post
- [x] tests: e2e check 1 uses the fake backend (publishDraft, sample slug/title, Draft label); check 5 uses the not-set-up config (pretend publish); app-safety; README; commit
- Apps Script addition written in README ("Sample drafts"); the owner pastes it in Api.gs + Wordpress.gs and redeploys. Until then the builder says the script needs updating and sends nothing.
- Result: 35 unit tests, 13/13 browser checks (check 1 now does a real-backend sample draft against the fake server; check 8 counts only its own sign-ins).

### Done: full Apps Script files in the repo (requested 2026-11-28)
- [x] apps-script/Api.gs and apps-script/Wordpress.gs: the owner's current files (as pasted 2026-11-27) + the publishDraft addition. No secrets (settings stay in Script Properties). Setup.gs unchanged, not copied.
- [x] tests/apps-script.test.js: runs the .gs code in Node with fake Google/WordPress services (draft only, sample- slug, never touches a published post; normal publish unchanged; sign-in checks)
- [x] README pointer, commit
- Result: 43 unit tests (8 new for the backend). The owner still has to paste the two files into the Apps Script project and deploy a new version.

### Apps Script deployment changed (2026-11-28)
- APPS_SCRIPT_URL now the deployment AKfycbyZ2FKS… (made with "New deployment" after pasting apps-script/*.gs, so it has publishDraft). Checked: public access, JSON, refuses a fake sign-in. The old deployment AKfycbxTWQF4… still runs the old code; the owner can archive it in Manage deployments. Next time, update the existing deployment (pencil → New version) to keep the address.

### Done: open tile = card over the whole board, × and click-outside to close (requested 2026-11-28)
No JavaScript allowed in the board, so pure CSS on <details>:
- `.n350-grid` is the positioning box. When a tile is open, `summary::before` is a dim backdrop over the whole board (clicking it = clicking the summary = closes). `.n350-body` covers the board (pointer-events none) and holds a sticky `.n350-card` (stays in view while scrolling; inner panel scrolls). The × is a visual just above the card's top-right corner with pointer-events none, so a click on it lands on the backdrop and closes. Keyboard: focus ring shows on the × while the summary has focus.
- The card repeats the image/team/headline (aria-hidden; the summary already says them) + blurb + button. The tile stays in place under the backdrop; no more full-row expansion.
- [x] render-board.js body markup; board.css overlay styles (remove old open-tile styles); dist rebuild
- [x] tests: unit markup; e2e new check 14 with JS off (card covers the board, card in view for a low tile, × closes, click outside closes, Enter/Space still toggle); screenshots reviewed
- [x] README, commit
- The card holder runs 100vh past the board bottom so a card from a low tile fits on a phone screen (it may overlap content just below the board while open). The board corners are rounded, so clicks in the very corners hit the panel, not the backdrop.
- Result: 43 unit tests; 14/14 browser checks (new check 14 at 1280 and 375 px, JS off). Screenshots reviewed. Lighthouse a11y still 100.

### Done: Setup and reminders area (2026-12-03)
Admins run the Sheet, Form, teams, sections and reminders from the builder. Backend contract in the prompt (README appendix once done). Builder side only; proven with a fake backend.
Design:
- `setup-helpers.js` (UMD `N350Setup`, pure): slug from title, email-list parsing, team/issue/reminder/section validation, placeholder rendering. Unit tested.
- `setup-fake.js` (UMD `N350SetupFake`): in-memory implementation of the contract. Used by sample mode in the browser (nothing sent) and by tests/e2e/run.mjs's fake endpoint (state kept between calls; switches for formUpdated:false, forbidden, reauth, needsForce).
- `setup.js`: the setup page (hash `#setup`), sections in the prompt's order, each a labeled region with its own save + announced status; send preview dialog; dirty tracking + leave warnings.
- app.js: `me` after sign-in (+ `you` from items), header link for admins, view switching that keeps the arrangement, callScript carries forbidden/needsForce, server error text has emails removed, step 5 part F "After the email goes out" (markSent). Part E is already the whole email, so the new part is F.
Stages (commit after each):
- [x] A. setup-helpers.js + unit tests (9 tests)
- [x] B. setup-fake.js + unit tests (5 tests)
- [x] C. markup, styles, setup.js, app.js wiring, part F (smoke-tested in sample mode)
- [x] D. (20/20 browser checks) e2e: fake endpoint on setup-fake.js; new checks for admin/non-admin, get-started, teams/Form, reminders (preview/cancel/confirm once/needsForce/test/automatic), markSent, forbidden/reauth, arrangement kept; Lighthouse on the setup page; keyboard path
- [x] E. app-safety tests for emails (storage, URL, console, errors); README + contract appendix; commit, push
- Interpretations: step 5 already had part E (whole email), so "After the email goes out" is part F. markSent sends the blurbs included on the board (not left-out ones). "Start a new issue" sets issueOpens to the browser's date. reminderPreview subject/body are shown as given, labelled "shown for the first team". Server error text has email addresses removed before it is shown.
- Fixes found while testing: date fields lost their focus ring on Chrome's calendar button (now focus-within); hidden screen-reader labels in the teams table widened the page on phones (table boxes are now position: relative); checklist text wrapped under its mark on phones.
- Result (2026-12-03): 64 unit tests, 20/20 browser checks (15-20 new). Lighthouse accessibility 100 on the Setup page. The backend setup actions still need building in Apps Script to the contract (README appendix).

### Reverted: removing sample mode from the Setup page (2026-12-03)
The owner asked to go back: without sample mode the Setup link only shows for admins confirmed by the Apps Script ("me"), which isn't built yet, so the page seemed gone. Code is back to 957a8f3 (Setup works in sample mode with made-up data and a banner). Keep Setup's sample mode unless asked again.

### Done: anyone signed in can use Setup (requested 2026-12-03)
Owner: "Anyone signed in is an admin." The builder shows the Setup link and page to every signed-in 350 account (and in sample mode), without waiting for "me". If the Apps Script still refuses an action (forbidden), the page says so.
- [x] app.js updateAdminUi: signed in or sample mode; setup.js gate: only "sign in first"; server forbidden still shows the plain message
- [x] tests (unit 64/64, browser 20/20): check 15 becomes "any signed-in account gets Setup; a server refusal is shown"; README; commit

### Done: Setup uses the real Sheet; no sample mode, no admin list (2026-12-03)
Owner: "remove the who can use it and sample mode. Populate setup and reminders with the actual sheet values."
- [x] Setup page: removed "Who can use this page" and its sample-mode banner/fake; setup-fake.js is no longer loaded by the page (browser tests still use it as the fake Apps Script). The Setup link shows only when signed in. Builder sample mode (five steps) is unchanged; "Mark as sent" in sample mode changes nothing.
- [x] apps-script/Admin.gs (new): every Setup action against the real Sheet layout from Setup.gs (Teams: Team Name/Lead Name/Lead Email/Active; Lists: Category; Settings rows; linked Form; Reminder Log tab). Any verified 350 account may use it. Api.gs routes to it and passes needsForce; items reply carries you.isAdmin=true. apps-script/Setup.gs added to the repo (the owner's current copy).
- [x] tests/admin-gs.test.js (12 tests, fake Sheet in the real layout); browser checks 17 and 20 updated. Unit 76/76, browser 20/20.
- [ ] Owner: add Admin.gs, replace Api.gs, run authorizeAdmin once, deploy a New version (same URL).

### Done: several leads separated by semicolons (2026-12-04)
Owner: "Some teams have multiple leads. Their names and emails are separated by semicolons."
- [x] Admin.gs reads Lead Name / Lead Email cells split on semicolons (commas still accepted), writes them back as "a; b", sends each lead their own address in one email, greets "Hi Ana and Ben". Coordinator email saved with "; " too.
- [x] Setup page: help text and errors say semicolons; saves "Ana; Ben"; preview greeting and recipient list use the same. setup-helpers: splitNames, joinNames, greetingNames.
- [x] Tests: unit 76/76, browser 20/20. Owner must re-paste Admin.gs and deploy a New version.

### Done: sign-in page and newsletter home (2026-12-04)
Owner: "Create a sign in page that leads to a landing page where all past issues of the newsletter and reminders can be seen and new ones can be created."
- [x] The first screen is the sign-in page (internally still "step 1"; no steps bar). Signing in there goes to #home. #home signed out shows the sign-in page.
- [x] home.js (#home): Issues (all posts in the WordPress Newsletters category: title link, date, Live/Draft/Scheduled/Sample draft; current issue and deadline; Create a new issue / Continue, with a confirm before clearing) and Reminders (every Reminder Log row newest first, automatic on/off and next run; Send a reminder -> #setup-reminders focuses Setup's Reminders; Teams, Form and settings -> #setup). Sign out on home -> sign-in page. Header gets a Home link.
- [x] The builder shows four steps (Review in the Sheet, Arrange, Final check, Publish and share), numbered 1-4 for people; data-step values are still 2-5 inside. Step 1's Back is "Back to home". All visible "step N" text renumbered.
- [x] Backend: Admin.gs `home` action; Wordpress.gs `listIssues_` (status publish,draft,pending,private,future; per_page 100). A website error comes back as issuesError and the rest still loads.
- [x] Tests: unit (admin-gs home + website-down; safety: home.js) and browser check 21 (sign-in -> home, keyboard, Lighthouse 100, phone width, new/continue/sign out); checks 4, 5, 8, 11, 19 follow the new flow. Fixed: link-buttons in the page body had link-coloured text (contrast).
- [ ] Owner: re-paste Admin.gs and Wordpress.gs, deploy a New version.

### Done: one Setup button on home; every reminder kept (2026-12-04)
Owner: "have only one button and make sure that past reminders are saved"
- [x] Home's Reminders card has one button, **Setup and reminders** (#setup). The old Send a reminder / Teams, Form and settings pair is gone (#setup-reminders still works as an address).
- [x] Reminder Log tab: columns When | Reminder | Team | Result | How | Issue. Rows are only appended, never changed or trimmed. The header is fixed up on old logs (old rows keep a blank Issue). The tab gets a warning-only protection, so hand edits ask first.
- [x] Home lists every row (the old 500 cap is gone); Setup shows the latest 20 and says where the rest are. Both tables show the Issue.
- [x] Tests: unit 80/80 (new: log only grows, old rows kept, protected, home shows all); browser 21/21.
- [ ] Owner: re-paste Admin.gs, deploy a New version.

### Done: adjustable tile sizes in Arrange (2026-12-04)
Owner: "Make the size squares in the arrange step adjustable"
- [x] Each Arrange row has a Size picker: Small (1 column, square image, shorter text tile), Standard (1 column), Wide (2 columns), Full width (1 / -1). Featured defaults to Wide (as before) but can be changed. Disabled while an item is left out.
- [x] render-board.js: SIZES + tileSize(); every tile gets an n350-size-* class (unknown values fall back). board.css: size rules; Small/Standard undo the featured span. CSS is inside each published fragment, so past issues don't change. dist/ rebuilt.
- [x] Sizes are saved in the tab's arrangement (sessionStorage, re-checked on load) and kept when blurbs are reloaded (matched by id).
- [x] Tests: unit 83/83 (tests/sizes.test.js); browser 22/22 (new check 22: pickers, keyboard, preview widths, phone, refresh, excluded).
- [x] Follow-up (owner: "doesn't seem like it works"): Small was the same width as Standard, and browsers could keep old scripts for ~10 minutes. Now the board grid has fine columns (12 across on 3-column boards: Small 3, Standard 4, Wide 8, Full 12; 6 across on 2-column boards), so every size is visibly different, and index.html loads scripts/CSS with ?v=<date> so a deploy is picked up at once. **Bump the ?v= value in index.html whenever app files change.** Check 4 now counts tiles per row.

### Done: the Form asks for a preferred tile size, with examples (2026-12-04)
Owner: "The form should now ask for the prefered size and show each example"
- [x] form-examples/size-{small,standard,wide,full}.png (made by tools/make-size-examples.mjs): a mini board with the chosen size highlighted.
- [x] Admin.gs: addSizeQuestion_ adds a section header, one image item per size (fetched from the GitHub Pages site), then an optional multiple choice "Preferred Tile Size" (Small / Standard / Wide / Full width). Added once (checked by title). New Forms get it after the response tab is prepared (so K–N aren't overwritten). Existing Forms: Setup's "Add the tile size question" button (action addSizeQuestion), or run addSizeQuestion() in the editor. formInfo_ reports sizeQuestion. If pictures can't be fetched, the question is still added with a warning.
- [x] Api.gs: optional column "Preferred Tile Size" -> item.size (small/standard/wide/full, else ''). render-board sanitizeItems keeps only known sizes.
- [x] Arrange: each tile starts at the team's size ("Team asked for Small" note); the editor's pick wins; Featured defaults to Wide only when the team didn't choose.
- [x] Tests: unit 87/87; browser 23/23 (check 22 covers the asked-for default; new check 23: Setup button). index.html ?v= bumped to 2026-12-04c.
- [ ] Owner: re-paste Admin.gs and Api.gs, deploy a New version, then click "Add the tile size question" under Setup > Submission Form. Google may ask to allow "connect to an external service" (fetching the pictures) the first time; run authorizeAdmin if it does.
- [x] Follow-up (owner: "There is no add the tile size question in the builder. Instead, allow me to add it in Apps Scripts"): the builder button and the addSizeQuestion web action are gone. addSizeQuestion() runs from the Apps Script editor (Run), or from the Sheet's Newsletter Setup menu once Setup.gs is re-pasted; it logs/alerts the result and never adds twice. Setup's Form section just says whether the Form has the question and where to add it. Check 23 updated.

### Done: semicolon-separated leads are separate people (2026-12-09)
Owner: "On the sheet, some leads and their emails are separated by a ";". Ensure that the builder reads these as separate people that should be emailed from the same team."
- [x] Already split on ";" (and "," / new lines). Hardened Admin.gs splitEmails_: each entry is its own person; "Name <addr>" and "mailto:addr" are read as the address; repeats (any capitals) are dropped; an entry that isn't an address no longer breaks the team's reminder: the others still get it, and the preview says how many were left out ("fix it under Teams"). A team with no usable address is skipped with that reason. Setup's Teams still shows bad entries so they can be fixed.
- [x] One reminder per team, addressed to all its leads, greeting "Hi Ben, Cam and Dana". Preview notes "(3 leads, one email to all of them)".
- [x] setup-helpers parseEmailList accepts the same forms. Tests: unit 88/88; browser 23/23.
- [ ] Owner: re-paste Admin.gs (with the tile size change), deploy a New version.

### Done: drag a tile corner to resize; note above the email's news board (2026-12-09)
Owner: "In addition to selecting standard sizes of tiles, allow them to be grown or shrunk by dragging the corner of the tile." and "Add a small note at the top of the newsboard saying that clicking on tiles will redirect to the issue on the website."
- [x] Arrange live preview: a corner handle per tile (builder-only, never published; hidden while a tile is open). Drag: width snaps to the board's columns (3 to 12 of 12; 6ths on two-across boards), height = picture height/width (0.25 to 2). Arrow keys on the handle do the same. Saved as state.custom[key] = {span, ratio} (kept on refresh and reload); Size shows "Custom (n of 12 wide)"; a standard size clears it.
- [x] render-board: customSpan/customRatio (validated) -> classes n350-span-N, n350-custom-h and style="--n350-ratio: r". board.css: span rules inside both container queries; custom height for pictures and text tiles. Phones stay one column.
- [x] Email (whole EveryAction email): "Click any tile on the news board to read this issue on our website." above the board picture, once the picture links to the published board. The website board itself is unchanged (tiles open in place there).
- [x] Tests: unit 89/89; browser 24/24 (new check 24: drag bigger/smaller, keys, focus, Custom, refresh, reset, published, hidden when open).

### Done: a deleted issue in the WordPress Trash no longer gets in the way (2026-12-09)
Owner: test issue published Dec 3, deleted, then publishing again for a demo didn't work. "fix the trash issue"
- [x] Wordpress.gs clearTrashed_: before creating a new post, any Newsletters-category post in the Trash with the same address ("<slug>" or "<slug>__trashed") is deleted for good, so the new post keeps the exact address (no "-2"). Live posts, drafts, scheduled posts and other categories are never touched. If WordPress refuses the delete, publishing carries on (WordPress then adds "-2"). Logged as cleared-from-trash=N.
- [x] Tests: unit 91/91 (fake WordPress now honours status/categories, supports delete, adds -2 to a taken address).
- [ ] Owner: re-paste Wordpress.gs, deploy a New version.

### Done: keep email addresses teams write in their blurbs (2026-12-09)
Owner chose: keep addresses in blurb text ("If they are asking for emails their email is essentially public because of the size of the org").
- [x] render-board sanitizeItems: addresses in headline, summary, blurb, link label and picture description are kept and published (no warning). Still removed: any contact/email column (the Form's Contact Email is never read anyway), team, category, id, link and picture addresses (and mailto: links), the volunteer's week summary, and server error text.
- [x] Tests: render tests updated (written addresses kept; contact fields/links still removed); check 8 still proves the planted contact field never reaches the page. Unit 91/91, browser 24/24. README troubleshooting row updated.

### Done: the builder notices an issue published outside it (2026-12-09)
Owner: "I published the newsletter on the site, but the builder did not update to recognize this"
- [x] Cause: the builder only learned the post's link from its own Publish button.
- [x] Wordpress.gs findIssue_ + Api.gs route "findIssue": read-only lookup of this issue's address in the Newsletters category (published, draft, pending, private, scheduled). Changes nothing on the website.
- [x] app.js: on entering step 4 (signed in, not demo, not already known) the builder checks the website and, if found, shows the link, Draft label and email image link. "Check the website" button to check again; a paste-a-link box (https on 350seattle.org only) as a fallback.
- [x] Tests: unit 92/92; browser 25/25 (new check 25: found automatically, pasted link used, links off the 350 site refused).
- [ ] Owner: re-paste Wordpress.gs and Api.gs, deploy a New version.

### Done: Publish now or Save as a draft; drafts published in WordPress are picked up (2026-12-09)
Owner: "Even after pasting and redeploying, the website does not clock the published newseltter. The board is only a draft on the website..." and "Create an option to publish as a draft or straight to the website. And make sure that if the issue is published on wp that the builder picks this up."
- [x] Cause: once the builder held a draft link it stopped checking the website and hid the check box, so publishing the draft in WordPress was never noticed.
- [x] app.js: keeps checking until the website says published (on opening step 4, on coming back to the tab, and with Check the website); a still-draft reply says so. Pending, scheduled and private posts count as not public.
- [x] Wordpress.gs findIssue_: prefers a published post over a leftover draft and also looks at "<slug>-2" and "<slug>-3".
- [x] Step 4A choice: Publish now (default) / Save as a draft, saved with the arrangement; button and confirm text follow it; sent as "status". Wordpress.gs: the choice wins over WP_STATUS (which only applies when no choice is sent); a live issue is never turned back into a draft (refused with a plain message). Sample mode unchanged (always a private draft).
- [x] Tests: unit 94/94; browser 26/26 (check 25 extended; new check 26).
- [ ] Owner: re-paste Wordpress.gs and Api.gs, deploy a New version.

### Done: EveryAction footer codes (2026-12-09)
Owner: EveryAction refused the HTML email: "Unsubscribe link is required" and "Organization Address merge field not detected".
- [x] render-board buildEmailHtml: footer below the email panel: "350 Seattle", {{OrganizationAddress}}, "Don't want these emails? {{UnsubscribeLink}}". Codes come from config.js EVERYACTION_FOOTER (only plain {{Code}} values accepted; anything else falls back to the default).
- [x] {{UnsubscribeLink}} is from Bonterra's help center (Understanding Targeted Email). {{OrganizationAddress}} is unconfirmed: if EveryAction still complains, copy the exact code from its merge field menu into config.js.
- [x] Tests: unit 95/95; browser 26/26.
- [ ] Owner: confirm EveryAction accepts the email.

### Done: "Other" always on the Form's team list (2026-12-10)
Owner: "Add an other option to the teams list that is always there."
- [x] Admin.gs: teamChoices_ puts "Other" last (never twice); saving teams keeps it. ensureOtherQuestion_ adds the optional "Team or group name (if you chose Other)" right after Team Name (once). addOtherTeam() runs from the editor or the Sheet menu (Setup.gs) for the existing Form. New Forms (Setup.gs addQuestions_, refreshFormChoices) include it.
- [x] Api.gs: optional column; a response with team "Other" uses the written name on its tile.
- [x] Tests: unit 97/97.
- [ ] Owner: re-paste Admin.gs, Api.gs, Setup.gs; deploy a New version; run addOtherTeam once.

### Done: only updates from allowed senders are used (2026-12-10)
Owner: "Only people on the email list should have access to the form." Chose: leads + extra addresses + anyone @350seattle.org; keep the Form open and ignore answers from unknown emails (one-off "Other" groups get added to the extra list).
- [x] Admin.gs senderFilter_: allowed = Lead Emails on the Teams tab + "Allowed Form Emails" setting + the 350 domain (capitals ignored, "Name <addr>" accepted). Settings key allowedEmails (validated, deduplicated, max 500). submissions_ ignores unknown senders, so reminders still go to that team.
- [x] Api.gs items: approved rows from unknown senders are left out; reply carries leftOut [{team, headline}] (never the address). Builder shows one warning per left-out update pointing to Setup.
- [x] Setup: Form section "Who else can send updates" box + save. Contact Email help text on the Form says which address to use (new Forms; addOtherTeam also updates an existing Form's help text).
- [x] Note: the contact address is typed, not Google-verified.
- [x] Tests: unit 99/99 (new: allowed senders; every browser script parses); browser 27/27 (new check 27).
- [ ] Owner: re-paste Admin.gs, Api.gs, Setup.gs; deploy a New version; run addOtherTeam once; add extra addresses in Setup.

### Done: no limit on team leads (2026-12-14)
Owner: "There should be no limit on the number of team leads allowed in the builder"
- [x] Setup (setup-helpers.js): removed the 5-emails-per-team and 200-character lead-names checks. Admin.gs saveTeams no longer cuts lead names at 200 characters.
- [x] Reminders: a team with more than 50 leads gets the same reminder in several emails of up to 50 people (Apps Script's per-email limit); the preview says so. The daily-limit check now counts every lead (Google counts people, not emails), plus the summary.
- [x] Tests: unit 100/100 (new: 120 leads saved and sent in 50/50/20; tight quota refused, nothing sent); browser 27/27.
- [ ] Owner: re-paste Admin.gs, deploy a New version.

### Done: choose the day and time for each reminder (2026-12-14)
Owner: "Add a way to schedule the time and day the reminder will be sent"
- [x] Settings: First/Final Reminder Date and Time (24-hour, Sheet time zone). A blank date follows the deadline (First/Final Reminder Days, 5 and 1 by default); a new deadline clears chosen dates. Saved values checked: real date, real time, first before final.
- [x] Automatic reminders: one timed trigger per upcoming reminder at its exact time (rebuilt on switch-on, on schedule changes and after each run), instead of a daily 9 AM check. Sends up to 15 minutes early (Google's trigger tolerance), never more than 2 days late, never twice. The on/off state is kept in a script property; an old daily trigger keeps working and is replaced on its next run. Next run reads "Dec 6 at 5:30 PM (first reminder)".
- [x] Setup: date + time boxes per reminder (prefilled), checks (first before final, final on or before the deadline); time inputs got the focus ring.
- [x] Tests: unit 101/101 (schedule, reschedule, order, new deadline reset, run sends once, legacy daily trigger); browser 28/28 (new check 28).
- [ ] Owner: re-paste Admin.gs, deploy a New version, then in Setup turn Automatic reminders off and on once (or just wait: the old daily trigger switches itself over).

### Done: no Category or Preferred Tile Size on the Form; an example on every question (2026-12-17)
Owner: "remove the category from the form. Make sure that past responses remain, but exclude category." / "Also remove preferred size and add examples to each question in the form." / "The builder site should still allow size adjustments"
- [x] Builder ignores category everywhere: render-board drops it when cleaning items (even from an older Apps Script), no category on tiles or open cards, the email lists every item with no category headings; Arrange is one list (no group heading or group buttons). Setup's Sections box is gone.
- [x] Builder ignores the team's requested size: every tile starts Standard (Wide when featured); the Size menu and drag-to-resize in Arrange are unchanged. Setup no longer mentions the tile size question.
- [x] Apps Script: Api.gs no longer reads Category or Preferred Tile Size (columns and past answers stay in the Sheet). New Forms have neither question. Admin.gs ADMIN.QUESTION_HELP: help text with an example for every question, used by new Forms and by updateForm() (run once, or Newsletter Setup > Update the Form): removes Category and the tile size heading/pictures/question, adds Other + write-in, sets the examples. Replaces addSizeQuestion / addOtherTeam menu items.
- [x] PNG export: the panel is made a whole number of pixels tall before capture, so no thin white line under the board.
- [x] Tests: unit 101/101; browser 28/28 (checks 1, 17, 20, 22, 23 updated).
- [ ] Owner: re-paste Admin.gs, Api.gs, Setup.gs; deploy a New version; run updateForm once.

### Done: Form examples from a real past entry (2026-12-17)
Owner: use a real past newsletter entry for Headline and Summary; keep the Blurb example; Link "Paste your rsvp link here"; Image "Add a poster or picture of past engagement. This will make your post pop."; Image description from the real content.
- [x] Source: "Make Polluters Pay", April '26 Newsletter (https://350seattle.org/2026/04/05/april-26-newsletter/). Headline: "Make Polluters Pay"; Summary: the item's welcome-call sentence; Image Description written from the item's photo (it had no alt text on the website).
- [x] Link: "Paste your RSVP link here." Image Link: "Add a poster or picture of past engagement. This will make your post pop."
- [x] Tests: unit 102/102.
- [ ] Owner: re-paste Admin.gs, deploy a New version, run updateForm (it updates the help texts on the existing Form).

## 2026-12-30 — "Open <issue>" button on the home page
- The Issues list only shows posts already on the website, so the issue still collecting updates had no way in from that list.
- Under "Collecting updates for: …" there is now an **Open <issue title>** button. If that issue is already open in this tab it carries on; otherwise it starts it fresh (asking first if something else is open) and loads its updates from the Sheet.
- Front end only (app.js, home.js); cache tag 2026-12-30a. e2e check 21 covers it.

## 2026-12-30 — Fewer "left out" notices; Google Drive images show
- Left-out notices now only cover updates sent on or after "Issue Opens" (Settings). Older approved-but-unsent rows from past issues stay quiet (still not used). All notices are merged into one line naming up to 5. Api.gs changed (282 → ~297 lines).
- Image links from Google Drive (file/d/<id>/view, open?id=, uc?id=, thumbnail?id=) are turned into the direct picture address https://lh3.googleusercontent.com/d/<id>=w1600 in sanitizeItems. The Drive file must be shared "Anyone with the link". The host allows CORS, so the PNG export can read it.
- Cache tag 2026-12-30b. Unit 104, e2e 28/28.

## 2026-12-30 — Email picture address: page links refused
- Pasting the step B link (the newsletter page) into step E's picture address gave a broken image in EveryAction. The builder now refuses it, and any 350seattle.org page that isn't an image file, and says to paste the uploaded picture's own address. Drive share links pasted there become direct picture addresses.
- Clearer B and E labels. e2e check 13 covers the refusal. Cache tag 2026-12-30c.

## 2026-12-30 — The email picture goes on the website by itself
- New backend action uploadBoardImage (Wordpress.gs): takes the board picture as base64 PNG/JPEG (checked by its first bytes, max 2.6M chars), uploads it to the WordPress Media Library as <slug>-news-board.jpg, sets alt text and title, returns source_url. Earlier uploads are kept (a sent email may show them). wpRequest_ split into wpAuth_/wpSend_.
- Builder: captureBoard(kind) makes the PNG (download) or a JPEG (upload). After a live publish the picture is uploaded and step E's address filled in; "Put the picture on the website" redoes it.
- Re-paste Api.gs and Wordpress.gs, deploy a New version. Unit 107, e2e 28/28.

## 2026-12-30 — Publish and share: three steps
- Step 4 is now A Publish to website, B Email for EveryAction (picture put on the website automatically; "The news board picture" holds the redo button and address box), C After the email goes out.
- The old B (preview image, link, alt), C (email text) and D (Download HTML) moved into one collapsed "Doing it by hand" section (same IDs). A found-on-the-website issue also gets its picture uploaded when none is set.
- README updated. Cache tag 2026-12-30f. Unit 107, e2e 28/28 (check 1 checks the three letters and that the section starts collapsed).

## 2026-12-30 — Email picture: stale page link dropped, upload retried
- Cause: the board page link pasted earlier stayed saved in the tab (sessionStorage) as the picture address, so the preview showed a broken image; and no upload had happened (Media Library had nothing new), most likely because the new Api.gs/Wordpress.gs weren't deployed yet.
- dropBadPicture() clears a saved address that is really a page; ensurePicture() uploads whenever step 4 opens live with no picture. Upload errors show inside "The news board picture" (opened), and an old backend gets a "paste the latest Api.gs and Wordpress.gs" message.
- e2e check 29. Cache tag 2026-12-30g. Unit 107, e2e 29/29.

## 2026-12-30 — Email picture: say when this browser can't load it
- The Jan 2027 picture uploaded fine (Media Library id 7522, 446 KB JPEG, served 200) and shows in the email preview in a normal browser here, but the user saw a broken icon. The site refuses some clients (HeadlessChrome UA gets 403), so a security rule or a browser extension is the likely cause on their side.
- probePicture() loads the email picture once in the browser; on failure a warning under "The news board picture" says so, links to the picture, and explains extension vs site security. e2e check 13 covers it. Cache tag 2026-12-30h.
