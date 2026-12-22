import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDataDirectory } from '../data-dir.js';
import { openDatabase } from '../db.js';
import { createDbStore } from '../db-store.js';
import { createDbAttachments } from '../db-attachments.js';
import { backupDatabase, restoreDatabase, verifyDatabaseFile } from '../db-backup.js';
import { claimDataLock } from '../data-lock.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16),
]);

async function liveDataDir() {
  const root = await mkdtemp(join(tmpdir(), 'noot-backup-'));
  const dataDir = join(root, 'data');
  const db = await openDataDirectory(dataDir);
  const userId = randomUUID();
  db.prepare('INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(
    userId,
    'backup@example.test',
    'salt',
    'hash',
  );
  const store = createDbStore(db, userId);
  const image = await createDbAttachments(db, userId).save(PNG);
  const note = await store.create({ title: 'Before backup', body: `![i](${image.url})` });
  await store.update(note.id, { title: 'Edited before backup' }, { ifRevision: '1' });
  return { root, dataDir, db, userId, store, note, image };
}

const titles = async (store) => (await store.list()).map((note) => note.title).sort();

test('restore refuses while the server owns the data directory', async (t) => {
  const { root, dataDir, db, store } = await liveDataDir();
  t.after(() => db.close());
  const file = join(root, 'noot-backup.db');
  await backupDatabase({ dataDir, destination: file });
  const release = await claimDataLock(dataDir, 'server');
  t.after(release);
  await assert.rejects(restoreDatabase({ dataDir, backupFile: file }), /server is using/);
  assert.deepEqual(await titles(store), ['Edited before backup']);
  release();
});

test('a live backup is a consistent snapshot taken while another connection is writing', async (t) => {
  const { root, dataDir, db, userId, store } = await liveDataDir();
  t.after(() => db.close());
  const writer = openDatabase(join(dataDir, 'noot.db'));
  writer.exec('BEGIN IMMEDIATE');
  writer
    .prepare(
      "INSERT INTO notes (user_id, id, title, body, render_type, pinned, favorite, revision) VALUES (?, 'uncommitted', 'Uncommitted', '', 'markdown', 0, 0, 1)",
    )
    .run(userId);
  const file = join(root, 'backups', 'noot-backup.db');
  const summary = await backupDatabase({ dataDir, destination: file });
  writer.exec('COMMIT');
  writer.close();

  assert.deepEqual(summary.counts, {
    users: 1,
    sessions: 0,
    notes: 1,
    revisions: 1,
    attachments: 1,
    attachmentBytes: PNG.length,
  });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(verifyDatabaseFile(file).counts, summary.counts);
  const copy = openDatabase(file, { readOnly: true });
  assert.deepEqual(await titles(createDbStore(copy, userId)), ['Edited before backup']);
  copy.close();
  assert.deepEqual(await titles(store), ['Edited before backup', 'Uncommitted']);
  await assert.rejects(backupDatabase({ dataDir, destination: file }), /already exists/);
  assert.deepEqual((await readdir(join(root, 'backups'))).sort(), ['noot-backup.db']);
});

test('restore replaces the live data, keeps a safety copy, and an open connection sees the restored data', async () => {
  const { root, dataDir, db, userId, store, note, image } = await liveDataDir();
  const file = join(root, 'noot-backup.db');
  await backupDatabase({ dataDir, destination: file });
  await store.create({ title: 'After backup' });
  await store.update(note.id, { title: 'Edited after backup' }, { ifRevision: '2' });

  const result = await restoreDatabase({ dataDir, backupFile: file });
  assert.equal(result.restored.counts.notes, 1);
  assert.deepEqual(
    await titles(store),
    ['Edited before backup'],
    'the running connection reads the restored rows',
  );
  assert.equal(
    (await store.get(note.id)).revision,
    2,
    'revisions return to their backed-up values',
  );
  assert.deepEqual((await createDbAttachments(db, userId).read(image.name)).bytes, PNG);

  const safety = openDatabase(result.safetyCopy, { readOnly: true });
  assert.deepEqual(await titles(createDbStore(safety, userId)), [
    'After backup',
    'Edited after backup',
  ]);
  safety.close();
  assert.equal((await stat(result.safetyCopy)).mode & 0o777, 0o600);
  db.close();
  (await openDataDirectory(dataDir)).close();
});

test('restore refuses a damaged or foreign file and leaves the live data unchanged', async (t) => {
  const { root, dataDir, db, store } = await liveDataDir();
  t.after(() => db.close());
  const junk = join(root, 'junk.db');
  await writeFile(junk, 'this is not a database');
  await assert.rejects(restoreDatabase({ dataDir, backupFile: junk }), /not a valid noot backup/);
  const foreign = join(root, 'foreign.db');
  const other = new DatabaseSync(foreign);
  other.exec('CREATE TABLE something (x)');
  other.close();
  await assert.rejects(
    restoreDatabase({ dataDir, backupFile: foreign }),
    /not a valid noot backup/,
  );
  assert.deepEqual(await titles(store), ['Edited before backup']);
  assert.deepEqual(
    (await readdir(dataDir)).filter((name) => name.includes('pre-restore')),
    [],
  );
});
