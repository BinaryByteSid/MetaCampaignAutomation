'use strict';
/* Unit tests: row grouping, defaults and Launch Request IDs (spec tests 1–3). */
const test = require('node:test');
const assert = require('./assert');
const { G, baseRow, makeRows, specExampleRows } = require('./harness');

test('1. campaign grouping: rows with the same Campaign Name form one campaign', () => {
  const g = G.RowModel.group(specExampleRows());
  assert.equal(g.campaigns.length, 2);
  assert.deepEqual(g.campaigns.map(c => c.name), ['Campaign A', 'Campaign B']);
});

test('2. ad set grouping: ad sets are scoped to their campaign', () => {
  const g = G.RowModel.group(specExampleRows());
  assert.deepEqual(g.campaigns[0].adsets.map(a => a.name), ['Ad Set 1', 'Ad Set 2']);
  assert.deepEqual(g.campaigns[1].adsets.map(a => a.name), ['Ad Set 1']);
  // "Ad Set 1" exists in both campaigns but they are different ad sets.
  assert.notEqual(g.campaigns[0].adsets[0].key, g.campaigns[1].adsets[0].key);
  const c = G.RowModel.counts(specExampleRows());
  assert.deepEqual({ campaigns: c.campaigns, adsets: c.adsets, ads: c.ads }, { campaigns: 2, adsets: 3, ads: 5 });
});

test('3. multiple ads in one ad set', () => {
  const g = G.RowModel.group(specExampleRows());
  assert.equal(g.campaigns[0].adsets[0].rows.length, 2);
  assert.equal(g.campaigns[1].adsets[0].rows.length, 2);
});

test('grouping keys are case- and whitespace-insensitive', () => {
  const rows = makeRows([
    baseRow({ campaign_name: 'Summer  Sale', ad_name: 'A' }),
    baseRow({ campaign_name: 'summer sale', ad_name: 'B' })
  ]);
  assert.equal(G.RowModel.group(rows).campaigns.length, 1);
});

test('empty rows are skipped when reading sheet values', () => {
  const keys = ['campaign_name', 'ad_name'];
  const rows = G.RowModel.fromValues([['X', 'Ad'], ['', ''], ['Y', 'Ad2']], keys, 2);
  assert.deepEqual(rows.map(r => r.rowIndex), [2, 4]);
});

test('defaults: column defaults and configured Page / Pixel IDs are applied', () => {
  const row = { rowIndex: 2, values: { campaign_name: 'X', optimization_goal: 'offsite_conversions' } };
  const eff = G.RowModel.effective(row, { pageId: '111111', pixelId: '222222' });
  assert.equal(eff.campaign_status, 'PAUSED');
  assert.equal(eff.adset_status, 'PAUSED');
  assert.equal(eff.ad_status, 'PAUSED');
  assert.equal(eff.billing_event, 'IMPRESSIONS');
  assert.equal(eff.optimization_goal, 'OFFSITE_CONVERSIONS'); // enums upper-cased
  assert.equal(eff.page_id, '111111');
  assert.equal(eff.pixel_id, '222222');
});

test('request IDs: blanks get a UUID, copied duplicates get a new one', () => {
  let n = 0;
  const uuid = () => 'new-' + (++n);
  const rows = makeRows([
    baseRow({ ad_name: 'A', request_id: 'same', ad_id: '120200000000000001' }),
    baseRow({ ad_name: 'B', request_id: 'same' }),   // copied row
    baseRow({ ad_name: 'C', request_id: 'unique' })
  ]);
  rows.push({ rowIndex: 9, values: baseRow({ ad_name: 'D', request_id: '' }) });
  const patches = G.RowModel.assignRequestIds(rows, uuid);
  assert.equal(rows[0].values.request_id, 'same', 'launched row keeps its ID');
  assert.equal(rows[1].values.request_id, 'new-1');
  assert.equal(rows[2].values.request_id, 'unique');
  assert.equal(rows[3].values.request_id, 'new-2');
  assert.equal(patches.length, 2);
});
