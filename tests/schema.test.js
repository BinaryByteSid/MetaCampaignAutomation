'use strict';
/* Unit tests: sheet schema covers every field required by the assessment; all sources load. */
const test = require('node:test');
const assert = require('./assert');
const { G } = require('./harness');

test('all Apps Script files load and expose the menu / trigger entry points', () => {
  assert.equal(G.onOpen, 'function');
  assert.equal(G.onEdit, 'function');
  assert.equal(G.launchAllReady, 'function');
  assert.equal(G.continueLaunch, 'function');
});

test('column keys and headers are unique', () => {
  const keys = G.COLUMNS.map(c => c.key);
  const headers = G.COLUMNS.map(c => c.header);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(new Set(headers).size, headers.length);
});

test('every field from the assessment brief is a column', () => {
  const headers = G.COLUMNS.map(c => c.header);
  [
    // Original assessment: campaign, ad set, ad, status, error log
    'Campaign Name', 'Campaign Objective', 'Ad Set Name', 'Ad Set Daily Budget', 'Ad Set Lifetime Budget', 'Start Date', 'End Date',
    'Age Min', 'Age Max', 'Gender', 'Interests', 'Locations', 'Ad Name', 'Image URL', 'Video URL', 'Primary Text', 'Headline',
    'Description', 'CTA Type', 'Landing Page URL', 'Status', 'Error Log',
    // Extended brief
    'Special Ad Category', 'Buying Type', 'Campaign Status', 'Campaign Daily Budget', 'Campaign Lifetime Budget', 'Campaign Budget Type',
    'Optimization Goal', 'Billing Event', 'Placements', 'Creative Type', 'Page ID', 'Instagram Account ID',
    'Campaign ID', 'Ad Set ID', 'Ad ID', 'Creative ID', 'Last Updated', 'Launch Request ID',
    // Final requirements: separate statuses and IDs
    'Ad Set Status', 'Ad Status', 'Ad Set Budget Type', 'Image Hash / Video ID', 'Meta Verification'
  ].forEach(h => assert.ok(headers.indexOf(h) >= 0, `missing column "${h}"`));
});

test('dropdowns use the values requested in the brief', () => {
  const opts = key => G.COLUMNS.find(c => c.key === key).options;
  ['OUTCOME_SALES', 'OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_ENGAGEMENT', 'OUTCOME_LEADS', 'OUTCOME_APP_PROMOTION']
    .forEach(v => assert.ok(opts('objective').includes(v)));
  ['SHOP_NOW', 'LEARN_MORE', 'SIGN_UP', 'CONTACT_US', 'DOWNLOAD', 'GET_OFFER', 'BOOK_NOW'].forEach(v => assert.ok(opts('cta_type').includes(v)));
  ['DRAFT', 'READY TO LAUNCH', 'PROCESSING', 'LAUNCHED', 'ERROR'].forEach(v => assert.ok(opts('row_status').includes(v)));
  assert.deepEqual([...opts('gender')], ['ALL', 'MALE', 'FEMALE']);
  assert.deepEqual([...opts('creative_type')], ['IMAGE', 'VIDEO']);
  assert.deepEqual([...opts('campaign_status')], ['PAUSED', 'ACTIVE']);
});

test('statuses default to PAUSED', () => {
  ['campaign_status', 'adset_status', 'ad_status'].forEach(k => assert.equal(G.COLUMNS.find(c => c.key === k).def, 'PAUSED'));
});

test('ID columns are stored as text (no float precision loss)', () => {
  ['campaign_id', 'adset_id', 'creative_id', 'ad_id', 'page_id', 'pixel_id', 'instagram_account_id', 'media_id', 'request_id']
    .forEach(k => assert.equal(G.COLUMNS.find(c => c.key === k).type, 'id', k));
});
