import { t } from './i18n';
import css from './content.css';
import { toolIcons } from './tool-icons';
import { accept, reject, call, button, defaults, element, errorText, isEngine, engineLabel, directionLabels, tools, type Crop, type Prefs, type SpeechLanguage, type SiteTranslationEngine, type Tool, type Viewport } from './contracts';
import { selectionSpeech } from './speech';
import { localStatus } from './local';
import { Reader, type ReadingPhase } from './reader';

const guard = globalThis as typeof globalThis & { etContent?: boolean };
const atDocumentStart = document.readyState === 'loading';
let captureScreenshotPaste: ((event: ClipboardEvent) => void) | undefined;
if (!guard.etContent) {
  guard.etContent = true;
  if (atDocumentStart) {
    // Register before page scripts so their paste handlers cannot read images meant for ET.
    window.addEventListener('paste', event => captureScreenshotPaste?.(event), true);
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else mount();
}

function mount() {
  const host = element('div');
  host.lang = t('uiLanguage');
  host.dataset.etUi = '';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = element('style', css);
  const stage = element('div'), bridge = element('div'), menu = element('div');
  stage.className = 'stage'; bridge.className = 'bridge'; menu.className = 'menu';
  menu.id = 'et-tools'; menu.inert = true;
  const orb = button('', () => {
    setOpen(false);
    flashService();
    dismissToast();
    if (readingReady) {
      void reader.toggle().catch(reportToggleFailure);
    } else {
      serviceNote.textContent = t('readingTranslationSettings');
      void initializeReading.then(() => readingReady ? undefined : refresh()).then(() => reader.toggle()).catch(reportToggleFailure);
    }
  });
  orb.className = 'orb'; orb.style.backgroundImage = 'url("' + chrome.runtime.getURL('et.png') + '")';
  orb.setAttribute('aria-label', t('orbToggle'));
  orb.setAttribute('aria-controls', 'et-tools');
  orb.setAttribute('aria-expanded', 'false');
  orb.setAttribute('aria-pressed', 'false');
  const serviceNote = element('div', t('readingTranslationSettings'));
  serviceNote.className = 'et-current-service';
  serviceNote.setAttribute('role', 'status');
  stage.append(bridge, orb, menu, serviceNote);
  shadow.append(style, stage);
  document.documentElement.append(host);

  let openTimer: ReturnType<typeof setTimeout>, closeTimer: ReturnType<typeof setTimeout>;
  let serviceTimer: ReturnType<typeof setTimeout>;
  let toast: HTMLElement | undefined, cropView: HTMLElement | undefined;
  let activeCrop: { tool: 'screenshot' | 'scan'; token: string } | undefined;
  let screenshotPaste: { token: string; target: HTMLElement } | undefined;
  let selectionRun = 0;
  let viewportRevision = 0;
  let selectedRevision = 0;
  let selectedUrl = '';
  let selectionText: string | undefined;
  let keepSelectionToast: HTMLElement | undefined;
  let imageClick: HTMLImageElement | undefined;
  let readingReady = false;
  let settingsRevision = 0;
  let latestSettingsRead: Promise<void> | undefined;
  let phase: ReadingPhase = 'original';
  const reader = new Reader(defaults, notice, (enabled, next) => {
    phase = next;
    orb.setAttribute('aria-pressed', String(enabled));
    showService();
  });

  function showService() {
    const label = engineLabel(reader.engine, reader.prefs.textModel) + ' · ' + directionLabels[reader.prefs.webDirection] + ' · ' + t(phase);
    serviceNote.textContent = label;
    orb.setAttribute('aria-label', t('orbToggleState', label));
  }

  function flashService() {
    clearTimeout(serviceTimer);
    stage.classList.add('show-service');
    serviceTimer = setTimeout(() => stage.classList.remove('show-service'), 1600);
  }

  function reportToggleFailure(error: unknown) {
    phase = 'translationFailed';
    showService();
    notice(t('cannotStartWebTranslation') + ' ' + errorText(error));
  }

  let cleanupSelection: (() => void) | undefined;
  function dismissToast() {
    cleanupSelection?.();
    cleanupSelection = undefined;
    toast?.remove();
    toast = undefined;
  }
  window.addEventListener('pagehide', dismissToast);
  window.navigation?.addEventListener('currententrychange', () => {
    if (cleanupSelection) dismissToast();
  });

  function notice(text: string, actions: [string, () => void][] = [], rect?: DOMRect) {
    dismissToast();
    const panel = element('div', text);
    panel.className = 'note'; panel.setAttribute('role', 'status');
    if (rect) {
      panel.style.left = Math.max(10, Math.min(rect.left, innerWidth - 350)) + 'px';
      panel.style.top = Math.max(8, Math.min(rect.bottom + 8, innerHeight - 130)) + 'px';
      panel.style.right = 'auto';
    }
    for (const [label, run] of actions) panel.append(button(label, run));
    panel.append(button(t('close'), dismissToast));
    toast = panel;
    shadow.append(panel);
    return panel;
  }

  const positions = [[-3,-83],[-29,-40],[-29,3],[-3,46]];
  for (const [i, [id, label]] of tools.entries()) {
    const entry = button(label, () => { setOpen(false); void openTool(id); });
    entry.insertAdjacentHTML('afterbegin', toolIcons[i]);
    entry.className = 'entry';
    const [x,y] = positions[i];
    entry.style.cssText = '--i:' + i + ';--dx:' + x + 'px;--dy:' + y + 'px;';
    menu.append(entry);
  }
  function setOpen(open: boolean) {
    clearTimeout(openTimer); clearTimeout(closeTimer);
    stage.classList.toggle('open', open); menu.inert = !open;
    orb.setAttribute('aria-expanded', String(open));
  }
  orb.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(closeTimer);
    openTimer = setTimeout(() => setOpen(true), 150);
  });
  stage.addEventListener('pointerenter', () => clearTimeout(closeTimer));
  stage.addEventListener('pointerleave', () => {
    clearTimeout(openTimer);
    closeTimer = setTimeout(() => setOpen(false), 250);
  });
  orb.addEventListener('focus', () => { if (orb.matches(':focus-visible')) flashService(); });
  orb.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowDown'].includes(event.key)) return;
    event.preventDefault(); setOpen(true); (menu.firstElementChild as HTMLElement).focus();
  });
  shadow.addEventListener('focusout', event => {
    if (!stage.contains((event as FocusEvent).relatedTarget as Node | null)) setOpen(false);
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (activeCrop) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelCrop(true);
      return;
    }
    clearTimeout(serviceTimer); stage.classList.remove('show-service');
    dismissToast(); selectionRun++;
    if (!menu.inert) { setOpen(false); if (shadow.activeElement) orb.focus(); }
  }, true);
  document.addEventListener('selectionchange', () => {
    const selected = window.getSelection()?.toString().trim();
    if (!selected && keepSelectionToast?.isConnected && toast === keepSelectionToast) return;
    if (selectionText !== undefined && selected !== selectionText) {
      selectionRun++; selectionText = undefined; dismissToast();
    }
  });
  document.addEventListener('contextmenu', event => { imageClick = event.target instanceof HTMLImageElement ? event.target : undefined; }, true);
  function refresh() {
    const revision = ++settingsRevision;
    const read = call<Prefs>({ action: 'settings' }).then(next => {
      if (revision !== settingsRevision) return latestSettingsRead;
      const previousEngine = reader.engine, previousArea = reader.prefs.area, previousDirection = reader.prefs.webDirection;
      const modelChanged = previousEngine === 'text' && reader.prefs.textModel !== next.textModel;
      if (cleanupSelection && (reader.prefs.speech !== next.speech ||
        ['en-US', 'zh-CN'].some(language => {
          const lang = language as SpeechLanguage;
          return reader.prefs.webVoices?.[lang] !== next.webVoices?.[lang] ||
            reader.prefs.chromeVoices?.[lang] !== next.chromeVoices?.[lang];
        }))) dismissToast();
      reader.prefs = next;
      if (previousEngine !== reader.engine || previousArea !== next.area || previousDirection !== next.webDirection || modelChanged) reader.close();
      stage.hidden = next.hidden.includes(location.hostname);
      showService();
    });
    latestSettingsRead = read;
    return read;
  }
  let readingRevision = 0;
  function loadReading() {
    const revision = readingRevision;
    return Promise.all([
      refresh(), call<SiteTranslationEngine | null>({ action: 'siteTranslation' }).catch(() => null)
    ]).then(([, engine]) => {
      if (revision !== readingRevision) return;
      readingReady = true;
      if (engine && !stage.hidden) void reader.restore(engine).catch(reportToggleFailure);
    }).catch(() => {});
  }
  let initializeReading = loadReading();
  // A back/forward cache restore skips mount(). The site setting may have
  // changed on the other page, and pending extension messages may be gone.
  window.addEventListener('pagehide', event => {
    if (!event.isTrusted || !event.persisted) return;
    readingRevision++;
    readingReady = false;
    reader.close();
  });
  window.addEventListener('pageshow', event => {
    if (event.isTrusted && event.persisted) initializeReading = loadReading();
  });
  chrome.storage.onChanged.addListener(() => { void refresh().catch(() => {}); });

  async function openTool(tool: Tool) {
    try {
      await call({ action: 'tool', tool });
      if (tool === 'scan') await beginCrop(tool);
    } catch (error) { notice(errorText(error)); }
  }
  function startScreenshotPaste(token: string) {
    if (!atDocumentStart) return;
    screenshotPaste?.target.remove();
    const target = element('div');
    target.className = 'screenshot-paste-target';
    target.contentEditable = 'true';
    target.tabIndex = -1;
    target.setAttribute('role', 'textbox');
    target.setAttribute('aria-label', t('pageScreenshotPasteArea'));
    const task = { token, target };
    screenshotPaste = task;
    target.addEventListener('beforeinput', event => event.preventDefault());
    captureScreenshotPaste = event => {
      if (!event.isTrusted || event.target !== host || shadow.activeElement !== target || screenshotPaste !== task) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      const image = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'));
      if (!image) return;
      const file = new FileReader();
      file.onload = () => {
        if (screenshotPaste === task && typeof file.result === 'string') {
          void call({ action: 'pasteScreenshot', token, image: file.result }).catch(error => {
            if (screenshotPaste === task) notice(errorText(error));
          });
        }
      };
      file.onerror = () => { if (screenshotPaste === task) notice(t('couldNotReadClipboardImage')); };
      file.readAsDataURL(image);
    };
    shadow.append(target);
    if (document.hasFocus()) target.focus({ preventScroll: true });
  }
  function visible(): Viewport {
    const v = window.visualViewport;
    return { width: innerWidth, height: innerHeight, x: scrollX + (v?.offsetLeft ?? 0), y: scrollY + (v?.offsetTop ?? 0) };
  }
  for (const event of ['scroll','resize']) {
    window.addEventListener(event, () => viewportRevision++, { passive: true });
    visualViewport?.addEventListener(event, () => viewportRevision++, { passive: true });
  }
  const stable = (viewport: Viewport) => {
    const now = visible();
    return location.href.split('#')[0] === selectedUrl && viewportRevision === selectedRevision && viewport.width === now.width && viewport.height === now.height && viewport.x === now.x && viewport.y === now.y && (visualViewport?.scale ?? 1) === 1;
  };
  function paint() { return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); }
  function cancelCrop(notify = false) {
    const crop = activeCrop;
    activeCrop = undefined;
    cropView?.remove();
    cropView = undefined;
    stage.style.visibility = '';
    if (notify && crop) void call({ action: 'cancelCrop', ...crop }).catch(() => {});
  }

  async function beginCrop(tool: 'screenshot' | 'scan', token = crypto.randomUUID()) {
    cancelCrop();
    const crop = { tool, token };
    activeCrop = crop;
    try {
      for (let frame = 0; frame < 4; frame++) {
        const before = viewportRevision;
        await paint();
        if (activeCrop !== crop) return;
        if (before === viewportRevision) break;
      }
      if ((visualViewport?.scale ?? 1) !== 1) throw new Error(t('resetZoomBeforeCapture'));
      await call({ action: 'reserveCrop', token });
    } catch (error) {
      if (activeCrop !== crop) return;
      cancelCrop();
      throw error;
    }
    if (activeCrop !== crop) return;

    const viewport = visible();
    selectedRevision = viewportRevision;
    selectedUrl = location.href.split('#')[0];
    const overlay = element('div'), box = element('div');
    overlay.className = 'crop'; box.className = 'rectangle';
    overlay.tabIndex = -1;
    overlay.append(element('span', t('cropHint')), box);
    shadow.append(overlay); cropView = overlay;
    overlay.focus({ preventScroll: true });
    let origin: { x: number; y: number } | undefined;
    const clamp = (x: number, limit: number) => Math.max(0, Math.min(x, limit));
    const area = (event: PointerEvent) => {
      const x = clamp(event.clientX, viewport.width), y = clamp(event.clientY, viewport.height);
      return { left: Math.min(origin!.x,x), top: Math.min(origin!.y,y), width: Math.abs(origin!.x-x), height: Math.abs(origin!.y-y) };
    };
    overlay.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      selectedRevision = viewportRevision;
      selectedUrl = location.href.split('#')[0];
      Object.assign(viewport, visible());
      origin = { x: clamp(event.clientX,viewport.width), y: clamp(event.clientY,viewport.height) };
      overlay.setPointerCapture(event.pointerId);
    };
    overlay.onpointermove = event => {
      if (!origin) return;
      const rectangle = area(event);
      Object.assign(box.style, { display: 'block', left: rectangle.left + 'px', top: rectangle.top + 'px', width: rectangle.width + 'px', height: rectangle.height + 'px' });
    };
    overlay.onpointercancel = () => { if (activeCrop === crop) cancelCrop(true); };
    overlay.onpointerup = async event => {
      if (!origin || activeCrop !== crop) return;
      const selection: Crop = { ...area(event), viewport, token };
      if (selection.width < 4 || selection.height < 4) { origin = undefined; box.style.display = 'none'; return; }
      overlay.remove();
      dismissToast();
      stage.style.visibility = 'hidden';
      try {
        await paint();
        if (activeCrop !== crop) return;
        if (!stable(viewport)) throw new Error(t('pagePositionChanged'));
        await call({ action: 'crop', tool, crop: selection });
      } catch (error) {
        if (activeCrop === crop) {
          if (tool === 'screenshot') void call({ action: 'cancelCrop', ...crop, error: errorText(error) }).catch(() => {});
          notice(errorText(error));
        }
      } finally {
        if (activeCrop === crop) cancelCrop();
      }
    };
  }

  async function copySelectionText(value: string, panel: HTMLElement) {
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(value); return; }
      catch { /* Try copying within the current page on browsers that reject the Clipboard API. */ }
    }
    if (!panel.isConnected) return;
    const selection = window.getSelection();
    const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange()) : [];
    const focused = shadow.activeElement;
    const buffer = element('textarea');
    buffer.value = value;
    buffer.readOnly = true;
    buffer.style.cssText = 'position:fixed;left:-10000px;top:0;opacity:0;';
    panel.append(buffer);
    try {
      buffer.select();
      if (!document.execCommand('copy')) throw new Error(t('copySelectionFailed'));
    } finally {
      buffer.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
      selection?.removeAllRanges();
      for (const range of ranges) selection?.addRange(range);
    }
  }

  function translateSelection(hint?: string) {
    const selected = window.getSelection();
    const text = hint?.trim() || selected?.toString().trim() || '';
    if (!text) { notice(t('selectTextFirst')); return; }
    const rect = selected?.rangeCount ? selected.getRangeAt(0).getBoundingClientRect() : undefined;
    const generation = ++selectionRun, id = reader.articleId;
    const panel = notice('', [], rect);
    selectionText = text;
    keepSelectionToast = undefined;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', t('selectionTranslation'));
    const result = element('div');
    result.className = 'selection-result';
    const feedback = element('div');
    feedback.className = 'selection-feedback';
    feedback.setAttribute('role', 'status');
    const copyFeedback = element('div');
    copyFeedback.className = 'selection-feedback';
    copyFeedback.setAttribute('role', 'status');
    const copy = button(t('copyTranslation'), () => void (async () => {
      const translation = result.textContent;
      copyFeedback.textContent = '';
      copy.disabled = true;
      try {
        await copySelectionText(translation, panel);
        if (isCurrent() && result.textContent === translation) copyFeedback.textContent = t('selectionCopied');
      } catch (error) {
        if (isCurrent() && result.textContent === translation) copyFeedback.textContent = errorText(error);
      } finally { copy.disabled = false; }
    })());
    copy.hidden = true;
    const rewrite = button(t('retranslateWithAi'), () => {
      keepSelectionToast = panel;
      void run('text', true);
    });
    rewrite.hidden = true;
    const speech = selectionSpeech(reader.prefs.speech, reader.prefs.webVoices);
    const original = element('div', text);
    original.className = 'selection-source';
    const translation = speech.row(result, false);
    translation.hidden = true;
    panel.prepend(speech.row(original, true), translation, speech.service, speech.status, feedback, copyFeedback, copy, rewrite);
    panel.dataset.selection = '';
    const place = () => {
      const { width, height } = panel.getBoundingClientRect();
      const below = (rect?.bottom ?? 4) + 8;
      const above = (rect?.top ?? 0) - height - 8;
      const y = below + height > innerHeight - 8 && above >= 8 ? above : below;
      panel.style.top = Math.max(8, Math.min(y, innerHeight - height - 8)) + 'px';
      panel.style.left = Math.max(8, Math.min(rect?.left ?? 12, innerWidth - width - 8)) + 'px';
      panel.style.right = 'auto';
    };
    const resize = new ResizeObserver(place);
    resize.observe(panel);
    window.addEventListener('resize', place);
    cleanupSelection = () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      speech.stop();
      selectionText = undefined;
      keepSelectionToast = undefined;
    };
    panel.addEventListener('mousedown', event => {
      if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
    });

    let busy = false;
    function isCurrent() {
      return generation === selectionRun && id === reader.articleId && toast === panel && panel.isConnected;
    }
    async function run(engine: Prefs['engine'], rewriting: boolean) {
      if (busy || !isCurrent()) return;
      busy = true;
      rewrite.disabled = true;
      if (rewriting) {
        rewrite.textContent = t('retranslating');
        rewrite.setAttribute('aria-busy', 'true');
      }
      feedback.textContent = rewriting ? t('requestingAiRetranslation') : t('translatingSelection');
      try {
        const translated = await reader.select(text, engine);
        if (!isCurrent()) return;
        if (rewriting) speech.stop();
        result.textContent = translated;
        translation.hidden = false;
        copyFeedback.textContent = '';
        copy.hidden = false;
        rewrite.hidden = engine === 'text' || !reader.prefs.configured.includes('text');
        feedback.textContent = rewriting ? t('aiRetranslationComplete') : '';
      } catch (error) {
        if (isCurrent()) feedback.textContent = (rewriting ? t('aiRetranslationFailed') + ' ' : '') + errorText(error);
      } finally {
        busy = false;
        rewrite.disabled = false;
        rewrite.textContent = t('retranslateWithAi');
        rewrite.removeAttribute('aria-busy');
      }
    }
    void run(reader.engine, false);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    async function run() {
      switch (message.action) {
        case 'ping': return true;
        case 'settingsChanged': await refresh(); return true;
        case 'selection': void translateSelection(message.text); return true;
        case 'captureValid': return activeCrop?.token === message.crop.token && stable(message.crop.viewport);
        case 'beginCrop': await beginCrop(message.tool, message.token); return true;
        case 'startScreenshotPaste':
          if (typeof message.token === 'string') startScreenshotPaste(message.token);
          return true;
        case 'stopScreenshotPaste':
          if (screenshotPaste && screenshotPaste.token === message.token) {
            screenshotPaste.target.remove();
            screenshotPaste = undefined;
            captureScreenshotPaste = undefined;
          }
          return true;
        case 'cancelCrop':
          if (activeCrop?.token === message.token) cancelCrop();
          return true;
        case 'localRetry': if (!reader.enabled && reader.engine === 'local') await reader.toggle(true); return true;
        case 'tryGoogle':
          reader.selectEngine('google-legacy');
          if (!reader.enabled) await reader.toggle();
          return true;
        case 'articleSnapshot': return reader.article();
        case 'articleSelection':
          if (!window.getSelection()?.toString().trim()) throw new Error(t('selectTextOnPage'));
          return reader.article(true);
        case 'locate': reader.locate(message.articleId, message.id, message.quote); return true;
        case 'usage': return reader.usage();
        case 'imagePixels': {
          const image = imageClick?.currentSrc === message.src ? imageClick : [...document.images].find(i => i.currentSrc === message.src);
          if (!image?.naturalWidth) throw new Error(t('cannotReadQrImage'));
          const canvas = element('canvas');
          const ratio = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
          canvas.width = Math.ceil(image.naturalWidth * ratio); canvas.height = Math.ceil(image.naturalHeight * ratio);
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/png');
        }
        case 'popupCommand':
          if (!readingReady) await initializeReading;
          if (message.command === 'readingState') return reader.enabled ? '双语' : '原文';
          if (message.command === 'readingDetails') {
            return { enabled: reader.enabled, engine: reader.engine, direction: reader.prefs.webDirection, localReady: reader.engine === 'local' && await localStatus(reader.prefs.webDirection).catch(() => 'unavailable') === 'available' };
          }
          if (message.command === 'chooseEngine') {
            if (!isEngine(message.engine)) throw new Error(t('unknownTranslationProvider'));
            await refresh();
            reader.selectEngine(message.engine);
            if (!reader.enabled) phase = 'original';
            showService();
            return { enabled: reader.enabled, engine: reader.engine, direction: reader.prefs.webDirection, localReady: reader.engine === 'local' && await localStatus(reader.prefs.webDirection).catch(() => 'unavailable') === 'available' };
          }
          if (message.command === 'toggle') {
            if (isEngine(message.engine) && message.engine !== reader.engine) throw new Error(t('pageProviderChanged'));
            await refresh();
            if (isEngine(message.engine) && message.engine !== reader.engine) throw new Error(t('pageProviderChanged'));
            await reader.toggle(message.panelReady === true);
            return true;
          }
          if (message.command === 'hide') { await call({ action: 'hideSite' }); await refresh(); return true; }
          if (message.command === 'selection') { void translateSelection(); return true; }
          if (message.command === 'scan') { await beginCrop('scan'); return true; }
          if (message.command === 'article') return reader.article();
          if (message.command === 'usage') return reader.usage();
          throw new Error(t('pageToolsUnavailable'));
        default: throw new Error(t('unsupportedPageAction'));
      }
    }
    void run().then(result => respond(accept(result)), error => respond(reject(error)));
    return true;
  });
}
