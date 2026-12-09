import { t } from './i18n';
import { directionLabels, languagePair, type Batch, type Profile, type Task, type Usage, type Direction, type Article } from './contracts';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const throttle = new Map<string, number>();

export function aiEndpoint(input: string) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw new Error(t('httpsEndpointRequired'));
  const pathname = url.pathname.replace(/^\/+/, '/').replace(/\/+$/, '');
  url.pathname = pathname.endsWith('/chat/completions') ? pathname : pathname + '/chat/completions';
  return url.href;
}

async function post(url: string, body: object | URLSearchParams, headers: Record<string, string>, signal: AbortSignal, timeout: number, vision = false) {
  const origin = new URL(url).origin;
  const next = throttle.get(origin) ?? 0;
  if (next > Date.now()) throw new Error(t('serviceRateLimited'));
  let response: Response;
  const deadline = AbortSignal.timeout(timeout);
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { 'Content-Type': body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      signal: AbortSignal.any([signal, deadline])
    });
  } catch (error) {
    if (signal.aborted) throw new Error(t('taskCancelled'));
    if ((error as Error).name === 'TimeoutError') throw new Error(t('providerTimedOut'));
    throw new Error(t('translationConnectionFailed'));
  }
  const data: unknown = await response.json().catch(() => undefined);
  if (signal.aborted) throw new Error(t('taskCancelled'));
  if (deadline.aborted) throw new Error(t('providerTimedOut'));
  if (response.ok) {
    if (data === undefined) throw new Error(t('invalidProviderResponse'));
    return data;
  }
  const code = string(object(object(data).error).code).toLowerCase();
  if (response.status === 402 || /quota|credit|balance/.test(code) && code !== 'rate_limit_exceeded') throw new Error(t('providerQuotaExceeded'));
  if (response.status === 429) {
    const retry = response.headers.get('Retry-After');
    const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : 0;
    throttle.set(origin, Date.now() + Math.max(1000, Number.isFinite(delay) ? delay : 0));
    throw new Error(t('serviceRateLimited'));
  }
  if (response.status === 401 || response.status === 403) throw new Error(t('providerAccessDenied'));
  if (response.status === 413) throw new Error(t('payloadTooLarge'));
  if (vision && [400, 415, 422].includes(response.status)) throw new Error(t('imageRejected'));
  throw new Error(t('serviceHttpError', response.status));
}
export function batchLimits(engine: Task['engine']) {
  if (engine === 'google-legacy' || engine === 'mymemory') return { count: 1, bytes: 6000 };
  if (engine === 'microsoft-web') return { count: 16, bytes: 12000 };
  if (engine === 'youdao') return { count: 1, bytes: 4800 };
  if (engine === 'google') return { count: 24, bytes: 4600 };
  if (engine === 'azure') return { count: 24, bytes: 12000 };
  if (engine === 'text') return { count: 12, bytes: 10000 };
  return { count: 8, bytes: 6000 };
}
export async function machineTranslate(task: Task, config: Profile, signal: AbortSignal): Promise<Batch> {
  const texts = task.segments.map(segment => segment.text);
  let result: string[];
  if (task.engine === 'azure') {
    const headers: Record<string, string> = { 'Ocp-Apim-Subscription-Key': config.key };
    if (config.region) headers['Ocp-Apim-Subscription-Region'] = config.region;
    const { source, target } = languagePair(task.direction, 'zh-Hans');
    const address = 'https://api.cognitive.microsofttranslator.com/translate?' + new URLSearchParams({ 'api-version': '3.0', from: source, to: target });
    const data = await post(address, texts.map(Text => ({ Text })), headers, signal, 22000);
    result = array(data).map(entry => string(object(array(object(entry).translations)[0]).text));
  } else if (task.engine === 'google') {
    const data = await post('https://translation.googleapis.com/language/translate/v2', { q: texts, ...languagePair(task.direction), format: 'text' }, { 'x-goog-api-key': config.key }, signal, 22000);
    result = array(object(object(data).data).translations).map(entry => string(object(entry).translatedText));
  } else if (task.engine === 'youdao') {
    const q = texts[0], salt = crypto.randomUUID(), curtime = String(Math.floor(Date.now() / 1000)), appKey = config.appId ?? '';
    const input = q.length <= 20 ? q : q.slice(0, 10) + q.length + q.slice(-10);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(appKey + input + salt + curtime + config.key));
    const sign = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
    const { source, target } = languagePair(task.direction, 'zh-CHS');
    const data = object(await post('https://openapi.youdao.com/api', new URLSearchParams({ q, from: source, to: target, appKey, salt, sign, signType: 'v3', curtime }), {}, signal, 22000));
    const code = String(data.errorCode);
    if (code !== '0') {
      if (['108', '110', '202'].includes(code)) throw new Error(t('youdaoSignatureError', code));
      if (code === '401' || code === '411') throw new Error(t('youdaoQuotaError', code));
      if (code === '103') throw new Error(t('youdaoTextTooLong'));
      throw new Error(t('youdaoTranslationError', code));
    }
    result = [array(data.translation).map(string).join('\n')];
  } else {
    throw new Error(t('visibleWindowRequired'));
  }
  return { items: task.segments.map(({ blockId, sourceRevision }, i) => ({
    blockId, sourceRevision, translatedText: result[i] || undefined, error: result[i] ? undefined : t('noTranslationForSegment')
  })), usage: { requestId: task.requestId, count: texts.reduce((total, item) => total + [...item].length, 0), unit: '字符', estimated: true } };
}

async function chat(config: Profile, system: string, user: string | object[], signal: AbortSignal, requestId: string = crypto.randomUUID(), timeout = 90_000) {
  signal.throwIfAborted();
  const data = object(await post(aiEndpoint(config.endpoint ?? ''), {
    model: config.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: false
  }, { Authorization: 'Bearer ' + config.key }, signal, timeout, Array.isArray(user)));
  const text = string(object(object(array(data.choices)[0]).message).content);
  if (!text) throw new Error(t('noReadableModelResponse'));
  const info = object(data.usage);
  const usage: Usage = { requestId, count: number(info.total_tokens), unit: 'token',
    detail: number(info.prompt_tokens) !== undefined || number(info.completion_tokens) !== undefined
      ? t('tokenBreakdown', number(info.prompt_tokens) ?? t('unknown'), number(info.completion_tokens) ?? t('unknown')) : undefined };
  return { text, usage };
}
function json(text: string) {
  try { return object(JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))); }
  catch { throw new Error(t('invalidModelResponse')); }
}
export async function aiTranslate(task: Task, config: Profile, signal: AbortSignal, timeout?: number): Promise<Batch> {
  const instruction = task.direction === 'zh-en' ? t('promptChineseToEnglish') : t('promptEnglishToChinese');
  const result = await chat(config, instruction + ' ' + t('promptTranslateJson'), JSON.stringify(task.segments.map(({ blockId, text }) => ({ id: blockId, text }))), signal, task.requestId, timeout);
  const rows = array(json(result.text).items).map(object);
  return { items: task.segments.map(({ blockId, sourceRevision }) => {
    const matches = rows.filter(row => row.id === blockId);
    const translatedText = matches.length === 1 ? string(matches[0].translatedText) : '';
    return { blockId, sourceRevision, translatedText, error: translatedText ? undefined : t('missingOrDuplicateTranslation') };
  }), usage: result.usage };
}
export async function testText(config: Profile) {
  await chat(config, t('promptTestConnection'), 'ED Tools connection test.', new AbortController().signal);
}
export const visionSystem = t('promptVision');
export async function visionTranslate(image: string, direction: Direction, config: Profile, signal: AbortSignal, system = visionSystem) {
  const result = await chat(config, system, [
    { type: 'text', text: t('promptTranslationDirection', direction === 'auto' ? t('autoEnglishChinese') : directionLabels[direction]) },
    { type: 'image_url', image_url: { url: image } }
  ], signal);
  const data = json(result.text);
  if (!Array.isArray(data.blocks)) throw new Error(t('missingVisionResults'));
  return { blocks: array(data.blocks).map(object).map(row => ({ source: string(row.source), translation: string(row.translation) })).filter(row => row.source || row.translation), notes: array(data.notes).map(string).filter(Boolean).slice(0, 2), usage: result.usage };
}
export interface Point { point: string; quote: string; blockIds: string[]; }
const summarySystem = t('promptSummary');
export function summaryPrompt(article: Article) {
  const instruction = article.kind === 'news' ? t('promptNewsSummary') : article.kind === 'technical' ? t('promptTechnicalSummary') : t('promptGeneralSummary');
  return summarySystem + ' ' + instruction;
}
export async function summarize(article: Article, config: Profile, signal: AbortSignal, onUsage: (usage: Usage) => void, system = summaryPrompt(article)) {
  const chunks: SegmentChunk[] = [[]];
  let size = 0;
  for (const segment of article.blocks) {
    // Conservatively leave room for prompts and the resulting quotes.
    for (const part of segment.text.match(/[\s\S]{1,3500}/g) ?? []) {
      if (size + part.length > 6500) { chunks.push([]); size = 0; }
      chunks.at(-1)!.push({ id: segment.blockId, text: part });
      size += part.length;
    }
  }
  async function ask(input: string, instructionText: string) {
    const reply = await chat(config, [system, instructionText].filter(Boolean).join(' '), input, signal);
    onUsage(reply.usage);
    const model = json(reply.text);
    const overview = string(model.overview);
    if (!overview) throw new Error(t('noReadableSummary'));
    return { overview, points: array(model.points).slice(0, 8).map(object).map(row => ({
      point: string(row.point), quote: string(row.quote).slice(0, 260), blockIds: array(row.blockIds).map(string)
    })).filter(row => row.point) };
  }
  let answers = [];
  for (const chunk of chunks) answers.push(await ask(JSON.stringify(chunk), ''));
  while (answers.length > 1) {
    const merged = [];
    for (let i = 0; i < answers.length; i += 3) {
      const batch = answers.slice(i, i + 3);
      merged.push(batch.length === 1 ? batch[0] : await ask(JSON.stringify(batch), t('promptMergeSummary')));
    }
    answers = merged;
  }
  const answer = answers[0];
  return { ...answer, points: answer.points.map(point => ({
    ...point, blockIds: point.blockIds.filter(id => point.quote && article.blocks.some(block => block.blockId === id && block.text.includes(point.quote)))
  })) };
}
type SegmentChunk = { id: string; text: string }[];
