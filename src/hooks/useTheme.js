import { useCallback, useEffect, useState } from 'react';
import { applyThemeColors, getSetting, loadColors, setSetting } from '../lib/preferences.js';

// Light or dark, remembered between visits. The colours themselves are chosen
// in Settings; this applies the saved ones for whichever mode is active.
export function useTheme() {
  const [theme, setTheme] = useState(() =>
    getSetting('noot-theme', 'light') === 'dark' ? 'dark' : 'light',
  );

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  useEffect(() => {
    applyThemeColors(theme, loadColors());
    setSetting('noot-theme', theme);
  }, [theme]);

  return { theme, toggleTheme };
}
