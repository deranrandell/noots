// Live backup and restore of DATA_DIR/noot.db.
//
// Backup (safe while the server runs):
//   DATA_DIR=/path npm run backup -- /backups/noot-2026-12-22.db
// VACUUM INTO copies one consistent snapshot in a single read transaction, so
// concurrent writes neither block it nor leak half-finished into the copy. The
// copy is verified, then linked into place; an existing file is never replaced.
//
// Restore (stop the server first):
//   DATA_DIR=/path npm run restore -- /backups/noot-2026-12-22.db
// The backup is verified first. The current database is then copied to
// noot.db.pre-restore-<time> beside it, and SQLite's backup API replaces the
// live contents under its own locks, so no reader sees a partial restore.
import { randomUUID } from 'node:crypto';
import { chmod, link, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';
import { DB_FILE, SCHEMA_VERSION } from './db.js';
import { claimDataLock } from './data-lock.js';

const TABLES = [
  'users',
  'sessions',
  'notes',
  'note_tags',
  'note_revisions',
  'attachments',
  'note_attachments',
  'revision_attachments',
  'user_preferences',
  'note_preferences',
  'legacy_imports',
];

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// Checks that `file` is a complete, consistent noot database and returns its
// row counts; throws otherwise.
export function verifyDatabaseFile(file, { readOnly = true } = {}) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly, timeout: 5000 });
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    const missing = TABLES.filter((table) => !tables.has(table));
    if (version < 1 || version > SCHEMA_VERSION || missing.length) {
      throw new Error(
        `schema ${version}${missing.length ? `, missing ${missing.join(', ')}` : ''}`,
      );
    }
    const integrity = db
      .prepare('PRAGMA integrity_check')
      .all()
      .map((row) => row.integrity_check);
    if (integrity.join() !== 'ok') throw new Error(`integrity check: ${integrity.join('; ')}`);
    if (db.prepare('PRAGMA foreign_key_check').all().length)
      throw new Error('foreign key check failed');
    const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
    return {
      file,
      schemaVersion: version,
      counts: {
        users: count('users'),
        sessions: count('sessions'),
        notes: count('notes'),
        revisions: count('note_revisions'),
        attachments: count('attachments'),
        attachmentBytes: db.prepare('SELECT coalesce(sum(size), 0) AS n FROM attachments').get().n,
      },
    };
  } catch (error) {
    throw new Error(`${file} is not a valid noot backup (${error.message})`, { cause: error });
  } finally {
    db?.close();
  }
}

// VACUUM INTO a new file beside `destination`, verify it, then link it into
// place. Returns the verified summary.
async function snapshot(sourceFile, destination) {
  if (await exists(destination))
    throw new Error(`${destination} already exists; choose a new file name`);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const temp = `${destination}.${randomUUID()}.tmp`;
  try {
    const db = new DatabaseSync(sourceFile, { timeout: 5000 });
    try {
      db.prepare('VACUUM INTO ?').run(temp);
    } finally {
      db.close();
    }
    await chmod(temp, 0o600);
    const summary = verifyDatabaseFile(temp);
    try {
      await link(temp, destination);
    } catch (error) {
      if (error.code === 'EEXIST')
        throw new Error(`${destination} already exists; choose a new file name`, { cause: error });
      throw error;
    }
    return { ...summary, file: destination };
  } finally {
    await rm(temp, { force: true });
  }
}

export async function backupDatabase({ dataDir, destination }) {
  const source = join(resolve(dataDir), DB_FILE);
  if (!(await exists(source))) throw new Error(`${source} does not exist`);
  return snapshot(source, resolve(destination));
}

export async function restoreDatabase({ dataDir, backupFile }) {
  const releaseLock = await claimDataLock(dataDir, 'restore');
  try {
    const live = join(resolve(dataDir), DB_FILE);
    const restored = verifyDatabaseFile(resolve(backupFile));
    let safetyCopy = null;
    if (await exists(live)) {
      safetyCopy = `${live}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await snapshot(live, safetyCopy);
    }
    const source = new DatabaseSync(resolve(backupFile), { readOnly: true });
    try {
      await backup(source, live);
    } finally {
      source.close();
    }
    await chmod(live, 0o600);
    const now = verifyDatabaseFile(live, { readOnly: false });
    if (JSON.stringify(now.counts) !== JSON.stringify(restored.counts)) {
      throw new Error(
        `The restored database does not match the backup${safetyCopy ? `; the previous data is in ${safetyCopy}` : ''}`,
      );
    }
    return { restored, safetyCopy };
  } finally {
    releaseLock();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const [command, file] = process.argv.slice(2);
  const dataDir = resolve(
    process.env.DATA_DIR || join(fileURLToPath(new URL('.', import.meta.url)), 'data'),
  );
  try {
    if (!file || !['backup', 'restore', 'verify'].includes(command)) {
      throw new Error('Usage: DATA_DIR=<folder> node db-backup.js backup|restore|verify <file>');
    }
    if (command === 'backup') {
      const { counts } = await backupDatabase({ dataDir, destination: file });
      console.log(
        `Backed up ${join(dataDir, DB_FILE)} to ${resolve(file)}: ${JSON.stringify(counts)}`,
      );
    } else if (command === 'verify') {
      console.log(
        `${resolve(file)} is a valid noot backup: ${JSON.stringify(verifyDatabaseFile(resolve(file)).counts)}`,
      );
    } else {
      const { restored, safetyCopy } = await restoreDatabase({ dataDir, backupFile: file });
      console.log(
        `Restored ${resolve(file)} into ${join(dataDir, DB_FILE)}: ${JSON.stringify(restored.counts)}`,
      );
      if (safetyCopy) console.log(`The data it replaced is in ${safetyCopy}.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
