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
  if ((pausedUntil.get(origin) ?? 0) > Date.now()) throw new Error('该服务暂时达到使用限制，请稍后重试或手动切换引擎。');
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (error) {
    if (signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') throw new Error('免费翻译服务响应超时，请稍后重试。');
    signal.throwIfAborted();
    throw new Error('无法连接该翻译服务，请检查网络或切换引擎。');
  }
  if (response.status === 429) {
    const retry = response.headers.get('Retry-After');
    const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : retry ? Date.parse(retry) - Date.now() : 15000;
    pausedUntil.set(origin, Date.now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 15000));
    throw new Error('该服务正在限流，请稍后重试或手动切换引擎。');
  }
  if (!response.ok) throw new Error('该服务暂不可用（HTTP ' + response.status + '），请稍后重试或手动切换引擎。');
  try { return await response.json(); }
  catch { throw new Error('翻译服务未返回有效结果。'); }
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
      if (!output) throw new Error('Google 旧版接口没有返回译文。');
      translated.push(output);
    } else {
      const url = new URL('https://api.mymemory.translated.net/get');
      url.search = new URLSearchParams({ q: piece, langpair: source + '|' + target }).toString();
      const data = await request(url, signal);
      const status = Number(data?.responseStatus);
      if (status === 429 || data?.quotaFinished === true || /used all available|daily.*limit/i.test(String(data?.responseDetails ?? ''))) {
        pausedUntil.set(url.origin, Date.now() + 60000);
        throw new Error('MyMemory 匿名额度暂不可用，请稍后重试或手动切换引擎。');
      }
      const output = data?.responseData?.translatedText;
      if (status !== 200 || typeof output !== 'string' || !output.trim() || /^MYMEMORY WARNING:/i.test(output)) {
        throw new Error('MyMemory 没有返回可用译文。');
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
    if (!Array.isArray(data) || data.length !== texts.length) throw new Error('微软网页翻译返回的段落和请求不一致，请重试。');
    translated = data.map(entry => typeof entry?.translations?.[0]?.text === 'string' ? entry.translations[0].text : undefined);
  } else {
    translated = [];
    for (const value of texts) translated.push(await translateText(engine, value, combined, task.direction));
  }
  return {
    items: task.segments.map(({ blockId, sourceRevision }, i) => ({
      blockId, sourceRevision, translatedText: translated[i], error: translated[i] ? undefined : '服务未返回该段译文。'
    })),
    usage: { requestId: task.requestId, count: texts.reduce((sum, text) => sum + [...text].length, 0), unit: '字符', estimated: true }
  };
}
