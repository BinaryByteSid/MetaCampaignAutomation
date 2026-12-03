/**
 * ErrorLogger.gs
 * ---------------------------------------------------------------------------
 * Writes to the "Error Log", "Execution Log" and "Targeting Lookup" sheets.
 * Every validation and API failure is recorded; nothing is discarded.
 * Text is redacted so tokens can never reach a cell.
 */

const ErrorLogger = {
  /**
   * @param {Spreadsheet} ss
   * @param {string} runId
   * @param {string[]} secrets values that must never be written
   */
  create(ss, runId, secrets) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.ERROR_LOG, ERROR_LOG_HEADERS);
    const buffer = [];
    const clean = v => Util.truncate(Util.redact(v, secrets), 45000);
    const logger = {
      count: 0,
      /** Buffers an error entry (flushed in one write). */
      error(e) {
        logger.count++;
        buffer.push([
          Util.stamp(new Date()), e.runId || runId, e.requestId || '', e.row || '', clean(e.campaign), clean(e.adset), clean(e.ad),
          e.operation || '', String(e.code || ''), clean(e.message), clean(e.response), clean(e.suggestion)
        ]);
        if (buffer.length >= 25) logger.flush();
      },
      info(msg) { console.log(Util.redact(msg, secrets)); },
      flush() {
        if (!buffer.length) return;
        const start = sheet.getLastRow() + 1;
        sheet.getRange(start, 1, buffer.length, ERROR_LOG_HEADERS.length).setNumberFormat('@').setValues(buffer);
        buffer.length = 0;
      }
    };
    return logger;
  },

  /** Logs validation errors for rows (one Error Log line per row). */
  logValidation(logger, rows, byRow) {
    rows.forEach(r => {
      const res = byRow[r.rowIndex];
      if (!res || !res.errors.length) return;
      logger.error({
        requestId: r.values.request_id, row: r.rowIndex, campaign: r.values.campaign_name, adset: r.values.adset_name, ad: r.values.ad_name,
        operation: 'VALIDATION', code: 'VALIDATION', message: res.errors.join(' | '),
        suggestion: 'Fix the listed fields in the row, then run Validate again.'
      });
    });
  },

  /** Appends one line to the Execution Log. */
  logExecution(ss, entry) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.EXECUTION_LOG, EXECUTION_LOG_HEADERS);
    const row = [
      Util.stamp(new Date()), entry.runId || '', entry.action || '', entry.trigger || 'Menu', entry.rows || 0,
      entry.campaigns || 0, entry.adsets || 0, entry.ads || 0, entry.reused || 0, entry.errors || 0, entry.needsReview || 0,
      entry.result || '', entry.durationSec !== undefined ? String(entry.durationSec) : '', entry.apiVersion || '', entry.adAccount || ''
    ];
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
  },

  /** Writes targeting resolutions to the "Targeting Lookup" sheet. */
  logTargeting(ss, lookups) {
    if (!lookups || !lookups.length) return;
    const sheet = SheetManager.ensureSheet(ss, SHEETS.TARGETING, TARGETING_HEADERS);
    const now = Util.stamp(new Date());
    const rows = lookups.map(l => [now, String(l.row || ''), l.adset || '', l.type || '', l.input || '', String(l.id || ''), l.name || '',
      l.match || '', String(l.audience || ''), l.alternatives || '']);
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, TARGETING_HEADERS.length).setNumberFormat('@').setValues(rows);
  }
};
