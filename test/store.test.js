import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createStore as createJsonStore, ConflictError, ValidationError } from '../store.js';
import { openDatabase } from '../db.js';
import { createDbStore } from '../db-store.js';

// db-store.test.js imports this file with the SQLite backend selected, so every
// assertion here runs against both stores. Each JSON path maps to its own
// database and account; reopening a path opens a new connection to it. Tests
// that read or write notes.json itself are skipped for SQLite.
const sqlite = globalThis.NOOT_STORE_BACKEND === 'sqlite';
const jsonOnly = { skip: sqlite && 'reads or writes notes.json directly' };
const accounts = new Map();
function createStore(path, options) {
  if (!sqlite) return createJsonStore(path, options);
  mkdirSync(dirname(path), { recursive: true });
  const db = openDatabase(`${path}.sqlite`);
  if (!accounts.has(path)) {
    const id = randomUUID();
    db.prepare('INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(id, `${id}@example.test`, 'salt', 'hash');
    accounts.set(path, id);
  }
  return createDbStore(db, accounts.get(path), options);
}

let file;
let clock;

// Deterministic, strictly increasing timestamps so ordering tests aren't flaky.
const fakeNow = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();

beforeEach(async () => {
  file = join(await mkdtemp(join(tmpdir(), 'noot-store-')), 'data', 'notes.json');
  clock = 0;
});

test('list is empty when no data file exists', async () => {
  const store = createStore(file);
  assert.deepEqual(await store.list(), []);
});

test('create returns a note with id and timestamps', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'Shopping', body: 'milk' });

  assert.equal(typeof note.id, 'string');
  assert.equal(note.title, 'Shopping');
  assert.equal(note.body, 'milk');
  assert.equal(note.createdAt, '2026-01-01T00:00:01.000Z');
  assert.equal(note.updatedAt, note.createdAt);
});

test('create defaults missing fields to empty strings', async () => {
  const store = createStore(file);
  const note = await store.create({});
  assert.equal(note.title, '');
  assert.equal(note.body, '');
});

test('create rejects non-string fields', async () => {
  const store = createStore(file);
  await assert.rejects(store.create({ title: 42 }), ValidationError);
  await assert.rejects(store.create({ body: ['x'] }), ValidationError);
});

test('render type persists through edits, history, restore and backup import', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ renderType: 'latex', body: '$x^2$' });
  assert.equal(note.renderType, 'latex');
  await assert.rejects(store.update(note.id, { renderType: 'html' }), ValidationError);
  const changed = await store.update(note.id, { renderType: 'markdown' });
  assert.equal(changed.renderType, 'markdown');
  const [prior] = await store.history(note.id);
  assert.equal(prior.renderType, 'latex');
  assert.equal((await store.restore(note.id, prior.id)).renderType, 'latex');
  const backup = await store.exportAll();
  const destination = createStore(join(await mkdtemp(join(tmpdir(), 'noot-render-type-')), 'notes.json'));
  await destination.importNotes(backup.notes);
  assert.equal((await destination.get(note.id)).renderType, 'latex');
});

test('LaTeX prose is not interpreted as Markdown tasks or wiki links', async () => {
  const store = createStore(file);
  const target = await store.create({ title: 'Target' });
  await store.create({ renderType: 'latex', body: '- [ ] text about [[Target]]' });
  assert.deepEqual(await store.tasks(), []);
  assert.deepEqual(await store.backlinks(target.id), []);
});

test('notes persist across store instances', async () => {
  const note = await createStore(file).create({ title: 'Keep me' });
  const reopened = createStore(file);
  assert.deepEqual(await reopened.get(note.id), note);
});

test('get returns null for an unknown id', async () => {
  assert.equal(await createStore(file).get('nope'), null);
});

test('list returns summaries, most recently updated first', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'A', body: 'aaa' });
  const b = await store.create({ title: 'B', body: 'bbb' });
  await store.update(a.id, { body: 'edited' });

  const list = await store.list();
  assert.deepEqual(list.map((n) => n.title), ['A', 'B']);
  assert.deepEqual(Object.keys(list[0]).sort(), ['favorite', 'id', 'pinned', 'previewSource', 'renderType', 'snippet', 'tags', 'title', 'updatedAt']);
  assert.equal(list[1].id, b.id);
});

test('update changes only the given fields and bumps updatedAt', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'Old', body: 'body' });
  const updated = await store.update(note.id, { title: 'New' });

  assert.equal(updated.title, 'New');
  assert.equal(updated.body, 'body');
  assert.equal(updated.createdAt, note.createdAt);
  assert.ok(updated.updatedAt > note.updatedAt);
  assert.deepEqual(await store.get(note.id), updated);
});

test('update returns null for an unknown id', async () => {
  assert.equal(await createStore(file).update('nope', { title: 'x' }), null);
});

test('update rejects non-string fields', async () => {
  const store = createStore(file);
  const note = await store.create({ title: 'x' });
  await assert.rejects(store.update(note.id, { title: null }), ValidationError);
});

test('remove trashes a note and reports whether it existed', async () => {
  const store = createStore(file);
  const note = await store.create({ title: 'Bye' });

  assert.equal(await store.remove(note.id), true);
  assert.equal(typeof (await store.get(note.id)).deletedAt, 'string');
  assert.equal(await store.remove(note.id), true, 'trashing twice is a no-op');
  assert.equal(await store.remove('missing'), false);
  assert.deepEqual(await createStore(file).list(), []);
});

test('returned notes cannot mutate stored state', async () => {
  const store = createStore(file);
  const note = await store.create({ title: 'Safe' });
  note.title = 'Hacked';
  (await store.get(note.id)).title = 'Hacked';
  assert.equal((await store.get(note.id)).title, 'Safe');
});

test('concurrent creates are all persisted', async () => {
  const store = createStore(file);
  await Promise.all(Array.from({ length: 10 }, (_, i) => store.create({ title: `n${i}` })));
  assert.equal((await createStore(file).list()).length, 10);
});

// --- tags & pinned ---

test('create defaults tags to [] and pinned to false', async () => {
  const note = await createStore(file).create({});
  assert.deepEqual(note.tags, []);
  assert.equal(note.pinned, false);
});

test('create normalises tags: trim, strip #, lowercase, hyphenate, drop empties, dedupe', async () => {
  const store = createStore(file);
  const note = await store.create({
    tags: ['  #Work ', 'work', 'Side   Project', '', '  ', '##', 'TODO', '#todo', '# spaced'],
    pinned: true,
  });
  assert.deepEqual(note.tags, ['work', 'side-project', 'todo', 'spaced']);
  assert.equal(note.pinned, true);
  assert.deepEqual(await store.get(note.id), note);
});

test('create and update reject invalid tags and pinned values', async () => {
  const store = createStore(file);
  for (const tags of ['work', [1], ['a', null], {}, null]) {
    await assert.rejects(store.create({ tags }), (err) => err instanceof ValidationError && /tags/.test(err.message));
  }
  for (const pinned of ['true', 1, null]) {
    await assert.rejects(store.create({ pinned }), (err) => err instanceof ValidationError && /pinned/.test(err.message));
  }
  const note = await store.create({ title: 'x' });
  await assert.rejects(store.update(note.id, { tags: 'a,b' }), ValidationError);
  await assert.rejects(store.update(note.id, { pinned: 'yes' }), ValidationError);
  assert.deepEqual(await store.get(note.id), note);
});

test('update normalises tags', async () => {
  const store = createStore(file);
  const note = await store.create({ tags: ['old'] });
  const updated = await store.update(note.id, { tags: ['#New', 'new', 'Two Words'] });
  assert.deepEqual(updated.tags, ['new', 'two-words']);
});

test('a pin-only update does not bump updatedAt; any other field does', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'x' });

  const pinned = await store.update(note.id, { pinned: true });
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.updatedAt, note.updatedAt);

  const edited = await store.update(note.id, { pinned: false, title: 'y' });
  assert.equal(edited.pinned, false);
  assert.ok(edited.updatedAt > note.updatedAt);
});

test('legacy notes without tags/pinned load with defaults', jsonOnly, async () => {
  await mkdir(dirname(file), { recursive: true });
  const stamp = '2025-01-01T00:00:00.000Z';
  await writeFile(file, JSON.stringify([
    { id: 'old', title: 'Legacy', body: 'from v1', createdAt: stamp, updatedAt: stamp },
    { id: 'messy', title: 'Hand edited', body: '', tags: ['#Work', 7, 'work'], pinned: 'yes', createdAt: stamp, updatedAt: stamp },
  ]));
  const store = createStore(file);

  assert.deepEqual(await store.get('old'), {
    id: 'old', title: 'Legacy', body: 'from v1', renderType: 'markdown', tags: [], pinned: false, favorite: false,
    createdAt: stamp, updatedAt: stamp, revision: 1, deletedAt: null, archivedAt: null,
  });
  const messy = await store.get('messy');
  assert.deepEqual(messy.tags, ['work']);
  assert.equal(messy.pinned, false);
  assert.deepEqual((await store.list()).map((n) => [n.tags, n.pinned]), [[[], false], [['work'], false]]);
});

test('list puts pinned notes first, then most recently updated', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B' });
  await store.create({ title: 'C' });

  await store.update(a.id, { pinned: true });
  assert.deepEqual((await store.list()).map((n) => n.title), ['A', 'C', 'B']);

  await store.update(b.id, { body: 'touched' });
  assert.deepEqual((await store.list()).map((n) => n.title), ['A', 'B', 'C']);
});

// --- search ---

async function seedSearch(store) {
  await store.create({ title: 'Deploy checklist', body: 'Run migrations first', tags: ['ops'] });
  await store.create({ title: 'Groceries', body: 'milk, eggs', tags: ['home'] });
  await store.create({ title: 'Ops runbook', body: 'restart the DEPLOY service', tags: ['work', 'ops'] });
}

const titles = (list) => list.map((n) => n.title).sort();

test('list q matches every term case-insensitively across title, body and tags', async () => {
  const store = createStore(file, { now: fakeNow });
  await seedSearch(store);

  assert.deepEqual(titles(await store.list({ q: 'deploy' })), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(titles(await store.list({ q: '  DEPLOY   migrations ' })), ['Deploy checklist']);
  assert.deepEqual(titles(await store.list({ q: 'home' })), ['Groceries']);
  assert.deepEqual(titles(await store.list({ q: 'work restart' })), ['Ops runbook']);
  assert.deepEqual(await store.list({ q: 'deploy home' }), []);
  assert.equal((await store.list({ q: '   ' })).length, 3);
  assert.equal((await store.list({})).length, 3);
});

test('list q does not match across field boundaries', async () => {
  const store = createStore(file);
  await store.create({ title: 'foo', body: 'bar', tags: ['baz'] });
  assert.deepEqual(await store.list({ q: 'foobar' }), []);
  assert.deepEqual(await store.list({ q: 'barbaz' }), []);
});

test('list tag filters on an exact normalised tag and combines with q', async () => {
  const store = createStore(file, { now: fakeNow });
  await seedSearch(store);

  assert.deepEqual(titles(await store.list({ tag: 'ops' })), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(titles(await store.list({ tag: ' #OPS ' })), ['Deploy checklist', 'Ops runbook']);
  assert.deepEqual(await store.list({ tag: 'op' }), []);
  assert.deepEqual(titles(await store.list({ tag: 'ops', q: 'migrations' })), ['Deploy checklist']);
  assert.deepEqual(await store.list({ tag: 'work', q: 'migrations' }), []);
  assert.equal((await store.list({ tag: '' })).length, 3);
});

// --- snippets ---

// Uses a fresh file per call so several snippets can be checked in one test.
async function snippetFor(body, q, title = 't') {
  const store = createStore(join(await mkdtemp(join(tmpdir(), 'noot-snippet-')), 'notes.json'));
  await store.create({ title, body });
  const [summary] = await store.list({ q });
  return summary.snippet;
}

test('snippet collapses whitespace and is not truncated when short', async () => {
  assert.equal(await snippetFor('  one\n\n  two\tthree  '), 'one two three');
  assert.equal(await snippetFor('short body', 'short'), 'short body');
  assert.equal(await snippetFor(''), '');
});

test('snippet of a long body without q is the first 140 chars plus an ellipsis', async () => {
  assert.equal(await snippetFor('a'.repeat(200)), `${'a'.repeat(140)}…`);
});

test('snippet window starts ~40 chars before the first body match', async () => {
  const body = `${'x'.repeat(100)} needle ${'y'.repeat(200)}`;
  assert.equal(await snippetFor(body, 'NEEDLE'), `…${'x'.repeat(39)} needle ${'y'.repeat(93)}…`);
});

test('snippet uses the earliest match of any term', async () => {
  const body = `${'x'.repeat(100)} alpha ${'x'.repeat(100)} zeta ${'y'.repeat(100)}`;
  const snippet = await snippetFor(body, 'zeta alpha');
  assert.ok(snippet.startsWith(`…${'x'.repeat(39)} alpha `), snippet);
  assert.ok(snippet.endsWith('…'));
});

test('snippet window stays full near the end of the body', async () => {
  const body = `${'x'.repeat(300)} needle`;
  assert.equal(await snippetFor(body, 'needle'), `…${'x'.repeat(133)} needle`);
});

test('snippet starts at the beginning when q only matches the title', async () => {
  assert.equal(await snippetFor('b'.repeat(200), 'needle', 'needle'), `${'b'.repeat(140)}…`);
});

test('snippet never splits a surrogate pair', async () => {
  const emoji = '\u{1F600}';
  assert.ok((await snippetFor(`a${emoji.repeat(100)}`)).isWellFormed());
  assert.ok((await snippetFor(`a${emoji.repeat(60)} needle ${emoji.repeat(100)}`, 'needle')).isWellFormed());
});

// --- tags() ---

test('tags counts every tag, sorted by count desc then name asc', async () => {
  const store = createStore(file);
  assert.deepEqual(await store.tags(), []);
  for (const tags of [['beta', 'alpha'], ['alpha'], ['gamma', 'beta'], ['alpha'], ['delta'], []]) {
    await store.create({ tags });
  }
  assert.deepEqual(await store.tags(), [
    { name: 'alpha', count: 3 },
    { name: 'beta', count: 2 },
    { name: 'delta', count: 1 },
    { name: 'gamma', count: 1 },
  ]);
});

// --- export / import ---

test('exportAll returns a versioned envelope of full notes', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'A', tags: ['x'] });
  const b = await store.create({ title: 'B', pinned: true });

  const data = await store.exportAll();
  assert.deepEqual(data, { version: 1, exportedAt: '2026-01-01T00:00:03.000Z', notes: [a, b] });

  data.notes[0].title = 'Hacked';
  data.notes[0].tags.push('hacked');
  assert.deepEqual(await store.get(a.id), a);
});

test('importNotes creates, replaces and assigns ids', async () => {
  const store = createStore(file, { now: fakeNow });
  const existing = await store.create({ title: 'Old', body: 'old body', tags: ['x'], pinned: true });
  const t1 = '2020-01-01T00:00:00.000Z';
  const t2 = '2020-02-01T00:00:00.000Z';

  const result = await store.importNotes([
    { id: existing.id, title: 'Replaced' },
    { id: 'custom-id', title: 'Custom', body: 'b', tags: ['#New Tag'], pinned: true, createdAt: t1, updatedAt: t2 },
    { title: 'No id' },
    { id: '', title: 'Empty id' },
    { id: 42, title: 'Numeric id' },
  ]);
  assert.deepEqual(result, { imported: 5, created: 4, updated: 1 });

  const now = '2026-01-01T00:00:02.000Z';
  assert.deepEqual(await store.get(existing.id), {
    id: existing.id, title: 'Replaced', body: '', renderType: 'markdown', tags: [], pinned: false, favorite: false,
    createdAt: now, updatedAt: now, revision: 2, deletedAt: null, archivedAt: null,
  });
  assert.deepEqual(await store.get('custom-id'), {
    id: 'custom-id', title: 'Custom', body: 'b', renderType: 'markdown', tags: ['new-tag'], pinned: true, favorite: false,
    createdAt: t1, updatedAt: t2, revision: 1, deletedAt: null, archivedAt: null,
  });

  const list = await store.list();
  assert.equal(list.length, 5);
  for (const title of ['No id', 'Empty id', 'Numeric id']) {
    const { id } = list.find((n) => n.title === title);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, title);
  }
  assert.deepEqual(await createStore(file).get('custom-id'), await store.get('custom-id'));
});

test('importNotes keeps parseable timestamps and replaces the rest with now', async () => {
  const store = createStore(file, { now: fakeNow });
  await store.importNotes([
    { id: 'a', createdAt: 'not a date', updatedAt: 123 },
    { id: 'b', createdAt: '2024-05-06', updatedAt: '' },
  ]);
  const now = '2026-01-01T00:00:01.000Z';
  const a = await store.get('a');
  assert.deepEqual([a.createdAt, a.updatedAt], [now, now]);
  const b = await store.get('b');
  assert.deepEqual([b.createdAt, b.updatedAt], ['2024-05-06', now]);
});

test('importNotes treats a repeated id within one import as an update', async () => {
  const store = createStore(file);
  const result = await store.importNotes([{ id: 'dup', title: 'first' }, { id: 'dup', title: 'second' }]);
  assert.deepEqual(result, { imported: 2, created: 1, updated: 1 });
  assert.deepEqual((await store.list()).map((n) => n.title), ['second']);
});

test('importNotes is atomic: one invalid note means nothing is written', jsonOnly, async () => {
  const store = createStore(file);
  const keep = await store.create({ title: 'Keep' });
  const before = await readFile(file, 'utf8');

  const invalid = [
    [{ title: 'ok' }, { id: keep.id, title: 'changed' }, { title: 5 }],
    [{ title: 'ok' }, { id: keep.id, title: 'changed' }, { tags: 'x' }],
    [{ title: 'ok' }, { id: keep.id, title: 'changed' }, { pinned: 'no' }],
  ];
  for (const notes of invalid) {
    await assert.rejects(store.importNotes(notes), (err) => err instanceof ValidationError && /\b2\b/.test(err.message));
  }
  for (const entry of [null, 'note', [], 7]) {
    await assert.rejects(store.importNotes([entry]), (err) => err instanceof ValidationError && /\b0\b/.test(err.message));
  }

  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual(await store.list(), await createStore(file).list());
  assert.deepEqual(await store.get(keep.id), keep);
});

test('importNotes rejects a non-array', async () => {
  const store = createStore(file);
  for (const notes of [undefined, null, {}, 'notes']) {
    await assert.rejects(store.importNotes(notes), ValidationError);
  }
});

test('imported input objects are copied, not stored by reference', async () => {
  const store = createStore(file);
  const input = { id: 'n1', title: 'T', tags: ['a'] };
  await store.importNotes([input]);
  input.title = 'Hacked';
  input.tags.push('hacked');
  const stored = await store.get('n1');
  assert.equal(stored.title, 'T');
  assert.deepEqual(stored.tags, ['a']);
});

test('returned tags arrays cannot mutate stored state', async () => {
  const store = createStore(file);
  const tags = ['a'];
  const note = await store.create({ tags });
  tags.push('input');
  note.tags.push('created');
  (await store.get(note.id)).tags.push('got');
  (await store.update(note.id, { title: 'x' })).tags.push('updated');
  (await store.list())[0].tags.push('listed');
  assert.deepEqual((await store.get(note.id)).tags, ['a']);
});

// --- local version history ---

test('content edits record prior versions; pins and unchanged content do not', async () => {
  const store = createStore(file, { now: fakeNow });
  const original = await store.create({ title: 'Draft', body: 'First', tags: ['ideas'] });
  assert.deepEqual(await store.history(original.id), []);

  await store.update(original.id, { pinned: true });
  await store.update(original.id, { tags: ['#IDEAS'] });
  assert.deepEqual(await store.history(original.id), []);

  const renamed = await store.update(original.id, { title: 'Plan' });
  let history = await store.history(original.id);
  assert.equal(history.length, 1);
  assert.match(history[0].id, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...history[0], id: undefined }, {
    id: undefined, createdAt: original.updatedAt, savedAt: renamed.updatedAt, kept: false,
    name: '', title: 'Draft', body: 'First', renderType: 'markdown', tags: ['ideas'],
  });

  await store.update(original.id, { body: 'Second' });
  history = await store.history(original.id);
  assert.deepEqual(history.map((entry) => entry.title), ['Plan', 'Draft']);
  assert.equal(history[0].createdAt, renamed.updatedAt);
  history[0].tags.push('mutated');
  assert.deepEqual((await store.history(original.id))[0].tags, ['ideas']);
  assert.deepEqual(await createStore(file, { now: fakeNow }).history(original.id), await store.history(original.id));
  assert.equal(await store.history('missing'), null);
});

test('restoring a version keeps the pin and records the replaced content', async () => {
  const store = createStore(file, { now: fakeNow });
  const original = await store.create({ title: 'Original', body: 'one', tags: ['alpha'] });
  await store.update(original.id, { title: 'Revised', body: 'two', tags: ['beta'] });
  await store.update(original.id, { pinned: true });

  const [prior] = await store.history(original.id);
  const restored = await store.restore(original.id, prior.id);
  assert.deepEqual([restored.title, restored.body, restored.tags, restored.pinned],
    ['Original', 'one', ['alpha'], true]);
  assert.ok(restored.updatedAt > original.updatedAt);
  assert.deepEqual((await store.history(original.id)).map((entry) => entry.title), ['Revised', 'Original']);
  assert.equal(await store.restore(original.id, 'missing'), null);
  await assert.rejects(store.restore(original.id, ''), ValidationError);
});

test('history is bounded to thirty versions and survives backup import', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'v0' });
  for (let i = 1; i <= 35; i++) await store.update(note.id, { title: `v${i}` });
  const history = await store.history(note.id);
  assert.equal(history.length, 30);
  assert.deepEqual([history[0].title, history.at(-1).title], ['v34', 'v5']);

  const backup = await store.exportAll();
  assert.deepEqual(backup.notes[0].history, [...history].reverse());
  const restoredFile = join(await mkdtemp(join(tmpdir(), 'noot-history-')), 'notes.json');
  const restoredStore = createStore(restoredFile);
  await restoredStore.importNotes(backup.notes);
  assert.deepEqual(await restoredStore.history(note.id), history);
});

test('invalid imported history rejects the whole import', jsonOnly, async () => {
  const store = createStore(file);
  const note = await store.create({ title: 'Keep' });
  const before = await readFile(file, 'utf8');
  await assert.rejects(store.importNotes([
    { title: 'New' },
    { id: note.id, title: 'Replaced', history: [{ id: 'bad' }] },
  ]), (err) => err instanceof ValidationError && /notes\[1\].*history/.test(err.message));
  assert.equal(await readFile(file, 'utf8'), before);
});

// ---------- Trash ----------

test('remove moves a note to the trash: hidden from list and tags, still readable', async () => {
  const store = createStore(file, { now: fakeNow });
  const keep = await store.create({ title: 'Keep', tags: ['shared'] });
  const gone = await store.create({ title: 'Gone', tags: ['shared', 'only-here'] });
  assert.equal(gone.deletedAt, null);

  assert.equal(await store.remove(gone.id), true);
  assert.deepEqual((await store.list()).map((n) => n.id), [keep.id]);
  assert.deepEqual(await store.tags(), [{ name: 'shared', count: 1 }]);
  assert.deepEqual(await store.get(gone.id), { ...gone, revision: gone.revision + 1, deletedAt: '2026-01-01T00:00:03.000Z' });
  assert.equal(await store.remove('missing'), false);
  assert.deepEqual((await createStore(file).list()).map((n) => n.id), [keep.id]);
});

test('list({ trash: true }) returns only trashed notes, most recently deleted first', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'A', pinned: true });
  const b = await store.create({ title: 'B' });
  await store.create({ title: 'Live' });
  await store.remove(a.id);
  await store.remove(b.id);

  const trash = await store.list({ trash: true });
  assert.deepEqual(trash.map((n) => [n.title, n.deletedAt]), [
    ['B', '2026-01-01T00:00:05.000Z'],
    ['A', '2026-01-01T00:00:04.000Z'],
  ]);
  assert.deepEqual((await store.list({ q: 'a', trash: true })).map((n) => n.title), ['A']);
  assert.ok(!('deletedAt' in (await store.list())[0]), 'live summaries do not carry deletedAt');
});

test('recover brings a trashed note back unchanged; purge and emptyTrash delete for good', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'A', body: 'body', tags: ['t'], pinned: true });
  const b = await store.create({ title: 'B' });
  await store.remove(a.id);
  await store.remove(b.id);

  assert.deepEqual(await store.recover(a.id), { ...a, revision: a.revision + 2 });
  assert.deepEqual((await store.list()).map((n) => n.id), [a.id]);
  assert.deepEqual(await store.recover(a.id), { ...a, revision: a.revision + 2 }, 'recovering a live note is a no-op');
  assert.equal(await store.recover('missing'), null);

  assert.equal(await store.purge(b.id), true);
  assert.equal(await store.get(b.id), null);
  assert.equal(await store.purge(b.id), false);

  const c = await store.create({ title: 'C' });
  const d = await store.create({ title: 'D' });
  await store.remove(c.id);
  await store.remove(d.id);
  assert.deepEqual(await store.emptyTrash(), { purged: 2 });
  assert.deepEqual(await store.list({ trash: true }), []);
  assert.deepEqual((await createStore(file).list()).map((n) => n.id), [a.id]);
});

test('trashed notes are purged automatically after thirty days', jsonOnly, async () => {
  const store = createStore(file, { now: fakeNow });
  const old = await store.create({ title: 'Old' });
  const fresh = await store.create({ title: 'Fresh' });
  await store.remove(old.id);
  clock += 31 * 24 * 60 * 60;
  await store.remove(fresh.id);

  const reopened = createStore(file, { now: fakeNow });
  assert.deepEqual((await reopened.list({ trash: true })).map((n) => n.title), ['Fresh']);
  assert.equal(await reopened.get(old.id), null);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).map((n) => n.title), ['Fresh']);
});

test('export and import round-trip the trash', async () => {
  const store = createStore(file, { now: fakeNow });
  const live = await store.create({ title: 'Live' });
  const binned = await store.create({ title: 'Binned' });
  await store.remove(binned.id);
  const backup = await store.exportAll();
  assert.deepEqual(backup.notes.map((n) => [n.title, n.deletedAt]), [
    ['Live', null],
    ['Binned', '2026-01-01T00:00:03.000Z'],
  ]);

  const other = createStore(join(dirname(file), 'other.json'), { now: fakeNow });
  await other.importNotes(backup.notes);
  assert.deepEqual((await other.list()).map((n) => n.id), [live.id]);
  assert.equal((await other.get(binned.id)).deletedAt, '2026-01-01T00:00:03.000Z');

  await assert.rejects(
    other.importNotes([{ title: 'Bad', deletedAt: 'not a date' }]),
    (err) => err instanceof ValidationError && /notes\[0\].*deletedAt/.test(err.message),
  );
  await assert.rejects(other.importNotes([{ title: 'Bad', deletedAt: 5 }]), ValidationError);

  await other.importNotes([{ id: binned.id, title: 'Binned', deletedAt: null }]);
  assert.equal((await other.get(binned.id)).deletedAt, null, 'null means live, same as absent');
});

// ---------- Conflict detection ----------

test('update with a matching revision succeeds; a stale one throws ConflictError', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'Shared' });

  const mine = await store.update(note.id, { body: 'tab A' }, { ifRevision: String(note.revision) });
  assert.equal(mine.body, 'tab A');

  await assert.rejects(
    store.update(note.id, { body: 'tab B' }, { ifRevision: String(note.revision) }),
    (err) => err instanceof ConflictError && err.note.body === 'tab A' && err.note.revision === mine.revision,
  );
  assert.equal((await store.get(note.id)).body, 'tab A', 'a conflicting update writes nothing');

  assert.equal((await store.update(note.id, { body: 'forced' })).body, 'forced', 'no precondition: last writer wins');
  assert.equal(await store.update('missing', { body: 'x' }, { ifRevision: 'anything' }), null);
});

test('revision detects a stale edit even when timestamps are identical', async () => {
  const stamp = '2026-01-01T00:00:00.000Z';
  const store = createStore(file, { now: () => stamp });
  const first = await store.create({ body: 'first' });
  const second = await store.update(first.id, { body: 'second' }, { ifRevision: String(first.revision) });
  assert.equal(second.updatedAt, first.updatedAt);
  assert.equal(second.revision, first.revision + 1);
  await assert.rejects(
    store.update(first.id, { body: 'stale' }, { ifRevision: String(first.revision) }),
    ConflictError,
  );
  assert.equal((await store.get(first.id)).body, 'second');
});

test('import replacing a note advances its revision', async () => {
  const store = createStore(file);
  const original = await store.create({ title: 'Current' });
  await store.importNotes([{ id: original.id, title: 'Restored', revision: original.revision }]);
  const imported = await store.get(original.id);
  assert.equal(imported.revision, original.revision + 1);
  await assert.rejects(
    store.update(original.id, { title: 'Stale' }, { ifRevision: String(original.revision) }),
    ConflictError,
  );
});

test('a pin change bumps the revision without changing updatedAt', async () => {
  const store = createStore(file, { now: fakeNow });
  const note = await store.create({ title: 'Pin me' });
  const pinned = await store.update(note.id, { pinned: true });
  assert.equal(pinned.updatedAt, note.updatedAt);
  await assert.rejects(store.update(note.id, { body: 'edited' }, { ifRevision: String(note.revision) }), ConflictError);
  const saved = await store.update(note.id, { body: 'edited' }, { ifRevision: String(pinned.revision) });
  assert.deepEqual([saved.body, saved.pinned], ['edited', true]);
});

// ---------- Tasks ----------

test('tasks aggregates checklist items across live notes in list order', async () => {
  const store = createStore(file, { now: fakeNow });
  const older = await store.create({ title: 'Older', body: '- [ ] one\n- [x] two' });
  const pinned = await store.create({ title: 'Pinned', body: 'intro\n\n- [ ] three', pinned: true });
  await store.create({ title: 'No tasks', body: 'nothing to do' });
  const binned = await store.create({ title: 'Binned', body: '- [ ] hidden' });
  await store.remove(binned.id);

  assert.deepEqual(await store.tasks(), [
    { noteId: pinned.id, noteTitle: 'Pinned', index: 0, line: 2, checked: false, text: 'three' },
    { noteId: older.id, noteTitle: 'Older', index: 0, line: 0, checked: false, text: 'one' },
    { noteId: older.id, noteTitle: 'Older', index: 1, line: 1, checked: true, text: 'two' },
  ]);
  assert.deepEqual(await createStore(join(dirname(file), 'empty.json')).tasks(), []);
});

// ---------- Wiki links ----------

test('titles lists titled live notes; findByTitle matches case-insensitively, newest first', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = await store.create({ title: 'Project Plan' });
  const b = await store.create({ title: '  project plan ' });
  const binned = await store.create({ title: 'Binned' });
  await store.remove(binned.id);
  await store.create({ title: '   ' });

  assert.deepEqual(await store.titles(), [{ id: b.id, title: '  project plan ' }, { id: a.id, title: 'Project Plan' }]);
  assert.equal((await store.findByTitle('PROJECT PLAN')).id, b.id, 'most recently updated wins');
  await store.update(a.id, { body: 'touched' });
  assert.deepEqual(await store.findByTitle(' project plan '), await store.get(a.id));
  assert.equal(await store.findByTitle('Binned'), null);
  assert.equal(await store.findByTitle(''), null);
  assert.equal(await store.findByTitle('   '), null);
});

test('backlinks finds live notes linking to a note by title, ignoring case and itself', async () => {
  const store = createStore(file, { now: fakeNow });
  const target = await store.create({ title: 'Target' });
  const linker = await store.create({ title: 'Linker', body: 'see [[target]] and [[Target|again]]' });
  await store.update(target.id, { body: 'links to myself: [[Target]]' });
  const coded = await store.create({ title: 'Coded', body: '`[[Target]]`' });
  const binned = await store.create({ title: 'Binned', body: '[[Target]]' });
  await store.remove(binned.id);
  await store.create({ title: 'Other', body: '[[Something else]]' });

  const links = await store.backlinks(target.id);
  assert.deepEqual(links.map((n) => n.id), [linker.id]);
  assert.deepEqual(Object.keys(links[0]).sort(), ['favorite', 'id', 'pinned', 'previewSource', 'renderType', 'snippet', 'tags', 'title', 'updatedAt']);
  assert.deepEqual(await store.backlinks(coded.id), []);
  assert.equal(await store.backlinks('missing'), null);
  const untitled = await store.create({ body: '[[]]' });
  assert.deepEqual(await store.backlinks(untitled.id), []);
});

// ---------- Attachments ----------

test('attachmentsInUse collects attachment names from bodies, history and the trash', async () => {
  const store = createStore(file, { now: fakeNow });
  const a = '0a1b2c3d-0000-4000-8000-000000000001.png';
  const b = '0a1b2c3d-0000-4000-8000-000000000002.jpg';
  const c = '0a1b2c3d-0000-4000-8000-000000000003.gif';
  const d = '0a1b2c3d-0000-4000-8000-000000000004.webp';
  const note = await store.create({ body: `![one](/attachments/${a}) and [link](/attachments/${b})` });
  await store.update(note.id, { body: `now only ![c](/attachments/${c})` });
  const binned = await store.create({ body: `![d](/attachments/${d})` });
  await store.remove(binned.id);
  await store.create({
    body: 'look-alikes: /attachments/not-a-uuid.png /other/0a1b2c3d-0000-4000-8000-000000000009.png '
      + 'attachments/0a1b2c3d-0000-4000-8000-000000000008.png /attachments/0a1b2c3d-0000-4000-8000-000000000007.svg',
  });

  assert.deepEqual([...await store.attachmentsInUse()].sort(), [a, b, c, d].sort());
  assert.deepEqual(await createStore(join(dirname(file), 'empty.json')).attachmentsInUse(), new Set());
});
