/**
 * Utilities.gs
 * ---------------------------------------------------------------------------
 * Pure helper functions (no spreadsheet / network access).
 * Named `Util` to avoid clashing with Apps Script's built-in `Utilities` service.
 */

const Util = {
  /** True for null, undefined, empty or whitespace-only strings. */
  isBlank(v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  },

  /** Trimmed string form of a cell value ('' for blanks). */
  str(v) {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toISOString();
    return String(v).trim();
  },

  /** Upper-cased trimmed string; used for enum cells. */
  upper(v) {
    return Util.str(v).toUpperCase();
  },

  /** Grouping key: case-insensitive, whitespace-collapsed. */
  normKey(v) {
    return Util.str(v).toLowerCase().replace(/\s+/g, ' ');
  },

  /**
   * Parses a numeric cell. Accepts numbers and strings such as "1,000", "₹ 1000", "1000.50".
   * Returns NaN when the value is not numeric, null when blank.
   */
  toNumber(v) {
    if (Util.isBlank(v)) return null;
    if (typeof v === 'number') return v;
    const cleaned = String(v).replace(/[,\s₹$€£]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
    return Number(cleaned);
  },

  /** Splits a multi-value cell on ';' or new lines (commas are allowed inside entries). */
  splitList(v) {
    return Util.str(v).split(/[;\n]/).map(s => s.trim()).filter(Boolean);
  },

  /** Splits a comma separated cell. */
  splitComma(v) {
    return Util.str(v).split(',').map(s => s.trim()).filter(Boolean);
  },

  isValidUrl(v) {
    const s = Util.str(v);
    if (!/^https?:\/\/[^\s]+$/i.test(s)) return false;
    const host = s.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
    return /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(host);
  },

  isHttpsUrl(v) {
    return Util.isValidUrl(v) && /^https:\/\//i.test(Util.str(v));
  },

  /** Meta object IDs are numeric strings. */
  isNumericId(v) {
    return /^\d{5,25}$/.test(Util.str(v));
  },

  /** RFC4122-ish UUID. Uses Apps Script's Utilities.getUuid() when available. */
  uuid() {
    if (typeof Utilities !== 'undefined' && Utilities.getUuid) return Utilities.getUuid();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  },

  /** Short run identifier, e.g. RUN-20261203-142501-7F3A */
  runId(date) {
    const d = date || new Date();
    const p = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    return `RUN-${stamp}-${Util.uuid().slice(0, 4).toUpperCase()}`;
  },

  /**
   * Parses a date cell. Sheets returns Date objects for real dates; strings in
   * "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" form are also accepted (script time zone).
   * @return {{date: Date, hasTime: boolean}|null|undefined} null = blank, undefined = invalid
   */
  parseDate(v) {
    if (Util.isBlank(v)) return null;
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return undefined;
      const hasTime = v.getHours() !== 0 || v.getMinutes() !== 0 || v.getSeconds() !== 0;
      return { date: v, hasTime };
    }
    const s = Util.str(v);
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) return undefined;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
      m[4] ? Number(m[4]) : 0, m[5] ? Number(m[5]) : 0, m[6] ? Number(m[6]) : 0);
    if (isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1) return undefined;
    return { date: d, hasTime: Boolean(m[4]) };
  },

  /** End-of-day for date-only end dates. */
  endOfDay(d) {
    const e = new Date(d.getTime());
    e.setHours(23, 59, 0, 0);
    return e;
  },

  /** ISO-8601 with offset, e.g. 2026-12-10T09:00:00+0530 (format accepted by Meta). */
  toIso(date, timeZone) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      return Utilities.formatDate(date, timeZone || 'Etc/UTC', "yyyy-MM-dd'T'HH:mm:ssZ");
    }
    // Fallback (local tests): local time with the runtime's UTC offset.
    const p = n => String(Math.abs(n)).padStart(2, '0');
    const off = -date.getTimezoneOffset();
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}` +
      `${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}${p(Math.abs(off) % 60)}`;
  },

  /** Human-readable timestamp for log cells. */
  stamp(date) {
    const d = date || new Date();
    if (typeof Utilities !== 'undefined' && Utilities.formatDate && typeof Session !== 'undefined') {
      return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    }
    return d.toISOString().replace('T', ' ').slice(0, 19);
  },

  /** Currency offset used by Meta for budget fields. */
  currencyOffset(currency) {
    return ZERO_DECIMAL_CURRENCIES.indexOf(Util.upper(currency)) >= 0 ? 1 : 100;
  },

  /** Major units (₹1000) -> Meta minor units (100000). Returns a string as Meta expects. */
  toMinorUnits(amount, currency) {
    return String(Math.round(Number(amount) * Util.currencyOffset(currency)));
  },

  /** Removes secrets from any text before it is written to a sheet or log. */
  redact(text, secrets) {
    let out = Util.str(text);
    (secrets || []).filter(s => s && String(s).length >= 8).forEach(s => {
      out = out.split(String(s)).join('[REDACTED]');
    });
    // Defensive: strip anything that looks like an access_token parameter.
    return out.replace(/(access_token|appsecret_proof)=[^&\s"]+/gi, '$1=[REDACTED]');
  },

  truncate(text, max) {
    const s = Util.str(text);
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  },

  unique(arr) {
    return arr.filter((v, i) => arr.indexOf(v) === i);
  },

  chunk(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  },

  /** Converts a 1-based column index to its A1 letter(s). */
  columnLetter(index) {
    let s = '';
    let n = index;
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
};
