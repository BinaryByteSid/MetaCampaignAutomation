# Meta Campaign Automation via Google Sheets

Launch **real** Meta (Facebook / Instagram) campaigns, ad sets and ads straight from a Google Sheet.
Built with Google Apps Script and the Meta Marketing API (Graph API **v27.0**, configurable).

> **Assessment:** Jaadu Diet — Task 2 "Meta Campaign Automation via Google Sheets".
> Everything that can be tested without Meta credentials is covered by 112 automated tests.
> A live launch needs your own Meta access token, ad account and Page (see [Live launch checklist](#live-launch-checklist)).
> This repository contains no fabricated launch results, IDs or screenshots.
>
> 🎬 **Demo video:** [demo/BCT_DEMO.mp4](demo/BCT_DEMO.mp4): a real run in Google Sheets against a Meta ad account (see [demo/README.md](demo/README.md)).

---

## Contents

1. [Overview](#1-overview)
2. [Features](#2-features)
3. [Architecture](#3-architecture)
4. [Technology stack](#4-technology-stack)
5. [Prerequisites](#5-prerequisites)
6. [Google Sheets setup](#6-google-sheets-setup)
7. [Google Apps Script setup](#7-google-apps-script-setup)
8. [Deploying the script](#8-deploying-the-script)
9. [Configuring Meta credentials](#9-configuring-meta-credentials)
10. [Creating a Meta developer app](#10-creating-a-meta-developer-app)
11. [Getting an access token](#11-getting-an-access-token)
12. [Required Meta permissions](#12-required-meta-permissions)
13. [Finding the Ad Account ID](#13-finding-the-ad-account-id)
14. [Page ID, Instagram account ID and Pixel ID](#14-page-id-instagram-account-id-and-pixel-id)
15. [Sample campaign data](#15-sample-campaign-data)
16. [Validating campaigns](#16-validating-campaigns)
17. [Launching campaigns](#17-launching-campaigns)
18. [Verifying in Meta Ads Manager](#18-verifying-in-meta-ads-manager)
19. [Troubleshooting](#19-troubleshooting)
20. [Security](#20-security)
21. [API limitations](#21-api-limitations)
22. [Testing](#22-testing)

[Live launch checklist](#live-launch-checklist) · [Submission checklist](#submission-checklist)

---

## 1. Overview

Each row of the **Campaigns** sheet describes one ad. Rows that share a *Campaign Name* become one Meta campaign. Rows that share a *Campaign Name* and an *Ad Set Name* become one ad set.

```
Campaigns sheet (one row = one ad)             Meta ad account
────────────────────────────────────           ──────────────────────────────
Campaign A │ Ad Set 1 │ Ad 1  ─┐               Campaign A
Campaign A │ Ad Set 1 │ Ad 2  ─┼──────────▶      ├─ Ad Set 1 ─ Ad 1, Ad 2
Campaign A │ Ad Set 2 │ Ad 3  ─┘                 └─ Ad Set 2 ─ Ad 3
Campaign B │ Ad Set 1 │ Ad 4  ─┐               Campaign B
Campaign B │ Ad Set 1 │ Ad 5  ─┘                 └─ Ad Set 1 ─ Ad 4, Ad 5
```

From the **🚀 Meta Campaign Automation** menu you can:

- validate every row, with all problems reported at once;
- confirm what will be created;
- launch the rows. The script creates campaign → ad set → image/video → creative → ad in dependency order through the Marketing API. Each Meta ID is written back into the sheet as soon as Meta returns it.

Objects are created **PAUSED** by default, so nothing spends until you activate it.

## 2. Features

| Area | What is implemented |
|---|---|
| Sheet template | 52 columns: separate campaign-level and ad-set-level budgets; separate campaign, ad set and ad statuses; separate campaign, ad set, media, creative and ad IDs. Dropdowns, header notes, navy headers, frozen header row, filters, alternating rows and status colours |
| Sheets | Campaigns, Error Log, Execution Log, Dashboard, Instructions, Targeting Lookup, hidden _Registry |
| Menu | Configure API Credentials · Test Meta API Connection · Validate All / Selected · Launch All Ready / Selected · Verify Launched Objects · Look Up Targeting · Refresh Dashboard · View Execution Logs · Reset Failed Rows · Template (set up/repair, sample data, cancel resume) |
| Meta API | `POST /act_{id}/campaigns`, `/adsets`, `/adimages`, `/advideos` (graph-video host, with processing wait), `/adcreatives` (`object_story_spec` for image `link_data` and `video_data`), `/ads`; targeting search for interests and locations; read-back verification through a batch request |
| Validation | More than 60 field rules, objective ↔ optimization goal ↔ billing event compatibility, pixel requirements, special ad categories, date and budget rules, group consistency, duplicate ad names and copied IDs |
| Idempotency | Row and group IDs, a persistent registry, pending-create markers, reconciliation by name after an uncertain request, `LockService`, and a launch request ID per row |
| Reliability | Retries with back-off only for transient errors; a create is never retried blindly; the run pauses before the 6-minute limit and resumes automatically; partial failures only affect their own branch |
| Errors | Each error records the Meta code and subcode, a readable message, the raw API response (token redacted) and a suggested fix, in the row and in the Error Log sheet |
| Security | Token stored in User Properties and sent only in the `Authorization` header; optional `appsecret_proof`; the token is redacted from all output and never written to a cell, log or alert |

## 3. Architecture

```
apps-script/
  Config.gs           API version, column schema, enums, mappings, limits
  Utilities.gs        Util: pure helpers (parsing, dates, currency units, redaction)
  RowModel.gs         rows ↔ objects, defaults, grouping, Launch Request IDs
  Validation.gs       Validator: field, group and consistency rules
  Targeting.gs        interests/locations/placements → targeting spec (Targeting Search API)
  PayloadBuilder.gs   Payloads: request bodies for campaigns/adsets/adcreatives/ads
  MetaApi.gs          HTTP client: auth, retries, uploads, lookups, batch verification
  MetaErrors.gs       error classes + classification (transient / auth / permission / …)
  BatchProcessor.gs   LaunchEngine: idempotent creation pipeline, reconciliation, resume
  StateStore.gs       pending-create markers, resume queue, execution clock
  Registry.gs         parent-child registry (hidden _Registry sheet)
  SheetManager.gs     template set-up/repair, formatting, row I/O by header name
  ErrorLogger.gs      Error Log / Execution Log / Targeting Lookup writers
  Dashboard.gs        KPI formulas + campaign summary table
  Instructions.gs     Instructions sheet
  SampleData.gs       labelled SAMPLE rows
  Credentials.gs      secure configuration, connection test
  ConfigDialog.html   credentials dialog
  Menu.gs             onOpen menu
  Code.gs             menu handlers, onEdit, validation/launch orchestration
  appsscript.json     manifest (V8, scopes)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the launch sequence, the idempotency design and the data flow.

## 4. Technology stack

- **Google Sheets** as the user interface; **Google Apps Script (V8)** as the backend.
- **Meta Marketing API / Graph API v27.0** through `UrlFetchApp`.
- **PropertiesService** for secrets and state, **LockService** to stop two launches running at once, **ScriptApp** triggers to resume long runs.
- **Node.js ≥ 18** (`node:test`) for local tests, with no npm dependencies. **Python 3 + openpyxl** only to rebuild the .xlsx template.
- Optional: **clasp** to push the code from the terminal.

## 5. Prerequisites

| You need | Why |
|---|---|
| A Google account | to own the spreadsheet and authorise the script |
| A Meta Business portfolio (business.facebook.com) | holds the ad account, Page and system user |
| A Meta ad account whose status is **Active**, with a payment method | Meta only creates ads in active accounts |
| A Facebook Page you can advertise for | every ad runs as a Page |
| A Meta developer app (type *Business*) with the **Marketing API** product | issues the access token |
| Optional: a Meta Pixel (dataset) | only for `OFFSITE_CONVERSIONS` / `VALUE` goals (the sample's `OUTCOME_SALES` campaign) |
| Optional: Node.js 18+ | only to run the local tests |

## 6. Google Sheets setup

**Option A – start blank (recommended)**

1. Create a new Google Sheet: <https://sheets.new>.
2. Add the script (section 7), reload the sheet, then choose **🚀 Meta Campaign Automation → 🧰 Template → Set Up / Repair Template**. All sheets, dropdowns, notes and formatting are created.
3. Optionally choose **🧰 Template → Load Sample Data**.

**Option B – import the ready-made template**

1. In Google Sheets choose **File → Import → Upload** and select `spreadsheet/Meta_Campaign_Automation_Template.xlsx`, then **Replace spreadsheet**.
2. Add the script (section 7), reload, then run **Template → Set Up / Repair Template** once. This applies Google Sheets–specific validation and the live dashboard formulas; existing rows are kept.

`spreadsheet/sample_campaign_data.csv` holds the same sample rows as a CSV.

## 7. Google Apps Script setup

**Copy and paste (no tools needed)**

1. In the sheet open **Extensions → Apps Script**.
2. In the editor click ⚙️ **Project Settings** and tick **Show "appsscript.json" manifest file in editor**.
3. Back in **Editor**, replace the contents of `appsscript.json` with [`apps-script/appsscript.json`](apps-script/appsscript.json).
4. For every `.gs` file in `apps-script/`, click **+ → Script** and give it the same name without `.gs` (for example `Config`), then paste its contents. Delete the default `Code.gs` content and paste `apps-script/Code.gs`.
5. Click **+ → HTML** and name it `ConfigDialog` (exactly this name), then paste `apps-script/ConfigDialog.html`.
6. Click 💾 **Save**, close the editor and reload the spreadsheet. The **🚀 Meta Campaign Automation** menu appears.
7. The first time you run a menu item, Google asks you to authorise the script:

| Scope | Used for |
|---|---|
| `spreadsheets.currentonly` | read and write this spreadsheet only |
| `script.external_request` | call `graph.facebook.com` and download creative images |
| `script.container.ui` | menu, dialogs, alerts |
| `script.scriptapp` | the one-minute resume trigger for long launches |

Because this is your own unverified script, Google shows "Google hasn't verified this app". Choose **Advanced → Go to (project name)**.

**With clasp (terminal)**

```powershell
npm install -g @google/clasp
```
```powershell
clasp login
```
```powershell
clasp create --type sheets --title "Meta Campaign Automation" --rootDir apps-script
```
```powershell
clasp push
```
```powershell
clasp open
```

`clasp create --type sheets` creates a new spreadsheet with the script bound to it. To use an existing sheet instead, copy `.clasp.json.example` to `.clasp.json`, set `scriptId` (from **Apps Script → Project Settings → Script ID**), then run `clasp push`.

## 8. Deploying the script

The script is **container-bound**: it runs inside the spreadsheet and needs no web-app or add-on deployment. Anyone with edit access to the sheet gets the menu. Each person must:

1. authorise the script once (section 7), and
2. save **their own** access token (it is stored per Google user).

The ad account ID, API version and default IDs are shared by everyone who uses the spreadsheet.

## 9. Configuring Meta credentials

**🚀 → ⚙️ Configure API Credentials** opens a dialog:

| Field | Stored in | Notes |
|---|---|---|
| Access token | User Properties (private to you) | never shown again; leave blank to keep the saved one |
| App secret (optional) | User Properties | enables `appsecret_proof` (required if *Require App Secret* is on in your app) |
| App ID (optional) | Document Properties | reference only |
| Ad Account ID | Document Properties | `act_123…` or `123…` |
| Marketing API version | Document Properties | default `v27.0` |
| Default Page / Instagram account / Pixel ID | Document Properties | used when a row leaves the cell blank |
| Strict interest matching | Document Properties | fail unless Meta returns an exact interest name |

Then run **🚀 → 🔌 Test Meta API Connection**. It checks:

- that the token is valid;
- that `ads_management` and the recommended permissions are granted;
- the ad account's status, currency and time zone;
- that the default Page is accessible.

*Alternative without the dialog:* in Apps Script open **Project Settings → Script properties**. Script properties are shared, so prefer the dialog for the token.

## 10. Creating a Meta developer app

1. Go to <https://developers.facebook.com/apps> → **Create app**. Choose the use case **Other** → app type **Business**, and connect it to your Business portfolio.
2. In the app dashboard, **Add product → Marketing API**.
3. **App settings → Basic:** add a Privacy Policy URL and a category. Copy the App ID and App Secret if you want `appsecret_proof`.
4. Switch **App Mode** to **Live**. Meta refuses to create ad creatives from apps in Development mode (error subcode `1885183`).
5. Standard Access to the Marketing API is enough to manage ad accounts that your own Business portfolio owns or has access to.

## 11. Getting an access token

**Recommended: System User token (does not expire)**

1. Go to <https://business.facebook.com/settings> → **Users → System users → Add** and create an Admin system user.
2. **Assign assets:**
   - the **ad account** with *Manage campaigns* (full control);
   - the **Page** with permission to create ads;
   - the **Pixel**, if you use one.
3. Click **Generate new token**, select your app, choose *Never* as the expiry, and tick the permissions in section 12. Copy the token.

**Quick alternative: user token (for testing)**

1. Open <https://developers.facebook.com/tools/explorer>, select your app, and add the permissions in section 12. Click **Generate Access Token**.
2. The token expires in about 1–2 hours. Extend it in the [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/) with **Extend Access Token** (about 60 days).
3. Your Facebook user must have an Advertiser or Admin role on the ad account and the Page.

## 12. Required Meta permissions

| Permission | Needed for |
|---|---|
| **`ads_management`** (required) | creating campaigns, ad sets, creatives, ads, images and videos |
| `ads_read` | reading objects back (verification, reconciliation lookups) |
| `business_management` | ad accounts, Pages and Pixels owned by a Business portfolio, and system users |
| `pages_show_list`, `pages_read_engagement` | reading the Page used as the ad identity |
| `pages_manage_ads` | creating ads with the Page identity (`object_story_spec.page_id`) |
| `instagram_basic` | only if you set an Instagram account ID |

Account access matters as much as token permissions. The token's user or system user needs a role on the **ad account**, the **Page** and the **Pixel**. Missing access produces errors #10, #200–#299 or "does not exist", and the Error Log explains what to fix.

## 13. Finding the Ad Account ID

- In **Ads Manager**, the URL contains `act=1234567890`. Enter `act_1234567890`; the `act_` prefix is optional.
- Or go to **Business Settings → Accounts → Ad accounts**; the ID is shown under the account name.

## 14. Page ID, Instagram account ID and Pixel ID

| ID | Where to find it |
|---|---|
| **Page ID** | Your Page → **About → Page transparency**, or **Business Settings → Accounts → Pages**. Graph API Explorer: `GET /me/accounts` |
| **Instagram account ID** | **Business Settings → Accounts → Instagram accounts**, or `GET /{page-id}?fields=instagram_business_account`. It is sent as `instagram_user_id`, which replaced `instagram_actor_id` in Marketing API v22.0. Leave it blank to use the Page-backed Instagram identity. |
| **Pixel / dataset ID** | **Events Manager → Data sources** → select the pixel → the ID is under its name |

Set the IDs once as defaults in **Configure API Credentials**, or per row in the *Page ID*, *Instagram Account ID* and *Pixel ID* columns.

## 15. Sample campaign data

**🧰 Template → Load Sample Data** appends six rows. All names contain **SAMPLE**, and the ad copy is tagged `[SAMPLE AD]`.

| Campaign | Setup | Ad sets → ads |
|---|---|---|
| SAMPLE – Immunity Boost Campaign | `OUTCOME_SALES`, **campaign** daily budget ₹1,000, `OFFSITE_CONVERSIONS`/`PURCHASE` (needs a Pixel ID) | Mumbai Health Audience → image ad + video ad |
| SAMPLE – Daily Wellness Traffic | `OUTCOME_TRAFFIC`, **ad set** daily budgets ₹500 each, `LINK_CLICKS` | Bengaluru Fitness Enthusiasts → 2 image ads (manual placements); Delhi NCR Nutrition Seekers → 1 image ad |
| SAMPLE – Validation Demo (incomplete) | deliberately invalid: no headline, bad URL, zero budget, end before start | 1 row |

The sample totals are 2 launchable campaigns, 3 ad sets and 5 ads, plus 1 invalid row to demonstrate validation. Start dates are tomorrow at 09:00 and end dates are 30 days later; all statuses are PAUSED.

The assets are placeholders: images from picsum.photos, the public *Big Buck Bunny* clip, and landing pages on example.com. Replace them before running a real campaign. If you have no Pixel, change the first campaign to `OUTCOME_TRAFFIC` / `LINK_CLICKS` and clear *Conversion Event*.

## 16. Validating campaigns

Run **🚀 → ✔️ Validate All Rows** (or **Validate Selected Rows**).

- Each row is checked against every rule, and all issues are listed together. Rows of the same campaign or ad set must agree on every campaign-level and ad-set-level column.
- Valid rows become **READY TO LAUNCH** (blue). Invalid rows become **ERROR** (red), with the reasons in the row's *Error Log* cell and a line in the **Error Log** sheet.
- The summary dialog shows how many rows are ready, invalid or already launched, plus the counts of campaigns, ad sets and ads.
- Editing an input cell later sets the row back to **DRAFT**.

The full rule list is in [tests/validation-test-cases.md](tests/validation-test-cases.md).

## 17. Launching campaigns

1. Choose **🚀 → Launch All Ready Campaigns** (all READY TO LAUNCH rows) or **Launch Selected Rows** (select rows on the Campaigns sheet first).
2. The script re-validates the rows, reads the ad account (it must be Active), and shows a confirmation:
   - the ad account, currency and API version;
   - new vs. reused campaigns, ad sets and ads;
   - validation errors excluded from the launch;
   - whether objects will be PAUSED or ACTIVE.
3. If any campaign, ad set or ad is set to **ACTIVE**, a second confirmation lists them. Nothing is activated without this explicit *YES*.
4. During the run the status moves from **PROCESSING** to **LAUNCHED**, **ERROR** or **NEEDS REVIEW**. IDs appear in the row as Meta returns them.
5. When the run finishes, the script reads the objects back from Meta into **Meta Verification** (for example `Campaign: PAUSED · Ad set: PAUSED · Ad: PAUSED`), adds a line to the **Execution Log** and refreshes the **Dashboard**.

**Running it again is safe.** Before creating anything the script checks four things:

1. Is there an ID in the row or in any row of the same campaign or ad set?
2. Is there an ID in the hidden **_Registry** sheet?
3. Is there an unconfirmed earlier attempt? If so, the script looks the object up by name in Meta.
4. Is another launch running? `LockService` blocks concurrent runs.

As a result, clicking Launch twice, retrying after an error, or adding new ad rows to an already-launched ad set never duplicates a campaign or ad set.

**Interest groups.** The **Interests** column is a dropdown fed by the **Interest Groups** sheet. Each row there is an umbrella name and its interests separated by commas, e.g. `Fitness & Yoga` → `Physical fitness, Yoga`. When a row is validated or launched, the group name is replaced by its interests, which are then resolved through Meta's interest search as usual. New groups appear in the dropdown at once. Typing interest names or IDs separated by `;` still works. Editing a group marks the launched rows that use it **UPDATE PENDING**, so the next launch updates their ad set targeting.

**Changing launched rows.** Edit a launched row and it turns **UPDATE PENDING**. The next **Launch All Ready** (or **Launch Selected Rows**) reads the live campaign, ad set, ad and creative back from Meta, compares them with the sheet, lists the differences in the confirmation dialog and updates the **same** objects with `POST /{object-id}`. Only changed fields are sent, and rows that already match Meta are left alone.

| What you change | What happens in Meta |
|---|---|
| Name, status, budget amount, bid amount / strategy, start / end date, locations, age, gender, interests, placements, Advantage+ audience | the existing campaign / ad set / ad is updated in place |
| Primary text, headline, description, landing page, CTA, Page, image or video | a new creative is created (creatives cannot be edited) and the existing ad is switched to it; the ad is reviewed again. A new Image / Video URL is uploaded first |
| Objective, special ad categories, budget type, optimization goal, billing event, Pixel / conversion event | refused, because Meta does not allow it after creation; the row becomes ERROR with an explanation and nothing is sent |

Setting something to ACTIVE this way needs the same second confirmation as a new launch.

**Large batches and videos:** the run stops before Apps Script's 6-minute limit, or when a video is still processing at Meta. The remaining rows stay PROCESSING and a one-off trigger resumes them about a minute later, for up to 10 automatic runs. **🧰 Template → Cancel Scheduled Resume** stops that.

## 18. Verifying in Meta Ads Manager

1. Open <https://adsmanager.facebook.com/> and select the same ad account.
2. Search for the campaign name, or filter by the **Campaign ID** shown in the sheet.
3. Open the campaign. Its ad sets and ads appear with the same IDs as the *Ad Set ID* and *Ad ID* columns.
4. Use **🚀 → 🔎 Verify Launched Objects in Meta** at any time to refresh *Meta Verification* from the API.

**Created is not the same as delivering.** PAUSED objects never spend. ACTIVE ads go through Meta review (`IN_PROCESS` / `PENDING_REVIEW`) and need an active payment method and active parents before they deliver. The script never claims an ad is delivering.

## 19. Troubleshooting

| Symptom / Meta error | Fix |
|---|---|
| `#190` invalid or expired token | Create a new token (System User tokens do not expire) and save it in Configure API Credentials |
| `#10`, `#200–299` permission errors | Add `ads_management` and the Page permissions, and assign the ad account, Page and Pixel to the token's user or system user |
| `1885183` "app in development mode" | App dashboard → switch App Mode to **Live** |
| "Must specify … `is_adset_budget_sharing_enabled`" | Already handled: the script sends `false` when budgets are on ad sets. Make sure you use v24.0 or later |
| Budget too low | Raise it to the minimum quoted in the message (it depends on currency and optimization goal) |
| `OFFSITE_CONVERSIONS` requires a pixel | Fill *Pixel ID* and *Conversion Event*, or use `LINK_CLICKS` |
| "Location … not found" or an unexpected interest | Run **Look Up Targeting (Selected Rows)** and replace names with the IDs or keys shown (`city_key:…`, interest ID) |
| Overlapping locations error | Do not combine a country with a city inside that country in the same ad set |
| Row is **NEEDS REVIEW** | A create request's result was unknown and could not be confirmed. Check Ads Manager, paste the ID into the row if the object exists, then **Reset Failed Rows** and launch again |
| Row stays **PROCESSING** | It is waiting for the automatic resume or for video processing. Check the Execution Log; run **Launch Selected Rows** to resume it manually |
| `#2635` deprecated version | Set a newer API version in Configure API Credentials |
| "Another launch is already running" | Wait for the other run; the lock is released at the end of every run |

## 20. Security

- **Token storage:** the token lives in the user's private `UserProperties` and is never written to a cell, the Error Log, the Execution Log, an alert or the console. The dialog never sends it back to the browser.
- **Token transport:** it is sent only in the `Authorization: Bearer` header, never in URLs. Image downloads from third-party hosts are made **without** the token.
- **Redaction:** every message and API response passes through `Util.redact()` before it is stored. Tests assert that the token never appears in any cell.
- **Optional `appsecret_proof`:** HMAC-SHA256 of the token with the app secret.
- **Narrow scopes:** `spreadsheets.currentonly` limits the script to this spreadsheet only.
- **No accidental spend:** PAUSED is the default status, every launch needs a confirmation, ACTIVE objects need a second confirmation, and no time-based trigger ever activates anything. The resume trigger only continues a launch the user already confirmed.
- **Shared spreadsheets:** each editor uses their own token, so revoking one person's access does not affect the others.

## 21. API limitations

- **Supported objectives:** traffic, sales, awareness, engagement and website leads. `OUTCOME_APP_PROMOTION` is in the dropdown but rejected with an explanation, because app campaigns need an app ID and store URL. Instant-form leads, catalog/Advantage+ shopping campaigns, carousels, dynamic creative and Reach & Frequency buying are out of scope.
- **Shared fields:** one bid strategy per campaign, and one ad set definition per *Campaign Name + Ad Set Name*.
- **Media from public URLs:** images are downloaded by Apps Script (max 30 MB) and uploaded as `bytes`. Videos are fetched by Meta through `file_url` and must be publicly reachable.
- **Name resolution:** interest and location names are resolved through Meta's Targeting Search. A name without an exact match uses the closest result, which is logged in Targeting Lookup, unless *strict matching* is on.
- **Changes after launch:** supported for the fields Meta allows to change (see *Changing launched rows*). Removing an end date, or switching the budget type, has to be done in Ads Manager or by launching a new campaign / ad set. Edits made in Ads Manager are overwritten by the sheet only when that row is launched again.
- **Rate limits:** the client backs off on rate-limit codes (`4`, `17`, `32`, `613`, `80000–80014`) and slows down when the usage headers pass 90%.
- **Advantage+ defaults:** Meta's newer API versions may switch on creative enhancements or other defaults (for example v27.0 changes product showcase and device-expansion defaults for some ads). Review the ads in Ads Manager before activating them.
- **Legacy calls avoided:** multi-ID `?ids=` lookups are a legacy feature unavailable to new apps, so verification uses a batch request instead.

Endpoint and field details: [docs/META_API_REFERENCE.md](docs/META_API_REFERENCE.md).

## 22. Testing

```powershell
npm test
```
```powershell
npm run check
```

| Suite | What it covers |
|---|---|
| `tests/grouping.test.js` | campaign / ad set grouping, multiple ads per ad set, defaults, request IDs |
| `tests/validation.test.js` | missing name, invalid objective, zero budget, invalid dates, missing image/headline, bad URL, group consistency, copied IDs, readiness summary, sample data |
| `tests/payload-targeting.test.js` | targeting parsing and search resolution; campaign, ad set, creative and ad payloads (currency units, CBO, special categories, Instagram identity) |
| `tests/metaapi.test.js` | token in header only, retries (rate-limit vs. network), uncertain creates, redaction, image and video upload, batch verification, error classification |
| `tests/launch.test.js` | 2 campaigns / 3 ad sets / 5 ads, dependency order, duplicate prevention, registry restore, existing IDs, partial failure recovery, error logging, reconciliation, time-budget resume, video processing, preflight checks |
| `tests/e2e.test.js` | the real menu functions against an in-memory Sheets mock and a **simulated** Graph API: set-up → credentials → sample data → validate → launch → relaunch (no duplicates) → verify, plus cancellation, ACTIVE confirmation, bad token and missing credentials |

**Unit and simulated tests vs. live tests:** every automated test runs offline against test doubles; they prove the logic and the glue code, **not** Meta's acceptance of the requests. The live integration test is the manual run in [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md), done with your own credentials. Detailed cases: [tests/validation-test-cases.md](tests/validation-test-cases.md).

---

## Live launch checklist

- [ ] The Meta app is type *Business*, has the Marketing API product added, and is in **Live** mode
- [ ] A system user (or your user) has access to the ad account, Page and Pixel
- [ ] The token has `ads_management`, `ads_read`, `business_management`, `pages_show_list`, `pages_read_engagement` and `pages_manage_ads`
- [ ] The ad account is **Active** and has a payment method
- [ ] The script is pasted into the sheet and authorised; **Template → Set Up / Repair Template** has been run
- [ ] **Configure API Credentials** is saved with the token, the ad account and a default Page ID (plus a Pixel ID for the sales sample)
- [ ] **Test Meta API Connection** shows only ✅
- [ ] Sample data is loaded and the placeholder image URLs and landing pages are replaced with your own (recommended)
- [ ] **Validate All Rows** shows 5 rows ready and the demo row as an error
- [ ] **Launch All Ready Campaigns** is confirmed, and IDs appear in the sheet
- [ ] The same IDs are visible in Ads Manager, and **Verify Launched Objects** shows them as PAUSED

## Submission checklist

- [ ] Google Sheet template shared (view or copy link), or `spreadsheet/Meta_Campaign_Automation_Template.xlsx`
- [ ] Apps Script code: the `apps-script/` folder (the `.gs` files plus `ConfigDialog.html` and `appsscript.json`)
- [ ] This README (setup, token, configuration, running)
- [ ] Demo video or screenshots following [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md), including **Ads Manager showing the same campaign, ad set and ad IDs**
- [ ] `npm test` output (97 passing)
- [ ] Repository zipped or pushed to GitHub (no `.clasp.json` and no tokens committed)

## License

MIT — see [LICENSE](LICENSE).
