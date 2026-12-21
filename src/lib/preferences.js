export function getSetting(key, fallback = '') {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}

export function setSetting(key, value) {
  try { localStorage.setItem(key, value); } catch { /* The app still works without browser storage. */ }
}

export function removeSetting(key) {
  try { localStorage.removeItem(key); } catch { /* See setSetting. */ }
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
