import React from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './style.css';
import AuthGate from './AuthGate.jsx';
import { browserStorage, initialTheme, systemPrefersDark } from './lib/appearance.js';
import { applyThemeColors } from './lib/preferences.js';

// Until an account's preferences load, show the theme this browser last
// showed, or the system's. The account's own colours apply after sign-in.
applyThemeColors(initialTheme(browserStorage(), systemPrefersDark()), {});

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthGate />
  </React.StrictMode>,
);
