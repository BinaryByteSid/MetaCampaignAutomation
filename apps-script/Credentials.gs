/**
 * Credentials.gs
 * ---------------------------------------------------------------------------
 * Secure configuration storage.
 *
 *   UserProperties (private to the Google user running the script):
 *     META_ACCESS_TOKEN, META_APP_SECRET
 *   DocumentProperties (shared by editors of this spreadsheet, not secret):
 *     META_AD_ACCOUNT_ID, META_APP_ID, META_API_VERSION, DEFAULT_PAGE_ID,
 *     DEFAULT_INSTAGRAM_ACCOUNT_ID, DEFAULT_PIXEL_ID, STRICT_INTEREST_MATCH
 *
 * The token is never returned to the browser, written to a cell, or logged.
 */

const Credentials = {
  getConfig() {
    const user = PropertiesService.getUserProperties();
    const doc = PropertiesService.getDocumentProperties();
    return {
      token: user.getProperty(PROP.TOKEN) || '',
      appSecret: user.getProperty(PROP.APP_SECRET) || '',
      adAccountId: doc.getProperty(PROP.AD_ACCOUNT) || '',
      appId: doc.getProperty(PROP.APP_ID) || '',
      version: doc.getProperty(PROP.API_VERSION) || META.DEFAULT_API_VERSION,
      defaultPageId: doc.getProperty(PROP.DEFAULT_PAGE_ID) || '',
      defaultInstagramId: doc.getProperty(PROP.DEFAULT_IG_ID) || '',
      defaultPixelId: doc.getProperty(PROP.DEFAULT_PIXEL_ID) || '',
      strictInterests: doc.getProperty(PROP.STRICT_INTERESTS) === 'true'
    };
  },

  /** Defaults used by RowModel.effective(). */
  defaults(cfg) {
    const c = cfg || Credentials.getConfig();
    return { pageId: c.defaultPageId, instagramId: c.defaultInstagramId, pixelId: c.defaultPixelId };
  },

  /** Throws when the token or ad account is missing. */
  requireConfig() {
    const cfg = Credentials.getConfig();
    const missing = [];
    if (!cfg.token) missing.push('access token');
    if (!cfg.adAccountId) missing.push('ad account ID');
    if (missing.length) {
      throw new LocalValidationError(`Missing ${missing.join(' and ')}.`, 'CONFIG', 'Open 🚀 Meta Campaign Automation → Configure API Credentials and save them.');
    }
    return cfg;
  },

  client(cfg) {
    return MetaApi.create({ token: cfg.token, adAccountId: cfg.adAccountId, version: cfg.version, appSecret: cfg.appSecret });
  },

  secrets(cfg) {
    const c = cfg || Credentials.getConfig();
    return [c.token, c.appSecret];
  },

  /** Safe status for the dialog (no secrets). */
  status() {
    const c = Credentials.getConfig();
    return {
      hasToken: Boolean(c.token), hasAppSecret: Boolean(c.appSecret),
      adAccountId: c.adAccountId, appId: c.appId, version: c.version, defaultVersion: META.DEFAULT_API_VERSION,
      defaultPageId: c.defaultPageId, defaultInstagramId: c.defaultInstagramId, defaultPixelId: c.defaultPixelId,
      strictInterests: c.strictInterests
    };
  },

  /**
   * Saves the dialog form. Blank secret fields keep the stored value unless
   * the matching "clear" box is ticked.
   * @return {{ok:boolean, errors?:string[], status?:Object}}
   */
  save(form) {
    const f = form || {};
    const errors = [];
    const token = Util.str(f.token);
    const appSecret = Util.str(f.appSecret);
    const account = Util.str(f.adAccountId).replace(/^act_/i, '');
    const version = Util.str(f.version) || META.DEFAULT_API_VERSION;
    const ids = { defaultPageId: Util.str(f.defaultPageId), defaultInstagramId: Util.str(f.defaultInstagramId), defaultPixelId: Util.str(f.defaultPixelId), appId: Util.str(f.appId) };

    if (token && (token.length < 20 || /\s/.test(token))) errors.push('The access token looks invalid (too short or contains spaces).');
    if (!account || !/^\d{5,25}$/.test(account)) errors.push('Ad Account ID must be numeric (e.g. 1234567890 or act_1234567890).');
    if (!/^v\d{1,2}\.0$/.test(version)) errors.push('API version must look like v27.0');
    Object.keys(ids).forEach(k => { if (ids[k] && !Util.isNumericId(ids[k])) errors.push(`${k} must be numeric.`); });
    if (errors.length) return { ok: false, errors };

    const user = PropertiesService.getUserProperties();
    const doc = PropertiesService.getDocumentProperties();
    if (f.clearToken) user.deleteProperty(PROP.TOKEN);
    else if (token) user.setProperty(PROP.TOKEN, token);
    if (f.clearAppSecret) user.deleteProperty(PROP.APP_SECRET);
    else if (appSecret) user.setProperty(PROP.APP_SECRET, appSecret);

    doc.setProperties({
      [PROP.AD_ACCOUNT]: account,
      [PROP.API_VERSION]: version,
      [PROP.APP_ID]: ids.appId,
      [PROP.DEFAULT_PAGE_ID]: ids.defaultPageId,
      [PROP.DEFAULT_IG_ID]: ids.defaultInstagramId,
      [PROP.DEFAULT_PIXEL_ID]: ids.defaultPixelId,
      [PROP.STRICT_INTERESTS]: f.strictInterests ? 'true' : 'false'
    });
    return { ok: true, status: Credentials.status() };
  },

  /**
   * Checks token, permissions, ad account and default Page.
   * @return {{ok:boolean, lines:string[]}}
   */
  testConnection() {
    const cfg = Credentials.requireConfig();
    const api = Credentials.client(cfg);
    const lines = [];
    let ok = true;
    const secrets = Credentials.secrets(cfg);
    const fail = (label, e) => { ok = false; lines.push(`❌ ${label}: ${Util.redact(e.message, secrets)}${e.suggestion ? '\n   → ' + e.suggestion : ''}`); };

    lines.push(`API version: ${cfg.version}`);
    try {
      const me = api.me();
      lines.push(`✅ Token valid — acting as "${me.name || me.id}" (${me.id})`);
    } catch (e) { fail('Token', e); return { ok, lines }; }

    try {
      const perms = api.permissions();
      const missing = META.REQUIRED_PERMISSIONS.filter(p => perms.indexOf(p) < 0);
      const missingRec = META.RECOMMENDED_PERMISSIONS.filter(p => perms.indexOf(p) < 0);
      if (missing.length) { ok = false; lines.push(`❌ Missing required permission(s): ${missing.join(', ')}`); }
      else lines.push('✅ ads_management granted');
      if (missingRec.length) lines.push(`⚠️ Not granted (may be needed): ${missingRec.join(', ')}`);
    } catch (e) {
      lines.push(`⚠️ Could not list permissions (${Util.redact(e.message, secrets)}). System-user tokens may not expose /me/permissions.`);
    }

    try {
      const acc = api.account();
      const st = ACCOUNT_STATUS[acc.account_status] || acc.account_status;
      if (acc.account_status !== 1) ok = false;
      lines.push(`${acc.account_status === 1 ? '✅' : '❌'} Ad account "${acc.name}" (${acc.id}) — status ${st}, currency ${acc.currency}, time zone ${acc.timezone_name}`);
      if (acc.account_status !== 1) lines.push('   → Only ACTIVE ad accounts can create campaigns. Resolve billing / review issues in Ads Manager.');
    } catch (e) { fail('Ad account', e); }

    if (cfg.defaultPageId) {
      try {
        const page = api.page(cfg.defaultPageId);
        lines.push(`✅ Default Page "${page.name}" (${page.id}) is accessible`);
      } catch (e) { fail('Default Page', e); }
    } else {
      lines.push('ℹ️ No default Page ID set — every row must contain a Page ID.');
    }
    return { ok, lines };
  }
};
