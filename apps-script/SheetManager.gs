/**
 * SheetManager.gs
 * ---------------------------------------------------------------------------
 * Spreadsheet structure, formatting and row I/O.
 * Columns are located by header text (not letter), so reordering or inserting
 * columns does not break the script.
 */

const SheetManager = {
  HEADER_COLORS: { campaign: '#0b1f4d', adset: '#123a73', ad: '#1d4f91', system: '#37474f' },
  MAX_ROWS: 1000,

  ss() { return SpreadsheetApp.getActiveSpreadsheet(); },

  ensureSheet(ss, name, headers) {
    let sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    if (headers && sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      SheetManager.styleHeader(sheet.getRange(1, 1, 1, headers.length), '#0b1f4d');
      sheet.setFrozenRows(1);
    }
    return sheet;
  },

  styleHeader(range, color) {
    range.setBackground(color).setFontColor('#ffffff').setFontWeight('bold')
      .setVerticalAlignment('middle').setWrap(true);
  },

  /* ----------------------------------------------------------------------- */
  /* Template setup                                                           */
  /* ----------------------------------------------------------------------- */

  /** Builds or repairs every sheet. Never deletes user data. */
  setupTemplate(ss) {
    const s = ss || SheetManager.ss();
    SheetManager.setupInterestGroupsSheet(s);
    const campaigns = SheetManager.setupCampaignsSheet(s);
    SheetManager.setupLogSheet(s, SHEETS.ERROR_LOG, ERROR_LOG_HEADERS, [170, 200, 290, 50, 180, 180, 180, 150, 90, 420, 320, 380]);
    SheetManager.setupLogSheet(s, SHEETS.EXECUTION_LOG, EXECUTION_LOG_HEADERS, [170, 200, 160, 120, 100, 120, 110, 100, 110, 70, 100, 260, 90, 90, 150]);
    SheetManager.setupLogSheet(s, SHEETS.TARGETING, TARGETING_HEADERS, [160, 50, 180, 80, 200, 160, 240, 90, 140, 420]);
    const reg = SheetManager.ensureSheet(s, SHEETS.REGISTRY, REGISTRY_HEADERS);
    reg.getRange(1, 1, SheetManager.MAX_ROWS, REGISTRY_HEADERS.length).setNumberFormat('@');
    reg.hideSheet();
    Instructions.build(s);
    Dashboard.build(s);
    s.setActiveSheet(campaigns);
    return campaigns;
  },

  /** "Interest Groups": group name | interests (comma-separated) | notes. Examples are added to an empty sheet. */
  setupInterestGroupsSheet(ss) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.INTEREST_GROUPS, INTEREST_GROUP_HEADERS);
    SheetManager.styleHeader(sheet.getRange(1, 1, 1, INTEREST_GROUP_HEADERS.length), '#123a73');
    sheet.setFrozenRows(1);
    [240, 420, 260].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    sheet.getRange(1, 1).setNote('Each row is one group. Its name appears in the Interests dropdown on the Campaigns sheet; ' +
      'its interests (Meta interest names or IDs, separated by commas) are used for the ad set targeting.\n\n' +
      'Changing a group marks the launched rows that use it as UPDATE PENDING; launch again to update their targeting in Meta.');
    SheetManager.addInterestGroups(sheet, sheet.getLastRow() < 2 ? INTEREST_GROUP_EXAMPLES : []);
    return sheet;
  },

  /** Appends groups whose name is not on the sheet yet. */
  addInterestGroups(sheet, groups) {
    const existing = Targeting.parseGroups(sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues() : []);
    const missing = groups.filter(g => !existing[Util.normKey(g[0])]).map(g => g.slice());
    if (missing.length) sheet.getRange(sheet.getLastRow() + 1, 1, missing.length, 3).setValues(missing);
    return missing.length;
  },

  /** Interest groups keyed by normalised name ({} when the sheet does not exist). */
  readInterestGroups(ss) {
    const sheet = (ss || SheetManager.ss()).getSheetByName(SHEETS.INTEREST_GROUPS);
    if (!sheet || sheet.getLastRow() < 2) return {};
    return Targeting.parseGroups(sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues());
  },

  setupLogSheet(ss, name, headers, widths) {
    const sheet = SheetManager.ensureSheet(ss, name, headers);
    SheetManager.styleHeader(sheet.getRange(1, 1, 1, headers.length), '#0b1f4d');
    sheet.setFrozenRows(1);
    (widths || []).forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    sheet.getRange(2, 1, SheetManager.MAX_ROWS, headers.length).setNumberFormat('@').setWrap(true).setVerticalAlignment('top');
    if (!sheet.getFilter()) sheet.getRange(1, 1, Math.max(sheet.getMaxRows(), 2), headers.length).createFilter();
    return sheet;
  },

  setupCampaignsSheet(ss) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.CAMPAIGNS);
    const existing = sheet.getLastColumn() > 0
      ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(String) : [];
    if (!existing.filter(Boolean).length) {
      sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS.map(c => c.header)]);
    } else {
      // Repair: append any missing columns at the end, keep user data intact.
      const missing = COLUMNS.filter(c => existing.indexOf(c.header) < 0);
      if (missing.length) {
        const start = existing.length + 1;
        if (sheet.getMaxColumns() < start + missing.length - 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), start + missing.length - 1 - sheet.getMaxColumns());
        sheet.getRange(1, start, 1, missing.length).setValues([missing.map(c => c.header)]);
      }
    }
    if (sheet.getMaxRows() < SheetManager.MAX_ROWS) sheet.insertRowsAfter(sheet.getMaxRows(), SheetManager.MAX_ROWS - sheet.getMaxRows());

    const map = SheetManager.headerMap(sheet);
    const lastCol = sheet.getLastColumn();
    const dataRows = SheetManager.MAX_ROWS - 1;
    sheet.setFrozenRows(1);
    sheet.setFrozenColumns(1);
    sheet.setRowHeight(1, 42);

    // Clear old rules on the data area so repairs do not stack duplicates.
    sheet.getRange(2, 1, dataRows, lastCol).clearDataValidations();
    sheet.clearConditionalFormatRules();

    COLUMNS.forEach(col => {
      const c = map[col.key];
      if (!c) return;
      const header = sheet.getRange(1, c);
      SheetManager.styleHeader(header, SheetManager.HEADER_COLORS[col.level]);
      header.setNote(col.note ? `${col.header}\n\n${col.note}` : col.header);
      sheet.setColumnWidth(c, col.width || 140);
      const body = sheet.getRange(2, c, dataRows, 1);
      if (col.options) {
        body.setDataValidation(SpreadsheetApp.newDataValidation()
          .requireValueInList(col.options, true).setAllowInvalid(false)
          .setHelpText(`Choose one of: ${col.options.join(', ')}`).build());
      } else if (col.type === 'date') {
        body.setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false)
          .setHelpText('Pick a date (double-click the cell). Add a time as "YYYY-MM-DD HH:mm" if needed.').build());
        body.setNumberFormat('yyyy-mm-dd hh:mm');
      } else if (col.type === 'number') {
        body.setDataValidation(SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false)
          .setHelpText('Enter a number ≥ 0 (no currency symbol).').build());
        body.setNumberFormat('#,##0.##');
      } else if (col.type === 'id') {
        body.setNumberFormat('@'); // Meta IDs exceed float precision: keep them as text
      }
      if (col.level === 'system') body.setBackground('#f5f7fa').setFontColor('#37474f');
    });

    // Interests: dropdown of the group names on the "Interest Groups" sheet.
    // Typed interest names stay allowed (shown with a warning marker by Sheets).
    const groupSheet = ss.getSheetByName(SHEETS.INTEREST_GROUPS);
    if (groupSheet && map.interests) {
      sheet.getRange(2, map.interests, dataRows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInRange(groupSheet.getRange(2, 1, SheetManager.MAX_ROWS - 1, 1), true).setAllowInvalid(true)
        .setHelpText('Pick an interest group from the "Interest Groups" sheet, or type interest names separated by ";".').build());
    }

    // Status colours.
    const statusCol = map.row_status;
    const rules = [];
    if (statusCol) {
      const statusRange = sheet.getRange(2, statusCol, dataRows, 1);
      Object.keys(STATUS_COLORS).forEach(status => {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(status)
          .setBackground(STATUS_COLORS[status].bg).setFontColor(STATUS_COLORS[status].fg).setBold(true)
          .setRanges([statusRange]).build());
      });
    }
    if (map.error_log) {
      rules.push(SpreadsheetApp.newConditionalFormatRule().whenCellNotEmpty().setFontColor('#b00020')
        .setRanges([sheet.getRange(2, map.error_log, dataRows, 1)]).build());
    }
    // Alternating row colours (on the input area; system columns keep their own tint).
    const firstSystem = Math.min.apply(null, COLUMNS.filter(c => c.level === 'system').map(c => map[c.key]).filter(Boolean));
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(ROW()>1,ISEVEN(ROW()))')
      .setBackground('#f3f6fb').setRanges([sheet.getRange(2, 1, dataRows, Math.max(1, firstSystem - 1))]).build());
    sheet.setConditionalFormatRules(rules);

    if (!sheet.getFilter()) sheet.getRange(1, 1, SheetManager.MAX_ROWS, lastCol).createFilter();
    return sheet;
  },

  /* ----------------------------------------------------------------------- */
  /* Row I/O                                                                  */
  /* ----------------------------------------------------------------------- */

  /** header text -> column index (1-based) keyed by column key. */
  headerMap(sheet) {
    const lastCol = sheet.getLastColumn();
    if (!lastCol) return {};
    const headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    const map = {};
    headers.forEach((h, i) => {
      const col = COLUMNS.find(c => c.header === String(h).trim());
      if (col) map[col.key] = i + 1;
    });
    return map;
  },

  /** Reads all non-empty rows of the Campaigns sheet. */
  readRows(ss) {
    const s = ss || SheetManager.ss();
    const sheet = s.getSheetByName(SHEETS.CAMPAIGNS);
    if (!sheet) throw new LocalValidationError('The "Campaigns" sheet is missing. Run 🚀 menu → Set Up / Repair Template.', 'SETUP');
    const map = SheetManager.headerMap(sheet);
    const missing = COLUMNS.filter(c => !map[c.key]).map(c => c.header);
    if (missing.length) throw new LocalValidationError(`Missing columns: ${missing.join(', ')}. Run 🚀 menu → Set Up / Repair Template.`, 'SETUP');
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 2) return { sheet, map, rows: [] };
    const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const display = sheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();
    const keysByIndex = [];
    Object.keys(map).forEach(k => { keysByIndex[map[k] - 1] = k; });
    // Use display values for ID columns (exact digits) and raw values elsewhere (dates, numbers).
    const merged = values.map((row, r) => row.map((v, c) => {
      const key = keysByIndex[c];
      const col = key && COLUMNS.find(x => x.key === key);
      return col && col.type === 'id' ? display[r][c] : v;
    }));
    return { sheet, map, rows: RowModel.fromValues(merged, keysByIndex, 2) };
  },

  /**
   * Sheets created before a status was added reject it (strict dropdown).
   * Re-applies the Status dropdown and colours when they are out of date.
   */
  ensureStatusOptions(sheet, map) {
    try {
      SheetManager.repairStatusOptions(sheet, map);
    } catch (e) {
      console.log('Status dropdown repair skipped: ' + e.message); // cosmetic; never block a run
    }
  },

  repairStatusOptions(sheet, map) {
    const c = map.row_status;
    if (!c) return;
    const rule = sheet.getRange(2, c).getDataValidation();
    const values = rule && rule.getCriteriaValues ? (rule.getCriteriaValues()[0] || []) : [];
    if (ENUMS.ROW_STATUSES.every(s => values.indexOf(s) >= 0)) return;
    const range = sheet.getRange(2, c, SheetManager.MAX_ROWS - 1, 1);
    range.setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(ENUMS.ROW_STATUSES, true).setAllowInvalid(false)
      .setHelpText(`Choose one of: ${ENUMS.ROW_STATUSES.join(', ')}`).build());
    const rules = sheet.getConditionalFormatRules();
    Object.keys(STATUS_COLORS).forEach(status => {
      const exists = rules.some(r => {
        const b = r.getBooleanCondition && r.getBooleanCondition();
        return b && (b.getCriteriaValues() || [])[0] === status;
      });
      if (!exists) {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(status)
          .setBackground(STATUS_COLORS[status].bg).setFontColor(STATUS_COLORS[status].fg).setBold(true)
          .setRanges([range]).build());
      }
    });
    sheet.setConditionalFormatRules(rules);
  },

  /** Row writer used by LaunchEngine and the validator. */
  writer(sheet, map) {
    return {
      update(rowIndex, patch) {
        Object.keys(patch).forEach(k => {
          const c = map[k];
          if (!c) return;
          const col = COLUMNS.find(x => x.key === k);
          const cell = sheet.getRange(rowIndex, c);
          if (col && col.type === 'id') cell.setNumberFormat('@');
          cell.setValue(patch[k] === null || patch[k] === undefined ? '' : (col && col.type === 'id' ? String(patch[k]) : patch[k]));
        });
      },
      flush() { SpreadsheetApp.flush(); }
    };
  },

  /** Row numbers (≥2) currently selected on the Campaigns sheet. */
  selectedRowIndexes(ss) {
    const s = ss || SheetManager.ss();
    const sheet = s.getActiveSheet();
    if (sheet.getName() !== SHEETS.CAMPAIGNS) {
      throw new LocalValidationError('Select one or more rows on the "Campaigns" sheet first.', 'SELECTION');
    }
    const list = s.getActiveRangeList();
    const out = {};
    (list ? list.getRanges() : [sheet.getActiveRange()]).forEach(r => {
      for (let i = r.getRow(); i < r.getRow() + r.getNumRows(); i++) if (i >= 2) out[i] = true;
    });
    return Object.keys(out).map(Number).sort((a, b) => a - b);
  },

  /** Writes request IDs assigned by RowModel.assignRequestIds. */
  writeRequestIds(sheet, map, patches) {
    const w = SheetManager.writer(sheet, map);
    patches.forEach(p => w.update(p.rowIndex, { request_id: p.request_id }));
  }
};
