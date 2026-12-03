'use strict';
/* Unit tests: LaunchEngine — batching, idempotency, partial failure, reconciliation, resume (spec tests 11–15). */
const test = require('node:test');
const assert = require('./assert');
const { G, baseRow, makeRows, specExampleRows, FakeMetaApi, fakeLogger, fakeClock, launch } = require('./harness');

const valuesOf = rows => rows.map(r => r.values);

test('15. multiple campaign execution: 2 campaigns, 3 ad sets, 5 ads in one run', () => {
  const rows = specExampleRows();
  const { result, api } = launch(rows);
  assert.equal(api.objects.campaign.length, 2);
  assert.equal(api.objects.adset.length, 3);
  assert.equal(api.objects.creative.length, 5);
  assert.equal(api.objects.ad.length, 5);
  assert.deepEqual({ ...result.created }, { campaign: 2, adset: 3, creative: 5, ad: 5, video: 0, image: 5 });
  assert.equal(result.launchedRows.length, 5);
  assert.equal(result.errors, 0);
  rows.forEach(r => {
    assert.equal(r.values.row_status, 'LAUNCHED');
    assert.match(r.values.ad_id, /^\d+$/);
  });
  // Children reference their parents.
  const a = valuesOf(rows);
  assert.equal(a[0].campaign_id, a[1].campaign_id);
  assert.equal(a[0].campaign_id, a[2].campaign_id);
  assert.notEqual(a[0].campaign_id, a[3].campaign_id);
  assert.equal(a[0].adset_id, a[1].adset_id);
  assert.notEqual(a[0].adset_id, a[2].adset_id);
  const adset1 = api.objects.adset.find(o => o.id === a[0].adset_id);
  assert.equal(adset1.payload.campaign_id, a[0].campaign_id);
  const ad1 = api.objects.ad.find(o => o.id === a[0].ad_id);
  assert.equal(ad1.payload.adset_id, a[0].adset_id);
  assert.equal(ad1.payload.creative.creative_id, a[0].creative_id);
});

test('objects are created in dependency order: campaign → ad set → media → creative → ad', () => {
  const rows = makeRows([baseRow()]);
  const { api } = launch(rows);
  const order = api.calls.map(c => c.method).filter(m => /^create|upload/.test(m));
  assert.deepEqual(order, ['createCampaign', 'createAdSet', 'uploadImageFromUrl', 'createCreative', 'createAd']);
});

test('11. duplicate campaign prevention: launching twice creates nothing the second time', () => {
  const rows = specExampleRows();
  const api = new FakeMetaApi();
  const state = G.StateStore.memoryPendingStore();
  const registry = G.Registry.memoryRegistry();
  launch(rows, { api, state, registry });
  const before = JSON.stringify(api.objects);
  const second = launch(rows, { api, state, registry, targets: rows.map(r => r.rowIndex) });
  assert.equal(JSON.stringify(api.objects), before, 'no new Meta objects');
  assert.equal(second.result.created.campaign + second.result.created.adset + second.result.created.ad, 0);
  assert.equal(second.result.launchedRows.length, 5);
});

test('11b. registry restores IDs that were cleared from the sheet', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  const registry = G.Registry.memoryRegistry();
  launch(rows, { api, registry });
  const fresh = makeRows([baseRow({ request_id: rows[0].values.request_id })]); // same row, ID cells cleared
  const r = launch(fresh, { api, registry });
  assert.equal(api.objects.campaign.length, 1);
  assert.equal(api.objects.adset.length, 1);
  assert.equal(api.objects.ad.length, 1);
  assert.equal(fresh[0].values.ad_id, rows[0].values.ad_id);
  assert.equal(r.result.created.ad, 0);
});

test('12. existing Meta IDs are reused (new ad added to an already-launched ad set)', () => {
  const rows = makeRows([baseRow({ ad_name: 'Ad 1' })]);
  const api = new FakeMetaApi();
  launch(rows, { api });
  const { campaign_id, adset_id } = rows[0].values;
  // The user adds a second ad under the same campaign/ad set.
  rows.push({ rowIndex: 3, values: baseRow({ ad_name: 'Ad 2', request_id: 'new-row' }) });
  const r = launch(rows, { api, targets: [3] });
  assert.equal(api.objects.campaign.length, 1);
  assert.equal(api.objects.adset.length, 1);
  assert.equal(api.objects.ad.length, 2);
  assert.equal(rows[1].values.campaign_id, campaign_id);
  assert.equal(rows[1].values.adset_id, adset_id);
  assert.equal(r.result.created.ad, 1);
});

test('14. partial failure recovery: a failed ad does not recreate its campaign or ad set', () => {
  const rows = specExampleRows();
  const api = new FakeMetaApi();
  const logger = fakeLogger();
  api.fail.createAd = (p) => (p.name === 'Ad 2'
    ? new G.MetaApiError({ message: 'Invalid parameter', code: 100, operation: 'CREATE_AD' }) : null);
  const first = launch(rows, { api, logger });
  assert.equal(first.result.errors, 1);
  assert.equal(rows[1].values.row_status, 'ERROR');
  assert.equal(api.objects.ad.length, 4);
  assert.ok(rows[1].values.creative_id, 'creative created before the failure is kept');

  delete api.fail.createAd;
  const second = launch(rows, { api, targets: [rows[1].rowIndex] });
  assert.equal(second.result.created.campaign, 0);
  assert.equal(second.result.created.adset, 0);
  assert.equal(second.result.created.creative, 0, 'existing creative reused');
  assert.equal(second.result.created.ad, 1);
  assert.equal(api.objects.campaign.length, 2);
  assert.equal(api.objects.adset.length, 3);
  assert.equal(rows[1].values.row_status, 'LAUNCHED');
});

test('14b. a failed ad set marks only its rows; other ad sets and campaigns continue', () => {
  const rows = specExampleRows();
  const api = new FakeMetaApi();
  api.fail.createAdSet = (p) => (p.name === 'Ad Set 2' && p.campaign_id === api.objects.campaign[0].id
    ? new G.MetaApiError({ message: 'Invalid targeting', code: 100, operation: 'CREATE_ADSET' }) : null);
  const { result } = launch(rows, { api });
  assert.equal(rows[2].values.row_status, 'ERROR');
  assert.equal(result.launchedRows.length, 4);
  assert.equal(api.objects.ad.length, 4);
});

test('13. error logging: every failure is logged with operation, code and suggestion', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  const logger = fakeLogger();
  api.fail.createCampaign = () => new G.MetaApiError({ message: 'Error validating access token', code: 190, subcode: 463, operation: 'CREATE_CAMPAIGN' });
  launch(rows, { api, logger });
  assert.equal(logger.errors.length, 1);
  const e = logger.errors[0];
  assert.equal(e.operation, 'CREATE_CAMPAIGN');
  assert.equal(e.code, '190/463');
  assert.match(e.suggestion, /token has expired/);
  assert.equal(e.campaign, 'Test Campaign A');
  assert.match(rows[0].values.error_log, /CREATE_CAMPAIGN: Error validating access token \[#190\/463\]/);
  assert.equal(api.objects.adset.length, 0, 'children are not attempted after a parent fails');
});

test('uncertain create is reconciled by name instead of being repeated', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  api.fail.createCampaign = (p, n) => (n === 1 ? 'uncertain-after-create' : null);
  const state = G.StateStore.memoryPendingStore();
  const { result } = launch(rows, { api, state });
  assert.equal(api.count('createCampaign'), 1, 'create was not repeated');
  assert.equal(api.objects.campaign.length, 1);
  assert.equal(rows[0].values.campaign_id, api.objects.campaign[0].id);
  assert.equal(rows[0].values.row_status, 'LAUNCHED');
  assert.equal(result.errors + result.needsReview, 0);
  assert.equal(state.listPending().length, 0, 'marker cleared');
});

test('uncertain create that cannot be confirmed => NEEDS REVIEW, marker kept, no blind retry', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  api.fail.createCampaign = () => new G.UncertainResultError('Network timeout', 'CREATE_CAMPAIGN'); // nothing created
  const state = G.StateStore.memoryPendingStore();
  const clock = fakeClock();
  const first = launch(rows, { api, state, clock });
  assert.equal(first.result.needsReview, 1);
  assert.equal(rows[0].values.row_status, 'NEEDS REVIEW');
  assert.equal(state.listPending().length, 1);

  // Immediately launching again must not create (marker too recent).
  delete api.fail.createCampaign;
  launch(rows, { api, state, clock, targets: [2] });
  assert.equal(api.objects.campaign.length, 0);

  // After the safe window, Meta still has no such campaign => it is created exactly once.
  clock.advance(G.LIMITS.RECONCILE_SAFE_AGE_MS + 1000);
  launch(rows, { api, state, clock, targets: [2] });
  assert.equal(api.objects.campaign.length, 1);
  assert.equal(rows[0].values.row_status, 'LAUNCHED');
  assert.equal(state.listPending().length, 0);
});

test('crash after create (marker left behind) is reconciled on the next run', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  const state = G.StateStore.memoryPendingStore();
  // Simulate: previous run created the campaign in Meta, then died before writing the ID.
  api.objects.campaign.push({ id: '120299', name: 'Test Campaign A', created_time: new Date(2026, 11, 3, 9, 59).toISOString(), payload: {} });
  state.setPending('C|test campaign a', { kind: 'campaign', name: 'Test Campaign A', startedAt: new Date(2026, 11, 3, 9, 59).getTime() });
  launch(rows, { api, state });
  assert.equal(api.count('createCampaign'), 0);
  assert.equal(rows[0].values.campaign_id, '120299');
});

test('several objects with the same name after an uncertain create => NEEDS REVIEW', () => {
  const rows = makeRows([baseRow()]);
  const api = new FakeMetaApi();
  const state = G.StateStore.memoryPendingStore();
  const t = new Date(2026, 11, 3, 9, 59);
  api.objects.campaign.push({ id: '1', name: 'Test Campaign A', created_time: t.toISOString(), payload: {} });
  api.objects.campaign.push({ id: '2', name: 'Test Campaign A', created_time: t.toISOString(), payload: {} });
  state.setPending('C|test campaign a', { kind: 'campaign', name: 'Test Campaign A', startedAt: t.getTime() });
  const { result } = launch(rows, { api, state });
  assert.equal(result.needsReview, 1);
  assert.match(rows[0].values.error_log, /2 campaigns named "Test Campaign A"/);
  assert.equal(api.count('createCampaign'), 0);
});

test('time budget: work stops before the limit and the rest is left for resume', () => {
  const rows = specExampleRows();
  const api = new FakeMetaApi();
  const clock = fakeClock();
  // Each create consumes 40 s of the 4.5 min budget.
  ['createCampaign', 'createAdSet', 'createCreative', 'createAd'].forEach(m => { api.fail[m] = () => { clock.advance(40000); return null; }; });
  const first = launch(rows, { api, clock });
  assert.equal(first.result.timedOut, true);
  assert.ok(first.result.pendingRows.length > 0);
  first.result.pendingRows.forEach(i => assert.equal(rows[i - 2].values.row_status, 'PROCESSING'));

  // Resume run (fresh clock) finishes without duplicates.
  ['createCampaign', 'createAdSet', 'createCreative', 'createAd'].forEach(m => { delete api.fail[m]; });
  const second = launch(rows, { api, targets: first.result.pendingRows });
  assert.equal(second.result.pendingRows.length, 0);
  assert.equal(api.objects.campaign.length, 2);
  assert.equal(api.objects.adset.length, 3);
  assert.equal(api.objects.ad.length, 5);
});

test('video ads wait for processing; unfinished videos are resumed without re-uploading', () => {
  const rows = makeRows([baseRow({ creative_type: 'VIDEO', image_url: '', video_url: 'https://cdn.example.com/v.mp4' })]);
  const api = new FakeMetaApi();
  api.videoStatuses = ['processing']; // never ready in this run
  const first = launch(rows, { api });
  assert.equal(first.result.pendingRows.length, 1);
  assert.equal(rows[0].values.row_status, 'PROCESSING');
  assert.match(rows[0].values.media_id, /^\d+$/);
  assert.equal(api.objects.ad.length, 0);

  api.videoStatuses = ['processing', 'ready'];
  const second = launch(rows, { api, targets: [2] });
  assert.equal(api.count('uploadVideoFromUrl'), 1, 'video uploaded once');
  assert.equal(second.result.launchedRows.length, 1);
  const creative = api.objects.creative[0].payload.object_story_spec.video_data;
  assert.equal(creative.video_id, rows[0].values.media_id);
  assert.equal(creative.image_url, 'https://thumbs.example.com/t.jpg');
});

test('preflight: inaccessible Page fails only the affected rows before any create', () => {
  const rows = makeRows([baseRow({ ad_name: 'A', page_id: '999999999' }), baseRow({ ad_name: 'B' })]);
  const { result, api } = launch(rows);
  assert.equal(rows[0].values.row_status, 'ERROR');
  assert.match(rows[0].values.error_log, /Page 999999999 is not accessible/);
  assert.equal(rows[1].values.row_status, 'LAUNCHED');
  assert.equal(api.objects.ad.length, 1);
  assert.equal(result.errors, 1);
});

test('preflight: a deleted parent campaign is reported instead of creating children under it', () => {
  const rows = makeRows([baseRow({ campaign_id: '5550001' })]);
  const api = new FakeMetaApi();
  api.objects.campaign.push({ id: '5550001', name: 'Test Campaign A', payload: {}, effective_status: 'DELETED' });
  launch(rows, { api });
  assert.equal(rows[0].values.row_status, 'ERROR');
  assert.match(rows[0].values.error_log, /DELETED in Meta/);
  assert.equal(api.objects.adset.length, 0);
});

test('verification writes effective_status from Meta into the row', () => {
  const rows = makeRows([baseRow({ ad_status: 'ACTIVE' })]);
  launch(rows);
  assert.match(rows[0].values.meta_verification, /^Campaign: PAUSED · Ad set: PAUSED · Ad: ACTIVE/);
});

test('launch plan counts new vs existing objects and ACTIVE objects for the confirmation', () => {
  const rows = specExampleRows();
  rows[0].values.campaign_id = '1'; rows[1].values.campaign_id = '1'; rows[2].values.campaign_id = '1';
  rows[3].values.ad_status = 'ACTIVE';
  const res = G.Validator.validate(rows, { now: new Date(2026, 11, 3) });
  const plan = G.LaunchEngine.plan(rows, rows.map(r => r.rowIndex), res.effByRow);
  assert.equal(plan.newCampaigns, 1);
  assert.equal(plan.existingCampaigns, 1);
  assert.equal(plan.newAdsets, 3);
  assert.equal(plan.ads, 5);
  assert.deepEqual([...plan.active], ['Ad "Ad 4"']);
});

test('all created objects default to PAUSED', () => {
  const rows = specExampleRows();
  const { api } = launch(rows);
  ['campaign', 'adset', 'ad'].forEach(k => api.objects[k].forEach(o => assert.equal(o.payload.status, 'PAUSED')));
});
