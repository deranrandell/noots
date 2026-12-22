import { getPreferences, importPreferences, updateNotePreferences, updateUserPreferences } from '../api.js';

// Preferences are stored on the server, per account and per note, so the
// browser and the desktop app share them. They are loaded once after sign-in
// and kept in memory: components read them synchronously by the key names
// they had in localStorage, and each change is sent to the server in order.
const USER_KEYS = {
  'noot-theme': 'theme',
  'noot-colors': 'colors',
  'noot-default-render-type': 'defaultRenderType',
  'noot-view': 'defaultView',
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
  if (name !== 'colors') return text;
  try { return JSON.parse(text); } catch { return text; }
}
const asText = (name, value) => (name === 'locked' ? (value ? '1' : '') : name === 'colors' ? JSON.stringify(value) : value);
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
    { name: 'Sage (default)', accent: '#4f6953', bg: '#f6f5f0', text: '#292c27' },
    { name: 'Paper', accent: '#3a5a8c', bg: '#fbfaf7', text: '#24272b' },
    { name: 'Mist', accent: '#5b6b7c', bg: '#f2f4f6', text: '#1f2429' },
    { name: 'Rose', accent: '#a0506a', bg: '#faf3f4', text: '#2b2326' },
    { name: 'Sand', accent: '#8a6b3d', bg: '#f7f1e6', text: '#2b2620' },
  ],
  dark: [
    { name: 'Forest (default)', accent: '#a1c4a3', bg: '#181d19', text: '#edf0e9' },
    { name: 'Charcoal', accent: '#9fb3c8', bg: '#1b1d20', text: '#e8eaed' },
    { name: 'Midnight', accent: '#8fb4ff', bg: '#121622', text: '#e4e8f5' },
    { name: 'Plum', accent: '#d1a3d8', bg: '#1d171f', text: '#efe8f0' },
    { name: 'Ember', accent: '#e0a070', bg: '#1f1915', text: '#f1ebe4' },
  ],
};
const defaults = { light: COLOR_PRESETS.light[0], dark: COLOR_PRESETS.dark[0] };
const validHex = (value) => (/^#[0-9a-f]{6}$/i.test(value || '') ? value.toLowerCase() : null);
const parseHex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
const mix = (a, b, amount) => '#' + parseHex(a).map((value, i) =>
  Math.round(value + (parseHex(b)[i] - value) * amount).toString(16).padStart(2, '0')).join('');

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

export function applyThemeColors(mode, colors) {
  const { accent, bg, text } = chosenColors(mode, colors);
  const dark = mode === 'dark';
  const custom = COLOR_KEYS.some((key) => chosenColors(mode, colors)[key] !== defaults[mode][key]);
  const values = {
    '--accent': accent, '--bg': bg, '--text': text,
    '--accent-strong': mix(accent, dark ? '#ffffff' : '#000000', 0.25),
    '--accent-wash': mix(accent, bg, dark ? 0.75 : 0.9),
    '--sidebar': mix(bg, text, dark ? 0.04 : 0.035),
    '--soft': dark ? mix(bg, text, 0.04) : mix(bg, '#ffffff', 0.25),
    '--surface': dark ? mix(bg, text, 0.06) : mix(bg, '#ffffff', 0.6),
    '--border': mix(bg, text, dark ? 0.16 : 0.1),
    '--muted': mix(text, bg, dark ? 0.3 : 0.4),
  };
  document.body.dataset.theme = mode;
  for (const [name, value] of Object.entries(values)) {
    if (custom) document.body.style.setProperty(name, value);
    else document.body.style.removeProperty(name);
  }
}
