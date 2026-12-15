import assert from 'node:assert/strict';
import test from 'node:test';
import { startExtension, pageTools, until } from './browser.mjs';

const phrase = 'Practice makes perfect.';
const translation = '熟能生巧。';
async function fixture(t) {
  const { context, page, worker, extension } = await startExtension(t);
  const tools = await pageTools(context, page);
  let world;
  tools.cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.origin.startsWith('chrome-extension:') || context.name === 'ED Tools') world = context.id;
  });
  await tools.cdp.send('Runtime.enable');
  await context.route('https://translate.googleapis.com/translate_a/single**', route => route.fulfill({ json: [[[translation, phrase]]] }));
  await context.route('https://reader.example/speech', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<p id="sample">' + phrase + '</p><p>Other paragraph</p>'
  }));
  await page.goto('https://reader.example/speech');
  const options = await context.newPage();
  await options.goto(extension + 'options.html#speech');
  const card = options.locator('#speech');
  const choice = card.getByLabel('朗读服务', { exact: true });
  await choice.waitFor();
  async function select() {
    const toolbar = await context.newPage();
    await toolbar.goto(extension + 'popup.html');
    await page.bringToFront();
    await page.locator('#sample').evaluate(node => getSelection().selectAllChildren(node));
    await toolbar.getByRole('button', { name: '划词翻译', exact: true }).click();
    await until(async () => (await tools.selectionNotice())?.translation === translation, 'selection ready');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  async function inExtension(expression) {
    const result = await tools.cdp.send('Runtime.evaluate', { contextId: await until(() => world, 'extension world'), expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception.description);
    return result.result.value;
  }
  async function save() {
    await card.getByRole('button', { name: '保存并使用' }).click();
    await card.getByText('朗读服务已更新。', { exact: false }).waitFor();
  }
  return { tools, page, worker, options, choice, card, select, save, inExtension };
}

test('selection reads only the clicked row, switches voices, and cancels on Escape and changes', async t => {
  const { tools, page, worker, choice, select, save, inExtension } = await fixture(t);
  assert.equal(await choice.inputValue(), 'web');
  await inExtension(`globalThis.spoken = [];
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {value:class {constructor(text) {this.text=text}}});
    Object.defineProperty(globalThis, 'speechSynthesis', {value:{
      getVoices: () => [{lang:'en-US',localService:false},{lang:'en-GB',localService:true},{lang:'zh-CN',localService:true}],
      speak: u => spoken.push([u.text,u.lang,u.voice.localService]), cancel: () => spoken.push('cancel')
    }});true`);
  await select();
  assert.match(await tools.notice(), /Practice makes perfect/);
  assert.deepEqual(await inExtension('spoken'), []);
  await tools.clickSpeech('朗读原文');
  await tools.clickSpeech('朗读译文');
  await tools.clickSpeech('停止播放');
  assert.deepEqual(await inExtension('spoken'), [[phrase,'en-GB',true],'cancel',[translation,'zh-CN',true],'cancel']);
  await tools.clickSpeech('朗读原文');
  await page.keyboard.press('Escape');
  assert.equal(await inExtension('spoken.at(-1)'), 'cancel');
  await select();
  await tools.clickSpeech('朗读原文');
  await page.locator('p').last().evaluate(node => getSelection().selectAllChildren(node));
  await until(async () => !(await tools.notice()), 'dismiss changed selection');
  assert.equal(await inExtension('spoken.at(-1)'), 'cancel');
  await inExtension("speechSynthesis.getVoices = () => [{lang:'en-US',localService:false}]; true");
  await select();
  await tools.clickSpeech('朗读原文');
  await until(async () => (await tools.notice())?.includes('未找到 en-US'), 'missing local voice');
  assert.equal(await inExtension('spoken.length'), 8);
  await worker.evaluate(() => {
    self.speechLog = [];
    chrome.tts.getVoices = async () => [{lang:'zh-CN',remote:true,voiceName:'remote'},{lang:'zh-CN',remote:false,voiceName:'local'}];
    chrome.tts.isSpeaking = async () => false;
    chrome.tts.speak = async (text, options) => self.speechLog.push([text, options.voiceName]);
    chrome.tts.stop = () => self.speechLog.push('stop');
  });
  await choice.selectOption('chrome');
  await save();
  await until(async () => !(await tools.notice()), 'settings close stale popup');
  await select();
  await tools.clickSpeech('朗读译文');
  await until(() => worker.evaluate(() => self.speechLog.length), 'Chrome TTS spoke');
  await tools.clickNoticeButton('关闭');
  await until(() => worker.evaluate(() => self.speechLog.length === 2), 'Chrome TTS stopped');
  assert.deepEqual(await worker.evaluate(() => self.speechLog), [[translation,'local'],'stop']);
});

test('four cloud protocols use separate credentials, send one line and discard cancelled audio', {timeout: 45000}, async t => {
  const { tools, page, worker, options, choice, card, select, save, inExtension } = await fixture(t);
  const pcm = Buffer.alloc(4800);
  const header = Buffer.from('524946460000000057415645666d74201000000001000100c05d000080bb0000020010006461746100000000', 'hex');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(pcm.length, 40);
  const wav = Buffer.concat([header, pcm]).toString('base64');
  await worker.evaluate(({wav, raw}) => {
    self.calls = [];
    self.fetch = async (url, init) => {
      if (String(url).includes('translate.googleapis.com')) return Response.json([[['熟能生巧。','Practice makes perfect.']]]);
      const body = JSON.parse(init.body);
      self.calls.push({url, headers:init.headers, body});
      if (self.slow) return new Promise((_, reject) => init.signal.addEventListener('abort', () => {
        self.cancelled = true; reject(init.signal.reason);
      }));
      if (self.bad) return new Response('data: {"code":0,"data":"AAAA"}');
      if (url.includes('openai.com')) return Response.json({value:'ek_synthetic'});
      if (url.includes('googleapis.com')) return Response.json({steps:[{type:'model_output',content:[{type:'audio',data:wav}]}]});
      const chunks = url.includes('aliyuncs.com') ? [{output:{audio:{data:raw}}},{output:{finish_reason:'stop'}}]
        : [{code:0,data:wav},{code:20000000,data:null}];
      return new Response(chunks.map(v => 'data: ' + JSON.stringify(v)).join('\r\n\r\n'));
    };
    self.WebSocket = class {
      constructor(url, protocols) {
        self.socket = {url, protocols, sent:[]};
        queueMicrotask(() => this.onopen());
      }
      send(message) {
        self.socket.sent.push(JSON.parse(message));
        if (self.socket.sent.length === 2) {
          this.onmessage({data:JSON.stringify({type:'response.output_audio.delta',delta:raw})});
          this.onmessage({data:JSON.stringify({type:'response.done',response:{status:'completed'}})});
        }
      }
      close() { self.socket.closed = true; }
    };
  }, {wav, raw:pcm.toString('base64')});
  await inExtension(`globalThis.playCount = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) { playCount++; return start.apply(this, args); };true`);
  const calls = () => worker.evaluate(() => self.calls);
  let preview;
  await options.route('https://generativelanguage.googleapis.com/v1beta/interactions', async route => {
    preview = route.request().postDataJSON();
    await route.fulfill({json:{steps:[{type:'model_output',content:[{type:'audio',data:wav}]}]}});
  });
  let count = 0;
  for (const provider of ['google','openai','qwen','doubao']) {
    await choice.selectOption(provider);
    await card.getByLabel('密钥', {exact:true}).fill('synthetic-' + provider);
    if (provider === 'google') {
      await card.getByRole('button', {name:'试听示例'}).click();
      await card.getByText('测试成功。').waitFor();
      assert.equal(preview.input[0].content[0].text, 'Welcome to ED Tools.');
      assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get('profile:speech:google')), {});
    }
    if (provider === 'qwen') {
      await card.getByLabel('业务空间 ID（可选）').fill('ws-demo');
      assert.equal(await card.getByLabel('密钥', {exact:true}).inputValue(), '');
      await card.getByLabel('密钥', {exact:true}).fill('synthetic-qwen');
    }
    await save();
    await options.reload();
    await until(async () => await choice.inputValue() === provider, 'saved provider');
    await select();
    assert.equal((await calls()).length, count);
    assert.match(await tools.notice(), /AI 语音/);
    if (provider === 'openai') assert.match(await tools.notice(), /可能改写/);
    await tools.clickSpeech(provider === 'qwen' ? '朗读译文' : '朗读原文');
    count++;
    await until(async () => await inExtension('playCount') === count, 'decoded ' + provider);
    assert.equal((await calls()).length, count);
    await page.keyboard.press('Escape');
  }
  const [google, openai, qwen, doubao] = await calls();
  assert.equal(google.headers['x-goog-api-key'], 'synthetic-google');
  assert.equal(google.body.input[0].content[0].text, phrase);
  assert.equal(google.body.store, false);
  assert.equal(openai.url, 'https://api.openai.com/v1/realtime/client_secrets');
  assert.equal(openai.headers.Authorization, 'Bearer synthetic-openai');
  const socket = await worker.evaluate(() => self.socket);
  assert.equal(socket.protocols[1], 'openai-insecure-api-key.ek_synthetic');
  assert.equal(socket.sent[0].item.content[0].text, phrase);
  assert.equal(socket.closed, true);
  assert.equal(qwen.headers.Authorization, 'Bearer synthetic-qwen');
  assert.equal(qwen.body.input.text, translation);
  assert.equal(new URL(qwen.url).hostname,'ws-demo.cn-beijing.maas.aliyuncs.com');
  assert.equal(doubao.headers['X-Api-Key'],'synthetic-doubao');
  assert.equal(doubao.headers['X-Api-Resource-Id'],'seed-tts-2.0');
  assert.equal(doubao.body.req_params.text,phrase);
  assert(!JSON.stringify(await worker.evaluate(() => chrome.storage.local.get())).includes('synthetic-'));
  await worker.evaluate(() => { self.bad = true; });
  await select();
  await tools.clickSpeech('朗读译文');
  await until(async () => (await tools.notice())?.includes('完整音频'), 'refuse partial response');
  await worker.evaluate(() => { self.slow = true; });
  await tools.clickSpeech('朗读译文');
  await until(async () => (await calls()).length === 6, 'retry');
  await page.keyboard.press('Escape');
  await until(() => worker.evaluate(() => self.cancelled), 'aborted fetch');
  assert.equal(await inExtension('playCount'), 4);
  await card.getByRole('button', {name:'删除凭据'}).click();
  await card.getByText('已删除凭据。').waitFor();
  assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get('profile:speech:doubao')), {});
});

test('AI retranslation replaces the text read aloud and stops the old utterance', async t => {
  const { worker, page, tools, select, choice, save } = await fixture(t);
  const updated = '多练才能熟练。';
  await worker.evaluate(async updated => {
    await chrome.storage.session.set({'profile:text':{key:'mock',model:'mock',endpoint:'https://ai.example/v1'}});
    self.speechLog = [];
    chrome.tts.getVoices = async () => [{lang:'zh-CN',remote:false,voiceName:'mock'}];
    chrome.tts.isSpeaking = async () => false;
    chrome.tts.speak = async text => self.speechLog.push(text);
    chrome.tts.stop = () => self.speechLog.push('stop');
    self.fetch = async url => String(url).startsWith('https://ai.example/')
      ? Response.json({choices:[{message:{content:JSON.stringify({items:[{id:'selection',translatedText:updated}]})}}]})
      : Response.json([[['熟能生巧。','Practice makes perfect.']]]);
  }, updated);
  await choice.selectOption('chrome');
  await save();
  await page.setViewportSize({width:345,height:350});
  await page.locator('#sample').evaluate(node => node.style.marginTop='275px');
  await select();
  await tools.clickSpeech('朗读译文');
  await until(() => worker.evaluate(() => self.speechLog.length === 1), 'original result read');
  await tools.clickNoticeButton('用 AI 重译');
  await until(async () => (await tools.selectionNotice())?.translation === updated, 'updated translation');
  await until(() => worker.evaluate(() => self.speechLog.length === 2), 'old speech stopped');
  await tools.clickSpeech('朗读译文');
  await until(() => worker.evaluate(() => self.speechLog.length === 3), 'new result read');
  assert.deepEqual(await worker.evaluate(() => self.speechLog), [translation, 'stop', updated]);
  await page.keyboard.press('Escape');
});

test('English avoids Albert, preserves Chinese, and previews and remembers local voices per engine', async t => {
  const { tools, options, choice, card, worker, select, save, inExtension, page } = await fixture(t);
  const voices = [
    {name:'Albert',lang:'en-US',localService:true}, {name:'Remote',lang:'en-US',localService:false},
    {name:'婷婷',lang:'zh-CN',localService:true}, {name:'Samantha',lang:'en-US',localService:true},
    {name:'Daniel',lang:'en-GB',localService:true}, {name:'美嘉',lang:'zh-TW',localService:true}
  ];
  await inExtension(`globalThis.log = [];
    Object.defineProperty(globalThis,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}}});
    Object.defineProperty(globalThis,'speechSynthesis',{value:{getVoices:()=>${JSON.stringify(voices)},
    speak:u=>log.push([u.voice.name,u.text]),cancel:()=>{}}});true`);
  await select();
  await tools.clickSpeech('朗读原文');
  await tools.clickSpeech('朗读译文');
  assert.deepEqual(await inExtension('log'), [['Samantha',phrase],['婷婷',translation]]);
  await page.keyboard.press('Escape');

  await options.addInitScript(voices => {
    window.samples = [];
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}}});
    Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>voices,
      speak:u=>{ samples.push([u.voice.name,u.text]); u.onend(); },cancel:()=>{}}});
  }, voices);
  await options.reload();
  const en = card.getByLabel('英文音色', {exact:true});
  const zh = card.getByLabel('中文音色', {exact:true});
  assert.equal(await en.locator('option:checked').textContent(),'自动选择 · Samantha');
  assert.equal(await zh.locator('option:checked').textContent(),'自动选择 · 婷婷');
  assert.doesNotMatch(await en.textContent(), /Remote|婷婷/);
  await en.selectOption('en-GB:Daniel');
  await card.getByRole('button',{name:'试听英文'}).click();
  await card.getByRole('button',{name:'试听中文'}).click();
  assert.deepEqual(await options.evaluate(()=>window.samples), [['Daniel',phrase],['婷婷',translation]]);
  await save();
  await options.reload();
  assert.equal(await en.inputValue(),'en-GB:Daniel');
  await select();
  await tools.clickSpeech('朗读原文');
  assert.deepEqual(await inExtension('log.at(-1)'), ['Daniel',phrase]);
  await page.keyboard.press('Escape');
  await worker.evaluate(voices=>{
    self.spoken = [];
    chrome.tts.getVoices=async()=>voices.map(v=>({lang:v.lang,voiceName:v.name,remote:!v.localService}));
    chrome.tts.isSpeaking=async()=>false;
    chrome.tts.speak=async(text,opts)=>{self.spoken.push(opts.voiceName);opts.onEvent({type:'end'});};
  }, voices);
  await choice.selectOption('chrome');
  await save();
  await select();
  await tools.clickSpeech('朗读原文');
  await until(()=>worker.evaluate(()=>self.spoken.length),'chrome english auto');
  assert.deepEqual(await worker.evaluate(()=>self.spoken),['Samantha']);
});

test('speech settings list compatible models and voices, handle pagination, and keep manual IDs', async t => {
  const { options, choice, card, save, worker } = await fixture(t);
  const requests = [];
  await options.route('https://generativelanguage.googleapis.com/v1beta/**', async route => {
    const req = route.request(), url = new URL(req.url());
    requests.push(url.pathname);
    assert.equal(req.headers()['x-goog-api-key'],'synthetic-google');
    assert.equal(req.method(),'GET');
    assert.equal(req.postData(),null);
    if (url.pathname.endsWith('/models')) return route.fulfill({json:url.searchParams.has('pageToken')
      ? {models:[{name:'models/gemini-demo-tts'}]}
      : {models:[{name:'models/gemini-only-chat'},{name:'models/gemini-demo-tts'}], nextPageToken:'page2'}});
    assert.equal(url.searchParams.get('type'),'prebuilt');
    return route.fulfill({json:url.searchParams.has('page_token')
      ? {voices:[{id:'Another',language_code:'en-US'}]}
      : {voices:[{id:'First'},{id:'Private',type:'prompted'}], next_page_token:'p2'}});
  });
  await choice.selectOption('google');
  const models = card.getByLabel('模型',{exact:true});
  const voices = card.getByLabel('音色 ID',{exact:true});
  assert.match(await models.textContent(), /gemini-3.8-flash-lite-tts/);
  await models.selectOption('gemini-3.8-flash-lite-tts');
  await voices.selectOption('Puck');
  await card.getByLabel('密钥',{exact:true}).fill('synthetic-google');
  assert.deepEqual(requests,[]);
  await card.getByRole('button',{name:'刷新模型'}).click();
  await models.locator('option[value="gemini-demo-tts"]').waitFor({state:'attached'});
  assert.equal(await models.locator('option[value="gemini-demo-tts"]').count(),1);
  assert.doesNotMatch(await models.textContent(),/only-chat/);
  assert.equal(await models.inputValue(),'gemini-3.8-flash-lite-tts');
  await card.getByRole('button',{name:'刷新音色'}).click();
  await voices.locator('option[value="Another"]').waitFor({state:'attached'});
  assert.doesNotMatch(await voices.textContent(),/Private/);
  assert.equal(await voices.inputValue(),'Puck');
  assert.deepEqual(requests,['/v1beta/models','/v1beta/models','/v1beta/voices','/v1beta/voices']);
  await models.selectOption('gemini-demo-tts');
  await voices.selectOption('Another');
  await save();
  await options.reload();
  assert.equal(await models.inputValue(),'gemini-demo-tts');
  assert.equal(await voices.inputValue(),'Another');
  await choice.selectOption('openai');
  await card.getByLabel('密钥',{exact:true}).fill('synthetic-openai');
  await options.route('https://api.openai.com/v1/models', async route => {
    assert.equal(route.request().headers().authorization,'Bearer synthetic-openai');
    await route.fulfill({json:{data:[{id:'gpt-realtime-2.1-2026-01-01'},{id:'gpt-realtime-whisper'},{id:'gpt-4o'}]}});
  });
  await card.getByRole('button',{name:'刷新模型'}).click();
  await models.locator('option[value="gpt-realtime-2.1-2026-01-01"]').waitFor({state:'attached'});
  assert.doesNotMatch(await models.textContent(),/whisper|gpt-4o/);
  await voices.selectOption('cedar');
  await choice.selectOption('qwen');
  await voices.selectOption('Jennifer');
  await choice.selectOption('doubao');
  await card.getByLabel('资源 ID',{exact:true}).selectOption('seed-tts-1.0');
  assert.equal(await voices.inputValue(),'zh_female_shuangkuaisisi_moon_bigtts');
  await voices.selectOption('');
  await card.getByLabel('自定义音色 ID').fill('custom-test-voice');
  await card.getByLabel('密钥',{exact:true}).fill('synthetic-doubao');
  await save();
  const config = await worker.evaluate(async()=>(await chrome.storage.session.get('profile:speech:doubao'))['profile:speech:doubao']);
  assert.equal(config.voice,'custom-test-voice');
  assert.equal(config.model,'seed-tts-1.0');
});
