import { chromium } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export async function until(read, description, timeout = 8000) {
  const deadline = performance.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await pause(60);
  } while (performance.now() < deadline);
  throw new Error('Timed out: ' + description);
}

export async function startExtension(t, { viewport = { width: 1060, height: 740 }, args = [], ignoreCertificateErrors = false } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'et-browser-test-'));
  const extensionDirectory = resolve(process.env.ET_EXTENSION_DIR ?? 'dist');
  let context;
  t.after(async () => {
    if (context) await context.close();
    await rm(profile, { recursive: true, force: true });
  });
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport,
    args: [
      '--disable-extensions-except=' + extensionDirectory,
      '--load-extension=' + extensionDirectory,
      ...(ignoreCertificateErrors ? ['--ignore-certificate-errors'] : []),
      ...args
    ]
  });
  context.setDefaultTimeout(8000);
  // Each test explicitly registers the public routes it simulates.
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' || url.protocol === 'chrome-extension:') await route.continue();
    else await route.abort('blockedbyclient');
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const extension = new URL('./', worker.url()).href;
  return { context, worker, extension, page: context.pages()[0] };
}

function treeFind(node, predicate) {
  if (predicate(node)) return node;
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    const found = treeFind(child, predicate);
    if (found) return found;
  }
}

export async function pageTools(context, page) {
  const cdp = await context.newCDPSession(page);
  async function findClass(name) {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-et-ui]' });
    if (!nodeId) return undefined;
    const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: 4, pierce: true });
    return treeFind(node, candidate => candidate.attributes?.includes(name));
  }
  async function style(name, declaration) {
    const node = await findClass(name);
    if (!node) return undefined;
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: node.backendNodeId });
    const result = await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: declaration,
      returnByValue: true
    });
    await cdp.send('Runtime.releaseObject', { objectId: object.objectId });
    return result.result.value;
  }
  async function orbPosition() {
    const orb = await until(() => findClass('orb'), 'floating button');
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: orb.backendNodeId });
    return { x: (model.content[0] + model.content[4]) / 2, y: (model.content[1] + model.content[5]) / 2 };
  }
  return {
    cdp, orbPosition,
    cropVisible: async () => Boolean(await findClass('crop')),
    status: () => style('et-current-service', 'function () { return this.textContent }'),
    statusOpacity: () => style('et-current-service', 'function () { return Number(getComputedStyle(this).opacity) }'),
    async clickOrb() { const { x, y } = await orbPosition(); await page.mouse.click(x, y); }
  };
}
