import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools, startExtension, until } from './browser.mjs';

const posts = {
  first: 'The library opens at nine.',
  second: 'Please return the book before Friday.',
  below: 'Our reading room will reopen next Monday.',
  appended: 'A new post has appeared in the timeline.',
  recycled: 'This recycled row now contains a different post.'
};
function post(id, text, lang = 'en') {
  return '<article data-testid="tweet" id="' + id + '"><div>Writer</div><div data-testid="tweetText" lang="' + lang
    + '"><span>' + text + '</span></div><button>Reply</button></article>';
}

test('X timeline translates the visible and newly loaded posts and then restores original', { timeout: 45000 }, async t => {
  const { context, page, worker } = await startExtension(t, { viewport: { width: 1060, height: 700 } });
  await worker.evaluate(() => chrome.storage.local.set({ preferences: { engine: 'google-legacy', area: 'article', webDirection: 'en-zh' } }));
  const categories = new Map(Object.entries(posts).map(([key, value]) => [value, key]));
  const requested = [];
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + (categories.get(source) ?? 'unexpected'), source]]] });
  });
  await context.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh"><title>Home / X</title><style>article{padding:16px}.gap,#lazy{min-height:1050px}</style>'
      + '<main><section data-testid="primaryColumn">' + post('first', posts.first) + post('second', posts.second)
      + post('chinese', '这一条已经是中文。', 'zh') + '<div class="gap"></div>' + post('below', posts.below)
      + '<div id="lazy"></div></section><aside>' + post('sidebar', 'This is a side-column suggestion.')
      + '</aside></main><script>let loaded=false;addEventListener("scroll",()=>{if(scrollY>450&&!loaded){loaded=true;'
      + 'document.title="(1) Home / X";document.querySelector("#lazy").innerHTML=' + JSON.stringify(post('appended', posts.appended)) + ';}});</script>'
  }));
  await page.goto('https://x.com/home');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('Google 旧版翻译'), 'saved provider on the page');
  await tools.clickOrb();
  const translation = id => page.locator('#' + id + ' [data-et-translation]');
  for (const id of ['first', 'second']) await translation(id).getByText('译文 ' + id).waitFor();
  assert.equal(await translation('chinese').count(), 0);
  assert.equal(await translation('sidebar').count(), 0);
  assert.deepEqual(requested, [posts.first, posts.second]);

  await until(async () => await tools.statusOpacity() === 0, 'status disappears while the pointer remains over the button');
  await page.mouse.move(15, 15);
  const { x, y } = await tools.orbPosition();
  await page.mouse.move(x, y);
  await until(async () => await tools.statusOpacity() > 0.8, 'status reappears on hover');
  await page.mouse.move(15, 15);

  await page.locator('#below').scrollIntoViewIfNeeded();
  await translation('below').getByText('译文 below').waitFor();
  await page.locator('#appended').scrollIntoViewIfNeeded();
  await translation('appended').getByText('译文 appended').waitFor();
  await page.locator('#appended [data-testid="tweetText"] span').evaluate((node, text) => { node.textContent = text; }, posts.recycled);
  await translation('appended').getByText('译文 recycled').waitFor();
  assert.equal(await translation('appended').count(), 1);
  assert.deepEqual(requested, Object.values(posts));

  await tools.clickOrb();
  await until(async () => await page.locator('[data-et-translation]').count() === 0, 'all translations removed');
  await page.locator('#first').scrollIntoViewIfNeeded();
  await page.locator('#appended').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('[data-et-translation]').count(), 0);
});

test('web translation uses the selected direction and ignores a reply after turning it off', { timeout: 35000 }, async t => {
  const { context, page, worker } = await startExtension(t);
  await worker.evaluate(() => chrome.storage.local.set({ preferences: { engine: 'microsoft-web', webDirection: 'zh-en' } }));
  let sent;
  let release, markSettled;
  const responseSettled = new Promise(resolve => { markSettled = resolve; });
  const responseDelay = new Promise(resolve => { release = resolve; });
  t.after(release);
  await context.route('https://edge.microsoft.com/translate/translatetext**', async route => {
    sent = { target: new URL(route.request().url()).searchParams.get('to'), body: route.request().postDataJSON() };
    await responseDelay;
    await route.fulfill({ json: [{ translations: [{ text: 'The reading room is open.' }] }] }).catch(error => {
      if (!/closed|interception/.test(error.message)) throw error;
    }).finally(markSettled);
  });
  await context.route('https://reader.example/lesson', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh"><main><p>阅览室已经开放，欢迎大家。</p><p>The reading room is open.</p><pre>不会翻译的代码</pre></main></html>'
  }));
  await page.goto('https://reader.example/lesson');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('中译英'), 'configured reverse direction');
  await tools.clickOrb();
  await until(() => sent, 'Microsoft request');
  assert.deepEqual(sent, { target: 'en', body: ['阅览室已经开放，欢迎大家。'] });
  await tools.clickOrb();
  release();
  await until(async () => (await tools.status())?.endsWith('原文'), 'cancelled reading mode');
  await responseSettled;
  assert.equal(await page.locator('[data-et-translation]').count(), 0);
});
