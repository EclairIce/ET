import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { checkVersion, publicRelease } from './release.mjs';

const api = 'https://chromewebstore.googleapis.com';
const help = 'Usage: npm run release:chrome -- [status | submit <X.Y.Z> | publish <X.Y.Z> | cancel <X.Y.Z>]';
const blockedRevision = new Set(['PENDING_REVIEW', 'STAGED']);
const versions = revision => revision?.distributionChannels?.map(channel => channel.crxVersion) ?? [];

function itemName(env) {
  const { CWS_PUBLISHER_ID: publisher, CWS_ITEM_ID: item } = env;
  if (!publisher || !/^[A-Za-z0-9-]+$/.test(publisher) || !/^[a-p]{32}$/.test(item ?? '')) {
    throw new Error('Set CWS_PUBLISHER_ID and CWS_ITEM_ID for the existing Chrome Web Store item.');
  }
  return 'publishers/' + publisher + '/items/' + item;
}

async function requestJson(fetcher, url, options, { allowEmpty = false } = {}) {
  const response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(35_000) });
  const data = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = data?.error?.message ?? data?.error_description;
    throw new Error('Chrome Web Store API returned HTTP ' + response.status + (message ? ' — ' + message : ''));
  }
  if (!data && !allowEmpty) throw new Error('Chrome Web Store API returned no JSON. Check the item status before retrying.');
  return data;
}

async function accessToken(fetcher, env) {
  if (env.CWS_ACCESS_TOKEN) return env.CWS_ACCESS_TOKEN.trim();
  const { CWS_CLIENT_ID: clientId, CWS_CLIENT_SECRET: clientSecret, CWS_REFRESH_TOKEN: refreshToken } = env;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Set CWS_ACCESS_TOKEN, or configure CWS_CLIENT_ID, CWS_CLIENT_SECRET and CWS_REFRESH_TOKEN.');
  }
  const data = await requestJson(fetcher, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })
  });
  if (!data.access_token) throw new Error('Google returned no access token.');
  return data.access_token;
}

function display(status) {
  const revision = entry => entry ? { state: entry.state, versions: versions(entry) } : null;
  return {
    item: status.name,
    published: revision(status.publishedItemRevisionStatus),
    submitted: revision(status.submittedItemRevisionStatus),
    lastAsyncUploadState: status.lastAsyncUploadState ?? null,
    warned: status.warned ?? false,
    takenDown: status.takenDown ?? false
  };
}

export async function runChromeStore(action, version, {
  env = process.env, fetcher = fetch, release = publicRelease, wait = delay
} = {}) {
  if (!['status', 'submit', 'publish', 'cancel'].includes(action) || (action === 'status' && version !== undefined)) {
    throw new Error(help);
  }
  if (action !== 'status') checkVersion(version);

  const name = itemName(env);
  const token = await accessToken(fetcher, env);
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  const status = async () => {
    const response = await requestJson(fetcher, api + '/v2/' + name + ':fetchStatus', { headers });
    if (response.name !== name) throw new Error('Chrome Web Store returned a different item.');
    return response;
  };
  const publish = () => requestJson(fetcher, api + '/v2/' + name + ':publish', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    // The same request submits a draft for review or publishes an already staged revision.
    body: JSON.stringify({ publishType: 'STAGED_PUBLISH' })
  });

  const before = await status();
  const pending = before.submittedItemRevisionStatus;
  const published = versions(before.publishedItemRevisionStatus);
  if (action === 'cancel') {
    // The API cancels the item's current submission, without a version parameter.
    const submitted = versions(pending);
    if (!blockedRevision.has(pending?.state) || !submitted.length || submitted.some(v => v !== version)
      || published.includes(version) || before.lastAsyncUploadState === 'IN_PROGRESS') {
      throw new Error('Cannot cancel: check the active submission version, publication and upload status.');
    }
    await requestJson(fetcher, api + '/v2/' + name + ':cancelSubmission', { method: 'POST', headers }, { allowEmpty: true });
    const after = await status();
    const remaining = after.submittedItemRevisionStatus;
    if ((remaining != null && (remaining.state !== 'CANCELLED' || versions(remaining).some(v => v !== version)))
      || versions(after.publishedItemRevisionStatus).includes(version)) {
      throw new Error('Cancellation is not confirmed. Check status before retrying.');
    }
    return display(after);
  }
  if (action === 'status' || published.includes(version)) return display(before);

  if (action === 'publish') {
    if (pending?.state !== 'STAGED' || !versions(pending).includes(version)) {
      throw new Error('Only the requested version in STAGED state can be published. Check status first.');
    }
    await publish();
    const after = await status();
    if (!versions(after.publishedItemRevisionStatus).includes(version)) {
      throw new Error('Publication is not confirmed yet. Check status before retrying.');
    }
    return display(after);
  }

  if (blockedRevision.has(pending?.state)) {
    if (versions(pending).includes(version)) return display(before);
    throw new Error('Another version is awaiting review or staged. Resolve it in the dashboard first.');
  }
  if (before.lastAsyncUploadState === 'IN_PROGRESS') throw new Error('A Chrome Web Store upload is still processing.');

  const { bytes, digest } = await release(version);
  const uploaded = await requestJson(fetcher, api + '/upload/v2/' + name + ':upload', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/zip' }, body: bytes
  });
  if (uploaded.name !== name || (uploaded.uploadState === 'SUCCEEDED' && uploaded.crxVersion !== version)) {
    throw new Error('The store reported an unexpected item or version. Check the dashboard before submitting.');
  }
  let uploadState = uploaded.uploadState;
  for (let attempt = 0; attempt < 30 && uploadState === 'IN_PROGRESS'; attempt++) {
    await wait(2000);
    uploadState = (await status()).lastAsyncUploadState;
  }
  if (uploadState !== 'SUCCEEDED') throw new Error('Upload not confirmed (' + (uploadState ?? 'unknown') + '). Check status before retrying.');

  const ready = await status();
  if (blockedRevision.has(ready.submittedItemRevisionStatus?.state)) {
    throw new Error('The submission changed during upload. Check the dashboard before continuing.');
  }
  const result = await publish();
  const after = await status();
  const submitted = after.submittedItemRevisionStatus;
  if (!blockedRevision.has(submitted?.state) || !versions(submitted).includes(version)) {
    throw new Error('Review submission is not confirmed yet. Check status before retrying.');
  }
  return { ...display(after), sha256: digest, warnings: result.warningInfo?.warnings ?? [] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, version, extra] = process.argv.slice(2);
    if (extra) throw new Error(help);
    if (!action || action === '--help') console.log(help);
    else console.log(JSON.stringify(await runChromeStore(action, version), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
