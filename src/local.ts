import { t } from './i18n';
import { languagePair, type Batch, type Task, type WebDirection } from './contracts';

interface LocalModel {
  translate(text: string, options?: { signal: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface LocalTranslator {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(options: { sourceLanguage: string; targetLanguage: string; monitor?: (target: EventTarget) => void }): Promise<LocalModel>;
}
function pair(direction: WebDirection) {
  const { source, target } = languagePair(direction, 'zh');
  return { sourceLanguage: source, targetLanguage: target };
}
const api = () => (globalThis as typeof globalThis & { Translator?: LocalTranslator }).Translator;
const models = new Map<WebDirection, Promise<LocalModel>>();

export async function enableLocal(progress?: (percent: number) => void, direction: WebDirection = 'en-zh'): Promise<void> {
  const translator = api();
  if (!translator) throw new Error(t('localTranslationUnavailable'));
  let instance = models.get(direction);
  if (!instance) {
    instance = translator.create({
      ...pair(direction),
      monitor(target) {
        target.addEventListener('downloadprogress', event => {
          const { loaded, total } = event as ProgressEvent;
          progress?.(Math.round(100 * loaded / (total || 1)));
        });
      }
    });
    models.set(direction, instance);
  }
  try { await instance; }
  catch (error) { if (models.get(direction) === instance) models.delete(direction); throw error; }
}
export async function localStatus(direction: WebDirection = 'en-zh') {
  return api()?.availability(pair(direction)) ?? 'unavailable';
}
export async function localTranslate(task: Task, signal: AbortSignal): Promise<Batch> {
  const direction = task.direction ?? 'en-zh';
  if (!models.has(direction) && await localStatus(direction) !== 'available') {
    throw new Error(t('localModelUnavailable'));
  }
  await enableLocal(undefined, direction);
  const model = await models.get(direction)!;
  const items: Batch['items'] = [];
  for (const { text, blockId, sourceRevision } of task.segments) {
    signal.throwIfAborted();
    items.push({ blockId, sourceRevision, translatedText: await model.translate(text, { signal }) });
  }
  return { items };
}
