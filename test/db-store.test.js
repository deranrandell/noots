import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db.js';
import { createDbStore } from '../db-store.js';
import { ValidationError } from '../store.js';

// Run every store.test.js assertion against the SQLite store.
globalThis.NOOT_STORE_BACKEND = 'sqlite';
await import('./store.test.js');

// SQLite versions of the store tests that inspect notes.json directly.
async function account() {
  const file = join(await mkdtemp(join(tmpdir(), 'noot-db-store-')), 'noot.db');
  const db = openDatabase(file);
  const userId = randomUUID();
  db.prepare('INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(userId, 'store@example.test', 'salt', 'hash');
  const rows = () => JSON.stringify(['notes', 'note_tags', 'note_revisions', 'note_attachments', 'revision_attachments']
    .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  return { db, file, userId, rows };
}

test('SQLite importNotes is atomic: one invalid note means no row changes', async () => {
  const { db, userId, rows } = await account();
  const store = createDbStore(db, userId);
  const keep = await store.create({ title: 'Keep' });
  const before = rows();
  for (const notes of [
    [{ title: 'ok' }, { id: keep.id, title: 'changed' }, { title: 5 }],
    [{ title: 'New' }, { id: keep.id, title: 'Replaced', history: [{ id: 'bad' }] }],
    [null],
  ]) {
    await assert.rejects(store.importNotes(notes), ValidationError);
  }
  assert.equal(rows(), before);
  assert.deepEqual(await store.get(keep.id), keep);
});

test('SQLite store applies trash retention when a reopened store is first used', async () => {
  const { db, file, userId } = await account();
  let clock = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();
  const store = createDbStore(db, userId, { now });
  const old = await store.create({ title: 'Old' });
  const fresh = await store.create({ title: 'Fresh' });
  await store.remove(old.id);
  clock += 31 * 24 * 60 * 60;
  await store.remove(fresh.id);
  const reopened = createDbStore(openDatabase(file), userId, { now });
  assert.deepEqual((await reopened.list({ trash: true })).map((note) => note.title), ['Fresh']);
  assert.equal(await reopened.get(old.id), null);
  assert.deepEqual(db.prepare('SELECT title FROM notes').all().map((row) => row.title), ['Fresh']);
});
