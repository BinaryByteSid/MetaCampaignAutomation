'use strict';
/**
 * End-to-end test of the real menu functions (Code.gs) against an in-memory
 * Google Sheets mock and a SIMULATED Graph API (tests/gas-mock.js).
 * This proves the glue code works; it is NOT evidence of a live Meta launch.
 */
const test = require('node:test');
const assert = require('./assert');
const vm = require('vm');
const { createContext } = require('./harness');
const { createServices } = require('./gas-mock');

const TOKEN = 'EAAG-simulated-token-abcdefghijklmnopqrstuvwxyz0123';

function setup() {
  const env = createServices({ token: TOKEN });
  const ctx = createContext(env.services);
  const run = code => vm.runInContext(code, ctx);
  run('setUpTemplate()');
  const saved = run(`saveCredentialsFromDialog(${JSON.stringify({
    token: TOKEN, adAccountId: 'act_111222333', version: 'v27.0', defaultPageId: '1234567890', defaultPixelId: '555666777'
  })})`);
  assert.equal(saved.ok, true, JSON.stringify(saved.errors));
  run('loadSampleData()');
  const sheet = env.ss.getSheetByName('Campaigns');
  const row = r => sheet.rowObject(r);
  return { env, run, sheet, row };
}

function allCellText(env) {
  return env.ss.getSheets().map(s => JSON.stringify(s.data)).join('\n');
}

test('template: all sheets and every column are created', () => {
  const { env, sheet } = setup();
  ['Campaigns', 'Error Log', 'Execution Log', 'Dashboard', 'Instructions', 'Targeting Lookup', '_Registry']
    .forEach(n => assert.ok(env.ss.getSheetByName(n), n));
  assert.equal(sheet.data[0].length, 52);
  assert.equal(env.ss.getSheetByName('_Registry').hidden, true);
  assert.match(String(env.ss.getSheetByName('Dashboard').data[4][0]), /^=IFERROR\(ROWS\(UNIQUE\(FILTER\('Campaigns'!A2:A/);
});

test('credentials: token stored in User Properties only, never echoed', () => {
  const { env, run } = setup();
  assert.equal(env.userProps.getProperty('META_ACCESS_TOKEN'), TOKEN);
  assert.equal(env.docProps.getProperty('META_ACCESS_TOKEN'), null);
  const status = run('getCredentialStatusForDialog()');
  assert.equal(status.hasToken, true);
  assert.ok(!JSON.stringify(status).includes(TOKEN));
  const bad = run(`saveCredentialsFromDialog({ adAccountId: 'abc', version: '27' })`);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);
});

test('connection test reports token, permissions, account and page', () => {
  const { env, run } = setup();
  run('testMetaConnection()');
  const a = env.alerts[env.alerts.length - 1];
  assert.match(a.title, /connection OK/);
  assert.match(a.msg, /Token valid/);
  assert.match(a.msg, /Ad account "Sandbox Ad Account".*ACTIVE.*INR/);
  assert.match(a.msg, /Default Page "Sample Wellness Page"/);
});

test('validate → launch → relaunch → verify: full flow with sample data', () => {
  const { env, run, row } = setup();

  // Validate
  run('validateAllRows()');
  for (let r = 2; r <= 6; r++) assert.equal(row(r).Status, 'READY TO LAUNCH', `row ${r}: ${row(r)['Error Log']}`);
  assert.equal(row(7).Status, 'ERROR');
  assert.match(row(7)['Error Log'], /Headline is required/);
  assert.ok(env.ss.getSheetByName('Error Log').getLastRow() >= 2, 'validation errors logged');
  assert.match(env.alerts[env.alerts.length - 1].msg, /Ready to launch: 5/);

  // Launch
  run('launchAllReady()');
  const confirm = env.alerts.find(a => a.title === 'Confirm launch to Meta');
  assert.match(confirm.msg, /Campaigns: 2 new/);
  assert.match(confirm.msg, /Ad sets: 3 new/);
  assert.match(confirm.msg, /Ads: 5 new/);
  assert.match(confirm.msg, /Nothing will be set ACTIVE/);
  assert.equal(env.graph.count('campaign'), 2);
  assert.equal(env.graph.count('adset'), 3);
  assert.equal(env.graph.count('creative'), 5);
  assert.equal(env.graph.count('ad'), 5);
  assert.equal(env.graph.count('video'), 1);
  for (let r = 2; r <= 6; r++) {
    const v = row(r);
    assert.equal(v.Status, 'LAUNCHED', `row ${r}: ${v['Error Log']}`);
    ['Campaign ID', 'Ad Set ID', 'Image Hash / Video ID', 'Creative ID', 'Ad ID'].forEach(h => assert.ok(v[h], `row ${r} ${h}`));
    assert.match(v['Meta Verification'], /^Campaign: PAUSED · Ad set: PAUSED · Ad: PAUSED/);
  }
  assert.equal(row(2)['Campaign ID'], row(3)['Campaign ID']);
  assert.equal(row(4)['Ad Set ID'], row(5)['Ad Set ID']);
  assert.notEqual(row(5)['Ad Set ID'], row(6)['Ad Set ID']);
  assert.equal(row(7).Status, 'ERROR');
  assert.match(env.alerts[env.alerts.length - 1].title, /^Launch finished$/);

  // The second campaign used ad-set budgets: sharing flag was sent explicitly.
  const campaignPosts = env.graph.requests.filter(q => /\/campaigns$/.test(q.url) && q.method === 'POST');
  assert.equal(campaignPosts.length, 2);
  assert.equal(campaignPosts[1].opts.payload.is_adset_budget_sharing_enabled, 'false');
  assert.equal(campaignPosts[0].opts.payload.daily_budget, '100000', '₹1000 → minor units');

  // Relaunch: nothing new.
  run('launchAllReady()');
  assert.match(env.alerts[env.alerts.length - 1].title, /Nothing to launch/);
  env.ss.setActiveSheet(env.ss.getSheetByName('Campaigns'));
  env.ss.selection = [[2, 5]];
  run('launchSelectedRows()');
  assert.equal(env.graph.count('campaign'), 2);
  assert.equal(env.graph.count('ad'), 5);

  // Registry + logs + dashboard.
  const reg = env.ss.getSheetByName('_Registry');
  assert.ok(reg.getLastRow() >= 1 + 2 + 3 + 5 + 5);
  const exec = env.ss.getSheetByName('Execution Log');
  const lines = exec.data.slice(1).map(r => r[11]);
  assert.ok(lines.some(l => /^SUCCESS: 2 campaign\(s\), 3 ad set\(s\), 5 ad\(s\) created/.test(l)), lines.join('\n'));
  const dash = env.ss.getSheetByName('Dashboard');
  const table = dash.data.slice(16).filter(r => r && r[0]);
  assert.equal(table.length, 3);
  assert.equal(table[0][6], 'LAUNCHED');

  // Targeting lookups recorded.
  assert.ok(env.ss.getSheetByName('Targeting Lookup').getLastRow() > 1);

  // Verify menu item.
  run('verifyLaunchedObjects()');
  assert.match(env.alerts[env.alerts.length - 1].msg, /All referenced objects exist in Meta/);

  // Secrets never reach a cell.
  assert.ok(!allCellText(env).includes(TOKEN));
});

test('cancelling the confirmation creates nothing', () => {
  const { env, run, row } = setup();
  run('validateAllRows()');
  env.answers.confirm = 'NO';
  run('launchAllReady()');
  assert.equal(env.graph.count('campaign'), 0);
  assert.equal(row(2).Status, 'READY TO LAUNCH');
});

test('ACTIVE objects need a second confirmation', () => {
  const { env, run, sheet } = setup();
  const col = sheet.data[0].indexOf('Ad Status') + 1;
  sheet.getRange(4, col).setValue('ACTIVE');
  run('validateAllRows()');
  run('launchAllReady()');
  assert.ok(env.alerts.some(a => a.title === 'Make objects ACTIVE?'));
  const ad = Object.values(env.graph.objects).find(o => o.kind === 'ad' && o.status === 'ACTIVE');
  assert.ok(ad, 'ad created ACTIVE after explicit confirmation');
});

test('invalid token: launch stops with a helpful message and nothing is created', () => {
  const { env, run } = setup();
  run('validateAllRows()');
  env.userProps.setProperty('META_ACCESS_TOKEN', 'EAAG-wrong-token-xxxxxxxxxxxxxxxxxxxx');
  run('launchAllReady()');
  const a = env.alerts[env.alerts.length - 1];
  assert.equal(a.title, 'Launch stopped');
  assert.match(a.msg, /Invalid OAuth access token/);
  assert.match(a.msg, /Configure API Credentials/);
  assert.equal(env.graph.count('campaign'), 0);
  const exec = env.ss.getSheetByName('Execution Log').data;
  assert.match(exec[exec.length - 1][11], /^FAILED/);
});

test('missing credentials are reported before any request', () => {
  const { env, run } = setup();
  env.userProps.deleteProperty('META_ACCESS_TOKEN');
  run('launchAllReady()');
  assert.match(env.alerts[env.alerts.length - 1].msg, /Missing access token/);
  assert.equal(env.graph.requests.length, 0);
});

test('editing a validated row sends it back to DRAFT; reset failed rows', () => {
  const { env, run, sheet, row } = setup();
  run('validateAllRows()');
  const col = sheet.data[0].indexOf('Headline') + 1;
  sheet.getRange(2, col).setValue('New headline');
  run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Campaigns').getRange(2, ${col}) })`);
  assert.equal(row(2).Status, 'DRAFT');
  run('resetFailedRows()');
  assert.equal(row(7).Status, 'DRAFT');
  assert.equal(row(7)['Error Log'], '');
});

/** Types a value into rows first..last of a column and fires onEdit like Sheets does. */
function edit(env, run, sheet, first, last, header, value) {
  const col = sheet.data[0].indexOf(header) + 1;
  for (let r = first; r <= last; r++) sheet.getRange(r, col).setValue(value);
  run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Campaigns').getRange(${first}, ${col}, ${last - first + 1}, 1) })`);
}

function launched() {
  const s = setup();
  s.run('validateAllRows()');
  s.run('launchAllReady()');
  for (let r = 2; r <= 6; r++) assert.equal(s.row(r).Status, 'LAUNCHED', `row ${r}: ${s.row(r)['Error Log']}`);
  return s;
}

test('editing launched rows updates the same objects in Meta (budget, name, headline) without creating duplicates', () => {
  const { env, run, sheet, row } = launched();
  const campaignId = row(2)['Campaign ID'];
  const adId = row(2)['Ad ID'];
  const oldCreative = row(2)['Creative ID'];

  edit(env, run, sheet, 2, 3, 'Campaign Daily Budget', 500);
  edit(env, run, sheet, 4, 5, 'Ad Set Name', 'Bengaluru Fitness Fans');
  edit(env, run, sheet, 2, 2, 'Headline', 'New Immunity Headline');
  for (let r = 2; r <= 5; r++) assert.equal(row(r).Status, 'UPDATE PENDING', `row ${r}`);
  assert.equal(row(6).Status, 'LAUNCHED', 'untouched rows stay LAUNCHED');

  run('validateAllRows()');
  assert.match(env.alerts[env.alerts.length - 1].msg, /Launched rows with changes to apply: 4/);

  const before = { campaign: env.graph.count('campaign'), adset: env.graph.count('adset'), ad: env.graph.count('ad'), creative: env.graph.count('creative') };
  run('launchAllReady()');
  const confirm = env.alerts.filter(a => a.title === 'Confirm launch to Meta').pop();
  assert.match(confirm.msg, /daily budget 1,000 INR → 500 INR/);
  assert.match(confirm.msg, /name Bengaluru Fitness Enthusiasts → Bengaluru Fitness Fans/);
  assert.match(confirm.msg, /new creative \(headline\)/);
  assert.match(confirm.msg, /Campaigns: 0 new/);

  // Same objects, updated in place; only the changed ad gets a new creative.
  assert.equal(env.graph.count('campaign'), before.campaign);
  assert.equal(env.graph.count('adset'), before.adset);
  assert.equal(env.graph.count('ad'), before.ad);
  assert.equal(env.graph.count('creative'), before.creative + 1);
  assert.equal(env.graph.objects[campaignId].body.daily_budget, '50000');
  assert.equal(env.graph.objects[row(4)['Ad Set ID']].name, 'Bengaluru Fitness Fans');
  const newCreative = row(2)['Creative ID'];
  assert.notEqual(newCreative, oldCreative);
  assert.equal(JSON.parse(env.graph.objects[adId].body.creative).creative_id, newCreative);
  assert.equal(row(2)['Ad ID'], adId, 'the ad keeps its ID');
  for (let r = 2; r <= 6; r++) assert.equal(row(r).Status, 'LAUNCHED', `row ${r}: ${row(r)['Error Log']}`);
  const done = env.alerts[env.alerts.length - 1];
  assert.equal(done.title, 'Launch finished');
  assert.match(done.msg, /Updated in Meta: 1 campaign\(s\), 1 ad set\(s\), 1 ad\(s\)/);

  // Launching the same rows again changes nothing.
  const updates = Object.values(env.graph.objects).reduce((n, o) => n + (o.updates || 0), 0);
  env.ss.setActiveSheet(env.ss.getSheetByName('Campaigns'));
  env.ss.selection = [[2, 5]];
  run('launchSelectedRows()');
  assert.match(env.alerts[env.alerts.length - 1].msg, /already match Meta/);
  assert.equal(Object.values(env.graph.objects).reduce((n, o) => n + (o.updates || 0), 0), updates);
  assert.equal(env.graph.count('creative'), before.creative + 1);
});

test('changing a launched ad to ACTIVE needs the second confirmation', () => {
  const { env, run, sheet, row } = launched();
  edit(env, run, sheet, 2, 2, 'Ad Status', 'ACTIVE');
  env.answers.confirm = 'YES';
  run('launchAllReady()');
  const second = env.alerts.find(a => a.title === 'Make objects ACTIVE?');
  assert.ok(second, 'second confirmation shown');
  assert.match(second.msg, /PAUSED → ACTIVE/);
  assert.equal(env.graph.objects[row(2)['Ad ID']].status, 'ACTIVE');
});

test('a change Meta does not allow after launch is reported and nothing is sent', () => {
  const { env, run, sheet, row } = launched();
  const adsetId = row(4)['Ad Set ID'];
  edit(env, run, sheet, 4, 6, 'Optimization Goal', 'LANDING_PAGE_VIEWS');
  run('launchAllReady()');
  const confirm = env.alerts.filter(a => a.title === 'Confirm launch to Meta').pop();
  assert.match(confirm.msg, /Cannot be changed after launch/);
  assert.equal(row(4).Status, 'ERROR');
  assert.match(row(4)['Error Log'], /optimization goal is LINK_CLICKS in Meta/);
  assert.equal(env.graph.objects[adsetId].updates || 0, 0);
  assert.equal(row(4)['Ad ID'] !== '', true, 'IDs are kept');

  // Putting the value back and resetting brings the row back to UPDATE PENDING, then LAUNCHED.
  edit(env, run, sheet, 4, 6, 'Optimization Goal', 'LINK_CLICKS');
  assert.equal(row(4).Status, 'UPDATE PENDING');
  run('launchAllReady()');
  assert.equal(row(4).Status, 'LAUNCHED', row(4)['Error Log']);
});

test('changing the image URL of a launched ad uploads the new image and switches the ad to a new creative', () => {
  const { env, run, sheet, row } = launched();
  const oldHash = row(4)['Image Hash / Video ID'];
  edit(env, run, sheet, 4, 4, 'Image URL', 'https://images.example.com/new-protein.jpg');
  assert.equal(row(4)['Image Hash / Video ID'], '', 'old hash cleared by onEdit');
  run('launchAllReady()');
  const confirm = env.alerts.filter(a => a.title === 'Confirm launch to Meta').pop();
  assert.match(confirm.msg, /new creative \(new image\)/);
  assert.equal(row(4).Status, 'LAUNCHED', row(4)['Error Log']);
  assert.ok(row(4)['Image Hash / Video ID']);
  const ad = env.graph.objects[row(4)['Ad ID']];
  assert.equal(JSON.parse(ad.body.creative).creative_id, row(4)['Creative ID']);
  assert.ok(oldHash);
});

test('interest groups: dropdown names on the Campaigns sheet resolve to the interests on the Interest Groups sheet', () => {
  const { env, run, sheet, row } = setup();
  const groups = env.ss.getSheetByName('Interest Groups');
  assert.ok(groups, 'Interest Groups sheet created');
  assert.deepEqual(groups.data.slice(1, 4).map(r => r[0]), ['Health & Wellness', 'Fitness & Yoga', 'Nutrition Seekers']);
  assert.equal(row(4).Interests, 'Fitness & Yoga');

  run('validateAllRows()');
  run('launchAllReady()');
  assert.equal(row(4).Status, 'LAUNCHED', row(4)['Error Log']);
  const searched = env.graph.requests.filter(q => /type=adinterest/.test(q.url)).map(q => new URL(q.url).searchParams.get('q'));
  assert.ok(searched.includes('Physical fitness') && searched.includes('Yoga'), searched.join(', '));
  assert.ok(!searched.includes('Fitness & Yoga'), 'the group name itself is never searched');

  // Changing the group flags the launched rows that use it, and the next launch updates their ad set targeting.
  const adsetId = row(4)['Ad Set ID'];
  groups.getRange(3, 2).setValue('Physical fitness, Yoga, Pilates');
  run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Interest Groups').getRange(3, 2) })`);
  assert.equal(row(4).Status, 'UPDATE PENDING');
  assert.equal(row(5).Status, 'UPDATE PENDING');
  assert.equal(row(2).Status, 'LAUNCHED', 'rows using other groups are untouched');
  run('launchAllReady()');
  const confirm = env.alerts.filter(a => a.title === 'Confirm launch to Meta').pop();
  assert.match(confirm.msg, /Ad set "Bengaluru Fitness Enthusiasts": targeting/);
  const t = JSON.parse(env.graph.objects[adsetId].body.targeting);
  assert.equal(t.flexible_spec[0].interests.length, 3);
  assert.equal(row(4).Status, 'LAUNCHED', row(4)['Error Log']);
});

test('menu builds without errors', () => {
  const { run } = setup();
  run('onOpen()');
});
