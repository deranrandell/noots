// Theme and text size rules, kept free of the DOM so they can be tested in Node.

// The account's theme setting: follow the operating system, or always light or dark.
export const THEME_SETTINGS = ['system', 'light', 'dark'];

// The theme last shown in this browser, so the sign-in screen can match it
// before the account's preferences load. Only "light" or "dark" is stored. The
// name must not be one of the old localStorage settings that sign-in imports.
export const THEME_HINT_KEY = 'noots-last-theme';

// Percent of the browser's own size. Keep in step with TEXT_SIZES in db-preferences.js.
export const TEXT_SIZES = [100, 112, 125, 140];
export const DEFAULT_TEXT_SIZE = 112;

export const themeSetting = (value) => (THEME_SETTINGS.includes(value) ? value : 'system');

// The theme to show: the chosen one, or the operating system's for "system".
export function resolveTheme(setting, systemDark) {
  const chosen = themeSetting(setting);
  if (chosen !== 'system') return chosen;
  return systemDark ? 'dark' : 'light';
}

export const oppositeTheme = (shown) => (shown === 'dark' ? 'light' : 'dark');

const shownTheme = (value) => (value === 'light' || value === 'dark' ? value : null);

// Browser storage can be missing or blocked; the hint is only a nicety, so failures are ignored.
export function readThemeHint(storage) {
  try {
    return shownTheme(storage?.getItem(THEME_HINT_KEY));
  } catch {
    return null;
  }
}

export function writeThemeHint(storage, shown) {
  try {
    storage?.setItem(THEME_HINT_KEY, shown);
  } catch {
    // Not remembered; the next sign-in screen follows the system instead.
  }
}

// The theme for the first screen, before anyone has signed in.
export const initialTheme = (storage, systemDark) =>
  readThemeHint(storage) ?? (systemDark ? 'dark' : 'light');

export const DARK_QUERY = '(prefers-color-scheme: dark)';
export const systemPrefersDark = () => globalThis.matchMedia?.(DARK_QUERY).matches ?? false;

// Reading localStorage itself throws when the browser blocks storage.
export function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function textSizeZoom(value) {
  const size = Number(value);
  return (TEXT_SIZES.includes(size) ? size : DEFAULT_TEXT_SIZE) / 100;
}
