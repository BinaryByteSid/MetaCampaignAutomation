/**
 * Sync.gs  (SyncEngine)
 * ---------------------------------------------------------------------------
 * Brings objects that were already launched in line with the sheet.
 *
 *   1. plan():  reads every launched campaign / ad set / ad / creative back
 *               from Meta (read-only) and compares the fields the sheet
 *               controls. The result is shown in the launch confirmation.
 *   2. apply*(): called by LaunchEngine.run() — sends only the changed fields
 *               with POST /{object-id}.
 *
 * Meta rules respected here
 *   - Objective, special ad categories, the budget type (daily / lifetime /
 *     campaign vs. ad set), optimisation goal, billing event and the conversion
 *     pixel/event cannot be changed after creation: such edits are reported
 *     (rows → ERROR) and nothing is sent for that object.
 *   - Ad creatives cannot be edited. A changed headline, text, link, CTA or
 *     media creates a NEW creative and the ad is switched to it (POST /{ad-id}
 *     creative={creative_id}); Meta reviews the ad again.
 *
 * The comparison is against Meta's live values (not a stored copy), so edits
 * made in Ads Manager are visible too, and rows launched before this feature
 * existed are handled the same way.
 */

const SyncEngine = {
  FIELDS: {
    campaign: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories',
    adset: 'id,name,status,effective_status,daily_budget,lifetime_budget,bid_strategy,bid_amount,optimization_goal,billing_event,start_time,end_time,targeting,promoted_object',
    ad: 'id,name,status,effective_status,creative{id}',
    creative: 'id,object_story_spec'
  },
  SUGGESTION: 'Put the value back to what it is in Meta, or launch it as a new object: give the campaign / ad set a new name and clear its ID cells (the old one stays in Ads Manager).',

  /** True when any target row references an object that already exists in Meta. */
  needed(rows) {
    return rows.some(r => ['campaign_id', 'adset_id', 'ad_id'].some(k => !Util.isBlank(r.values[k])));
  },

  /**
   * Read-only comparison of the sheet with Meta.
   * @param {{allRows:Array, targetRowIndexes:number[], effByRow:Object, account:{currency:string,timeZone:string},
   *          api:Object, now:Date, options?:{strictInterests?:boolean}}} p
   * @return {{campaigns:Object, adsets:Object, ads:Object, lines:string[], problems:string[], active:string[], count:number, lookups:Array}}
   */
  plan(p) {
    const api = p.api;
    const out = { campaigns: {}, adsets: {}, ads: {}, lines: [], problems: [], active: [], count: 0, lookups: [] };
    const set = {};
    p.targetRowIndexes.forEach(i => { set[i] = true; });
    const targets = p.allRows.filter(r => set[r.rowIndex]);
    if (!targets.length) return out;
    const gAll = RowModel.group(p.allRows);
    const gT = RowModel.group(targets);

    const camps = [], adsets = [], ads = [];
    gT.campaigns.forEach(c => {
      const cid = LaunchEngine.firstId(gAll.campaignByKey[c.key].rows, 'campaign_id');
      if (cid) camps.push({ id: cid, name: c.name, eff: p.effByRow[c.rows[0].rowIndex] });
      c.adsets.forEach(a => {
        const aid = LaunchEngine.firstId(gAll.adsetByKey[a.key].rows, 'adset_id');
        if (aid && cid) adsets.push({ id: aid, campaignId: cid, name: a.name, row: a.rows[0].rowIndex, eff: p.effByRow[a.rows[0].rowIndex] });
        a.rows.forEach(r => {
          const adId = Util.str(r.values.ad_id);
          if (adId) ads.push({ id: adId, row: r, name: Util.str(r.values.ad_name), eff: p.effByRow[r.rowIndex] });
        });
      });
    });

    const live = {};
    const read = (list, kind) => { if (list.length) Object.assign(live, api.getObjects(list.map(x => x.id), SyncEngine.FIELDS[kind])); };
    read(camps, 'campaign');
    read(adsets, 'adset');
    read(ads, 'ad');
    const creativeOf = a => { const l = live[a.id]; return (l && l.creative && l.creative.id) ? String(l.creative.id) : Util.str(a.row.values.creative_id); };
    const creativeIds = ads.map(creativeOf).filter(Boolean);
    const liveCreatives = creativeIds.length ? api.getObjects(creativeIds, SyncEngine.FIELDS.creative) : {};
    const cur = p.account.currency;
    const cache = {};

    camps.forEach(c => {
      const l = SyncEngine.readable(live[c.id]);
      if (!l) return; // unreadable / deleted parents are reported by LaunchEngine.preflight
      const e = SyncEngine.entry('campaign', c.id, c.name);
      const want = Payloads.campaign(c.eff, p.account);
      SyncEngine.cmp(e, 'name', 'name', l.name, want.name);
      SyncEngine.cmp(e, 'status', 'status', l.status, want.status);
      if (l.objective && want.objective !== l.objective) {
        e.problems.push(`the objective is ${l.objective} in Meta and ${want.objective} in the sheet — Meta does not allow changing a campaign's objective`);
      }
      const liveCats = (l.special_ad_categories || []).filter(x => x !== 'NONE').slice().sort().join(',');
      if (liveCats !== want.special_ad_categories.slice().sort().join(',')) {
        e.problems.push('Special Ad Categories cannot be changed after launch');
      }
      SyncEngine.budget(e, l, want, cur, 'campaign');
      if (want.bid_strategy && l.bid_strategy && want.bid_strategy !== l.bid_strategy) SyncEngine.set(e, 'bid_strategy', 'bid strategy', l.bid_strategy, want.bid_strategy);
      SyncEngine.record(out, 'campaigns', e);
    });

    adsets.forEach(a => {
      const l = SyncEngine.readable(live[a.id]);
      if (!l) return;
      const e = SyncEngine.entry('adset', a.id, a.name);
      let spec = null;
      try {
        const t = Targeting.resolve(a.eff, api, { strictInterests: p.options && p.options.strictInterests, cache });
        spec = t.spec;
        t.lookups.forEach(x => out.lookups.push(Object.assign({ row: a.row, adset: a.name }, x)));
      } catch (err) {
        if (!(err instanceof LocalValidationError)) throw err;
        (err.lookups || []).forEach(x => out.lookups.push(Object.assign({ row: a.row, adset: a.name }, x)));
        e.problems.push(err.message);
        SyncEngine.record(out, 'adsets', e);
        return;
      }
      const want = Payloads.adset(a.eff, a.campaignId, spec, p.account, p.now);
      SyncEngine.cmp(e, 'name', 'name', l.name, want.name);
      SyncEngine.cmp(e, 'status', 'status', l.status, want.status);
      SyncEngine.budget(e, l, want, cur, 'ad set');
      if (want.bid_strategy && l.bid_strategy && want.bid_strategy !== l.bid_strategy) SyncEngine.set(e, 'bid_strategy', 'bid strategy', l.bid_strategy, want.bid_strategy);
      if (want.bid_amount !== undefined && Number(want.bid_amount) !== Number(l.bid_amount)) {
        SyncEngine.set(e, 'bid_amount', 'bid amount', SyncEngine.money(l.bid_amount, cur), SyncEngine.money(want.bid_amount, cur), want.bid_amount);
      }
      if (l.optimization_goal && want.optimization_goal !== l.optimization_goal) {
        e.problems.push(`the optimization goal is ${l.optimization_goal} in Meta — it cannot be changed to ${want.optimization_goal} after launch`);
      }
      if (l.billing_event && want.billing_event !== l.billing_event) {
        e.problems.push(`the billing event is ${l.billing_event} in Meta — it cannot be changed to ${want.billing_event} after launch`);
      }
      const wp = want.promoted_object, lp = l.promoted_object;
      if (wp && lp && (String(wp.pixel_id) !== String(lp.pixel_id || '') || wp.custom_event_type !== lp.custom_event_type)) {
        e.problems.push('the Pixel ID / conversion event cannot be changed after launch');
      }
      if (want.start_time && !SyncEngine.sameTime(want.start_time, l.start_time)) {
        SyncEngine.set(e, 'start_time', 'start', SyncEngine.shortTime(l.start_time), SyncEngine.shortTime(want.start_time), want.start_time);
      }
      if (want.end_time && !SyncEngine.sameTime(want.end_time, l.end_time)) {
        SyncEngine.set(e, 'end_time', 'end', SyncEngine.shortTime(l.end_time) || 'none', SyncEngine.shortTime(want.end_time), want.end_time);
      } else if (!want.end_time && l.end_time) {
        e.problems.push('the End Date was removed in the sheet — removing an end date is not supported here; set a later end date instead, or remove it in Ads Manager');
      }
      if (SyncEngine.targetingKey(want.targeting) !== SyncEngine.targetingKey(l.targeting)) {
        e.changes.targeting = want.targeting;
        e.labels.push('targeting (locations / age / gender / interests / placements)');
      }
      SyncEngine.record(out, 'adsets', e);
    });

    ads.forEach(a => {
      const l = live[a.id];
      const e = SyncEngine.entry('ad', a.id, a.name);
      e.row = a.row.rowIndex;
      if (!l || l.error) {
        e.problems.push(`ad ${a.id} could not be read from Meta (${(l && l.error) || 'no response'}) — clear the Ad ID only if the ad was deleted`);
        SyncEngine.record(out, 'ads', e);
        return;
      }
      if (['DELETED', 'ARCHIVED'].indexOf(l.effective_status) >= 0) {
        e.problems.push(`ad ${a.id} is ${l.effective_status} in Meta and cannot be updated`);
        SyncEngine.record(out, 'ads', e);
        return;
      }
      const v = a.eff;
      SyncEngine.cmp(e, 'name', 'name', l.name, Util.str(v.ad_name));
      SyncEngine.cmp(e, 'status', 'status', l.status, v.ad_status || 'PAUSED');

      const mediaId = Util.str(a.row.values.media_id);
      const why = [];
      if (!mediaId) {
        why.push(v.creative_type === 'VIDEO' ? 'new video' : 'new image');
      } else {
        const lc = liveCreatives[creativeOf(a)];
        if (lc && !lc.error && lc.object_story_spec) {
          const media = v.creative_type === 'VIDEO' ? { videoId: mediaId } : { imageHash: mediaId };
          SyncEngine.creativeDiff(Payloads.creative(v, media).object_story_spec, lc.object_story_spec).forEach(d => why.push(d));
        }
      }
      if (why.length) {
        e.newCreative = true;
        e.labels.push(`new creative (${why.join(', ')})`);
      }
      SyncEngine.record(out, 'ads', e);
    });
    return out;
  },

  /* ------------------------------ apply ---------------------------------- */

  /** Applies a campaign or ad set entry (no-op when there is none). */
  applyEntity(ctx, entry) {
    if (!entry || entry.applied) return;
    SyncEngine.assertOk(entry);
    if (Object.keys(entry.changes).length) {
      ctx.p.deps.clock.ensureTime(LIMITS.MIN_TIME_FOR_CREATE_MS);
      ctx.p.deps.api.updateObject(entry.id, entry.changes, 'UPDATE_' + entry.kind.toUpperCase());
      ctx.result.updated[entry.kind]++;
      ctx.result.changes.push(SyncEngine.describe(entry));
    }
    entry.applied = true;
  },

  /**
   * Applies an ad entry: optional new media + creative, then one POST to the ad.
   * @return {boolean} false when a new video is still processing (row stays PROCESSING)
   */
  applyAd(ctx, row, entry, v) {
    const { api, clock } = ctx.p.deps;
    SyncEngine.assertOk(entry);
    const changes = Object.assign({}, entry.changes);
    if (entry.newCreative) {
      const media = LaunchEngine.ensureMedia(ctx, row, v);
      if (!media) return false;
      const payload = Payloads.creative(v, media);
      const creativeId = LaunchEngine.ensure(ctx, {
        kind: 'creative', key: 'R|' + row.values.request_id + '|' + SyncEngine.fingerprint(payload), name: payload.name,
        existing: null, parentId: null, create: () => api.createCreative(payload)
      });
      LaunchEngine.update(ctx, [row], { creative_id: creativeId }, true);
      changes.creative = { creative_id: String(creativeId) };
    }
    if (Object.keys(changes).length) {
      clock.ensureTime(LIMITS.MIN_TIME_FOR_CREATE_MS);
      api.updateObject(entry.id, changes, 'UPDATE_AD');
      ctx.result.updated.ad++;
      ctx.result.changes.push(SyncEngine.describe(entry));
    }
    return true;
  },

  assertOk(entry) {
    if (entry.problems.length) {
      throw new LocalValidationError(`Cannot update ${SyncEngine.label(entry.kind)} "${entry.name}": ${entry.problems.join(' | ')}`,
        'UPDATE_' + entry.kind.toUpperCase(), SyncEngine.SUGGESTION);
    }
  },

  /* ------------------------------ helpers -------------------------------- */

  entry(kind, id, name) { return { kind, id: String(id), name, changes: {}, labels: [], problems: [], newCreative: false }; },

  readable(l) { return l && !l.error && ['DELETED', 'ARCHIVED'].indexOf(l.effective_status) < 0 ? l : null; },

  cmp(e, field, label, from, to) {
    if (Util.str(from) !== Util.str(to)) SyncEngine.set(e, field, label, from, to);
  },

  set(e, field, label, from, to, value) {
    e.changes[field] = value !== undefined ? value : to;
    e.labels.push(`${label} ${Util.str(from) || '—'} → ${Util.str(to)}`);
  },

  /** Budget amount changes are allowed; switching the budget type is not. */
  budget(e, live, want, currency, what) {
    const wType = want.daily_budget !== undefined ? 'daily_budget' : want.lifetime_budget !== undefined ? 'lifetime_budget' : null;
    const lType = Number(live.daily_budget) > 0 ? 'daily_budget' : Number(live.lifetime_budget) > 0 ? 'lifetime_budget' : null;
    const name = t => (t === 'daily_budget' ? 'daily' : t === 'lifetime_budget' ? 'lifetime' : (what === 'campaign' ? 'ad set budgets' : 'campaign budget'));
    if (wType !== lType) {
      e.problems.push(`the ${what} budget type is ${name(lType)} in Meta and ${name(wType)} in the sheet — the budget type cannot be switched after launch`);
      return;
    }
    if (wType && Number(want[wType]) !== Number(live[wType])) {
      SyncEngine.set(e, wType, `${name(wType)} budget`, SyncEngine.money(live[wType], currency), SyncEngine.money(want[wType], currency), want[wType]);
    }
  },

  money(minor, currency) {
    if (minor === undefined || minor === null || minor === '') return '';
    return (Number(minor) / Util.currencyOffset(currency)).toLocaleString('en-US') + ' ' + (currency || '');
  },

  parseTime(s) {
    if (!s) return null;
    const t = Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return isNaN(t) ? null : t;
  },

  sameTime(a, b) {
    const x = SyncEngine.parseTime(a), y = SyncEngine.parseTime(b);
    return x !== null && y !== null && Math.abs(x - y) < 60000;
  },

  shortTime(s) { return s ? String(s).replace('T', ' ').slice(0, 16) : ''; },

  /** Order-insensitive fingerprint of the targeting fields the sheet controls. */
  targetingKey(t) {
    const x = t || {};
    const g = x.geo_locations || {};
    const keys = list => (list || []).map(o => String(o && o.key !== undefined ? o.key : o)).sort();
    const sorted = list => (list || []).map(String).sort();
    const interests = [];
    (x.flexible_spec || []).forEach(f => (f.interests || []).forEach(i => interests.push(String(i.id))));
    (x.interests || []).forEach(i => interests.push(String(i.id)));
    let genders = sorted(x.genders);
    if (genders.join(',') === '1,2') genders = [];
    return JSON.stringify({
      countries: sorted(g.countries), regions: keys(g.regions), cities: keys(g.cities), zips: keys(g.zips),
      medium_geo_areas: keys(g.medium_geo_areas), subcities: keys(g.subcities), neighborhoods: keys(g.neighborhoods),
      age_min: Number(x.age_min || 18), age_max: Number(x.age_max || 65), genders,
      interests: Util.unique(interests).sort(),
      publisher_platforms: sorted(x.publisher_platforms), facebook_positions: sorted(x.facebook_positions),
      instagram_positions: sorted(x.instagram_positions), audience_network_positions: sorted(x.audience_network_positions),
      messenger_positions: sorted(x.messenger_positions),
      advantage_audience: Number((x.targeting_automation || {}).advantage_audience || 0)
    });
  },

  /** What differs between the creative the sheet describes and the live one. */
  creativeDiff(want, live) {
    const out = [];
    const W = want.link_data || want.video_data || {};
    const L = live.link_data || live.video_data || {};
    const s = v => Util.str(v);
    if (Boolean(want.link_data) !== Boolean(live.link_data)) return ['creative type'];
    if (s(want.page_id) !== s(live.page_id)) out.push('Page');
    const liveIg = live.instagram_user_id || live.instagram_actor_id;
    if (liveIg && s(want[META.INSTAGRAM_IDENTITY_FIELD]) !== s(liveIg)) out.push('Instagram account');
    if (s(W.message) !== s(L.message)) out.push('primary text');
    if (want.link_data) {
      if (s(W.name) !== s(L.name)) out.push('headline');
      if (s(W.description) !== s(L.description)) out.push('description');
      if (s(W.link) !== s(L.link)) out.push('landing page');
      if (s(W.image_hash) !== s(L.image_hash)) out.push('image');
    } else {
      if (s(W.title) !== s(L.title)) out.push('headline');
      if (s(W.link_description) !== s(L.link_description)) out.push('description');
      if (s(W.video_id) !== s(L.video_id)) out.push('video');
    }
    const wc = W.call_to_action || {}, lc = L.call_to_action || {};
    if (s(wc.type) !== s(lc.type)) out.push('call to action');
    const wl = wc.value && wc.value.link, ll = lc.value && lc.value.link;
    if (ll !== undefined && s(wl) !== s(ll) && out.indexOf('landing page') < 0) out.push('landing page');
    return out;
  },

  record(out, bucket, e) {
    const touched = Object.keys(e.changes).length || e.newCreative || e.problems.length;
    if (!touched) return;
    out[bucket][e.id] = e;
    if (e.problems.length) out.problems.push(`${SyncEngine.title(e)}: ${e.problems.join('; ')}`);
    else {
      out.count++;
      out.lines.push(SyncEngine.describe(e));
      if (e.changes.status === 'ACTIVE') out.active.push(`${SyncEngine.title(e)} (PAUSED → ACTIVE)`);
    }
  },

  label(kind) { return kind === 'adset' ? 'ad set' : kind; },
  title(e) { const k = SyncEngine.label(e.kind); return `${k.charAt(0).toUpperCase() + k.slice(1)} "${e.name}"`; },
  describe(e) { return `${SyncEngine.title(e)}: ${e.labels.join('; ')}`; },

  /** Short, stable hash used to key a new creative version in the registry. */
  fingerprint(obj) {
    const s = JSON.stringify(obj);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }
};
