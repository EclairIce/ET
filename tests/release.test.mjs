import assert from 'node:assert/strict';
import test from 'node:test';
import { runChromeStore } from '../scripts/chrome-web-store.mjs';

const item = 'a'.repeat(32);
const name = 'publishers/sample-publisher/items/' + item;
const env = { CWS_PUBLISHER_ID: 'sample-publisher', CWS_ITEM_ID: item, CWS_ACCESS_TOKEN: 'sample-access-token' };
const version = '0.1.2';
const zip = Buffer.from('sample package');
const revision = (state, crxVersion) => ({ state, distributionChannels: [{ crxVersion }] });
const live = revision('PUBLISHED', '0.1.1');
const status = (submitted, lastAsyncUploadState) => ({
  name, publishedItemRevisionStatus: live, submittedItemRevisionStatus: submitted, lastAsyncUploadState
});

function responses(entries) {
  return async (url, options) => {
    const next = entries.shift();
    assert(next, 'Unexpected request to ' + url);
    const [suffix, value, verify] = next;
    assert(url.endsWith(suffix));
    verify?.(options);
    return value instanceof Response ? value : Response.json(value);
  };
}

test('Chrome submission sends the verified public ZIP and waits for async upload before requesting staged review', async () => {
  const calls = [
    [':fetchStatus', status()],
    ['/upload/v2/' + name + ':upload', { name, uploadState: 'IN_PROGRESS' }, options => {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer sample-access-token');
      assert.deepEqual(options.body, zip);
    }],
    [':fetchStatus', status(undefined, 'IN_PROGRESS')],
    [':fetchStatus', status(undefined, 'SUCCEEDED')],
    [':fetchStatus', status(undefined, 'SUCCEEDED')],
    [':publish', { state: 'PENDING_REVIEW' }, options => {
      assert.deepEqual(JSON.parse(options.body), { publishType: 'STAGED_PUBLISH' });
    }],
    [':fetchStatus', status(revision('PENDING_REVIEW', version))]
  ];
  const result = await runChromeStore('submit', version, {
    env, fetcher: responses(calls), wait: async () => {},
    release: async requested => {
      assert.equal(requested, version);
      return { bytes: zip, digest: 'sample-checksum' };
    }
  });
  assert.equal(calls.length, 0);
  assert.deepEqual(result.submitted, { state: 'PENDING_REVIEW', versions: [version] });
  assert.equal(result.sha256, 'sample-checksum');
});

test('running submit again for an approved version cannot publish it', async () => {
  const calls = [[':fetchStatus', status(revision('STAGED', version))]];
  const result = await runChromeStore('submit', version, { env, fetcher: responses(calls) });
  assert.equal(result.submitted.state, 'STAGED');
  assert.equal(calls.length, 0);
});

test('Chrome submission leaves another version under review and refuses a mismatched upload', async () => {
  const other = [[':fetchStatus', status(revision('PENDING_REVIEW', '0.1.3'))]];
  await assert.rejects(runChromeStore('submit', version, { env, fetcher: responses(other) }), /Another version/);
  assert.equal(other.length, 0);

  const mismatch = [
    [':fetchStatus', status()],
    [':upload', { name, crxVersion: '0.1.3', uploadState: 'SUCCEEDED' }]
  ];
  await assert.rejects(runChromeStore('submit', version, {
    env, fetcher: responses(mismatch), release: async () => ({ bytes: zip })
  }), /unexpected item or version/);
  assert.equal(mismatch.length, 0);
});

test('Chrome publication requires a staged revision with the requested version and verifies the published result', async () => {
  const other = [[':fetchStatus', status(revision('STAGED', '0.1.3'))]];
  await assert.rejects(runChromeStore('publish', version, { env, fetcher: responses(other) }), /STAGED state/);
  assert.equal(other.length, 0);
  const confirmed = [
    [':fetchStatus', status(revision('STAGED', version))],
    [':publish', { state: 'PUBLISHED' }, options => {
      assert.deepEqual(JSON.parse(options.body), { publishType: 'STAGED_PUBLISH' });
    }],
    [':fetchStatus', { name, publishedItemRevisionStatus: revision('PUBLISHED', version) }]
  ];
  const result = await runChromeStore('publish', version, { env, fetcher: responses(confirmed) });
  assert.deepEqual(result.published, { state: 'PUBLISHED', versions: [version] });
  assert.equal(confirmed.length, 0);
});

test('Chrome status can refresh an OAuth token without making a store write', async () => {
  const credentials = { ...env, CWS_ACCESS_TOKEN: undefined, CWS_CLIENT_ID: 'sample-id', CWS_CLIENT_SECRET: 'sample-secret', CWS_REFRESH_TOKEN: 'sample-refresh' };
  const calls = [
    ['oauth2.googleapis.com/token', { access_token: 'refreshed' }, options => {
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      assert.equal(options.body.get('refresh_token'), 'sample-refresh');
    }],
    [':fetchStatus', status(), options => {
      assert.equal(options.method, undefined);
      assert.equal(options.headers.Authorization, 'Bearer refreshed');
    }]
  ];
  const result = await runChromeStore('status', undefined, { env: credentials, fetcher: responses(calls) });
  assert.deepEqual(result.published, { state: 'PUBLISHED', versions: ['0.1.1'] });
  assert.equal(calls.length, 0);
});

test('Chrome cancellation checks the version, posts an empty body and verifies cancellation', async () => {
  for (const [state, result] of [['PENDING_REVIEW', revision('CANCELLED', version)], ['STAGED', undefined]]) {
    const calls = [
      [':fetchStatus', status(revision(state, version))],
      ['/v2/' + name + ':cancelSubmission', new Response(null, { status: 204 }), options => {
        assert.equal(options.method, 'POST');
        assert.equal(options.body, undefined);
        assert.equal(options.headers.Authorization, 'Bearer sample-access-token');
      }],
      [':fetchStatus', status(result)]
    ];
    const after = await runChromeStore('cancel', version, { env, fetcher: responses(calls) });
    assert.deepEqual(after.published, { state: 'PUBLISHED', versions: ['0.1.1'] });
    assert.equal(after.submitted?.state, result?.state);
    assert.equal(calls.length, 0);
  }
});

test('Chrome cancellation refuses unrelated, ambiguous, published and inactive versions without writing', async () => {
  const pending = revision('PENDING_REVIEW', version);
  const mixed = { ...pending, distributionChannels: [{ crxVersion: version }, { crxVersion: '0.1.3' }] };
  for (const before of [
    status(), status(revision('STAGED', '0.1.3')), status(revision('CANCELLED', version)),
    status({ state: 'PENDING_REVIEW' }), status(mixed), status(pending, 'IN_PROGRESS'),
    { ...status(pending), publishedItemRevisionStatus: revision('PUBLISHED', version) }
  ]) {
    const calls = [[':fetchStatus', before]];
    await assert.rejects(runChromeStore('cancel', version, { env, fetcher: responses(calls) }), /Cannot cancel/);
    assert.equal(calls.length, 0);
  }
});

test('Chrome cancellation does not retry a write if the submission is still pending or the API rejects it', async () => {
  const pending = status(revision('PENDING_REVIEW', version));
  const calls = [[':fetchStatus', pending], [':cancelSubmission', {}], [':fetchStatus', pending]];
  await assert.rejects(runChromeStore('cancel', version, { env, fetcher: responses(calls) }), /not confirmed/);
  assert.equal(calls.length, 0);
  const denied = [[':fetchStatus', pending], [':cancelSubmission', new Response(null, { status: 403 })]];
  await assert.rejects(runChromeStore('cancel', version, { env, fetcher: responses(denied) }), /HTTP 403/);
  assert.equal(denied.length, 0);
});
