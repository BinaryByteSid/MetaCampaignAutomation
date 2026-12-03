/**
 * Dashboard.gs
 * ---------------------------------------------------------------------------
 * KPI tiles use live Google Sheets formulas (they update as the Campaigns
 * sheet changes). The per-campaign summary table is rebuilt by
 * "Refresh Dashboard" and after every launch.
 */

const Dashboard = {
  TABLE_ROW: 16,

  build(ss) {
    const s = ss || SheetManager.ss();
    const sheet = SheetManager.ensureSheet(s, SHEETS.DASHBOARD);
    sheet.clear();
    sheet.clearConditionalFormatRules();
    const camp = s.getSheetByName(SHEETS.CAMPAIGNS);
    const map = camp ? SheetManager.headerMap(camp) : {};
    const col = key => `'${SHEETS.CAMPAIGNS}'!${Util.columnLetter(map[key])}2:${Util.columnLetter(map[key])}`;
    const log = `'${SHEETS.EXECUTION_LOG}'`;

    sheet.getRange('A1:H1').merge().setValue('📊 Meta Campaign Automation — Dashboard')
      .setBackground('#0b1f4d').setFontColor('#ffffff').setFontSize(16).setFontWeight('bold').setVerticalAlignment('middle');
    sheet.setRowHeight(1, 44);
    sheet.getRange('A2:H2').merge().setValue('KPI tiles are live formulas over the "Campaigns" sheet. The summary table is refreshed by 🚀 menu → Refresh Dashboard and after each launch. "Launched" means the objects exist in Meta — not that they are delivering.')
      .setFontColor('#546e7a').setFontStyle('italic').setWrap(true);
    sheet.setRowHeight(2, 36);

    if (!map.campaign_name) {
      sheet.getRange('A4').setValue('Run 🚀 menu → Set Up / Repair Template first.');
      return sheet;
    }

    const name = col('campaign_name');
    const cid = col('campaign_id');
    const status = col('row_status');
    const tiles = [
      ['Total campaigns', `=IFERROR(ROWS(UNIQUE(FILTER(${name},${name}<>""))),0)`],
      ['Campaigns launched (have Meta ID)', `=IFERROR(ROWS(UNIQUE(FILTER(${name},${name}<>"",${cid}<>""))),0)`],
      ['Campaigns with errors', `=IFERROR(ROWS(UNIQUE(FILTER(${name},${name}<>"",(${status}="ERROR")+(${status}="NEEDS REVIEW")))),0)`],
      ['Campaigns pending launch', `=IFERROR(ROWS(UNIQUE(FILTER(${name},${name}<>"",${cid}=""))),0)`],
      ['Ad sets created', `=IFERROR(ROWS(UNIQUE(FILTER(${col('adset_id')},${col('adset_id')}<>""))),0)`],
      ['Ads created', `=COUNTIF(${col('ad_id')},"?*")`],
      ['Last execution', `=IF(COUNTA(${log}!A:A)<2,"Never",INDEX(${log}!A:A,COUNTA(${log}!A:A)))`],
      ['Latest execution status', `=IF(COUNTA(${log}!A:A)<2,"—",INDEX(${log}!C:C,COUNTA(${log}!A:A))&" → "&INDEX(${log}!L:L,COUNTA(${log}!A:A)))`]
    ];
    // Two rows of four tiles.
    tiles.forEach((t, i) => {
      const r = 4 + Math.floor(i / 4) * 3;
      const c = 1 + (i % 4) * 2;
      sheet.getRange(r, c, 1, 2).merge().setValue(t[0]).setBackground('#e8eef9').setFontColor('#0b1f4d')
        .setFontWeight('bold').setHorizontalAlignment('center');
      sheet.getRange(r + 1, c, 1, 2).merge().setFormula(t[1]).setFontSize(i >= 6 ? 11 : 22).setFontWeight('bold')
        .setHorizontalAlignment('center').setVerticalAlignment('middle').setBackground('#ffffff').setWrap(true)
        .setBorder(true, true, true, true, false, false, '#c5d3ea', SpreadsheetApp.BorderStyle.SOLID);
      sheet.setRowHeight(r + 1, 46);
    });

    // Row status breakdown.
    sheet.getRange('A11:H11').merge().setValue('Row status breakdown').setFontWeight('bold').setFontColor('#0b1f4d');
    ENUMS.ROW_STATUSES.forEach((st, i) => {
      sheet.getRange(12, 1 + i).setValue(st).setFontWeight('bold').setHorizontalAlignment('center')
        .setBackground(STATUS_COLORS[st].bg).setFontColor(STATUS_COLORS[st].fg);
      sheet.getRange(13, 1 + i).setFormula(`=COUNTIF(${status},"${st}")`).setHorizontalAlignment('center').setFontSize(14);
    });

    sheet.getRange(Dashboard.TABLE_ROW - 1, 1).setValue('Campaign summary').setFontWeight('bold').setFontColor('#0b1f4d');
    const headers = ['Campaign', 'Objective', 'Ad Sets', 'Ads', 'Ads Launched', 'Errors / Review', 'Status', 'Meta Campaign ID'];
    sheet.getRange(Dashboard.TABLE_ROW, 1, 1, headers.length).setValues([headers]);
    SheetManager.styleHeader(sheet.getRange(Dashboard.TABLE_ROW, 1, 1, headers.length), '#0b1f4d');
    [240, 170, 90, 70, 110, 120, 150, 190].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    sheet.setFrozenRows(2);
    Dashboard.refreshTable(s);
    return sheet;
  },

  /** Rebuilds the per-campaign summary table. */
  refreshTable(ss) {
    const s = ss || SheetManager.ss();
    const sheet = s.getSheetByName(SHEETS.DASHBOARD);
    if (!sheet) return;
    const start = Dashboard.TABLE_ROW + 1;
    if (sheet.getMaxRows() >= start) {
      sheet.getRange(start, 1, sheet.getMaxRows() - start + 1, 8).clearContent().clearFormat();
    }
    let data;
    try { data = SheetManager.readRows(s); } catch (e) { return; }
    const g = RowModel.group(data.rows.filter(r => !Util.isBlank(r.values.campaign_name)));
    const out = g.campaigns.map(c => {
      const statuses = c.rows.map(r => Util.str(r.values.row_status));
      const launched = c.rows.filter(r => !Util.isBlank(r.values.ad_id)).length;
      const problems = statuses.filter(st => st === STATUS.ERROR || st === STATUS.NEEDS_REVIEW).length;
      let overall = STATUS.DRAFT;
      if (launched === c.rows.length) overall = STATUS.LAUNCHED;
      else if (problems) overall = launched ? 'PARTIAL — ' + STATUS.ERROR : STATUS.ERROR;
      else if (statuses.indexOf(STATUS.PROCESSING) >= 0) overall = STATUS.PROCESSING;
      else if (launched) overall = 'PARTIAL';
      else if (statuses.every(st => st === STATUS.READY)) overall = STATUS.READY;
      const cid = LaunchEngine.firstId(c.rows, 'campaign_id') || '';
      return [c.name, Util.str(c.rows[0].values.objective), c.adsets.length, c.rows.length, launched, problems, overall, cid];
    });
    if (out.length) {
      const range = sheet.getRange(start, 1, out.length, 8);
      sheet.getRange(start, 8, out.length, 1).setNumberFormat('@');
      range.setValues(out);
      range.setBorder(true, true, true, true, true, true, '#d6deeb', SpreadsheetApp.BorderStyle.SOLID);
      out.forEach((r, i) => {
        const key = Object.keys(STATUS_COLORS).find(k => String(r[6]).indexOf(k) >= 0);
        if (key) sheet.getRange(start + i, 7).setBackground(STATUS_COLORS[key].bg).setFontColor(STATUS_COLORS[key].fg).setFontWeight('bold');
      });
    } else {
      sheet.getRange(start, 1).setValue('No campaigns yet. Add rows to the "Campaigns" sheet or load the sample data.').setFontStyle('italic');
    }
  }
};
