import type messages from '../static/_locales/en/messages.json';

export function t(key: keyof typeof messages, ...substitutions: (string | number)[]) {
  return chrome.i18n.getMessage(key, substitutions.map(String));
}
