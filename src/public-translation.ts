import { t } from './i18n';
import { languagePair, type Batch, type OpenEngine, type Task, type WebDirection } from './contracts';

const encoder = new TextEncoder();
const pausedUntil = new Map<string, number>();

function splitText(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  let end = 0;
  let boundary = 0;
  let bytes = 0;
  for (const char of text) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      const canUseBoundary = boundary > start && encoder.encode(text.slice(boundary, end)).length + size <= limit;
      const cut = canUseBoundary ? boundary : end;
      chunks.push(text.slice(start, cut));
      start = cut;
      bytes = encoder.encode(text.slice(start, end)).length;
    }
    end += char.length;
    bytes += size;
    if (/\s|[.!?。！？]/.test(char)) boundary = end;
  }
  if (end > start) chunks.push(text.slice(start));
  return chunks;
}

async function request(url: string | URL, signal: AbortSignal, body?: string[]) {
  const origin = new URL(url).origin;
  if ((pausedUntil.get(origin) ?? 0) > Date.now()) throw new Error(t('temporaryUsageLimit'));
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (error) {
    if (signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') throw new Error(t('freeProviderTimedOut'));
    signal.throwIfAborted();
    throw new Error(t('publicProviderConnectionFailed'));
  }
  if (response.status === 429) {
    const retry = response.headers.get('Retry-After');
    const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : retry ? Date.parse(retry) - Date.now() : 15000;
    pausedUntil.set(origin, Date.now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 15000));
    throw new Error(t('publicProviderRateLimited'));
  }
  if (!response.ok) throw new Error(t('publicServiceHttpError', response.status));
  try { return await response.json(); }
  catch { throw new Error(t('invalidTranslationResponse')); }
}

async function translateText(engine: Exclude<OpenEngine, 'microsoft-web'>, text: string, signal: AbortSignal, direction?: WebDirection): Promise<string> {
  const pieces = splitText(text, engine === 'mymemory' ? 500 : 1800);
  const { source, target } = languagePair(direction);
  const translated: string[] = [];
  for (const piece of pieces) {
    if (engine === 'google-legacy') {
      const url = new URL('https://translate.googleapis.com/translate_a/single');
      url.search = new URLSearchParams({ client: 'gtx', sl: source, tl: target, dt: 't', q: piece }).toString();
      const data = await request(url, signal);
      const sentences = Array.isArray(data?.[0]) ? data[0] : [];
      const output = sentences.map((item: unknown) => Array.isArray(item) && typeof item[0] === 'string' ? item[0] : '').join('');
      if (!output) throw new Error(t('googleLegacyNoResult'));
      translated.push(output);
    } else {
      const url = new URL('https://api.mymemory.translated.net/get');
      url.search = new URLSearchParams({ q: piece, langpair: source + '|' + target }).toString();
      const data = await request(url, signal);
      const status = Number(data?.responseStatus);
      if (status === 429 || data?.quotaFinished === true || /used all available|daily.*limit/i.test(String(data?.responseDetails ?? ''))) {
        pausedUntil.set(url.origin, Date.now() + 60000);
        throw new Error(t('mymemoryLimitReached'));
      }
      const output = data?.responseData?.translatedText;
      if (status !== 200 || typeof output !== 'string' || !output.trim() || /^MYMEMORY WARNING:/i.test(output)) {
        throw new Error(t('mymemoryNoResult'));
      }
      translated.push(output);
    }
  }
  return direction === 'zh-en' ? translated.map(value => value.trim()).join(' ') : translated.join('');
}

export async function publicTranslate(engine: OpenEngine, task: Task, signal: AbortSignal): Promise<Batch> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(23000)]);
  const texts = task.segments.map(segment => segment.text);
  let translated: (string | undefined)[];
  if (engine === 'microsoft-web') {
    const target = languagePair(task.direction, 'zh-Hans').target;
    const url = new URL('https://edge.microsoft.com/translate/translatetext');
    url.search = new URLSearchParams({ to: target, isEnterpriseClient: 'false' }).toString();
    const data = await request(url, combined, texts);
    if (!Array.isArray(data) || data.length !== texts.length) throw new Error(t('microsoftWebPassageMismatch'));
    translated = data.map(entry => typeof entry?.translations?.[0]?.text === 'string' ? entry.translations[0].text : undefined);
  } else {
    translated = [];
    for (const value of texts) translated.push(await translateText(engine, value, combined, task.direction));
  }
  return {
    items: task.segments.map(({ blockId, sourceRevision }, i) => ({
      blockId, sourceRevision, translatedText: translated[i], error: translated[i] ? undefined : t('noTranslationForSegment')
    })),
    usage: { requestId: task.requestId, count: texts.reduce((sum, text) => sum + [...text].length, 0), unit: '字符', estimated: true }
  };
}
