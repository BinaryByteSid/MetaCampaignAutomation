'use strict';
/* Unit tests: targeting parsing / resolution and Marketing API request bodies. */
const test = require('node:test');
const assert = require('./assert');
const { G, NOW, baseRow, makeRows, FakeMetaApi } = require('./harness');

const plain = o => JSON.parse(JSON.stringify(o)); // normalise objects created inside the VM

function eff(overrides, defaults) {
  return G.RowModel.effective(makeRows([baseRow(overrides)])[0], defaults || {});
}

test('location parsing', () => {
  assert.deepEqual(plain(G.Targeting.parseLocation('in')), { kind: 'country', code: 'IN', input: 'in' });
  assert.deepEqual(plain(G.Targeting.parseLocation('city:Mumbai, IN')), { kind: 'search', type: 'city', query: 'Mumbai', country: 'IN', input: 'city:Mumbai, IN' });
  assert.deepEqual(plain(G.Targeting.parseLocation('region_key:1734')), { kind: 'key', type: 'region', key: '1734', input: 'region_key:1734' });
  assert.equal(G.Targeting.parseLocation('Mumbai, Maharashtra, IN').query, 'Mumbai, Maharashtra');
  assert.ok(G.Targeting.parseLocation('planet:Mars').error);
});

test('interest parsing never treats a name as an ID', () => {
  assert.equal(G.Targeting.parseInterest('6003139266461').kind, 'id');
  assert.equal(G.Targeting.parseInterest('6003139266461: Yoga').name, 'Yoga');
  assert.deepEqual(plain(G.Targeting.parseInterest('Health and wellness')), { kind: 'search', query: 'Health and wellness', input: 'Health and wellness' });
});

test('placements map to publisher_platforms and positions', () => {
  assert.equal(G.Targeting.parsePlacements('AUTOMATIC').automatic, true);
  const p = G.Targeting.parsePlacements('facebook_feed, instagram_feed, instagram_stories');
  assert.deepEqual(plain(p.spec), { publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed'], instagram_positions: ['stream', 'story'] });
  assert.ok(G.Targeting.parsePlacements('audience_network').errors.length, 'audience network alone is rejected');
});

test('interest picking prefers exact names; strict mode refuses fuzzy matches', () => {
  const results = [{ id: '1', name: 'Yoga retreats' }, { id: '2', name: 'Yoga' }];
  assert.equal(G.Targeting.pickInterest('yoga', results, false).item.id, '2');
  assert.equal(G.Targeting.pickInterest('Pilates', results, false).match, 'closest');
  assert.equal(G.Targeting.pickInterest('Pilates', results, true).item, null);
});

test('targeting is resolved through the Targeting Search API', () => {
  const api = new FakeMetaApi();
  const v = eff({ locations: 'IN; city:Mumbai, IN; region_key:1734', interests: 'Yoga; 6003139266461', age_min: 22, age_max: 45, gender: 'FEMALE',
    placements: 'facebook_feed, instagram_reels', advantage_audience: 'OFF' });
  const { spec, lookups } = G.Targeting.resolve(v, api, {});
  assert.equal(api.count('searchLocations'), 1);
  assert.equal(api.count('searchInterests'), 1);
  assert.deepEqual(plain(spec), {
    geo_locations: { countries: ['IN'], regions: [{ key: '1734' }], cities: [{ key: '226' }] },
    age_min: 22, age_max: 45, genders: [2],
    flexible_spec: [{ interests: [{ id: '6003100004', name: 'Yoga' }, { id: '6003139266461' }] }],
    publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed'], instagram_positions: ['reels'],
    targeting_automation: { advantage_audience: 0 }
  });
  assert.equal(lookups.length, 5);
});

test('city: also accepts Meta medium_geo_area / subcity results (New Delhi)', () => {
  const api = new FakeMetaApi();
  let askedTypes = null;
  // Shape of Meta's real reply for "New Delhi": no "city", a medium_geo_area plus neighbourhoods.
  api.searchLocations = (q, types) => {
    askedTypes = types;
    return [
      { key: '2806239', name: 'Connaught Place', type: 'neighborhood', country_code: 'IN', region: 'Delhi' },
      { key: '2727942', name: 'New Delhi', type: 'medium_geo_area', country_code: 'IN', region: 'Delhi' }
    ].filter(r => types.indexOf(r.type) >= 0);
  };
  const { spec, lookups } = G.Targeting.resolve(eff({ locations: 'city:New Delhi, IN', interests: '' }), api, {});
  assert.deepEqual(plain(askedTypes), ['city', 'medium_geo_area', 'subcity']);
  assert.deepEqual(plain(spec.geo_locations), { medium_geo_areas: [{ key: '2727942' }] });
  assert.equal(lookups[0].match, 'exact');
  assert.equal(lookups[0].type, 'medium_geo_area');
});

test('a real city is preferred over a medium_geo_area with the same name', () => {
  const parsed = G.Targeting.parseLocation('city:Pune, IN');
  const pick = G.Targeting.pickLocation(parsed, [
    { key: '9', name: 'Pune', type: 'medium_geo_area', country_code: 'IN' },
    { key: '1', name: 'Pune', type: 'city', country_code: 'IN' }
  ]);
  assert.equal(pick.item.key, '1');
});

test('area key prefixes go to the matching geo_locations field', () => {
  const api = new FakeMetaApi();
  const { spec } = G.Targeting.resolve(eff({ locations: 'medium_geo_area_key:2727942; neighborhood_key:2806239; subcity_key:5', interests: '' }), api, {});
  assert.deepEqual(plain(spec.geo_locations), { medium_geo_areas: [{ key: '2727942' }], subcities: [{ key: '5' }], neighborhoods: [{ key: '2806239' }] });
  assert.equal(api.count('searchLocations'), 0);
});

test('unresolvable targeting raises a validation error with suggestions', () => {
  const api = new FakeMetaApi();
  api.searchInterests = () => [];
  assert.throws(() => G.Targeting.resolve(eff({ interests: 'Nonexistent interest' }), api, {}), /has no match in Meta's interest search/);
});

test('campaign payload: ad-set budgets => no campaign budget + explicit budget sharing flag', () => {
  const p = plain(G.Payloads.campaign(eff({}), { currency: 'INR' }));
  assert.deepEqual(p, { name: 'Test Campaign A', objective: 'OUTCOME_TRAFFIC', status: 'PAUSED', buying_type: 'AUCTION',
    special_ad_categories: [], is_adset_budget_sharing_enabled: false });
});

test('campaign payload: campaign budget in minor units with bid strategy', () => {
  const p = plain(G.Payloads.campaign(eff({ campaign_budget_type: 'DAILY', campaign_daily_budget: 1000 }), { currency: 'INR' }));
  assert.equal(p.daily_budget, '100000');
  assert.equal(p.bid_strategy, 'LOWEST_COST_WITHOUT_CAP');
  assert.equal(p.is_adset_budget_sharing_enabled, undefined);
  const jpy = plain(G.Payloads.campaign(eff({ campaign_budget_type: 'DAILY', campaign_daily_budget: 1000 }), { currency: 'JPY' }));
  assert.equal(jpy.daily_budget, '1000', 'zero-decimal currency');
});

test('campaign payload: special ad category with country', () => {
  const p = plain(G.Payloads.campaign(eff({ special_ad_categories: 'EMPLOYMENT', special_ad_country: 'in' }), { currency: 'INR' }));
  assert.deepEqual(p.special_ad_categories, ['EMPLOYMENT']);
  assert.deepEqual(p.special_ad_category_country, ['IN']);
});

test('ad set payload: budget, schedule, destination, promoted object', () => {
  const targeting = { geo_locations: { countries: ['IN'] } };
  const p = plain(G.Payloads.adset(eff({}), '1202000', targeting, { currency: 'INR', timeZone: 'Asia/Kolkata' }, NOW));
  assert.equal(p.campaign_id, '1202000');
  assert.equal(p.daily_budget, '50000');
  assert.equal(p.bid_strategy, 'LOWEST_COST_WITHOUT_CAP');
  assert.equal(p.optimization_goal, 'LINK_CLICKS');
  assert.equal(p.billing_event, 'IMPRESSIONS');
  assert.equal(p.destination_type, 'WEBSITE');
  assert.equal(p.status, 'PAUSED');
  assert.ok(p.start_time && p.end_time);
  assert.deepEqual(p.targeting, targeting);

  const sales = plain(G.Payloads.adset(eff({ objective: 'OUTCOME_SALES', optimization_goal: 'OFFSITE_CONVERSIONS', pixel_id: '555555', conversion_event: 'PURCHASE',
    campaign_budget_type: 'DAILY', campaign_daily_budget: 1000, adset_budget_type: '', adset_daily_budget: '' }), '1', targeting, { currency: 'INR' }, NOW));
  assert.deepEqual(sales.promoted_object, { pixel_id: '555555', custom_event_type: 'PURCHASE' });
  assert.equal(sales.daily_budget, undefined, 'CBO: no ad set budget');
  assert.equal(sales.bid_strategy, undefined, 'CBO: bid strategy lives on the campaign');
});

test('ad set payload: past start date is omitted (starts immediately); date-only end = end of day', () => {
  const p = plain(G.Payloads.adset(eff({ start_date: new Date(2020, 0, 1), end_date: '2027-01-15' }), '1', {}, { currency: 'INR' }, NOW));
  assert.equal(p.start_time, undefined);
  assert.match(p.end_time, /^2027-01-15T23:59:00/);
});

test('creative payload: image link ad with Page and Instagram identity', () => {
  const p = plain(G.Payloads.creative(eff({ instagram_account_id: '17841400000000' }), { imageHash: 'abc123' }));
  assert.deepEqual(p.object_story_spec, {
    page_id: '1234567890', instagram_user_id: '17841400000000',
    link_data: { link: 'https://example.com/p', message: 'Primary text', name: 'Headline', image_hash: 'abc123',
      call_to_action: { type: 'SHOP_NOW', value: { link: 'https://example.com/p' } }, description: 'Description' }
  });
});

test('creative payload: video ad with thumbnail', () => {
  const p = plain(G.Payloads.creative(eff({ creative_type: 'VIDEO' }), { videoId: '999', thumbnailUrl: 'https://t/x.jpg' }));
  assert.deepEqual(p.object_story_spec.video_data, {
    video_id: '999', message: 'Primary text', title: 'Headline', image_url: 'https://t/x.jpg', link_description: 'Description',
    call_to_action: { type: 'SHOP_NOW', value: { link: 'https://example.com/p' } }
  });
});

test('ad payload references ad set and creative, PAUSED by default', () => {
  assert.deepEqual(plain(G.Payloads.ad(eff({}), '11', '22')), { name: 'Ad 1', adset_id: '11', creative: { creative_id: '22' }, status: 'PAUSED' });
});
