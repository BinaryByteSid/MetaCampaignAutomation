'use strict';
/**
 * Minimal in-memory mock of the Apps Script services used by this project
 * (SpreadsheetApp, PropertiesService, LockService, Utilities, Session,
 * ScriptApp, HtmlService, UrlFetchApp) plus a SIMULATED Graph API server.
 *
 * Purpose: exercise the real Code.gs / SheetManager / MetaApi code paths
 * end-to-end in Node.js. Formatting calls are accepted and ignored; cell
 * values, properties and HTTP traffic are modelled.
 *
 * The simulated Graph API is a TEST DOUBLE. It is never used by the add-on
 * itself and its IDs are not real Meta IDs.
 */
const crypto = require('crypto');

/* ------------------------------------------------------------------------- */
/* Chainable no-op proxy for formatting APIs                                  */
/* ------------------------------------------------------------------------- */
function chain(impl) {
  const proxy = new Proxy(impl, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'then') return undefined;
      return () => proxy;
    }
  });
  return proxy;
}

/* ------------------------------------------------------------------------- */
/* Spreadsheet model                                                          */
/* ------------------------------------------------------------------------- */
function colToNum(s) { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }

function parseA1(a1) {
  const [a, b] = a1.split(':');
  const p = x => { const m = x.match(/^([A-Z]+)(\d+)$/); return { c: colToNum(m[1]), r: Number(m[2]) }; };
  const s = p(a); const e = b ? p(b) : s;
  return [s.r, s.c, e.r - s.r + 1, e.c - s.c + 1];
}

function display(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())} ${p(v.getHours())}:${p(v.getMinutes())}`;
  }
  return String(v);
}

class MockSheet {
  constructor(ss, name) {
    this.ss = ss; this.name = name; this.data = []; this.maxRows = 1000; this.maxCols = 26; this.hidden = false;
    this.notes = {};
    return chain(this);
  }
  getName() { return this.name; }
  _get(r, c) { return (this.data[r - 1] && this.data[r - 1][c - 1] !== undefined) ? this.data[r - 1][c - 1] : ''; }
  _set(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    this.data[r - 1][c - 1] = v;
    if (r > this.maxRows) this.maxRows = r;
    if (c > this.maxCols) this.maxCols = c;
  }
  getLastRow() {
    for (let r = this.data.length; r >= 1; r--) if ((this.data[r - 1] || []).some(v => v !== '' && v !== undefined && v !== null)) return r;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    this.data.forEach(row => (row || []).forEach((v, i) => { if (v !== '' && v !== undefined && v !== null) max = Math.max(max, i + 1); }));
    return max;
  }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertRowsAfter(after, n) { this.maxRows += n; return this; }
  insertColumnsAfter(after, n) { this.maxCols += n; return this; }
  clear() { this.data = []; return this; }
  hideSheet() { this.hidden = true; return this; }
  getFilter() { return null; }
  getConditionalFormatRules() { return []; }
  getRange(a, b, c, d) {
    const [r, col, nr, nc] = typeof a === 'string' ? parseA1(a) : [a, b, c || 1, d || 1];
    return new MockRange(this, r, col, nr, nc);
  }
  /** Test helper: row values keyed by header text. */
  rowObject(r) {
    const headers = (this.data[0] || []).map(String);
    const out = {};
    headers.forEach((h, i) => { out[h] = this._get(r, i + 1); });
    return out;
  }
}

class MockRange {
  constructor(sheet, r, c, nr, nc) {
    this.sheet = sheet; this.r = r; this.c = c; this.nr = nr; this.nc = nc;
    return chain(this);
  }
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
  getLastRow() { return this.r + this.nr - 1; }
  getLastColumn() { return this.c + this.nc - 1; }
  getSheet() { return this.sheet; }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sheet._get(this.r + i, this.c + j)); out.push(row); }
    return out;
  }
  getDisplayValues() { return this.getValues().map(row => row.map(display)); }
  getValue() { return this.sheet._get(this.r, this.c); }
  setValues(values) {
    if (values.length !== this.nr || values[0].length !== this.nc) throw new Error(`setValues dimension mismatch: range ${this.nr}x${this.nc}, data ${values.length}x${values[0].length}`);
    values.forEach((row, i) => row.forEach((v, j) => this.sheet._set(this.r + i, this.c + j, v)));
    return this;
  }
  setValue(v) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet._set(this.r + i, this.c + j, v); return this; }
  setFormula(f) { return this.setValue(f); }
  clearContent() { return this.setValue(''); }
  setNote(n) { this.sheet.notes[`${this.r},${this.c}`] = n; return this; }
  getDataValidation() { return this.sheet.statusRule || null; }
  setDataValidation(rule) { this.sheet.validationSets = (this.sheet.validationSets || 0) + 1; return this; }
}

class MockSpreadsheet {
  constructor() { this.sheets = []; this.active = null; this.selection = []; this.toasts = []; }
  getSheetByName(n) { return this.sheets.find(s => s.getName() === n) || null; }
  insertSheet(n) { const s = new MockSheet(this, n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; }
  getActiveSheet() { return this.active || this.sheets[0]; }
  setActiveSheet(s) { this.active = s; return s; }
  getActiveRangeList() { const ss = this; return { getRanges: () => ss.selection.map(([r, n]) => new MockRange(ss.getActiveSheet(), r, 1, n || 1, 1)) }; }
  getActiveRange() { return null; }
  toast(msg) { this.toasts.push(msg); }
  getId() { return 'mock-ss'; }
}

/* ------------------------------------------------------------------------- */
/* Simulated Graph API                                                        */
/* ------------------------------------------------------------------------- */
class SimulatedGraph {
  constructor(token) {
    this.token = token;
    this.seq = 0;
    this.objects = {};          // id -> object
    this.requests = [];
    this.account = { id: 'act_111222333', account_id: '111222333', name: 'Sandbox Ad Account', account_status: 1, currency: 'INR', timezone_name: 'Asia/Kolkata' };
    this.pages = { '1234567890': { id: '1234567890', name: 'Sample Wellness Page' } };
  }
  id() { this.seq++; return '1209' + String(10000000000000 + this.seq); }
  resp(code, body, headers) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { getResponseCode: () => code, getContentText: () => text, getHeaders: () => headers || { 'Content-Type': 'application/json' }, getContent: () => [...Buffer.from(text)] };
  }
  err(msg, code, sub) { return this.resp(400, { error: { message: msg, type: 'OAuthException', code, error_subcode: sub, fbtrace_id: 'SIM' } }); }

  fetch(url, opts) {
    const o = opts || {};
    const method = (o.method || 'get').toUpperCase();
    this.requests.push({ url, method, opts: o });
    if (!/graph(-video)?\.facebook\.com/.test(url)) {
      // Third-party media download.
      return { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'image/jpeg' }), getContent: () => [255, 216, 255, 0, 1, 2], getContentText: () => '' };
    }
    if ((o.headers || {}).Authorization !== 'Bearer ' + this.token) return this.err('Invalid OAuth access token.', 190);
    if (url.includes(this.token)) throw new Error('TEST FAILURE: token leaked into URL');
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v\d+\.0\/?/, '');
    const q = Object.fromEntries(u.searchParams.entries());
    const body = o.payload || {};
    const json = v => { try { return JSON.parse(v); } catch (e) { return v; } };

    if (method === 'GET') {
      if (path === 'me') return this.resp(200, { id: '999', name: 'Sim User' });
      if (path === 'me/permissions') return this.resp(200, { data: ['ads_management', 'ads_read', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads', 'business_management'].map(p => ({ permission: p, status: 'granted' })) });
      if (path === this.account.id) return this.resp(200, this.account);
      if (this.pages[path]) return this.resp(200, this.pages[path]);
      if (path === 'search') {
        if (q.type === 'adinterest') return this.resp(200, { data: [{ id: '6003' + String(q.q.length).padStart(9, '0'), name: q.q, audience_size_lower_bound: 1000000 }] });
        const types = json(q.location_types);
        return this.resp(200, { data: [{ key: String(1000 + q.q.length), name: q.q, type: types[0], country_code: q.country_code || 'IN', region: 'Sim Region' }] });
      }
      const edge = path.match(/^(act_\d+|\d+)\/(campaigns|adsets|ads)$/);
      if (edge) {
        const kind = { campaigns: 'campaign', adsets: 'adset', ads: 'ad' }[edge[2]];
        const filter = q.filtering ? json(q.filtering)[0] : null;
        const data = Object.values(this.objects).filter(x => x.kind === kind && (!filter || x.name.includes(filter.value)))
          .map(x => ({ id: x.id, name: x.name, created_time: x.created_time, effective_status: x.status }));
        return this.resp(200, { data });
      }
      const video = path.match(/^(\d+)\/thumbnails$/);
      if (video) return this.resp(200, { data: [{ uri: 'https://sim.example.com/thumb.jpg', is_preferred: true }] });
      const obj = this.objects[path];
      if (obj && obj.kind === 'video') return this.resp(200, { id: obj.id, status: { video_status: 'ready', processing_progress: 100 } });
      if (obj) return this.resp(200, this.view(obj));
      return this.err(`Unsupported get request. Object with ID '${path}' does not exist`, 100, 33);
    }

    // POST
    if (path === '' && body.batch) {
      const out = json(body.batch).map(b => {
        const id = b.relative_url.split('?')[0];
        const obj = this.objects[id];
        return obj ? { code: 200, body: JSON.stringify(this.view(obj)) }
          : { code: 400, body: JSON.stringify({ error: { message: 'Object does not exist' } }) };
      });
      return this.resp(200, out);
    }
    // POST /{id}: update an existing object.
    if (/^\d+$/.test(path)) {
      const obj = this.objects[path];
      if (!obj) return this.err(`Unsupported post request. Object with ID '${path}' does not exist`, 100, 33);
      if (obj.kind === 'creative') return this.err('Ad creatives cannot be edited', 100);
      if (body.objective || body.optimization_goal || body.billing_event) return this.err('This field cannot be changed after creation', 100);
      if (body.creative && !this.objects[json(body.creative).creative_id]) return this.err('Invalid creative', 100);
      const patch = Object.assign({}, body);
      delete patch.appsecret_proof;
      obj.body = Object.assign({}, obj.body, patch);
      if (body.name) obj.name = body.name;
      if (body.status) obj.status = body.status;
      obj.updates = (obj.updates || 0) + 1;
      return this.resp(200, { success: true });
    }
    const m = path.match(/^(act_\d+)\/(campaigns|adsets|adcreatives|ads|adimages|advideos)$/);
    if (!m || m[1] !== this.account.id) return this.err('Unknown path components: /' + path, 2500);
    const kind = m[2];
    const now = new Date().toISOString().replace(/\.\d{3}Z$/, '+0000');
    const store = (k, extra) => { const id = this.id(); this.objects[id] = Object.assign({ id, kind: k, created_time: now, body }, extra); return this.resp(200, { id }); };

    if (kind === 'campaigns') {
      if (!body.name || !body.objective || body.special_ad_categories === undefined) return this.err('(#100) Missing required parameter', 100);
      if (!body.daily_budget && !body.lifetime_budget && body.is_adset_budget_sharing_enabled === undefined) {
        return this.err('Must specify True or False in is_adset_budget_sharing_enabled field', 100, 4834011);
      }
      return store('campaign', { name: body.name, status: body.status });
    }
    if (kind === 'adsets') {
      const camp = this.objects[body.campaign_id];
      if (!camp || camp.kind !== 'campaign') return this.err('Invalid campaign_id', 100);
      const t = json(body.targeting);
      if (!t || !t.geo_locations) return this.err('Targeting spec must include geo_locations', 100);
      const cbo = camp.body.daily_budget || camp.body.lifetime_budget;
      if (cbo && (body.daily_budget || body.lifetime_budget)) return this.err('Budget set on both campaign and ad set', 100);
      if (!cbo && !body.daily_budget && !body.lifetime_budget) return this.err('Ad set budget required', 100);
      return store('adset', { name: body.name, status: body.status });
    }
    if (kind === 'adimages') return this.resp(200, { images: { bytes: { hash: crypto.createHash('md5').update(body.bytes).digest('hex'), url: 'https://sim/img' } } });
    if (kind === 'advideos') return store('video', { name: body.name, status: 'ready' });
    if (kind === 'adcreatives') {
      const spec = json(body.object_story_spec);
      if (!spec.page_id || (!spec.link_data && !spec.video_data)) return this.err('Invalid object_story_spec', 100);
      if (!this.pages[spec.page_id]) return this.err('Page not accessible', 100);
      return store('creative', { name: body.name, status: 'ACTIVE' });
    }
    if (kind === 'ads') {
      const adset = this.objects[body.adset_id];
      const creative = this.objects[json(body.creative).creative_id];
      if (!adset || !creative) return this.err('Invalid adset_id or creative', 100);
      return store('ad', { name: body.name, status: body.status });
    }
    return this.err('Unsupported', 100);
  }

  count(kind) { return Object.values(this.objects).filter(o => o.kind === kind).length; }

  /** What GET /{id} returns: the stored fields, decoded like Graph returns them. */
  view(obj) {
    const decode = v => { if (typeof v !== 'string') return v; if (/^[\[{]/.test(v)) { try { return JSON.parse(v); } catch (e) { return v; } } return v; };
    const out = { id: obj.id, name: obj.name, status: obj.status, effective_status: obj.status, created_time: obj.created_time };
    Object.keys(obj.body || {}).forEach(k => {
      if (k === 'appsecret_proof' || k === 'is_adset_budget_sharing_enabled') return;
      if (k === 'creative') { out.creative = { id: decode(obj.body.creative).creative_id }; return; }
      out[k] = decode(obj.body[k]);
    });
    out.name = obj.name; out.status = obj.status; out.effective_status = obj.status;
    return out;
  }
}

/* ------------------------------------------------------------------------- */
/* Services                                                                   */
/* ------------------------------------------------------------------------- */
function props() {
  const m = {};
  return {
    data: m,
    getProperty: k => (k in m ? m[k] : null),
    setProperty: (k, v) => { m[k] = String(v); },
    setProperties: o => { Object.keys(o).forEach(k => { m[k] = String(o[k]); }); },
    deleteProperty: k => { delete m[k]; },
    getProperties: () => Object.assign({}, m)
  };
}

function signed(buf) { return [...buf].map(b => (b > 127 ? b - 256 : b)); }

function createServices(opts) {
  const o = opts || {};
  const ss = new MockSpreadsheet();
  const graph = new SimulatedGraph(o.token);
  const alerts = [];
  const triggers = [];
  const userProps = props();
  const docProps = props();
  const answers = { confirm: 'YES' };

  const Button = { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' };
  const ui = chain({
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    Button,
    alert(a, b, c) {
      const title = b === undefined ? '' : a;
      const msg = b === undefined ? a : b;
      alerts.push({ title, msg, buttons: c });
      if (c === 'YES_NO') return answers.confirm === 'YES' ? Button.YES : Button.NO;
      return Button.OK;
    },
    createMenu() { return chain({ addToUi: () => null }); },
    showModalDialog() { return null; }
  });

  const SpreadsheetApp = chain({
    getActiveSpreadsheet: () => ss,
    getUi: () => ui,
    flush: () => null,
    newDataValidation: () => chain({ build: () => ({}) }),
    newConditionalFormatRule: () => chain({ build: () => ({}) }),
    BorderStyle: { SOLID: 'SOLID' },
    BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' }
  });

  const Utilities = {
    getUuid: () => crypto.randomUUID(),
    sleep: () => null,
    base64Encode: bytes => Buffer.from(bytes.map(b => (b < 0 ? b + 256 : b))).toString('base64'),
    computeDigest: (alg, s) => signed(crypto.createHash('md5').update(s, 'utf8').digest()),
    computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', k).update(v).digest()),
    DigestAlgorithm: { MD5: 'MD5' }, Charset: { UTF_8: 'UTF_8' },
    formatDate(d, tz, fmt) {
      const p = n => String(n).padStart(2, '0');
      const base = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
      if (fmt.includes("'T'")) {
        const off = -d.getTimezoneOffset();
        return `${base}T${time}${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}${p(Math.abs(off) % 60)}`;
      }
      return `${base} ${time}`;
    }
  };

  const services = {
    SpreadsheetApp,
    PropertiesService: { getUserProperties: () => userProps, getDocumentProperties: () => docProps },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => null }) },
    Utilities,
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    ScriptApp: {
      newTrigger: fn => chain({ create: () => { triggers.push(fn); return { getHandlerFunction: () => fn }; } }),
      getProjectTriggers: () => triggers.map(fn => ({ getHandlerFunction: () => fn })),
      deleteTrigger: t => { const i = triggers.indexOf(t.getHandlerFunction()); if (i >= 0) triggers.splice(i, 1); }
    },
    HtmlService: { createHtmlOutputFromFile: () => chain({}) },
    UrlFetchApp: { fetch: (url, opts) => graph.fetch(url, opts) }
  };
  return { services, ss, graph, alerts, triggers, userProps, docProps, answers };
}

module.exports = { createServices };
