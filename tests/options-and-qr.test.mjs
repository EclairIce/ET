import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { pageTools, startExtension, until } from './browser.mjs';

function providerPanel(page, title) {
  return page.locator('details.service-card').filter({ has: page.locator('summary', { hasText: title }) });
}

test('settings fetch the live-shaped catalog, filter vision models and save only to the intended provider', { timeout: 35000 }, async t => {
  const { context, page, worker, extension } = await startExtension(t);
  const requestLog = [];
  await context.route('https://generativelanguage.googleapis.com/v1beta/models**', async route => {
    const headers = await route.request().allHeaders();
    assert.equal(headers['x-goog-api-key'], 'synthetic-gemini');
    assert.equal(headers.authorization, undefined);
    const token = new URL(route.request().url()).searchParams.get('pageToken');
    requestLog.push(token);
    await route.fulfill({ json: token ? {
      models: [{ name: 'models/fixture-next', supportedGenerationMethods: ['generateContent'] }]
    } : {
      models: [{ name: 'models/fixture-now', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-only', supportedGenerationMethods: ['embedContent'] }],
      nextPageToken: 'second-page'
    } });
  });
  await context.route('https://api.deepseek.com/models', async route => {
    const headers = await route.request().allHeaders();
    assert.equal(headers.authorization, 'Bearer synthetic-vision');
    await route.fulfill({ json: { data: [
      { id: 'fixture-text', input_modalities: ['text'] },
      { id: 'fixture-image', input_modalities: ['text', 'image'] },
      { id: 'fixture-unknown' }
    ] } });
  });
  await page.goto(extension + 'options.html#models');
  const text = providerPanel(page, '自定义文本 AI');
  await text.locator('summary').click();
  await text.getByLabel('服务商', { exact: true }).selectOption('gemini');
  await text.getByLabel('密钥', { exact: true }).fill('synthetic-gemini');
  await text.getByRole('button', { name: '获取模型' }).click();
  await text.getByText('获取到 2 个模型。').waitFor();
  assert.deepEqual(requestLog, [null, 'second-page']);
  await text.getByLabel('筛选模型').fill('next');
  const options = await text.getByLabel('模型', { exact: true }).locator('option').evaluateAll(nodes => nodes.map(item => item.value));
  assert.deepEqual(options, ['', 'model:fixture-next', 'manual']);
  await text.getByLabel('模型', { exact: true }).selectOption('model:fixture-next');
  await text.getByRole('button', { name: '保存', exact: true }).click();
  await text.getByText('已保存在本次浏览器会话。').waitFor();
  const publishedProfile = await worker.evaluate(async () => {
    const result = await chrome.storage.session.get('profile:text');
    return { endpoint: result['profile:text'].endpoint, model: result['profile:text'].model };
  });
  assert.deepEqual(publishedProfile, {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'fixture-next'
  });
  await text.getByLabel('服务商', { exact: true }).selectOption('openai');
  assert.equal(await text.getByLabel('密钥', { exact: true }).inputValue(), '');
  await text.getByRole('button', { name: '获取模型' }).click();
  await text.getByText('请填写所选服务的 API 密钥。').waitFor();

  const vision = providerPanel(page, '自定义视觉 AI');
  await vision.locator('summary').click();
  await vision.getByLabel('服务商', { exact: true }).selectOption('deepseek');
  await vision.getByLabel('密钥', { exact: true }).fill('synthetic-vision');
  await vision.getByRole('button', { name: '获取模型' }).click();
  await vision.getByText('获取到 2 个模型。').waitFor();
  assert.deepEqual(await vision.getByLabel('模型', { exact: true }).locator('option').evaluateAll(nodes => nodes.map(item => item.value)),
    ['', 'model:fixture-image', 'model:fixture-unknown', 'manual']);
  assert.deepEqual(await vision.locator('optgroup').evaluateAll(nodes => nodes.map(item => item.label)),
    ['支持图片输入', '图片能力需测试']);
});

test('signed and keyed machine-translation settings send the correct test request', { timeout: 35000 }, async t => {
  const { context, page, extension } = await startExtension(t);
  const checked = new Set();
  const source = 'Read the next paragraph.';
  await context.route('https://api.cognitive.microsofttranslator.com/translate?*', async route => {
    const request = route.request(), headers = await request.allHeaders();
    assert.equal(headers['ocp-apim-subscription-key'], 'synthetic-azure');
    assert.equal(headers['ocp-apim-subscription-region'], 'eastasia');
    assert.deepEqual(request.postDataJSON(), [{ Text: source }]);
    checked.add('azure');
    await route.fulfill({ json: [{ translations: [{ text: '读下一段。' }] }] });
  });
  await context.route('https://translation.googleapis.com/language/translate/v2', async route => {
    const request = route.request();
    assert.equal((await request.allHeaders())['x-goog-api-key'], 'synthetic-google');
    assert.deepEqual(request.postDataJSON().q, [source]);
    checked.add('google');
    await route.fulfill({ json: { data: { translations: [{ translatedText: '读下一段。' }] } } });
  });
  await context.route('https://openapi.youdao.com/api', async route => {
    const data = new URLSearchParams(route.request().postData());
    assert.equal(data.get('q'), source);
    assert.equal(data.get('signType'), 'v3');
    const abbreviated = source.slice(0, 10) + source.length + source.slice(-10);
    const expected = createHash('sha256')
      .update('fixture-app' + abbreviated + data.get('salt') + data.get('curtime') + 'synthetic-youdao').digest('hex');
    assert.equal(data.get('sign'), expected);
    checked.add('youdao');
    await route.fulfill({ json: { errorCode: '0', translation: ['读下一段。'] } });
  });
  await page.goto(extension + 'options.html#providers');
  for (const [label, id] of [['微软 Azure', 'azure'], ['Google Cloud', 'google'], ['有道智云', 'youdao']]) {
    const card = providerPanel(page, label);
    await card.locator('summary').click();
    if (id === 'azure') await card.getByLabel(/区域/).fill('eastasia');
    if (id === 'youdao') await card.getByLabel('应用 ID', { exact: true }).fill('fixture-app');
    await card.getByLabel('密钥', { exact: true }).fill('synthetic-' + id);
    await card.getByRole('button', { name: '测试连接' }).click();
    await card.getByText('测试成功。', { exact: true }).waitFor();
  }
  assert.deepEqual([...checked], ['azure', 'google', 'youdao']);
});

test('QR code generation, paste and theme changes stay local', { timeout: 35000 }, async t => {
  const { context, page: settings, extension } = await startExtension(t);
  const popup = await context.newPage();
  await popup.goto(extension + 'popup.html');
  await settings.goto(extension + 'options.html#appearance');
  await settings.getByText('Active Theory', { exact: true }).click();
  await until(() => popup.evaluate(() => document.documentElement.dataset.etTheme === 'active-theory'), 'theme changes in popup');
  await settings.reload();
  await until(() => settings.getByRole('radio', { name: 'Active Theory' }).isChecked(), 'persisted theme');

  await popup.getByRole('tab', { name: '二维码' }).click();
  await popup.getByRole('button', { name: '生成二维码' }).click();
  const original = ' 中文二维码 https://example.test/?q=测试  ';
  const input = popup.getByRole('textbox', { name: '二维码内容' });
  await input.fill(original);
  const qr = popup.getByRole('img', { name: '二维码', exact: true });
  await qr.waitFor();
  const png = await qr.getAttribute('src');
  assert.match(png, /^data:image\/png;base64,/);
  assert.equal(await popup.getByRole('link', { name: '下载 PNG' }).getAttribute('href'), png);
  await input.fill('');
  assert.equal(await popup.getByRole('link', { name: '下载 PNG' }).count(), 0);
  await popup.getByRole('button', { name: '返回工具' }).click();
  await popup.evaluate(async dataUrl => {
    const data = new DataTransfer();
    const image = await (await fetch(dataUrl)).blob();
    data.items.add(new File([image], 'test.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, png);
  await popup.getByRole('button', { name: '复制内容' }).waitFor();
  assert.equal(await popup.locator('.result').textContent(), original);
});


test('the settings page refreshes the Chromium shortcut without being reloaded', { timeout: 35000 }, async t => {
  const { context, page, extension } = await startExtension(t);
  await page.goto(extension + 'options.html#reading');
  const shortcut = page.locator('.setting-line kbd').first();
  await shortcut.waitFor();
  assert.match(await shortcut.textContent(), /L$/);
  const chromeSettings = await context.newPage();
  await chromeSettings.goto('chrome://extensions/shortcuts');
  await chromeSettings.evaluate(extensionId => new Promise((resolve, reject) => {
    chrome.developerPrivate.updateExtensionCommand({
      extensionId, commandName: 'translate-selection', keybinding: 'Alt+Shift+Y'
    }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  }), new URL(extension).hostname);
  await page.bringToFront();
  await until(async () => /Y$/.test(await shortcut.textContent()), 'displayed shortcut after returning to the settings page');
});


test('the toolbar and floating button remember translation for each site', { timeout: 35000 }, async t => {
  const { context, page, extension } = await startExtension(t);
  const requests = [];
  const news = 'The library announced new opening hours.';
  const manual = 'Use the following command to start the application.';
  const newsUrl = 'https://news.example/story';
  const docsUrl = 'https://docs.example/install';
  const anotherDocsUrl = 'https://docs.example/setup';
  await context.route(newsUrl, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en"><main><article><p id="body">' + news + '</p></article>'
      + '<aside><p>Read more stories from our editors.</p></aside></main></html>'
  }));
  await context.route(url => [docsUrl, anotherDocsUrl].includes(url.href), route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en"><nav><p>Jump to another page.</p></nav><main><p id="body">' + manual
      + '</p><pre><code>npm run start</code></pre></main></html>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(['google-legacy', query.get('tl'), query.get('q')]);
    await route.fulfill({ json: [[['谷歌译文。', query.get('q')]]] });
  });
  await context.route('https://edge.microsoft.com/translate/translatetext**', async route => {
    const target = new URL(route.request().url()).searchParams.get('to');
    const originals = route.request().postDataJSON();
    for (const original of originals) requests.push(['microsoft-web', target, original]);
    await route.fulfill({ json: originals.map(() => ({ translations: [{ text: '微软译文。' }] })) });
  });
  await context.route('https://api.mymemory.translated.net/get?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(['mymemory', query.get('langpair'), query.get('q')]);
    await route.fulfill({ json: { responseStatus: 200, responseData: { translatedText: '临时服务译文。' } } });
  });

  const settings = await context.newPage();
  await settings.goto(extension + 'options.html#reading');
  const selector = settings.getByLabel('默认翻译引擎', { exact: true });
  assert.equal(await selector.inputValue(), 'google-legacy');
  await page.goto(newsUrl);
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('Google 旧版翻译'), 'initial provider on the page');
  await tools.clickOrb();
  const translated = page.locator('#body + [data-et-translation]');
  await translated.getByText('谷歌译文。').waitFor();
  assert.deepEqual(requests, [['google-legacy', 'zh-CN', news]]);

  await settings.goto(extension + 'options.html#providers');
  const microsoft = settings.locator('.public-engine').filter({ has: settings.getByRole('heading', { name: '微软网页翻译', exact: true }) });
  await microsoft.getByRole('button', { name: '设为网页默认' }).click();
  await microsoft.getByText('网页默认', { exact: true }).waitFor();
  await settings.reload();
  await settings.locator('.engine-overview').getByText('微软网页翻译', { exact: true }).waitFor();

  await page.goto(docsUrl);
  await until(async () => (await tools.status())?.includes('微软网页翻译') && (await tools.status())?.endsWith('原文'), 'another site starts in the original');
  assert.equal(requests.length, 1);
  await tools.clickOrb();
  await translated.getByText('微软译文。').waitFor();
  assert.deepEqual(requests[1], ['microsoft-web', 'zh-Hans', manual]);
  assert.equal(await page.locator('pre').textContent(), 'npm run start');

  const popup = await context.newPage();
  await popup.goto(extension + 'popup.html');
  await page.bringToFront();
  const popupEngine = popup.getByRole('combobox', { name: '本页翻译服务' });
  await until(async () => !await popupEngine.isDisabled(), 'popup reads the current page engine');
  assert.equal(await popupEngine.inputValue(), 'microsoft-web');
  await popupEngine.selectOption('mymemory');
  await popup.getByText('本页使用「MyMemory」。').waitFor();

  await page.reload();
  await translated.getByText('微软译文。').waitFor();
  await popup.reload();
  await page.bringToFront();
  await until(async () => !await popupEngine.isDisabled(), 'popup reads the restored provider');
  assert.equal(await popupEngine.inputValue(), 'microsoft-web');
  await popupEngine.selectOption('mymemory');
  await popup.getByText('本页使用「MyMemory」。').waitFor();
  await popup.getByRole('button', { name: /切换双语/ }).click();
  await translated.getByText('临时服务译文。').waitFor();

  await page.goto(anotherDocsUrl);
  await translated.getByText('临时服务译文。').waitFor();
  await tools.clickOrb();
  await until(async () => await translated.count() === 0, 'turning translation off removes the translation');
  await page.goto(docsUrl);
  await until(async () => (await tools.status())?.includes('微软网页翻译') && (await tools.status())?.endsWith('原文'), 'closing clears the remembered provider and mode');
  assert.equal(await translated.count(), 0);
  await page.goto(newsUrl);
  await translated.getByText('谷歌译文。').waitFor();
  assert.deepEqual(requests, [
    ['google-legacy', 'zh-CN', news], ['microsoft-web', 'zh-Hans', manual],
    ['microsoft-web', 'zh-Hans', manual], ['mymemory', 'en|zh-CN', manual],
    ['mymemory', 'en|zh-CN', manual], ['google-legacy', 'zh-CN', news]
  ]);
});
