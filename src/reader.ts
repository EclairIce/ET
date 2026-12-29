import { t } from './i18n';
import { call, type Article, type Batch, type Prefs, type Engine, type SiteTranslationEngine, type Segment, type Task, type Translation, type Usage, errorText, engines, isOpenEngine, isSiteTranslationEngine, languagePair, directionLabels } from './contracts';
import { batchLimits } from './providers';
import { localStatus, localTranslate } from './local';

const bodyBlocks = 'h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,figcaption,blockquote';
const proseBlocks = 'div,section,main,article,[role="main"],[role="paragraph"],[role="heading"]';
const extended = bodyBlocks + ',button,a,label,summary,[role="button"],[role="menuitem"],[role="tab"]';
const skip = 'pre,code,kbd,samp,script,style,noscript,textarea,input,select,[contenteditable]:not([contenteditable="false"]),[hidden],[aria-hidden="true"],[translate="no"],.notranslate,[data-et-ui],[data-et-translation]';
const excluded = 'nav,aside,footer,[role="navigation"],[role="complementary"],[id*="comment" i],[class~="comments"],[id*="related" i]';
const xHost = /(^|\.)(x\.com|twitter\.com)$/.test(location.hostname);
const xPrimaryColumn = '[data-testid="primaryColumn"]';
const xLegacyPostBody = 'article[data-testid="tweet"] [data-testid="tweetText"],article[role="article"] [data-testid="tweetText"]';
const xPostBody = xLegacyPostBody + ',article div[lang]';
const xArticleBody = ':is([data-article-part="body"],[data-article-body-html],[data-testid="twitterArticleReadView"],[data-testid="longformRichTextComponent"])';
const xArticleBlocks = bodyBlocks + ',[data-block="true"]';
const xArticleText = `[data-article-part="title"],[data-testid="twitter-article-title"],${xArticleBody} :is(${xArticleBlocks})`;
const xReadingText = xPostBody + ',' + xArticleText;
const utf8 = new TextEncoder();
const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const paragraphs = (text: string) => text.split(/\r?\n+/).map(clean).filter(Boolean);
const withoutMarkers = (text: string) => text.replace(/⟦ET\d+⟧/g, ' ');
function mostlyChinese(text: string) {
  const source = withoutMarkers(text);
  const han = (source.match(/\p{Script=Han}/gu) ?? []).length;
  if (!han) return false;
  // Count English words, not letters, so a long name or command can't outweigh the post.
  const words = (source.match(/[A-Za-z]+/g) ?? []).length;
  return han >= 9 * words;
}

function isSourceText(text: string, direction: Task['direction'], minLatin = 1) {
  const source = withoutMarkers(text);
  const latin = (source.match(/[A-Za-z]/g) ?? []).length;
  const han = (source.match(/\p{Script=Han}/gu) ?? []).length;
  if (direction === 'zh-en') return han > latin / 2 && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(source);
  return latin >= minLatin && han <= latin / 2;
}

interface Block {
  node: HTMLElement;
  id: string;
  text: string;
  source: string;
  markup: HTMLElement[];
  revision: string;
  state: 'ready' | 'pending' | 'done' | 'failed' | 'skipped';
  attachment?: HTMLElement;
}
export type ReadingPhase = 'original' | 'translating' | 'bilingual' | 'waitingForText' | 'noTranslatableText' | 'partiallyTranslated' | 'translationFailed';

export class Reader {
  enabled = false;
  articleId = crypto.randomUUID();
  generation = 0;
  private pageEngine?: Engine;
  private localInPanel = false;
  private readingStarted = false;
  private path = location.pathname + location.search;
  private xTimeline = this.isXTimeline();
  private root = this.readingRoot();
  private title = xHost ? '' : this.heading(this.root);
  private blocks = new Map<HTMLElement, Block>();
  private previousRouteBlocks = new WeakMap<HTMLElement, { path: string; source: string }>();
  private cache = new Map<string, string>();
  private partialCache = new Map<string, Map<number, string>>();
  private attempts = new Map<string, number>();
  private mapped = new Map<string, { node: HTMLElement; text: string; ordinal: number }>();
  private queue = new Set<Block>();
  private requests = new Map<string, AbortController>();
  private inFlight = false;
  private translatedAny = false;
  private reportedFailure = false;
  private scheduled = false;
  private navigationTimer?: number;
  private point = 0;
  private entries = new Map<string, Usage>();
  private intersection = new IntersectionObserver(changes => {
    for (const change of changes) {
      const block = this.blocks.get(change.target as HTMLElement);
      if (change.isIntersecting && block?.state === 'ready') this.queue.add(block);
    }
    this.schedule();
  }, { rootMargin: '400px 0px' });
  private observer = new MutationObserver(changes => this.observe(changes));

  constructor(public prefs: Prefs, private notice: (message: string, actions?: [string, () => void][]) => void, private change: (enabled: boolean, phase: ReadingPhase) => void) {
    this.observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden','aria-hidden','open'] });
    const navigate = () => {
      this.checkArticle();
      // Cached views may reappear through CSS alone, after the history event.
      if (!this.readingStarted) return;
      clearTimeout(this.navigationTimer);
      const recheck = () => {
        if (!this.checkArticle() && this.readingStarted) this.scanReading();
      };
      this.navigationTimer = window.setTimeout(() => {
        recheck();
        if (this.readingStarted && !this.blocks.size) this.navigationTimer = window.setTimeout(recheck, 1250);
      }, 250);
    };
    window.addEventListener('popstate', navigate);
    window.navigation?.addEventListener('currententrychange', navigate);
  }

  get engine(): Engine { return this.pageEngine ?? this.prefs.engine; }

  selectEngine(engine: Engine) {
    this.checkArticle();
    if (this.engine !== engine && this.enabled) this.close();
    this.pageEngine = engine;
  }

  private updatePhase() {
    if (!this.enabled) this.change(false, 'original');
    else if (this.inFlight || this.queue.size) this.change(true, 'translating');
    else if (this.reportedFailure) this.change(true, this.translatedAny ? 'partiallyTranslated' : 'translationFailed');
    else if (this.translatedAny) this.change(true, 'bilingual');
    else {
      const waiting = !this.blocks.size || [...this.blocks.values()].some(block => block.state === 'ready');
      this.change(true, waiting ? 'waitingForText' : 'noTranslatableText');
    }
  }

  private main() {
    for (const selector of ['main article, [role=main] article', 'article, main, [role=main]']) {
      for (const candidate of document.querySelectorAll<HTMLElement>(selector)) {
        if (!candidate.closest(skip) && this.visible(candidate)) return candidate;
      }
    }
    return document.body;
  }
  private xColumn() {
    return document.querySelector<HTMLElement>(xPrimaryColumn)
      ?? document.querySelector<HTMLElement>('main, [role=main]') ?? document.body;
  }
  private isXTimeline() {
    return xHost && (location.pathname === '/home' || this.xColumn().querySelector(xReadingText) !== null);
  }

  private readingRoot() {
    return this.xTimeline ? this.xColumn() : this.main();
  }

  private isXReadingBlock(node: HTMLElement) {
    if (node.matches(xArticleText)) return !node.querySelector(xArticleBlocks);
    if (!node.matches(xPostBody) || node.closest(xArticleBody) || node.querySelector(xArticleBody)) return false;
    // Ordinary posts preserve author line breaks in the layout without tweetText.
    return node.matches(xLegacyPostBody) || getComputedStyle(node).whiteSpace === 'pre-wrap';
  }

  private xNodes(scope: HTMLElement) {
    return [scope, ...scope.querySelectorAll<HTMLElement>(xReadingText)].filter(node =>
      !node.closest(skip) && !node.closest(excluded) && this.visible(node) && this.isXReadingBlock(node));
  }

  private visible(node: HTMLElement) {
    return !!node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
  }
  private read(node: HTMLElement) {
    const markup: HTMLElement[] = [];
    let raw = '', source = '';
    const breakParagraph = () => { raw += ' '; source += '\n'; };
    function visit(value: Node) {
      if (value.nodeType === Node.TEXT_NODE) {
        const text = value.textContent ?? '';
        raw += text;
        const preservesLines = /[\r\n]/.test(text) && value.parentElement
          && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(getComputedStyle(value.parentElement).whiteSpace);
        source += preservesLines ? text.replace(/\r\n?/g, '\n') : text.replace(/[\r\n]+/g, ' ');
        return;
      }
      if (!(value instanceof HTMLElement)) return;
      if (value !== node) {
        if (value.matches('[hidden],[aria-hidden="true"],[data-et-translation],[data-et-ui]')) return;
        if (value.matches('code,kbd,samp,a')) {
          raw += value.textContent;
          source += ' ⟦ET' + markup.length + '⟧ ';
          markup.push(value);
          return;
        }
        if (value.matches(skip)) return;
        if (value.tagName === 'BR') { breakParagraph(); return; }
      }
      const paragraph = value !== node && value.matches('p,div,section,li,blockquote,[role="paragraph"]')
        && !['inline', 'contents'].includes(getComputedStyle(value).display);
      if (paragraph) breakParagraph();
      for (const child of value.childNodes) visit(child);
      if (paragraph) breakParagraph();
    }
    visit(node);
    return { text: clean(raw), source: paragraphs(source).join('\n\n'), markup };
  }
  private isProseBlock(node: HTMLElement, semantic: string) {
    if (node.parentElement?.closest(bodyBlocks) || node.querySelector(semantic + ',button,input,textarea,[role="button"]')) return false;
    const style = getComputedStyle(node);
    if (!['block', 'flow-root', 'flex', 'grid', 'list-item'].includes(style.display)) return false;
    return ![...node.children].some(child => {
      if (!(child instanceof HTMLElement) || child.matches(skip)) return false;
      return child.matches(proseBlocks + ',' + bodyBlocks + ',header,footer,nav,aside,ul,ol,table,figure')
        || child.querySelector(proseBlocks + ',' + bodyBlocks) !== null;
    });
  }
  private nodes(scope: HTMLElement, all = this.prefs.area === 'all') {
    const semantic = all ? extended : bodyBlocks;
    const selector = semantic + ',' + proseBlocks;
    return [scope, ...scope.querySelectorAll<HTMLElement>(selector)].filter(node => node.matches(selector)
      && !node.closest(skip) && (all || !node.closest(excluded)) && this.visible(node)
      && !node.parentElement?.closest('button,a,summary,[role=button],[role=menuitem],[role=tab]')
      && (node.matches(semantic)
        ? (!node.querySelector(bodyBlocks) || node.matches('button,summary,[role=button]'))
          && (!node.parentElement?.closest(bodyBlocks) || !node.matches('a,button,label,[role=button]'))
        : this.isProseBlock(node, semantic)));
  }
  private heading(root: HTMLElement) {
    return clean(root.querySelector('h1')?.textContent ?? document.title);
  }
  private checkArticle() {
    const previousPath = this.path;
    const path = location.pathname + location.search;
    this.xTimeline = this.isXTimeline();
    const nextRoot = this.readingRoot();
    // A notification count can change X's document title without navigating.
    const title = xHost ? '' : this.heading(nextRoot);
    const samePath = path === previousPath;
    const sameArticle = samePath && this.title === title;
    this.root = nextRoot;
    this.path = path;
    this.title = title;
    if (sameArticle) return false;
    this.articleId = crypto.randomUUID();
    this.cache.clear();
    this.partialCache.clear();
    this.attempts.clear();
    this.mapped.clear();
    this.entries.clear();
    if (!this.enabled || !samePath && !isSiteTranslationEngine(this.engine)) {
      this.pageEngine = undefined;
      this.close();
    } else if (this.readingStarted) {
      if (!samePath) {
        // A single-page site can update the URL before replacing its old content.
        for (const { node, source } of this.blocks.values()) this.previousRouteBlocks.set(node, { path: previousPath, source });
      }
      this.clearReading();
      this.scanReading();
    }
    return true;
  }
  private scan(scope: HTMLElement) {
    const nodes = this.xTimeline && this.prefs.area !== 'all' ? this.xNodes(scope) : this.nodes(scope);
    for (const node of nodes) {
      const { source, text, markup } = this.read(node);
      const previousRoute = this.previousRouteBlocks.get(node);
      if (previousRoute && previousRoute.path !== this.path && previousRoute.source === source) continue;
      this.previousRouteBlocks.delete(node);
      const previous = this.blocks.get(node);
      const longEnough = this.prefs.area === 'all' ? 1 : 3;
      const declared = node.closest('[lang]')?.getAttribute('lang')?.toLowerCase().split(/[-_]/)[0];
      const sourceMatch = !(this.prefs.webDirection === 'en-zh' && mostlyChinese(source))
        && paragraphs(source).some(part => isSourceText(part, this.prefs.webDirection, longEnough));
      const otherDeclared = Boolean(declared && declared !== 'en' && declared !== 'zh');
      if (!sourceMatch || otherDeclared) {
        if (previous) { this.detach(previous); this.blocks.delete(node); this.intersection.unobserve(node); }
        continue;
      }
      if (previous?.text === text && previous.source === source && previous.markup.every((item, i) => item === markup[i])) continue;
      if (previous) this.detach(previous);
      const block: Block = { node, id: previous?.id ?? 'p' + ++this.point, text, markup, source, revision: crypto.randomUUID(), state: 'ready' };
      this.blocks.set(node, block);
      this.intersection.unobserve(node);
      this.intersection.observe(node);
      if (this.nearby(node)) this.queue.add(block);
    }
    this.schedule();
  }
  private scanReading() {
    this.scan(this.prefs.area === 'all' ? document.body : this.root);
    this.updatePhase();
  }
  private nearby(node: HTMLElement) {
    const rect = node.getBoundingClientRect();
    return rect.bottom >= -400 && rect.top <= innerHeight + 400;
  }
  private detach(block: Block) {
    this.queue.delete(block);
    block.attachment?.remove();
    block.attachment = undefined;
  }
  private observe(changes: MutationRecord[]) {
    const previousRoot = this.root, wasTimeline = this.xTimeline;
    if (this.checkArticle() || !this.readingStarted) return;
    const touched = new Set<HTMLElement>();
    const wholePage = this.prefs.area === 'all';
    const xScope = this.xTimeline && !wholePage;
    if (!wholePage && (this.root !== previousRoot || this.xTimeline !== wasTimeline)) touched.add(this.root);
    for (const change of changes) {
      const parent = change.target instanceof HTMLElement ? change.target : change.target.parentElement;
      if (!parent || parent.closest('[data-et-ui],[data-et-translation]')) continue;
      const nonTool = (value: Node) => !(value instanceof HTMLElement && value.matches('[data-et-ui],[data-et-translation]'));
      const added = [...change.addedNodes].filter(nonTool);
      const removed = [...change.removedNodes];
      if (change.type !== 'childList' || added.length || removed.some(nonTool)) {
        if (wholePage || this.root.contains(parent)) {
          const changedBlock = xScope
            ? parent.closest<HTMLElement>(xArticleText) ?? parent.closest<HTMLElement>(xPostBody)
            : parent.closest<HTMLElement>(bodyBlocks + ',' + proseBlocks);
          touched.add(changedBlock ?? parent);
        }
        for (const node of added) if (node instanceof HTMLElement && (wholePage || this.root.contains(node))) touched.add(node);
      }
    }
    const recheckXBlocks = xScope && touched.size > 0;
    for (const [node, block] of this.blocks) {
      if (!node.isConnected || !wholePage && !this.root.contains(node) || recheckXBlocks && !this.isXReadingBlock(node)) {
        this.detach(block);
        this.intersection.unobserve(node);
        this.blocks.delete(node);
      }
      else if (block.attachment && !block.attachment.isConnected) {
        block.attachment = undefined;
        const key = this.key(block.source);
        const count = (this.attempts.get(key) ?? 0) + 1;
        this.attempts.set(key, count);
        if (count < 3) { block.state = 'ready'; this.queue.add(block); }
        else this.notice(t('retainedTranslation'), [[t('viewInSidePanel'), () => void call({ action: 'tool', tool: 'summary', reading: this.cache.get(key) }).catch(e => this.notice(errorText(e)))]]);
      }
    }
    for (const scope of touched) if (scope.isConnected) this.scan(scope);
    if (touched.size && !this.inFlight) this.updatePhase();
    this.schedule();
  }
  private key(source: string) { return JSON.stringify([this.articleId, this.engine, this.engine === 'text' ? this.prefs.textModel : undefined, this.prefs.webDirection, source]); }
  private schedule() {
    if (this.scheduled || this.inFlight || !this.enabled || !this.queue.size) return;
    this.scheduled = true;
    this.change(true, 'translating');
    setTimeout(() => { this.scheduled = false; void this.flush(); }, 35);
  }
  private async translate(task: Task, controller: AbortController) {
    if (task.engine === 'local' && !this.localInPanel && await localStatus(task.direction).catch(() => 'unavailable') === 'available') return localTranslate(task, controller.signal);
    controller.signal.throwIfAborted();
    return call<Batch>({ action: 'translate', task });
  }
  private anchor() {
    return [...this.blocks.keys()].find(node => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.top < innerHeight;
    });
  }
  private async translateParagraphBatches(task: Omit<Task, 'requestId' | 'segments'>, parts: Segment[], current: () => boolean) {
    const { count, bytes } = batchLimits(task.engine);
    const batches: Segment[][] = [];
    const translations = new Map<string, Translation>();
    let batch: Segment[] = [], size = 0;
    for (const part of parts) {
      const length = utf8.encode(part.text).length;
      if (length > bytes) {
        const { blockId, sourceRevision } = part;
        translations.set(blockId, { blockId, sourceRevision, error: t('passageTooLong') });
        continue;
      }
      if (batch.length >= count || size + length > bytes) {
        batches.push(batch);
        batch = []; size = 0;
      }
      batch.push(part); size += length;
    }
    if (batch.length) batches.push(batch);

    for (const segments of batches) {
      if (!current()) break;
      const requestId = crypto.randomUUID();
      const controller = new AbortController();
      this.requests.set(requestId, controller);
      try {
        const result = await this.translate({ ...task, requestId, segments }, controller);
        if (!current()) break;
        if (result.usage) this.entries.set(requestId, { ...result.usage, feature: '网页翻译' });
        for (const item of result.items) translations.set(item.blockId, item);
      } catch (error) {
        if (!current()) break;
        this.entries.set(requestId, { requestId, unit: task.engine === 'text' ? 'token' : '字符', feature: '网页翻译' });
        for (const segment of segments) {
          translations.set(segment.blockId, { blockId: segment.blockId, sourceRevision: segment.sourceRevision, error: errorText(error) });
        }
      } finally { this.requests.delete(requestId); }
    }
    return translations;
  }

  private async flush() {
    if (!this.enabled || this.inFlight) return;
    this.inFlight = true;
    const generation = this.generation, articleId = this.articleId, engine = this.engine;
    const direction = this.prefs.webDirection;
    const current = () => this.enabled && this.generation === generation && this.articleId === articleId;
    const { count, bytes } = batchLimits(engine);
    const units = new Map<string, Block[]>();
    const cached = new Map<Block, { translated: string; error?: string }>();
    const entries = [...this.queue].sort((a, b) => Math.max(0, a.node.getBoundingClientRect().top) - Math.max(0, b.node.getBoundingClientRect().top));
    let size = 0;
    for (const block of entries) {
      if (!block.node.isConnected || block.state !== 'ready') { this.queue.delete(block); continue; }
      const key = this.key(block.source), prior = this.cache.get(key), copies = units.get(key);
      if (prior) { cached.set(block, { translated: prior }); this.queue.delete(block); continue; }
      const length = utf8.encode(block.source).length;
      if (!copies && units.size > 0 && (units.size >= count || size + length > bytes)) continue;
      this.queue.delete(block);
      if (copies) copies.push(block); else { units.set(key, [block]); size += length; }
      block.state = 'pending';
    }
    const display = (results: typeof cached) => {
      const anchor = this.anchor(), top = anchor?.getBoundingClientRect().top;
      for (const [block, { translated, error }] of results) {
        if (this.blocks.get(block.node) === block && block.node.isConnected && this.read(block.node).source === block.source) {
          this.attach(block, translated, error);
        }
      }
      if (anchor?.isConnected && top !== undefined) {
        const delta = anchor.getBoundingClientRect().top - top;
        if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
      }
    };
    display(cached);
    try {
      const expected = languagePair(direction, 'zh').source;
      const plans = await Promise.all([...units].map(async ([key, blocks]) => {
        const first = blocks[0];
        const partial = this.partialCache.get(key) ?? new Map<number, string>();
        const parts = await Promise.all(paragraphs(first.source).map(async (text, index) => {
          let send = isSourceText(text, direction);
          if (send && !partial.has(index)) {
            try {
              const detection = await chrome.i18n.detectLanguage(withoutMarkers(text).slice(0, 1000));
              const language = detection.languages[0]?.language.toLowerCase().split(/[-_]/)[0];
              send = !detection.isReliable || !language || language === 'und' || language === expected;
            } catch { /* Use the script check when language detection is unavailable. */ }
          }
          const segment: Segment = { blockId: first.id + ':' + index, sourceRevision: first.revision, text };
          return { segment, send };
        }));
        return { key, blocks, parts, partial };
      }));
      if (!current()) return;
      const outgoing = plans.flatMap(({ parts, partial }) =>
        parts.filter((part, index) => part.send && !partial.has(index)).map(part => part.segment));
      const translations = await this.translateParagraphBatches({ articleId, generation, engine, direction }, outgoing, current);
      if (!current()) return;
      const confirmed: typeof cached = new Map();
      for (const { key, blocks, parts, partial } of plans) {
        if (!parts.some(part => part.send)) {
          for (const block of blocks) block.state = 'skipped';
          continue;
        }
        let error: string | undefined;
        const aligned = parts.map(({ segment, send }, index) => {
          if (!send) return segment.text;
          const previous = partial.get(index);
          if (previous) return previous;
          const row = translations.get(segment.blockId);
          if (row?.sourceRevision === segment.sourceRevision && row.translatedText?.trim()) {
            const translated = clean(row.translatedText);
            partial.set(index, translated);
            return translated;
          }
          error ??= row?.error ?? t('missingTranslation');
          return '';
        });
        const translated = partial.size ? aligned.join('\n\n') : '';
        if (!error) {
          this.cache.set(key, translated);
          this.partialCache.delete(key);
        } else if (partial.size) this.partialCache.set(key, partial);
        for (const block of blocks) confirmed.set(block, { translated, error });
      }
      display(confirmed);
    } finally {
      if (current()) {
        this.inFlight = false;
        this.updatePhase();
        this.schedule();
      }
    }
  }
  private attach(block: Block, translated: string, error?: string) {
    block.attachment?.remove();
    const wrapper = document.createElement('span');
    wrapper.dataset.etTranslation = '';
    wrapper.lang = translated ? languagePair(this.prefs.webDirection).target : t('uiLanguage');
    wrapper.title = engines[this.engine];
    wrapper.style.cssText = 'display:block;margin:.24em 0 .55em;padding-left:.52em;border-left:2px solid #dc9f67;color:inherit;opacity:.86;white-space:pre-wrap;font-size:.94em;';
    if (translated) {
      const markers = translated.split(/⟦\s*ET\s*(\d+)\s*⟧/gi);
      for (let index = 0; index < markers.length; index++) {
        if (index % 2 === 0) { wrapper.append(markers[index]); continue; }
        const source = block.markup[Number(markers[index])];
        if (!source) continue;
        if (source instanceof HTMLAnchorElement && /^https?:/.test(source.href)) {
          const link = document.createElement('a');
          link.href = source.href; link.textContent = source.textContent; wrapper.append(link);
        } else wrapper.append(source.textContent ?? '');
      }
      this.translatedAny = true;
    }
    if (error) {
      const retry = document.createElement('button');
      retry.textContent = t('retryPassage');
      retry.lang = t('uiLanguage');
      retry.title = error;
      retry.style.display = 'block';
      retry.onclick = () => {
        retry.disabled = true;
        this.reportedFailure = false;
        block.state = 'ready';
        this.queue.add(block);
        this.schedule();
      };
      wrapper.append(retry);
      if (!this.reportedFailure) this.notice(t('engineFailed', engines[this.engine], error));
      this.reportedFailure = true;
      block.state = 'failed';
    } else block.state = 'done';
    const inside = block.node.matches('td,th,li,dd,dt,summary,figcaption');
    if (inside) block.node.append(wrapper); else block.node.after(wrapper);
    block.attachment = wrapper;
  }
  private clearReading() {
    this.generation++;
    this.inFlight = false;
    this.translatedAny = false;
    this.reportedFailure = false;
    for (const [requestId, controller] of this.requests) {
      controller.abort();
      void call({ action: 'cancel', requestId }).catch(() => {});
    }
    this.queue.clear();
    this.intersection.disconnect();
    for (const block of this.blocks.values()) this.detach(block);
    this.blocks.clear();
  }
  close() {
    clearTimeout(this.navigationTimer);
    this.enabled = false;
    this.readingStarted = false;
    this.localInPanel = false;
    this.previousRouteBlocks = new WeakMap();
    this.clearReading();
    this.change(false, 'original');
  }
  async toggle(panelReady = false) {
    this.checkArticle();
    const wasEnabled = this.enabled;
    const engine = this.engine;
    const saving = call({ action: 'saveSiteTranslation', engine: !wasEnabled && isSiteTranslationEngine(engine) ? engine : null })
      .catch(error => this.notice(t('siteTranslationCouldNotSave', errorText(error))));
    if (wasEnabled) this.close();
    else await this.start(panelReady);
    await saving;
  }
  async restore(engine: SiteTranslationEngine) {
    if (engine !== this.engine) this.selectEngine(engine);
    await this.start(false, true);
  }
  private async start(panelReady: boolean, restoring = false) {
    const engine = this.engine;
    if (engine !== 'local' && !isOpenEngine(engine) && !this.prefs.configured.includes(engine)) {
      this.change(false, 'translationFailed');
      this.notice(t('engineNeedsSetup', engines[engine]));
      return;
    }
    const generation = ++this.generation;
    this.enabled = true;
    this.localInPanel = engine === 'local' && panelReady;
    this.change(true, 'translating');
    this.root = this.readingRoot();
    if (engine === 'text' && !panelReady) {
      try {
        await call({ action: 'tool', tool: 'summary', setupOnly: true });
      } catch (error) {
        if (generation === this.generation) { this.close(); this.change(false, 'translationFailed'); this.notice(t('engineCouldNotStart', engines[engine], errorText(error))); }
        return;
      }
    }
    if (!panelReady && engine === 'local' && await localStatus(this.prefs.webDirection).catch(() => 'unavailable') !== 'available') {
      if (generation !== this.generation) return;
      this.close();
      if (restoring) return;
      this.change(false, 'translationFailed');
      this.notice(t('localPairNotReady', directionLabels[this.prefs.webDirection]), [
        [t('openOnDeviceSettings'), () => void call({ action: 'localPanel', direction: this.prefs.webDirection }).catch(error => this.notice(errorText(error)))],
        [t('useGoogleForThisPage'), () => { this.selectEngine('google-legacy'); void this.toggle(); }]
      ]);
      return;
    }
    if (this.enabled && generation === this.generation) {
      this.readingStarted = true;
      this.scanReading();
      if (!restoring && !this.blocks.size) this.notice(t('noArticleForDirection', engines[engine], directionLabels[this.prefs.webDirection]));
    }
  }
  async select(text: string, engine = this.engine) {
    const controller = new AbortController();
    if (utf8.encode(text).length > batchLimits(engine).bytes) throw new Error(t('selectionTooLong'));
    const task: Task = { requestId: crypto.randomUUID(), engine, articleId: this.articleId, generation: this.generation,
      segments: [{ blockId: 'selection', sourceRevision: text, text }] };
    let batch: Batch;
    if (engine === 'local') {
      try {
        batch = await localTranslate(task, controller.signal);
      } catch {
        throw new Error(t('localSelectionNotReady'));
      }
    } else {
      batch = await this.translate(task, controller);
    }
    if (batch.usage) this.entries.set(batch.usage.requestId,{ ...batch.usage, feature: '划词翻译' });
    const first = batch.items[0];
    if (!first?.translatedText) throw new Error(first?.error ?? t('noTranslation'));
    return first.translatedText;
  }
  usage() { return [...this.entries.values()]; }
  article(selection = false, node?: HTMLElement): Article {
    this.checkArticle();
    const summaryRoot = this.main();
    const blocks: Segment[] = [];
    const selected = window.getSelection();
    const original = node ? this.read(node).text : clean(selected?.toString() ?? '');
    if (selection && original) {
      const origin = node ?? (selected?.anchorNode instanceof HTMLElement ? selected.anchorNode : selected?.anchorNode?.parentElement);
      const anchor = origin?.closest<HTMLElement>(bodyBlocks) ?? origin;
      if (anchor) this.mapped.set('selection', { node: anchor, text: original, ordinal: 0 });
      blocks.push({ blockId: 'selection', sourceRevision: original, text: original });
    } else {
      this.nodes(summaryRoot, false).forEach((item, ordinal) => {
        const { text } = this.read(item);
        if (!text) return;
        const blockId = 's' + ordinal;
        this.mapped.set(blockId, { node: item, text, ordinal });
        blocks.push({ blockId, sourceRevision: text, text });
      });
    }
    const type = document.querySelector('meta[property="og:type"]')?.getAttribute('content');
    const gate = /subscribe to (continue|read)|sign in to continue reading|订阅后阅读|登录后阅读/i;
    const coverage = selection && original ? '选区' : summaryRoot === document.body || gate.test(summaryRoot.innerText) || !!summaryRoot.querySelector('details:not([open]),[data-paywall]') ? '部分正文' : '正文';
    const kind = summaryRoot.querySelector('pre,code') ? 'technical' : type === 'article' || summaryRoot.querySelector('time') ? 'news' : 'general';
    return { articleId: this.articleId, title: document.title, url: location.href, kind, coverage, blocks };
  }
  locate(articleId: string, id: string, quote: string) {
    this.checkArticle();
    const record = this.mapped.get(id);
    if (articleId !== this.articleId || !record || !quote) throw new Error(t('articleChanged'));
    let node = record.node;
    if (!node.isConnected || !this.read(node).text.includes(quote)) {
      const matches = this.nodes(this.main(), false).filter(candidate => this.read(candidate).text.includes(quote));
      if (matches.length !== 1) throw new Error(t('cannotLocateSource'));
      node = matches[0];
    }
    node.scrollIntoView({ block: 'center', behavior: 'instant' });
    node.animate([{ outline: '3px solid #e68135' }, { outline: '3px solid transparent' }], { duration: 1400 });
  }
}
