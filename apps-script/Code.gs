/**
 * Code.gs
 * ---------------------------------------------------------------------------
 * Entry points (menu items, triggers) and the orchestration of validation and
 * launch runs. Business logic lives in the other modules:
 *
 *   Validation.gs      Validator           – row & group validation
 *   RowModel.gs        RowModel            – grouping, defaults, request IDs
 *   Targeting.gs       Targeting           – interest / location lookup, targeting spec
 *   PayloadBuilder.gs  Payloads            – Marketing API request bodies
 *   MetaApi.gs         MetaApi             – HTTP client, retries, uploads
 *   BatchProcessor.gs  LaunchEngine        – idempotent creation pipeline
 *   StateStore.gs / Registry.gs           – persistence for idempotency & resume
 *   SheetManager.gs / Dashboard.gs / ErrorLogger.gs / Instructions.gs – UI
 */

/* ========================================================================= */
/* Menu entry points                                                          */
/* ========================================================================= */

function setUpTemplate() {
  SheetManager.setupTemplate();
  SpreadsheetApp.getActiveSpreadsheet().toast('Template ready: Campaigns, Error Log, Execution Log, Dashboard, Instructions, Targeting Lookup.', APP.NAME, 8);
}

function loadSampleData() {
  const ui = SpreadsheetApp.getUi();
  const ok = ui.alert('Load sample data?',
    'Six clearly-labelled SAMPLE rows will be appended to the Campaigns sheet (2 launchable campaigns, 3 ad sets, 5 ads, plus 1 deliberately invalid row for the validation demo).\n\nNothing is sent to Meta.',
    ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(SHEETS.CAMPAIGNS)) SheetManager.setupTemplate(ss);
  const n = SampleData.load(ss);
  Dashboard.refreshTable(ss);
  ui.alert('Sample data loaded', `${n} sample rows added. Set a default Page ID (Configure API Credentials) or fill the Page ID column, add a Pixel ID for the OUTCOME_SALES sample, then run Validate All Rows.`, ui.ButtonSet.OK);
}

function openCredentialsDialog() {
  const html = HtmlService.createHtmlOutputFromFile('ConfigDialog').setWidth(640).setHeight(660);
  SpreadsheetApp.getUi().showModalDialog(html, 'Configure Meta API Credentials');
}

/** Called from ConfigDialog.html. Returns no secrets. */
function getCredentialStatusForDialog() {
  return Credentials.status();
}

/** Called from ConfigDialog.html. */
function saveCredentialsFromDialog(form) {
  return Credentials.save(form);
}

function testMetaConnection() {
  const ui = SpreadsheetApp.getUi();
  try {
    const r = Credentials.testConnection();
    ui.alert(r.ok ? '✅ Meta API connection OK' : '⚠️ Meta API connection has problems', r.lines.join('\n'), ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('❌ Connection test failed', Launcher.userMessage(e), ui.ButtonSet.OK);
  }
}

function validateAllRows() { Launcher.validate('all'); }
function validateSelectedRows() { Launcher.validate('selected'); }
function launchAllReady() { Launcher.launch('all'); }
function launchSelectedRows() { Launcher.launch('selected'); }

/** Time-driven trigger handler that resumes an interrupted launch. */
function continueLaunch() { Launcher.launch('resume'); }

function verifyLaunchedObjects() { Launcher.verify(); }
function lookUpTargetingSelected() { Launcher.lookupTargeting(); }

function refreshDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(SHEETS.DASHBOARD)) Dashboard.build(ss);
  else Dashboard.refreshTable(ss);
  ss.setActiveSheet(ss.getSheetByName(SHEETS.DASHBOARD));
  ss.toast('Dashboard refreshed.', APP.NAME, 4);
}

function viewExecutionLogs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = SheetManager.ensureSheet(ss, SHEETS.EXECUTION_LOG, EXECUTION_LOG_HEADERS);
  ss.setActiveSheet(sheet);
  if (sheet.getLastRow() > 1) sheet.setActiveRange(sheet.getRange(sheet.getLastRow(), 1));
  ss.toast('Latest run is at the bottom. Row-level failures are in the "Error Log" sheet.', APP.NAME, 6);
}

function resetFailedRows() { Launcher.resetFailed(); }

function cancelScheduledResume() {
  StateStore.clearResumeQueue();
  SpreadsheetApp.getUi().alert('Scheduled resume cancelled. Rows left in PROCESSING can be launched again with "Launch Selected Rows".');
}

/**
 * Simple trigger: editing an input cell of a validated row sends it back to
 * DRAFT so it must be validated again. Editing a launched row marks it
 * UPDATE PENDING: the next Launch compares it with Meta and applies the
 * changes. Changing its media (URL or type) clears the stored image hash /
 * video ID so the new file is uploaded.
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sheet = e.range.getSheet();
    if (sheet.getName() === SHEETS.INTEREST_GROUPS) { Launcher.onGroupEdit(e, sheet); return; }
    if (sheet.getName() !== SHEETS.CAMPAIGNS || e.range.getLastRow() < 2) return;
    const map = SheetManager.headerMap(sheet);
    const inputCols = {};
    INPUT_FIELDS.forEach(k => { if (map[k]) inputCols[map[k]] = true; });
    let touchesInput = false;
    for (let c = e.range.getColumn(); c <= e.range.getLastColumn(); c++) if (inputCols[c]) touchesInput = true;
    if (!touchesInput || !map.row_status) return;
    const first = Math.max(2, e.range.getRow());
    const n = e.range.getLastRow() - first + 1;
    const statuses = sheet.getRange(first, map.row_status, n, 1).getValues();
    const adIds = map.ad_id ? sheet.getRange(first, map.ad_id, n, 1).getDisplayValues() : [];
    let touchesMedia = false;
    ['image_url', 'video_url', 'creative_type'].forEach(k => {
      if (map[k] && map[k] >= e.range.getColumn() && map[k] <= e.range.getLastColumn()) touchesMedia = true;
    });
    let flagged = false;
    statuses.forEach((s, i) => {
      const status = String(s[0]);
      if (adIds[i] && adIds[i][0]) {
        if (status === STATUS.PROCESSING || status === STATUS.NEEDS_REVIEW) return;
        if (!flagged) { SheetManager.ensureStatusOptions(sheet, map); flagged = true; }
        sheet.getRange(first + i, map.row_status).setValue(STATUS.UPDATE_PENDING);
        if (map.error_log) sheet.getRange(first + i, map.error_log).setValue('Edited after launch. Run Launch All Ready or Launch Selected Rows to apply the changes to Meta.');
        if (touchesMedia && map.media_id) sheet.getRange(first + i, map.media_id).setValue('');
      } else if (status === STATUS.READY || status === STATUS.ERROR) {
        sheet.getRange(first + i, map.row_status).setValue(STATUS.DRAFT);
      } else if (!status) {
        sheet.getRange(first + i, map.row_status).setValue(STATUS.DRAFT);
      }
    });
  } catch (err) {
    console.log('onEdit: ' + err.message);
  }
}

/* ========================================================================= */
/* Orchestration                                                              */
/* ========================================================================= */

const Launcher = {
  /** Validates all or selected rows and updates their status. */
  validate(scope) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ui = SpreadsheetApp.getUi();
    const lock = LockService.getDocumentLock();
    if (!lock.tryLock(LIMITS.LOCK_WAIT_MS)) { ui.alert('A launch is running. Try again when it has finished.'); return; }
    try {
      const runId = Util.runId().replace('RUN', 'VAL');
      const data = SheetManager.readRows(ss);
      if (!data.rows.length) { ui.alert('No campaign rows found. Add rows to the "Campaigns" sheet or load the sample data.'); return; }
      SheetManager.writeRequestIds(data.sheet, data.map, RowModel.assignRequestIds(data.rows));

      const cfg = Credentials.getConfig();
      const res = Validator.validate(data.rows, { defaults: Launcher.defaults(cfg, ss), now: new Date() });
      let targets = data.rows;
      if (scope === 'selected') {
        const sel = SheetManager.selectedRowIndexes(ss);
        targets = data.rows.filter(r => sel.indexOf(r.rowIndex) >= 0);
        if (!targets.length) { ui.alert('The selection contains no campaign rows.'); return; }
      }

      const w = SheetManager.writer(data.sheet, data.map);
      const logger = ErrorLogger.create(ss, runId, Credentials.secrets(cfg));
      SheetManager.ensureStatusOptions(data.sheet, data.map);
      let ready = 0, invalid = 0, launched = 0, skipped = 0, updates = 0;
      const problems = [];
      targets.forEach(r => {
        const out = res.byRow[r.rowIndex];
        const status = Util.str(r.values.row_status);
        if (!Util.isBlank(r.values.ad_id)) {
          if (Launcher.isUpdateRow(r)) {
            if (out.errors.length) {
              invalid++;
              problems.push(`Row ${r.rowIndex} (${Util.str(r.values.ad_name)}): ${out.errors.join('; ')}`);
            } else updates++;
            w.update(r.rowIndex, {
              row_status: STATUS.UPDATE_PENDING,
              error_log: out.errors.length ? 'Fix before updating Meta: ' + out.errors.join(' | ') : 'Edited after launch. Launch again to apply the changes to Meta.',
              last_updated: Util.stamp(new Date())
            });
            return;
          }
          launched++;
          if (out.errors.length) w.update(r.rowIndex, { error_log: 'Launched. Current sheet values have issues: ' + out.errors.join(' | ') });
          return;
        }
        if (status === STATUS.PROCESSING || status === STATUS.NEEDS_REVIEW) { skipped++; return; }
        if (out.errors.length) {
          invalid++;
          problems.push(`Row ${r.rowIndex} (${Util.str(r.values.ad_name) || 'no ad name'}): ${out.errors.join('; ')}`);
        } else ready++;
        w.update(r.rowIndex, {
          row_status: out.errors.length ? STATUS.ERROR : STATUS.READY,
          error_log: out.errors.length ? out.errors.join(' | ') : (out.warnings.length ? 'Warning: ' + out.warnings.join(' | ') : ''),
          last_updated: Util.stamp(new Date())
        });
      });
      ErrorLogger.logValidation(logger, targets.filter(r => Util.isBlank(r.values.ad_id)), res.byRow);
      logger.flush();
      const counts = RowModel.counts(targets);
      ErrorLogger.logExecution(ss, {
        runId, action: scope === 'all' ? 'VALIDATE ALL' : 'VALIDATE SELECTED', rows: targets.length, errors: invalid,
        result: `${ready} ready, ${updates} update(s) pending, ${invalid} with errors, ${launched} already launched${skipped ? ', ' + skipped + ' processing/review skipped' : ''}`,
        apiVersion: cfg.version, adAccount: cfg.adAccountId ? 'act_' + cfg.adAccountId : ''
      });
      Dashboard.refreshTable(ss);

      const head = `Rows checked: ${targets.length}  (campaigns: ${counts.campaigns}, ad sets: ${counts.adsets}, ads: ${counts.ads})\n` +
        `✅ Ready to launch: ${ready}\n✏️ Launched rows with changes to apply: ${updates}\n❌ With errors: ${invalid}\n🟢 Already launched: ${launched}` +
        (skipped ? `\n⏳ Processing / needs review (not changed): ${skipped}` : '');
      const detail = problems.length ? '\n\nIssues:\n' + problems.slice(0, 15).join('\n') + (problems.length > 15 ? `\n…and ${problems.length - 15} more (see Error Log sheet)` : '') : '';
      ui.alert(invalid ? 'Validation found problems' : 'Validation passed', head + detail, ui.ButtonSet.OK);
    } catch (e) {
      ui.alert('Validation failed', Launcher.userMessage(e), ui.ButtonSet.OK);
    } finally {
      lock.releaseLock();
    }
  },

  /**
   * @param {'all'|'selected'|'resume'} mode
   */
  launch(mode) {
    const interactive = mode !== 'resume';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ui = interactive ? SpreadsheetApp.getUi() : null;
    const queue = mode === 'resume' ? StateStore.getResumeQueue() : null;
    if (mode === 'resume' && !queue) { StateStore.deleteResumeTriggers(); return; }

    const lock = LockService.getDocumentLock();
    if (!lock.tryLock(LIMITS.LOCK_WAIT_MS)) {
      if (interactive) ui.alert('Another launch is already running for this spreadsheet. Wait for it to finish (watch the Status column), then try again.');
      else StateStore.scheduleResume(queue); // try again a minute later
      return;
    }

    const startedMs = Date.now();
    const runId = Util.runId();
    let cfg = null;
    let logger = null;
    const action = mode === 'all' ? 'LAUNCH ALL READY' : mode === 'selected' ? 'LAUNCH SELECTED' : 'RESUME LAUNCH';
    try {
      cfg = Credentials.requireConfig();
      logger = ErrorLogger.create(ss, runId, Credentials.secrets(cfg));
      const data = SheetManager.readRows(ss);
      SheetManager.writeRequestIds(data.sheet, data.map, RowModel.assignRequestIds(data.rows));
      const res = Validator.validate(data.rows, { defaults: Launcher.defaults(cfg, ss), now: new Date() });

      SheetManager.ensureStatusOptions(data.sheet, data.map);

      // New rows are created; launched rows are compared with Meta and updated.
      let candidates;
      if (mode === 'all') {
        candidates = data.rows.filter(r => {
          const st = Util.str(r.values.row_status);
          return Util.isBlank(r.values.ad_id) ? [STATUS.READY, STATUS.PROCESSING].indexOf(st) >= 0
            : [STATUS.UPDATE_PENDING, STATUS.PROCESSING].indexOf(st) >= 0;
        });
      } else if (mode === 'selected') {
        const sel = SheetManager.selectedRowIndexes(ss);
        candidates = data.rows.filter(r => sel.indexOf(r.rowIndex) >= 0 && Util.str(r.values.row_status) !== STATUS.NEEDS_REVIEW);
      } else {
        const ids = queue.requestIds || [];
        candidates = data.rows.filter(r => ids.indexOf(Util.str(r.values.request_id)) >= 0);
      }

      const w = SheetManager.writer(data.sheet, data.map);
      const invalid = candidates.filter(r => res.byRow[r.rowIndex].errors.length);
      const valid = candidates.filter(r => !res.byRow[r.rowIndex].errors.length);
      invalid.forEach(r => w.update(r.rowIndex, { row_status: STATUS.ERROR, error_log: res.byRow[r.rowIndex].errors.join(' | '), last_updated: Util.stamp(new Date()) }));
      ErrorLogger.logValidation(logger, invalid, res.byRow);
      logger.flush();

      if (!valid.length) {
        if (mode === 'resume') StateStore.clearResumeQueue();
        ErrorLogger.logExecution(ss, { runId, action, trigger: interactive ? 'Menu' : 'Resume trigger', rows: candidates.length, errors: invalid.length,
          result: 'Nothing launched (no valid rows)', durationSec: Math.round((Date.now() - startedMs) / 1000), apiVersion: cfg.version, adAccount: 'act_' + cfg.adAccountId });
        if (interactive) {
          ui.alert('Nothing to launch',
            (mode === 'all' ? 'No rows are READY TO LAUNCH or UPDATE PENDING. Run "Validate All Rows" first.' : 'The selected rows are empty or need review.') +
            (invalid.length ? `\n\n${invalid.length} row(s) failed validation and were marked ERROR (see Error Log column).` : ''), ui.ButtonSet.OK);
        }
        Dashboard.refreshTable(ss);
        return;
      }

      const api = Credentials.client(cfg);
      const account = api.account();
      if (account.account_status !== 1) {
        throw new LocalValidationError(`Ad account ${account.id} is ${ACCOUNT_STATUS[account.account_status] || account.account_status}; Meta only allows ACTIVE accounts to create ads.`, 'PREFLIGHT',
          'Resolve the account issue in Ads Manager → Account overview / Billing, then launch again.');
      }

      const plan = LaunchEngine.plan(data.rows, valid.map(r => r.rowIndex), res.effByRow);
      const accountInfo = { currency: account.currency, timeZone: account.timezone_name };
      // Read-only: what already exists in Meta and differs from the sheet.
      const syncPlan = SyncEngine.needed(valid) ? SyncEngine.plan({
        allRows: data.rows, targetRowIndexes: valid.map(r => r.rowIndex), effByRow: res.effByRow,
        account: accountInfo, api, now: new Date(), options: { strictInterests: cfg.strictInterests }
      }) : null;
      const creates = plan.newCampaigns + plan.newAdsets + plan.ads;
      const updateCount = syncPlan ? syncPlan.count : 0;
      const blocked = syncPlan ? syncPlan.problems : [];
      const activeAll = plan.active.concat(syncPlan ? syncPlan.active : []);
      const nothingToDo = !creates && !updateCount && !blocked.length;
      if (interactive && !nothingToDo) {
        const list = (items, max) => items.slice(0, max).map(x => '  • ' + x).join('\n') + (items.length > max ? `\n  …and ${items.length - max} more` : '');
        const msg =
          `Ad account: ${account.name} (${account.id}) · ${account.currency} · ${account.timezone_name}\nAPI version: ${cfg.version}\n\n` +
          `Rows: ${plan.rows}\n` +
          `Campaigns: ${plan.newCampaigns} new${plan.existingCampaigns ? `, ${plan.existingCampaigns} existing` : ''}\n` +
          `Ad sets: ${plan.newAdsets} new${plan.existingAdsets ? `, ${plan.existingAdsets} existing` : ''}\n` +
          `Ads: ${plan.ads} new\n` +
          `Validation errors (excluded): ${invalid.length}\n` +
          (updateCount ? `\n✏️ Changes to apply to launched objects (${updateCount}):\n${list(syncPlan.lines, 10)}\n` : '') +
          (syncPlan && syncPlan.lines.some(l => l.indexOf('new creative') >= 0) ? 'A new creative is created for changed ad content (Meta creatives cannot be edited); the ad is reviewed again.\n' : '') +
          (blocked.length ? `\n⛔ Cannot be changed after launch (these rows will be marked ERROR):\n${list(blocked, 6)}\n` : '') +
          '\n' + (activeAll.length ? `⚠️ ${activeAll.length} object(s) will be ACTIVE.\n` : 'Nothing will be set ACTIVE (no spend).\n') +
          '\nThese are REAL objects in your Meta ad account. Continue?';
        if (ui.alert('Confirm launch to Meta', msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) {
          ErrorLogger.logExecution(ss, { runId, action, rows: plan.rows, result: 'Cancelled by user', apiVersion: cfg.version, adAccount: account.id });
          return;
        }
        if (activeAll.length) {
          const second = ui.alert('Make objects ACTIVE?',
            `These will be ACTIVE and can start spending once Meta approves them:\n\n${activeAll.slice(0, 12).join('\n')}${activeAll.length > 12 ? '\n…' : ''}\n\nPress YES to make them ACTIVE. Press NO to cancel (set the status columns to PAUSED to launch safely).`,
            ui.ButtonSet.YES_NO);
          if (second !== ui.Button.YES) {
            ErrorLogger.logExecution(ss, { runId, action, rows: plan.rows, result: 'Cancelled at ACTIVE confirmation', apiVersion: cfg.version, adAccount: account.id });
            return;
          }
        }
        ss.toast(`Launching / updating ${plan.rows} row(s)… IDs appear in the sheet as Meta returns them.`, APP.NAME, 10);
      }

      const deps = {
        api, sheet: w, logger,
        state: StateStore.pendingStore(),
        registry: Registry.sheetRegistry(ss),
        clock: StateStore.clock()
      };
      const result = LaunchEngine.run({
        allRows: data.rows, targetRowIndexes: valid.map(r => r.rowIndex), effByRow: res.effByRow,
        account: accountInfo, runId, deps, syncPlan,
        options: { strictInterests: cfg.strictInterests }
      });
      logger.flush();
      ErrorLogger.logTargeting(ss, result.lookups.concat(syncPlan ? syncPlan.lookups : []));

      let resumeNote = '';
      if (result.pendingRows.length) {
        const attempts = (queue ? queue.attempts || 0 : 0) + 1;
        const ids = data.rows.filter(r => result.pendingRows.indexOf(r.rowIndex) >= 0).map(r => Util.str(r.values.request_id));
        if (attempts <= LIMITS.MAX_RESUME_RUNS) {
          StateStore.scheduleResume({ runId, requestIds: ids, attempts, firstRunId: queue ? queue.firstRunId : runId });
          resumeNote = `\n⏳ ${ids.length} row(s) still processing — resuming automatically in ~1 minute (attempt ${attempts}/${LIMITS.MAX_RESUME_RUNS}).`;
        } else {
          StateStore.clearResumeQueue();
          resumeNote = `\n⏳ ${ids.length} row(s) still PROCESSING after ${LIMITS.MAX_RESUME_RUNS} automatic attempts. Run "Launch Selected Rows" on them later.`;
        }
      } else if (mode === 'resume' || StateStore.getResumeQueue()) {
        StateStore.clearResumeQueue();
      }

      const c = result.created;
      const u = result.updated;
      const updatedTotal = u.campaign + u.adset + u.ad;
      const summary = `${c.campaign} campaign(s), ${c.adset} ad set(s), ${c.ad} ad(s) created · ` +
        `${updatedTotal ? `${u.campaign} campaign(s), ${u.adset} ad set(s), ${u.ad} ad(s) updated · ` : ''}${result.reused} reused · ` +
        `${result.errors} error(s) · ${result.needsReview} need review${result.pendingRows.length ? ` · ${result.pendingRows.length} pending` : ''}`;
      ErrorLogger.logExecution(ss, {
        runId, action, trigger: interactive ? 'Menu' : 'Resume trigger', rows: plan.rows,
        campaigns: c.campaign, adsets: c.adset, ads: c.ad, reused: result.reused, errors: result.errors + invalid.length, needsReview: result.needsReview,
        result: (result.errors || result.needsReview ? 'COMPLETED WITH ISSUES: ' : result.pendingRows.length ? 'PARTIAL (resuming): ' : 'SUCCESS: ') + summary,
        durationSec: Math.round((Date.now() - startedMs) / 1000), apiVersion: cfg.version, adAccount: account.id
      });
      Dashboard.refreshTable(ss);

      if (interactive) {
        const changeText = result.changes.length
          ? `\n✏️ Updated in Meta: ${u.campaign} campaign(s), ${u.adset} ad set(s), ${u.ad} ad(s)\n${result.changes.slice(0, 8).map(x => '  • ' + x).join('\n')}${result.changes.length > 8 ? '\n  …' : ''}\n`
          : (nothingToDo ? '\n✔️ The launched rows already match Meta — nothing needed changing.\n' : '');
        ui.alert(result.errors || result.needsReview ? 'Launch finished with issues' : 'Launch finished',
          `Run ${runId}\n\n✅ Rows launched / in sync: ${result.launchedRows.length}\n🆕 Created: ${c.campaign} campaign(s), ${c.adset} ad set(s), ${c.creative} creative(s), ${c.ad} ad(s)\n` + changeText +
          `♻️ Existing objects reused: ${result.reused}\n❌ Errors: ${result.errors}\n🟠 Needs review: ${result.needsReview}${resumeNote}\n\n` +
          'IDs are in the sheet; open Meta Ads Manager to see the same objects. Row-level errors are in the Error Log column / sheet.\n' +
          'Note: created objects are not delivering until they (and their parents) are ACTIVE and approved by Meta.',
          ui.ButtonSet.OK);
      }
    } catch (e) {
      const msg = Launcher.userMessage(e);
      if (logger) {
        logger.error({ runId, operation: e.operation || 'LAUNCH', code: e.code || e.category || '', message: e.message, response: e.raw || '', suggestion: e.suggestion || '' });
        logger.flush();
      }
      ErrorLogger.logExecution(ss, { runId, action, trigger: interactive ? 'Menu' : 'Resume trigger', errors: 1, result: 'FAILED: ' + Util.truncate(msg, 300),
        durationSec: Math.round((Date.now() - startedMs) / 1000), apiVersion: cfg ? cfg.version : '', adAccount: cfg && cfg.adAccountId ? 'act_' + cfg.adAccountId : '' });
      if (interactive) ui.alert('Launch stopped', msg + '\n\nRows that were not processed keep their previous status. Already-created objects are recorded and will be reused.', ui.ButtonSet.OK);
    } finally {
      lock.releaseLock();
    }
  },

  /** Re-reads launched objects from Meta into "Meta Verification". */
  verify() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ui = SpreadsheetApp.getUi();
    try {
      const cfg = Credentials.requireConfig();
      const data = SheetManager.readRows(ss);
      const rows = data.rows.filter(r => !Util.isBlank(r.values.campaign_id) || !Util.isBlank(r.values.ad_id));
      if (!rows.length) { ui.alert('No launched rows to verify yet.'); return; }
      const deps = { api: Credentials.client(cfg), sheet: SheetManager.writer(data.sheet, data.map), clock: StateStore.clock() };
      const n = LaunchEngine.verify(rows, deps);
      const notFound = rows.filter(r => /NOT FOUND/.test(Util.str(r.values.meta_verification))).length;
      ui.alert('Verification complete',
        `${n} row(s) checked against Meta. ${notFound ? notFound + ' row(s) reference objects that could not be read (see Meta Verification column).' : 'All referenced objects exist in Meta.'}\n\n` +
        'effective_status shows whether objects can deliver (ACTIVE) or not (PAUSED, CAMPAIGN_PAUSED, ADSET_PAUSED, IN_PROCESS, PENDING_REVIEW, DISAPPROVED, WITH_ISSUES).',
        ui.ButtonSet.OK);
    } catch (e) {
      ui.alert('Verification failed', Launcher.userMessage(e), ui.ButtonSet.OK);
    }
  },

  /** Resolves interests / locations of the selected rows' ad sets without creating anything. */
  lookupTargeting() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ui = SpreadsheetApp.getUi();
    try {
      const cfg = Credentials.requireConfig();
      const data = SheetManager.readRows(ss);
      const sel = SheetManager.selectedRowIndexes(ss);
      const rows = data.rows.filter(r => sel.indexOf(r.rowIndex) >= 0);
      if (!rows.length) { ui.alert('Select one or more rows on the Campaigns sheet first.'); return; }
      const api = Credentials.client(cfg);
      const g = RowModel.group(rows);
      const cache = {};
      const lookups = [];
      const problems = [];
      const groupDefaults = Launcher.defaults(cfg, ss);
      g.campaigns.forEach(c => c.adsets.forEach(a => {
        const eff = RowModel.effective(a.rows[0], groupDefaults);
        const tag = l => Object.assign({ row: a.rows[0].rowIndex, adset: a.name }, l);
        try {
          Targeting.resolve(eff, api, { strictInterests: cfg.strictInterests, cache }).lookups.forEach(l => lookups.push(tag(l)));
        } catch (e) {
          (e.lookups || []).forEach(l => lookups.push(tag(l)));
          problems.push(`${a.name}: ${e.message}`);
        }
      }));
      ErrorLogger.logTargeting(ss, lookups);
      ss.setActiveSheet(ss.getSheetByName(SHEETS.TARGETING));
      ui.alert(problems.length ? 'Some targeting could not be resolved' : 'Targeting resolved',
        `${lookups.length} entr${lookups.length === 1 ? 'y' : 'ies'} written to the "Targeting Lookup" sheet.` +
        (problems.length ? '\n\n' + problems.join('\n') : '\nCheck the "Match" column: "closest" means Meta had no exact name match — replace the name with the ID shown if it is not what you meant.'),
        ui.ButtonSet.OK);
    } catch (e) {
      ui.alert('Targeting lookup failed', Launcher.userMessage(e), ui.ButtonSet.OK);
    }
  },

  resetFailed() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ui = SpreadsheetApp.getUi();
    const data = SheetManager.readRows(ss);
    const failed = data.rows.filter(r => [STATUS.ERROR, STATUS.NEEDS_REVIEW].indexOf(Util.str(r.values.row_status)) >= 0);
    if (!failed.length) { ui.alert('There are no ERROR or NEEDS REVIEW rows.'); return; }
    const ok = ui.alert('Reset failed rows?',
      `${failed.length} row(s) will go back to DRAFT (launched rows to UPDATE PENDING) and their Error Log cell will be cleared.\nMeta IDs already in those rows are kept, so existing campaigns / ad sets / ads are reused on the next launch.`,
      ui.ButtonSet.OK_CANCEL);
    if (ok !== ui.Button.OK) return;
    const w = SheetManager.writer(data.sheet, data.map);
    SheetManager.ensureStatusOptions(data.sheet, data.map);
    // Launched rows go back to UPDATE PENDING (they keep their IDs); others to DRAFT.
    failed.forEach(r => w.update(r.rowIndex, {
      row_status: Util.isBlank(r.values.ad_id) ? STATUS.DRAFT : STATUS.UPDATE_PENDING,
      error_log: '', last_updated: Util.stamp(new Date())
    }));
    Dashboard.refreshTable(ss);
    ss.toast(`${failed.length} row(s) reset to DRAFT. Validate them again before launching.`, APP.NAME, 6);
  },

  /** Page / Instagram / Pixel defaults plus the interest groups from the "Interest Groups" sheet. */
  defaults(cfg, ss) {
    return Object.assign({}, Credentials.defaults(cfg), { interestGroups: SheetManager.readInterestGroups(ss) });
  },

  /**
   * An interest group was edited: rows that use it must be checked again.
   * Launched rows → UPDATE PENDING (launch again to update targeting in Meta);
   * validated rows → DRAFT.
   */
  onGroupEdit(e, groupSheet) {
    const first = Math.max(2, e.range.getRow());
    const last = e.range.getLastRow();
    if (last < first) return;
    const names = groupSheet.getRange(first, 1, last - first + 1, 1).getDisplayValues().map(r => Util.normKey(r[0])).filter(Boolean);
    if (e.oldValue && e.range.getColumn() === 1) names.push(Util.normKey(e.oldValue));
    if (!names.length) return;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.CAMPAIGNS);
    if (!sheet || sheet.getLastRow() < 2) return;
    const map = SheetManager.headerMap(sheet);
    if (!map.interests || !map.row_status) return;
    const n = sheet.getLastRow() - 1;
    const interests = sheet.getRange(2, map.interests, n, 1).getDisplayValues();
    const statuses = sheet.getRange(2, map.row_status, n, 1).getDisplayValues();
    const adIds = map.ad_id ? sheet.getRange(2, map.ad_id, n, 1).getDisplayValues() : [];
    let flagged = false;
    interests.forEach((cell, i) => {
      const used = Util.splitList(cell[0]).map(Util.normKey);
      const hit = used.find(u => names.indexOf(u) >= 0);
      if (!hit) return;
      const status = statuses[i][0];
      const row = i + 2;
      if (adIds[i] && adIds[i][0]) {
        if ([STATUS.PROCESSING, STATUS.NEEDS_REVIEW].indexOf(status) >= 0) return;
        if (!flagged) { SheetManager.ensureStatusOptions(sheet, map); flagged = true; }
        sheet.getRange(row, map.row_status).setValue(STATUS.UPDATE_PENDING);
        if (map.error_log) sheet.getRange(row, map.error_log).setValue('Its interest group changed. Launch again to update the ad set targeting in Meta.');
      } else if (status === STATUS.READY) {
        sheet.getRange(row, map.row_status).setValue(STATUS.DRAFT);
      }
    });
  },

  /** A launched row whose sheet values were changed (or whose last update failed). */
  isUpdateRow(r) {
    return !Util.isBlank(r.values.ad_id) && [STATUS.UPDATE_PENDING, STATUS.ERROR].indexOf(Util.str(r.values.row_status)) >= 0;
  },

  /** Error text for alerts (never contains secrets). */
  userMessage(e) {
    const cfg = (() => { try { return Credentials.getConfig(); } catch (x) { return {}; } })();
    const text = Util.redact(e && e.message ? e.message : String(e), [cfg.token, cfg.appSecret]);
    const code = e && e.code ? ` (Meta error #${e.code}${e.subcode ? '/' + e.subcode : ''})` : '';
    return text + code + (e && e.suggestion ? '\n\n→ ' + e.suggestion : '');
  }
};
