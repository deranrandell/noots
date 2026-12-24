import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, SCHEMA_VERSION, transaction } from '../db.js';
import { createDbStore } from '../db-store.js';
import { createDbAttachments } from '../db-attachments.js';
import { createDbPreferences } from '../db-preferences.js';
import { ConflictError, ValidationError } from '../store.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(16)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]);
const HOUR = 60 * 60 * 1000;

async function fresh() {
  const file = join(await mkdtemp(join(tmpdir(), 'noot-db-')), 'noot.db');
  const db = openDatabase(file);
  const user = (email) => {
    const id = randomUUID();
    db.prepare('INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(id, email, 'salt', 'hash');
    return id;
  };
  return { db, file, user };
}

const values = (db, sql, ...params) => db.prepare(sql).all(...params).map((row) => Object.values(row)[0]);
const noteLinks = (db, userId) => values(db, 'SELECT attachment FROM note_attachments WHERE user_id = ? ORDER BY attachment', userId);
const revisionLinks = (db, userId) => values(db, 'SELECT attachment FROM revision_attachments WHERE user_id = ? ORDER BY attachment', userId);

test('a new database has the schema version, WAL journaling and enforced foreign keys', async () => {
  const { db } = await fresh();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const tables = values(db, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name");
  for (const table of ['users', 'sessions', 'notes', 'note_tags', 'note_revisions', 'attachments', 'note_attachments',
    'revision_attachments', 'user_preferences', 'note_preferences', 'legacy_imports']) {
    assert.ok(tables.includes(table), table);
  }
});

test('rows that belong to a note cannot point at another account\'s note or image', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const bob = user('bob@example.test');
  const note = await createDbStore(db, alice).create({ title: 'Alice only' });
  const bobImage = await createDbAttachments(db, bob).save(PNG);
  const attempts = [
    ["INSERT INTO note_tags (user_id, note_id, position, tag) VALUES (?, ?, 0, 'x')", bob, note.id],
    ["INSERT INTO note_revisions (user_id, note_id, id, seq, created_at, saved_at, kept, name, title, body, render_type, tags) VALUES (?, ?, 'r', 1, 'a', 'a', 0, '', '', '', 'markdown', '[]')", bob, note.id],
    ["INSERT INTO note_preferences (user_id, note_id, key, value) VALUES (?, ?, 'view', '\"split\"')", bob, note.id],
    ['INSERT INTO note_attachments (user_id, note_id, attachment) VALUES (?, ?, ?)', alice, note.id, bobImage.name],
  ];
  for (const [sql, ...params] of attempts) assert.throws(() => db.prepare(sql).run(...params), /FOREIGN KEY/, sql);
  assert.equal(await createDbStore(db, bob).get(note.id), null);
  assert.equal(await createDbAttachments(db, alice).read(bobImage.name), null);
});

test('two accounts can hold the same note id and image name without seeing each other', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const bob = user('bob@example.test');
  const name = '0a1b2c3d-0000-4000-8000-000000000001.png';
  const other = Buffer.concat([PNG, Buffer.from('bob')]);
  await createDbAttachments(db, alice).restore([{ name, data: PNG.toString('base64') }]);
  await createDbAttachments(db, bob).restore([{ name, data: other.toString('base64') }]);
  await createDbStore(db, alice).importNotes([{ id: 'shared', title: 'Alice', body: `![a](/attachments/${name})` }]);
  await createDbStore(db, bob).importNotes([{ id: 'shared', title: 'Bob' }]);
  assert.equal((await createDbStore(db, alice).get('shared')).title, 'Alice');
  assert.equal((await createDbStore(db, bob).get('shared')).title, 'Bob');
  assert.deepEqual((await createDbAttachments(db, alice).read(name)).bytes, PNG);
  assert.deepEqual((await createDbAttachments(db, bob).read(name)).bytes, other);
  assert.deepEqual(noteLinks(db, alice), [name]);
  assert.deepEqual(noteLinks(db, bob), []);
});

test('images used by current notes and saved versions are linked; new uploads stay unlinked until used', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  let clock = Date.now();
  const store = createDbStore(db, alice);
  const attachments = createDbAttachments(db, alice, { now: () => clock });
  const sweep = async () => attachments.sweep({ inUse: await store.attachmentsInUse(), olderThanMs: HOUR });
  const png = await attachments.save(PNG);
  const gif = await attachments.save(GIF);
  assert.deepEqual([noteLinks(db, alice), revisionLinks(db, alice)], [[], []]);

  const note = await store.create({ title: 'Photo', body: `![p](${png.url})` });
  assert.deepEqual(noteLinks(db, alice), [png.name]);
  await store.update(note.id, { body: `![g](${gif.url}) and ![missing](/attachments/0a1b2c3d-0000-4000-8000-0000000000ff.png)` });
  assert.deepEqual(noteLinks(db, alice), [gif.name], 'only images that exist are linked');
  assert.deepEqual(revisionLinks(db, alice), [png.name], 'the saved version keeps the old image');
  assert.throws(() => db.prepare('DELETE FROM attachments WHERE user_id = ? AND name = ?').run(alice, png.name), /FOREIGN KEY/);

  const jpeg = await attachments.save(JPEG);
  clock += 2 * HOUR;
  const recent = await attachments.save(JPEG);
  assert.deepEqual(await sweep(), { removed: 1 });
  assert.equal(await attachments.read(jpeg.name), null, 'an old unused upload is swept');
  assert.ok(await attachments.read(recent.name), 'a new upload is kept during the grace period');

  await store.remove(note.id);
  assert.deepEqual([noteLinks(db, alice), revisionLinks(db, alice)], [[gif.name], [png.name]], 'trash keeps links');
  await store.purge(note.id);
  assert.deepEqual([noteLinks(db, alice), revisionLinks(db, alice)], [[], []]);
  assert.deepEqual(await sweep(), { removed: 2 });
});

test('an import links images it restores to notes that already referenced them', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const name = '0a1b2c3d-0000-4000-8000-000000000002.png';
  const store = createDbStore(db, alice);
  const note = await store.create({ body: `![later](/attachments/${name})` });
  assert.deepEqual(noteLinks(db, alice), []);
  await createDbAttachments(db, alice).restore([{ name, data: PNG.toString('base64') }]);
  assert.deepEqual(db.prepare('SELECT note_id, attachment FROM note_attachments').all().map((row) => ({ ...row })),
    [{ note_id: note.id, attachment: name }]);
});

test('retention removes old versions and their links, then the sweep can remove the image', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  let stamp = Date.UTC(2026, 0, 1);
  const store = createDbStore(db, alice, { now: () => new Date(stamp).toISOString() });
  const attachments = createDbAttachments(db, alice, { now: () => stamp });
  const png = await attachments.save(PNG);
  const note = await store.create({ body: `![p](${png.url})` });
  await store.update(note.id, { body: 'image removed' });
  assert.deepEqual(revisionLinks(db, alice), [png.name]);
  stamp += 8 * 24 * HOUR;
  await store.sweep();
  assert.deepEqual(await store.history(note.id), []);
  assert.deepEqual(revisionLinks(db, alice), []);
  assert.deepEqual(await attachments.sweep({ inUse: await store.attachmentsInUse(), olderThanMs: HOUR }), { removed: 1 });
});

test('a stale revision from a second connection is rejected and leaves no partial write', async () => {
  const { db, file, user } = await fresh();
  const alice = user('alice@example.test');
  const other = openDatabase(file);
  const browser = createDbStore(db, alice);
  const desktop = createDbStore(other, alice);
  const note = await browser.create({ title: 'Shared', body: 'v1' });
  const saved = await desktop.update(note.id, { body: 'from desktop' }, { ifRevision: '1' });
  assert.equal(saved.revision, 2);
  await assert.rejects(browser.update(note.id, { body: 'from browser', tags: ['late'] }, { ifRevision: '1' }), (error) =>
    error instanceof ConflictError && error.note.revision === 2 && error.note.body === 'from desktop');
  assert.deepEqual((await browser.history(note.id)).map((revision) => revision.body), ['v1']);
  assert.deepEqual(values(db, 'SELECT tag FROM note_tags WHERE user_id = ?', alice), []);
  other.close();
});

test('transactions roll back every table they touched', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  assert.throws(() => transaction(db, () => {
    db.prepare("INSERT INTO notes (user_id, id, title, body, render_type, pinned, favorite, revision) VALUES (?, 'n', '', '', 'markdown', 0, 0, 1)").run(alice);
    transaction(db, () => db.prepare("INSERT INTO note_tags (user_id, note_id, position, tag) VALUES (?, 'n', 0, 't')").run(alice));
    throw new Error('stop');
  }), /stop/);
  assert.deepEqual(values(db, 'SELECT count(*) FROM notes'), [0]);
  assert.deepEqual(values(db, 'SELECT count(*) FROM note_tags'), [0]);
});

test('an import with duplicate version ids in one note is rejected before anything changes', async () => {
  const { db, user } = await fresh();
  const store = createDbStore(db, user('alice@example.test'));
  const keep = await store.create({ title: 'Keep' });
  const version = { id: 'same', createdAt: '2026-01-01T00:00:00.000Z', title: 'a', body: '', tags: [] };
  await assert.rejects(store.importNotes([{ title: 'New' }, { id: keep.id, history: [version, version] }]),
    (error) => error instanceof ValidationError && /notes\[1\].*duplicate/.test(error.message));
  assert.deepEqual((await store.list()).map((note) => note.title), ['Keep']);
});

test('deleting an account removes every row it owns and nothing else', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const bob = user('bob@example.test');
  for (const id of [alice, bob]) {
    const store = createDbStore(db, id);
    const image = await createDbAttachments(db, id).save(PNG);
    const note = await store.create({ title: 'n', body: `![i](${image.url})`, tags: ['t'] });
    await store.update(note.id, { title: 'renamed' });
    await createDbPreferences(db, id).update({ theme: 'dark' });
    await createDbPreferences(db, id).updateNote(note.id, { view: 'split' });
    db.prepare("INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?, ?, 'c', 1)").run(randomUUID(), id);
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(alice);
  for (const table of ['sessions', 'notes', 'note_tags', 'note_revisions', 'attachments', 'note_attachments',
    'revision_attachments', 'user_preferences', 'note_preferences']) {
    assert.deepEqual(values(db, `SELECT DISTINCT user_id FROM ${table}`), [bob], table);
  }
});

test('preferences are validated, kept per account and removed with their note', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const bob = user('bob@example.test');
  const store = createDbStore(db, alice);
  const note = await store.create({ title: 'n' });
  const prefs = createDbPreferences(db, alice);
  const colors = { dark: { accent: '#a1c4a3', bg: '#181d19', text: '#edf0e9' } };
  assert.deepEqual(await prefs.update({ theme: 'dark', colors }), { theme: 'dark', colors });
  await assert.rejects(prefs.update({ theme: 'blue' }), ValidationError);
  await assert.rejects(prefs.update({ fontSize: 12 }), ValidationError);
  await assert.rejects(prefs.update({ colors: { dark: { accent: 'red' } } }), ValidationError);
  assert.deepEqual(await prefs.update({ colors: null }), { theme: 'dark' });
  assert.deepEqual(await prefs.updateNote(note.id, { view: 'split', locked: true }), { view: 'split', locked: true });
  await assert.rejects(prefs.updateNote(note.id, { view: 'wide' }), ValidationError);
  assert.equal(await createDbPreferences(db, bob).updateNote(note.id, { view: 'split' }), null);
  assert.deepEqual(await createDbPreferences(db, bob).get(), { user: {}, notes: {} });
  assert.deepEqual(await prefs.get(), { user: { theme: 'dark' }, notes: { [note.id]: { view: 'split', locked: true } } });
  await store.purge(note.id);
  assert.deepEqual((await prefs.get()).notes, {});
});

test('the theme can follow the system and the text size is one of the offered sizes', async () => {
  const { db, user } = await fresh();
  const prefs = createDbPreferences(db, user('alice@example.test'));
  assert.deepEqual(await prefs.update({ theme: 'system', textSize: 125 }), { textSize: 125, theme: 'system' });
  for (const textSize of [100, 112, 140]) assert.deepEqual(await prefs.update({ textSize }), { textSize, theme: 'system' });
  for (const textSize of [90, 113, '125', 1.25]) await assert.rejects(prefs.update({ textSize }), ValidationError);
});

test('writing assistance choices are booleans owned by the account', async () => {
  const { db, user } = await fresh();
  const alice = createDbPreferences(db, user('alice@example.test'));
  const bob = createDbPreferences(db, user('bob@example.test'));
  assert.deepEqual(await alice.update({ spellcheck: false, autocorrect: true }), {
    autocorrect: true, spellcheck: false,
  });
  assert.deepEqual(await bob.get(), { user: {}, notes: {} });
  await assert.rejects(alice.update({ spellcheck: 'false' }), ValidationError);
  await assert.rejects(alice.update({ autocorrect: 0 }), ValidationError);
});

test('first-use tour state is a boolean kept per account', async () => {
  const { db, user } = await fresh();
  const alice = createDbPreferences(db, user('alice@example.test'));
  const bob = createDbPreferences(db, user('bob@example.test'));
  assert.deepEqual(await alice.update({ tourSeen: true, tourSampleCreated: true }), { tourSeen: true, tourSampleCreated: true });
  assert.deepEqual(await bob.get(), { user: {}, notes: {} });
  await assert.rejects(alice.update({ tourSeen: 'true' }), ValidationError);
  await assert.rejects(alice.update({ tourSampleCreated: 'true' }), ValidationError);
});

test('browser preferences import per setting and never overwrite stored values', async () => {
  const { db, user } = await fresh();
  const alice = user('alice@example.test');
  const note = await createDbStore(db, alice).create({ title: 'n' });
  const prefs = createDbPreferences(db, alice);
  await prefs.update({ theme: 'dark' });
  await prefs.updateNote(note.id, { view: 'split' });
  const result = await prefs.importLocal({
    user: { theme: 'light', defaultView: 'preview', colors: 'not an object', unknownSetting: 'x' },
    notes: { [note.id]: { view: 'write', locked: true }, 'someone-else': { view: 'split' } },
  });
  assert.deepEqual(result.preferences, {
    user: { theme: 'dark', defaultView: 'preview' },
    notes: { [note.id]: { view: 'split', locked: true } },
  });
  assert.deepEqual(result.user, { imported: ['defaultView'], kept: ['theme'], rejected: ['colors', 'unknownSetting'] });
  assert.deepEqual(result.notes, { [note.id]: { imported: ['locked'], kept: ['view'], rejected: [] } });
  assert.deepEqual(result.unknownNotes, ['someone-else']);
});
