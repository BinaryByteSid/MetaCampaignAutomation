'use strict';
/* Unit tests: validation engine (spec tests 4–10 and more). */
const test = require('node:test');
const assert = require('./assert');
const { G, NOW, DAY, baseRow, makeRows } = require('./harness');

function errorsFor(overrides, defaults) {
  const rows = makeRows([baseRow(overrides)]);
  return G.Validator.validate(rows, { defaults: defaults || {}, now: NOW }).byRow[2].errors;
}
function has(errors, re) { return errors.some(e => re.test(e)); }

test('a complete row has no errors', () => {
  assert.deepEqual(errorsFor({}), []);
});

test('4. missing campaign name', () => {
  assert.ok(has(errorsFor({ campaign_name: '' }), /Campaign Name is required/));
});

test('5. invalid objective', () => {
  assert.ok(has(errorsFor({ objective: 'CONVERSIONS' }), /Campaign Objective "CONVERSIONS" is not supported/));
});

test('5b. app promotion objective is rejected with an explanation', () => {
  assert.ok(has(errorsFor({ objective: 'OUTCOME_APP_PROMOTION' }), /App promotion campaigns need an app ID/));
});

test('6. zero budget (ad set and campaign level)', () => {
  assert.ok(has(errorsFor({ adset_daily_budget: 0 }), /Ad Set Daily Budget must be a number greater than zero/));
  assert.ok(has(errorsFor({ campaign_budget_type: 'DAILY', campaign_daily_budget: 0, adset_budget_type: '', adset_daily_budget: '' }),
    /Campaign Daily Budget must be a number greater than zero/));
});

test('6b. campaign budget and ad set budget cannot both be set', () => {
  const e = errorsFor({ campaign_budget_type: 'DAILY', campaign_daily_budget: 1000 });
  assert.ok(has(e, /leave Ad Set Budget Type \/ Daily \/ Lifetime budget blank/));
});

test('6c. missing ad set budget when the campaign has no budget', () => {
  assert.ok(has(errorsFor({ adset_budget_type: '' }), /Ad Set Budget Type is required/));
});

test('7. invalid date range', () => {
  const e = errorsFor({ start_date: new Date(NOW.getTime() + 10 * DAY), end_date: new Date(NOW.getTime() + 5 * DAY) });
  assert.ok(has(e, /End Date must be later than Start Date/));
  assert.ok(has(errorsFor({ end_date: new Date(NOW.getTime() - DAY) }), /End Date must be in the future/));
  assert.ok(has(errorsFor({ start_date: '2026-13-45' }), /Start Date is not a valid date/));
});

test('7b. lifetime budget needs an end date and ≥ 24 h', () => {
  assert.ok(has(errorsFor({ adset_budget_type: 'LIFETIME', adset_daily_budget: '', adset_lifetime_budget: 5000, end_date: '' }), /End Date is required for lifetime budgets/));
  assert.ok(has(errorsFor({
    adset_budget_type: 'LIFETIME', adset_daily_budget: '', adset_lifetime_budget: 5000,
    start_date: new Date(NOW.getTime() + DAY), end_date: new Date(NOW.getTime() + DAY + 3600 * 1000)
  }), /at least 24 hours/));
});

test('8. missing image URL for an IMAGE ad, missing video URL for a VIDEO ad', () => {
  assert.ok(has(errorsFor({ image_url: '' }), /Image URL is required for IMAGE ads/));
  assert.ok(has(errorsFor({ creative_type: 'VIDEO', image_url: '', video_url: '' }), /Video URL is required for VIDEO ads/));
});

test('9. missing headline and primary text', () => {
  const e = errorsFor({ headline: '', primary_text: '' });
  assert.ok(has(e, /Headline is required/));
  assert.ok(has(e, /Primary Text is required/));
});

test('10. invalid landing page URL', () => {
  assert.ok(has(errorsFor({ landing_page_url: 'example.com/no-scheme' }), /Landing Page URL must be a valid/));
  assert.ok(has(errorsFor({ landing_page_url: 'https://localhost' }), /Landing Page URL must be a valid/));
  assert.ok(has(errorsFor({ landing_page_url: '' }), /Landing Page URL is required/));
});

test('age, gender, location, placement and CTA checks', () => {
  assert.ok(has(errorsFor({ age_min: 12 }), /Age Min must be a whole number between 13 and 65/));
  assert.ok(has(errorsFor({ age_min: 40, age_max: 30 }), /Age Min cannot be greater than Age Max/));
  assert.ok(has(errorsFor({ gender: 'OTHER' }), /Gender "OTHER"/));
  assert.ok(has(errorsFor({ locations: '' }), /Locations is required/));
  assert.ok(has(errorsFor({ locations: 'zone:Mars' }), /Unknown location prefix/));
  assert.ok(has(errorsFor({ placements: 'facebook_feed, tiktok_feed' }), /Unknown placement "tiktok_feed"/));
  assert.ok(has(errorsFor({ cta_type: 'BUY_IT' }), /CTA Type "BUY_IT" is not supported/));
});

test('optimization goal must suit the objective; billing event must suit the goal', () => {
  assert.ok(has(errorsFor({ optimization_goal: 'REACH', objective: 'OUTCOME_LEADS' }), /not compatible with OUTCOME_LEADS/));
  assert.ok(has(errorsFor({ optimization_goal: 'LANDING_PAGE_VIEWS', billing_event: 'LINK_CLICKS' }), /Billing Event LINK_CLICKS can only be used/));
});

test('pixel goals require Pixel ID and conversion event (default Pixel ID is accepted)', () => {
  const e = errorsFor({ objective: 'OUTCOME_SALES', optimization_goal: 'OFFSITE_CONVERSIONS' });
  assert.ok(has(e, /Pixel ID is required/));
  assert.ok(has(e, /Conversion Event is required/));
  const ok = errorsFor({ objective: 'OUTCOME_SALES', optimization_goal: 'OFFSITE_CONVERSIONS', conversion_event: 'PURCHASE' }, { pixelId: '987654321' });
  assert.deepEqual(ok, []);
});

test('bid cap strategies need a bid amount', () => {
  assert.ok(has(errorsFor({ bid_strategy: 'COST_CAP' }), /Bid Amount is required for COST_CAP/));
});

test('special ad categories need a country, ages 18–65 and no gender targeting', () => {
  const e = errorsFor({ special_ad_categories: 'EMPLOYMENT', gender: 'MALE', age_min: 25 });
  assert.ok(has(e, /Special Ad Country is required/));
  assert.ok(has(e, /must target ages 18–65/));
  assert.ok(has(e, /cannot target by gender/));
});

test('Page ID is required unless a default is configured', () => {
  assert.ok(has(errorsFor({ page_id: '' }), /Page ID is required/));
  assert.deepEqual(errorsFor({ page_id: '' }, { pageId: '1234567890' }), []);
});

test('group consistency: rows of one campaign must agree on campaign fields', () => {
  const rows = makeRows([
    baseRow({ ad_name: 'A1' }),
    baseRow({ ad_name: 'A2', objective: 'OUTCOME_AWARENESS', optimization_goal: 'REACH' })
  ]);
  const r = G.Validator.validate(rows, { now: NOW });
  assert.ok(has(r.byRow[2].errors, /different Campaign Objective values in rows 2, 3/));
  assert.ok(has(r.byRow[3].errors, /different Campaign Objective values/));
});

test('group consistency: ad set fields and duplicate ad names', () => {
  const rows = makeRows([
    baseRow({ ad_name: 'Same', age_min: 18 }),
    baseRow({ ad_name: 'Same', age_min: 25 })
  ]);
  const r = G.Validator.validate(rows, { now: NOW });
  assert.ok(has(r.byRow[2].errors, /different Age Min values/));
  assert.ok(has(r.byRow[3].errors, /Duplicate Ad Name "Same"/));
});

test('numeric strings and numbers compare equal across grouped rows', () => {
  const rows = makeRows([baseRow({ ad_name: 'A', adset_daily_budget: 500 }), baseRow({ ad_name: 'B', adset_daily_budget: '500' })]);
  const r = G.Validator.validate(rows, { now: NOW });
  assert.deepEqual(r.byRow[2].errors, []);
  assert.deepEqual(r.byRow[3].errors, []);
});

test('copied launched rows are detected (duplicate Ad ID / conflicting campaign IDs)', () => {
  const rows = makeRows([
    baseRow({ ad_name: 'A', campaign_id: '120200000000000001', ad_id: '120200000000000009' }),
    baseRow({ ad_name: 'B', campaign_id: '120200000000000002', ad_id: '120200000000000009' })
  ]);
  const r = G.Validator.validate(rows, { now: NOW });
  assert.ok(has(r.byRow[3].errors, /Ad ID 120200000000000009 is also used in row 2/));
  assert.ok(has(r.byRow[2].errors, /reference different Campaign IDs/));
});

test('all problems are reported together (no stop at first error)', () => {
  const e = errorsFor({ campaign_name: '', headline: '', landing_page_url: 'bad', adset_daily_budget: 0, gender: 'X' });
  assert.ok(e.length >= 5, `expected ≥5 errors, got ${e.length}: ${e.join(' / ')}`);
});

test('readiness summary counts', () => {
  const rows = makeRows([
    baseRow({ ad_name: 'ok1' }),
    baseRow({ ad_name: 'bad', headline: '' }),
    baseRow({ ad_name: 'done', ad_id: '120200000000000123' })
  ]);
  const s = G.Validator.validate(rows, { now: NOW }).summary;
  assert.equal(s.ready, 1);
  assert.equal(s.invalid, 1);
  assert.equal(s.launched, 1);
  assert.equal(s.campaigns, 1);
  assert.equal(s.ads, 3);
});

test('sample data: launchable rows are valid once Page and Pixel defaults exist; demo row is invalid', () => {
  const sample = G.SampleData.rows(NOW).map(v => Object.assign({ request_id: Math.random().toString(36) }, v));
  const rows = sample.map((v, i) => ({ rowIndex: i + 2, values: v }));
  const r = G.Validator.validate(rows, { defaults: { pageId: '1234567890', pixelId: '987654321' }, now: NOW });
  for (let i = 2; i <= 6; i++) assert.deepEqual(r.byRow[i].errors, [], `sample row ${i}: ${r.byRow[i].errors.join(' / ')}`);
  const demo = r.byRow[7].errors;
  assert.ok(has(demo, /Headline is required/));
  assert.ok(has(demo, /Landing Page URL must be a valid/));
  assert.ok(has(demo, /End Date must be later than Start Date/));
  assert.ok(has(demo, /greater than zero/));
  const counts = G.RowModel.counts(rows.slice(0, 5));
  assert.deepEqual({ c: counts.campaigns, a: counts.adsets, d: counts.ads }, { c: 2, a: 3, d: 5 });
});
