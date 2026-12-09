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

async function localAI(t, requests) {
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
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { total_tokens: 12 } }));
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
  return async function evaluate(expression) {
    const id = ++sequence;
    let finish;
    const response = new Promise(resolve => { finish = resolve; });
    responses.set(id, finish);
    try {
      await cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })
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
  const endpoint = await localAI(t, requests);
  const article = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>Article with 25 books</title><main><p id="first" style="padding:10px;width:320px;height:90px;background:#ffa640">The article contains 25 books.</p><p>Second paragraph outside the selection.</p></main>');
  });
  const articleUrl = 'http://127.0.0.1:' + await listen(t, article);
  await worker.evaluate(config => chrome.storage.session.set({ 'profile:text': config, 'profile:vision': config }),
    { endpoint, model: 'fixture', key: 'synthetic-test-key' });
  await page.goto(articleUrl);
  await page.locator('[data-et-ui]').waitFor({ state: 'attached' });
  const { cdp, cropVisible } = await pageTools(context, page);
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
  assert.equal(requests[0].messages[0].content, editedSummary);
  assert.match(requests[0].messages[1].content, /Second paragraph/);

  await page.locator('#first').evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await click('使用选中文字');
  await until(() => panel('Boolean(' + field('待发送的选中文字') + ')'), 'selection is ready for review');
  assert.equal(requests.length, 1);
  assert.doesNotMatch(await panel(field('待发送的选中文字') + '.value'), /Second paragraph/);
  await until(() => clickable('发送给 AI'), 'selection send button ready');
  await click('发送给 AI');
  await until(() => requests.length === 2, 'confirmed selection');
  assert.doesNotMatch(requests[1].messages[1].content, /Second paragraph/);

  async function capture() {
    await (await toolbar()).getByRole('button', { name: '截图翻译' }).click();
    await until(() => panel('document.body.textContent.includes("请在网页内框选")'), 'crop instruction');
    await until(cropVisible, 'active selection overlay');
    const bounds = await page.locator('#first').boundingBox();
    await page.mouse.move(bounds.x + 8, bounds.y + 12);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 158, bounds.y + 65, { steps: 8 });
    await page.mouse.up();
  }
  await capture();
  await until(() => clickable('发送给 AI'), 'cropped screenshot is ready for review');
  assert.equal(requests.length, 2);
  assert.match(await panel('document.querySelector(\'[alt="待发送的截图选区"]\').src'), /^data:image\/png/);
  const editedVision = '这是修改过的截图提示。';
  await panel(field('系统提示词') + '.value=' + JSON.stringify(editedVision) + ';' + field('截图翻译方向') + '.value="zh-en"');
  await pause(200);
  assert.equal(requests.length, 2);
  await click('发送给 AI');
  await until(() => requests.length === 3, 'confirmed screenshot');
  assert.equal(requests[2].messages[0].content, editedVision);
  const [direction, image] = requests[2].messages[1].content;
  assert.match(direction.text, /中译英/);
  const png = Buffer.from(image.image_url.url.split(',')[1], 'base64');
  assert.equal(png.readUInt32BE(16), 150);
  assert.equal(png.readUInt32BE(20), 53);

  await worker.evaluate(() => chrome.storage.local.set({ preferences: { screenshotAuto: true } }));
  await capture();
  await until(() => requests.length === 4, 'opt-in automatic screenshot translation');

  const tool = await toolbar();
  await tool.getByRole('combobox', { name: '本页翻译服务' }).selectOption('text');
  await tool.getByText('本页使用「自定义文本 AI」。').waitFor();
  assert.equal(requests.length, 4);
  await tool.getByRole('button', { name: /切换双语/ }).click();
  await page.locator('#first + [data-et-translation]').getByText('AI 网页译文').waitFor();
});
