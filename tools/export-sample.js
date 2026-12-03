'use strict';
/**
 * Exports the sheet schema and the SAMPLE rows (from Config.gs / SampleData.gs)
 * to spreadsheet/ so the CSV and the .xlsx template always match the script.
 * Sample dates are relative to the day this is run.
 * Usage: npm run build:sample
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createContext } = require('../tests/harness');

const ctx = createContext();
const data = vm.runInContext(`({
  columns: COLUMNS, statusColors: STATUS_COLORS, sample: SampleData.rows(new Date()),
  errorHeaders: ERROR_LOG_HEADERS, executionHeaders: EXECUTION_LOG_HEADERS, targetingHeaders: TARGETING_HEADERS,
  registryHeaders: REGISTRY_HEADERS, instructions: Instructions.SECTIONS, sheets: SHEETS, version: APP.VERSION,
  apiVersion: META.DEFAULT_API_VERSION
})`, ctx);

const p = n => String(n).padStart(2, '0');
const fmt = v => (v instanceof Date ? `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())} ${p(v.getHours())}:${p(v.getMinutes())}` : v);
const out = JSON.parse(JSON.stringify(data, (k, v) => v));
out.sample = data.sample.map(r => {
  const o = {};
  Object.keys(r).forEach(k => { o[k] = fmt(r[k]); });
  return o;
});
out.generatedAt = fmt(new Date());

const dir = path.join(__dirname, '..', 'spreadsheet');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'template_schema.json'), JSON.stringify(out, null, 2));

const esc = v => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const header = out.columns.map(c => esc(c.header)).join(',');
const lines = out.sample.map(r => out.columns.map(c => {
  if (r[c.key] !== undefined) return esc(r[c.key]);
  return c.level === 'system' ? '' : esc(c.def !== undefined ? c.def : '');
}).join(','));
fs.writeFileSync(path.join(dir, 'sample_campaign_data.csv'), '﻿' + [header].concat(lines).join('\r\n') + '\r\n');
console.log(`Wrote ${out.columns.length} columns and ${out.sample.length} SAMPLE rows to spreadsheet/`);
