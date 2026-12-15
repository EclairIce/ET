import { t } from './i18n';
export const tools = [
  ['summary', t('summarizeArticle')],
  ['screenshot', t('screenshotTranslation')],
  ['scan', t('scanQr')],
  ['generate', t('generateQr')]
] as const;

export type Tool = typeof tools[number][0];
export const openEngines = ['google-legacy', 'microsoft-web', 'mymemory'] as const;
export type OpenEngine = typeof openEngines[number];
export type CloudEngine = 'azure' | 'google' | 'youdao';
export type Engine = 'local' | OpenEngine | CloudEngine | 'text';
export type SiteTranslationEngine = Exclude<Engine, 'text'>;
export type ProfileId = CloudEngine | 'text' | 'vision';
export const engines: Record<Engine, string> = {
  local: t('chromeTranslation'),
  'google-legacy': t('googleLegacy'), 'microsoft-web': t('microsoftWeb'), mymemory: 'MyMemory',
  azure: t('microsoftAzure'), google: 'Google Cloud', youdao: t('youdao'), text: t('customTextAi')
};
export function engineLabel(engine: Engine, textModel?: string) {
  return engine === 'text' && textModel ? engines.text + ' · ' + textModel : engines[engine];
}
export const engineGroups = [
  { label: t('onDevice'), ids: ['local'] },
  { label: t('noKeyRequired'), ids: openEngines },
  { label: t('requiresCredentials'), ids: ['azure', 'google', 'youdao', 'text'] }
] as const;
export const publicEngineDetails: Record<OpenEngine, string> = {
  'google-legacy': t('googleLegacyDetails'),
  'microsoft-web': t('microsoftWebDetails'),
  mymemory: t('mymemoryDetails')
};
export const isEngine = (id: unknown): id is Engine => typeof id === 'string' && Object.hasOwn(engines, id);
export const isOpenEngine = (id: Engine): id is OpenEngine => openEngines.some(engine => engine === id);
export const isSiteTranslationEngine = (id: unknown): id is SiteTranslationEngine => isEngine(id) && id !== 'text';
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
export interface Profile { voice?: string; endpoint?: string; model?: string; region?: string; appId?: string; key: string; }
export const speechProviders = {
  web: t('speechWeb'), chrome: t('speechChrome'), google: 'Google Gemini', openai: 'OpenAI',
  qwen: t('speechQwen'), doubao: t('speechDoubao')
};
export type SpeechProvider = keyof typeof speechProviders;
export type CloudSpeech = Exclude<SpeechProvider, 'web' | 'chrome'>;
export type SpeechLanguage = 'en-US' | 'zh-CN';
export type VoiceChoices = Partial<Record<SpeechLanguage, string>>;
export interface Prefs { webVoices?: VoiceChoices; chromeVoices?: VoiceChoices; speech: SpeechProvider; engine: Engine; area: 'article' | 'all'; hidden: string[]; configured: ProfileId[]; textModel?: string; webDirection: WebDirection; screenshotAuto: boolean; }
export const defaults: Prefs = { speech: 'web', engine: 'google-legacy', area: 'article', hidden: [], configured: [], webDirection: 'en-zh', screenshotAuto: false };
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
export const directionLabels: Record<WebDirection, string> = { 'en-zh': t('englishToChinese'), 'zh-en': t('chineseToEnglish') };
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
  if (!reply) throw new Error(t('toolDisconnected'));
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
