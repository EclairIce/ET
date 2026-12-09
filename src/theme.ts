export const themes = [
  { id: 'classic', label: '经典', detail: '暖黑底色，杏橙强调' },
  { id: 'active-theory', label: 'Active Theory', detail: '青蓝与琥珀渐变，亮黄强调' }
] as const;

export type Theme = typeof themes[number]['id'];
const themeKey = 'appearanceTheme';

function parseTheme(value: unknown): Theme {
  return value === 'active-theory' ? value : 'classic';
}

export function watchTheme(onChange?: (theme: Theme) => void): Promise<Theme> {
  function apply(value: unknown) {
    const theme = parseTheme(value);
    document.documentElement.dataset.etTheme = theme;
    onChange?.(theme);
    return theme;
  }

  let changed = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && themeKey in changes) {
      changed = true;
      apply(changes[themeKey].newValue);
    }
  });

  return chrome.storage.local.get(themeKey).then(
    values => changed ? parseTheme(document.documentElement.dataset.etTheme) : apply(values[themeKey]),
    () => changed ? parseTheme(document.documentElement.dataset.etTheme) : apply(undefined)
  );
}

export async function saveTheme(theme: Theme) {
  await chrome.storage.local.set({ [themeKey]: parseTheme(theme) });
}
