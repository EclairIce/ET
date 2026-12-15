import { accept, reject, speechProviders, type SpeechLanguage } from './contracts';
import { synthesize } from './cloud-speech';
import { playLocal } from './local-speech';
import { prefs, profile } from './store';
import { t } from './i18n';

export function speechPort(port: chrome.runtime.Port) {
  if (port.name !== 'selection-speech') return;
  const sender = port.sender;
  if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.documentId ||
      sender.tab?.id === undefined || !/^https?:/.test(sender.url ?? '')) {
    port.disconnect();
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  async function run(message: { provider: string; text: string; lang: SpeechLanguage }) {
    const { provider, text, lang } = message;
    if (typeof text !== 'string' || !text.trim() || text.length > 32768 || !['zh-CN', 'en-US'].includes(lang))
      throw new Error(t('selectionTooLong'));
    const { speech, chromeVoices } = await prefs();
    if (speech === 'web' || speech !== provider || !Object.hasOwn(speechProviders, speech)) throw new Error(t('speechConfigure'));
    signal.throwIfAborted();
    if (speech === 'chrome') return playLocal(speech, text, lang, chromeVoices?.[lang], signal);
    const config = await profile(`speech:${speech}`);
    if (!config) throw new Error(t('speechConfigure'));
    signal.throwIfAborted();
    return synthesize(speech, config, text, signal);
  }
  port.onMessage.addListener(function start(message) {
    port.onMessage.removeListener(start);
    void run(message).then(accept, reject).then(reply => {
      if (!signal.aborted) port.postMessage(reply);
    });
  });
}
