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
  const headers = new Headers({ Accept: 'application/json' });
  if (gemini) headers.set('x-goog-api-key', key);
  else headers.set('Authorization', 'Bearer ' + key);

  const results = new Map<string, CatalogModel>();
  const pages = new Set<string>();
  let next = '';
  do {
    if (next) {
      pages.add(next);
      url.searchParams.set('pageToken', next);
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
    const models = data?.[gemini ? 'models' : 'data'];
    if (!Array.isArray(models)) throw new Error(t('modelListFormatInvalid'));
    for (const value of models) {
      const model = usableModel(value, provider);
      if (model && (!results.has(model.id) || model.vision !== undefined)) results.set(model.id, model);
    }
    next = gemini && typeof data?.nextPageToken === 'string' ? data.nextPageToken : '';
    if (next && (pages.has(next) || pages.size >= 39)) throw new Error(t('modelListPaginationInvalid'));
  } while (next);

  return [...results.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}
