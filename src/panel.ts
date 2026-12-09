import { t } from './i18n';
import { accept, reject, call, button, element, errorText, pageCall, tools, engineMenu, engines, engineLabel, isEngine, isOpenEngine, directionLabels, isWebDirection, type WebDirection, type Prefs, type Profile, type ReadingState, type Article, type Batch, type Direction, type Task, type Usage } from './contracts';
import { aiTranslate, summarize, summaryPrompt, visionSystem, visionTranslate } from './providers';
import { enableLocal, localStatus, localTranslate } from './local';
import { prefs, profile, restrictStorage } from './store';
import { decodeQr, generateQr } from './qr';
import { watchTheme } from './theme';

void watchTheme();

document.documentElement.lang = t('uiLanguage');

const app = document.querySelector<HTMLElement>('#app')!;
const popup = document.body.dataset.view === 'popup';
const header = element('header');
const icon = element('img'); icon.src = 'et.png'; icon.alt = '';
const settings = button(t('settings'), () => void chrome.runtime.openOptionsPage());
if (popup) settings.prepend(popupIcon('settings'));
header.append(icon, element('strong', 'ED Tools'), settings);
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
    const back = button(t('backToTools'), () => renderStart(true));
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
function copy(value: string, label = t('copyContent')) {
  return button(label, () => void navigator.clipboard.writeText(value).then(() => show(t('copied')), error => show(errorText(error))));
}
function report(promise: Promise<unknown>) { void promise.catch(error => show(errorText(error))); }
function requireTab() { if (tabId === undefined) throw new Error(t('noCurrentTab')); return tabId; }
async function profileFor(id: 'text' | 'vision') {
  await account;
  const config = await profile(id);
  if (!config) throw new Error(id === 'text' ? t('configureTextAi') : t('configureVisionAi'));
  return config;
}
function showUsage() {
  const target = requireTab();
  const features = {
    '网页翻译': t('webTranslation'), '划词翻译': t('selectionTranslation'),
    '文章总结': t('articleSummary'), '截图翻译': t('screenshotTranslation')
  } satisfies Record<NonNullable<Usage['feature']>, string>;
  report((async () => {
    const pageUsage = await (popup ? call<Usage[]>({ action: 'popupPage', command: 'usage' }) : pageCall<Usage[]>(target, { action: 'usage' })).catch(() => []);
    const values = [...new Map([...pageUsage, ...usage.values()].map(item => [item.requestId, item])).values()];
    const totals = new Map<string, number>();
    for (const item of values) if (item.count !== undefined) {
      const label = (item.feature ? features[item.feature] + ' · ' : '') + (item.unit === '字符' ? t('characters') : item.unit) + (item.estimated ? t('estimated') : '');
      totals.set(label, (totals.get(label) ?? 0) + item.count);
    }
    const unknown = values.filter(item => item.count === undefined).length;
    show(values.length ? [...totals].map(([label, count]) => count + ' ' + label).join(', ') + (unknown ? ' · ' + t('usageUnknown', unknown) : '') : t('noUsage'));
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
    section(t('chooseTool'));
    workspace.append(row(button(t('enableChromeTranslation'), () => report(prefs().then(value => setupLocal(false, value.webDirection)))), button(t('generateQr'), generate), button(t('viewUsage'), showUsage)));
    return;
  }
  current++;
  const version = current;
  show('');
  const tabs = element('div');
  tabs.className = 'popup-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('toolCategories'));

  const panel = element('div');
  panel.className = 'popup-actions';
  panel.id = 'popup-tool-panel';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'popup-tab-' + popupTab);
  for (const [id, label] of [['reading', t('reading')], ['qr', t('qrCode')]] as const) {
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
    engine.setAttribute('aria-label', t('pageTranslationProvider'));
    engine.disabled = true;
    const label = element('label');
    const engineCaption = element('span', t('pageTranslationProvider'));
    label.className = 'popup-engine';
    label.append(engineCaption, engine);
    const bilingual = action(t('toggleBilingual'), 'languages', () => {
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
      engineCaption.textContent = t('pageTranslationProviderDirection', directionLabels[value.direction]);
      state.textContent = value.enabled ? t('bilingual') : t('original');
      state.hidden = false;
      bilingual.setAttribute('aria-pressed', String(value.enabled));
      bilingual.setAttribute('aria-label', t('toggleBilingualState', state.textContent));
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
            item.textContent = engines[id] + t('needsSetup');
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
          show(t('pageProviderSet', engines[next.engine]));
        }
      } catch (error) {
        if (version === current) { updateReading(reading); show(errorText(error)); }
      } finally { if (version === current) engine.disabled = false; }
    };
    panel.append(
      label,
      bilingual,
      action(t('selectionTranslation'), 'scan-text', () => report(command('selection').then(() => window.close()))),
      action(t('summarizeArticle'), 'file-text', () => open('summary')),
      action(t('screenshotTranslation'), 'image', () => open('screenshot'))
    );
  } else {
    const pasteShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
    const paste = action(t('pasteQr'), 'clipboard', () => show(t('qrPasteShortcut', pasteShortcut)));
    paste.classList.add('popup-primary');
    paste.append(element('kbd', pasteShortcut));
    panel.append(
      paste,
      action(t('selectQrArea'), 'scan-qr-code', () => open('scan')),
      action(t('generateQr'), 'qr-code', generate)
    );
  }
  const footer = element('footer');
  footer.className = 'popup-footer';
  footer.append(
    button(t('viewUsage'), showUsage),
    button(t('hideEtOnSite'), () => report(command('hide').then(() => show(t('siteHidden')))))
  );
  workspace.replaceChildren(tabs, panel, status, footer);
  if (focusTab) tabs.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
}
renderStart();
if (popup) document.addEventListener('paste', event => {
  const image = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith('image/'))?.getAsFile();
  if (!image) { show(t('noQrInClipboard')); return; }
  event.preventDefault(); report(scan(image));
});

async function scan(image: string | Blob) {
  const id = section(t('scanQr'));
  show(t('scanningOnDevice'));
  const results = await decodeQr(image);
  if (id !== current) return;
  show(results.length ? t('qrResultsFound', results.length) : t('noQrFound'));
  for (const value of results) {
    const box = element('div'); box.className = 'card';
    const buttons = row(copy(value));
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        buttons.append(button(t('openLink'), () => report(chrome.tabs.create({ url: url.href }))));
      }
    } catch { /* Ordinary text has no link action. */ }
    box.append(text(value), buttons); workspace.append(box);
  }
}
function generate() {
  section(t('generateQr'));
  const input = element('textarea'); input.placeholder = t('qrInputPlaceholder'); input.setAttribute('aria-label', t('qrContent'));
  const preview = element('img'); preview.className = 'preview'; preview.alt = t('qrCode'); preview.hidden = true;
  const download = element('a', t('downloadPng')); download.className = 'download'; download.download = 'ed-tools-qr.png';
  download.setAttribute('aria-disabled', 'true');
  let png: string | undefined, revision = 0;
  const copyImage = button(t('copyQrImage'), () => {
    if (!png) return;
    const image = png;
    report(navigator.clipboard.write([new ClipboardItem({ 'image/png': fetch(image).then(response => response.blob()) })])
      .then(() => show(t('qrImageCopied'))).catch(() => show(t('copyQrImageBlocked'))));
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
    } catch { if (version === revision) show(t('qrInputTooLong')); }
  };
  input.oninput = () => void refresh();
  const useUrl = button(t('useCurrentUrl'), () => { input.value = tabUrl; void refresh(); });
  useUrl.disabled = !/^https?:/.test(tabUrl);
  workspace.append(input, row(useUrl, copyImage, download), preview);
  input.focus();
}
function setupLocal(startWhenReady = false, direction: WebDirection = 'en-zh') {
  const version = section(t('chromeTranslation')), target = tabId;
  const name = directionLabels[direction];
  const textLine = element('p', t('prepareLanguagePackDetails', name));
  const translate = button(t('translateThisPageOnDevice'), () => report(pageCall(requireTab(), { action: 'localRetry' }, contextDocument)));
  translate.disabled = true;
  const useGoogle = button(t('useGoogleForThisPage'), () => report(pageCall(requireTab(), { action: 'tryGoogle' }, contextDocument)
    .then(() => show(t('pageGoogleEnabled')))));
  async function enable(start: boolean) {
    show(t('preparingPairLanguagePack', name));
    download.disabled = true;
    try {
      await enableLocal(value => { if (version === current) show(t('downloadingProgress', value)); }, direction);
      if (version !== current || target !== tabId) return;
      show(t('localModelReady'));
      translate.disabled = false;
      if (start) await pageCall(requireTab(), { action: 'localRetry' }, contextDocument);
    } catch (error) {
      if (version === current) show(errorText(error) + ' ' + t('canTryGoogle'));
    } finally { download.disabled = false; }
  }
  const download = button(t('enableOrDownloadLanguagePack'), () => void enable(startWhenReady));
  workspace.append(textLine, row(download, translate, useGoogle));
  void localStatus(direction).then(state => {
    if (version !== current) return;
    if (state === 'available') void enable(startWhenReady);
    else if (state === 'unavailable') {
      show(t('pairLocalTranslationUnavailable', name));
      download.disabled = true;
    }
  }).catch(() => { if (version === current) show(t('chromeLanguagePackCheckFailed')); });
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
  const provider = element('p', t('sendDestination', new URL(config.endpoint ?? '').host, config.model ?? ''));
  provider.className = 'muted';
  return provider;
}

function articleSummary(article?: Article, promptDraft?: string) {
  const id = section(t('summarizeArticle')), documentId = contextDocument, tab = requireTab();
  function previewSource(action: 'articleSelection' | 'articleSnapshot') {
    const edited = promptField && promptField.editor.value !== preset ? promptField.editor.value : undefined;
    report(pageCall<Article>(tab, { action }, documentId).then(next => {
      if (id === current) articleSummary(next, edited);
    }));
  }
  const summarizeSelection = button(t('useSelectedText'), () => previewSource('articleSelection'));
  workspace.append(row(summarizeSelection, ...(article?.coverage === '选区' ? [button(t('useFullArticle'), () => previewSource('articleSnapshot'))] : [])));
  const preset = article ? summaryPrompt(article) : '';
  const promptField = article?.blocks.length ? reviewField(t('systemPrompt'), promptDraft ?? preset) : undefined;
  if (!article?.blocks.length || !promptField) {
    show(t('noArticleForSummary'));
    return;
  }
  const preview = reviewField(article.coverage === '选区' ? t('selectionToSend') : t('articleToSend'),
    article.blocks.map(block => '[' + block.blockId + '] ' + block.text).join('\n\n'), true);
  const result = element('section');
  const destination = element('div');
  const coverage = { '选区': t('selectedText'), '正文': t('articleContent'), '部分正文': t('partialArticle') };
  const source = element('p', article.title + ' · ' + coverage[article.coverage]);
  source.className = 'muted';
  let config: Profile | undefined;
  let sending = false;
  async function run() {
    if (!config || sending || id !== current) return;
    const system = promptField!.editor.value;
    if (!system.trim()) { show(t('systemPromptRequired')); return; }
    const controller = new AbortController();
    activeTask = controller;
    sending = true; send.disabled = true;
    promptField!.editor.disabled = true;
    result.replaceChildren();
    show(t('generatingSummary'));
    try {
      const answer = await summarize(article!, config, controller.signal, item => usage.set(item.requestId, { ...item, feature: '文章总结' }), system);
      if (id !== current || controller.signal.aborted) return;
      show(t('summaryComplete'));
      result.append(element('h2', t('oneSentenceSummary')), text(answer.overview), element('h2', t('keyPoints')));
      for (const point of answer.points) {
        const box = element('div'); box.className = 'card'; box.append(text(point.point));
        if (point.blockIds.length) {
          const quote = element('small', point.quote); quote.className = 'source';
          box.append(quote, button(t('viewOriginal'), () => report(pageCall(tab, { action: 'locate', articleId: article!.articleId, id: point.blockIds[0], quote: point.quote }, documentId))));
        } else box.append(element('small', t('sourceLocationUnverified')));
        result.append(box);
      }
      const markdown = '# ' + article!.title + '\n\n' + t('markdownSource', article!.url) + '\n\n' + answer.overview + '\n\n'
        + answer.points.map(point => '- ' + point.point).join('\n');
      result.append(row(copy(markdown, t('copyMarkdown')), button(t('usage'), showUsage)));
    } catch (error) {
      if (id === current && !controller.signal.aborted) show(errorText(error));
    } finally {
      sending = false; send.disabled = false; promptField!.editor.disabled = false;
    }
  }
  const send = button(t('sendToAi'), () => void run());
  send.classList.add('primary'); send.disabled = true;
  workspace.append(source, destination, preview.wrapper, promptField.wrapper, row(send), result);
  show(t('confirmContentAndPrompt'));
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
  const id = section(t('takeScreenshot'));
  pendingScreenshot = { tabId: target, documentId, token };
  show(t('selectScreenshotArea'));
  workspace.append(row(button(t('cancelScreenshot'), () => screenshotSources(t('screenshotCancelled')))));
  void pageCall(target, { action: 'beginCrop', tool: 'screenshot', token }, documentId).catch(error => {
    if (id === current) screenshotSources(errorText(error));
  });
}

function screenshotSources(message = '') {
  const target = requireTab(), documentId = contextDocument, token = crypto.randomUUID();
  const id = section(t('screenshotTranslation'));
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
  const zone = element('div', t('pasteClipboardShortcut', shortcut));
  zone.className = 'card screenshot-paste-area';
  zone.tabIndex = 0;
  zone.setAttribute('aria-label', t('screenshotPasteArea'));
  const actions = row(button(t('takeScreenshot'), startScreenshot));
  workspace.append(zone, actions);
  show(message);

  let received = false;
  async function receive(image: Blob) {
    if (id !== current || received) return;
    received = true;
    show(t('readingImage'));
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(image);
      if (id !== current) return;
      const canvas = element('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      const data = canvas.toDataURL('image/png');
      if (!data.startsWith('data:image/png')) throw new Error(t('couldNotReadImage'));
      imageTranslate(data, 'clipboard');
    } catch {
      received = false;
      if (id === current) show(t('couldNotReadImage'));
    } finally { bitmap?.close(); }
  }
  pastedScreenshot = { tabId: target, documentId, token, receive };
  zone.focus();
  void pageCall(target, { action: 'startScreenshotPaste', token }, documentId).catch(() => {});

  if (navigator.clipboard?.read) actions.append(button(t('readClipboardImage'), () => void (async () => {
    try {
      const items = await navigator.clipboard.read();
      const item = items.find(value => value.types.some(type => type.startsWith('image/')));
      const type = item?.types.find(value => value.startsWith('image/'));
      if (item && type) {
        await receive(await item.getType(type));
        return;
      }
      if (id === current && !received) show(t('noImageInClipboard'));
    } catch {
      if (id === current && !received) show(t('pasteShortcutHint', shortcut));
    }
  })()));
}

if (!popup) {
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !pendingScreenshot) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    screenshotSources(t('screenshotCancelled'));
  }, true);
  document.addEventListener('paste', event => {
    if (!pastedScreenshot) return;
    const file = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith('image/'))?.getAsFile();
    if (!file) { show(t('noPasteableImage')); return; }
    event.preventDefault();
    void pastedScreenshot.receive(file);
  });
}

function imageTranslate(image: string, source: 'capture' | 'clipboard' = 'capture') {
  const id = section(t('screenshotTranslation'));
  const preview = element('img');
  preview.className = 'preview ai-crop-preview';
  preview.src = image;
  preview.alt = source === 'capture' ? t('capturedImageToSend') : t('clipboardImageToSend');
  const enlarge = button(t('enlargePreview'), () => {
    const expanded = preview.classList.toggle('expanded');
    enlarge.textContent = expanded ? t('reducePreview') : t('enlargePreview');
    enlarge.setAttribute('aria-expanded', String(expanded));
  });
  enlarge.setAttribute('aria-expanded', 'false');
  const select = element('select');
  select.setAttribute('aria-label', t('screenshotTranslationDirection'));
  for (const [value, label] of [['auto', t('detectAutomatically')], ['en-zh', t('englishToChinese')], ['zh-en', t('chineseToEnglish')]]) {
    const option = element('option', label); option.value = value; select.append(option);
  }
  const prompt = reviewField(t('systemPrompt'), visionSystem);
  const destination = element('div');
  const result = element('section');
  let config: Profile | undefined;
  let sending = false;
  async function run(automatic = false) {
    if (!config || sending || id !== current) return;
    const system = prompt.editor.value;
    if (!system.trim()) { show(t('systemPromptRequired')); return; }
    const direction = select.value as Direction;
    const controller = new AbortController();
    activeTask = controller;
    sending = true;
    send.disabled = true; prompt.editor.disabled = true; select.disabled = true;
    send.textContent = t('aiTranslating');
    send.setAttribute('aria-busy', 'true');
    result.replaceChildren();
    show(automatic ? t('sendingImageAutomatically') : t('sendingImage'));
    let failed = false;
    try {
      const translated = await visionTranslate(image, direction, config, controller.signal, system);
      if (id !== current || controller.signal.aborted) return;
      usage.set(translated.usage.requestId, { ...translated.usage, feature: '截图翻译' });
      show(translated.blocks.length ? t('translationComplete') : t('noReadableImageText'));
      if (!translated.blocks.length) return;
      const target = translated.blocks.map(block => block.translation).join('\n');
      const source = translated.blocks.map(block => block.source).join('\n');
      result.append(element('h2', t('translation')), text(target), copy(target, t('copyTranslation')), element('h2', t('recognizedText')), text(source), copy(source, t('copyOriginal')));
      if (translated.notes.length) result.append(element('h2', t('englishGrammarAndPhrases')), text(translated.notes.join('\n')));
      result.append(row(button(t('usage'), showUsage)));
    } catch (error) {
      failed = true;
      if (id === current && !controller.signal.aborted) show(t('aiTranslationFailed') + ' ' + errorText(error));
    } finally {
      sending = false; send.disabled = false; prompt.editor.disabled = false; select.disabled = false;
      send.textContent = failed ? t('retryTranslation') : t('sendToAi');
      send.removeAttribute('aria-busy');
    }
  }
  const send = button(t('sendToAi'), () => void run());
  send.classList.add('primary'); send.disabled = true;
  workspace.append(destination, preview, row(enlarge, select), prompt.wrapper, row(send, button(t('changeImage'), () => screenshotSources())), result);
  show(t('readingVisionSettings'));
  let edited = false;
  select.onchange = () => { edited = true; };
  prompt.editor.oninput = () => { edited = true; };
  void Promise.all([profileFor('vision'), prefs()]).then(([value, preferences]) => {
    if (id !== current) return;
    config = value;
    destination.append(reviewDestination(value));
    send.disabled = false;
    if (preferences.screenshotAuto && !edited) void run(true);
    else show(t('confirmImageAndPrompt'));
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
    if (message.tabId !== tabId) throw new Error(t('sidePanelTabChanged'));
    const payload = message.payload;
    if (payload.action === 'pasteScreenshot') {
      const target = pastedScreenshot;
      if (target && target.token === payload.token && (!target.documentId || target.documentId === message.documentId)
        && typeof payload.image === 'string' && /^data:image\/[\w.+-]+;base64,/.test(payload.image)) {
        void fetch(payload.image).then(response => response.blob()).then(target.receive).catch(() => {
          if (pastedScreenshot === target) show(t('couldNotReadClipboardImage'));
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
      else screenshotSources(typeof payload.error === 'string' ? payload.error : t('screenshotCancelled'));
      return true;
    }
    if (contextDocument && message.documentId && message.documentId !== contextDocument) reset();
    contextDocument = message.documentId ?? contextDocument;
    switch (payload.action) {
      case 'localSetup': setupLocal(payload.startWhenReady === true, isWebDirection(payload.direction) ? payload.direction : undefined); break;
      case 'translationSetup': section(t('aiWebTranslation')); show(t('aiTranslationPanelOpen')); workspace.append(button(t('viewUsage'), showUsage)); break;
      case 'waitingCrop': section(tools.find(([key]) => key === payload.tool)![1]); show(t('selectAreaOnPage')); break;
      case 'summary': articleSummary(payload.article); break;
      case 'generate': generate(); break;
      case 'readTranslation': section(t('paragraphTranslation')); workspace.append(text(payload.reading), copy(payload.reading)); break;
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
      default: throw new Error(t('sidePanelActionUnavailable'));
    }
    return true;
  }
  void run().then(value => reply(accept(value)), error => reply(reject(error)));
  return true;
});
