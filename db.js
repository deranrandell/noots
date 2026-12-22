// The server's SQLite database: one file holds every account, session, note,
// version, tag, image and preference. Only the server opens it; the browser and
// Electron reach it through the HTTP API.
import { DatabaseSync } from 'node:sqlite';
import { attachmentNamesInNotes } from './store.js';

export const DB_FILE = 'noot.db';
export const SCHEMA_VERSION = 1;

// Notes and everything hanging off them use (user_id, note_id) keys, so a row
// can only ever point at a note owned by the same account. Note IDs and image
// names are unique per account, not globally: imported backups keep their IDs.
const SCHEMA = `
CREATE TABLE users (
  id            TEXT PRIMARY KEY CHECK (length(id) = 36),
  email         TEXT NOT NULL UNIQUE CHECK (email <> ''),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
) STRICT;

-- token_hash is sha256 of the cookie value; the token itself is never stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- Timestamps are the ISO strings the API returns, stored exactly as given.
CREATE TABLE notes (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id          TEXT NOT NULL CHECK (id <> ''),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  render_type TEXT NOT NULL CHECK (render_type IN ('markdown', 'latex')),
  pinned      INTEGER NOT NULL CHECK (pinned IN (0, 1)),
  favorite    INTEGER NOT NULL CHECK (favorite IN (0, 1)),
  revision    INTEGER NOT NULL CHECK (revision > 0),
  created_at  TEXT,
  updated_at  TEXT,
  deleted_at  TEXT,
  archived_at TEXT,
  PRIMARY KEY (user_id, id)
) STRICT;

CREATE TABLE note_tags (
  user_id  TEXT NOT NULL,
  note_id  TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  tag      TEXT NOT NULL CHECK (tag <> ''),
  PRIMARY KEY (user_id, note_id, position),
  UNIQUE (user_id, note_id, tag),
  FOREIGN KEY (user_id, note_id) REFERENCES notes(user_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX note_tags_by_tag ON note_tags(user_id, tag);

-- Saved versions in the order they were saved (seq). tags is a JSON snapshot.
CREATE TABLE note_revisions (
  user_id     TEXT NOT NULL,
  note_id     TEXT NOT NULL,
  id          TEXT NOT NULL CHECK (id <> ''),
  seq         INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  saved_at    TEXT NOT NULL,
  kept        INTEGER NOT NULL CHECK (kept IN (0, 1)),
  name        TEXT NOT NULL DEFAULT '' CHECK (kept = 1 OR name = ''),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  render_type TEXT NOT NULL CHECK (render_type IN ('markdown', 'latex')),
  tags        TEXT NOT NULL CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  PRIMARY KEY (user_id, note_id, id),
  UNIQUE (user_id, note_id, seq),
  FOREIGN KEY (user_id, note_id) REFERENCES notes(user_id, id) ON DELETE CASCADE
) STRICT;

-- Image bytes. name is the '<uuid>.<ext>' segment of /attachments/ URLs in
-- note bodies; data is last so metadata queries do not read the bytes.
CREATE TABLE attachments (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size       INTEGER NOT NULL CHECK (size = length(data)),
  sha256     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  data       BLOB NOT NULL,
  PRIMARY KEY (user_id, name)
) STRICT;

-- Which images a note's current body and its saved versions use. An image
-- with a link cannot be deleted; a new upload stays unlinked until a note
-- saved with it, and the sweep only removes unlinked images past a grace period.
CREATE TABLE note_attachments (
  user_id    TEXT NOT NULL,
  note_id    TEXT NOT NULL,
  attachment TEXT NOT NULL,
  PRIMARY KEY (user_id, note_id, attachment),
  FOREIGN KEY (user_id, note_id) REFERENCES notes(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, attachment) REFERENCES attachments(user_id, name)
) STRICT;
CREATE INDEX note_attachments_by_image ON note_attachments(user_id, attachment);

CREATE TABLE revision_attachments (
  user_id     TEXT NOT NULL,
  note_id     TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  attachment  TEXT NOT NULL,
  PRIMARY KEY (user_id, note_id, revision_id, attachment),
  FOREIGN KEY (user_id, note_id, revision_id) REFERENCES note_revisions(user_id, note_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, attachment) REFERENCES attachments(user_id, name)
) STRICT;
CREATE INDEX revision_attachments_by_image ON revision_attachments(user_id, attachment);

-- Values are JSON; db-preferences.js validates keys and values.
CREATE TABLE user_preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key     TEXT NOT NULL,
  value   TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (user_id, key)
) STRICT;

CREATE TABLE note_preferences (
  user_id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  key     TEXT NOT NULL,
  value   TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (user_id, note_id, key),
  FOREIGN KEY (user_id, note_id) REFERENCES notes(user_id, id) ON DELETE CASCADE
) STRICT;

-- Completed imports from the JSON-file format. fingerprint lists the source
-- files as they were imported; report holds counts and warnings, no note text.
CREATE TABLE legacy_imports (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('data-dir', 'folder')),
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  source       TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  fingerprint  TEXT NOT NULL CHECK (json_valid(fingerprint)),
  report       TEXT NOT NULL CHECK (json_valid(report))
) STRICT;
`;

const statements = new WeakMap();
// A prepared statement for `sql`, cached per connection.
export function sql(db, text) {
  let cache = statements.get(db);
  if (!cache) statements.set(db, (cache = new Map()));
  let statement = cache.get(text);
  if (!statement) cache.set(text, (statement = db.prepare(text)));
  return statement;
}

// Opens (and if needed creates) a noot database. `journal: 'delete'` is for
// files that are built and then moved into place, so no WAL file is left over.
export function openDatabase(file, { readOnly = false, journal = 'wal' } = {}) {
  const db = new DatabaseSync(file, { readOnly, timeout: 5000, enableForeignKeyConstraints: true });
  if (readOnly) return db;
  try {
    db.exec(`PRAGMA journal_mode = ${journal === 'wal' ? 'WAL' : 'DELETE'}; PRAGMA synchronous = FULL;`);
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > SCHEMA_VERSION) {
      throw new Error(`${file} was written by a newer version of noot (schema ${version}); upgrade noot to open it`);
    }
    if (version === 0) {
      transaction(db, () => {
        db.exec(SCHEMA);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const depth = new WeakMap();
// Runs `action` (synchronous) in one write transaction and returns its result.
// Nested calls become savepoints, so an inner failure the outer call catches
// only undoes the inner work.
export function transaction(db, action) {
  const level = depth.get(db) ?? 0;
  const savepoint = `nested_${level}`;
  db.exec(level ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
  depth.set(db, level + 1);
  try {
    const result = action();
    if (typeof result?.then === 'function') throw new Error('Database transactions must be synchronous');
    db.exec(level ? `RELEASE ${savepoint}` : 'COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec(level ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : 'ROLLBACK');
    } catch { /* The transaction is already closed. */ }
    throw error;
  } finally {
    depth.set(db, level);
  }
}

const referencedImages = (body) => [...attachmentNamesInNotes([{ body }])];

// Link a note's current body to the account's images it references. Names
// with no stored image (a missing or never-uploaded file) are not linked.
export function syncNoteLinks(db, userId, noteId, body) {
  sql(db, 'DELETE FROM note_attachments WHERE user_id = ? AND note_id = ?').run(userId, noteId);
  const link = sql(db, `INSERT INTO note_attachments (user_id, note_id, attachment)
    SELECT user_id, ?, name FROM attachments WHERE user_id = ? AND name = ?`);
  for (const name of referencedImages(body)) link.run(noteId, userId, name);
}

export function linkRevision(db, userId, noteId, revisionId, body) {
  const link = sql(db, `INSERT OR IGNORE INTO revision_attachments (user_id, note_id, revision_id, attachment)
    SELECT user_id, ?, ?, name FROM attachments WHERE user_id = ? AND name = ?`);
  for (const name of referencedImages(body)) link.run(noteId, revisionId, userId, name);
}

// After images are added (a backup restore), link them to any note or saved
// version that already referenced them.
export function linkNewImages(db, userId, names) {
  for (const name of names) {
    const needle = `/attachments/${name}`;
    for (const { id, body } of sql(db, 'SELECT id, body FROM notes WHERE user_id = ? AND instr(body, ?) > 0').all(userId, needle)) {
      if (referencedImages(body).includes(name)) {
        sql(db, 'INSERT OR IGNORE INTO note_attachments (user_id, note_id, attachment) VALUES (?, ?, ?)').run(userId, id, name);
      }
    }
    const versions = sql(db, 'SELECT note_id, id, body FROM note_revisions WHERE user_id = ? AND instr(body, ?) > 0').all(userId, needle);
    for (const { note_id: noteId, id, body } of versions) {
      if (referencedImages(body).includes(name)) {
        sql(db, 'INSERT OR IGNORE INTO revision_attachments (user_id, note_id, revision_id, attachment) VALUES (?, ?, ?, ?)')
          .run(userId, noteId, id, name);
      }
    }
  }
}
