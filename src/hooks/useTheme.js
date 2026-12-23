import { useCallback, useEffect, useState } from 'react';
import {
  DARK_QUERY,
  browserStorage,
  oppositeTheme,
  resolveTheme,
  systemPrefersDark,
  themeSetting,
  writeThemeHint,
} from '../lib/appearance.js';
import { applyThemeColors, getSetting, loadColors, setSetting } from '../lib/preferences.js';

// The account's theme setting ("system", "light" or "dark") and the theme it
// shows. "system" follows the operating system, including changes while the
// app is open. The setting is saved only when the user picks a theme, so an
// account that never chose one keeps following the system.
export function useTheme() {
  const [setting, setSettingValue] = useState(() =>
    themeSetting(getSetting('noot-theme', 'system')),
  );
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const theme = resolveTheme(setting, systemDark);

  useEffect(() => {
    const query = globalThis.matchMedia?.(DARK_QUERY);
    if (!query) return undefined;
    const update = () => setSystemDark(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // The colours themselves are chosen in Settings; this applies the saved ones
  // for the theme shown, and remembers it for the next sign-in screen.
  useEffect(() => {
    applyThemeColors(theme, loadColors());
    writeThemeHint(browserStorage(), theme);
  }, [theme]);

  const chooseTheme = useCallback((next) => {
    const chosen = themeSetting(next);
    setSettingValue(chosen);
    setSetting('noot-theme', chosen);
  }, []);

  // The toolbar button picks the opposite of what is shown, leaving "system".
  const toggleTheme = useCallback(() => chooseTheme(oppositeTheme(theme)), [chooseTheme, theme]);

  return { theme, themeSetting: setting, systemDark, chooseTheme, toggleTheme };
}
