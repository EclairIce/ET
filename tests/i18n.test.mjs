import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { pageTools, startExtension, until } from './browser.mjs';

test('English and Simplified Chinese catalogs have the same messages and substitutions', async () => {
  const load = async locale => JSON.parse(await readFile(new URL('../static/_locales/' + locale + '/messages.json', import.meta.url)));
  const [english, chinese] = await Promise.all([load('en'), load('zh_CN')]);
  assert.deepEqual(Object.keys(english), Object.keys(chinese));
  for (const [key, { message }] of Object.entries(english)) {
    assert(message.trim(), key);
    assert(chinese[key].message.trim(), key);
    const variables = value => [...value.matchAll(/\$[1-9]/g)].map(match => match[0]).sort();
    assert.deepEqual(variables(message), variables(chinese[key].message), key);
  }
});

test('an unsupported Chrome language uses English across the store metadata, settings, popup and page tools', { timeout: 35000 }, async t => {
  const { page, worker, context, extension } = await startExtension(t, { locale: 'fr', viewport: { width: 333, height: 730 } });
  const meta = await worker.evaluate(() => ({
    language: chrome.i18n.getUILanguage(),
    name: chrome.runtime.getManifest().name,
    locale: chrome.runtime.getManifest().default_locale,
    description: chrome.runtime.getManifest().description,
    command: chrome.runtime.getManifest().commands['translate-selection'].description,
    provider: chrome.i18n.getMessage('pageProviderSet', ['MyMemory']),
    summary: chrome.i18n.getMessage('promptSummary')
  }));
  assert.match(meta.language, /^fr(?:-|$)/);
  assert.equal(meta.name, 'ED Tools');
  assert.equal(meta.locale, 'en');
  assert.match(meta.description, /^Read pages in Chinese and English/);
  assert.equal(meta.command, 'Translate selected text with ED Tools');
  assert.equal(meta.provider, 'This page now uses MyMemory.');
  assert.match(meta.summary, /^Summarize in English/);

  const options = await context.newPage();
  await options.goto(extension + 'options.html#reading');
  await options.getByRole('button', { name: 'Save reading settings' }).waitFor();
  assert.equal(await options.title(), 'ED Tools Settings');
  assert.equal(await options.locator('html').getAttribute('lang'), 'en');

  await context.route('https://reader.example/i18n', route => route.fulfill({
    contentType: 'text/html', body: '<main><p>Public sample text for translation.</p></main>'
  }));
  await page.goto('https://reader.example/i18n');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('Google legacy translation · English to Chinese · Original'), 'English page controls');

  const popup = await context.newPage();
  await popup.goto(extension + 'popup.html');
  await page.bringToFront();
  await popup.getByRole('button', { name: 'Screenshot translation' }).waitFor();
  const pageProvider = popup.getByRole('combobox', { name: "This page's translation provider" });
  await until(async () => await pageProvider.isEnabled(), 'English translation provider menu');
  assert((await pageProvider.boundingBox()).width >= 125);
  await popup.getByRole('tab', { name: 'QR code' }).click();
  await popup.getByRole('button', { name: 'Create QR code' }).click();
  const qrContent = popup.getByRole('textbox', { name: 'QR code content' });
  await qrContent.fill('https://example.com');
  await popup.getByRole('img', { name: 'QR code' }).waitFor();
  assert(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
