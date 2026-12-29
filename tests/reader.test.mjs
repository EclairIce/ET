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
  await page.locator('#appended [data-testid="tweetText"]').evaluate(node => {
    const replacement = node.cloneNode(true);
    replacement.querySelector('[data-et-translation]')?.remove();
    node.replaceWith(replacement);
  });
  await translation('appended').getByText('译文 appended').waitFor();
  assert.equal(await translation('appended').count(), 1);
  assert.equal(requested.filter(source => source === posts.appended).length, 1);
  await page.locator('#appended [data-testid="tweetText"] span').evaluate((node, text) => { node.textContent = text; }, posts.recycled);
  await translation('appended').getByText('译文 recycled').waitFor();
  assert.equal(await translation('appended').count(), 1);
  assert.deepEqual(requested, Object.values(posts));

  await page.evaluate(() => scrollTo(0, 0));
  await page.reload();
  for (const id of ['first', 'second']) await translation(id).getByText('译文 ' + id).waitFor();
  assert.deepEqual(requested, [...Object.values(posts), posts.first, posts.second]);

  await tools.clickOrb();
  await until(async () => await page.locator('[data-et-translation]').count() === 0, 'all translations removed');
  await page.reload();
  await until(async () => (await tools.status())?.endsWith('原文'), 'reload shows the original after turning translation off');
  await page.locator('#first').scrollIntoViewIfNeeded();
  await page.locator('#below').scrollIntoViewIfNeeded();
  await page.locator('#appended').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('[data-et-translation]').count(), 0);
  assert.deepEqual(requested, [...Object.values(posts), posts.first, posts.second]);
});

test('X profile and post detail translate article text without legacy test IDs', { timeout: 35000 }, async t => {
  const { context, page } = await startExtension(t);
  const profileUrl = 'https://x.com/ReadingRoom';
  const detailUrl = profileUrl + '/status/101';
  const requested = [];
  const englishPost = '<article><div lang="en">Published by the reading room</div>'
    + '<div class="post-body" id="post-body" lang="en">' + posts.first + '</div></article>';
  const timeline = '<ul><li><div role="link">' + englishPost + '</div></li>'
    + '<li><div role="link"><article><div class="post-body" lang="zh">这一条已经是中文。</div></article></div></li></ul>';
  let profileLoading = false;
  await context.route(url => url.href === profileUrl || url.href === detailUrl, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh"><style>.post-body{white-space:pre-wrap}</style>'
      + '<main>' + (route.request().url() === detailUrl ? englishPost : profileLoading ? '' : timeline) + '</main>'
      + '<aside><article><div class="post-body" lang="en">This is a suggested story outside the main column.</div></article></aside>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['图书馆九点开门。', source]]] });
  });

  await page.goto(profileUrl);
  const tools = await pageTools(context, page);
  const translation = page.locator('#post-body + [data-et-translation]');
  await tools.clickOrb();
  await translation.getByText('图书馆九点开门。').waitFor();
  assert.equal(await tools.notice(), undefined);
  assert.deepEqual(requested, [posts.first]);

  profileLoading = true;
  await page.reload();
  await until(async () => (await tools.status())?.endsWith('等待正文'), 'X remembers translation while the timeline is empty');
  await page.locator('main').evaluate((node, html) => { node.innerHTML = html; }, timeline);
  await translation.getByText('图书馆九点开门。').waitFor();
  assert.equal(await tools.notice(), undefined);
  assert.deepEqual(requested, [posts.first, posts.first]);

  await page.goto(detailUrl);
  await translation.getByText('图书馆九点开门。').waitFor();
  assert.deepEqual(requested, [posts.first, posts.first, posts.first]);
  await tools.clickOrb();
  await until(async () => (await tools.status())?.endsWith('原文'), 'X post returns to its original text');
  assert.equal(await translation.count(), 0);
});

test('X Articles translate the title and individual reading blocks alongside the post', { timeout: 35000 }, async t => {
  const { context, page } = await startExtension(t);
  const url = 'https://x.com/ReadingRoom/status/102';
  const title = 'A guide to the reading room';
  const heading = 'Weekend opening hours';
  const bullet = 'Please bring your library card.';
  const caption = 'The entrance to the library.';
  const updated = 'The room now opens earlier on weekends.';
  const requested = [];
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + source, source]]] });
  });
  await context.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh"><main><ul><li><article>'
      + '<div lang="en" style="white-space:pre-wrap">' + posts.first + '</div>'
      + '<h1 data-article-part="title">' + title + '</h1><div data-article-part="byline">Four minute read</div>'
      + '<div data-article-part="body"><div data-article-body-html><h3>' + heading + '</h3>'
      + '<p><span id="source">' + posts.second + '</span></p><ul><li>' + bullet + '</li></ul>'
      + '<p>这段已经是中文。</p><pre><code>Example code</code></pre></div>'
      + '<div style="height:1600px"></div><figure><figcaption>' + caption + '</figcaption></figure></div>'
      + '<button>Share article</button></article></li></ul></main>'
      + '<aside><h2 data-article-part="title">Suggested reading</h2></aside>'
  }));
  await page.goto(url);
  const tools = await pageTools(context, page);
  await tools.clickOrb();
  const translations = page.locator('[data-et-translation]');
  const translated = text => translations.filter({ hasText: '译文 ' + text });
  await page.locator('h1 + [data-et-translation]').waitFor();
  await page.locator('h3 + [data-et-translation]').waitFor();
  await page.locator('p + [data-et-translation]').waitFor();
  await page.locator('[data-article-body-html] li > [data-et-translation]').waitFor();
  assert.deepEqual(requested.toSorted(), [posts.first, title, heading, posts.second, bullet].sort());

  await page.locator('#source').evaluate((node, text) => { node.firstChild.data = text; }, updated);
  await translated(updated).waitFor();
  assert.equal(await translated(posts.second).count(), 0);
  await page.locator('figcaption').scrollIntoViewIfNeeded();
  await translated(caption).waitFor();
  await page.locator('figure').evaluate((figure, text) => {
    figure.insertAdjacentHTML('afterend', '<div data-article-body-html><p>' + text + '</p></div>');
  }, posts.appended);
  await translated(posts.appended).waitFor();
  assert.deepEqual(requested.slice(5), [updated, caption, posts.appended]);
  await tools.clickOrb();
  await until(async () => await translations.count() === 0, 'X article restored to original');
  assert.equal(await page.locator('#source').textContent(), updated);
});

test('standalone X Articles in the Draft.js read view translate each block once', { timeout: 20000 }, async t => {
  const { context, page } = await startExtension(t);
  const url = 'https://x.com/i/article/103';
  const requested = [];
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + source, source]]] });
  });
  await context.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><main><div data-testid="primaryColumn"><div>Follow this author</div>'
      + '<article data-testid="twitterArticleReadView"><div data-testid="twitter-article-title">' + posts.first + '</div>'
      + '<div data-testid="longformRichTextComponent"><blockquote data-block="true"><div data-block="true">'
      + '<span>' + posts.second + '</span></div></blockquote></div></article></div></main>'
  }));
  await page.goto(url);
  const tools = await pageTools(context, page);
  await tools.clickOrb();
  await page.locator('[data-testid="twitter-article-title"] + [data-et-translation]').waitFor();
  await page.locator('blockquote > div + [data-et-translation]').waitFor();
  assert.equal(await page.locator('[data-et-translation]').count(), 2);
  assert.deepEqual(requested.toSorted(), [posts.first, posts.second].sort());
});

test('X keeps site translation on across Home and Notifications in the same document', { timeout: 35000 }, async t => {
  const { context, page } = await startExtension(t);
  const requested = [];
  const home = '<section data-testid="primaryColumn">' + post('home-post', posts.first) + '</section>';
  const notifications = '<section><h1>通知</h1><p>暂无新通知。</p></section>';
  await context.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh"><nav><a href="/home">主页</a><a href="/notifications">通知</a></nav>'
      + '<main>' + home + '</main><script>'
      + 'const content = ' + JSON.stringify({ '/home': home, '/notifications': notifications }) + ';'
      + 'window.renderRoute = () => { document.querySelector("main").innerHTML = content[location.pathname]; };'
      + 'document.querySelector("nav").onclick = event => { const link = event.target.closest("a");'
      + 'if (!link) return; event.preventDefault(); history.pushState({}, "", link.href);'
      + 'if (location.pathname === "/home") renderRoute(); };'
      + 'addEventListener("popstate", renderRoute);</script>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['图书馆九点开门。', source]]] });
  });

  await page.goto('https://x.com/home');
  const tools = await pageTools(context, page);
  const translation = page.locator('#home-post [data-et-translation]');
  const goToNotifications = () => page.getByRole('link', { name: '通知' }).click();
  await tools.clickOrb();
  await translation.getByText('图书馆九点开门。').waitFor();

  await goToNotifications();
  await until(async () => (await tools.status())?.endsWith('等待正文'), 'translation stays on as Notifications loads', 3000);
  assert.equal(await translation.count(), 0);
  await page.evaluate(() => window.renderRoute());
  await page.getByRole('heading', { name: '通知' }).waitFor();
  assert.deepEqual(requested, [posts.first]);

  await page.goBack();
  await translation.getByText('图书馆九点开门。').waitFor();
  assert.deepEqual(requested, [posts.first, posts.first]);

  await goToNotifications();
  await page.evaluate(() => window.renderRoute());
  await tools.clickOrb();
  await until(async () => (await tools.status())?.endsWith('原文'), 'explicitly turned off on Notifications');
  await page.getByRole('link', { name: '主页' }).click();
  await page.locator('#home-post').waitFor();
  await page.reload();
  await until(async () => (await tools.status())?.endsWith('原文'), 'turning off on Notifications is remembered');
  assert.equal(await translation.count(), 0);
  assert.deepEqual(requested, [posts.first, posts.first]);
});

test('refresh keeps site translation active while the article loads and its title changes', { timeout: 35000 }, async t => {
  const { context, page } = await startExtension(t);
  const url = 'https://reader.example/hours';
  const source = 'The reading room will reopen to visitors next Monday.';
  const article = '<main><article><h1 lang="zh">开放时间</h1><p id="hours">' + source + '</p></article></main>';
  const requested = [];
  let loading = false;
  await context.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en">' + (loading
      ? '<title>Loading</title><main id="placeholder"></main>'
      : '<title>Reading room hours</title>' + article)
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const original = new URL(route.request().url()).searchParams.get('q');
    requested.push(original);
    await route.fulfill({ json: [[['阅览室下周一重新开放。', original]]] });
  });

  await page.goto(url);
  const tools = await pageTools(context, page);
  const translation = page.locator('#hours + [data-et-translation]');
  await tools.clickOrb();
  await translation.getByText('阅览室下周一重新开放。').waitFor();
  assert.deepEqual(requested, [source]);

  loading = true;
  await page.reload();
  await until(async () => (await tools.status())?.endsWith('等待正文'), 'site translation waits for the article');
  assert.equal(await tools.notice(), undefined, 'automatic translation must not warn while the article is still loading');
  assert.deepEqual(requested, [source]);
  const insertArticle = () => page.locator('#placeholder').evaluate((node, html) => {
    document.title = 'Reading room hours';
    node.outerHTML = html;
  }, article);
  await insertArticle();
  await translation.getByText('阅览室下周一重新开放。').waitFor();
  assert.equal(await tools.notice(), undefined);
  assert.deepEqual(requested, [source, source]);

  await page.reload();
  await until(async () => (await tools.status())?.endsWith('等待正文'), 'translation resumes on the next refresh');
  await tools.clickOrb();
  await until(async () => (await tools.status())?.endsWith('原文'), 'can turn off translation while the page loads');
  await insertArticle();
  assert.equal(await translation.count(), 0);
  assert.deepEqual(requested, [source, source]);

  loading = false;
  await page.reload();
  await until(async () => (await tools.status())?.endsWith('原文'), 'turning off during loading persists after refresh');
  await tools.clickOrb();
  await translation.getByText('阅览室下周一重新开放。').waitFor();
  assert.deepEqual(requested, [source, source, source]);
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

test('one DOM text block keeps three original paragraph slots across provider requests', { timeout: 35000 }, async t => {
  const { context, page, worker } = await startExtension(t);
  const first = 'The library opens at nine.';
  const second = 'Return borrowed books before Friday.';
  const third = 'The reading room welcomes visitors.';
  const failed = 'The printer needs more paper.';
  const zh = '这一段已经是中文。';
  const expected = new Map([
    [first, '图书馆九点开门。'],
    [second, '还书前请注意。\n周五是截止日期。'],
    [third, '阅览室欢迎访客。'],
    [failed, '打印机需要加纸。']
  ]);
  const requested = [];
  await worker.evaluate(() => chrome.storage.local.set({ preferences: { engine: 'google-legacy', webDirection: 'en-zh' } }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    if (source === failed && requested.filter(value => value === source).length === 1) {
      await route.fulfill({ status: 503 });
      return;
    }
    await route.fulfill({ json: [[[expected.get(source) ?? 'unexpected', source]]] });
  });
  await context.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en"><main data-testid="primaryColumn">'
      + '<article data-testid="tweet" id="three"><div data-testid="tweetText" style="white-space:pre-wrap"><span>'
      + first + '\n\n' + second + '</span><br><br><span>' + third + '</span></div></article>'
      + post('mixed', first + '<br><br>' + zh + '<br><br>' + third)
      + '</main>'
  }));
  await page.goto('https://x.com/home');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.includes('Google 旧版翻译'), 'paragraph fixture provider');
  await tools.clickOrb();
  const translated = page.locator('#three [data-et-translation]');
  await translated.waitFor();
  assert.deepEqual((await translated.textContent()).split('\n\n'), [
    '图书馆九点开门。', '还书前请注意。 周五是截止日期。', '阅览室欢迎访客。'
  ]);
  const mixed = page.locator('#mixed [data-et-translation]');
  await mixed.waitFor();
  assert.deepEqual((await mixed.textContent()).split('\n\n'), ['图书馆九点开门。', zh, '阅览室欢迎访客。']);
  assert.deepEqual(requested, [first, second, third, first, third]);

  await tools.clickOrb();
  await until(async () => await page.locator('[data-et-translation]').count() === 0, 'paragraphs removed');
  await tools.clickOrb();
  await translated.waitFor();
  assert.equal((await translated.textContent()).split('\n\n').length, 3);
  assert.deepEqual(requested, [first, second, third, first, third]);

  await page.locator('main').evaluate((node, html) => node.insertAdjacentHTML('beforeend', html),
    post('partial', [first, failed, third].join('<br><br>')));
  const partial = page.locator('#partial [data-et-translation]');
  const retry = partial.getByRole('button', { name: '重试此段' });
  await retry.waitFor();
  assert.match(await partial.textContent(), /图书馆九点开门。.*阅览室欢迎访客。/s);
  assert.deepEqual(requested.slice(5), [first, failed, third]);
  await retry.click();
  await partial.getByText('打印机需要加纸。', { exact: false }).waitFor();
  assert.equal(await retry.count(), 0);
  assert.deepEqual(requested.slice(5), [first, failed, third, failed]);
});

test('back/forward cache restores the current site setting without another orb click', { timeout: 35000 }, async t => {
  const { context, page } = await startExtension(t, { backForwardCache: true });
  const requested = [];
  await context.route('https://reader.example/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><main><a href="/detail">详情</a><p>'
      + (route.request().url().endsWith('/detail') ? posts.second : posts.first)
      + '</p></main><script>onpageshow = event => { window.restored = event.persisted; };</script>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + source, source]]] });
  });

  await page.goto('https://reader.example/home');
  const tools = await pageTools(context, page);
  await until(async () => (await tools.status())?.endsWith('原文'), 'original home');
  await page.getByRole('link').click();
  await page.waitForURL('**/detail');
  await tools.clickOrb();
  const translation = page.locator('[data-et-translation]');
  await translation.getByText('译文 ' + posts.second).waitFor();
  await page.goBack({ waitUntil: 'commit' });
  await until(() => page.evaluate(() => window.restored), 'home restored from back/forward cache');
  await translation.getByText('译文 ' + posts.first).waitFor();
  await page.goForward({ waitUntil: 'commit' });
  await translation.getByText('译文 ' + posts.second).waitFor();
  await page.goBack({ waitUntil: 'commit' });
  await translation.getByText('译文 ' + posts.first).waitFor();
  assert.equal(await translation.count(), 1);
  assert.deepEqual(requested, [posts.second, posts.first], 'cached text does not need new requests');
  await tools.clickOrb();
  await until(async () => (await tools.status())?.endsWith('原文'), 'disabled on home');
  await page.goForward({ waitUntil: 'commit' });
  await until(() => page.evaluate(() => window.restored), 'detail restored from back/forward cache');
  await until(async () => (await tools.status())?.endsWith('原文'), 'cached detail follows disabled setting');
  assert.equal(await translation.count(), 0);
  assert.deepEqual(requested, [posts.second, posts.first]);
});

test('back to a cached SPA view that becomes visible after popstate resumes translation', { timeout: 25000 }, async t => {
  const { context, page } = await startExtension(t);
  const requested = [];
  await context.route('https://reader.example/home', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><style>.away #home, body:not(.away) #detail { display:none }</style>'
      + '<main><section id="home"><a href="/detail">详情</a><p>' + posts.first + '</p></section>'
      + '<section id="detail"><p>' + posts.second + '</p></section></main>'
      + '<script>document.querySelector("a").onclick = event => {event.preventDefault();'
      + 'document.body.className = "away"; history.pushState({}, "", "/detail");};'
      + 'onpopstate = () => setTimeout(() => { document.body.className = ""; }, 100);</script>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + source, source]]] });
  });
  await page.goto('https://reader.example/home');
  const tools = await pageTools(context, page);
  await tools.clickOrb();
  const home = page.locator('#home [data-et-translation]');
  await home.waitFor();
  await page.getByRole('link').click();
  await page.locator('#detail [data-et-translation]').waitFor();
  await page.goBack();
  await home.waitFor();
  assert.equal(await home.count(), 1);
  assert.deepEqual(requested, [posts.first, posts.second, posts.first]);
  await page.getByRole('link').click();
  await page.locator('#detail [data-et-translation]').waitFor();
  await tools.clickOrb();
  await page.goBack();
  await page.locator('#home').waitFor();
  await until(async () => (await tools.status())?.endsWith('原文'), 'back respects manual disable');
  assert.equal(await home.count(), 0);
  assert.deepEqual(requested, [posts.first, posts.second, posts.first, posts.second]);
});

test('English to Chinese skips 90% Chinese posts even with English lines or commands', async t => {
  const { context, page } = await startExtension(t);
  const requested = [];
  const sample = [
    'Grok Bot工程师Lauren Tan预测，到2027年，Agent可能只需3个Skills就能替你做决策🔥',
    '她分享了自己最近在新项目中使用的三个Skills，这条推文已经有7000多个赞、8000多个收藏了。',
    '1. /design-principles（设计原则）',
    '当面临不同的选择时，你会遵循哪些长期不变的原则来做决策？'
  ].join('<br><br>');
  await context.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><main data-testid="primaryColumn">'
      + post('example', sample, 'zh')
      + post('boundary', '这里共有九个汉字啊！🔥 2027<br>Skills', 'en')
      + post('english', posts.first) + '</main>'
  }));
  await context.route('https://translate.googleapis.com/translate_a/single**', async route => {
    const source = new URL(route.request().url()).searchParams.get('q');
    requested.push(source);
    await route.fulfill({ json: [[['译文 ' + source, source]]] });
  });
  await page.goto('https://x.com/home');
  const tools = await pageTools(context, page);
  await tools.clickOrb();
  await page.locator('#english [data-et-translation]').waitFor();
  assert.equal(await page.locator('[data-et-translation]').count(), 1);
  assert.deepEqual(requested, [posts.first]);
  await page.locator('#english [data-testid="tweetText"]').evaluate((node, html) => { node.innerHTML = html; }, sample);
  await page.locator('#english [data-et-translation]').waitFor({ state: 'detached' });
  assert.deepEqual(requested, [posts.first]);
});
