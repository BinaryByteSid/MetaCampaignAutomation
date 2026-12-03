'use strict';
/* Unit tests: comparing launched objects with the sheet (SyncEngine). */
const test = require('node:test');
const assert = require('./assert');
const { G, NOW, baseRow, makeRows } = require('./harness');

const plain = o => JSON.parse(JSON.stringify(o));

test('targeting comparison ignores order and the extra fields Meta adds', () => {
  const ours = { geo_locations: { countries: ['IN'], cities: [{ key: '226' }, { key: '1' }] }, age_min: 25, age_max: 55,
    flexible_spec: [{ interests: [{ id: '2', name: 'B' }, { id: '1' }] }], targeting_automation: { advantage_audience: 0 } };
  const live = { geo_locations: { countries: ['IN'], cities: [{ key: '1', name: 'X', radius: 10, distance_unit: 'mile' }, { key: '226', name: 'Y' }],
    location_types: ['home', 'recent'] }, age_min: 25, age_max: 55, genders: [1, 2],
    flexible_spec: [{ interests: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }] }], brand_safety_content_filter_levels: ['FACEBOOK_STANDARD'] };
  assert.equal(G.SyncEngine.targetingKey(ours), G.SyncEngine.targetingKey(live));
  assert.notEqual(G.SyncEngine.targetingKey(ours), G.SyncEngine.targetingKey(Object.assign({}, live, { age_min: 30 })));
  assert.notEqual(G.SyncEngine.targetingKey(ours),
    G.SyncEngine.targetingKey(Object.assign({}, ours, { geo_locations: { countries: ['IN'], medium_geo_areas: [{ key: '2727942' }] } })));
});

test('creative comparison lists exactly what changed', () => {
  const spec = (over) => ({ page_id: '1', link_data: Object.assign({ link: 'https://a.com', message: 'm', name: 'h', image_hash: 'abc',
    call_to_action: { type: 'SHOP_NOW', value: { link: 'https://a.com' } } }, over || {}) });
  assert.deepEqual(plain(G.SyncEngine.creativeDiff(spec(), spec())), []);
  assert.deepEqual(plain(G.SyncEngine.creativeDiff(spec({ name: 'new' }), spec())), ['headline']);
  assert.deepEqual(plain(G.SyncEngine.creativeDiff(spec({ link: 'https://b.com', call_to_action: { type: 'LEARN_MORE', value: { link: 'https://b.com' } } }), spec())),
    ['landing page', 'call to action']);
  const video = { page_id: '1', video_data: { video_id: 'v', message: 'm', title: 't', call_to_action: { type: 'SHOP_NOW', value: { link: 'x' } } } };
  assert.deepEqual(plain(G.SyncEngine.creativeDiff(video, spec())), ['creative type']);
});

test('budget: amount changes are applied, switching the budget type is refused', () => {
  const e1 = G.SyncEngine.entry('campaign', '1', 'C');
  G.SyncEngine.budget(e1, { daily_budget: '100000' }, { daily_budget: '50000' }, 'INR', 'campaign');
  assert.deepEqual(plain(e1.changes), { daily_budget: '50000' });
  assert.match(e1.labels[0], /daily budget 1,000 INR → 500 INR/);

  const e2 = G.SyncEngine.entry('campaign', '1', 'C');
  G.SyncEngine.budget(e2, { daily_budget: '100000' }, { lifetime_budget: '900000' }, 'INR', 'campaign');
  assert.deepEqual(plain(e2.changes), {});
  assert.match(e2.problems[0], /cannot be switched/);
});

test('times from Meta (+0530) and from the sheet (+05:30) compare equal', () => {
  assert.ok(G.SyncEngine.sameTime('2026-12-10T23:59:59+0530', '2026-12-10T23:59:59+05:30'));
  assert.ok(!G.SyncEngine.sameTime('2026-12-10T23:59:59+0530', '2026-12-11T23:59:59+05:30'));
});

test('plan: an unchanged launched row produces no changes; edits produce exactly the changed fields', () => {
  const rows = makeRows([baseRow({ campaign_id: '111', adset_id: '222', ad_id: '333', creative_id: '444', media_id: 'hash1' })]);
  const res = G.Validator.validate(rows, { defaults: {}, now: NOW });
  const eff = res.effByRow[rows[0].rowIndex];
  const account = { currency: 'INR', timeZone: 'Asia/Kolkata' };
  // Build "live" objects from what the launch would have sent.
  const searches = { searchLocations: (q, t) => [{ key: '9', name: q, type: t[0], country_code: 'IN' }], searchInterests: q => [{ id: '6003', name: q }] };
  const spec = G.Targeting.resolve(eff, searches, {}).spec;
  const camp = G.Payloads.campaign(eff, account);
  const adset = G.Payloads.adset(eff, '111', spec, account, NOW);
  const creative = G.Payloads.creative(eff, { imageHash: 'hash1' });
  const live = {
    '111': Object.assign({ id: '111', effective_status: 'PAUSED' }, camp),
    '222': Object.assign({ id: '222', effective_status: 'PAUSED' }, adset),
    '333': { id: '333', name: eff.ad_name, status: 'PAUSED', effective_status: 'PAUSED', creative: { id: '444' } },
    '444': { id: '444', object_story_spec: creative.object_story_spec }
  };
  const api = Object.assign({ getObjects: ids => { const o = {}; ids.forEach(id => { o[id] = live[id]; }); return o; } }, searches);
  const plan = r => G.SyncEngine.plan({ allRows: r, targetRowIndexes: r.map(x => x.rowIndex), effByRow: G.Validator.validate(r, { defaults: {}, now: NOW }).effByRow,
    account, api, now: NOW });

  const same = plan(rows);
  assert.equal(same.count, 0, JSON.stringify(same.lines));
  assert.equal(same.problems.length, 0, JSON.stringify(same.problems));

  rows[0].values.adset_daily_budget = 750;
  rows[0].values.primary_text = 'Changed text';
  const changed = plan(rows);
  assert.equal(changed.count, 2, JSON.stringify(changed.lines));
  assert.deepEqual(Object.keys(changed.adsets['222'].changes), ['daily_budget']);
  assert.equal(changed.ads['333'].newCreative, true);
  assert.match(changed.lines.join('\n'), /new creative \(primary text\)/);
});

/* ------------------------- Interest groups ------------------------- */

test('interest groups: umbrella names expand to their comma-separated interests', () => {
  const groups = G.Targeting.parseGroups([['Fitness & Yoga', 'Physical fitness, Yoga', ''], ['Empty group', '', ''], ['', 'ignored', '']]);
  assert.deepEqual(plain(groups['fitness & yoga'].interests), ['Physical fitness', 'Yoga']);
  const x = G.Targeting.expandInterests('fitness & yoga; 6003139266461; Empty group', groups);
  assert.equal(x.interests, 'Physical fitness; Yoga; 6003139266461');
  assert.deepEqual(plain(x.groups), ['Fitness & Yoga', 'Empty group']);
  assert.deepEqual(plain(x.literal), ['6003139266461']);
  assert.deepEqual(plain(x.empty), ['Empty group']);
});

test('interest groups: effective values use the group interests; an empty group is a validation error', () => {
  const groups = G.Targeting.parseGroups([['Fitness & Yoga', 'Physical fitness, Yoga'], ['Nothing yet', '']]);
  const ok = makeRows([baseRow({ interests: 'Fitness & Yoga' })]);
  const res = G.Validator.validate(ok, { defaults: { interestGroups: groups }, now: NOW });
  assert.equal(res.effByRow[ok[0].rowIndex].interests, 'Physical fitness; Yoga');
  assert.equal(res.byRow[ok[0].rowIndex].errors.length, 0, JSON.stringify(res.byRow[ok[0].rowIndex].errors));

  const bad = makeRows([baseRow({ interests: 'Nothing yet' })]);
  const r2 = G.Validator.validate(bad, { defaults: { interestGroups: groups }, now: NOW });
  assert.match(r2.byRow[bad[0].rowIndex].errors.join(' '), /Interest group "Nothing yet" has no interests/);
});
