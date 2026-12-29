import { chromium } from 'playwright';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

export async function startExtension(t, { viewport = { width: 1060, height: 740 }, args = [], locale = 'zh-CN', ignoreCertificateErrors = false, backForwardCache = false } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'et-browser-test-'));
  const extensionDirectory = resolve(process.env.ET_EXTENSION_DIR ?? 'dist');
  let context;
  t.after(async () => {
    if (context) await context.close();
    await rm(profile, { recursive: true, force: true });
  });
  const launch = { env: { ...process.env, LANGUAGE: locale.replaceAll('-', '_') } };
  if (process.platform === 'darwin') {
    // macOS gets Chrome's interface language from Cocoa. Drop Playwright's
    // about:blank argument so headless Chrome accepts the language argument.
    launch.executablePath = join(profile, 'chromium-launcher');
    launch.env.ED_TEST_CHROMIUM = chromium.executablePath();
    launch.env.ED_TEST_LANGUAGE = locale;
    await writeFile(launch.executablePath, '#!/bin/zsh\nexec "$ED_TEST_CHROMIUM" -AppleLanguages "($ED_TEST_LANGUAGE)" "\${@:#about:blank}"\n', { mode: 0o700 });
  }
  context = await chromium.launchPersistentContext(join(profile, 'browser'), {
    ...launch,
    channel: 'chromium',
    ignoreDefaultArgs: backForwardCache ? ['--disable-back-forward-cache'] : [],
    headless: true,
    viewport,
    args: [
      '--lang=' + locale,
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
  return { context, worker, extension, page: context.pages()[0] ?? await context.newPage() };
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
    async clickFloatingTool(label) {
      await page.mouse.move(5, 5);
      let hovered;
      await until(async () => {
        const position = await orbPosition();
        // Opening Chrome's side panel can resize the page after it is ready.
        if (!hovered || Math.hypot(position.x - hovered.x, position.y - hovered.y) > 1) {
          await page.mouse.move(position.x, position.y);
          hovered = position;
          return false;
        }
        return style('menu', 'function () { return !this.inert }');
      }, 'floating tool menu');
      const { x } = hovered;
      const menu = await findClass('menu');
      const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: menu.backendNodeId });
      const { result } = await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: 'function (label) { return Array.from(this.querySelectorAll("button")).find(button => button.textContent.trim() === label); }',
        arguments: [{ value: label }]
      });
      const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
      await cdp.send('Runtime.releaseObject', { objectId: result.objectId });
      await cdp.send('Runtime.releaseObject', { objectId: object.objectId });
      await until(async () => {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendNodeId });
        const targetX = (model.content[0] + model.content[4]) / 2, targetY = (model.content[1] + model.content[5]) / 2;
        if (Math.abs(targetX - x) < 80) return false;
        await page.mouse.click(targetX, targetY);
        return true;
      }, 'floating tool click target');
    },
    status: () => style('et-current-service', 'function () { return this.textContent }'),
    statusOpacity: () => style('et-current-service', 'function () { return Number(getComputedStyle(this).opacity) }'),
    notice: () => style('note', 'function () { return this.textContent }'),
    selectionNotice: () => style('note', 'function () { return { feedback: this.querySelector(".selection-feedback")?.textContent, copyFeedback: this.querySelectorAll(".selection-feedback")[1]?.textContent, translation: this.querySelector(".selection-result")?.textContent, buttons: [...this.querySelectorAll("button")].filter(button => !button.hidden).map(button => ({ label: button.textContent, disabled: button.disabled })) } }'),
    async clickSpeech(label) {
      const position = await until(() => style('note', `function () {
        const button = this.querySelector('button[aria-label="${label}"]');
        if (!button) return;
        const box = button.getBoundingClientRect();
        if (box.width) return [box.x + box.width / 2, box.y + box.height / 2];
      }`), 'speech button ' + label);
      await page.mouse.click(...position);
    },
    async clickNoticeButton(label) {
      const button = await until(async () => {
        const note = await findClass('note');
        return note && treeFind(note, node => node.nodeName === 'BUTTON' && node.children?.some(child => child.nodeValue === label));
      }, 'notice button ' + label);
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: button.backendNodeId });
      await page.mouse.click((model.content[0] + model.content[4]) / 2, (model.content[1] + model.content[5]) / 2);
    },
    async clickOrb() { const { x, y } = await orbPosition(); await page.mouse.click(x, y); }
  };
}
