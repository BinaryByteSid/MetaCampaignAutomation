/**
 * MetaErrors.gs
 * ---------------------------------------------------------------------------
 * Error types and the classification of Meta Graph API errors into
 * transient (safe to retry) vs permanent, with a suggested fix for the user.
 *
 * Reference: https://developers.facebook.com/docs/marketing-api/error-reference
 */

/** Error returned by Meta (HTTP response with an "error" object). */
class MetaApiError extends Error {
  constructor(info) {
    super(info.message || 'Meta API error');
    this.name = 'MetaApiError';
    this.code = info.code;
    this.subcode = info.subcode;
    this.type = info.type;
    this.userTitle = info.userTitle;
    this.userMsg = info.userMsg;
    this.fbtrace = info.fbtrace;
    this.httpStatus = info.httpStatus;
    this.operation = info.operation;
    this.raw = info.raw;
    const c = MetaErrors.classify(info);
    this.transient = c.transient;
    this.category = c.category;
    this.suggestion = c.suggestion;
    this.uncertain = false;
  }
}

/**
 * The request may or may not have been executed by Meta (network failure,
 * timeout, unreadable response). Create calls that end like this must be
 * reconciled, never blindly retried.
 */
class UncertainResultError extends Error {
  constructor(message, operation) {
    super(message);
    this.name = 'UncertainResultError';
    this.operation = operation;
    this.uncertain = true;
    this.transient = false;
    this.category = 'UNCERTAIN';
    this.suggestion = 'The request reached Meta but the result is unknown. The script looked for the object by name; if the row is NEEDS REVIEW, check Ads Manager and paste the ID into the row (or delete the object) before launching again.';
  }
}

/** Local validation / configuration problem (no API call was made or allowed). */
class LocalValidationError extends Error {
  constructor(message, operation, suggestion) {
    super(message);
    this.name = 'LocalValidationError';
    this.operation = operation || 'VALIDATION';
    this.transient = false;
    this.uncertain = false;
    this.category = 'VALIDATION';
    this.suggestion = suggestion || 'Fix the highlighted fields in the row and run Validate again.';
  }
}

/** Thrown when the run is about to exceed the Apps Script time limit. */
class TimeBudgetExceeded extends Error {
  constructor() {
    super('Execution time budget reached; remaining work will resume automatically.');
    this.name = 'TimeBudgetExceeded';
  }
}

const MetaErrors = {
  RATE_LIMIT_CODES: [4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014],
  TRANSIENT_CODES: [1, 2, 341],
  AUTH_CODES: [102, 190],

  /**
   * @param {{code:number, subcode:number, message:string, userMsg:string, httpStatus:number}} e
   * @return {{transient:boolean, category:string, suggestion:string}}
   */
  classify(e) {
    const code = Number(e.code);
    const sub = Number(e.subcode);
    const msg = `${e.message || ''} ${e.userMsg || ''}`;

    if (MetaErrors.RATE_LIMIT_CODES.indexOf(code) >= 0) {
      return { transient: true, category: 'RATE_LIMIT',
        suggestion: 'Meta rate limit reached. The script backs off automatically; if it persists wait 5–15 minutes and launch again (already-created objects are reused).' };
    }
    if (MetaErrors.TRANSIENT_CODES.indexOf(code) >= 0 || (e.httpStatus >= 500 && !code)) {
      return { transient: true, category: 'TRANSIENT', suggestion: 'Temporary Meta error. Launch again; existing IDs prevent duplicates.' };
    }
    if (MetaErrors.AUTH_CODES.indexOf(code) >= 0) {
      const expired = sub === 463 || /expired/i.test(msg);
      return { transient: false, category: 'AUTH',
        suggestion: (expired ? 'The access token has expired. ' : 'The access token is invalid or was revoked. ') +
          'Generate a new token (a System User token from Business Settings does not expire) and save it with 🚀 menu → Configure API Credentials.' };
    }
    if (code === 10 || (code >= 200 && code <= 299)) {
      return { transient: false, category: 'PERMISSION',
        suggestion: 'Permission denied. Make sure the token has ads_management (plus pages_read_engagement / pages_manage_ads for the Page), and that the token\'s user or system user has Advertiser/Admin access to the ad account, the Page and the Pixel.' };
    }
    if (code === 2635) {
      return { transient: false, category: 'API_VERSION', suggestion: 'This Marketing API version is deprecated. Set a newer version in Configure API Credentials (see Meta\'s versioning page).' };
    }
    if (code === 368) {
      return { transient: false, category: 'POLICY', suggestion: 'Meta blocked the action for policy reasons. Review the ad content / account quality in Business Support Home.' };
    }
    if (sub === 1885183 || /development mode/i.test(msg)) {
      return { transient: false, category: 'APP_MODE', suggestion: 'Your Meta app is in Development mode. Switch it to Live (App Dashboard → App Mode) so ad creatives can be created.' };
    }
    if (/payment method|funding source/i.test(msg)) {
      return { transient: false, category: 'BILLING', suggestion: 'Add a valid payment method to the ad account (Billing & payments) and launch again.' };
    }
    if (/budget/i.test(msg) && /(too low|minimum|at least)/i.test(msg)) {
      return { transient: false, category: 'BUDGET', suggestion: 'Budget is below Meta\'s minimum for this currency / optimization goal. Increase it (see the amount in the message).' };
    }
    if (code === 803 || /unknown path components|does not exist|cannot be loaded/i.test(msg)) {
      return { transient: false, category: 'NOT_FOUND', suggestion: 'An ID does not exist or is not accessible with this token (ad account, Page, Pixel, campaign or ad set). Check the IDs and asset access.' };
    }
    if (code === 100) {
      return { transient: false, category: 'INVALID_PARAMETER', suggestion: 'Meta rejected a field value. Read the error message, fix the column it refers to, and launch again.' };
    }
    return { transient: false, category: 'API_ERROR', suggestion: 'See the error message. Fix the input or account setup and launch again; created objects are not recreated.' };
  },

  /**
   * Builds a MetaApiError from an HTTP response.
   * @return {MetaApiError|null} null when the body has no Graph "error" object
   */
  fromResponse(httpStatus, bodyText, operation) {
    let body = null;
    try { body = JSON.parse(bodyText); } catch (e) { return null; }
    if (!body || !body.error) return null;
    const e = body.error;
    return new MetaApiError({
      message: e.error_user_msg ? `${e.message} — ${e.error_user_title ? e.error_user_title + ': ' : ''}${e.error_user_msg}` : e.message,
      code: e.code, subcode: e.error_subcode, type: e.type,
      userTitle: e.error_user_title, userMsg: e.error_user_msg, fbtrace: e.fbtrace_id,
      httpStatus, operation, raw: bodyText
    });
  },

  /** One-line summary for the row's "Error Log" cell. */
  describe(err) {
    if (!err) return '';
    const code = err.code ? ` [#${err.code}${err.subcode ? '/' + err.subcode : ''}]` : '';
    const op = err.operation ? `${err.operation}: ` : '';
    return `${op}${err.message}${code}`;
  }
};
