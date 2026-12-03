/**
 * RowModel.gs
 * ---------------------------------------------------------------------------
 * Converts sheet rows into plain objects, applies defaults, and groups rows
 * into the Campaign → Ad Set → Ad hierarchy. Pure logic (unit-tested locally).
 *
 * A "row" object looks like:
 *   { rowIndex: 5, values: { campaign_name: 'X', ... } }
 * rowIndex is the 1-based sheet row number (header is row 1).
 */

const RowModel = {
  /** Builds row objects from a 2-D values array (without the header row). */
  fromValues(values, headerKeys, firstRowIndex) {
    const start = firstRowIndex || 2;
    const rows = [];
    values.forEach((arr, i) => {
      const obj = {};
      headerKeys.forEach((key, c) => { if (key) obj[key] = arr[c]; });
      const row = { rowIndex: start + i, values: obj };
      if (!RowModel.isEmpty(row)) rows.push(row);
    });
    return rows;
  },

  /** A row is empty when none of its input columns has a value. */
  isEmpty(row) {
    return INPUT_FIELDS.every(k => Util.isBlank(row.values[k]));
  },

  /**
   * Returns a copy of the row values with column defaults and configuration
   * defaults (Page ID, Instagram ID, Pixel ID) applied, enums upper-cased and
   * text trimmed. Dates are kept as-is (parsed later by the validator).
   */
  effective(row, defaults) {
    const d = defaults || {};
    const out = {};
    COLUMNS.forEach(col => {
      let v = row.values[col.key];
      if (Util.isBlank(v) && col.def !== undefined) v = col.def;
      if (col.options && !Util.isBlank(v)) v = Util.upper(v);
      else if (col.type === 'text' || col.type === 'id') v = (v instanceof Date) ? v : Util.str(v);
      out[col.key] = v;
    });
    if (Util.isBlank(out.page_id) && d.pageId) out.page_id = Util.str(d.pageId);
    if (Util.isBlank(out.instagram_account_id) && d.instagramId) out.instagram_account_id = Util.str(d.instagramId);
    if (Util.isBlank(out.pixel_id) && d.pixelId && PIXEL_GOALS.indexOf(out.optimization_goal) >= 0) {
      out.pixel_id = Util.str(d.pixelId);
    }
    // Interest groups (umbrella names from the "Interest Groups" sheet) -> their interests.
    if (d.interestGroups && Object.keys(d.interestGroups).length && !Util.isBlank(out.interests)) {
      const x = Targeting.expandInterests(out.interests, d.interestGroups);
      out.interests_input = out.interests;
      out.interests = x.interests;
      out.interest_groups = x;
    }
    return out;
  },

  campaignKey(values) {
    return Util.normKey(values.campaign_name);
  },

  adsetKey(values) {
    return RowModel.campaignKey(values) + ' › ' + Util.normKey(values.adset_name);
  },

  /**
   * Groups rows into campaigns → ad sets → ads, preserving sheet order.
   * @return {{campaigns: Array, campaignByKey: Object, adsetByKey: Object}}
   */
  group(rows) {
    const campaigns = [];
    const campaignByKey = {};
    const adsetByKey = {};
    rows.forEach(row => {
      const ck = RowModel.campaignKey(row.values);
      const ak = RowModel.adsetKey(row.values);
      let camp = campaignByKey[ck];
      if (!camp) {
        camp = { key: ck, name: Util.str(row.values.campaign_name), rows: [], adsets: [] };
        campaignByKey[ck] = camp;
        campaigns.push(camp);
      }
      camp.rows.push(row);
      let adset = adsetByKey[ak];
      if (!adset) {
        adset = { key: ak, name: Util.str(row.values.adset_name), campaignKey: ck, rows: [] };
        adsetByKey[ak] = adset;
        camp.adsets.push(adset);
      }
      adset.rows.push(row);
    });
    return { campaigns, campaignByKey, adsetByKey };
  },

  /** Counts for confirmation dialogs. */
  counts(rows) {
    const g = RowModel.group(rows);
    return {
      campaigns: g.campaigns.length,
      adsets: g.campaigns.reduce((n, c) => n + c.adsets.length, 0),
      ads: rows.length,
      rows: rows.length
    };
  },

  /**
   * Ensures every row has a unique Launch Request ID.
   * - Rows without one get a new UUID.
   * - Rows that share an ID (e.g. a copied row) keep it only on the row that
   *   already owns an Ad ID (or the first row); the others get a new UUID.
   * @return {Array<{rowIndex:number, request_id:string}>} patches to write back
   */
  assignRequestIds(rows, uuidFn) {
    const gen = uuidFn || Util.uuid;
    const patches = [];
    const owners = {};
    // First pass: rows that already have an Ad ID own their request ID.
    rows.forEach(r => {
      const id = Util.str(r.values.request_id);
      if (id && !Util.isBlank(r.values.ad_id) && !owners[id]) owners[id] = r.rowIndex;
    });
    rows.forEach(r => {
      const id = Util.str(r.values.request_id);
      if (!id || (owners[id] && owners[id] !== r.rowIndex)) {
        const fresh = gen();
        r.values.request_id = fresh;
        owners[fresh] = r.rowIndex;
        patches.push({ rowIndex: r.rowIndex, request_id: fresh });
      } else if (!owners[id]) {
        owners[id] = r.rowIndex;
      }
    });
    return patches;
  }
};
