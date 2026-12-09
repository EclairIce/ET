export const tools = [
  ['summary', '总结全文'],
  ['screenshot', '截图翻译'],
  ['scan', '识别二维码'],
  ['generate', '生成二维码']
] as const;

export type Tool = typeof tools[number][0];
export const openEngines = ['google-legacy', 'microsoft-web', 'mymemory'] as const;
export type OpenEngine = typeof openEngines[number];
export type CloudEngine = 'azure' | 'google' | 'youdao';
export type Engine = 'local' | OpenEngine | CloudEngine | 'text';
export type ProfileId = CloudEngine | 'text' | 'vision';
export const engines: Record<Engine, string> = {
  local: 'Chrome 本地翻译',
  'google-legacy': 'Google 旧版翻译', 'microsoft-web': '微软网页翻译', mymemory: 'MyMemory',
  azure: '微软 Azure', google: 'Google Cloud', youdao: '有道智云', text: '自定义文本 AI'
};
export function engineLabel(engine: Engine, textModel?: string) {
  return engine === 'text' && textModel ? engines.text + ' · ' + textModel : engines[engine];
}
export const engineGroups = [
  { label: '本地', ids: ['local'] },
  { label: '免密钥', ids: openEngines },
  { label: '需要服务凭据', ids: ['azure', 'google', 'youdao', 'text'] }
] as const;
export const publicEngineDetails: Record<OpenEngine, string> = {
  'google-legacy': 'Google 的旧版浏览器接口，免密钥，可能限流。',
  'microsoft-web': 'Edge 使用的网页翻译接口，免密钥，可能变更或限流。',
  mymemory: '匿名使用每日 5,000 字符；适合短段落。'
};
export const isEngine = (id: unknown): id is Engine => typeof id === 'string' && Object.hasOwn(engines, id);
export const isOpenEngine = (id: Engine): id is OpenEngine => openEngines.some(engine => engine === id);
export interface ReadingState { enabled: boolean; engine: Engine; localReady: boolean; direction: WebDirection; }
export function engineMenu(select: HTMLSelectElement, current: Engine) {
  for (const { label, ids } of engineGroups) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const id of ids) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = engines[id];
      group.append(option);
    }
    select.append(group);
  }
  select.value = current;
  return select;
}
export type Profiles = Partial<Record<ProfileId, Profile>>;
export interface Profile { endpoint?: string; model?: string; region?: string; appId?: string; key: string; }
export interface Prefs { engine: Engine; area: 'article' | 'all'; hidden: string[]; configured: ProfileId[]; textModel?: string; webDirection: WebDirection; screenshotAuto: boolean; }
export const defaults: Prefs = { engine: 'google-legacy', area: 'article', hidden: [], configured: [], webDirection: 'en-zh', screenshotAuto: false };
export interface PageIdentity { articleId: string; generation: number; }
export interface Segment { blockId: string; sourceRevision: string; text: string; }
export interface Usage { requestId: string; count?: number; unit: '字符' | 'token'; feature?: '网页翻译' | '划词翻译' | '文章总结' | '截图翻译'; detail?: string; estimated?: boolean; }
export interface Task extends PageIdentity { requestId: string; engine: Engine; segments: Segment[]; direction?: WebDirection; }
export interface Translation { blockId: string; sourceRevision: string; translatedText?: string; error?: string; }
export interface Batch { items: Translation[]; usage?: Usage; }
export interface Article { articleId: string; title: string; url: string; kind: 'news' | 'technical' | 'general'; coverage: '正文' | '部分正文' | '选区'; blocks: Segment[]; }
export interface Viewport { width: number; height: number; x: number; y: number; }
export interface Crop { left: number; top: number; width: number; height: number; viewport: Viewport; token: string; }
export type WebDirection = 'en-zh' | 'zh-en';
export type Direction = 'auto' | WebDirection;
export const directionLabels: Record<WebDirection, string> = { 'en-zh': '英译中', 'zh-en': '中译英' };
export const isWebDirection = (value: unknown): value is WebDirection => value === 'en-zh' || value === 'zh-en';
export function languagePair(direction: WebDirection = 'en-zh', chinese = 'zh-CN') {
  return direction === 'zh-en' ? { source: chinese, target: 'en' } : { source: 'en', target: chinese };
}
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
export const accept = <T>(value: T): Reply<T> => ({ ok: true, value });
export const reject = (error: unknown): Reply<never> => ({ ok: false, error: errorText(error) });

export async function call<T>(message: object): Promise<T> {
  return unwrap(await chrome.runtime.sendMessage(message));
}

export async function pageCall<T>(tab: number, message: object, documentId?: string): Promise<T> {
  return unwrap(await chrome.tabs.sendMessage(tab, message, documentId ? { documentId } : { frameId: 0 }));
}

function unwrap<T>(reply: Reply<T> | undefined): T {
  if (!reply) throw new Error('当前工具未连接，请重新打开后重试。');
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label: string, run: () => void): HTMLButtonElement {
  const node = element('button', label);
  node.type = 'button';
  node.onclick = run;
  return node;
}
