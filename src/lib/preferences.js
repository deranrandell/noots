import { getPreferences, importPreferences, updateNotePreferences, updateUserPreferences } from '../api.js';
import { textSizeZoom } from './appearance.js';

// Preferences are stored on the server, per account and per note, so the
// browser and the desktop app share them. They are loaded once after sign-in
// and kept in memory: components read them synchronously by the key names
// they had in localStorage, and each change is sent to the server in order.
const USER_KEYS = {
  'noot-theme': 'theme',
  'noot-colors': 'colors',
  'noot-default-render-type': 'defaultRenderType',
  'noot-view': 'defaultView',
  'noot-text-size': 'textSize',
};
const NOTE_PREFIXES = { 'noot-view:': 'view', 'noot-lock:': 'locked' };

let state = { user: {}, notes: {} };
let loaded = false;
let writes = Promise.resolve();

// { name, noteId? } for a setting key noot stores, else null.
function locate(key) {
  if (Object.hasOwn(USER_KEYS, key)) return { name: USER_KEYS[key] };
  for (const [prefix, name] of Object.entries(NOTE_PREFIXES)) {
    if (key.startsWith(prefix) && key.length > prefix.length) return { name, noteId: key.slice(prefix.length) };
  }
  return null;
}

// Settings are read and written as strings, as in localStorage; the server stores typed values.
function typed(name, text) {
  if (name === 'locked') return text === '1';
  if (name === 'textSize') return Number(text);
  if (name !== 'colors') return text;
  try { return JSON.parse(text); } catch { return text; }
}
function asText(name, value) {
  if (name === 'locked') return value ? '1' : '';
  if (name === 'colors') return JSON.stringify(value);
  return String(value);
}
const valuesFor = ({ noteId }) => (noteId === undefined ? state.user : state.notes[noteId] ?? {});

export function getSetting(key, fallback = '') {
  const target = locate(key);
  const value = target ? valuesFor(target)[target.name] : undefined;
  return value === undefined ? fallback : asText(target.name, value) || fallback;
}

// Updates the in-memory value and, once preferences have loaded, the server.
// Before that (or if loading failed) nothing is sent, so a default can never
// overwrite a stored value.
function change(key, value) {
  const target = locate(key);
  if (!target) return;
  const values = target.noteId === undefined ? state.user : (state.notes[target.noteId] ??= {});
  const current = values[target.name];
  if (value === null ? current === undefined : JSON.stringify(current) === JSON.stringify(value)) return;
  if (value === null) delete values[target.name];
  else values[target.name] = value;
  if (!loaded) return;
  const patch = { [target.name]: value };
  writes = writes
    .then(() => (target.noteId === undefined ? updateUserPreferences(patch) : updateNotePreferences(target.noteId, patch)))
    .catch((error) => console.error('Could not save a preference:', error));
}

export function setSetting(key, value) {
  const target = locate(key);
  if (target) change(key, typed(target.name, String(value)));
}

export function removeSetting(key) {
  change(key, null);
}

// Resolves once every change made so far has reached the server.
export const flushPreferences = () => writes;

export function clearPreferences() {
  state = { user: {}, notes: {} };
  loaded = false;
}

// noot settings this browser still holds in localStorage from before
// preferences moved to the server.
function browserPreferences() {
  const found = { keys: [], user: {}, notes: {} };
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const target = key && locate(key);
      const text = target && localStorage.getItem(key);
      if (!text) continue;
      found.keys.push(key);
      if (target.noteId === undefined) found.user[target.name] = typed(target.name, text);
      else (found.notes[target.noteId] ??= {})[target.name] = typed(target.name, text);
    }
  } catch { /* No browser storage, so nothing to import. */ }
  return found;
}

// Offers this browser's old settings to the server, which keeps any value it
// already has. Settled keys leave localStorage; settings for notes this account
// does not have stay, in case another account on this browser owns them.
async function importBrowserPreferences() {
  const local = browserPreferences();
  if (!local.keys.length) return;
  const result = await importPreferences({ user: local.user, notes: local.notes });
  state = result.preferences;
  const otherAccounts = new Set(result.unknownNotes);
  for (const key of local.keys) {
    if (!otherAccounts.has(locate(key).noteId)) localStorage.removeItem(key);
  }
}

// Loads the signed-in account's preferences. Returns false (and leaves the
// app on defaults) when they cannot be loaded.
export async function loadPreferences() {
  clearPreferences();
  try {
    state = await getPreferences();
  } catch (error) {
    console.error('Could not load preferences:', error);
    return false;
  }
  loaded = true;
  try {
    await importBrowserPreferences();
  } catch (error) {
    console.error('Could not import browser preferences:', error);
  }
  return true;
}

export const COLOR_KEYS = ['accent', 'bg', 'text'];
export const COLOR_PRESETS = {
  light: [
    { name: 'Sage (default)', accent: '#416a4d', bg: '#f6f7f2', text: '#252d27' },
    { name: 'Paper', accent: '#3a6085', bg: '#fbfaf7', text: '#292d32' },
    { name: 'Mist', accent: '#44677b', bg: '#eff3f5', text: '#243039' },
    { name: 'Rose', accent: '#a14f68', bg: '#fbf3f5', text: '#33272e' },
    { name: 'Sand', accent: '#80613c', bg: '#f8f2e8', text: '#322b24' },
    { name: 'Lavender', accent: '#655798', bg: '#f6f3fb', text: '#2e2939' },
    { name: 'Lagoon', accent: '#287176', bg: '#eff7f5', text: '#233333' },
    { name: 'Terracotta', accent: '#9b5440', bg: '#fbf3ec', text: '#382b25' },
  ],
  dark: [
    { name: 'Forest (default)', accent: '#a1cbaa', bg: '#171e19', text: '#edf3eb' },
    { name: 'Charcoal', accent: '#adc0d0', bg: '#1b1e22', text: '#edf0f2' },
    { name: 'Midnight', accent: '#9db9fa', bg: '#111827', text: '#e9eefb' },
    { name: 'Plum', accent: '#d7aedb', bg: '#211923', text: '#f3eaf3' },
    { name: 'Ember', accent: '#e5ae80', bg: '#211a16', text: '#f3ece5' },
    { name: 'Ocean', accent: '#85cbd2', bg: '#102024', text: '#e5f1f2' },
    { name: 'Bordeaux', accent: '#e3a7b7', bg: '#26191e', text: '#f7ecf0' },
    { name: 'Citrine', accent: '#d6c887', bg: '#221f17', text: '#f2efdf' },
  ],
};
const defaults = { light: COLOR_PRESETS.light[0], dark: COLOR_PRESETS.dark[0] };
const validHex = (value) => (/^#[0-9a-f]{6}$/i.test(value || '') ? value.toLowerCase() : null);
const parseHex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
const mix = (a, b, amount) => '#' + parseHex(a).map((value, i) =>
  Math.round(value + (parseHex(b)[i] - value) * amount).toString(16).padStart(2, '0')).join('');
const luminance = (hex) => {
  const [red, green, blue] = parseHex(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
};
const contrast = (a, b) => {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
};

export function loadColors() {
  try {
    const data = JSON.parse(getSetting('noot-colors', '{}'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}

export const chosenColors = (mode, colors) => Object.fromEntries(COLOR_KEYS.map((key) =>
  [key, validHex(colors?.[mode]?.[key]) || defaults[mode][key]]));

export function presetFor(mode, colors) {
  const chosen = chosenColors(mode, colors);
  return COLOR_PRESETS[mode].find((preset) => COLOR_KEYS.every((key) => preset[key] === chosen[key]))?.name || '';
}

// How much the app shell is enlarged (base.css reads --app-zoom): the saved
// text size, or `value` while Settings previews another.
export function applyTextSize(value = getSetting('noot-text-size')) {
  document.documentElement.style.setProperty('--app-zoom', String(textSizeZoom(value)));
}

// Keep the surfaces related to the chosen background and text. Choose button
// lettering from the accent itself, so warm and cool presets both read clearly.
export function themeTokens(mode, colors) {
  const { accent, bg, text } = chosenColors(mode, colors);
  const dark = mode === 'dark';
  const strong = mix(accent, dark ? '#ffffff' : '#000000', dark ? 0.07 : 0.15);
  const darkInk = dark ? bg : text;
  const onAccent = contrast(strong, '#ffffff') >= contrast(strong, darkInk) ? '#ffffff' : darkInk;
  return {
    '--accent': accent, '--bg': bg, '--text': text,
    '--accent-strong': strong,
    '--on-accent': onAccent,
    '--accent-wash': mix(accent, bg, dark ? 0.75 : 0.9),
    '--sidebar': mix(bg, text, dark ? 0.04 : 0.035),
    '--soft': dark ? mix(bg, text, 0.05) : mix(bg, '#ffffff', 0.26),
    '--surface': dark ? mix(bg, text, 0.075) : mix(bg, '#ffffff', 0.65),
    '--border': mix(bg, text, dark ? 0.18 : 0.13),
    '--muted': mix(text, bg, dark ? 0.36 : 0.32),
    '--shadow': dark ? '0 18px 48px rgb(0 0 0 / 30%)'
      : `0 18px 48px rgb(${parseHex(text).join(' ')} / 12%)`,
  };
}

export function applyThemeColors(mode, colors) {
  document.body.dataset.theme = mode;
  for (const [name, value] of Object.entries(themeTokens(mode, colors)))
    document.body.style.setProperty(name, value);
}
