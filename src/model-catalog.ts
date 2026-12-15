import { t } from './i18n';
import { aiEndpoint } from './providers';

export interface CatalogModel {
  id: string;
  vision?: boolean;
}

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}

function modalities(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map(item => item.toLowerCase()) : [];
}

function canReadImage(model: RecordValue): boolean | undefined {
  const architecture = record(model.architecture);
  const published = modalities(model.input_modalities ?? architecture?.input_modalities);
  if (published.length) return published.some(item => item === 'image' || item === 'image_url');
  if (typeof model.supports_vision === 'boolean') return model.supports_vision;
  return undefined;
}

function usableModel(value: unknown, provider?: string): CatalogModel | undefined {
  const model = record(value);
  if (!model) return undefined;
  const id = typeof model.id === 'string' ? model.id
    : provider === 'gemini' && typeof model.name === 'string' && model.name.startsWith('models/') ? model.name.slice(7) : '';
  if (!id.trim()) return undefined;

  if (provider === 'gemini') {
    const methods = model.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes('generateContent')) return undefined;
  }
  if (provider === 'openai' && (/^(text-embedding-|omni-moderation-|text-moderation-|whisper-|tts-|dall-e-|gpt-image-|sora-)/i.test(id)
    || /(^|[-.])(realtime|audio|transcribe|tts)([-.]|$)/i.test(id))) return undefined;

  const architecture = record(model.architecture);
  const outputs = modalities(model.output_modalities ?? architecture?.output_modalities);
  if (outputs.length && !outputs.includes('text')) return undefined;
  return { id: id.trim(), vision: canReadImage(model) };
}

function catalogEndpoint(endpoint: string, provider?: string) {
  const completion = aiEndpoint(endpoint);
  if (provider === 'gemini' && completion === 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions') {
    // Gemini's native list includes supported operations and pagination. Chat requests still use its compatible endpoint.
    return { url: new URL('https://generativelanguage.googleapis.com/v1beta/models'), gemini: true };
  }
  return { url: new URL(completion.replace(/\/chat\/completions$/, '/models')), gemini: false };
}

export async function loadModelCatalog(endpoint: string, key: string, provider: string | undefined, signal: AbortSignal) {
  const { url, gemini } = catalogEndpoint(endpoint, provider);
  const results = new Map<string, CatalogModel>();
  const entries = await catalogEntries(url, key, gemini, signal);
  for (const value of entries) {
    const model = usableModel(value, provider);
    if (model && (!results.has(model.id) || model.vision !== undefined)) results.set(model.id, model);
  }
  return [...results.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export async function speechCatalog(provider: 'google' | 'openai', kind: 'models' | 'voices', key: string, signal: AbortSignal) {
  const google = provider === 'google';
  const voices = kind === 'voices';
  if (!google && voices) throw new Error(t('modelListUnsupported'));
  const url = new URL(google ? 'https://generativelanguage.googleapis.com/v1beta/' + kind : 'https://api.openai.com/v1/models');
  if (voices) {
    url.searchParams.set('type', 'prebuilt');
    url.searchParams.set('page_size', '250');
  }
  const results = new Map<string, string>();
  for (const item of await catalogEntries(url, key, google, signal, voices)) {
    const entry = record(item);
    if (!entry) continue;
    if (voices) {
      if (entry.type && entry.type !== 'prebuilt') continue;
      const id = entry.id;
      if (typeof id !== 'string' || !id.trim()) continue;
      const label = [entry.display_name, entry.language_code, id]
        .filter((part): part is string => typeof part === 'string' && !!part);
      results.set(id, [...new Set(label)].join(' · '));
    } else {
      const raw = google ? entry.name : entry.id;
      if (typeof raw !== 'string') continue;
      const id = raw.replace(/^models\//, '');
      if (google ? /^gemini-.*-tts(?:-|$)/i.test(id)
        : /^gpt-realtime(?:-mini|-\d+(?:\.\d+)?(?:-mini)?)?(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) results.set(id, id);
    }
  }
  return [...results.entries()];
}

async function catalogEntries(url: URL, key: string, gemini: boolean, signal: AbortSignal, voices = false) {
  const headers = new Headers({ Accept: 'application/json' });
  if (gemini) headers.set('x-goog-api-key', key);
  else headers.set('Authorization', 'Bearer ' + key);

  const entries: unknown[] = [];
  const pages = new Set<string>();
  let next = '';
  do {
    if (next) {
      pages.add(next);
      url.searchParams.set(voices ? 'page_token' : 'pageToken', next);
    }
    let response: Response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        credentials: 'omit', redirect: 'error', cache: 'no-store' });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.name === 'TimeoutError') throw new Error(t('modelListTimedOut'));
      throw new Error(t('modelListConnectionFailed'));
    }
    if (response.status === 401 || response.status === 403) throw new Error(t('modelListAccessDenied'));
    if (response.status === 404 || response.status === 405 || response.status === 501) throw new Error(t('modelListUnsupported'));
    if (response.status === 429) throw new Error(t('modelListRateLimited'));
    if (!response.ok) throw new Error(t('modelListHttpError', response.status));
    const data = record(await response.json().catch(() => undefined));
    const items = data?.[voices ? 'voices' : gemini ? 'models' : 'data'];
    if (!Array.isArray(items)) throw new Error(t('modelListFormatInvalid'));
    entries.push(...items);
    const token = voices ? data?.next_page_token : data?.nextPageToken;
    next = gemini && typeof token === 'string' ? token : '';
    if (next && (pages.has(next) || pages.size >= 39)) throw new Error(t('modelListPaginationInvalid'));
  } while (next);

  return entries;
}
