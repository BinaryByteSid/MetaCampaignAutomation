/**
 * Local test harness.
 *
 * Loads every Apps Script source file (apps-script/*.gs) into one Node.js VM
 * context — the same "shared global scope" model Apps Script uses — and
 * exposes the modules to the tests. Apps Script services (SpreadsheetApp,
 * UrlFetchApp, …) are NOT available here; only pure business logic and the
 * dependency-injected LaunchEngine / MetaApi are exercised.
 *
 * The fakes below are TEST DOUBLES for unit tests only. The production code
 * never uses them and never fabricates Meta responses.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'apps-script');
const LOAD_ORDER = [
  'Config.gs', 'Utilities.gs', 'MetaErrors.gs', 'RowModel.gs', 'Targeting.gs', 'Validation.gs',
  'PayloadBuilder.gs', 'MetaApi.gs', 'BatchProcessor.gs', 'Sync.gs', 'StateStore.gs', 'Registry.gs',
  'SheetManager.gs', 'ErrorLogger.gs', 'Dashboard.gs', 'Instructions.gs', 'SampleData.gs',
  'Credentials.gs', 'Menu.gs', 'Code.gs'
];

/**
 * Loads all sources into a fresh VM context.
 * @param {Object} [globals] extra globals, e.g. mocked Apps Script services
 * @return {vm.Context}
 */
function createContext(globals) {
  const all = fs.readdirSync(SRC).filter(f => f.endsWith('.gs'));
  const missing = all.filter(f => LOAD_ORDER.indexOf(f) < 0);
  if (missing.length) throw new Error('Add these files to LOAD_ORDER in tests/harness.js: ' + missing.join(', '));
  const context = vm.createContext(Object.assign({ console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, URL }, globals || {}));
  LOAD_ORDER.forEach(file => {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  });
  return context;
}

function load() {
  const context = createContext();
  return vm.runInContext(`({
    APP, META, LIMITS, SHEETS, STATUS, ENUMS, COLUMNS, CAMPAIGN_FIELDS, ADSET_FIELDS, INPUT_FIELDS, OBJECTIVE_RULES, PLACEMENT_MAP,
    Util, RowModel, Targeting, Validator, Payloads, MetaApi, MetaErrors, LaunchEngine, SyncEngine, StateStore, Registry, SampleData,
    MetaApiError, UncertainResultError, LocalValidationError, NeedsReviewError, TimeBudgetExceeded,
    onOpen: typeof onOpen, onEdit: typeof onEdit, launchAllReady: typeof launchAllReady, continueLaunch: typeof continueLaunch
  })`, context);
}

const G = load();

/* ------------------------------------------------------------------------- */
/* Row helpers                                                                */
/* ------------------------------------------------------------------------- */

const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 11, 3, 10, 0, 0); // fixed "now" for deterministic tests

/** A complete, valid row (traffic campaign, ad set budget, image ad). */
function baseRow(overrides) {
  return Object.assign({
    campaign_name: 'Test Campaign A', objective: 'OUTCOME_TRAFFIC', special_ad_categories: 'NONE', buying_type: 'AUCTION',
    campaign_status: 'PAUSED', campaign_budget_type: 'NONE', bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    adset_name: 'Ad Set 1', adset_status: 'PAUSED', adset_budget_type: 'DAILY', adset_daily_budget: 500,
    optimization_goal: 'LINK_CLICKS', billing_event: 'IMPRESSIONS',
    start_date: new Date(NOW.getTime() + DAY), end_date: new Date(NOW.getTime() + 30 * DAY),
    age_min: 18, age_max: 45, gender: 'ALL', locations: 'IN', interests: '', placements: 'AUTOMATIC', advantage_audience: 'OFF',
    ad_name: 'Ad 1', ad_status: 'PAUSED', creative_type: 'IMAGE', image_url: 'https://cdn.example.com/a.jpg',
    primary_text: 'Primary text', headline: 'Headline', description: 'Description', cta_type: 'SHOP_NOW',
    landing_page_url: 'https://example.com/p', page_id: '1234567890', instagram_account_id: '',
    campaign_id: '', adset_id: '', media_id: '', creative_id: '', ad_id: '', row_status: 'READY TO LAUNCH',
    error_log: '', meta_verification: '', last_updated: '', request_id: ''
  }, overrides || {});
}

let reqCounter = 0;
function makeRows(list) {
  return list.map((values, i) => {
    const v = Object.assign({}, values);
    if (!v.request_id) v.request_id = 'req-' + (++reqCounter);
    return { rowIndex: i + 2, values: v };
  });
}

/** The spec's example: 2 campaigns, 3 ad sets, 5 ads. */
function specExampleRows() {
  return makeRows([
    baseRow({ campaign_name: 'Campaign A', adset_name: 'Ad Set 1', ad_name: 'Ad 1' }),
    baseRow({ campaign_name: 'Campaign A', adset_name: 'Ad Set 1', ad_name: 'Ad 2' }),
    baseRow({ campaign_name: 'Campaign A', adset_name: 'Ad Set 2', ad_name: 'Ad 3' }),
    baseRow({ campaign_name: 'Campaign B', adset_name: 'Ad Set 1', ad_name: 'Ad 4' }),
    baseRow({ campaign_name: 'Campaign B', adset_name: 'Ad Set 1', ad_name: 'Ad 5' })
  ]);
}

/* ------------------------------------------------------------------------- */
/* Fakes (unit-test doubles)                                                  */
/* ------------------------------------------------------------------------- */

/** In-memory stand-in for the Meta API client used by LaunchEngine. */
class FakeMetaApi {
  constructor() {
    this.objects = { campaign: [], adset: [], creative: [], ad: [], video: [] };
    this.calls = [];
    this.seq = 0;
    this.fail = {};           // method -> fn(payload, n) => Error | null | 'uncertain-after-create'
    this.callCount = {};
    this.videoStatuses = [];  // sequence returned by getVideoStatus (last one repeats)
    this.pages = { '1234567890': { id: '1234567890', name: 'Test Page' } };
  }
  _id() { this.seq++; return '1202' + String(10000000000000 + this.seq); }
  _track(method, payload) {
    this.calls.push({ method, payload });
    this.callCount[method] = (this.callCount[method] || 0) + 1;
    const f = this.fail[method];
    return f ? f(payload, this.callCount[method]) : null;
  }
  _create(kind, method, payload) {
    const failure = this._track(method, payload);
    if (failure && failure !== 'uncertain-after-create') throw failure;
    const id = this._id();
    this.objects[kind].push({ id, name: payload.name, created_time: new Date().toISOString(), payload,
      effective_status: payload.status || 'PAUSED' });
    if (failure === 'uncertain-after-create') throw new G.UncertainResultError('Network timeout after request was sent', method.toUpperCase());
    return id;
  }
  createCampaign(p) { return this._create('campaign', 'createCampaign', p); }
  createAdSet(p) { return this._create('adset', 'createAdSet', p); }
  createCreative(p) { return this._create('creative', 'createCreative', p); }
  createAd(p) { return this._create('ad', 'createAd', p); }
  uploadVideoFromUrl(url, name) { return this._create('video', 'uploadVideoFromUrl', { url, name }); }
  uploadImageFromUrl(url) {
    const failure = this._track('uploadImageFromUrl', { url });
    if (failure) throw failure;
    return 'hash_' + Buffer.from(url).toString('hex').slice(-12);
  }
  getVideoStatus(id) {
    this._track('getVideoStatus', { id });
    const s = this.videoStatuses.length > 1 ? this.videoStatuses.shift() : (this.videoStatuses[0] || 'ready');
    return { status: s, progress: s === 'ready' ? 100 : 40 };
  }
  getVideoThumbnail() { return 'https://thumbs.example.com/t.jpg'; }
  page(id) {
    this._track('page', { id });
    if (!this.pages[id]) throw new G.MetaApiError({ message: 'Unsupported get request. Object does not exist', code: 100, subcode: 33, operation: 'GET page' });
    return this.pages[id];
  }
  findByName(kind, name, parentId) {
    this._track('findByName', { kind, name, parentId });
    return this.objects[kind].filter(o => o.name === name &&
      (kind === 'campaign' || (kind === 'adset' ? o.payload.campaign_id === parentId : o.payload.adset_id === parentId)));
  }
  getObjects(ids) {
    this._track('getObjects', { ids });
    const out = {};
    ids.forEach(id => {
      let found = null;
      Object.keys(this.objects).forEach(k => this.objects[k].forEach(o => { if (o.id === id) found = o; }));
      out[id] = found ? { id, name: found.name, status: found.effective_status, effective_status: found.effective_status } : { error: 'Object does not exist' };
    });
    return out;
  }
  searchInterests(q) { this._track('searchInterests', { q }); return [{ id: '6003' + (100000 + q.length), name: q, audience_size_lower_bound: 1000000 }]; }
  searchLocations(q, types, cc) { this._track('searchLocations', { q, types, cc }); return [{ key: '22' + q.length, name: q, type: types[0], country_code: cc || 'IN', region: 'R' }]; }
  count(method) { return this.callCount[method] || 0; }
}

function fakeSheet() {
  const writes = [];
  return { writes, update(rowIndex, patch) { writes.push({ rowIndex, patch }); }, flush() {} };
}

function fakeLogger() {
  const errors = [];
  return { errors, error(e) { errors.push(e); }, info() {}, flush() {} };
}

/** Deterministic clock: time advances only when sleep() is called or advance() is used. */
function fakeClock(budgetMs) {
  let t = NOW.getTime();
  const start = t;
  const budget = budgetMs || G.LIMITS.TIME_BUDGET_MS;
  const c = {
    now: () => new Date(t),
    elapsed: () => t - start,
    timeLeft: () => budget - (t - start),
    sleep: ms => { t += ms; },
    advance: ms => { t += ms; },
    ensureTime(minMs) { if (c.timeLeft() < minMs) throw new G.TimeBudgetExceeded(); }
  };
  return c;
}

/** Validates rows and runs the LaunchEngine against fakes. */
function launch(rows, opts) {
  const o = opts || {};
  const api = o.api || new FakeMetaApi();
  const deps = {
    api,
    sheet: o.sheet || fakeSheet(),
    logger: o.logger || fakeLogger(),
    state: o.state || G.StateStore.memoryPendingStore(),
    registry: o.registry || G.Registry.memoryRegistry(),
    clock: o.clock || fakeClock()
  };
  const res = G.Validator.validate(rows, { defaults: o.defaults || {}, now: NOW });
  const targets = o.targets || rows.filter(r => !res.byRow[r.rowIndex].errors.length).map(r => r.rowIndex);
  const result = G.LaunchEngine.run({
    allRows: rows, targetRowIndexes: targets, effByRow: res.effByRow,
    account: { currency: 'INR', timeZone: 'Asia/Kolkata' }, runId: o.runId || 'RUN-TEST', deps, options: {}
  });
  return { result, deps, api, validation: res };
}

module.exports = { G, createContext, NOW, DAY, baseRow, makeRows, specExampleRows, FakeMetaApi, fakeSheet, fakeLogger, fakeClock, launch };
