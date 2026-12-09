import { accept, reject, call, button, element, errorText, pageCall, tools, engineMenu, engines, engineLabel, isEngine, isOpenEngine, directionLabels, isWebDirection, type WebDirection, type Prefs, type Profile, type ReadingState, type Article, type Batch, type Direction, type Task, type Usage } from './contracts';
import { aiTranslate, summarize, summaryPrompt, visionSystem, visionTranslate } from './providers';
import { enableLocal, localStatus, localTranslate } from './local';
import { prefs, profile, restrictStorage } from './store';
import { decodeQr, generateQr } from './qr';
import { watchTheme } from './theme';

void watchTheme();

const app = document.querySelector<HTMLElement>('#app')!;
const popup = document.body.dataset.view === 'popup';
const header = element('header');
const icon = element('img'); icon.src = 'et.png'; icon.alt = '';
const settings = button('设置', () => void chrome.runtime.openOptionsPage());
if (popup) settings.prepend(popupIcon('settings'));
header.append(icon, element('strong', 'Eclair Tools'), settings);
const workspace = element('section'); workspace.className = 'section';
app.append(header, workspace);
const status = element('p'); status.className = 'status'; status.setAttribute('role', 'status');
const account = restrictStorage();
let tabId: number | undefined, windowId: number | undefined, tabUrl = '';
let contextDocument: string | undefined;
let activeTask: AbortController | undefined;
let current = 0;
interface ScreenshotContext { tabId: number; documentId?: string; token: string; }
let pendingScreenshot: ScreenshotContext | undefined;
let pastedScreenshot: (ScreenshotContext & { receive: (image: Blob) => Promise<void> }) | undefined;
let popupTab: 'reading' | 'qr' = 'reading';
const translations = new Map<string, { controller: AbortController; documentId?: string }>();
const usage = new Map<string, Usage>();
const pageUrl = (url: string) => url.split('#')[0];

function reset() {
  activeTask?.abort();
  for (const { controller } of translations.values()) controller.abort();
  translations.clear(); usage.clear();
  contextDocument = undefined;
  current++;
  renderStart();
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabId !== tab?.id || pageUrl(tabUrl) !== pageUrl(tab?.url ?? '')) {
    tabId = tab?.id; windowId = tab?.windowId; tabUrl = tab?.url ?? '';
    reset();
  }
}
const ready = activeTab();
chrome.tabs.onActivated.addListener(info => {
  if (info.windowId === windowId) { if (tabId !== info.tabId) { tabId = undefined; reset(); } void activeTab(); }
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id !== tabId) return;
  if (change.status === 'loading' || change.url && pageUrl(change.url) !== pageUrl(tabUrl)) reset();
  if (change.url) tabUrl = change.url;
});
chrome.tabs.onRemoved.addListener(id => { if (id === tabId) { tabId = undefined; tabUrl = ''; reset(); } });
window.addEventListener('pagehide', () => {
  cancelPendingScreenshot();
  stopScreenshotPaste();
  activeTask?.abort();
  for (const { controller } of translations.values()) controller.abort();
});

function show(message: string) { status.textContent = message; }
function section(title: string) {
  cancelPendingScreenshot();
  stopScreenshotPaste();
  activeTask?.abort();
  current++;
  const heading = element('h1', title);
  if (popup) {
    const back = button('返回工具', () => renderStart(true));
    back.className = 'popup-back';
    workspace.replaceChildren(back, heading, status);
  } else workspace.replaceChildren(heading, status);
  show('');
  return current;
}
function row(...items: HTMLElement[]) {
  const result = element('div'); result.className = 'row'; result.append(...items); return result;
}
function text(value: string, name = 'p') {
  const node = document.createElement(name); node.className = 'result'; node.textContent = value; return node;
}
function copy(value: string, label = '复制内容') {
  return button(label, () => void navigator.clipboard.writeText(value).then(() => show('已复制。'), error => show(errorText(error))));
}
function report(promise: Promise<unknown>) { void promise.catch(error => show(errorText(error))); }
function requireTab() { if (tabId === undefined) throw new Error('找不到当前标签。'); return tabId; }
async function profileFor(id: 'text' | 'vision') {
  await account;
  const config = await profile(id);
  if (!config) throw new Error(id === 'text' ? '请先在设置配置文本 AI。' : '请先在设置配置支持图片的 AI 模型。');
  return config;
}
function showUsage() {
  const target = requireTab();
  report((async () => {
    const pageUsage = await (popup ? call<Usage[]>({ action: 'popupPage', command: 'usage' }) : pageCall<Usage[]>(target, { action: 'usage' })).catch(() => []);
    const values = [...new Map([...pageUsage, ...usage.values()].map(item => [item.requestId, item])).values()];
    const totals = new Map<string, number>();
    for (const item of values) if (item.count !== undefined) {
      const label = (item.feature ? item.feature + ' · ' : '') + item.unit + (item.estimated ? '（估算）' : '');
      totals.set(label, (totals.get(label) ?? 0) + item.count);
    }
    const unknown = values.filter(item => item.count === undefined).length;
    show(values.length ? [...totals].map(([label, count]) => count + ' ' + label).join('，') + (unknown ? ' · ' + unknown + ' 项用量未知' : '') : '本页还没有云服务用量记录。');
  })());
}

function popupIcon(name: string) {
  const glyph = element('img');
  glyph.src = 'popup-icons/' + name + '.svg';
  glyph.alt = '';
  glyph.className = 'popup-icon';
  return glyph;
}

function renderStart(focusTab = false) {
  if (!popup) {
    section('选择一个工具');
    workspace.append(row(button('启用 Chrome 本地翻译', () => report(prefs().then(value => setupLocal(false, value.webDirection)))), button('生成二维码', generate), button('查看用量', showUsage)));
    return;
  }
  current++;
  const version = current;
  show('');
  const tabs = element('div');
  tabs.className = 'popup-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '工具分类');

  const panel = element('div');
  panel.className = 'popup-actions';
  panel.id = 'popup-tool-panel';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'popup-tab-' + popupTab);
  for (const [id, label] of [['reading', '阅读'], ['qr', '二维码']] as const) {
    const active = id === popupTab;
    const changeTab = (next: typeof popupTab) => {
      popupTab = next;
      renderStart(true);
    };
    const control = button(label, () => changeTab(id));
    control.id = 'popup-tab-' + id;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-selected', String(active));
    control.setAttribute('aria-controls', panel.id);
    control.tabIndex = active ? 0 : -1;
    control.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'reading' : event.key === 'End' ? 'qr' : id === 'reading' ? 'qr' : 'reading';
      changeTab(next);
    };
    tabs.append(control);
  }

  const open = (tool: string) => report(call({ action: 'popupTool', tabId: requireTab(), tool }));
  const command = (name: string) => call({ action: 'popupPage', command: name });
  const action = (label: string, iconName: string, run: () => void) => {
    const node = button(label, run);
    node.className = 'popup-action';
    node.prepend(popupIcon(iconName));
    return node;
  };

  if (popupTab === 'reading') {
    let reading: ReadingState | undefined;
    const engine = element('select');
    engine.setAttribute('aria-label', '本页翻译服务');
    engine.disabled = true;
    const label = element('label');
    const engineCaption = element('span', '本页翻译服务');
    label.className = 'popup-engine';
    label.append(engineCaption, engine);
    const bilingual = action('切换双语', 'languages', () => {
      if (!reading) return;
      report(call({ action: 'popupPage', command: 'toggle', tabId: requireTab(), ...reading }).then(() => window.close()));
    });
    bilingual.disabled = true;
    bilingual.classList.add('popup-primary');
    const state = element('span');
    state.className = 'popup-state';
    state.hidden = true;
    bilingual.append(state);
    function updateReading(value: ReadingState) {
      reading = value;
      engine.value = value.engine;
      engineCaption.textContent = '本页翻译服务 · ' + directionLabels[value.direction];
      state.textContent = value.enabled ? '双语' : '原文';
      state.hidden = false;
      bilingual.setAttribute('aria-pressed', String(value.enabled));
      bilingual.setAttribute('aria-label', '切换双语（当前：' + state.textContent + '）');
      bilingual.disabled = false;
    }
    if (tabId !== undefined) {
      const target = tabId;
      void Promise.all([
        call<Prefs>({ action: 'settings' }),
        call<ReadingState | undefined>({ action: 'popupPage', command: 'readingDetails', tabId: target })
      ]).then(([prefs, page]) => {
        if (version !== current) return;
        const selected = page ?? { engine: prefs.engine, localReady: false, enabled: false, direction: prefs.webDirection };
        engineMenu(engine, selected.engine);
        for (const item of Array.from(engine.options)) {
          const id = item.value;
          if (id === 'text' && prefs.textModel) item.textContent = engineLabel(id, prefs.textModel);
          if (isEngine(id) && id !== 'local' && !isOpenEngine(id) && !prefs.configured.includes(id)) {
            item.textContent = engines[id] + '（需配置）';
            item.disabled = true;
          }
        }
        updateReading(selected);
        engine.disabled = false;
      }).catch(error => { if (version === current) show(errorText(error)); });
    }
    engine.onchange = async () => {
      if (!isEngine(engine.value) || !reading) return;
      const selected = engine.value, target = requireTab();
      engine.disabled = true;
      bilingual.disabled = true;
      try {
        const next = await call<ReadingState>({ action: 'popupPage', command: 'chooseEngine', tabId: target, engine: selected });
        if (version === current) {
          updateReading(next);
          show('本页使用「' + engines[next.engine] + '」。');
        }
      } catch (error) {
        if (version === current) { updateReading(reading); show(errorText(error)); }
      } finally { if (version === current) engine.disabled = false; }
    };
    panel.append(
      label,
      bilingual,
      action('划词翻译', 'scan-text', () => report(command('selection').then(() => window.close()))),
      action('总结全文', 'file-text', () => open('summary')),
      action('截图翻译', 'image', () => open('screenshot'))
    );
  } else {
    const pasteShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
    const paste = action('粘贴识码', 'clipboard', () => show('复制二维码截图后，按 ' + pasteShortcut + ' 识别。'));
    paste.classList.add('popup-primary');
    paste.append(element('kbd', pasteShortcut));
    panel.append(
      paste,
      action('框选识码', 'scan-qr-code', () => open('scan')),
      action('生成二维码', 'qr-code', generate)
    );
  }
  const footer = element('footer');
  footer.className = 'popup-footer';
  footer.append(
    button('查看用量', showUsage),
    button('隐藏本站 ET', () => report(command('hide').then(() => show('已隐藏，可以在设置恢复。'))))
  );
  workspace.replaceChildren(tabs, panel, status, footer);
  if (focusTab) tabs.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
}
renderStart();
if (popup) document.addEventListener('paste', event => {
  const image = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith('image/'))?.getAsFile();
  if (!image) { show('剪贴板里没有图片，请先复制二维码截图。'); return; }
  event.preventDefault(); report(scan(image));
});

async function scan(image: string | Blob) {
  const id = section('识别二维码');
  show('正在本机识别…');
  const results = await decodeQr(image);
  if (id !== current) return;
  show(results.length ? '识别到 ' + results.length + ' 项。' : '没读到二维码，请重新框选或粘贴清晰截图。');
  for (const value of results) {
    const box = element('div'); box.className = 'card';
    const buttons = row(copy(value));
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        buttons.append(button('打开链接', () => report(chrome.tabs.create({ url: url.href }))));
      }
    } catch { /* Ordinary text has no link action. */ }
    box.append(text(value), buttons); workspace.append(box);
  }
}
function generate() {
  section('生成二维码');
  const input = element('textarea'); input.placeholder = '输入文字或网址'; input.setAttribute('aria-label', '二维码内容');
  const preview = element('img'); preview.className = 'preview'; preview.alt = '二维码'; preview.hidden = true;
  const download = element('a', '下载 PNG'); download.className = 'download'; download.download = 'eclair-qr.png';
  download.setAttribute('aria-disabled', 'true');
  let png: string | undefined, revision = 0;
  const copyImage = button('复制二维码图片', () => {
    if (!png) return;
    const image = png;
    report(navigator.clipboard.write([new ClipboardItem({ 'image/png': fetch(image).then(response => response.blob()) })])
      .then(() => show('已复制二维码图片。')).catch(() => show('系统未允许复制图片，可以下载 PNG。')));
  });
  copyImage.disabled = true;
  const refresh = async () => {
    const version = ++revision;
    png = undefined; preview.hidden = true; download.removeAttribute('href'); copyImage.disabled = true;
    download.setAttribute('aria-disabled', 'true'); show('');
    if (!input.value) return;
    try {
      const result = await generateQr(input.value);
      if (version !== revision) return;
      png = result; preview.src = result; preview.hidden = false; download.href = result;
      copyImage.disabled = false; download.setAttribute('aria-disabled', 'false');
    } catch { if (version === revision) show('文字太长，请缩短后再生成。'); }
  };
  input.oninput = () => void refresh();
  const useUrl = button('使用当前网址', () => { input.value = tabUrl; void refresh(); });
  useUrl.disabled = !/^https?:/.test(tabUrl);
  workspace.append(input, row(useUrl, copyImage, download), preview);
  input.focus();
}
function setupLocal(startWhenReady = false, direction: WebDirection = 'en-zh') {
  const version = section('Chrome 本地翻译'), target = tabId;
  const name = directionLabels[direction];
  const textLine = element('p', '首次使用需要准备' + name + '语言包。也可以只在本页使用 Google 旧版翻译。');
  const translate = button('使用本地模型翻译当前页', () => report(pageCall(requireTab(), { action: 'localRetry' }, contextDocument)));
  translate.disabled = true;
  const useGoogle = button('本页用 Google 翻译', () => report(pageCall(requireTab(), { action: 'tryGoogle' }, contextDocument)
    .then(() => show('当前页已切换为 Google 旧版翻译。'))));
  async function enable(start: boolean) {
    show('正在准备' + name + '语言包…');
    download.disabled = true;
    try {
      await enableLocal(value => { if (version === current) show('正在下载 · ' + value + '%'); }, direction);
      if (version !== current || target !== tabId) return;
      show('本地模型已就绪。');
      translate.disabled = false;
      if (start) await pageCall(requireTab(), { action: 'localRetry' }, contextDocument);
    } catch (error) {
      if (version === current) show(errorText(error) + ' 可以改用下方的 Google 旧版翻译。');
    } finally { download.disabled = false; }
  }
  const download = button('启用或下载语言包', () => void enable(startWhenReady));
  workspace.append(textLine, row(download, translate, useGoogle));
  void localStatus(direction).then(state => {
    if (version !== current) return;
    if (state === 'available') void enable(startWhenReady);
    else if (state === 'unavailable') {
      show('这个 Chrome 环境暂不支持本地' + name + '。');
      download.disabled = true;
    }
  }).catch(() => { if (version === current) show('无法检查 Chrome 本地语言包。'); });
}
function reviewField(label: string, value: string, readonly = false) {
  const wrapper = element('label', label);
  const editor = element('textarea');
  editor.value = value;
  editor.readOnly = readonly;
  editor.className = 'ai-review-text';
  editor.setAttribute('aria-label', label);
  editor.rows = readonly ? 6 : 5;
  wrapper.append(editor);
  return { wrapper, editor };
}
function reviewDestination(config: Profile) {
  const provider = element('p', '发送至 ' + new URL(config.endpoint ?? '').host + ' · ' + config.model);
  provider.className = 'muted';
  return provider;
}

function articleSummary(article?: Article, promptDraft?: string) {
  const id = section('总结全文'), documentId = contextDocument, tab = requireTab();
  function previewSource(action: 'articleSelection' | 'articleSnapshot') {
    const edited = promptField && promptField.editor.value !== preset ? promptField.editor.value : undefined;
    report(pageCall<Article>(tab, { action }, documentId).then(next => {
      if (id === current) articleSummary(next, edited);
    }));
  }
  const summarizeSelection = button('使用选中文字', () => previewSource('articleSelection'));
  workspace.append(row(summarizeSelection, ...(article?.coverage === '选区' ? [button('改用全文', () => previewSource('articleSnapshot'))] : [])));
  const preset = article ? summaryPrompt(article) : '';
  const promptField = article?.blocks.length ? reviewField('系统提示词', promptDraft ?? preset) : undefined;
  if (!article?.blocks.length || !promptField) {
    show('未识别到正文。可以在网页选一段文字，再点「使用选中文字」。');
    return;
  }
  const preview = reviewField(article.coverage === '选区' ? '待发送的选中文字' : '待发送的正文',
    article.blocks.map(block => '[' + block.blockId + '] ' + block.text).join('\n\n'), true);
  const result = element('section');
  const destination = element('div');
  const source = element('p', article.title + ' · ' + article.coverage);
  source.className = 'muted';
  let config: Profile | undefined;
  let sending = false;
  async function run() {
    if (!config || sending || id !== current) return;
    const system = promptField!.editor.value;
    if (!system.trim()) { show('请填写系统提示词。'); return; }
    const controller = new AbortController();
    activeTask = controller;
    sending = true; send.disabled = true;
    promptField!.editor.disabled = true;
    result.replaceChildren();
    show('正在生成中文摘要…');
    try {
      const answer = await summarize(article!, config, controller.signal, item => usage.set(item.requestId, { ...item, feature: '文章总结' }), system);
      if (id !== current || controller.signal.aborted) return;
      show('摘要已生成。');
      result.append(element('h2', '一句话概括'), text(answer.overview), element('h2', '主要观点'));
      for (const point of answer.points) {
        const box = element('div'); box.className = 'card'; box.append(text(point.point));
        if (point.blockIds.length) {
          const quote = element('small', point.quote); quote.className = 'source';
          box.append(quote, button('看原文', () => report(pageCall(tab, { action: 'locate', articleId: article!.articleId, id: point.blockIds[0], quote: point.quote }, documentId))));
        } else box.append(element('small', '原文位置待核对'));
        result.append(box);
      }
      const markdown = '# ' + article!.title + '\n\n来源：' + article!.url + '\n\n' + answer.overview + '\n\n'
        + answer.points.map(point => '- ' + point.point).join('\n');
      result.append(row(copy(markdown, '复制 Markdown'), button('用量', showUsage)));
    } catch (error) {
      if (id === current && !controller.signal.aborted) show(errorText(error));
    } finally {
      sending = false; send.disabled = false; promptField!.editor.disabled = false;
    }
  }
  const send = button('发送给 AI', () => void run());
  send.classList.add('primary'); send.disabled = true;
  workspace.append(source, destination, preview.wrapper, promptField.wrapper, row(send), result);
  show('确认待发送内容和提示词后再发送。');
  void profileFor('text').then(value => {
    if (id !== current) return;
    config = value;
    destination.append(reviewDestination(value));
    send.disabled = false;
  }).catch(error => { if (id === current) show(errorText(error)); });
}

function cancelPendingScreenshot() {
  const pending = pendingScreenshot;
  pendingScreenshot = undefined;
  if (pending) void pageCall(pending.tabId, { action: 'cancelCrop', token: pending.token }, pending.documentId).catch(() => {});
}

function stopScreenshotPaste() {
  const target = pastedScreenshot;
  pastedScreenshot = undefined;
  if (target) void pageCall(target.tabId, { action: 'stopScreenshotPaste', token: target.token }, target.documentId).catch(() => {});
}

function startScreenshot() {
  const target = requireTab(), documentId = contextDocument, token = crypto.randomUUID();
  const id = section('手动截图');
  pendingScreenshot = { tabId: target, documentId, token };
  show('请在网页内框选所需区域，按 Esc 可取消。');
  workspace.append(row(button('取消截图', () => screenshotSources('已取消截图。'))));
  void pageCall(target, { action: 'beginCrop', tool: 'screenshot', token }, documentId).catch(error => {
    if (id === current) screenshotSources(errorText(error));
  });
}

function screenshotSources(message = '') {
  const target = requireTab(), documentId = contextDocument, token = crypto.randomUUID();
  const id = section('截图翻译');
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
  const zone = element('div', '按 ' + shortcut + ' 粘贴已复制的图片');
  zone.className = 'card screenshot-paste-area';
  zone.tabIndex = 0;
  zone.setAttribute('aria-label', '截图图片粘贴区');
  const actions = row(button('手动截图', startScreenshot));
  workspace.append(zone, actions);
  show(message);

  let received = false;
  async function receive(image: Blob) {
    if (id !== current || received) return;
    received = true;
    show('正在读取图片…');
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(image);
      if (id !== current) return;
      const canvas = element('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      const data = canvas.toDataURL('image/png');
      if (!data.startsWith('data:image/png')) throw new Error('无法读取这张图片，请重新复制后粘贴。');
      imageTranslate(data, 'clipboard');
    } catch {
      received = false;
      if (id === current) show('无法读取这张图片，请重新复制后粘贴。');
    } finally { bitmap?.close(); }
  }
  pastedScreenshot = { tabId: target, documentId, token, receive };
  zone.focus();
  void pageCall(target, { action: 'startScreenshotPaste', token }, documentId).catch(() => {});

  if (navigator.clipboard?.read) actions.append(button('读取剪贴板图片', () => void (async () => {
    try {
      const items = await navigator.clipboard.read();
      const item = items.find(value => value.types.some(type => type.startsWith('image/')));
      const type = item?.types.find(value => value.startsWith('image/'));
      if (item && type) {
        await receive(await item.getType(type));
        return;
      }
      if (id === current && !received) show('剪贴板里没有图片，请先复制图片。');
    } catch {
      if (id === current && !received) show('可以直接按 ' + shortcut + ' 粘贴。');
    }
  })()));
}

if (!popup) {
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !pendingScreenshot) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    screenshotSources('已取消截图。');
  }, true);
  document.addEventListener('paste', event => {
    if (!pastedScreenshot) return;
    const file = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith('image/'))?.getAsFile();
    if (!file) { show('剪贴板里没有可粘贴的图片。'); return; }
    event.preventDefault();
    void pastedScreenshot.receive(file);
  });
}

function imageTranslate(image: string, source: 'capture' | 'clipboard' = 'capture') {
  const id = section('截图翻译');
  const preview = element('img');
  preview.className = 'preview ai-crop-preview';
  preview.src = image;
  preview.alt = source === 'capture' ? '待发送的截图选区' : '待发送的剪贴板图片';
  const enlarge = button('放大预览', () => {
    const expanded = preview.classList.toggle('expanded');
    enlarge.textContent = expanded ? '缩小预览' : '放大预览';
    enlarge.setAttribute('aria-expanded', String(expanded));
  });
  enlarge.setAttribute('aria-expanded', 'false');
  const select = element('select');
  select.setAttribute('aria-label', '截图翻译方向');
  for (const [value, label] of [['auto', '自动判断'], ['en-zh', '英译中'], ['zh-en', '中译英']]) {
    const option = element('option', label); option.value = value; select.append(option);
  }
  const prompt = reviewField('系统提示词', visionSystem);
  const destination = element('div');
  const result = element('section');
  let config: Profile | undefined;
  let sending = false;
  async function run(automatic = false) {
    if (!config || sending || id !== current) return;
    const system = prompt.editor.value;
    if (!system.trim()) { show('请填写系统提示词。'); return; }
    const direction = select.value as Direction;
    const controller = new AbortController();
    activeTask = controller;
    sending = true;
    send.disabled = true; prompt.editor.disabled = true; select.disabled = true;
    send.textContent = 'AI 翻译中…';
    send.setAttribute('aria-busy', 'true');
    result.replaceChildren();
    show(automatic ? '正在自动发送图片，等待 AI 返回译文…' : '正在发送图片，等待 AI 返回译文…');
    let failed = false;
    try {
      const translated = await visionTranslate(image, direction, config, controller.signal, system);
      if (id !== current || controller.signal.aborted) return;
      usage.set(translated.usage.requestId, { ...translated.usage, feature: '截图翻译' });
      show(translated.blocks.length ? '翻译已完成。' : '图片里没有可读文字，可以更换图片。');
      if (!translated.blocks.length) return;
      const target = translated.blocks.map(block => block.translation).join('\n');
      const source = translated.blocks.map(block => block.source).join('\n');
      result.append(element('h2', '译文'), text(target), copy(target, '复制译文'), element('h2', '识别原文'), text(source), copy(source, '复制原文'));
      if (translated.notes.length) result.append(element('h2', '英文语法与词组'), text(translated.notes.join('\n')));
      result.append(row(button('用量', showUsage)));
    } catch (error) {
      failed = true;
      if (id === current && !controller.signal.aborted) show('AI 翻译失败。' + errorText(error));
    } finally {
      sending = false; send.disabled = false; prompt.editor.disabled = false; select.disabled = false;
      send.textContent = failed ? '重试翻译' : '发送给 AI';
      send.removeAttribute('aria-busy');
    }
  }
  const send = button('发送给 AI', () => void run());
  send.classList.add('primary'); send.disabled = true;
  workspace.append(destination, preview, row(enlarge, select), prompt.wrapper, row(send, button('更换图片', () => screenshotSources())), result);
  show('正在读取视觉 AI 设置…');
  let edited = false;
  select.onchange = () => { edited = true; };
  prompt.editor.oninput = () => { edited = true; };
  void Promise.all([profileFor('vision'), prefs()]).then(([value, preferences]) => {
    if (id !== current) return;
    config = value;
    destination.append(reviewDestination(value));
    send.disabled = false;
    if (preferences.screenshotAuto && !edited) void run(true);
    else show('确认图片和提示词后再发送。');
  }).catch(error => { if (id === current) show(errorText(error)); });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (popup || sender.id !== chrome.runtime.id || sender.tab || !message.action?.startsWith('panel:')) return;
  if (typeof message.tabId !== 'number' || message.tabId !== tabId) return;
  if (message.action === 'panel:ping') { reply(accept(true)); return; }
  if (message.action === 'panel:cancel') {
    const task = translations.get(message.requestId);
    if (task?.documentId === message.documentId) task?.controller.abort();
    reply(accept(true)); return;
  }
  if (message.action !== 'panel:dispatch') return;
  async function run(): Promise<Batch | boolean> {
    await ready;
    if (message.tabId !== tabId) throw new Error('侧栏所属标签已变化。');
    const payload = message.payload;
    if (payload.action === 'pasteScreenshot') {
      const target = pastedScreenshot;
      if (target && target.token === payload.token && (!target.documentId || target.documentId === message.documentId)
        && typeof payload.image === 'string' && /^data:image\/[\w.+-]+;base64,/.test(payload.image)) {
        void fetch(payload.image).then(response => response.blob()).then(target.receive).catch(() => {
          if (pastedScreenshot === target) show('无法读取剪贴板图片，请重新粘贴。');
        });
      }
      return true;
    }
    if (payload.action === 'cropCancelled' || payload.action === 'visionImage') {
      const pending = pendingScreenshot;
      if (!pending || pending.token !== payload.token || pending.documentId && pending.documentId !== message.documentId) return true;
      pendingScreenshot = undefined;
      contextDocument = message.documentId ?? contextDocument;
      if (payload.action === 'visionImage') imageTranslate(payload.image);
      else screenshotSources(typeof payload.error === 'string' ? payload.error : '已取消截图。');
      return true;
    }
    if (contextDocument && message.documentId && message.documentId !== contextDocument) reset();
    contextDocument = message.documentId ?? contextDocument;
    switch (payload.action) {
      case 'localSetup': setupLocal(payload.startWhenReady === true, isWebDirection(payload.direction) ? payload.direction : undefined); break;
      case 'translationSetup': section('AI 网页翻译'); show('译文会显示在原文下方。保持侧栏打开。'); workspace.append(button('查看用量', showUsage)); break;
      case 'waitingCrop': section(tools.find(([key]) => key === payload.tool)![1]); show('请在网页内框选所需区域。'); break;
      case 'summary': articleSummary(payload.article); break;
      case 'generate': generate(); break;
      case 'readTranslation': section('段落译文'); workspace.append(text(payload.reading), copy(payload.reading)); break;
      case 'scanImage': void scan(payload.image).catch(error => show(errorText(error))); break;
      case 'screenshotSources': screenshotSources(); break;
      case 'startScreenshot': startScreenshot(); break;
      case 'translate': {
        const task = payload.task as Task, controller = new AbortController();
        translations.set(task.requestId,{ controller, documentId: message.documentId });
        try {
          const batch = task.engine === 'text' ? await aiTranslate(task,await profileFor('text'),controller.signal)
            : await localTranslate(task,controller.signal);
          if (batch.usage) usage.set(batch.usage.requestId,batch.usage);
          return batch;
        } finally { translations.delete(task.requestId); }
      }
      default: throw new Error('侧栏操作不可用。');
    }
    return true;
  }
  void run().then(value => reply(accept(value)), error => reply(reject(error)));
  return true;
});
