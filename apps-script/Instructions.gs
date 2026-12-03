/**
 * Instructions.gs
 * ---------------------------------------------------------------------------
 * Builds the in-spreadsheet "Instructions" sheet.
 */

const Instructions = {
  SECTIONS: [
    ['1. Configure credentials', [
      '🚀 Meta Campaign Automation → Configure API Credentials.',
      'Paste a Meta access token with ads_management (System User token recommended), your Ad Account ID (with or without "act_"), and optionally a default Facebook Page ID, Instagram account ID and Pixel ID.',
      'The token is stored in your private User Properties — never in a cell, log or alert. Other editors must save their own token.',
      'Run 🚀 → Test Meta API Connection: it checks the token, permissions, ad account status/currency and the default Page.'
    ]],
    ['2. Add campaign data', [
      'One row = one ad. Rows with the same Campaign Name form one campaign; rows with the same Campaign Name + Ad Set Name form one ad set.',
      'Campaign columns (dark navy headers) and ad set columns (blue headers) must be identical on every row of the same campaign / ad set — the validator flags any difference.',
      'Budgets: either a campaign budget (Campaign Budget Type = DAILY/LIFETIME) OR ad set budgets (Campaign Budget Type = NONE + Ad Set Budget Type). Amounts are in the ad account currency, major units (1000 = ₹1,000).',
      'Grey columns on the right (IDs, Status, Error Log, Meta Verification, Last Updated, Launch Request ID) are written by the script. Do not edit them, and do not copy them into new rows.',
      'Use 🚀 → Load Sample Data to see a complete example (clearly marked SAMPLE).'
    ]],
    ['3. Dropdowns & notes', [
      'Enum columns (objective, statuses, budget types, optimization goal, billing event, gender, creative type, CTA…) are dropdowns with the exact values Meta expects.',
      'Hover over any header to read what the column expects (e.g. Locations: "IN; city:Mumbai, IN", Placements: "AUTOMATIC" or "facebook_feed, instagram_stories").',
      'Interests and locations are names that are looked up in Meta\'s Targeting Search API. 🚀 → Look Up Targeting (Selected Rows) shows exactly which IDs they resolve to.'
    ]],
    ['4. Validate', [
      '🚀 → Validate All Rows (or Validate Selected Rows). Every problem in every row is reported at once.',
      'Valid rows become READY TO LAUNCH (blue); invalid rows become ERROR (red) with the reasons in the "Error Log" column and in the "Error Log" sheet.',
      'Editing a row after validation sets it back to DRAFT so it is checked again.'
    ]],
    ['5. Launch', [
      '🚀 → Launch All Ready Campaigns (all READY TO LAUNCH rows) or Launch Selected Rows.',
      'A confirmation shows how many campaigns, ad sets and ads will be created. Objects are created PAUSED unless you chose ACTIVE, which requires a second confirmation.',
      'IDs are written into the row the moment Meta returns them. Rows end as LAUNCHED, ERROR or NEEDS REVIEW.',
      'Launching twice is safe: existing IDs (row, sibling rows, _Registry sheet) are reused; nothing is created twice. Large batches pause before the 6-minute limit and resume automatically.'
    ]],
    ['4b. Interest groups (Interests dropdown)', [
      'Open the "Interest Groups" sheet. Each row is one group: a name (column A) and its Meta interests separated by commas (column B), e.g. Fitness & Yoga → Physical fitness, Yoga.',
      'On the Campaigns sheet, pick the group in the Interests dropdown. At validation / launch the group is replaced by its interests, which are resolved with Meta’s interest search (see Targeting Lookup).',
      'New groups appear in the dropdown immediately. You can still type interest names or IDs separated by ";" (Sheets marks them with a small warning, which is fine).',
      'Editing a group marks the launched rows that use it UPDATE PENDING; launch again to update their ad set targeting in Meta.'
    ]],
    ['5b. Change something that is already launched', [
      'Edit the row (budget, status, name, dates, targeting, text, headline, link, CTA, image or video). The row turns UPDATE PENDING. Edit every row of the campaign / ad set for campaign- or ad-set-level fields.',
      'Run Launch All Ready Campaigns (or select the rows → Launch Selected Rows). The script reads the live objects from Meta, shows exactly what will change, and updates the SAME campaign / ad set / ad — no new row and no duplicate.',
      'Ad text, headline, link, CTA or media: Meta creatives cannot be edited, so a new creative is created and the existing ad is switched to it (the ad is reviewed again). Changing the Image / Video URL uploads the new file.',
      'Meta does not allow these after launch: objective, special ad categories, budget type (daily ↔ lifetime, campaign ↔ ad set budget), optimization goal, billing event, Pixel / conversion event. Such rows become ERROR and nothing is sent; put the value back, or use a new campaign / ad set name and clear its ID cells to create a new one.'
    ]],
    ['6. Logs', [
      'Error Log sheet: every validation and API error with the Meta error code, the API response and a suggested fix.',
      'Execution Log sheet: one line per run (what was created, reused, failed). 🚀 → View Execution Logs opens it.',
      'Targeting Lookup sheet: how every interest / location name was resolved.',
      '🚀 → Reset Failed Rows sets ERROR / NEEDS REVIEW rows back to DRAFT (IDs are kept, so already-created parents are reused).'
    ]],
    ['7. Verify in Meta Ads Manager', [
      'Open https://adsmanager.facebook.com/ and select the same ad account. Search for the campaign name or paste the Campaign ID from the sheet.',
      'The ad sets and ads appear under the campaign with the same IDs. 🚀 → Verify Launched Objects reads their status back from Meta into "Meta Verification".',
      'Created ≠ delivering: PAUSED objects never spend; ACTIVE ads go through Meta review (IN_PROCESS / PENDING_REVIEW) before delivery and need a valid payment method.'
    ]]
  ],

  build(ss) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.INSTRUCTIONS);
    sheet.clear();
    sheet.setColumnWidth(1, 40);
    sheet.setColumnWidth(2, 900);
    sheet.getRange('A1:B1').merge().setValue('📘 How to use Meta Campaign Automation')
      .setBackground('#0b1f4d').setFontColor('#ffffff').setFontSize(16).setFontWeight('bold');
    sheet.setRowHeight(1, 44);
    let r = 3;
    Instructions.SECTIONS.forEach(([title, lines]) => {
      sheet.getRange(r, 1, 1, 2).merge().setValue(title).setBackground('#e8eef9').setFontColor('#0b1f4d').setFontWeight('bold').setFontSize(12);
      r++;
      lines.forEach(line => {
        sheet.getRange(r, 1).setValue('•').setHorizontalAlignment('right').setVerticalAlignment('top');
        sheet.getRange(r, 2).setValue(line).setWrap(true).setVerticalAlignment('top');
        r++;
      });
      r++;
    });
    sheet.getRange(r, 1, 1, 2).merge()
      .setValue('Sample rows are fictional and labelled SAMPLE. Nothing is sent to Meta until you run a Launch action and confirm it.')
      .setFontStyle('italic').setFontColor('#546e7a');
    return sheet;
  }
};
