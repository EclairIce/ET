import { playLocal } from './local-speech';
import { button, element, errorText, speechProviders, type SpeechLanguage, type SpeechProvider, type VoiceChoices } from './contracts';
import { t } from './i18n';

function language(text: string): SpeechLanguage {
  return /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'en-US';
}

// A port belongs to one click and closes when the original document goes away.
function requestSpeech(provider: SpeechProvider, text: string, lang: SpeechLanguage, signal: AbortSignal) {
  return new Promise<string | undefined>((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'selection-speech' });
    const cancel = () => { port.disconnect(); resolve(undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    port.onDisconnect.addListener(() => {
      signal.removeEventListener('abort', cancel);
      reject(new Error(t('toolDisconnected')));
    });
    port.onMessage.addListener(reply => {
      signal.removeEventListener('abort', cancel);
      port.disconnect();
      if (reply.ok) resolve(reply.value);
      else reject(new Error(reply.error));
    });
    port.postMessage({ provider, text, lang });
  });
}

export async function playAudio(context: AudioContext, encoded: string, signal: AbortSignal) {
  const buffer = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  const source = context.createBufferSource();
  source.buffer = await context.decodeAudioData(buffer.buffer);
  signal.throwIfAborted();
  source.connect(context.destination);
  await new Promise<void>(resolve => {
    const stop = () => { source.stop(); resolve(); };
    signal.addEventListener('abort', stop, { once: true });
    source.onended = () => { signal.removeEventListener('abort', stop); resolve(); };
    source.start();
  });
}

async function speak(provider: SpeechProvider, text: string, signal: AbortSignal, ready: () => void, voices?: VoiceChoices) {
  const lang = language(text);
  if (provider === 'web') return playLocal(provider, text, lang, voices?.[lang], signal);
  if (provider === 'chrome') {
    await requestSpeech(provider, text, lang, signal);
    return;
  }
  // Open audio in the click gesture, before waiting for the network.
  const context = new AudioContext();
  try {
    await context.resume();
    signal.throwIfAborted();
    const audio = await requestSpeech(provider, text, lang, signal);
    if (audio && !signal.aborted) {
      ready();
      await playAudio(context, audio, signal);
    }
  } finally { await context.close(); }
}

const speaker = '<path d="M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>';
const square = '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>';
export function selectionSpeech(provider: SpeechProvider, voices?: VoiceChoices) {
  const status = element('div');
  status.className = 'speech-status';
  status.setAttribute('role', 'status');
  const service = element('div', provider === 'web' || provider === 'chrome'
    ? speechProviders[provider] : t('speechDisclosure', speechProviders[provider]));
  if (provider === 'openai') service.append(' ' + t('speechRealtime'));
  service.className = 'speech-service';
  let active: { controller: AbortController; node: HTMLButtonElement; reset: () => void } | undefined;
  function stop() {
    const old = active;
    active = undefined;
    old?.controller.abort();
    old?.reset();
    status.textContent = '';
  }
  function row(content: HTMLElement, original: boolean) {
    const line = element('div');
    line.className = 'speech-line';
    const node = button('', () => {
      const playing = active?.node === node;
      stop();
      if (playing || !content.textContent) return;
      const controller = new AbortController();
      active = { controller, node, reset: () => render(false) };
      render(true);
      if (provider !== 'web' && provider !== 'chrome') status.textContent = t('speechLoading');
      void speak(provider, content.textContent, controller.signal, () => { status.textContent = ''; }, voices).then(() => {
        if (active?.controller === controller) stop();
      }, error => {
        if (active?.controller !== controller) return;
        stop();
        status.textContent = error instanceof DOMException ? t('speechFailed') : errorText(error);
      });
    });
    function render(playing: boolean) {
      const name = playing ? t('speechStop') : original ? t('speechSource') : t('speechTranslation');
      node.setAttribute('aria-label', name);
      node.title = name;
      node.dataset.playing = String(playing);
      node.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (playing ? square : speaker) + '</svg>';
    }
    render(false);
    line.append(content, node);
    return line;
  }
  return { row, stop, status, service };
}
