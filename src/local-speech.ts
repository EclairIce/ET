import type { SpeechLanguage } from './contracts';
import { t } from './i18n';

type LocalEngine = 'web' | 'chrome';
export interface LocalVoice { name: string; lang: string; native?: SpeechSynthesisVoice; }
const englishEffects = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Fred|Good News|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/i;
const recommended = ['Samantha', 'Alex', 'Ava', 'Allison', 'Tom', 'Daniel', 'Karen'];

function score(voice: LocalVoice, lang: SpeechLanguage) {
  const exact = voice.lang.replaceAll('_', '-').toLowerCase() === lang.toLowerCase();
  if (lang === 'zh-CN') return exact ? 0 : 1;
  const name = voice.name || '';
  if (englishEffects.test(name)) return 100;
  const rank = recommended.findIndex(base => name === base || name.startsWith(base + ' ('));
  return (exact ? 0 : 20) + (rank >= 0 ? rank : voice.native?.default ? 10 : 11);
}

export function languageVoices(voices: LocalVoice[], lang: SpeechLanguage) {
  return voices.filter(v => v.lang.toLowerCase().split(/[-_]/)[0] === lang.slice(0, 2))
    .sort((a,b) => score(a, lang) - score(b, lang));
}

function waitForVoices(signal: AbortSignal, listen: (ready: () => void) => () => void) {
  signal.throwIfAborted();
  return new Promise<void>(resolve => {
    const ready = () => {
      clearTimeout(timeout);
      remove();
      signal.removeEventListener('abort', ready);
      resolve();
    };
    const timeout = setTimeout(ready, 2000);
    const remove = listen(ready);
    signal.addEventListener('abort', ready, { once: true });
  });
}

export async function localVoices(engine: LocalEngine, signal: AbortSignal): Promise<LocalVoice[]> {
  signal.throwIfAborted();
  if (engine === 'web') {
    const synth = window.speechSynthesis;
    if (!synth) throw new Error(t('speechUnavailable'));
    if (!synth.getVoices().length) {
      await waitForVoices(signal, ready => {
        synth.addEventListener('voiceschanged', ready);
        return () => synth.removeEventListener('voiceschanged', ready);
      });
    }
    signal.throwIfAborted();
    return synth.getVoices().filter(v => v.localService && v.lang)
      .map(native => ({ native, name: native.name, lang: native.lang }));
  }
  if (!chrome.tts) throw new Error(t('speechUnavailable'));
  let voices = await chrome.tts.getVoices();
  if (!voices.length) {
    await waitForVoices(signal, ready => {
      chrome.tts.onVoicesChanged.addListener(ready);
      return () => chrome.tts.onVoicesChanged.removeListener(ready);
    });
    signal.throwIfAborted();
    voices = await chrome.tts.getVoices();
  }
  return voices.flatMap(v => v.remote === false && !v.extensionId && v.voiceName && v.lang
    ? [{ name: v.voiceName, lang: v.lang }] : []);
}

export function voiceId(voice: LocalVoice) {
  return voice.lang + ':' + voice.name;
}

export async function playLocal(engine: LocalEngine, text: string, lang: SpeechLanguage, preferred: string | undefined, signal: AbortSignal) {
  const voices = languageVoices(await localVoices(engine, signal), lang);
  signal.throwIfAborted();
  const voice = voices.find(v => voiceId(v) === preferred) ?? voices[0];
  if (!voice) throw new Error(t('speechMissingVoice', lang));
  if (engine === 'chrome') return chromeVoice(text, voice, signal);
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending) throw new Error(t('speechBusy'));
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice.native!;
  utterance.lang = voice.lang;
  await new Promise<void>((resolve, reject) => {
    const cancel = () => { synth.cancel(); resolve(); };
    signal.addEventListener('abort', cancel, { once: true });
    utterance.onend = () => { signal.removeEventListener('abort', cancel); resolve(); };
    utterance.onerror = () => { signal.removeEventListener('abort', cancel); reject(new Error(t('speechFailed'))); };
    synth.speak(utterance);
  });
}

let owner: AbortSignal | undefined;
async function chromeVoice(text: string, voice: LocalVoice, signal: AbortSignal) {
  const busy = await chrome.tts.isSpeaking();
  signal.throwIfAborted();
  if (busy && !owner) throw new Error(t('speechBusy'));
  owner = signal;
  await new Promise<void>((resolve, reject) => {
    const stop = () => {
      if (owner === signal) chrome.tts.stop();
      resolve();
    };
    signal.addEventListener('abort', stop, { once: true });
    void chrome.tts.speak(text, {
      voiceName: voice.name, lang: voice.lang,
      onEvent(event) {
        if (event.type === 'error') reject(new Error(t('speechFailed')));
        if (['end', 'interrupted', 'cancelled'].includes(event.type)) resolve();
      }
    }).catch(() => reject(new Error(t('speechFailed'))));
  }).finally(() => { if (owner === signal) owner = undefined; });
}
