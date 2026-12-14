# Newsletter Builder

A small website for 350 Seattle volunteers. It takes the newsletter blurbs that were approved in the Google Sheet and turns them into the **news board**: the grid of photo tiles that readers click to open each team's update. You arrange the board, check it, publish it to the 350 website, and get everything you need for the EveryAction email.

You don't need to install anything or know any code to use it.

- **No passwords live here.** The builder never sees the WordPress password or your Google password. You sign in with your **350 Seattle email** through Google's own sign-in window, and the builder forgets the sign-in when you close or refresh the tab.
- **No email addresses are shown or published.** If one turns up in a blurb, the builder removes it and tells you.

---

## Opening the builder

Go to **https://350-seattle.github.io/Newsletter/**

Want to look around first? Open **https://350-seattle.github.io/Newsletter/?demo=1**, or click **Try with sample data** on the sign-in page. Everything works with made-up blurbs, and nothing is sent anywhere.

---

## Sign in

The first screen is the sign-in page. Click **Sign in with your 350 email**. A small Google window opens; choose your @350seattle.org account (if it doesn't open, allow pop-ups for this site). You stay signed in while the tab is open, for up to an hour; after that, or after a refresh, the builder asks you to sign in again when it needs to. Signing in takes you to the newsletter home.

## The newsletter home

After signing in you land on the home page (you can come back to it any time with **Home** in the top bar):
- **Issues**: every issue on the website (the **Newsletters** category in WordPress), newest first, with its date and whether it's **Live**, a **Draft**, **Scheduled** or a **Sample draft**. Each title opens the issue in a new tab. Above the list, the issue teams are sending updates for now, and its deadline.
  - **Create a new issue** opens the four newsletter steps below, starting at the Sheet. If an issue is in progress in this tab, **Continue** takes you back to it, and **Create a new issue** asks first before clearing it (nothing already published changes).
- **Reminders**: every reminder email sent, newest first, one row per team (when, first or final, the team, sent or failed, by hand or automatic), and whether automatic reminders are on and when the next one goes out. No email addresses are shown.
  - **Setup and reminders** opens the Setup page: teams, the Form, settings, and sending reminders.
  - Every reminder is saved for good in the Sheet's **Reminder Log** tab (When, Reminder, Team, Result, How, Issue). Rows are only ever added; the tab is protected, so anyone editing it by hand gets a warning first. The home page lists all of them; Setup shows the latest 20.
- **Sign out** at the bottom.

## The four newsletter steps

The bar across the top shows where you are. Step 1 is always open; once blurbs are loaded you can jump between all four at any time. Your arrangement is kept if you refresh the page, but not if you close the tab. **Back to home** (on step 1) or **Home** in the top bar takes you back to the home page.

### 1. Review in the Sheet
**The newsletter Google Sheet** shows right inside the builder, but only after you sign in with your 350 email (signed out, you'll see a **Sign in** button instead; signing out or the sign-in running out hides it again). Read through this issue's blurbs and tick *Approved* on the ones ready to go. If the Sheet doesn't show or asks you to sign in, use **Open the Google Sheet in a new tab** (some browsers block Google sign-in inside other websites). Until the Sheet's address is added to `config.js`, a placeholder shows instead.

While your mouse is over the Sheet, the mouse wheel scrolls only the Sheet, not the builder page; move the mouse off the Sheet to scroll the page.

When you're done, click **Load approved blurbs**. Only rows ticked *Approved* come through.

### 2. Arrange
First, write **This week in summary**: a few friendly sentences about everything happening this week. It appears as an "In summary…" section under the board and at the top of the email. Leave a blank line between paragraphs. Aim for 120 words or fewer, and don't paste links or email addresses into it (put links in the items instead). If the Sheet sends a draft summary, it's filled in for you to edit. What you write is kept if you refresh or reload the blurbs.

Then arrange the items. They're grouped by category (Take action, Events, and so on).
- **Include**: untick to leave an item off this issue.
- **Featured**: tick one item to put it first with a "Featured" label. It starts out Wide; change its Size to make it smaller or bigger.
- **Size**: how big each tile is on the board: **Small** (one column, shorter), **Standard** (one column), **Wide** (two columns) or **Full width** (the whole board). On phones the board is one column, so every tile is full width there. The size is saved with the published board, so changing it later doesn't affect past issues.
- **Drag to resize**: in the Live preview, each tile has a handle on its bottom-right corner. Drag it sideways to make the tile narrower or wider (from a quarter of the board up to its full width), and up or down to make it shorter or taller. With the keyboard, Tab to the handle and use the arrow keys (left/right for width, up/down for height). The Size menu then shows **Custom**; pick a standard size to undo it.
- **Up / Down**: change the order of items, or of whole groups.

The live preview shows the board as you go. To change any wording, fix it in the Google Sheet (step 1) and load again; your choices are kept.

### 3. Final check
You'll see the board exactly as it will be published, a list of problems and warnings, and every link so you can click each one and make sure it works.

On the board, clicking a tile dims the board and opens that team's full update as a card on top, with its picture, the whole blurb and its link button. Close it with the **×** at the card's top right, or by clicking anywhere on the dimmed board outside the card. With a keyboard: Enter opens a tile, Tab reaches its link, and Shift+Tab then Enter closes it. This works on the website with no JavaScript, so WordPress can't strip it out.

### 4. Publish and share
Do these in order:
- **A. Publish to website.** You'll be asked to confirm. Each issue becomes a **post** in the **Newsletters** category on 350seattle.org. WordPress puts the date in a post's address (for example `https://350seattle.org/2026/12/06/dec-26-newsletter/`), so the address only appears once publishing is done, with a **Copy link** button. Publishing the same issue again within 45 days updates that post instead of making a second one; after 45 days the website refuses and says so.
  - **Publish now or Save as a draft.** Above the button, choose **Publish now** (public right away, and the email can link to it) or **Save as a draft** (only people signed in to WordPress can see it; its link looks like `https://350seattle.org/?p=123`). With a draft, the builder shows a **Draft** label and holds back the email's image link. To make it public, publish it in WordPress, or switch to **Publish now** here and press the button again (it updates the same post). An issue that's already live can't be turned back into a draft from the builder: switch it to Draft in WordPress if you need to take it down.
  - **Published it in WordPress yourself?** When you're signed in, the builder looks on the website for this issue each time you open step 4 and each time you come back to the builder's tab, until it finds it published. It then shows "Found this issue on the website" with the public link. You can also press **Check the website**, or paste the post's link (it must be on 350seattle.org) and press **Use this link**. Either way the email image link then points at the real post.
- **B. Download preview image.** A picture of just the news board itself, the rounded panel of tiles (1200 pixels wide), for the top of the email. It leaves out the "350 Seattle Newsletter" masthead, the date, the "News Board" heading and the "In summary…" section, which the email has in its own text. Also copy the **alt text**, and the **image link** (make the image link to it in EveryAction). The image link appears only once the board is published and public: before that, or while it's a draft, the builder shows "Publish first" instead, so the email never points at a guessed or private address.
- **C. Copy email text.** Copies the summary (a heading per category, then each headline, its one-sentence summary and a "Read more" link) ready to paste into EveryAction. The box below the button shows exactly what will be pasted, including the full links, so you can spot-check them.
- **D. Download HTML.** Only needed if publishing fails. In WordPress, add a **Custom HTML** block to a new post and paste in the downloaded file's contents.
- **E. Whole email for EveryAction.** The complete email, ready to paste into EveryAction's HTML (code) editor: the "350 Seattle Newsletter" title and the issue title; the news board image, which opens the board on the website when clicked; "In summary…" with the weekly summary and, for each category, every item's headline, one-sentence summary and a **Read more** link; and a **Read the full newsletter on our website** button at the bottom. To use it:
  1. Publish the board first (A). The image and the button link to the published post, so the email stays off until it's live.
  2. Download the preview image (B) and upload it to EveryAction's image library (or the WordPress Media Library).
  3. Paste the uploaded image's web address (it starts with `https://`) into the box in E.
  4. Click **Copy email HTML** (or **Download email HTML**), and paste it into the email's HTML editor in EveryAction. **Preview the email** shows how it will look.

  The email ends with a small footer holding two EveryAction merge codes, `{{OrganizationAddress}}` and `{{UnsubscribeLink}}`. EveryAction requires both (CAN-SPAM) and fills them in when it sends. If EveryAction still says "Unsubscribe link is required" or "Organization Address merge field not detected", open the merge field menu in its email editor, copy the exact code it offers for that item, and put it in `config.js` under `EVERYACTION_FOOTER`. Every link carries tracking tags: the image `utm_content=preview-image`, the button `utm_content=newsletter-button`, and each **Read more** `utm_content=<team>-<item id>`.
- **F. After the email goes out.** Once the EveryAction email has been sent, click **Mark these blurbs as sent** and confirm. The blurbs on this board are marked as sent in the Sheet, so they don't show up again in the next issue. They stay in the Sheet. The builder says how many were marked.

The links include tracking tags (`utm_...`) so EveryAction and the website can show which items people clicked. Don't remove them.

---

## Setup and reminders

The one-time technical setup (the code, the Apps Script deployment, Google sign-in and the WordPress connection) is done once by whoever maintains the builder. **Everything after that happens in the builder**: you never need to open Apps Script, and rarely the Sheet itself.

Anyone signed in with a 350 Seattle email sees a **Setup and reminders** button in the top bar. Opening the page's address while signed out asks you to sign in first. If the Apps Script ever refuses someone, the page says "Only newsletter admins can use this page." Your arrangement in the newsletter steps is kept while you're on this page; **Back to the newsletter steps** takes you straight back. Each part saves on its own with its own **Save** button; a part you've changed but not saved says "Changed, not saved yet", and the browser asks before you leave with unsaved changes.

- **Get started**: a checklist for a brand-new Sheet (build the Sheet's tabs, add a team, create the Form, fill in the issue). It disappears once everything is done.
- **This issue**: the issue's title, its web address name (filled in from the title, like `dec-26-newsletter`; you can change it) and the submission deadline. **Start a new issue** saves these and starts the issue today: last issue's blurbs stay in the Sheet, and only updates sent from today on count for this issue.
- **Submission Form**: create the Google Form teams use (once you have a team). Then it shows the Form's link to share, with a **Copy** button, and whether it's open; you can close it and reopen it.
  - **Preferred tile size**: the Form asks each team how big their tile should be (Small, Standard, Wide or Full width), with a picture of each size. It's optional for teams; in Arrange each tile starts at the size its team asked for (shown as "Team asked for …"), and you can still change it. Forms created from the Setup page get it automatically. To add it to an existing Form, open Apps Script, pick **addSizeQuestion** in the function menu at the top and click **Run** (or, once Setup.gs is updated, use the Sheet's **Newsletter Setup → Add the tile size question to the Form**). It adds the question to the end of the Form, and running it again changes nothing. The pictures live in `form-examples/` on this site; `node tools/make-size-examples.mjs` remakes them.
  - **"Other" team**: the Form's Team Name dropdown always ends with **Other**, followed by an optional question, "Team or group name (if you chose Other)". When someone picks Other and writes a name, the builder shows that name on their tile (otherwise just "Other"). Saving teams in Setup keeps Other last (it is never listed twice, and it doesn't belong in the Teams tab). To add it to an existing Form now, run **addOtherTeam** in Apps Script (or **Newsletter Setup → Add "Other" to the Form's team list**).
  - **Who can send updates**: anyone with the link can open the Form, but an update is only used if the email the sender typed (the Form's contact question) is a team lead's on the Teams tab, any @350seattle.org address, or on the **Who else can send updates** list (Setup → Form; saved in the Settings tab as "Allowed Form Emails"). Add people from one-off groups who choose Other there. Updates from anyone else stay in the Sheet but are left out when you load blurbs; the builder names each one (headline and team, never the address) so you can add the sender and load again. They also don't count as that team having sent its update, for reminders. The address is typed, not verified by Google, so this keeps out mistakes and strangers, not someone who deliberately types a lead's address.
- **Teams**: one row per team, with lead names and lead emails (a team with several leads lists them in one box separated by semicolons, the same as the Sheet, for example `Ana; Ben` and `ana@example.org; ben@example.org`, as many leads as you like; reminders greet them as "Hi Ana and Ben", and a team with more than 50 leads gets the same reminder in several emails of up to 50 people, because Google limits each email to 50) and **Active**. Untick Active to pause a team without deleting it. The last column shows whether the team has sent an update for this issue. Saving also updates the Form's team list, and says if that didn't work.
- **Sections**: up to 15 suggestions for the Form's Category question. People filling in the Form can still type any section name.
- **Reminders**: the **day and time** the first reminder (to every active team) and the final reminder (only to teams that haven't sent an update) go out, in the Sheet's time zone. Both start out 5 days and 1 day before the deadline at 9:00 AM; setting a new deadline (starting a new issue) resets the days. The first must come before the final, and the final on or before the deadline. When **Automatic reminders** is on, each one goes out at its chosen time (Google may run it a few minutes either side); one whose time passed more than 2 days ago is never sent late. Also: who gets a summary, and the email's subject and message. You can use `{team}`, `{leadNames}`, `{deadline}`, `{issueTitle}` and `{formLink}`; the preview shows the message for the first team. Then:
  - **Automatic reminders** on or off, with the next time they'll run.
  - **Send me a test** sends the reminder to your own address only.
  - **Send first reminder now** and **Send final reminder now** always show a preview first: the message, every team and email address it goes to, who is skipped and why (for example "No lead email"), and how many emails are left today. The button says how many emails will go out. If that reminder already went out for this issue, you're asked a second time before it's sent again.
  - A table of each team's status and the last 20 reminders.
The page always shows and saves the real newsletter Sheet: **Teams** is the Sheet's Teams tab (Team Name, Lead Name, Lead Email, Active), **Sections** is the Lists tab, and **This issue** and **Reminders** are rows on the Settings tab (rows the Sheet doesn't have yet, like Issue Opens and First Reminder Date/Time, are added the first time you save). There is no sample mode here: **Try with sample data** only covers the five newsletter steps. Reminders that go out are listed on a **Reminder Log** tab (team names only, no emails). This needs `Admin.gs` in the Apps Script (see "Apps Script files" below).

Lead emails and lead names are shown on this page only. The builder never saves them in the browser, never puts them in its address, and never writes them to a log. All email is sent by the Apps Script, only to the addresses saved in the Sheet.

---

## What the problems and warnings mean

**Problems** must be fixed before you can publish. Fix them in the Google Sheet (step 1) and load again, or leave that item out in step 2.

| Problem | What to do |
|---|---|
| has no headline / no one-sentence summary / no link | Fill in that column in the Sheet. |
| has a link that is not a secure web address | The link must start with `https://`. Open it in a browser and copy the address from the address bar. |
| Two items share the id | Each Sheet row needs its own id. Ask whoever looks after the Sheet. |
| No items are included | Tick **Include** on at least one item in step 3. |

**Warnings** are fine to publish with, but worth a look.

| Warning | What it means |
|---|---|
| summary of more than 160 characters | It will look long in the email. Try to trim it to one short sentence. |
| blurb of more than 150 words | Long blurbs are skimmed. Consider shortening. |
| has no image | It shows as a solid blue tile with the headline. That's fine; it just stands out less. |
| has an image but no alt text | Add a short description of the picture in the Sheet so people using screen readers know what it shows. |
| Only 1 or 2 items are included | Boards look best with at least 3. |
| There is no weekly summary yet | Write one in step 3. Without it, the board and email skip the "In summary…" section. |
| The weekly summary is more than 120 words | Try to keep it short; readers skim. |
| The weekly summary contains a web address | Links there show as plain text and aren't tracked. Put the link on an item instead. |
| An email address was removed | An address was in a place it should never be published: a contact or email column, a team or category name, or a link or picture address. It was taken out automatically. Email addresses that teams write in their headline, summary, blurb or picture description are kept and published, so readers can use them. |

### If something goes wrong
The builder explains what happened in plain words and **never throws away your arrangement**. Common messages:
- *You appear to be offline* / *couldn't reach the newsletter sheet*: check your internet connection and try again.
- *That account isn't a 350 Seattle email*: sign in again and pick your @350seattle.org account.
- *Your sign-in has expired*: click **Sign in** again; nothing else is lost.
- *sent back something unexpected*: try **Sign out**, then sign in again. If it keeps happening, tell whoever looks after the builder.
- *Signing in isn't set up yet*: the one-time setup below hasn't been done. You can still use the sample data.
- *had a problem (error 500)*: the Google side had a hiccup. Wait a minute and try again.
- Publishing keeps failing: use **Download HTML** (step 4D) and paste it into WordPress yourself.

---

## Changing the settings (`config.js`)

All settings are in `config.js`. You can edit it right on GitHub: open the file, click the pencil icon, change the text between the quotes, then click **Commit changes**. The site updates within a few minutes.

| Setting | What it is |
|---|---|
| `APPS_SCRIPT_URL` | The address of the Google Apps Script web app (ends in `/exec`). Leave it blank to use sample data only. |
| `GOOGLE_CLIENT_ID` | Turns on "Sign in with your 350 email" (see "One-time setup" below). Not a secret. Blank = sign-in not set up yet. |
| `EMAIL_DOMAIN` | Only email addresses ending in this can sign in. Currently `350seattle.org`. |
| `GOOGLE_AUTH_URL` | Google's sign-in address. Leave as is. |
| `SHEET_URL` | The newsletter Google Sheet's normal address, shown in step 2. Blank = placeholder. Never a "Publish to web" link. |
| `FONT_BASE_URL` | Where the board's font files are hosted. Leave it as this site's `fonts/` address. |
| `REAL_FONTS` | Switches for the licensed brand fonts (see below). |

The board's colors and fonts are set at the top of `styles/board.css`.

---

## Putting the site online (GitHub Pages)

Only needed once, or if the site moves.

1. On GitHub, open the repository, then **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
3. After a minute or two the site is live at `https://350-seattle.github.io/Newsletter/`.
4. If that address differs from the one in `config.js` → `FONT_BASE_URL`, update it to `https://350-seattle.github.io/Newsletter/fonts/`.

If the WordPress site removes the `<style>` part of the board, paste the contents of `dist/board.css` into WordPress under **Appearance → Customize → Additional CSS** (one time only).

---

## Using the real brand fonts

The board uses the real header font, **Cal Sans** (free). The other two brand fonts are paid fonts, so free look-alikes stand in for them:

| Brand font | Used for | Stand-in now |
|---|---|---|
| New Kansas ExtraSwash | The italic "Newsletter" line | Fraunces Italic |
| ITC Avant Garde Gothic Pro Medium | Body text | Montserrat |

To use the real ones (only if 350's font license allows web use):
1. Get the fonts as `.woff2` web font files.
2. Name them exactly as below and put them in the **`fonts/`** folder:
   - `fonts/new-kansas-extraswash.woff2`
   - `fonts/itc-avant-garde-gothic-pro-medium.woff2`
3. In `config.js`, change `newKansas: false` and/or `avantGarde: false` to `true`.

---

## For whoever maintains this

Plain HTML, CSS and JavaScript: no framework, no build step, nothing loaded from other websites at run time.

| File | What it does |
|---|---|
| `index.html`, `app.js`, `styles/app.css` | The builder pages and behavior |
| `setup.js` | The Setup and reminders page (anyone signed in, at `#setup`; reads and writes the real Sheet) |
| `home.js` | The newsletter home page (signed in, at `#home`): past issues from the website and every reminder sent |
| `setup-helpers.js` | Pure helpers for that page: slug from title, email lists, validation, placeholders |
| `setup-fake.js` | An in-memory stand-in for the backend's setup actions, used by the browser tests. Sends nothing. |
| `apps-script/` | The backend's Api.gs and Wordpress.gs (the setup and reminder actions are being built separately to the contract in the appendix) |
| `render-board.js` | Pure function: issue + items in, board HTML and CSS out (also UTM tagging, validation, email removal). Runs in the browser and in Node. |
| `styles/board.css` | The board's look; the single place for brand colors and fonts |
| `config.js` | Settings (no secrets) |
| `sample-data.json`, `samples/` | Demo data and placeholder images |
| `fonts/`, `vendor/` | Self-hosted fonts and html-to-image 1.11.11 (for the PNG), each with its license |
| `dist/` | Generated: `board.css` for WordPress and a sample board |
| `tests/` | Unit tests and browser acceptance checks |
| `reference/` | The process book, workflow deck, brand guide and images this is based on |

**The Apps Script contract:** every call is a `POST` to `APPS_SCRIPT_URL` with `Content-Type: text/plain` and a JSON body that includes `idToken`, the volunteer's Google ID token. `{"action":"items", idToken}` returns `{ok, issue, items}` (`issue.weekSummary` is optional; if present it pre-fills the weekly summary box); `{"action":"publish", idToken, slug, title, html}` publishes a post in the Newsletters category and returns `{ok, url, postId, status}`, where `status` is `"publish"` or `"draft"` (a missing status counts as published; a `?p=` address is treated as a draft). The builder never guesses the address: it uses `url` from this reply. Issue slugs follow past issues, month, two-digit year and "newsletter", e.g. `dec-26-newsletter`; the slug is also the `utm_campaign` on every tracked link. Re-publishing within 45 days updates the post; after that the script refuses with a plain-language `error`. On failure: `{ok:false, error}`. If the sign-in is missing, expired or not allowed, return `{ok:false, error:"...", reauth:true}` and the builder asks the volunteer to sign in again.

**The Apps Script must verify every `idToken` with Google.** The builder only reads the name from it; anyone could send a made-up one. A minimal check:

```js
var CLIENT_ID = 'the same value as GOOGLE_CLIENT_ID in config.js';
var DOMAIN = '350seattle.org';

function checkSignIn_(idToken) {
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken || ''),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw { reauth: true, error: 'Please sign in again.' };
  var c = JSON.parse(res.getContentText());       // Google has checked the signature and expiry
  var email = String(c.email || '').toLowerCase();
  if (c.aud !== CLIENT_ID || String(c.email_verified) !== 'true' || c.hd !== DOMAIN || !/@350seattle\.org$/.test(email)) {
    throw { reauth: true, error: 'Please sign in with your 350 Seattle email.' };
  }
  return email;  // optionally also check it against a list of newsletter volunteers
}
```

Never log the `idToken`, and never send a submitter's email back to the builder.

### Sample drafts (try publishing without going public)

In sample mode (**Try with sample data**), **Publish to website** saves the sample board to WordPress as a **private draft**, once sign-in and the Apps Script are set up. It's called "Sample (not public): December 2026" and uses its own address, `sample-dec-26-newsletter`, so it can never touch a real issue. Drafts aren't public: only people signed in to the WordPress admin can open them. Publishing the sample again updates the same draft. Delete it under **Posts** when you're done.

The builder asks for this with its own request, `"action": "publishDraft"`. An Apps Script without the addition below answers "not recognized", and nothing is sent to the website, so a sample can't go public by accident. Until sign-in or the Apps Script is set up, sample mode only pretends to publish.

**Apps Script files (one time):** the full, current backend files live in this repository's `apps-script/` folder. Replace or add these files in the Apps Script project attached to the newsletter Sheet (Extensions → Apps Script):

| In the Apps Script editor | Replace its whole contents with |
|---|---|
| `Api.gs` | [`apps-script/Api.gs`](apps-script/Api.gs) |
| `Wordpress.gs` | [`apps-script/Wordpress.gs`](apps-script/Wordpress.gs) |
| `Setup.gs` | leave it as it is (the repository copy, [`apps-script/Setup.gs`](apps-script/Setup.gs), is the same) |
| `Admin.gs` (new: **+** next to Files → Script, name it `Admin`) | [`apps-script/Admin.gs`](apps-script/Admin.gs): the Setup and reminders page |

Open the file on GitHub, click **Raw**, select all and copy; in the Apps Script editor, open the matching file, select all, paste, and save (Ctrl+S). After adding `Admin.gs`, pick **authorizeAdmin** in the function menu at the top of the editor and click **Run** once: Google asks to let the script send email (the reminders), manage the Form and run daily (automatic reminders); allow it. Then **Deploy → Manage deployments → pencil → Version: New version → Deploy**. The web app address stays the same, and your Script properties (passwords, IDs) aren't touched: they never live in these files.

`tests/apps-script.test.js` and `tests/admin-gs.test.js` run these files with stand-ins for Google and WordPress, to check publishing, sample drafts and the sign-in checks.

### One-time setup: signing in with 350 email

Needs someone with access to 350 Seattle's Google Workspace (about 10 minutes).

1. Go to https://console.cloud.google.com/ while signed in with a 350 account, and create a project (e.g. "Newsletter Builder").
2. **APIs & Services → OAuth consent screen**: choose **Internal** (only 350 accounts can sign in), app name "350 Newsletter Builder", and the scopes `openid`, `email`, `profile`.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**:
   - **Authorized JavaScript origins**: `https://350-seattle.github.io` (and `http://localhost:8000` for testing).
   - **Authorized redirect URIs**: `https://350-seattle.github.io/Newsletter/auth-callback.html` (and `http://localhost:8000/auth-callback.html`).
4. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`; it is not a secret) into `config.js` as `GOOGLE_CLIENT_ID`, and into the Apps Script as `CLIENT_ID`.
5. Check `EMAIL_DOMAIN` in `config.js` matches 350's email domain.

The builder loads no Google script: the sign-in window goes straight to Google, and Google sends the result to `auth-callback.html` on this site, which hands it back to the builder tab and closes.

### The Google Sheet panel

Set `SHEET_URL` in `config.js` to the Sheet's normal address (from the browser bar). The builder only shows the Sheet to volunteers signed in with their 350 email: signed out, there is no Sheet and no link to it on the page, and signing out or the sign-in expiring hides it again. That keeps it off screens it shouldn't be on, but **the real lock is Google's own sharing**: `config.js` is public in this GitHub repository, so treat the Sheet's address as known. The builder never reads the Sheet; Google shows it inside the panel only to people the Sheet is shared with. Keep the Sheet's sharing **Restricted** (not "Anyone with the link"), and never use **File → Share → Publish to web**: that makes everything public, including submitters' email addresses. The builder refuses "Publish to web" links. Remember that the Sheet itself contains submitters' contact emails, so only share it with the newsletter volunteers.

### Running it on your own computer

The builder must be opened from a web address, not by double-clicking `index.html`. From the project folder:

```
python -m http.server 8000
```

Then open http://localhost:8000/?demo=1 (Node users can run `npx http-server -p 8000` instead).

### Tests

```
node tools/build-dist.js            # regenerate dist/ after changing board.css or config.js
node --test tests/                  # unit tests: board safety, UTM rules, setup helpers, privacy rules
cd tests/e2e
npm install                         # once; dev-only (puppeteer-core, lighthouse)
node run.mjs                        # 20 browser checks, using installed Chrome and a fake backend
```

The browser checks write screenshots, the PNG and Lighthouse reports to `tests/e2e/output/` (not committed). Set `CHROME_PATH` if Chrome is somewhere unusual. Progress notes for ongoing work are in `PROGRESS.md`.

---

## Appendix: backend contract for Setup and reminders

For whoever maintains the Apps Script. Same transport as the other actions: a `POST` to `APPS_SCRIPT_URL` with `Content-Type: text/plain` and a JSON body with `action` and `idToken`. Every reply is `{ok:true, ...}` or `{ok:false, error:"plain words", reauth?:true, forbidden?:true}`. `reauth` makes the builder ask for a new sign-in; `forbidden` shows "Only newsletter admins can do that." The builder shows Setup to anyone signed in and doesn't wait for `me`. [`apps-script/Admin.gs`](apps-script/Admin.gs) implements these actions against the real Sheet and lets every verified 350 account use them. Error text should never include an email address (the builder also removes any it finds).

| Action | Who | Send | Reply (besides `ok`) |
| --- | --- | --- | --- |
| `me` | any 350 account | nothing | `you:{email, isAdmin}` |
| `home` | any 350 account | nothing | `current:{title, slug, deadline, issueOpens}`, `issues:[{title, url, date, status, slug, sample}]` (the Newsletters category, newest first), `issuesError?` (the website couldn't be read; the rest still comes back), `reminders:{automatic, nextRun, log:[...] newest first}` |
| `adminState` | admin | nothing | `sheet`, `form`, `settings`, `teams`, `sections`, `reminders` (below) |
| `buildTabs` | admin | nothing | `created:[tab names]` (only creates missing tabs) |
| `saveSettings` | admin | `settings:{...any of the fields below}` | `settings` |
| `saveTeams` | admin | `teams:[{name, leadNames, leadEmails, active}]` | `teams`, `formUpdated:bool`, `warning?` |
| `saveSections` | admin | `sections:["Events", ...]` | `sections`, `formUpdated:bool`, `warning?` |
| `createForm` | admin | nothing | `url`, `warnings:[...]` |
| `setFormOpen` | admin | `open:bool` | `accepting:bool` |
| `reminderPreview` | admin | `kind:"first"` or `"final"` | `subject`, `body`, `recipients:[{team, emails:[...]}]`, `skipped:[{team, reason}]`, `alreadySent:{when}` or null, `quotaLeft` |
| `sendReminders` | admin | `kind`, `force?:bool` | `sent:[{team, emails}]`, `skipped`, `failed:[{team, error}]`, `summarySentTo` |
| `sendTestReminder` | admin | nothing | `sentTo` (always the signed-in person's own address) |
| `setAutomaticReminders` | admin | `on:bool` | `automatic:bool`, `nextRun` |
| `markSent` | any 350 account | `items:[{id, headline}]` from the loaded blurbs | `marked:n`, `skipped:n` |

The `items` reply also carries `you:{email, isAdmin}`; if it's missing, the builder treats the person as not an admin. `sendReminders` replies `{ok:false, needsForce:true, error:"First reminders were already sent on Dec 6."}` when that kind already went out for this issue; the builder resends with `force:true` only after a second, separate confirmation.

`adminState` shapes (dates are `yyyy-mm-dd`; times are display strings already in the Sheet's time zone; the builder does no time zone maths):

```json
{
  "ok": true,
  "sheet": { "tabsBuilt": true },
  "form": { "exists": true, "url": "https://forms.gle/example", "accepting": true },
  "settings": {
    "issueTitle": "December 2026",
    "issueSlug": "dec-26-newsletter",
    "deadline": "2026-12-11",
    "issueOpens": "2026-12-01",
    "coordinatorEmail": "news@example.org",
    "firstReminderDays": 5,
    "finalReminderDays": 1,
    "reminderSubject": "{issueTitle}: your update is due {deadline}",
    "reminderBody": "Hi {leadNames},\n\nPlease send {team}'s update for {issueTitle} by {deadline}: {formLink}\n\nThank you!"
  },
  "teams": [
    { "name": "Climate Action", "leadNames": "Ana, Ben", "leadEmails": "ana@example.org, ben@example.org", "active": true, "submitted": false, "lastSubmitted": "" }
  ],
  "sections": ["Events", "Action Alerts"],
  "reminders": {
    "automatic": false,
    "nextRun": "",
    "quotaLeft": 1480,
    "log": [ { "when": "2026-12-06 9:00 AM", "kind": "first", "team": "Climate Action", "result": "sent", "by": "automatic" } ]
  }
}
```

The reminder placeholders are `{team}`, `{leadNames}`, `{deadline}`, `{issueTitle}` and `{formLink}`. `submitted` means the team has sent at least one response since `issueOpens`. "Start a new issue" sends `saveSettings` with `issueOpens` set to the browser's date that day (`yyyy-mm-dd`).

How the builder uses it, and what it relies on:
- The browser never sends email and never chooses recipients: teams are saved with `saveTeams`, and `sendReminders` sends only `kind` (and `force`), so the server sends to what it has saved.
- `reminderPreview`'s `subject` and `body` are shown as plain text, as given; the builder labels them "Shown for the first team".
- The Form's edit address is never sent to or shown by the builder; only the public `url`.
- `markSent` gets the ids and headlines of the blurbs included on the board (not the ones left out), so left-out blurbs can come back in a later issue.
- `setup-fake.js` is a working reference of these replies (the browser tests use it).
