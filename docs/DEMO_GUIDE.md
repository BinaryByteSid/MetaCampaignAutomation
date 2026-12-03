# Demo guide: recording proof of a live launch

The assessment asks for a video or screenshots that show a campaign launched from the sheet **and the same objects in Meta Ads Manager**.

All evidence must come from a real run against your own ad account. Do not edit IDs, mock screens or reuse someone else's screenshots. Keep all statuses **PAUSED** so nothing spends.

## Before recording

- [ ] Finish the [live launch checklist](../README.md#live-launch-checklist), and make sure **Test Meta API Connection** shows only ✅.
- [ ] Load fresh sample data in a clean sheet, or delete old rows, so the IDs are created on camera.
- [ ] Optional: replace the placeholder images and landing pages with your own brand assets.
- [ ] Hide anything sensitive:
  - never show the token (the dialog masks it; do not open the Graph API Explorer on camera);
  - blur the payment details in Ads Manager.
- [ ] Open two browser tabs: the Google Sheet and Ads Manager, already on the correct ad account.
- [ ] Use a screen recorder (Loom, OBS, or the Windows Snipping Tool's video mode) at 1080p.

## Recording script (about 4–6 minutes)

| # | Show | Say / point out |
|---|---|---|
| 1 | The Google Sheet with the **Campaigns** tab | "One row is one ad; rows sharing a campaign or ad set name are grouped." Hover over a header to show a note |
| 2 | The sample rows | 2 campaigns, 3 ad sets and 5 ads, plus the deliberately incomplete row. Point out the dropdowns, the campaign vs. ad set budgets, and the PAUSED statuses |
| 3 | **🚀 → Validate All Rows** | The summary dialog lists the incomplete row's problems at once (no headline, bad URL, zero budget, end before start). Show its red **ERROR** status, the Error Log cell and the **Error Log** sheet |
| 4 | Fix the errors | Either fill the headline, URL, budget and dates of that row, or leave it as the example of an excluded invalid row. Re-run **Validate**: the fixed rows become **READY TO LAUNCH** |
| 5 | The **🚀 Meta Campaign Automation** menu | Show every item briefly |
| 6 | **🚀 → Launch All Ready Campaigns** | The confirmation shows the ad account, currency, API version, new campaigns / ad sets / ads and "created PAUSED". Click **Yes** |
| 7 | The ID columns filling in | Show Campaign ID, Ad Set ID, Image Hash / Video ID, Creative ID and Ad ID; Status **LAUNCHED**; and *Meta Verification* `Campaign: PAUSED · Ad set: PAUSED · Ad: PAUSED`. Show that rows of the same campaign and ad set share IDs |
| 8 | **Ads Manager → Campaigns** | Find the two SAMPLE campaigns. Add the *Campaign ID* column (Columns → Customize) or search by ID, and show it matches the sheet |
| 9 | **Ads Manager → Ad sets / Ads** | Open each campaign: the 3 ad sets and 5 ads, with matching IDs, budgets, schedule and targeting. Open one ad's preview to show the text, headline, CTA and image |
| 10 | **Execution Log** and **Dashboard** sheets | The run line: "SUCCESS: 2 campaign(s), 3 ad set(s), 5 ad(s) created", the duration and the API version. Then the KPI tiles and the campaign summary |
| 11 | Idempotency | Click **Launch All Ready Campaigns** again ("Nothing to launch"). Select the launched rows and click **Launch Selected Rows**: no new objects appear in Ads Manager. Optionally add a new ad row to an existing ad set and launch it, showing that it reuses the existing Ad Set ID |
| 12 | Optional: **Verify Launched Objects** | Show the statuses refreshed from Meta |
| 13 | Optional: **edit a launched row** | Change the campaign daily budget on both rows of a campaign (the rows turn UPDATE PENDING), run **Launch All Ready Campaigns**, show the confirmation listing `daily budget 1,000 INR → 500 INR`, then the new budget on the **same** campaign ID in Ads Manager |

## Screenshots, if not recording a video

Take one screenshot per step 3, 6, 7, 8, 9 and 10, and name them in order:

```
01-validation-errors.png
02-launch-confirmation.png
03-ids-written.png
04-ads-manager-campaigns.png
05-ads-manager-ads.png
06-execution-log.png
```

Each Ads Manager screenshot must show the **same IDs** that are visible in the sheet screenshot.

## If something fails on camera

That is also valid evidence of the error handling: show the row's Error Log cell and the Error Log sheet (code, message, suggested fix). Fix the cause, then run **Reset Failed Rows** and **Launch** again. The already-created parents are reused.

## After recording

- Pause or delete the sample campaigns in Ads Manager if you do not need them. Pausing is enough; they never spent.
- If the token was ever shown in a recording, revoke it at **Business Settings → System users → Revoke tokens**.
