/**
 * Validation.gs
 * ---------------------------------------------------------------------------
 * Validates every row before any API request is made. All problems are
 * collected (the validator never stops at the first error) and reported per
 * row, including group-level problems such as two rows of the same campaign
 * disagreeing on the objective.
 *
 * Pure logic: unit-tested in tests/validation.test.js.
 */

const Validator = {
  /**
   * @param {Array} rows all non-empty rows of the Campaigns sheet
   * @param {{defaults:Object, now:Date}} ctx
   * @return {{byRow:Object<number,{errors:string[],warnings:string[]}>, summary:Object}}
   */
  validate(rows, ctx) {
    const context = ctx || {};
    const now = context.now || new Date();
    const byRow = {};
    const effByRow = {};
    rows.forEach(r => {
      byRow[r.rowIndex] = { errors: [], warnings: [] };
      effByRow[r.rowIndex] = RowModel.effective(r, context.defaults);
    });

    rows.forEach(r => Validator.validateRow(effByRow[r.rowIndex], byRow[r.rowIndex], now));
    Validator.validateGroups(rows, effByRow, byRow);

    const summary = Validator.summarize(rows, byRow);
    return { byRow, effByRow, summary };
  },

  /** Field-level checks for one row (effective values). */
  validateRow(v, out, now) {
    const err = m => out.errors.push(m);
    const warn = m => out.warnings.push(m);
    const has = k => !Util.isBlank(v[k]);
    const inList = (k, list) => list.indexOf(v[k]) >= 0;
    const num = k => Util.toNumber(v[k]);

    // ---------------- Campaign ----------------
    if (!has('campaign_name')) err('Campaign Name is required.');
    if (!has('objective')) err('Campaign Objective is required.');
    else if (!inList('objective', ENUMS.OBJECTIVES)) err(`Campaign Objective "${v.objective}" is not supported. Use one of: ${ENUMS.OBJECTIVES.join(', ')}.`);
    else if (OBJECTIVE_RULES[v.objective].unsupported) err(OBJECTIVE_RULES[v.objective].unsupported);

    const specialCats = Validator.specialCategories(v);
    specialCats.forEach(c => { if (ENUMS.SPECIAL_AD_CATEGORIES.indexOf(c) < 0) err(`Special Ad Category "${c}" is not valid.`); });
    const isSpecial = specialCats.length > 0;
    if (isSpecial) {
      const countries = Util.splitComma(v.special_ad_country);
      if (!countries.length) err('Special Ad Country is required when a Special Ad Category is set (e.g. IN).');
      countries.forEach(c => { if (!/^[A-Za-z]{2}$/.test(c)) err(`Special Ad Country "${c}" must be a 2-letter country code.`); });
    }
    if (!inList('buying_type', ENUMS.BUYING_TYPES)) err(`Buying Type "${v.buying_type}" is not supported (use AUCTION).`);
    if (!inList('campaign_status', ENUMS.OBJECT_STATUSES)) err(`Campaign Status "${v.campaign_status}" must be PAUSED or ACTIVE.`);

    const cbo = v.campaign_budget_type;
    if (!inList('campaign_budget_type', ENUMS.CAMPAIGN_BUDGET_TYPES)) err(`Campaign Budget Type "${cbo}" must be NONE, DAILY or LIFETIME.`);
    Validator.checkBudgetPair(v, cbo, 'campaign_daily_budget', 'campaign_lifetime_budget', 'Campaign', err);

    if (!inList('bid_strategy', ENUMS.BID_STRATEGIES)) err(`Bid Strategy "${v.bid_strategy}" is not supported.`);

    // ---------------- Ad set ----------------
    if (!has('adset_name')) err('Ad Set Name is required.');
    if (!inList('adset_status', ENUMS.OBJECT_STATUSES)) err(`Ad Set Status "${v.adset_status}" must be PAUSED or ACTIVE.`);

    const usesCbo = cbo === 'DAILY' || cbo === 'LIFETIME';
    if (usesCbo) {
      if (has('adset_budget_type') || has('adset_daily_budget') || has('adset_lifetime_budget')) {
        err('The campaign uses a campaign budget (Campaign Budget Type = ' + cbo + '); leave Ad Set Budget Type / Daily / Lifetime budget blank.');
      }
    } else if (cbo === 'NONE') {
      if (!has('adset_budget_type')) err('Ad Set Budget Type is required (DAILY or LIFETIME) because the campaign has no campaign budget.');
      else if (!inList('adset_budget_type', ENUMS.ADSET_BUDGET_TYPES)) err(`Ad Set Budget Type "${v.adset_budget_type}" must be DAILY or LIFETIME.`);
      else Validator.checkBudgetPair(v, v.adset_budget_type, 'adset_daily_budget', 'adset_lifetime_budget', 'Ad Set', err);
    }

    const bid = num('bid_amount');
    if (BID_AMOUNT_STRATEGIES.indexOf(v.bid_strategy) >= 0) {
      if (bid === null) err(`Bid Amount is required for ${v.bid_strategy}.`);
      else if (!(bid > 0)) err('Bid Amount must be a number greater than zero.');
    } else if (bid !== null) {
      warn('Bid Amount is ignored with LOWEST_COST_WITHOUT_CAP.');
    }

    const objectiveRule = OBJECTIVE_RULES[v.objective];
    if (!has('optimization_goal')) err('Optimization Goal is required.');
    else if (!inList('optimization_goal', ENUMS.OPTIMIZATION_GOALS)) err(`Optimization Goal "${v.optimization_goal}" is not supported.`);
    else if (objectiveRule && !objectiveRule.unsupported && objectiveRule.goals.indexOf(v.optimization_goal) < 0) {
      err(`Optimization Goal ${v.optimization_goal} is not compatible with ${v.objective}. Use one of: ${objectiveRule.goals.join(', ')}.`);
    }
    if (!inList('billing_event', ENUMS.BILLING_EVENTS)) err(`Billing Event "${v.billing_event}" is not supported.`);
    else {
      const allowed = BILLING_RULES[v.billing_event];
      if (allowed && has('optimization_goal') && allowed.indexOf(v.optimization_goal) < 0) {
        err(`Billing Event ${v.billing_event} can only be used with Optimization Goal ${allowed.join(' / ')}. Use IMPRESSIONS.`);
      }
    }
    if (PIXEL_GOALS.indexOf(v.optimization_goal) >= 0) {
      if (!has('pixel_id')) err(`Pixel ID is required for ${v.optimization_goal} (or set a default Pixel ID in Configure API Credentials).`);
      if (!has('conversion_event')) err(`Conversion Event is required for ${v.optimization_goal}.`);
    }
    if (has('pixel_id') && !Util.isNumericId(v.pixel_id)) err('Pixel ID must be numeric.');
    if (has('conversion_event') && !inList('conversion_event', ENUMS.CONVERSION_EVENTS)) err(`Conversion Event "${v.conversion_event}" is not supported.`);

    Validator.checkDates(v, cbo, now, err, warn);

    const ageMin = num('age_min');
    const ageMax = num('age_max');
    if (ageMin === null || isNaN(ageMin) || ageMin % 1 !== 0 || ageMin < 13 || ageMin > 65) err('Age Min must be a whole number between 13 and 65.');
    if (ageMax === null || isNaN(ageMax) || ageMax % 1 !== 0 || ageMax < 13 || ageMax > 65) err('Age Max must be a whole number between 13 and 65.');
    if (ageMin !== null && ageMax !== null && !isNaN(ageMin) && !isNaN(ageMax) && ageMin > ageMax) err('Age Min cannot be greater than Age Max.');
    if (!inList('gender', ENUMS.GENDERS)) err(`Gender "${v.gender}" must be ALL, MALE or FEMALE.`);
    if (isSpecial) {
      if (ageMin !== 18 || ageMax !== 65) err('Special Ad Category campaigns must target ages 18–65.');
      if (v.gender !== 'ALL') err('Special Ad Category campaigns cannot target by gender (use ALL).');
    }

    const locations = Util.splitList(v.locations);
    if (!locations.length) err('Locations is required (e.g. IN or city:Mumbai, IN).');
    locations.forEach(l => { const p = Targeting.parseLocation(l); if (p.error) err(p.error); });
    Util.splitList(v.interests).forEach(i => { const p = Targeting.parseInterest(i); if (p.error) err(p.error); });
    if (v.interest_groups) {
      v.interest_groups.empty.forEach(g => err(`Interest group "${g}" has no interests on the "Interest Groups" sheet.`));
      v.interest_groups.literal.forEach(l => warn(`"${l}" is not a group on the "Interest Groups" sheet; it is searched as an interest name.`));
    }
    Targeting.parsePlacements(v.placements).errors.forEach(err);
    if (!inList('advantage_audience', ENUMS.ADVANTAGE_AUDIENCE)) err('Advantage+ Audience must be OFF or ON.');

    // ---------------- Ad ----------------
    if (!has('ad_name')) err('Ad Name is required.');
    if (!inList('ad_status', ENUMS.OBJECT_STATUSES)) err(`Ad Status "${v.ad_status}" must be PAUSED or ACTIVE.`);
    if (!has('creative_type')) err('Creative Type is required (IMAGE or VIDEO).');
    else if (!inList('creative_type', ENUMS.CREATIVE_TYPES)) err(`Creative Type "${v.creative_type}" must be IMAGE or VIDEO.`);
    else if (v.creative_type === 'IMAGE') {
      if (!has('image_url') && !has('media_id')) err('Image URL is required for IMAGE ads.');
      else if (has('image_url') && !Util.isValidUrl(v.image_url)) err('Image URL is not a valid http(s) URL.');
      if (has('video_url')) warn('Video URL is ignored for IMAGE ads.');
    } else if (v.creative_type === 'VIDEO') {
      if (!has('video_url') && !has('media_id')) err('Video URL is required for VIDEO ads.');
      else if (has('video_url') && !Util.isValidUrl(v.video_url)) err('Video URL is not a valid http(s) URL.');
      if (has('video_thumbnail_url') && !Util.isValidUrl(v.video_thumbnail_url)) err('Video Thumbnail URL is not a valid http(s) URL.');
      if (has('image_url')) warn('Image URL is ignored for VIDEO ads (use Video Thumbnail URL).');
    }
    if (!has('primary_text')) err('Primary Text is required.');
    else if (Util.str(v.primary_text).length > 2200) err('Primary Text is longer than 2,200 characters.');
    else if (Util.str(v.primary_text).length > 125) warn('Primary Text over 125 characters is truncated in most placements.');
    if (!has('headline')) err('Headline is required.');
    else if (Util.str(v.headline).length > 255) err('Headline is longer than 255 characters.');
    else if (Util.str(v.headline).length > 40) warn('Headlines over 40 characters may be truncated.');
    if (!has('cta_type')) err('CTA Type is required.');
    else if (!inList('cta_type', ENUMS.CTA_TYPES)) err(`CTA Type "${v.cta_type}" is not supported.`);
    if (!has('landing_page_url')) err('Landing Page URL is required.');
    else if (!Util.isValidUrl(v.landing_page_url)) err('Landing Page URL must be a valid http(s) URL (e.g. https://example.com/product).');
    if (!has('page_id')) err('Page ID is required (or set a default Page ID in Configure API Credentials).');
    else if (!Util.isNumericId(v.page_id)) err('Page ID must be the numeric Facebook Page ID.');
    if (has('instagram_account_id') && !Util.isNumericId(v.instagram_account_id)) err('Instagram Account ID must be numeric.');

    // ---------------- Status combinations ----------------
    if (v.ad_status === 'ACTIVE' && (v.adset_status === 'PAUSED' || v.campaign_status === 'PAUSED')) {
      warn('Ad is ACTIVE but its campaign or ad set is PAUSED, so it will not deliver until the parents are activated.');
    }

    // ---------------- System columns ----------------
    ['campaign_id', 'adset_id', 'creative_id', 'ad_id'].forEach(k => {
      if (has(k) && !Util.isNumericId(v[k])) err(`${Validator.header(k)} "${v[k]}" is not a valid Meta ID. Clear it or paste the correct ID.`);
    });
  },

  /** Budget type + daily/lifetime pair checks shared by campaign and ad set levels. */
  checkBudgetPair(v, type, dailyKey, lifetimeKey, label, err) {
    const daily = Util.toNumber(v[dailyKey]);
    const lifetime = Util.toNumber(v[lifetimeKey]);
    if (type === 'DAILY') {
      if (daily === null) err(`${label} Daily Budget is required when ${label} Budget Type is DAILY.`);
      else if (!(daily > 0)) err(`${label} Daily Budget must be a number greater than zero.`);
      if (lifetime !== null) err(`${label} Lifetime Budget must be blank when ${label} Budget Type is DAILY.`);
    } else if (type === 'LIFETIME') {
      if (lifetime === null) err(`${label} Lifetime Budget is required when ${label} Budget Type is LIFETIME.`);
      else if (!(lifetime > 0)) err(`${label} Lifetime Budget must be a number greater than zero.`);
      if (daily !== null) err(`${label} Daily Budget must be blank when ${label} Budget Type is LIFETIME.`);
    } else if (type === 'NONE') {
      if (daily !== null || lifetime !== null) err(`${label} budgets must be blank when Campaign Budget Type is NONE (set budgets on the ad set).`);
    }
  },

  checkDates(v, cbo, now, err, warn) {
    const start = Util.parseDate(v.start_date);
    const end = Util.parseDate(v.end_date);
    if (start === undefined) err('Start Date is not a valid date (use the date picker or YYYY-MM-DD).');
    if (end === undefined) err('End Date is not a valid date (use the date picker or YYYY-MM-DD).');
    const lifetime = cbo === 'LIFETIME' || (cbo === 'NONE' && v.adset_budget_type === 'LIFETIME');
    if (lifetime && !end) err('End Date is required for lifetime budgets.');
    if (start && start.date.getTime() < now.getTime()) {
      warn('Start Date is in the past; the ad set will be scheduled to start immediately.');
    }
    if (end) {
      const endTime = end.hasTime ? end.date : Util.endOfDay(end.date);
      if (endTime.getTime() <= now.getTime()) err('End Date must be in the future.');
      if (start && endTime.getTime() <= start.date.getTime()) err('End Date must be later than Start Date.');
      const effectiveStart = start && start.date.getTime() > now.getTime() ? start.date : now;
      if (lifetime && endTime.getTime() - effectiveStart.getTime() < 24 * 3600 * 1000) {
        err('Lifetime budget ad sets must run for at least 24 hours.');
      }
    }
  },

  specialCategories(v) {
    return Util.splitComma(v.special_ad_categories).map(s => s.toUpperCase()).filter(s => s && s !== 'NONE');
  },

  /**
   * Group-level checks: consistent campaign / ad set definitions, consistent
   * Meta IDs, unique ad names inside an ad set, unique Ad IDs and request IDs.
   */
  validateGroups(rows, effByRow, byRow) {
    const g = RowModel.group(rows.filter(r => !Util.isBlank(r.values.campaign_name)));
    const addAll = (groupRows, msg) => groupRows.forEach(r => byRow[r.rowIndex].errors.push(msg));

    g.campaigns.forEach(camp => {
      const conflicts = Validator.conflicts(camp.rows, effByRow, CAMPAIGN_FIELDS);
      conflicts.forEach(c => addAll(camp.rows,
        `Campaign "${camp.name}" has different ${c.header} values in rows ${c.rows.join(', ')} — all rows of a campaign must match.`));
      const ids = Validator.distinctIds(camp.rows, 'campaign_id');
      if (ids.length > 1) addAll(camp.rows, `Campaign "${camp.name}" rows reference different Campaign IDs (${ids.join(', ')}).`);

      camp.adsets.forEach(adset => {
        const ac = Validator.conflicts(adset.rows, effByRow, ADSET_FIELDS);
        ac.forEach(c => addAll(adset.rows,
          `Ad set "${adset.name}" has different ${c.header} values in rows ${c.rows.join(', ')} — all rows of an ad set must match.`));
        const aids = Validator.distinctIds(adset.rows, 'adset_id');
        if (aids.length > 1) addAll(adset.rows, `Ad set "${adset.name}" rows reference different Ad Set IDs (${aids.join(', ')}).`);

        const seen = {};
        adset.rows.forEach(r => {
          const n = Util.normKey(r.values.ad_name);
          if (!n) return;
          if (seen[n]) {
            byRow[r.rowIndex].errors.push(`Duplicate Ad Name "${Util.str(r.values.ad_name)}" in ad set "${adset.name}" (also row ${seen[n]}).`);
          } else seen[n] = r.rowIndex;
        });
      });
    });

    // The same ad set name under two different campaigns is fine; the same
    // Ad Set ID under two campaigns is not.
    const adsetIdOwner = {};
    rows.forEach(r => {
      const id = Util.str(r.values.adset_id);
      if (!id) return;
      const ck = RowModel.campaignKey(r.values);
      if (adsetIdOwner[id] && adsetIdOwner[id] !== ck) byRow[r.rowIndex].errors.push(`Ad Set ID ${id} is used by rows of different campaigns.`);
      else adsetIdOwner[id] = ck;
    });

    const uniqueCheck = (key, label) => {
      const seen = {};
      rows.forEach(r => {
        const id = Util.str(r.values[key]);
        if (!id) return;
        if (seen[id]) byRow[r.rowIndex].errors.push(`${label} ${id} is also used in row ${seen[id]}. Each row must have its own ${label} (did you copy a launched row? clear the copied IDs).`);
        else seen[id] = r.rowIndex;
      });
    };
    uniqueCheck('ad_id', 'Ad ID');
    uniqueCheck('creative_id', 'Creative ID');
    uniqueCheck('request_id', 'Launch Request ID');
  },

  /** Fields whose (effective) values differ across rows. */
  conflicts(groupRows, effByRow, fields) {
    if (groupRows.length < 2) return [];
    const out = [];
    fields.forEach(f => {
      const values = {};
      groupRows.forEach(r => {
        const val = Validator.comparable(effByRow[r.rowIndex][f]);
        (values[val] = values[val] || []).push(r.rowIndex);
      });
      if (Object.keys(values).length > 1) {
        out.push({ field: f, header: Validator.header(f), rows: groupRows.map(r => r.rowIndex) });
      }
    });
    return out;
  },

  comparable(v) {
    if (v instanceof Date) return 'D' + v.getTime();
    if (typeof v === 'number') return 'N' + v;
    const s = Util.str(v);
    const n = Util.toNumber(s);
    if (n !== null && !isNaN(n)) return 'N' + n;
    const d = Util.parseDate(s);
    if (d) return 'D' + d.date.getTime();
    return 'S' + s;
  },

  distinctIds(groupRows, key) {
    return Util.unique(groupRows.map(r => Util.str(r.values[key])).filter(Boolean));
  },

  header(key) {
    const c = COLUMNS.find(col => col.key === key);
    return c ? c.header : key;
  },

  summarize(rows, byRow) {
    const counts = RowModel.counts(rows);
    let ready = 0, invalid = 0, launched = 0, warnings = 0;
    rows.forEach(r => {
      const res = byRow[r.rowIndex];
      if (res.warnings.length) warnings++;
      if (res.errors.length) invalid++;
      else if (!Util.isBlank(r.values.ad_id)) launched++;
      else ready++;
    });
    return Object.assign(counts, { ready, invalid, launched, warnings });
  }
};
