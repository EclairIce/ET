import assert from 'node:assert/strict';
import { createServer as tlsServer } from 'node:https';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { pageTools, startExtension, until } from './browser.mjs';

async function listen(t, server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return server.address().port;
}

async function localAI(t, requests, reply) {
  const folder = await mkdtemp(join(tmpdir(), 'et-fixture-tls-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const key = join(folder, 'key.pem'), cert = join(folder, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });

  const server = tlsServer({ key: await readFile(key), cert: await readFile(cert) }, async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions');
      const bytes = [];
      for await (const chunk of request) bytes.push(chunk);
      const payload = JSON.parse(Buffer.concat(bytes).toString('utf8'));
      requests.push(payload);

      const body = payload.messages[1].content;
      let result;
      if (Array.isArray(body)) {
        result = { blocks: [{ source: '25 books', translation: '25 本书' }], notes: [] };
      } else {
        const blocks = JSON.parse(body);
        result = blocks.some(block => block.id.startsWith('p'))
          ? { items: blocks.map(block => ({ id: block.id, translatedText: 'AI 网页译文' })) }
          : { overview: '这篇文章有 25 本书。', points: [{ point: '25 本书', blockIds: ['s0', 'selection'], quote: '25 books' }] };
      }
      const answer = reply ? await reply(payload, result) : result;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { total_tokens: 12 } }));
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  return 'https://127.0.0.1:' + await listen(t, server) + '/v1';
}

// Chrome reports the native side panel as a separate CDP target.
async function nativeSidePanel(cdp, url) {
  const target = await until(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    return targetInfos.find(item => item.url === url);
  }, 'native side panel');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  const responses = new Map();
  let sequence = 0;
  cdp.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId !== sessionId) return;
    const packet = JSON.parse(event.message);
    responses.get(packet.id)?.(packet);
  });
  return async function evaluate(expression, awaitPromise = false) {
    const id = ++sequence;
    let finish;
    const response = new Promise(resolve => { finish = resolve; });
    responses.set(id, finish);
    try {
      await cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise } })
      });
      const packet = await Promise.race([
        response,
        pause(5500, null, { ref: false }).then(() => { throw new Error('Side panel evaluation timed out'); })
      ]);
      if (packet.error || packet.result.exceptionDetails) throw new Error(JSON.stringify(packet));
      return packet.result.result.value;
    } finally { responses.delete(id); }
  };
}

function buttonQuery(label) {
  return '[...document.querySelectorAll("button")].find(e=>e.textContent.trim()===' + JSON.stringify(label) + '&&!e.disabled)';
}

test('AI previews require confirmation; prompts, crop and explicit auto mode reach the selected service', { timeout: 60000 }, async t => {
  const { context, page, worker, extension } = await startExtension(t, {
    viewport: null, ignoreCertificateErrors: true, args: ['--window-size=1100,880', '--force-device-scale-factor=1']
  });
  const requests = [];
  let nextVisionReply;
  const endpoint = await localAI(t, requests, async (payload, result) => {
    if (Array.isArray(payload.messages[1].content) && nextVisionReply) {
      const reply = nextVisionReply;
      nextVisionReply = undefined;
      if (!await reply) throw new Error('Synthetic vision failure');
    }
    return result;
  });
  function delayVisionReply() {
    let release;
    nextVisionReply = new Promise(resolve => { release = resolve; });
    t.after(() => release(false));
    return release;
  }
  const article = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>Article with 25 books</title>'
      + '<script>window.pageImagePastes=0;addEventListener("paste",e=>{if(e.clipboardData.files.length)window.pageImagePastes++},true);</script><main><p id="first" style="padding:10px;width:320px;height:90px;background:#ffa640">The article contains 25 books.</p><p>Second paragraph outside the selection.</p></main>');
  });
  const articleUrl = 'http://127.0.0.1:' + await listen(t, article);
  await worker.evaluate(endpoint => chrome.storage.session.set({
    'profile:text': { endpoint, model: 'text-fixture', key: 'synthetic-text-key' },
    'profile:vision': { endpoint, model: 'vision-fixture', key: 'synthetic-vision-key' }
  }), endpoint);
  await page.goto(articleUrl);
  await page.locator('[data-et-ui]').waitFor({ state: 'attached' });
  const { cdp, cropVisible, clickFloatingTool } = await pageTools(context, page);
  let popup;
  async function toolbar() {
    if (!popup || popup.isClosed()) popup = await context.newPage();
    await popup.goto(extension + 'popup.html');
    await page.bringToFront();
    await popup.waitForFunction(() => !document.querySelector('.popup-engine select')?.disabled);
    return popup;
  }
  await (await toolbar()).getByRole('button', { name: '总结全文' }).click();
  const panel = await nativeSidePanel(cdp, extension + 'panel.html');
  const clickable = label => panel('Boolean(' + buttonQuery(label) + ')');
  const click = label => panel('(' + buttonQuery(label) + ').click()');
  const field = label => 'document.querySelector("[aria-label=' + JSON.stringify(label).replaceAll('"', '\\"') + ']")';

  await until(() => clickable('发送给 AI'), 'summary is ready for review');
  assert.equal(requests.length, 0);
  assert.match(await panel(field('待发送的正文') + '.value'), /25 books/);
  const editedSummary = '这是修改过的摘要提示。';
  await panel(field('系统提示词') + '.value=' + JSON.stringify(editedSummary));
  await click('发送给 AI');
  await until(() => requests.length === 1, 'confirmed summary');
  assert.equal(requests[0].model, 'text-fixture');
  assert.equal(requests[0].messages[0].content, editedSummary);
  assert.match(requests[0].messages[1].content, /Second paragraph/);

  function selectFirstParagraph() {
    return page.locator('#first').evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
  }
  await selectFirstParagraph();
  await click('使用选中文字');
  await until(() => panel('Boolean(' + field('待发送的选中文字') + ')'), 'selection is ready for review');
  assert.equal(requests.length, 1);
  assert.doesNotMatch(await panel(field('待发送的选中文字') + '.value'), /Second paragraph/);
  await until(() => clickable('发送给 AI'), 'selection send button ready');
  await click('发送给 AI');
  await until(() => requests.length === 2, 'confirmed selection');
  assert.doesNotMatch(requests[1].messages[1].content, /Second paragraph/);

  async function startManualCrop() {
    await until(() => clickable('手动截图'), 'screenshot source choices');
    assert.equal(await cropVisible(), false);
    assert(await panel('document.querySelector(".screenshot-paste-area") === document.activeElement'));
    await click('手动截图');
    await until(() => panel('document.body.textContent.includes("请在网页内框选")'), 'crop instruction');
    await until(cropVisible, 'active selection overlay');
  }
  await clickFloatingTool('截图翻译');
  await startManualCrop();
  await page.keyboard.press('Escape');
  await until(async () => !await cropVisible() && await clickable('手动截图'), 'Escape from the page cancels the capture');
  assert.equal(requests.length, 2);

  await startManualCrop();
  await worker.evaluate(async url => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(candidate => new URL(candidate.url ?? 'about:blank').origin === url);
    const stale = { action: 'panel:dispatch', tabId: tab.id, documentId: crypto.randomUUID() };
    const token = crypto.randomUUID();
    await chrome.runtime.sendMessage({ ...stale, payload: { action: 'cropCancelled', token } });
    await chrome.runtime.sendMessage({ ...stale, payload: { action: 'visionImage', token, image: '' } });
  }, articleUrl);
  assert.equal(await clickable('取消截图'), true);
  await panel('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true,cancelable:true}))');
  await until(async () => !await cropVisible() && await clickable('手动截图'), 'Escape in the side panel also cancels the capture');
  assert.equal(requests.length, 2);

  async function toolbarCrop() {
    await (await toolbar()).getByRole('button', { name: '截图翻译' }).click();
    await until(cropVisible, 'the toolbar directly starts manual capture');
    assert.equal(await clickable('手动截图'), false);
  }
  async function dragCrop() {
    const bounds = await page.locator('#first').boundingBox();
    await page.mouse.move(bounds.x + 8, bounds.y + 12);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 158, bounds.y + 65, { steps: 8 });
    await page.mouse.up();
  }
  await toolbarCrop();
  await dragCrop();
  await until(() => clickable('发送给 AI'), 'cropped screenshot is ready for review');
  assert.equal(requests.length, 2);
  assert.match(await panel('document.querySelector(\'[alt="待发送的截图选区"]\').src'), /^data:image\/png/);
  const editedVision = '这是修改过的截图提示。';
  await panel(field('系统提示词') + '.value=' + JSON.stringify(editedVision) + ';' + field('截图翻译方向') + '.value="zh-en"');
  await pause(200);
  assert.equal(requests.length, 2);
  await click('发送给 AI');
  await until(() => requests.length === 3, 'confirmed screenshot');
  assert.equal(requests[2].model, 'vision-fixture');
  assert.equal(requests[2].messages[0].content, editedVision);
  const [direction, image] = requests[2].messages[1].content;
  assert.match(direction.text, /中译英/);
  const png = Buffer.from(image.image_url.url.split(',')[1], 'base64');
  assert.equal(png.readUInt32BE(16), 150);
  assert.equal(png.readUInt32BE(20), 53);

  const imageBytes = await panel(`(async () => {
    const response = await fetch(chrome.runtime.getURL('vision-test.png'));
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  })()`, true);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: articleUrl });
  await page.bringToFront();
  await page.evaluate(bytes => navigator.clipboard.write([
    new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })
  ]), imageBytes);
  await selectFirstParagraph();
  await clickFloatingTool('截图翻译');
  await until(() => clickable('手动截图'), 'the bubble opens the paste-ready side panel');
  await until(() => page.evaluate(() => document.activeElement?.hasAttribute('data-et-ui')), 'ET can receive paste when focus remains on the page');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
  await until(() => clickable('发送给 AI'), 'the clipboard image opens in review without a paste button click');
  assert.equal(await page.evaluate(() => window.pageImagePastes), 0);
  const clipboardPreview = 'document.querySelector(\'[alt="待发送的剪贴板图片"]\').src';
  const reviewImage = await panel(clipboardPreview);
  assert.match(reviewImage, /^data:image\/png/);
  assert.equal(await cropVisible(), false);
  assert.equal(requests.length, 3);
  await click('发送给 AI');
  await until(() => requests.length === 4, 'explicitly confirmed clipboard image');
  assert.equal(requests[3].messages[1].content[1].image_url.url, reviewImage);
  await until(() => panel('document.querySelector(".status").textContent === "翻译已完成。"'), 'manual clipboard translation completes');
  await page.evaluate(() => {
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
  });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
  assert.equal(await page.evaluate(() => window.pageImagePastes), 1);
  assert.equal(requests.length, 4);

  await click('更换图片');
  await panel(`(async () => {
    const fixture = await (await fetch(chrome.runtime.getURL('vision-test.png'))).blob();
    Object.defineProperty(navigator.clipboard, 'read', {
      configurable: true,
      value: async () => [new ClipboardItem({ 'image/png': fixture })]
    });
  })()`, true);
  await click('读取剪贴板图片');
  await until(() => clickable('发送给 AI'), 'optional clipboard reading also opens the preview');
  await click('更换图片');
  assert.equal(await clickable('发送给 AI'), false);
  assert.equal(requests.length, 4);

  const settings = await context.newPage();
  await settings.goto(extension + 'options.html#models');
  const automatic = settings.getByRole('checkbox', { name: '取得图片后立即发送给视觉 AI' });
  assert.equal(await automatic.isChecked(), false);
  await automatic.check();
  await settings.getByText('已开启截图即时翻译。').waitFor();

  await toolbarCrop();
  await page.mouse.move(35, 35);
  await page.mouse.down();
  await page.mouse.move(140, 110);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await until(async () => !await cropVisible() && await clickable('手动截图'), 'Escape during the drag discards the current capture');
  assert.equal(requests.length, 4);

  async function assertSendingAutomatically() {
    await until(() => panel('document.querySelector(".status").textContent.includes("正在自动发送图片")'), 'visible automatic sending status');
    assert(await panel('Boolean(document.querySelector("button[aria-busy=true]:disabled")?.textContent.includes("AI 翻译中"))'));
  }
  const completeCrop = delayVisionReply();
  await toolbarCrop();
  await dragCrop();
  await until(() => requests.length === 5, 'opt-in manual screenshot auto mode');
  await assertSendingAutomatically();
  completeCrop(true);
  await until(() => panel('document.querySelector(".status").textContent === "翻译已完成。"'), 'automatic capture translation completes');

  const failPaste = delayVisionReply();
  await clickFloatingTool('截图翻译');
  await until(() => panel('document.activeElement?.classList.contains("screenshot-paste-area")'), 'the side panel can receive paste immediately');
  await panel('(async()=>{ const img=await (await fetch(chrome.runtime.getURL("vision-test.png"))).blob(); const data=new DataTransfer(); data.items.add(new File([img],"fixture.png",{type:"image/png"})); document.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true})); })()', true);
  await until(() => requests.length === 6, 'the pasted image is sent automatically');
  await assertSendingAutomatically();
  assert.equal(await cropVisible(), false);
  assert.equal(requests[5].messages[1].content[1].image_url.url, await panel(clipboardPreview));
  failPaste(false);
  await until(() => clickable('重试翻译'), 'failed automatic translation offers a retry');
  assert(await panel('document.querySelector(".status").textContent.startsWith("AI 翻译失败")'));
  assert.equal(await panel(clipboardPreview), requests[5].messages[1].content[1].image_url.url);
  await click('重试翻译');
  await until(() => requests.length === 7, 'retry sends the same preview');
  assert.equal(requests[6].messages[1].content[1].image_url.url, requests[5].messages[1].content[1].image_url.url);

  const tool = await toolbar();
  await tool.getByRole('combobox', { name: '本页翻译服务' }).selectOption('text');
  await tool.getByText('本页使用「自定义文本 AI」。').waitFor();
  assert.equal(requests.length, 7);
  await tool.getByRole('button', { name: /切换双语/ }).click();
  await page.locator('#first + [data-et-translation]').getByText('AI 网页译文').waitFor();
  assert.equal(requests[7].model, 'text-fixture');
});

test('AI selection and retranslation complete in place even when the side panel closes', { timeout: 45000 }, async t => {
  const { context, page, worker, extension } = await startExtension(t, {
    viewport: null, ignoreCertificateErrors: true, args: ['--window-size=1100,880']
  });
  const phrase = 'The library opens at nine.';
  const requests = [];
  let unblockFirst, unblockSecond;
  const firstResponse = new Promise(resolve => { unblockFirst = resolve; });
  const secondResponse = new Promise(resolve => { unblockSecond = resolve; });
  t.after(() => { unblockFirst(); unblockSecond(); });
  const endpoint = await localAI(t, requests, async payload => {
    const selection = JSON.parse(payload.messages[1].content)[0];
    assert.equal(selection.id, 'selection');
    assert.equal(selection.text, phrase);
    if (requests.length === 1) {
      await firstResponse;
      throw new Error('Synthetic retryable failure');
    }
    if (requests.length === 2) await secondResponse;
    return { items: [{ id: 'selection', translatedText: 'AI 版：图书馆九点开放。' }] };
  });
  await worker.evaluate(async endpoint => {
    await chrome.storage.local.set({ preferences: { engine: 'google-legacy' } });
    await chrome.storage.session.set({ 'profile:text': { endpoint, model: 'fixture', key: 'synthetic-test-key' } });
  }, endpoint);
  await context.route('https://translate.googleapis.com/translate_a/single**', route => route.fulfill({
    json: [[['图书馆九点开门。', phrase]]]
  }));
  await context.route('https://reader.example/selection*', route => route.fulfill({
    headers: new URL(route.request().url()).searchParams.has('blockClipboardWrite')
      ? { 'Permissions-Policy': 'clipboard-write=()' } : {},
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><main><p id="selected">' + phrase + '</p><p>Unrelated paragraph.</p></main>'
  }));
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.example' });
  await page.goto('https://reader.example/selection');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('Google 旧版翻译'), 'selection fixture provider');
  async function selectPhrase() {
    await page.bringToFront();
    await page.locator('#selected').evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
  }
  async function translatePhrase() {
    await selectPhrase();
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { action: 'selection' }, { frameId: 0 });
    });
  }
  const sidePanels = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length);
  await translatePhrase();
  await until(async () => (await tools.selectionNotice())?.translation === '图书馆九点开门。', 'initial translation');
  await tools.clickNoticeButton('复制译文');
  await until(async () => (await tools.selectionNotice())?.copyFeedback === '已复制译文。', 'copy success is shown');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '图书馆九点开门。');

  await page.evaluate(() => navigator.clipboard.writeText('previous clipboard contents'));
  await page.goto('https://reader.example/selection?blockClipboardWrite');
  await page.locator('[data-et-ui]').waitFor({ state: 'attached' });
  await assert.rejects(page.evaluate(() => navigator.clipboard.writeText('blocked write')));
  await translatePhrase();
  await until(async () => (await tools.selectionNotice())?.translation === '图书馆九点开门。', 'selection when Clipboard API is blocked');
  await tools.clickNoticeButton('复制译文');
  await until(async () => (await tools.selectionNotice())?.copyFeedback === '已复制译文。', 'copy falls back when Clipboard API is blocked');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '图书馆九点开门。');
  assert.equal(await page.evaluate(() => getSelection().toString()), phrase);

  await tools.clickNoticeButton('用 AI 重译');
  const loading = await until(async () => {
    const popup = await tools.selectionNotice();
    return popup?.feedback === '正在请求 AI 重译…' && popup;
  }, 'visible retranslation progress before the response');
  assert.equal(loading.translation, '图书馆九点开门。');
  assert(loading.buttons.some(button => button.label === '重译中…' && button.disabled));
  await until(() => requests.length === 1, 'single AI request');
  assert.equal(await sidePanels(), 0);
  await page.evaluate(() => getSelection().removeAllRanges());
  assert.equal((await tools.selectionNotice()).feedback, '正在请求 AI 重译…');
  unblockFirst();

  const failed = await until(async () => {
    const popup = await tools.selectionNotice();
    return popup?.feedback.startsWith('AI 重译失败。') && popup;
  }, 'error in the original popup');
  assert.equal(failed.translation, '图书馆九点开门。');
  assert(failed.buttons.some(button => button.label === '用 AI 重译' && !button.disabled));

  const toolbar = await context.newPage();
  await toolbar.goto(extension + 'popup.html');
  await page.bringToFront();
  await toolbar.getByRole('button', { name: '总结全文' }).click();
  await until(async () => await sidePanels() === 1, 'the summary tool opened its own panel');
  await tools.clickNoticeButton('用 AI 重译');
  await until(() => requests.length === 2, 'retry starts while a panel is open');
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.sidePanel.close({ windowId: tab.windowId });
  });
  await until(async () => await sidePanels() === 0, 'summary side panel closes while retry is pending');
  unblockSecond();
  const finished = await until(async () => {
    const popup = await tools.selectionNotice();
    return popup?.feedback === 'AI 重译完成。' && popup;
  }, 'retranslation succeeds after retry');
  assert.equal(finished.translation, 'AI 版：图书馆九点开放。');
  assert.equal(requests.length, 2);
  assert.equal(await sidePanels(), 0);

  await worker.evaluate(() => chrome.storage.local.set({ preferences: { engine: 'text' } }));
  await page.reload();
  await until(async () => (await tools.status())?.includes('自定义文本 AI'), 'text AI is the initial selection engine');
  await toolbar.goto(extension + 'popup.html');
  await selectPhrase();
  await toolbar.getByRole('button', { name: '划词翻译', exact: true }).click();
  await until(async () => (await tools.selectionNotice())?.translation === 'AI 版：图书馆九点开放。', 'toolbar selection translates in the original page');
  assert.equal(requests.length, 3);
  assert.equal(await sidePanels(), 0);
});
