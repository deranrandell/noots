import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TEXT_SIZE,
  THEME_HINT_KEY,
  initialTheme,
  oppositeTheme,
  readThemeHint,
  resolveTheme,
  textSizeZoom,
  themeSetting,
  writeThemeHint,
} from '../src/lib/appearance.js';

const memoryStorage = () => {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
};
const brokenStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

test('the theme setting is system unless light or dark was chosen', () => {
  assert.equal(themeSetting('light'), 'light');
  assert.equal(themeSetting('dark'), 'dark');
  assert.equal(themeSetting('system'), 'system');
  assert.equal(themeSetting(''), 'system');
  assert.equal(themeSetting('blue'), 'system');
  assert.equal(themeSetting(undefined), 'system');
});

test('system follows the operating system; a chosen theme ignores it', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('unknown', true), 'dark');
});

test('the theme button switches to the opposite of what is shown', () => {
  assert.equal(oppositeTheme('dark'), 'light');
  assert.equal(oppositeTheme('light'), 'dark');
});

test('the last shown theme is remembered in the browser for the next sign-in screen', () => {
  const storage = memoryStorage();
  assert.equal(readThemeHint(storage), null);
  assert.equal(initialTheme(storage, true), 'dark', 'without a hint, the system decides');
  writeThemeHint(storage, 'light');
  assert.equal(storage.values.get(THEME_HINT_KEY), 'light');
  assert.equal(readThemeHint(storage), 'light');
  assert.equal(initialTheme(storage, true), 'light', 'the hint wins over the system');
  storage.setItem(THEME_HINT_KEY, 'purple');
  assert.equal(readThemeHint(storage), null, 'an unknown hint is ignored');
  assert.notEqual(
    THEME_HINT_KEY.startsWith('noot-theme'),
    true,
    'not mistaken for an old setting to import',
  );
});

test('blocked browser storage falls back to the system theme without throwing', () => {
  assert.equal(readThemeHint(brokenStorage), null);
  assert.doesNotThrow(() => writeThemeHint(brokenStorage, 'dark'));
  assert.equal(initialTheme(brokenStorage, false), 'light');
  assert.equal(initialTheme(undefined, true), 'dark');
});

test('text size maps an offered percentage to a zoom factor, otherwise the default', () => {
  assert.equal(DEFAULT_TEXT_SIZE, 112);
  assert.equal(textSizeZoom(100), 1);
  assert.equal(textSizeZoom(112), 1.12);
  assert.equal(textSizeZoom(125), 1.25);
  assert.equal(textSizeZoom(140), 1.4);
  assert.equal(textSizeZoom('125'), 1.25, 'settings are read back as text');
  assert.equal(textSizeZoom(113), 1.12);
  assert.equal(textSizeZoom(undefined), 1.12);
});
