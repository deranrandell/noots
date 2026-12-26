import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// The browser's localStorage and fetch, stubbed so src/lib/preferences.js runs in Node.
const local = new Map();
globalThis.localStorage = {
  getItem: (key) => (local.has(key) ? local.get(key) : null),
  setItem: (key, value) => local.set(key, String(value)),
  removeItem: (key) => local.delete(key),
  key: (index) => [...local.keys()][index] ?? null,
  get length() { return local.size; },
};
globalThis.window = { dispatchEvent() {} };

let server;
let calls;
let failReads;
const ownNotes = ['note-1'];
const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  const data = body ? JSON.parse(body) : undefined;
  calls.push({ method, path, body: data });
  if (path === '/api/preferences' && method === 'GET') return failReads ? reply(500, { error: 'down' }) : reply(200, server);
  if (path === '/api/preferences/import') {
    const unknownNotes = [];
    for (const [key, value] of Object.entries(data.user)) server.user[key] ??= value;
    for (const [id, values] of Object.entries(data.notes)) {
      if (!ownNotes.includes(id)) { unknownNotes.push(id); continue; }
      server.notes[id] = { ...values, ...server.notes[id] };
    }
    return reply(200, { preferences: server, unknownNotes });
  }
  if (path === '/api/preferences' && method === 'PATCH') return reply(200, server.user);
  if (path.endsWith('/preferences') && method === 'PATCH') return reply(200, {});
  return reply(404, { error: 'Not found' });
};

const { clearPreferences, flushPreferences, getSetting, loadPreferences, removeSetting, setSetting } =
  await import('../src/lib/preferences.js');

beforeEach(() => {
  local.clear();
  calls = [];
  failReads = false;
  server = { user: {}, notes: {} };
  clearPreferences();
});

test('browser preferences are offered once per setting, and only settled keys leave localStorage', async () => {
  local.set('noot-theme', 'light');
  local.set('noot-colors', '{"dark":{"accent":"#112233"}}');
  local.set('noot-view', 'split');
  local.set('noot-view:note-1', 'preview');
  local.set('noot-lock:note-1', '1');
  local.set('noot-view:other-account-note', 'write');
  local.set('unrelated', 'x');
  server.user = { theme: 'dark' };

  assert.equal(await loadPreferences(), true);
  assert.deepEqual(calls.find((call) => call.path === '/api/preferences/import').body, {
    user: { theme: 'light', colors: { dark: { accent: '#112233' } }, defaultView: 'split' },
    notes: { 'note-1': { view: 'preview', locked: true }, 'other-account-note': { view: 'write' } },
  });
  assert.equal(getSetting('noot-theme', 'light'), 'dark', 'the stored value wins');
  assert.equal(getSetting('noot-view', 'write'), 'split');
  assert.deepEqual(JSON.parse(getSetting('noot-colors', '{}')), { dark: { accent: '#112233' } });
  assert.equal(getSetting('noot-view:note-1', 'write'), 'preview');
  assert.equal(getSetting('noot-lock:note-1'), '1');
  assert.deepEqual([...local.keys()].sort(), ['noot-view:other-account-note', 'unrelated']);
});

test('without browser preferences nothing is imported', async () => {
  server.user = { theme: 'dark' };
  await loadPreferences();
  assert.deepEqual(calls.map((call) => call.path), ['/api/preferences']);
});

test('changes go to the server in order, only when the value changes, and never to localStorage', async () => {
  server = { user: { theme: 'dark' }, notes: { 'note-1': { locked: true } } };
  await loadPreferences();
  calls = [];
  setSetting('noot-theme', 'dark');
  setSetting('noot-theme', 'light');
  setSetting('noot-view:note-1', 'write');
  setSetting('noot-page-format:note-1', 'a4');
  removeSetting('noot-lock:note-1');
  setSetting('noot-colors', JSON.stringify({ light: { bg: '#ffffff' } }));
  await flushPreferences();
  assert.deepEqual(calls, [
    { method: 'PATCH', path: '/api/preferences', body: { theme: 'light' } },
    { method: 'PATCH', path: '/api/notes/note-1/preferences', body: { view: 'write' } },
    { method: 'PATCH', path: '/api/notes/note-1/preferences', body: { pageFormat: 'a4' } },
    { method: 'PATCH', path: '/api/notes/note-1/preferences', body: { locked: null } },
    { method: 'PATCH', path: '/api/preferences', body: { colors: { light: { bg: '#ffffff' } } } },
  ]);
  assert.equal(getSetting('noot-lock:note-1'), '');
  assert.equal(getSetting('noot-page-format:note-1', 'default'), 'a4');
  assert.equal(local.size, 0);
});

test('the text size is read as text and stored on the server as a number', async () => {
  server = { user: { textSize: 125 }, notes: {} };
  await loadPreferences();
  assert.equal(getSetting('noot-text-size', '112'), '125');
  calls = [];
  setSetting('noot-text-size', '140');
  await flushPreferences();
  assert.deepEqual(calls, [{ method: 'PATCH', path: '/api/preferences', body: { textSize: 140 } }]);
  assert.equal(getSetting('noot-text-size', '112'), '140');
});

test('spellcheck and autocorrect default on and save independently as booleans', async () => {
  await loadPreferences();
  assert.equal(getSetting('noot-spellcheck', 'true'), 'true');
  assert.equal(getSetting('noot-autocorrect', 'true'), 'true');
  calls = [];
  setSetting('noot-spellcheck', false);
  setSetting('noot-autocorrect', false);
  await flushPreferences();
  assert.deepEqual(calls, [
    { method: 'PATCH', path: '/api/preferences', body: { spellcheck: false } },
    { method: 'PATCH', path: '/api/preferences', body: { autocorrect: false } },
  ]);
  assert.equal(getSetting('noot-spellcheck', 'true'), 'false');
  assert.equal(getSetting('noot-autocorrect', 'true'), 'false');
});

test('first-use tour state is saved to the account', async () => {
  await loadPreferences();
  assert.equal(getSetting('noot-tour-seen', 'false'), 'false');
  calls = [];
  setSetting('noot-tour-seen', true);
  setSetting('noot-tour-sample-created', true);
  await flushPreferences();
  assert.deepEqual(calls, [
    { method: 'PATCH', path: '/api/preferences', body: { tourSeen: true } },
    { method: 'PATCH', path: '/api/preferences', body: { tourSampleCreated: true } },
  ]);
  assert.equal(getSetting('noot-tour-seen', 'false'), 'true');
  assert.equal(getSetting('noot-tour-sample-created', 'false'), 'true');
});

test('when preferences cannot be loaded the app uses defaults and does not overwrite stored values', async () => {
  failReads = true;
  local.set('noot-theme', 'dark');
  assert.equal(await loadPreferences(), false);
  assert.equal(getSetting('noot-theme', 'light'), 'light');
  setSetting('noot-theme', 'light');
  await flushPreferences();
  assert.deepEqual(calls.map((call) => call.method), ['GET']);
  assert.equal(local.get('noot-theme'), 'dark', 'browser values stay for the next successful load');
});
