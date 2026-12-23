import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientKind, matchShortcut, searchHint, shortcutRows } from '../src/lib/shortcuts.js';

const browser = { mac: false, electron: false };
const desktop = { mac: false, electron: true };
const macBrowser = { mac: true, electron: false };

// A keydown with the fields matchShortcut reads; `code` defaults to the US key for a letter.
const press = (key, modifiers = {}) => ({
  key,
  code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

test('Ctrl or Cmd with a letter runs the matching command', () => {
  assert.equal(matchShortcut(press('k', { ctrlKey: true }), browser), 'search');
  assert.equal(matchShortcut(press('k', { metaKey: true }), macBrowser), 'search');
  assert.equal(matchShortcut(press('s', { ctrlKey: true }), browser), 'save');
  assert.equal(matchShortcut(press('n', { ctrlKey: true }), desktop), 'new');
  assert.equal(matchShortcut(press('t', { ctrlKey: true }), desktop), 'next');
  assert.equal(matchShortcut(press('T', { ctrlKey: true, shiftKey: true }), desktop), 'previous');
  assert.equal(matchShortcut(press('/', { ctrlKey: true }), browser), 'help');
  assert.equal(
    matchShortcut(press('K', { ctrlKey: true, shiftKey: true }), browser),
    'search',
    'Caps Lock or Shift',
  );
});

test("Ctrl+F stays the browser's find, but opens search in the desktop app, which has no find bar", () => {
  assert.equal(matchShortcut(press('f', { ctrlKey: true }), browser), null);
  assert.equal(matchShortcut(press('f', { metaKey: true }), macBrowser), null);
  assert.equal(matchShortcut(press('f', { ctrlKey: true }), desktop), 'search');
});

test('Alt shortcuts match the physical key, so Option on a Mac works', () => {
  assert.equal(matchShortcut(press('n', { altKey: true }), browser), 'new');
  assert.equal(matchShortcut({ ...press('n', { altKey: true }), key: 'Dead' }, macBrowser), 'new');
  assert.equal(matchShortcut({ ...press('t', { altKey: true }), key: '†' }, macBrowser), 'next');
  assert.equal(
    matchShortcut({ ...press('t', { altKey: true, shiftKey: true }), key: 'ˇ' }, macBrowser),
    'previous',
  );
});

test('other keys and mixed modifiers are left alone', () => {
  assert.equal(matchShortcut(press('k'), browser), null);
  assert.equal(
    matchShortcut(press('b', { ctrlKey: true }), browser),
    null,
    'bold is handled by the editor',
  );
  assert.equal(
    matchShortcut(press('k', { ctrlKey: true, altKey: true }), browser),
    null,
    'AltGr on many keyboards',
  );
  assert.equal(matchShortcut(press('n', { altKey: true, ctrlKey: true }), browser), null);
  assert.equal(matchShortcut(press('s', { altKey: true }), browser), null);
});

test('the shortcut list shows the keys that work in this client, with Mac symbols on a Mac', () => {
  const rows = (client) => Object.fromEntries(shortcutRows(client));
  assert.equal(rows(browser)['New note'], 'Alt+N');
  assert.equal(rows(desktop)['New note'], 'Ctrl+N');
  assert.equal(rows(macBrowser)['New note'], '⌥N');
  assert.equal(rows({ mac: true, electron: true })['New note'], '⌘N');
  assert.equal(rows(browser)['Previous note'], 'Alt+Shift+T');
  assert.equal(rows(macBrowser)['Previous note'], '⌥⇧T');
  assert.equal(rows(browser)['Search notes'], 'Ctrl+K');
  assert.equal(rows(desktop)['Search notes'], 'Ctrl+K or Ctrl+F');
  assert.equal(rows(macBrowser)['Save now'], '⌘S');
  assert.equal(rows(browser)['Bold in Markdown'], 'Ctrl+B');
  assert.deepEqual(
    shortcutRows(browser).map(([name]) => name),
    [
      'New note',
      'Save now',
      'Search notes',
      'Next note',
      'Previous note',
      'Show shortcuts',
      'Bold in Markdown',
      'Italic in Markdown',
    ],
  );
});

test('the search box hint and the client are worked out from the browser', () => {
  assert.equal(searchHint(browser), 'Ctrl K');
  assert.equal(searchHint(macBrowser), '⌘K');
  assert.deepEqual(
    clientKind({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh) Chrome/140' }),
    macBrowser,
  );
  assert.deepEqual(
    clientKind({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 Chrome/140 Electron/45.5.0' }),
    desktop,
  );
  assert.deepEqual(
    clientKind({ userAgentData: { platform: 'macOS' }, userAgent: 'x Electron/45' }),
    { mac: true, electron: true },
  );
  assert.deepEqual(clientKind(undefined), browser);
});
