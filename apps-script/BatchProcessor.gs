/**
 * BatchProcessor.gs  (LaunchEngine)
 * ---------------------------------------------------------------------------
 * Creates Campaign → Ad Set → (media) → Creative → Ad in dependency order for
 * a set of rows, with idempotency, partial-failure recovery, reconciliation of
 * uncertain creates and resumable execution.
 *
 * Idempotency rules
 *   1. An entity is never created when a Meta ID for it already exists — in the
 *      row, in any sibling row of the same group, or in the hidden _Registry sheet.
 *   2. Before every create a "pending" marker is persisted. If the run dies, or
 *      the HTTP call ends with an unknown outcome, the next run finds the marker
 *      and looks the object up by name (created after the marker) instead of
 *      creating it again. Ambiguous cases become NEEDS REVIEW for a human.
 *   3. Every returned ID is written to the sheet (all rows of the group)
 *      immediately, before the next request.
 *
 * Dependencies are injected so the whole flow is unit-tested locally with an
 * in-memory fake of the Meta API (tests/launch.test.js).
 */

/** The outcome of a create is unknown and could not be reconciled automatically. */
class NeedsReviewError extends Error {
  constructor(message, operation) {
    super(message);
    this.name = 'NeedsReviewError';
    this.needsReview = true;
    this.operation = operation;
    this.category = 'NEEDS_REVIEW';
    this.suggestion = 'Open Ads Manager and check whether the object exists. If it does, paste its ID into the row; if not, set the row back to READY TO LAUNCH. Then launch again.';
  }
}

const LaunchEngine = {
  RECONCILABLE: ['campaign', 'adset', 'ad'],
  SAFE_TO_RETRY: ['creative'],

  /**
   * @param {Object} p
   * @param {Array}  p.allRows          every non-empty row of the sheet
   * @param {Array<number>} p.targetRowIndexes rows to launch
   * @param {Object} p.effByRow         effective values per rowIndex (from Validator)
   * @param {{currency:string,timeZone:string}} p.account
   * @param {string} p.runId
   * @param {{api, sheet, state, registry, logger, clock}} p.deps
   * @param {{strictInterests?:boolean}} [p.options]
   * @param {Object} [p.syncPlan] SyncEngine.plan() result: changes to apply to objects that already exist
   */
  run(p) {
    const { api, sheet, logger, clock } = p.deps;
    const result = {
      runId: p.runId,
      created: { campaign: 0, adset: 0, creative: 0, ad: 0, video: 0, image: 0 },
      updated: { campaign: 0, adset: 0, ad: 0 }, changes: [],
      reused: 0, errors: 0, needsReview: 0,
      launchedRows: [], failedRows: [], reviewRows: [], pendingRows: [],
      timedOut: false, lookups: []
    };
    const ctx = { p, result, cache: {}, done: {} };

    const targetSet = {};
    p.targetRowIndexes.forEach(i => { targetSet[i] = true; });
    const targets = p.allRows.filter(r => targetSet[r.rowIndex]);
    if (!targets.length) return result;

    const gAll = RowModel.group(p.allRows);
    const gTarget = RowModel.group(targets);

    targets.forEach(r => LaunchEngine.update(ctx, [r], { row_status: STATUS.PROCESSING, error_log: '' }));
    if (sheet.flush) sheet.flush();

    try {
      LaunchEngine.preflight(ctx, gAll, gTarget);

      gTarget.campaigns.forEach(camp => {
        const pending = camp.rows.filter(r => !ctx.done[r.rowIndex]);
        if (!pending.length) return;
        const campAll = gAll.campaignByKey[camp.key].rows;
        const eff = p.effByRow[camp.rows[0].rowIndex];

        let campaignId;
        try {
          campaignId = LaunchEngine.ensure(ctx, {
            kind: 'campaign', key: 'C|' + camp.key, name: Util.str(eff.campaign_name),
            existing: LaunchEngine.firstId(campAll, 'campaign_id'), parentId: null,
            create: () => api.createCampaign(Payloads.campaign(eff, p.account))
          });
          LaunchEngine.update(ctx, campAll, { campaign_id: campaignId }, true);
          SyncEngine.applyEntity(ctx, p.syncPlan && p.syncPlan.campaigns[campaignId]);
        } catch (e) {
          if (e instanceof TimeBudgetExceeded) throw e;
          LaunchEngine.fail(ctx, pending, e, e.operation || 'CREATE_CAMPAIGN');
          return;
        }

        camp.adsets.forEach(adset => {
          const adsetPending = adset.rows.filter(r => !ctx.done[r.rowIndex]);
          if (!adsetPending.length) return;
          const adsetAll = gAll.adsetByKey[adset.key].rows;
          const aEff = p.effByRow[adset.rows[0].rowIndex];
          let adsetId;
          try {
            adsetId = LaunchEngine.ensure(ctx, {
              kind: 'adset', key: 'A|' + adset.key, name: Util.str(aEff.adset_name),
              existing: LaunchEngine.firstId(adsetAll, 'adset_id'), parentId: campaignId,
              create: () => {
                const t = Targeting.resolve(aEff, api, { strictInterests: p.options && p.options.strictInterests, cache: ctx.cache });
                t.lookups.forEach(l => result.lookups.push(Object.assign({ row: adset.rows[0].rowIndex, adset: adset.name }, l)));
                return api.createAdSet(Payloads.adset(aEff, campaignId, t.spec, p.account, clock.now()));
              }
            });
            LaunchEngine.update(ctx, adsetAll, { adset_id: adsetId }, true);
            SyncEngine.applyEntity(ctx, p.syncPlan && p.syncPlan.adsets[adsetId]);
          } catch (e) {
            if (e instanceof TimeBudgetExceeded) throw e;
            if (e.lookups) e.lookups.forEach(l => result.lookups.push(Object.assign({ row: adset.rows[0].rowIndex, adset: adset.name }, l)));
            LaunchEngine.fail(ctx, adsetPending, e, e.operation || 'CREATE_ADSET');
            return;
          }

          adsetPending.forEach(row => {
            try {
              LaunchEngine.launchAd(ctx, row, adsetId);
            } catch (e) {
              if (e instanceof TimeBudgetExceeded) throw e;
              LaunchEngine.fail(ctx, [row], e, e.operation || 'CREATE_AD');
            }
          });
        });
      });
    } catch (e) {
      if (!(e instanceof TimeBudgetExceeded)) throw e;
      result.timedOut = true;
    }

    // Anything not finished (time budget or video still processing) stays PROCESSING and is resumed.
    targets.forEach(r => {
      if (!ctx.done[r.rowIndex]) {
        if (result.pendingRows.indexOf(r.rowIndex) < 0) result.pendingRows.push(r.rowIndex);
        if (!r.values.error_log) {
          LaunchEngine.update(ctx, [r], { row_status: STATUS.PROCESSING, error_log: 'Paused at the Apps Script time limit — resumes automatically (or run Launch again).' });
        }
      }
    });

    if (result.launchedRows.length && clock.timeLeft() > 20000) {
      try {
        LaunchEngine.verify(p.allRows.filter(r => result.launchedRows.indexOf(r.rowIndex) >= 0), p.deps);
      } catch (e) {
        logger.info && logger.info('Verification skipped: ' + e.message);
      }
    }
    return result;
  },

  /**
   * What a launch would do, for the confirmation dialog (pure).
   * @return {{rows:number, newCampaigns:number, existingCampaigns:number, newAdsets:number,
   *           existingAdsets:number, ads:number, active:string[]}}
   */
  plan(allRows, targetRowIndexes, effByRow) {
    const set = {};
    targetRowIndexes.forEach(i => { set[i] = true; });
    const targets = allRows.filter(r => set[r.rowIndex]);
    const gAll = RowModel.group(allRows);
    const gT = RowModel.group(targets);
    const out = { rows: targets.length, newCampaigns: 0, existingCampaigns: 0, newAdsets: 0, existingAdsets: 0, ads: 0, active: [] };
    gT.campaigns.forEach(c => {
      const eff = effByRow[c.rows[0].rowIndex];
      if (LaunchEngine.firstId(gAll.campaignByKey[c.key].rows, 'campaign_id')) out.existingCampaigns++;
      else {
        out.newCampaigns++;
        if (eff.campaign_status === 'ACTIVE') out.active.push(`Campaign "${c.name}"`);
      }
      c.adsets.forEach(a => {
        const aEff = effByRow[a.rows[0].rowIndex];
        if (LaunchEngine.firstId(gAll.adsetByKey[a.key].rows, 'adset_id')) out.existingAdsets++;
        else {
          out.newAdsets++;
          if (aEff.adset_status === 'ACTIVE') out.active.push(`Ad set "${a.name}"`);
        }
        a.rows.forEach(r => {
          if (!Util.isBlank(r.values.ad_id)) return;
          out.ads++;
          if (effByRow[r.rowIndex].ad_status === 'ACTIVE') out.active.push(`Ad "${Util.str(r.values.ad_name)}"`);
        });
      });
    });
    return out;
  },

  /**
   * Checks before any create: existing parent IDs still exist and are usable,
   * Pages are accessible with this token.
   */
  preflight(ctx, gAll, gTarget) {
    const { api } = ctx.p.deps;
    const parentIds = [];
    gTarget.campaigns.forEach(c => {
      const cid = LaunchEngine.firstId(gAll.campaignByKey[c.key].rows, 'campaign_id');
      if (cid) parentIds.push(cid);
      c.adsets.forEach(a => {
        const aid = LaunchEngine.firstId(gAll.adsetByKey[a.key].rows, 'adset_id');
        if (aid) parentIds.push(aid);
      });
    });
    if (parentIds.length) {
      const objs = api.getObjects(parentIds, 'id,name,effective_status');
      gTarget.campaigns.forEach(c => {
        const bad = (id, label) => {
          const o = objs[id];
          if (!o) return null;
          if (o.error) return `${label} ${id} could not be read from Meta (${o.error}).`;
          if (['DELETED', 'ARCHIVED'].indexOf(o.effective_status) >= 0) {
            return `${label} ${id} is ${o.effective_status} in Meta. Clear its ID cells (and its _Registry entry) or rename the ${label.toLowerCase()} to create a new one.`;
          }
          return null;
        };
        const cid = LaunchEngine.firstId(gAll.campaignByKey[c.key].rows, 'campaign_id');
        const cErr = cid && bad(cid, 'Campaign');
        if (cErr) {
          LaunchEngine.fail(ctx, c.rows.filter(r => !ctx.done[r.rowIndex]), new LocalValidationError(cErr, 'PREFLIGHT'), 'PREFLIGHT');
          return;
        }
        c.adsets.forEach(a => {
          const aid = LaunchEngine.firstId(gAll.adsetByKey[a.key].rows, 'adset_id');
          const aErr = aid && bad(aid, 'Ad set');
          if (aErr) LaunchEngine.fail(ctx, a.rows.filter(r => !ctx.done[r.rowIndex]), new LocalValidationError(aErr, 'PREFLIGHT'), 'PREFLIGHT');
        });
      });
    }

    // Page access: one lookup per distinct Page ID among rows that still need an ad.
    const pages = {};
    gTarget.campaigns.forEach(c => c.rows.forEach(r => {
      if (ctx.done[r.rowIndex] || !Util.isBlank(r.values.ad_id)) return;
      const pid = Util.str(ctx.p.effByRow[r.rowIndex].page_id);
      (pages[pid] = pages[pid] || []).push(r);
    }));
    Object.keys(pages).forEach(pid => {
      try {
        api.page(pid);
      } catch (e) {
        if (e.uncertain || e.transient) return; // do not block on a flaky lookup
        const err = new LocalValidationError(`Page ${pid} is not accessible with this token: ${e.message}`, 'PREFLIGHT',
          'Use the numeric ID of a Page your Meta user / system user can advertise for (Business Settings → Pages → assign people), and grant pages_read_engagement + pages_manage_ads.');
        LaunchEngine.fail(ctx, pages[pid], err, 'PREFLIGHT');
      }
    });
  },

  /** Media → creative → ad for one row. */
  launchAd(ctx, row, adsetId) {
    const { api } = ctx.p.deps;
    const v = ctx.p.effByRow[row.rowIndex];
    const existingAd = Util.str(row.values.ad_id);
    if (existingAd) {
      const entry = ctx.p.syncPlan && ctx.p.syncPlan.ads[existingAd];
      if (entry) {
        if (!SyncEngine.applyAd(ctx, row, entry, v)) return; // new video still processing
      } else {
        ctx.result.reused++;
      }
      LaunchEngine.markLaunched(ctx, row);
      return;
    }

    let creativeId = Util.str(row.values.creative_id);
    if (!creativeId) {
      const media = LaunchEngine.ensureMedia(ctx, row, v);
      if (!media) return; // video still processing -> row stays PROCESSING
      creativeId = LaunchEngine.ensure(ctx, {
        kind: 'creative', key: 'R|' + row.values.request_id, name: Util.str(v.ad_name) + ' — creative',
        existing: null, parentId: null,
        create: () => api.createCreative(Payloads.creative(v, media))
      });
      LaunchEngine.update(ctx, [row], { creative_id: creativeId }, true);
    } else {
      ctx.result.reused++;
    }

    const adId = LaunchEngine.ensure(ctx, {
      kind: 'ad', key: 'D|' + row.values.request_id, name: Util.str(v.ad_name),
      existing: null, parentId: adsetId,
      create: () => api.createAd(Payloads.ad(v, adsetId, creativeId))
    });
    LaunchEngine.update(ctx, [row], { ad_id: adId }, true);
    LaunchEngine.markLaunched(ctx, row);
  },

  /**
   * Image: upload (content-addressed, safe to repeat) -> hash.
   * Video: upload once, persist the video ID, then wait until Meta reports it ready.
   * @return {Object|null} media descriptor, or null when the video is still processing
   */
  ensureMedia(ctx, row, v) {
    const { api, clock } = ctx.p.deps;
    const existing = Util.str(row.values.media_id);

    if (v.creative_type === 'IMAGE') {
      if (existing) { ctx.result.reused++; return { imageHash: existing }; }
      clock.ensureTime(LIMITS.MIN_TIME_FOR_CREATE_MS);
      const hash = api.uploadImageFromUrl(Util.str(v.image_url));
      ctx.result.created.image++;
      LaunchEngine.update(ctx, [row], { media_id: hash }, true);
      return { imageHash: hash };
    }

    const videoId = existing || LaunchEngine.ensure(ctx, {
      kind: 'video', key: 'V|' + row.values.request_id, name: Util.str(v.ad_name), existing: null, parentId: null,
      create: () => api.uploadVideoFromUrl(Util.str(v.video_url), Util.str(v.ad_name))
    });
    if (!existing) LaunchEngine.update(ctx, [row], { media_id: videoId }, true);
    else ctx.result.reused++;

    const started = clock.elapsed();
    for (;;) {
      const st = api.getVideoStatus(videoId);
      if (st.status === 'ready') break;
      if (st.status === 'error') {
        throw new MetaApiError({ message: `Meta could not process the video ${videoId}: ${JSON.stringify(st.raw || {})}`, operation: 'PROCESS_VIDEO' });
      }
      const waited = clock.elapsed() - started;
      if (waited >= LIMITS.VIDEO_POLL_MAX_MS || clock.timeLeft() < LIMITS.MIN_TIME_FOR_CREATE_MS + LIMITS.VIDEO_POLL_INTERVAL_MS) {
        LaunchEngine.update(ctx, [row], { row_status: STATUS.PROCESSING,
          error_log: `Video ${videoId} is still processing at Meta (${st.progress || 0}%). The ad will be created automatically when it is ready.` });
        ctx.result.pendingRows.push(row.rowIndex);
        return null;
      }
      clock.sleep(LIMITS.VIDEO_POLL_INTERVAL_MS);
    }
    const thumbnailUrl = Util.str(v.video_thumbnail_url) || api.getVideoThumbnail(videoId);
    if (!thumbnailUrl) throw new MetaApiError({ message: 'No thumbnail is available for the video yet.', operation: 'GET_VIDEO_THUMBNAILS' });
    return { videoId, thumbnailUrl };
  },

  /**
   * Returns the Meta ID of an entity, creating it only when it provably does not exist.
   * @param {{kind:string,key:string,name:string,existing:?string,parentId:?string,create:Function}} spec
   */
  ensure(ctx, spec) {
    const { api, state, registry, clock } = ctx.p.deps;
    const result = ctx.result;

    if (spec.existing) { result.reused++; return spec.existing; }

    const reg = registry.get(spec.key);
    if (reg && reg.id) { result.reused++; return reg.id; }

    const pending = state.getPending(spec.key);
    if (pending) {
      const found = LaunchEngine.lookup(ctx, spec, pending.startedAt);
      if (found && found.length === 1) return LaunchEngine.adopt(ctx, spec, found[0].id);
      if (found && found.length > 1) {
        throw new NeedsReviewError(`${found.length} ${spec.kind}s named "${spec.name}" were created around the last attempt (${found.map(f => f.id).join(', ')}). Keep one, paste its ID into the row and delete the others.`, 'RECONCILE_' + spec.kind.toUpperCase());
      }
      const age = clock.now().getTime() - pending.startedAt;
      const lookupSupported = LaunchEngine.RECONCILABLE.indexOf(spec.kind) >= 0 || LaunchEngine.SAFE_TO_RETRY.indexOf(spec.kind) >= 0;
      if (!lookupSupported) {
        throw new NeedsReviewError(`A previous ${spec.kind} upload for "${spec.name}" has an unknown outcome. Check the ad account's media library; paste the ID into "Image Hash / Video ID" or clear the row status to retry.`, 'RECONCILE_' + spec.kind.toUpperCase());
      }
      if (age < LIMITS.RECONCILE_SAFE_AGE_MS && LaunchEngine.SAFE_TO_RETRY.indexOf(spec.kind) < 0) {
        throw new NeedsReviewError(`A previous attempt to create ${spec.kind} "${spec.name}" is still unconfirmed. Launch again in 2 minutes; the script will check Meta before creating anything.`, 'RECONCILE_' + spec.kind.toUpperCase());
      }
      // Marker is old and Meta has no such object => the earlier create never happened.
    }

    clock.ensureTime(LIMITS.MIN_TIME_FOR_CREATE_MS);
    const startedAt = clock.now().getTime();
    state.setPending(spec.key, { kind: spec.kind, name: spec.name, parentId: spec.parentId, startedAt, runId: ctx.p.runId });

    let id;
    try {
      id = spec.create();
    } catch (e) {
      if (e.uncertain) {
        if (LaunchEngine.SAFE_TO_RETRY.indexOf(spec.kind) >= 0) { state.clearPending(spec.key); throw e; }
        if (LaunchEngine.RECONCILABLE.indexOf(spec.kind) >= 0) {
          clock.sleep(LIMITS.RECONCILE_WAIT_MS);
          let found = null;
          try { found = LaunchEngine.lookup(ctx, spec, startedAt); } catch (lookupErr) { found = null; }
          if (found && found.length === 1) return LaunchEngine.adopt(ctx, spec, found[0].id);
        }
        // Keep the pending marker: the next run reconciles before creating.
        throw new NeedsReviewError(`${e.message}. Could not confirm whether ${spec.kind} "${spec.name}" was created.`, e.operation);
      }
      state.clearPending(spec.key); // Meta rejected the request: nothing was created.
      throw e;
    }

    registry.put(spec.key, { type: spec.kind, id, name: spec.name, parentId: spec.parentId, runId: ctx.p.runId });
    state.clearPending(spec.key);
    result.created[spec.kind] = (result.created[spec.kind] || 0) + 1;
    return id;
  },

  /** Looks an entity up by exact name, created at/after the attempt (minus clock skew). */
  lookup(ctx, spec, sinceMs) {
    if (LaunchEngine.RECONCILABLE.indexOf(spec.kind) < 0) return null;
    if (spec.kind !== 'campaign' && !spec.parentId) return null;
    const list = ctx.p.deps.api.findByName(spec.kind, spec.name, spec.parentId) || [];
    const since = sinceMs - 5 * 60 * 1000;
    return list.filter(o => !o.created_time || new Date(o.created_time.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).getTime() >= since);
  },

  adopt(ctx, spec, id) {
    const { state, registry, logger } = ctx.p.deps;
    registry.put(spec.key, { type: spec.kind, id: String(id), name: spec.name, parentId: spec.parentId, runId: ctx.p.runId, reconciled: true });
    state.clearPending(spec.key);
    ctx.result.reused++;
    if (logger.info) logger.info(`Reconciled ${spec.kind} "${spec.name}" -> ${id}`);
    return String(id);
  },

  markLaunched(ctx, row) {
    ctx.done[row.rowIndex] = true;
    ctx.result.launchedRows.push(row.rowIndex);
    LaunchEngine.update(ctx, [row], { row_status: STATUS.LAUNCHED, error_log: '' });
  },

  fail(ctx, rows, err, operation) {
    const { logger } = ctx.p.deps;
    const review = Boolean(err && err.needsReview);
    const message = MetaErrors.describe(Object.assign(err, { operation: err.operation || operation }));
    rows.forEach(r => {
      if (ctx.done[r.rowIndex]) return;
      ctx.done[r.rowIndex] = true;
      if (review) { ctx.result.needsReview++; ctx.result.reviewRows.push(r.rowIndex); }
      else { ctx.result.errors++; ctx.result.failedRows.push(r.rowIndex); }
      LaunchEngine.update(ctx, [r], { row_status: review ? STATUS.NEEDS_REVIEW : STATUS.ERROR, error_log: message });
      logger.error({
        runId: ctx.p.runId, requestId: r.values.request_id, row: r.rowIndex,
        campaign: r.values.campaign_name, adset: r.values.adset_name, ad: r.values.ad_name,
        operation: err.operation || operation, code: err.code ? `${err.code}${err.subcode ? '/' + err.subcode : ''}` : (err.category || ''),
        message: err.message, response: err.raw || '', suggestion: err.suggestion || ''
      });
    });
  },

  /** Writes a patch to rows (and keeps the in-memory copy in sync). */
  update(ctx, rows, patch, flush) {
    const { sheet, clock } = ctx.p.deps;
    const full = Object.assign({}, patch, { last_updated: Util.stamp(clock.now()) });
    rows.forEach(r => {
      Object.keys(full).forEach(k => { r.values[k] = full[k]; });
      sheet.update(r.rowIndex, full);
    });
    if (flush && sheet.flush) sheet.flush();
  },

  firstId(rows, key) {
    const r = rows.find(x => !Util.isBlank(x.values[key]));
    return r ? Util.str(r.values[key]) : null;
  },

  /**
   * Reads campaigns, ad sets and ads back from Meta and writes their
   * effective_status into "Meta Verification". Creation ≠ delivery.
   */
  verify(rows, deps) {
    const { api, sheet, clock } = deps;
    const ids = [];
    rows.forEach(r => ['campaign_id', 'adset_id', 'ad_id'].forEach(k => { if (!Util.isBlank(r.values[k])) ids.push(Util.str(r.values[k])); }));
    if (!ids.length) return 0;
    const objs = api.getObjects(ids, 'id,name,status,effective_status');
    const fmt = (label, id) => {
      if (!id) return `${label}: —`;
      const o = objs[id];
      if (!o) return `${label}: ?`;
      if (o.error) return `${label}: NOT FOUND (${o.error})`;
      return `${label}: ${o.effective_status || o.status}`;
    };
    rows.forEach(r => {
      const text = [fmt('Campaign', Util.str(r.values.campaign_id)), fmt('Ad set', Util.str(r.values.adset_id)), fmt('Ad', Util.str(r.values.ad_id))].join(' · ') +
        ` (checked ${Util.stamp(clock ? clock.now() : new Date())})`;
      r.values.meta_verification = text;
      sheet.update(r.rowIndex, { meta_verification: text });
    });
    if (sheet.flush) sheet.flush();
    return rows.length;
  }
};
