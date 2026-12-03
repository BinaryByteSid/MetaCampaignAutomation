# Demo video: recording script (about 6 minutes)

Record the real screen. The video is evidence of a live launch, so every ID shown must come from your sheet and Ads Manager.

## Before recording

- [ ] Use **Snipping Tool → Record** (Win + Shift + R) or **Xbox Game Bar** (Win + Alt + R). Turn the microphone on for narration.
- [ ] Open two Chrome tabs: the Google Sheet, and Ads Manager on the same ad account. If you have no access to it, use the terminal output of `tools\list-campaigns.ps1` instead.
- [ ] **Hide the token.** Do not open the credentials dialog with the token visible, do not show the clipboard, and do not show the terminal while pasting.
- [ ] Close other tabs and notifications. Zoom the browser to 90% so more columns fit.
- [ ] For scene 8, pick one launched campaign whose budget you will change, e.g. *SAMPLE – Immunity Boost Campaign*, ₹1,000 → ₹800.

## Scenes

| # | Time | Show on screen | Say |
|---|---|---|---|
| 1 | 0:00–0:20 | The Google Sheet, Campaigns tab | "This is Meta campaign automation from Google Sheets. One row is one ad; rows with the same campaign and ad set names are grouped. Everything is created through Meta's Marketing API." |
| 2 | 0:20–0:50 | Click the **🚀 Meta Campaign Automation** menu and scroll through it slowly. Then open the **Instructions** sheet briefly | "The custom menu sets up the template, stores credentials, validates, launches, verifies and shows logs. The access token is stored in the user's private script properties, never in a cell." |
| 3 | 0:50–1:20 | **Test Meta API Connection** → the result dialog (no token in it) | "The connection test checks the token, permissions, that the ad account is active, and the Page." |
| 4 | 1:20–2:00 | Scroll the columns: campaign (dark blue), ad set, ad, then the system columns (Status, IDs). Point at the two budget styles: campaign budget on Immunity Boost, ad set budgets on Daily Wellness | "Campaign and ad set budgets are separate. Meta budgets are sent in paise. The status columns default to PAUSED." |
| 5 | 2:00–2:40 | **Validate All Rows** → the summary dialog. Then show the Error Log column / Error Log sheet for the demo row (if it is still in the sheet) | "Validation checks required fields, dates, URLs, budgets and objective-to-goal rules before anything is sent. All problems are listed at once." |
| 6 | 2:40–3:30 | The **launched rows**: Status LAUNCHED, Campaign ID, Ad Set ID, Image Hash / Video ID, Creative ID, Ad ID. Then **Verify Launched Objects** → the Meta Verification column fills in | "These rows were launched earlier. Every ID was written back as Meta returned it. Verify reads each object back from Meta: all PAUSED, so nothing spends." |
| 7 | 3:30–4:20 | **Ads Manager**: Campaigns tab (click *All ads* to clear the *Had delivery* filter) → the two SAMPLE campaigns. Open one → its ad sets → its ads. Show that the IDs match the sheet (add the *Campaign ID* column, or search by ID) | "Here are the same objects in Ads Manager: same names, same IDs, paused." |
| 8 | 4:20–5:10 | **Edit a launched row:** change Campaign Daily Budget on **both** rows of that campaign. The status turns **UPDATE PENDING**. Run **Launch All Ready** → the confirmation lists `daily budget 1,000 INR → 800 INR` → **Yes** → the result says *Updated in Meta*. Refresh Ads Manager: same campaign ID, new budget | "Editing a launched row doesn't create a duplicate. The script reads the live campaign from Meta, shows the exact difference, and updates the same campaign in place." |
| 9 | 5:10–5:35 | **Idempotency:** run **Launch All Ready** again → *Nothing to launch*. Select launched rows → **Launch Selected Rows** → *already match Meta* | "Launching again is safe: a registry, saved IDs, pending markers and a lock stop duplicates." |
| 10 | 5:35–6:00 | **Execution Log** sheet (including the earlier Delhi failure and the successful retry), then the **Dashboard** | "Every run is logged. The Delhi ad set first failed because Meta files New Delhi as a medium_geo_area; after the fix it launched, reusing the existing campaign. Thanks for watching." |

## After recording

- Trim the start and end in Clipchamp (preinstalled on Windows 11).
- Watch it once at full screen to check that no token, card or payment details are visible. Blur them in Clipchamp if they are.
- Export at 1080p and upload it as **unlisted** (YouTube or Google Drive, "anyone with the link").
- Optional: put the budget back to ₹1,000 with the same edit-and-launch steps.
