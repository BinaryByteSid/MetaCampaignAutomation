'use strict';
/* Unit tests: HTTP client behaviour (retries, uncertainty, token handling, error classification). */
const test = require('node:test');
const assert = require('./assert');
const { G } = require('./harness');

const TOKEN = 'EAAB-test-token-0123456789abcdefghij';

function response(code, body, headers) {
  return {
    getResponseCode: () => code,
    getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)),
    getHeaders: () => headers || {}
  };
}

function client(script, extra) {
  const requests = [];
  const sleeps = [];
  const api = G.MetaApi.create(Object.assign({ token: TOKEN, adAccountId: '123456789' }, extra || {}), {
    fetch: (url, opts) => {
      requests.push({ url, opts });
      const next = script.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: ms => sleeps.push(ms),
    hmacHex: () => 'proofhex',
    base64: () => 'BASE64'
  });
  return { api, requests, sleeps };
}

test('token is sent in the Authorization header, never in the URL', () => {
  const { api, requests } = client([response(200, { id: '1', name: 'Me' })]);
  api.me();
  assert.equal(requests[0].opts.headers.Authorization, 'Bearer ' + TOKEN);
  assert.ok(!requests[0].url.includes(TOKEN));
  assert.match(requests[0].url, /^https:\/\/graph\.facebook\.com\/v27\.0\/me\?fields=id%2Cname$/);
});

test('ad account ID is normalised and API version is configurable', () => {
  const { api, requests } = client([response(200, { id: '42' })], { adAccountId: 'act_555', version: 'v26.0' });
  api.createCampaign({ name: 'X', special_ad_categories: [] });
  assert.equal(requests[0].url, 'https://graph.facebook.com/v26.0/act_555/campaigns');
  assert.equal(requests[0].opts.payload.special_ad_categories, '[]', 'objects are JSON-encoded');
});

test('appsecret_proof is added when an app secret is configured', () => {
  const { api, requests } = client([response(200, { id: '1' })], { appSecret: 'secret-value-123' });
  api.me();
  assert.match(requests[0].url, /appsecret_proof=proofhex/);
});

test('create is retried when Meta rejects it with a rate-limit error (nothing was created)', () => {
  const { api, requests, sleeps } = client([
    response(400, { error: { message: 'User request limit reached', code: 17 } }),
    response(200, { id: '777' })
  ]);
  assert.equal(api.createCampaign({ name: 'X' }), '777');
  assert.equal(requests.length, 2);
  assert.equal(sleeps.length, 1);
});

test('create is NOT retried after a network failure: outcome is uncertain', () => {
  const { api, requests } = client([new Error('Timeout'), response(200, { id: '1' })]);
  assert.throws(() => api.createCampaign({ name: 'X' }), err => err.uncertain === true && err.name === 'UncertainResultError');
  assert.equal(requests.length, 1);
});

test('create with 5xx and no Graph error body is uncertain', () => {
  const { api } = client([response(502, '<html>Bad gateway</html>')]);
  assert.throws(() => api.createAd({ name: 'X' }), err => err.uncertain === true);
});

test('GET is retried after network failures', () => {
  const { api, requests } = client([new Error('DNS'), new Error('Reset'), response(200, { id: '1', name: 'x' })]);
  assert.equal(api.me().id, '1');
  assert.equal(requests.length, 3);
});

test('permanent errors are not retried and carry a suggestion', () => {
  const { api, requests } = client([response(400, { error: { message: 'Invalid OAuth access token.', code: 190, error_subcode: 463, fbtrace_id: 'abc' } })]);
  assert.throws(() => api.createCampaign({ name: 'X' }), err => {
    assert.equal(err.code, 190);
    assert.equal(err.category, 'AUTH');
    assert.match(err.suggestion, /expired/);
    return true;
  });
  assert.equal(requests.length, 1);
});

test('error_user_msg is included in the message', () => {
  const { api } = client([response(400, { error: { message: 'Invalid parameter', code: 100, error_user_title: 'Budget too low', error_user_msg: 'Daily budget must be at least ₹89.' } })]);
  assert.throws(() => api.createAdSet({}), err => /Budget too low: Daily budget must be at least ₹89/.test(err.message) && err.category === 'BUDGET');
});

test('tokens are redacted from error text', () => {
  const { api } = client([response(400, { error: { message: `Bad token ${TOKEN}`, code: 100 } })]);
  assert.throws(() => api.createAd({}), err => !err.message.includes(TOKEN) && err.message.includes('[REDACTED]'));
  assert.equal(G.Util.redact('https://x/?access_token=abc&y=1'), 'https://x/?access_token=[REDACTED]&y=1');
});

test('missing ID in a success response is treated as uncertain', () => {
  const { api } = client([response(200, { success: true })]);
  assert.throws(() => api.createAd({}), err => err.uncertain === true);
});

test('image upload returns the hash from the adimages response', () => {
  const imageResp = {
    getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'image/jpeg' }), getContent: () => [1, 2, 3]
  };
  const { api, requests } = client([imageResp, response(200, { images: { bytes: { hash: 'h4sh', url: 'https://x' } } })]);
  assert.equal(api.uploadImageFromUrl('https://cdn.example.com/a.jpg'), 'h4sh');
  assert.equal(requests[0].opts.headers, undefined, 'token is not sent to third-party image hosts');
  assert.equal(requests[1].opts.payload.bytes, 'BASE64');
});

test('image upload rejects non-image URLs', () => {
  const page = { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'text/html' }), getContent: () => [] };
  const { api } = client([page]);
  assert.throws(() => api.uploadImageFromUrl('https://example.com/page'), /does not point to an image/);
});

test('video upload goes to graph-video host with file_url', () => {
  const { api, requests } = client([response(200, { id: 'vid1' })]);
  assert.equal(api.uploadVideoFromUrl('https://cdn.example.com/v.mp4', 'Ad'), 'vid1');
  assert.match(requests[0].url, /^https:\/\/graph-video\.facebook\.com\/v27\.0\/act_123456789\/advideos$/);
  assert.equal(requests[0].opts.payload.file_url, 'https://cdn.example.com/v.mp4');
});

test('verification uses a batch request (no legacy ?ids= lookups)', () => {
  const { api, requests } = client([response(200, [
    { code: 200, body: JSON.stringify({ id: '1', effective_status: 'PAUSED' }) },
    { code: 404, body: JSON.stringify({ error: { message: 'Not found' } }) }
  ])]);
  const out = api.getObjects(['1', '2'], 'id,effective_status');
  assert.equal(out['1'].effective_status, 'PAUSED');
  assert.equal(out['2'].error, 'Not found');
  assert.ok(!requests[0].url.includes('ids='));
  assert.equal(JSON.parse(requests[0].opts.payload.batch).length, 2);
});

test('error classification', () => {
  const c = e => G.MetaErrors.classify(e);
  assert.equal(c({ code: 80004 }).category, 'RATE_LIMIT');
  assert.equal(c({ code: 2 }).transient, true);
  assert.equal(c({ code: 200 }).category, 'PERMISSION');
  assert.equal(c({ code: 2635 }).category, 'API_VERSION');
  assert.equal(c({ code: 100, subcode: 1885183 }).category, 'APP_MODE');
  assert.equal(c({ code: 100, message: 'No payment method' }).category, 'BILLING');
  assert.equal(c({ code: 100 }).transient, false);
});
