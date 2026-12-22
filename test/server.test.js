import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.js';
import { openDatabase } from '../db.js';
import { createDbStore } from '../db-store.js';
import { createDbAttachments } from '../db-attachments.js';

let server;
let base;
let db;
let userId;
let clock;

// Deterministic, strictly increasing timestamps (as in store.test.js).
const fakeNow = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();

// A new database with one account, served without sign-in like the old file store.
function useDatabase(root) {
  db = openDatabase(join(root, 'noot.db'));
  userId = randomUUID();
  db.prepare('INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(userId, 'server@example.test', 'salt', 'hash');
}
const appFor = (attachmentOptions) => createApp({
  store: createDbStore(db, userId, { now: fakeNow }),
  attachments: createDbAttachments(db, userId, attachmentOptions),
});
// The stored notes, standing in for the bytes of notes.json.
const storedNotes = () => JSON.stringify(['notes', 'note_tags', 'note_revisions']
  .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
// Stored image names, standing in for a listing of the attachments folder.
const storedImages = () => db.prepare('SELECT name FROM attachments WHERE user_id = ? ORDER BY name').all(userId).map((row) => row.name);
const age = (name, ms) => db.prepare('UPDATE attachments SET created_at = ? WHERE user_id = ? AND name = ?').run(ms, userId, name);

// Each test gets its own empty store so tests can't affect each other.
beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-server-'));
  clock = 0;
  useDatabase(root);
  server = appFor();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

const request = (path, { method = 'GET', body, headers = {} } = {}) =>
  fetch(base + path, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
  });

test('full CRUD lifecycle over the API', async () => {
  let res = await request('/api/notes');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);

  res = await request('/api/notes', { method: 'POST', body: { title: 'First', body: 'hello' } });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.title, 'First');

  res = await request(`/api/notes/${created.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), created);

  res = await request(`/api/notes/${created.id}`, { method: 'PUT', body: { body: 'updated' } });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.title, 'First');
  assert.equal(updated.body, 'updated');

  res = await request('/api/notes');
  assert.deepEqual((await res.json()).map((n) => n.id), [created.id]);

  res = await request(`/api/notes/${created.id}`, { method: 'DELETE' });
  assert.equal(res.status, 204);

  // Deleting moves the note to the trash: it is still readable, just not listed.
  res = await request(`/api/notes/${created.id}`);
  assert.equal(res.status, 200);
  assert.equal(typeof (await res.json()).deletedAt, 'string');
  assert.deepEqual(await (await request('/api/notes')).json(), []);

  res = await request(`/api/notes/${created.id}/forever`, { method: 'DELETE' });
  assert.equal(res.status, 204);

  res = await request(`/api/notes/${created.id}`);
  assert.equal(res.status, 404);
});

test('POST with an empty body creates a blank note', async () => {
  const res = await request('/api/notes', { method: 'POST' });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).title, '');
});

test('unknown note ids return 404', async () => {
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const res = await request('/api/notes/missing', { method, body: method === 'PUT' ? {} : undefined });
    assert.equal(res.status, 404, method);
  }
});

test('malformed or invalid JSON returns 400', async () => {
  let res = await request('/api/notes', { method: 'POST', body: '{not json' });
  assert.equal(res.status, 400);

  res = await request('/api/notes', { method: 'POST', body: '[1,2]' });
  assert.equal(res.status, 400);

  res = await request('/api/notes', { method: 'POST', body: { title: 5 } });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /title/);
});

test('JSON requests enforce content type, size and local origin', async () => {
  let res = await fetch(base + '/api/notes', {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"title":"cross-site"}',
  });
  assert.equal(res.status, 415);
  res = await request('/api/notes', { method: 'POST', body: { body: 'x'.repeat(2 * 1024 * 1024) } });
  assert.equal(res.status, 413);
  res = await fetch(base + '/api/notes', { headers: { Origin: 'https://example.com' } });
  assert.equal(res.status, 403);
  assert.deepEqual(await (await request('/api/notes')).json(), []);
});

test('unsupported methods return 405', async () => {
  assert.equal((await request('/api/notes', { method: 'DELETE' })).status, 405);
  assert.equal((await request('/api/notes/x', { method: 'POST' })).status, 405);
});

test('serves the front end', async () => {
  let res = await request('/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  assert.ok(script, 'built React entry script is linked');
  res = await request(script);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
});

test('serves local KaTeX assets and keeps other package files private', async () => {
  let res = await request('/katex/katex.mjs');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  res = await request('/katex/katex.min.css');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /css/);
  res = await request('/katex/fonts/KaTeX_Main-Regular.woff2');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'font/woff2');
  assert.equal((await request('/katex/README.md')).status, 404);
});

test('API saves a note render type and validates its value', async () => {
  const note = await create({ renderType: 'latex', body: '$x^2$' });
  assert.equal(note.renderType, 'latex');
  assert.equal((await (await request(`/api/notes/${note.id}`)).json()).renderType, 'latex');
  const changed = await request(`/api/notes/${note.id}`, {
    method: 'PUT', body: { renderType: 'markdown' }, headers: { 'If-Match': `"${note.revision}"` },
  });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).renderType, 'markdown');
  assert.equal((await request('/api/notes', { method: 'POST', body: { renderType: 'html' } })).status, 400);
});

test('does not serve files outside dist/', async () => {
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/nope.html']) {
    assert.equal((await request(path)).status, 404, path);
  }
});

const create = async (body) => (await request('/api/notes', { method: 'POST', body })).json();
const titlesFor = async (path) => (await (await request(path)).json()).map((n) => n.title).sort();

test('notes carry normalised tags and pinned; list returns summaries with snippets', async () => {
  let res = await request('/api/notes', {
    method: 'POST',
    body: { title: 'T', body: 'Hello\n\n  world', tags: ['#Work', 'work', 'Big Idea'], pinned: true },
  });
  assert.equal(res.status, 201);
  const note = await res.json();
  assert.deepEqual(note.tags, ['work', 'big-idea']);
  assert.equal(note.pinned, true);

  res = await request('/api/notes');
  assert.deepEqual(await res.json(), [
    { id: note.id, title: 'T', tags: ['work', 'big-idea'], pinned: true, favorite: false,
      renderType: 'markdown', previewSource: 'Hello\n\n  world',
      snippet: 'Hello world', updatedAt: note.updatedAt },
  ]);

  const blank = await create();
  assert.deepEqual([blank.tags, blank.pinned], [[], false]);
});

test('GET /api/notes filters by q (all terms) and tag', async () => {
  await create({ title: 'Deploy checklist', body: 'Run migrations first', tags: ['ops'] });
  await create({ title: 'Groceries', body: 'milk, eggs', tags: ['home'] });
  await create({ title: 'Ops runbook', body: 'restart the deploy service', tags: ['work', 'ops'] });

  assert.deepEqual(await titlesFor('/api/notes?q=DEPLOY'), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(await titlesFor('/api/notes?q=deploy%20migrations'), ['Deploy checklist']);
  assert.deepEqual(await titlesFor('/api/notes?q=deploy+migrations'), ['Deploy checklist']);
  assert.deepEqual(await titlesFor('/api/notes?q=home'), ['Groceries']);
  assert.deepEqual(await titlesFor('/api/notes?tag=ops'), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(await titlesFor('/api/notes?tag=%23OPS'), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(await titlesFor('/api/notes?tag=ops&q=migrations'), ['Deploy checklist']);
  assert.deepEqual(await titlesFor('/api/notes?tag=home&q=deploy'), []);
  assert.equal((await titlesFor('/api/notes?q=&tag=')).length, 3);
});

test('GET /api/notes centres the snippet on the first body match', async () => {
  await create({ title: 't', body: `${'x'.repeat(100)} needle ${'y'.repeat(200)}` });
  const [summary] = await (await request('/api/notes?q=needle')).json();
  assert.equal(summary.snippet, `…${'x'.repeat(39)} needle ${'y'.repeat(93)}…`);
});

test('PUT with only pinned keeps updatedAt; pinned notes list first', async () => {
  const a = await create({ title: 'A' });
  await create({ title: 'B' });
  assert.deepEqual((await (await request('/api/notes')).json()).map((n) => n.title), ['B', 'A']);

  let res = await request(`/api/notes/${a.id}`, { method: 'PUT', body: { pinned: true } });
  assert.equal(res.status, 200);
  const pinned = await res.json();
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.updatedAt, a.updatedAt);
  assert.deepEqual((await (await request('/api/notes')).json()).map((n) => n.title), ['A', 'B']);

  res = await request(`/api/notes/${a.id}`, { method: 'PUT', body: { pinned: false, title: 'A2' } });
  assert.ok((await res.json()).updatedAt > a.updatedAt);
});

test('invalid tags or pinned return 400', async () => {
  const note = await create({ title: 'x' });
  for (const body of [{ tags: 'a' }, { tags: [1] }, { pinned: 'yes' }]) {
    for (const [method, path] of [['POST', '/api/notes'], ['PUT', `/api/notes/${note.id}`]]) {
      const res = await request(path, { method, body });
      assert.equal(res.status, 400, `${method} ${JSON.stringify(body)}`);
      assert.match((await res.json()).error, /tags|pinned/);
    }
  }
});

test('GET /api/tags returns counts sorted by count then name', async () => {
  assert.deepEqual(await (await request('/api/tags')).json(), []);
  await create({ tags: ['b', 'a'] });
  await create({ tags: ['a'] });
  await create({ tags: ['c'] });
  const res = await request('/api/tags');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ name: 'a', count: 2 }, { name: 'b', count: 1 }, { name: 'c', count: 1 }]);
});

test('GET /api/export returns every note as a dated attachment', async () => {
  const a = await create({ title: 'A', tags: ['x'], pinned: true });
  const res = await request('/api/export');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="noot-export-2026-01-01.json"');
  assert.deepEqual(await res.json(), { version: 2, exportedAt: '2026-01-01T00:00:02.000Z', notes: [a], attachments: [] });
});

test('POST /api/import creates and replaces notes, ignoring extra keys', async () => {
  const existing = await create({ title: 'Old', body: 'old' });
  let res = await request('/api/import', {
    method: 'POST',
    body: { version: 1, extra: true, notes: [{ id: existing.id, title: 'Replaced' }, { id: 'imported-1', title: 'New', tags: ['A'] }] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { imported: 2, created: 1, updated: 1 });

  res = await request(`/api/notes/${existing.id}`);
  assert.deepEqual([(await res.json()).title], ['Replaced']);
  res = await request('/api/notes/imported-1');
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).tags, ['a']);
});

test('export then import round-trips every note', async () => {
  await create({ title: 'A', body: 'aaa', tags: ['x', 'y'], pinned: true });
  await create({ title: 'B', body: 'bbb' });
  const exported = await (await request('/api/export')).json();
  for (const { id } of exported.notes) await request(`/api/notes/${id}/forever`, { method: 'DELETE' });

  const res = await request('/api/import', { method: 'POST', body: exported });
  assert.deepEqual(await res.json(), { imported: 2, created: 2, updated: 0 });
  assert.deepEqual((await (await request('/api/export')).json()).notes, exported.notes);
});

test('POST /api/import is atomic and rejects bad payloads with 400', async () => {
  const keep = await create({ title: 'Keep' });
  const before = storedNotes();

  let res = await request('/api/import', {
    method: 'POST',
    body: { notes: [{ title: 'ok' }, { id: keep.id, title: 'changed' }, { title: 5 }] },
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /\b2\b/);

  for (const body of [{}, { notes: 'x' }, { notes: {} }, { notes: [null] }, '[]', '{bad']) {
    res = await request('/api/import', { method: 'POST', body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok((await res.json()).error);
  }

  assert.equal(storedNotes(), before);
  assert.deepEqual(await titlesFor('/api/notes'), ['Keep']);
});

test('wrong methods on API routes return 405 with an Allow header', async () => {
  const cases = [['POST', '/api/tags', 'GET'], ['DELETE', '/api/export', 'GET'], ['GET', '/api/import', 'POST'], ['PUT', '/api/notes', 'GET, POST']];
  for (const [method, path, allow] of cases) {
    const res = await request(path, { method });
    assert.equal(res.status, 405, `${method} ${path}`);
    assert.equal(res.headers.get('allow'), allow, `${method} ${path}`);
    assert.ok((await res.json()).error);
  }
});

test('unknown /api paths return 404 JSON', async () => {
  for (const [method, path] of [['GET', '/api'], ['GET', '/api/'], ['GET', '/api/nope'], ['POST', '/api/nope'], ['GET', '/api/notes/a/b'], ['GET', '/api/tags/x'], ['GET', '/api/x.js']]) {
    const res = await request(path, { method });
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.match(res.headers.get('content-type'), /application\/json/, path);
    assert.ok((await res.json()).error, path);
  }
});

test('note ids in the path are URL-decoded', async () => {
  await request('/api/import', { method: 'POST', body: { notes: [{ id: 'my note/1', title: 'Odd id' }] } });
  let res = await request(`/api/notes/${encodeURIComponent('my note/1')}`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).title, 'Odd id');

  res = await request('/api/notes/%E0%A4%A');
  assert.equal(res.status, 404);
});

test('history can be listed and an earlier version restored through the API', async () => {
  const original = await create({ title: 'Draft', body: 'first', tags: ['ideas'] });
  let res = await request(`/api/notes/${original.id}/history`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);

  res = await request(`/api/notes/${original.id}`, {
    method: 'PUT', body: { title: 'Final', body: 'second', tags: ['work'] },
  });
  assert.equal(res.status, 200);
  const edited = await res.json();
  await request(`/api/notes/${original.id}`, { method: 'PUT', body: { pinned: true } });

  res = await request(`/api/notes/${original.id}/history`);
  assert.equal(res.status, 200);
  const history = await res.json();
  assert.equal(history.length, 1);
  assert.deepEqual({ ...history[0], id: undefined }, {
    id: undefined, createdAt: original.updatedAt, savedAt: edited.updatedAt, kept: false, name: '',
    title: 'Draft', body: 'first', renderType: 'markdown', tags: ['ideas'],
  });

  res = await request(`/api/notes/${original.id}/restore`, {
    method: 'POST', body: { revisionId: history[0].id },
  });
  assert.equal(res.status, 200);
  const restored = await res.json();
  assert.deepEqual([restored.title, restored.body, restored.tags, restored.pinned],
    ['Draft', 'first', ['ideas'], true]);
  assert.ok(restored.updatedAt > edited.updatedAt);
  assert.deepEqual((await (await request(`/api/notes/${original.id}/history`)).json()).map((entry) => entry.title),
    ['Final', 'Draft']);
});

test('history routes validate requests and report missing notes or revisions', async () => {
  const note = await create({ title: 'One' });
  assert.equal((await request('/api/notes/missing/history')).status, 404);
  assert.equal((await request(`/api/notes/${note.id}/history`, { method: 'POST' })).status, 405);
  assert.equal((await request(`/api/notes/${note.id}/restore`, { method: 'GET' })).status, 405);
  assert.equal((await request(`/api/notes/${note.id}/restore`, {
    method: 'POST', body: { revisionId: 'missing' },
  })).status, 404);
  const invalid = await request(`/api/notes/${note.id}/restore`, { method: 'POST', body: {} });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /revisionId/);
});

// ---------- Trash ----------

test('DELETE moves a note to the trash; recover and forever routes manage it', async () => {
  const note = await create({ title: 'Bin me', tags: ['x'] });
  assert.equal(note.deletedAt, null);
  let res = await request(`/api/notes/${note.id}`, { method: 'DELETE' });
  assert.equal(res.status, 204);

  assert.deepEqual(await (await request('/api/notes')).json(), []);
  assert.deepEqual(await (await request('/api/tags')).json(), []);
  const trash = await (await request('/api/notes?trash=1')).json();
  assert.deepEqual(trash.map((n) => [n.id, n.deletedAt]), [[note.id, '2026-01-01T00:00:02.000Z']]);
  res = await request(`/api/notes/${note.id}`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).deletedAt, '2026-01-01T00:00:02.000Z');

  res = await request(`/api/notes/${note.id}/recover`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ...note, revision: note.revision + 2 });
  assert.deepEqual((await (await request('/api/notes')).json()).map((n) => n.id), [note.id]);

  res = await request(`/api/notes/${note.id}/forever`, { method: 'DELETE' });
  assert.equal(res.status, 204);
  assert.equal((await request(`/api/notes/${note.id}`)).status, 404);
  assert.equal((await request(`/api/notes/${note.id}/forever`, { method: 'DELETE' })).status, 404);
  assert.equal((await request('/api/notes/missing/recover', { method: 'POST' })).status, 404);
  assert.equal((await request(`/api/notes/${note.id}/recover`, { method: 'GET' })).status, 405);
  assert.equal((await request(`/api/notes/${note.id}/forever`, { method: 'GET' })).status, 405);
});

test('DELETE /api/trash purges every trashed note and reports the count', async () => {
  const a = await create({ title: 'A' });
  const b = await create({ title: 'B' });
  const keep = await create({ title: 'Keep' });
  await request(`/api/notes/${a.id}`, { method: 'DELETE' });
  await request(`/api/notes/${b.id}`, { method: 'DELETE' });

  const res = await request('/api/trash', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { purged: 2 });
  assert.deepEqual(await (await request('/api/notes?trash=1')).json(), []);
  assert.deepEqual((await (await request('/api/notes')).json()).map((n) => n.id), [keep.id]);
  assert.equal((await request('/api/trash', { method: 'GET' })).status, 405);
});

// ---------- Conflict detection ----------

test('GET and PUT expose the note version as an ETag', async () => {
  const note = await create({ title: 'Versioned' });
  const res = await request(`/api/notes/${note.id}`);
  assert.equal(res.headers.get('etag'), `"${note.revision}"`);
  const put = await request(`/api/notes/${note.id}`, { method: 'PUT', body: { body: 'x' } });
  assert.equal(put.headers.get('etag'), `"${(await put.json()).revision}"`);
});

test('PUT with a stale If-Match returns 409 and the current note; a matching one succeeds', async () => {
  const note = await create({ title: 'Shared' });
  let res = await request(`/api/notes/${note.id}`, {
    method: 'PUT', body: { body: 'tab A' }, headers: { 'If-Match': `"${note.revision}"` },
  });
  assert.equal(res.status, 200);
  const mine = await res.json();

  res = await request(`/api/notes/${note.id}`, {
    method: 'PUT', body: { body: 'tab B' }, headers: { 'If-Match': `"${note.revision}"` },
  });
  assert.equal(res.status, 409);
  const conflict = await res.json();
  assert.match(conflict.error, /changed/i);
  assert.deepEqual(conflict.note, mine);
  assert.equal((await (await request(`/api/notes/${note.id}`)).json()).body, 'tab A');

  res = await request(`/api/notes/${note.id}`, {
    method: 'PUT', body: { body: 'tab B' }, headers: { 'If-Match': `"${mine.revision}"` },
  });
  assert.equal(res.status, 200);
  res = await request(`/api/notes/${note.id}`, { method: 'PUT', body: { body: 'no precondition' } });
  assert.equal(res.status, 200);
  res = await request('/api/notes/missing', {
    method: 'PUT', body: { body: 'x' }, headers: { 'If-Match': '"x"' },
  });
  assert.equal(res.status, 404);
});

// ---------- Tasks ----------

test('GET /api/tasks lists checklist items across notes', async () => {
  const note = await create({ title: 'Todo', body: '- [ ] a\n- [x] b' });
  await create({ title: 'Plain', body: 'none' });
  const res = await request('/api/tasks');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { noteId: note.id, noteTitle: 'Todo', index: 0, line: 0, checked: false, text: 'a' },
    { noteId: note.id, noteTitle: 'Todo', index: 1, line: 1, checked: true, text: 'b' },
  ]);
  assert.equal((await request('/api/tasks', { method: 'POST' })).status, 405);
});

// ---------- Wiki links ----------

test('titles, lookup and backlinks routes', async () => {
  const target = await create({ title: 'Target' });
  const linker = await create({ title: 'Linker', body: 'see [[target]]' });
  await create({ title: '' });

  assert.deepEqual(await (await request('/api/titles')).json(), [
    { id: linker.id, title: 'Linker' },
    { id: target.id, title: 'Target' },
  ]);

  let res = await request('/api/notes/lookup?title=' + encodeURIComponent('  TARGET '));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), target);
  assert.equal((await request('/api/notes/lookup?title=nope')).status, 404);
  assert.equal((await request('/api/notes/lookup')).status, 404);
  assert.equal((await request('/api/notes/lookup', { method: 'POST' })).status, 405);

  res = await request(`/api/notes/${target.id}/backlinks`);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).map((n) => n.id), [linker.id]);
  assert.equal((await request('/api/notes/missing/backlinks')).status, 404);
});

// ---------- Attachments ----------

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const upload = (body, type = 'image/png') =>
  fetch(base + '/api/attachments', { method: 'POST', headers: { 'Content-Type': type }, body });

test('POST /api/attachments stores an image and GET /attachments/<name> serves it', async () => {
  let res = await upload(PNG);
  assert.equal(res.status, 201);
  const saved = await res.json();
  assert.match(saved.name, /^[0-9a-f-]{36}\.png$/);
  assert.deepEqual(saved, { name: saved.name, url: '/attachments/' + saved.name, type: 'image/png', size: PNG.length });

  res = await fetch(base + saved.url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  assert.equal((await request(saved.url, { method: 'POST' })).status, 404);
});

test('backup restores referenced images into a fresh installation', async () => {
  const image = await (await upload(PNG)).json();
  const note = await create({ title: 'Photo', body: `![photo](${image.url})` });
  const backup = await (await request('/api/export')).json();
  assert.equal(backup.version, 2);
  assert.deepEqual(backup.attachments, [{ name: image.name, data: PNG.toString('base64') }]);

  await new Promise((resolve) => server.close(resolve));
  const freshRoot = await mkdtemp(join(tmpdir(), 'noot-restored-server-'));
  db.close();
  useDatabase(freshRoot);
  server = appFor();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const res = await request('/api/import', { method: 'POST', body: backup });
  assert.equal(res.status, 200);
  assert.equal((await (await request(`/api/notes/${note.id}`)).json()).body, note.body);
  assert.deepEqual(Buffer.from(await (await request(image.url)).arrayBuffer()), PNG);
});

test('failed note import removes newly restored images', async () => {
  const name = '0a1b2c3d-0000-4000-8000-000000000001.png';
  let res = await request('/api/import', {
    method: 'POST',
    body: { version: 2, notes: [{ body: `![missing](/attachments/${name})` }], attachments: [] },
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /missing attachment/i);
  res = await request('/api/import', {
    method: 'POST',
    body: { version: 2, notes: [{ title: 5 }], attachments: [{ name, data: PNG.toString('base64') }] },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(storedImages(), []);
});

test('attachment uploads are validated: type by magic bytes, size by limit', async () => {
  let res = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml');
  assert.equal(res.status, 415);
  assert.match((await res.json()).error, /PNG, JPEG, GIF/);
  assert.equal((await upload(Buffer.from('not really'), 'image/png')).status, 415);
  assert.equal((await upload(Buffer.alloc(0))).status, 415);
  assert.equal((await request('/api/attachments', { method: 'GET' })).status, 405);

  await new Promise((resolve) => server.close(resolve));
  server = appFor({ maxBytes: 64 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  res = await upload(Buffer.concat([PNG, Buffer.alloc(100)]));
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /too large/i);
  assert.equal((await upload(PNG)).status, 201);
  assert.equal(storedImages().length, 1, 'rejected uploads store nothing');
});

test('GET /attachments rejects traversal and unknown names', async () => {
  const paths = [
    '/attachments/..%2Fserver.js', '/attachments/x.png', '/attachments/0a1b2c3d-0000-4000-8000-000000000000.png',
    '/attachments/', '/attachments', '/attachments/%2e%2e/server.js',
  ];
  for (const path of paths) assert.equal((await request(path)).status, 404, path);
});

test('purging notes sweeps attachments nobody references any more', async () => {
  const keep = await (await upload(PNG)).json();
  const drop = await (await upload(PNG)).json();
  const fresh = await (await upload(PNG)).json();
  const keeper = await create({ title: 'Keeper', body: `![k](${keep.url})` });
  const dropper = await create({ title: 'Dropper', body: `![d](${drop.url})` });
  const old = Date.now() - 2 * 60 * 60 * 1000;
  for (const { name } of [keep, drop]) age(name, old);

  await request(`/api/notes/${dropper.id}`, { method: 'DELETE' });
  assert.deepEqual(storedImages(), [keep.name, drop.name, fresh.name].sort(),
    'a trashed note still references its images');
  assert.equal((await request(`/api/notes/${dropper.id}/forever`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(storedImages(), [keep.name, fresh.name].sort());

  await request(`/api/notes/${keeper.id}`, { method: 'DELETE' });
  age(fresh.name, old);
  assert.deepEqual(await (await request('/api/trash', { method: 'DELETE' })).json(), { purged: 1 });
  assert.deepEqual(storedImages(), []);
});
