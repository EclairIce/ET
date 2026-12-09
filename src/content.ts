import css from './content.css';
import { toolIcons } from './tool-icons';
import { accept, reject, call, button, defaults, element, errorText, isEngine, engineLabel, directionLabels, tools, type Crop, type Prefs, type Tool, type Viewport } from './contracts';
import { localStatus } from './local';
import { Reader, type ReadingPhase } from './reader';

const guard = globalThis as typeof globalThis & { etContent?: boolean };
if (!guard.etContent) { guard.etContent = true; mount(); }

function mount() {
  const host = element('div');
  host.dataset.etUi = '';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = element('style', css);
  const stage = element('div'), bridge = element('div'), menu = element('div');
  stage.className = 'stage'; bridge.className = 'bridge'; menu.className = 'menu';
  menu.id = 'et-tools'; menu.inert = true;
  const orb = button('', () => {
    setOpen(false);
    flashService();
    toast?.remove();
    if (preferencesReady) {
      void reader.toggle().catch(reportToggleFailure);
    } else {
      serviceNote.textContent = '读取翻译设置中…';
      void refresh().then(() => reader.toggle()).catch(reportToggleFailure);
    }
  });
  orb.className = 'orb'; orb.style.backgroundImage = 'url("' + chrome.runtime.getURL('et.png') + '")';
  orb.setAttribute('aria-label', 'Eclair Tools · 切换网页双语');
  orb.setAttribute('aria-controls', 'et-tools');
  orb.setAttribute('aria-expanded', 'false');
  orb.setAttribute('aria-pressed', 'false');
  const serviceNote = element('div', '读取翻译设置中…');
  serviceNote.className = 'et-current-service';
  serviceNote.setAttribute('role', 'status');
  stage.append(bridge, orb, menu, serviceNote);
  shadow.append(style, stage);
  document.documentElement.append(host);

  let openTimer: ReturnType<typeof setTimeout>, closeTimer: ReturnType<typeof setTimeout>;
  let serviceTimer: ReturnType<typeof setTimeout>;
  let toast: HTMLElement | undefined, cropView: HTMLElement | undefined, cropToken: string | undefined;
  let selectionRun = 0;
  let viewportRevision = 0;
  let selectedRevision = 0;
  let selectedUrl = '';
  let selectionText: string | undefined;
  let imageClick: HTMLImageElement | undefined;
  let preferencesReady = false;
  let settingsRevision = 0;
  let latestSettingsRead: Promise<void> | undefined;
  let phase: ReadingPhase = '原文';
  const reader = new Reader(defaults, notice, (enabled, next) => {
    phase = next;
    orb.setAttribute('aria-pressed', String(enabled));
    showService();
  });

  function showService() {
    const label = engineLabel(reader.engine, reader.prefs.textModel) + ' · ' + directionLabels[reader.prefs.webDirection] + ' · ' + phase;
    serviceNote.textContent = label;
    orb.setAttribute('aria-label', 'Eclair Tools · 切换网页双语 · ' + label);
  }

  function flashService() {
    clearTimeout(serviceTimer);
    stage.classList.add('show-service');
    serviceTimer = setTimeout(() => stage.classList.remove('show-service'), 1600);
  }

  function reportToggleFailure(error: unknown) {
    phase = '翻译失败';
    showService();
    notice('无法开始网页翻译。' + errorText(error));
  }

  function notice(text: string, actions: [string, () => void][] = [], rect?: DOMRect) {
    toast?.remove();
    const panel = element('div', text);
    panel.className = 'note'; panel.setAttribute('role', 'status');
    if (rect) {
      panel.style.left = Math.max(10, Math.min(rect.left, innerWidth - 350)) + 'px';
      panel.style.top = Math.max(8, Math.min(rect.bottom + 8, innerHeight - 130)) + 'px';
      panel.style.right = 'auto';
    }
    for (const [label, run] of actions) panel.append(button(label, run));
    panel.append(button('关闭', () => panel.remove()));
    toast = panel;
    shadow.append(panel);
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
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    clearTimeout(serviceTimer); stage.classList.remove('show-service');
    cropToken = undefined; cropView?.remove(); toast?.remove(); selectionRun++;
    if (!menu.inert) { setOpen(false); if (shadow.activeElement) orb.focus(); }
  });
  document.addEventListener('selectionchange', () => {
    if (selectionText !== undefined && window.getSelection()?.toString().trim() !== selectionText) {
      selectionRun++; selectionText = undefined; toast?.remove();
    }
  });
  document.addEventListener('contextmenu', event => { imageClick = event.target instanceof HTMLImageElement ? event.target : undefined; }, true);
  function refresh() {
    const revision = ++settingsRevision;
    const read = call<Prefs>({ action: 'settings' }).then(next => {
      if (revision !== settingsRevision) return latestSettingsRead;
      preferencesReady = true;
      const previousEngine = reader.engine, previousArea = reader.prefs.area, previousDirection = reader.prefs.webDirection;
      const modelChanged = previousEngine === 'text' && reader.prefs.textModel !== next.textModel;
      reader.prefs = next;
      if (previousEngine !== reader.engine || previousArea !== next.area || previousDirection !== next.webDirection || modelChanged) reader.close();
      stage.hidden = next.hidden.includes(location.hostname);
      showService();
    });
    latestSettingsRead = read;
    return read;
  }
  void refresh().catch(() => {});
  chrome.storage.onChanged.addListener(() => { void refresh().catch(() => {}); });

  async function openTool(tool: Tool) {
    try {
      await call({ action: 'tool', tool });
      if (tool === 'screenshot' || tool === 'scan') await beginCrop(tool);
    } catch (error) { notice(errorText(error)); }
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
  async function beginCrop(tool: 'screenshot' | 'scan') {
    for (let frame = 0; frame < 4; frame++) {
      const before = viewportRevision;
      await paint();
      if (before === viewportRevision) break;
    }
    if ((visualViewport?.scale ?? 1) !== 1) throw new Error('请先恢复页面缩放，再框选截图。');
    cropView?.remove();
    const viewport = visible(), token = crypto.randomUUID();
    await call({ action: 'reserveCrop', token });
    cropToken = token;
    selectedRevision = viewportRevision;
    selectedUrl = location.href.split('#')[0];
    const overlay = element('div'), box = element('div');
    overlay.className = 'crop'; box.className = 'rectangle';
    overlay.append(element('span', '拖动框选 · Esc 取消'), box);
    shadow.append(overlay); cropView = overlay;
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
    overlay.onpointercancel = () => { cropToken = undefined; overlay.remove(); };
    overlay.onpointerup = async event => {
      if (!origin) return;
      const crop: Crop = { ...area(event), viewport, token };
      if (crop.width < 4 || crop.height < 4) { origin = undefined; box.style.display = 'none'; return; }
      overlay.remove();
      toast?.remove();
      stage.style.visibility = 'hidden';
      try {
        await paint();
        if (!stable(viewport) || cropToken !== token) throw new Error('页面位置已变化，请重新框选。');
        await call({ action: 'crop', tool, crop });
      } catch (error) { notice(errorText(error)); }
      finally {
        if (cropToken === token) cropToken = undefined;
        stage.style.visibility = '';
      }
    };
  }
  async function translateSelection(hint?: string, engine = reader.engine) {
    const selected = window.getSelection();
    const text = selected?.toString().trim() || hint?.trim();
    if (!text) { notice('请先选中要翻译的文字。'); return; }
    const rect = selected?.rangeCount ? selected.getRangeAt(0).getBoundingClientRect() : undefined;
    const generation = ++selectionRun, id = reader.articleId;
    selectionText = text;
    const copy = (value: string) => void navigator.clipboard.writeText(value).catch(error => notice(errorText(error)));
    try {
      const translated = await reader.select(text, engine);
      if (generation !== selectionRun || id !== reader.articleId) return;
      const actions: [string, () => void][] = [['复制译文', () => copy(translated)]];
      if (reader.prefs.configured.includes('text') && engine !== 'text') actions.push(['用 AI 重译', () => void translateSelection(text, 'text')]);
      notice(translated, actions, rect);
    } catch (error) { if (generation === selectionRun) notice(errorText(error), undefined, rect); }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    async function run() {
      switch (message.action) {
        case 'ping': return true;
        case 'settingsChanged': await refresh(); return true;
        case 'selection': void translateSelection(message.text); return true;
        case 'captureValid': return cropToken === message.crop.token && stable(message.crop.viewport);
        case 'beginCrop': await beginCrop(message.tool); return true;
        case 'localRetry': if (!reader.enabled && reader.engine === 'local') void reader.toggle(true); return true;
        case 'tryGoogle':
          reader.selectEngine('google-legacy');
          if (!reader.enabled) void reader.toggle();
          return true;
        case 'articleSnapshot': return reader.article();
        case 'articleSelection':
          if (!window.getSelection()?.toString().trim()) throw new Error('请先在原网页选中文字。');
          return reader.article(true);
        case 'locate': reader.locate(message.articleId, message.id, message.quote); return true;
        case 'usage': return reader.usage();
        case 'imagePixels': {
          const image = imageClick?.currentSrc === message.src ? imageClick : [...document.images].find(i => i.currentSrc === message.src);
          if (!image?.naturalWidth) throw new Error('图片不可读，请用框选识别。');
          const canvas = element('canvas');
          const ratio = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
          canvas.width = Math.ceil(image.naturalWidth * ratio); canvas.height = Math.ceil(image.naturalHeight * ratio);
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/png');
        }
        case 'popupCommand':
          if (message.command === 'readingState') return reader.enabled ? '双语' : '原文';
          if (message.command === 'readingDetails') {
            return { enabled: reader.enabled, engine: reader.engine, direction: reader.prefs.webDirection, localReady: reader.engine === 'local' && await localStatus(reader.prefs.webDirection).catch(() => 'unavailable') === 'available' };
          }
          if (message.command === 'chooseEngine') {
            if (!isEngine(message.engine)) throw new Error('未知翻译服务。');
            await refresh();
            reader.selectEngine(message.engine);
            if (!reader.enabled) phase = '原文';
            showService();
            return { enabled: reader.enabled, engine: reader.engine, direction: reader.prefs.webDirection, localReady: reader.engine === 'local' && await localStatus(reader.prefs.webDirection).catch(() => 'unavailable') === 'available' };
          }
          if (message.command === 'toggle') {
            if (isEngine(message.engine) && message.engine !== reader.engine) throw new Error('本页翻译服务已变化，请重新打开工具栏。');
            await refresh();
            if (isEngine(message.engine) && message.engine !== reader.engine) throw new Error('本页翻译服务已变化，请重新打开工具栏。');
            void reader.toggle(message.panelReady === true);
            return true;
          }
          if (message.command === 'hide') { await call({ action: 'hideSite' }); await refresh(); return true; }
          if (message.command === 'selection') { void translateSelection(); return true; }
          if (message.command === 'screenshot' || message.command === 'scan') { await beginCrop(message.command); return true; }
          if (message.command === 'article') return reader.article();
          if (message.command === 'usage') return reader.usage();
          throw new Error('当前页面工具不可用。');
        default: throw new Error('当前网页不支持此操作。');
      }
    }
    void run().then(result => respond(accept(result)), error => respond(reject(error)));
    return true;
  });
}
