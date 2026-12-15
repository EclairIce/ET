import { speechPort } from './speech-worker';
import { t } from './i18n';
import { accept, reject, call, pageCall, tools, isEngine, isOpenEngine, isSiteTranslationEngine, isWebDirection, type Batch, type Crop, type Task, type Tool } from './contracts';
import { aiTranslate, batchLimits, machineTranslate } from './providers';
import { publicTranslate } from './public-translation';
import { prefs, profile, restrictStorage, savePrefs, saveSiteTranslation, siteTranslation } from './store';

const extension = chrome.runtime.getURL('');
const requests = new Map<string, AbortController>();
// Keep a selection fetch below the extension worker's 30-second response limit.
const selectionTimeout = 25_000;
const activation = new Map<number, number>();
const closing = new Map<number, number>();
const reservations = new Map<number, { documentId: string; token: string; activation?: number; navigation?: number }>();
chrome.tabs.onActivated.addListener(({ windowId }) => activation.set(windowId, (activation.get(windowId) ?? 0) + 1));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading' || change.url) closing.set(id, (closing.get(id) ?? 0) + 1);
});
chrome.tabs.onRemoved.addListener(id => { closing.delete(id); reservations.delete(id); });
const storageReady = restrictStorage();
chrome.runtime.onConnect.addListener(speechPort);

chrome.storage.onChanged.addListener((changes, area) => {
  if ((area !== 'local' && area !== 'session') || !Object.keys(changes).some(key => key === 'preferences' || key.startsWith('profile:'))) return;
  void chrome.tabs.query({ url: ['http://*/*','https://*/*'] }).then(tabs => {
    for (const tab of tabs) if (tab.id !== undefined) void pageCall(tab.id, { action: 'settingsChanged' }).catch(() => {});
  });
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'scan-image', title: t('contextScanQr'), contexts: ['image'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'translate-selection', title: t('contextTranslateSelection'), contexts: ['selection'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  });
  void storageReady;
});
chrome.commands.onCommand.addListener((name, tab) => {
  if (name === 'translate-selection' && tab?.id !== undefined) void sendOrInject(tab.id, { action: 'selection' }).catch(() => {});
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.id === undefined) return;
  if (info.menuItemId === 'translate-selection') void sendOrInject(tab.id, { action: 'selection', text: info.selectionText }).catch(() => {});
  if (info.menuItemId === 'scan-image') {
    const opening = chrome.sidePanel.open({ tabId: tab.id });
    void opening.then(async () => {
      try {
        const image = await sendOrInject<string>(tab.id!, { action: 'imagePixels', src: info.srcUrl });
        await panelDispatch(tab.id!, { action: 'scanImage', image });
      } catch {
        await sendOrInject(tab.id!, { action: 'beginCrop', tool: 'scan' });
      }
    }).catch(() => {});
  }
});

async function sendOrInject<T>(tabId: number, message: object): Promise<T> {
  try { await chrome.tabs.sendMessage(tabId, { action: 'ping' }, { frameId: 0 }); }
  catch {
    const url = (await chrome.tabs.get(tabId)).url ?? '';
    if (!/^https?:/.test(url)) throw new Error(t('restrictedPage'));
    try { await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }); }
    catch { throw new Error(t('cannotAccessCurrentPage')); }
  }
  return pageCall<T>(tabId, message);
}

async function panelDispatch<T>(tabId: number, payload: object, documentId?: string): Promise<T> {
  for (let attempt = 0; attempt < 14; attempt++) {
    let ready: boolean;
    try { ready = await call<boolean>({ action: 'panel:ping', tabId }); }
    catch { ready = false; }
    if (ready) return call<T>({ action: 'panel:dispatch', tabId, payload, documentId });
    await new Promise(resolve => setTimeout(resolve, 90));
  }
  throw new Error(t('sidePanelDisconnected'));
}
async function capture(tabId: number, windowId: number, documentId: string, crop: Crop) {
  const reservation = reservations.get(tabId);
  if (reservation?.token !== crop.token || reservation.documentId !== documentId) throw new Error(t('cropExpired'));
  reservations.delete(tabId);
  const changed = reservation.activation, navigation = reservation.navigation;
  const validate = async () => {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (active?.id !== tabId || active.splitViewId !== undefined && active.splitViewId >= 0) throw new Error(t('activeTabOrSplitView'));
    const stable = await pageCall<boolean>(tabId, { action: 'captureValid', crop }, documentId);
    if (!stable || changed !== activation.get(windowId) || navigation !== closing.get(tabId)) {
      throw new Error(t('viewportChanged'));
    }
  };
  await validate();
  const original = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  await validate();
  const bitmap = await createImageBitmap(await (await fetch(original)).blob());
  try {
    const v = crop.viewport;
    const sx = bitmap.width / v.width, sy = bitmap.height / v.height;
    const left = Math.floor(crop.left * sx), top = Math.floor(crop.top * sy);
    const width = Math.ceil((crop.left + crop.width) * sx) - left;
    const height = Math.ceil((crop.top + crop.height) * sy) - top;
    if (left < 0 || top < 0 || width < 1 || height < 1 || left + width > bitmap.width || top + height > bitmap.height) throw new Error(t('cropBoundsChanged'));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.drawImage(bitmap, left, top, width, height, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const png = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let start = 0; start < png.length; start += 16384) binary += String.fromCharCode(...png.subarray(start, start + 16384));
    const image = 'data:image/png;base64,' + btoa(binary);
    await validate();
    return image;
  } finally { bitmap.close(); }
}

const selectionTools = new Set<string>(tools.map(([id]) => id));
function checkTask(task: Task) {
  if (!task || !isEngine(task.engine) || typeof task.requestId !== 'string'
    || task.direction !== undefined && !isWebDirection(task.direction) || !Number.isSafeInteger(task.generation) || typeof task.articleId !== 'string' || !Array.isArray(task.segments)) throw new Error(t('invalidTranslationTask'));
  const { count, bytes } = batchLimits(task.engine);
  if (!task.segments.length || task.segments.length > count || task.segments.some(segment => typeof segment.text !== 'string'
    || typeof segment.blockId !== 'string' || typeof segment.sourceRevision !== 'string')
    || new TextEncoder().encode(task.segments.map(segment => segment.text).join('')).length > bytes) throw new Error(t('translationBatchTooLarge'));
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const action: string = message?.action;
  const panel = sender.url?.startsWith(extension);
  const page = sender.frameId === 0 && sender.tab?.id !== undefined && Boolean(sender.documentId) && /^https?:/.test(sender.url ?? '');
  if (!action || action.startsWith('panel:') || !panel && !page) return;
  const tabId = sender.tab?.id;
  // Chrome requires the side panel request to begin before the first awaited operation.
  const popupTool = panel && action === 'popupTool' && ['summary','scan','screenshot'].includes(message.tool) && Number.isInteger(message.tabId);
  const popupReading = panel && action === 'popupPage' && message.command === 'toggle' && Number.isInteger(message.tabId)
    && message.enabled === false && (message.engine === 'text' || message.engine === 'local' && message.localReady === false);
  const opens = page && (action === 'localPanel' || action === 'tool' && selectionTools.has(message.tool));
  const opening = opens || popupTool || popupReading ? chrome.sidePanel.open({ tabId: popupTool || popupReading ? message.tabId : tabId! }).then(() => undefined, () => t('reopenSidePanel')) : undefined;
  async function run() {
    await storageReady;
    if (action === 'settings') return prefs();
    if (popupTool) {
      const err = await opening;
      if (err) throw new Error(err);
      const requestedTab = message.tabId as number;
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id !== requestedTab) throw new Error(t('activeTabChanged'));
      if (message.tool === 'summary') {
        const article = await sendOrInject(requestedTab, { action: 'popupCommand', command: 'article' });
        return panelDispatch(requestedTab, { action: 'summary', article });
      }
      if (message.tool === 'screenshot') {
        await sendOrInject(requestedTab, { action: 'ping' });
        return panelDispatch(requestedTab, { action: 'startScreenshot' });
      }
      await panelDispatch(requestedTab, { action: 'waitingCrop', tool: 'scan' });
      return sendOrInject(requestedTab, { action: 'popupCommand', command: message.tool });
    }
    if (action === 'popupPage' && panel) {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id === undefined) throw new Error(t('noActiveTab'));
      const command = { action: 'popupCommand', command: message.command, engine: message.engine };
      if (message.tabId !== undefined && active.id !== message.tabId) throw new Error(t('activeTabChanged'));
      if (message.command === 'readingState' || message.command === 'readingDetails') {
        return pageCall(active.id, command).catch(() => undefined);
      }
      if (popupReading) {
        const err = await opening;
        if (err) throw new Error(err);
        if (message.engine === 'local') {
          await sendOrInject(active.id, { action: 'ping' });
          await panelDispatch(active.id, { action: 'localSetup', startWhenReady: true, direction: isWebDirection(message.direction) ? message.direction : (await prefs()).webDirection });
          return true;
        }
        await panelDispatch(active.id, { action: 'translationSetup' });
        return sendOrInject(active.id, { ...command, panelReady: true });
      }
      return sendOrInject(active.id, command);
    }
    if (action === 'hideSite' && page) {
      const current = await prefs(), host = new URL(sender.url!).hostname;
      await savePrefs({ hidden: [...new Set([...current.hidden, host])] });
      return true;
    }
    if (!page) throw new Error(t('unsupportedRequestOrigin'));
    const identity = sender.documentId!;
    if (action === 'siteTranslation') return siteTranslation(new URL(sender.url!).origin);
    if (action === 'saveSiteTranslation' && (message.engine === null || isSiteTranslationEngine(message.engine))) {
      await saveSiteTranslation(new URL(sender.url!).origin, message.engine);
      return true;
    }
    if (action === 'cancel') {
      requests.get(identity + ':' + message.requestId)?.abort();
      void call({ action: 'panel:cancel', tabId, requestId: message.requestId, documentId: identity }).catch(() => {});
      return true;
    }
    if (action === 'translate') {
      const task: Task = message.task;
      checkTask(task);
      const selection = task.segments.length === 1 && task.segments[0].blockId === 'selection';
      const engine = task.engine;
      if (engine === 'local' && selection) throw new Error(t('runSelectionOnPage'));
      if (engine === 'local' || engine === 'text' && !selection) {
        return panelDispatch<Batch>(tabId!, { action: 'translate', task }, identity);
      }
      const openEngine = isOpenEngine(engine);
      const config = openEngine ? undefined : await profile(engine);
      if (!openEngine && !config) throw new Error(t('configureTranslationEngine'));
      const id = identity + ':' + task.requestId;
      if (requests.has(id)) throw new Error(t('translationAlreadyRunning'));
      const controller = new AbortController();
      requests.set(id, controller);
      try {
        if (openEngine) return await publicTranslate(engine, task, controller.signal);
        if (engine === 'text') return await aiTranslate(task, config!, controller.signal, selectionTimeout);
        return await machineTranslate(task, config!, controller.signal);
      }
      finally { requests.delete(id); }
    }
    if (action === 'localPanel') {
      const err = await opening;
      if (err) throw new Error(err);
      return panelDispatch(tabId!, { action: 'localSetup', direction: isWebDirection(message.direction) ? message.direction : (await prefs()).webDirection }, identity);
    }
    if (action === 'tool' && selectionTools.has(message.tool)) {
      const err = opening && await opening;
      if (err) throw new Error(err);
      const tool = message.tool as Tool;
      if (tool === 'screenshot') return panelDispatch(tabId!, { action: 'screenshotSources' }, identity);
      if (tool === 'scan') {
        await panelDispatch(tabId!, { action: 'waitingCrop', tool }, identity);
        return true;
      }
      const article = tool === 'summary' && !message.setupOnly && !message.reading
        ? await pageCall(tabId!, { action: 'articleSnapshot' }, identity) : undefined;
      return panelDispatch(tabId!, { action: message.setupOnly ? 'translationSetup' : message.reading ? 'readTranslation' : tool, reading: message.reading, article }, identity);
    }
    if (action === 'cancelCrop' && typeof message.token === 'string') {
      const reservation = reservations.get(tabId!);
      if (reservation?.documentId === identity && reservation.token === message.token) reservations.delete(tabId!);
      if (message.tool === 'screenshot') {
        return panelDispatch(tabId!, { action: 'cropCancelled', token: message.token, error: message.error }, identity);
      }
      return true;
    }
    if (action === 'pasteScreenshot' && typeof message.token === 'string' && typeof message.image === 'string') {
      return panelDispatch(tabId!, { action, token: message.token, image: message.image }, identity);
    }
    if (action === 'reserveCrop') {
      if (typeof message.token !== 'string' || message.token.length > 80) throw new Error(t('invalidCaptureTask'));
      const currentWindow = sender.tab!.windowId;
      const activeAtStart = activation.get(currentWindow), pageAtStart = closing.get(tabId!);
      const [active] = await chrome.tabs.query({ active: true, windowId: currentWindow });
      if (active?.id !== tabId || activeAtStart !== activation.get(currentWindow) || pageAtStart !== closing.get(tabId!)) {
        throw new Error(t('activeTabChangedDuringCapture'));
      }
      reservations.set(tabId!, { documentId: identity, token: message.token, activation: activeAtStart, navigation: pageAtStart });
      return true;
    }
    if (action === 'crop' && (message.tool === 'scan' || message.tool === 'screenshot')) {
      const crop = message.crop as Crop;
      const values = [crop.left, crop.top, crop.width, crop.height, crop.viewport.width, crop.viewport.height];
      if (values.some(value => !Number.isFinite(value)) || values[2] <= 0 || values[3] <= 0 || values[4] <= 0 || values[5] <= 0) throw new Error(t('invalidCropBounds'));
      const image = await capture(tabId!, sender.tab!.windowId, identity, crop);
      return panelDispatch(tabId!, { action: message.tool === 'scan' ? 'scanImage' : 'visionImage', image, token: crop.token }, identity);
    }
    throw new Error(t('unknownToolAction'));
  }
  void run().then(result => reply(accept(result)), error => reply(reject(error)));
  return true;
});
