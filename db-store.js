// SQLite-backed note store for one account. It has the same methods and
// results as the JSON-file store in store.js; list, search and link queries
// run through the same noteQueries so both behave identically.
import { randomUUID } from 'node:crypto';
import {
  attachmentNamesInNotes, ConflictError, contentChanged, copy, copyRevision, DAY_MS, FLAGS, fromImport,
  HISTORY_LIMIT, HISTORY_RETENTION_DAYS, isString, KEPT_NAME_LIMIT, noteQueries, pickFields, titleKey,
  TRASH_RETENTION_DAYS, ValidationError,
} from './store.js';
import { linkRevision, sql, syncNoteLinks, transaction } from './db.js';

const noteFrom = (row, tags) => ({
  id: row.id,
  title: row.title,
  body: row.body,
  renderType: row.render_type,
  tags,
  pinned: row.pinned === 1,
  favorite: row.favorite === 1,
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  archivedAt: row.archived_at,
});

const revisionFrom = (row) => ({
  id: row.id,
  createdAt: row.created_at,
  savedAt: row.saved_at,
  kept: row.kept === 1,
  name: row.name,
  title: row.title,
  body: row.body,
  renderType: row.render_type,
  tags: JSON.parse(row.tags),
});

const NOTE_COLUMNS = 'id, title, body, render_type, pinned, favorite, revision, created_at, updated_at, deleted_at, archived_at';

// Every note of an account with its tags and full history (oldest version
// first), in the order the notes were added. Used for export and to verify
// migrations.
export function readAccountNotes(db, userId) {
  const notes = readNotes(db, userId);
  const history = new Map(notes.map((note) => [note.id, []]));
  for (const row of sql(db, 'SELECT * FROM note_revisions WHERE user_id = ? ORDER BY note_id, seq').all(userId)) {
    history.get(row.note_id).push(revisionFrom(row));
  }
  return notes.map((note) => ({ ...note, history: history.get(note.id) }));
}

function readNotes(db, userId) {
  const tags = new Map();
  for (const { note_id: noteId, tag } of sql(db, 'SELECT note_id, tag FROM note_tags WHERE user_id = ? ORDER BY note_id, position').all(userId)) {
    if (!tags.has(noteId)) tags.set(noteId, []);
    tags.get(noteId).push(tag);
  }
  return sql(db, `SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? ORDER BY rowid`).all(userId)
    .map((row) => noteFrom(row, tags.get(row.id) ?? []));
}

// Writes one note row, its tags, its saved versions (in order) and its image
// links. Used for imports and migrations; the note must not exist yet.
export function insertNote(db, userId, note) {
  sql(db, `INSERT INTO notes (user_id, id, title, body, render_type, pinned, favorite, revision, created_at, updated_at, deleted_at, archived_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, note.id, note.title, note.body, note.renderType,
    Number(note.pinned), Number(note.favorite), note.revision, note.createdAt ?? null, note.updatedAt ?? null,
    note.deletedAt ?? null, note.archivedAt ?? null);
  writeTags(db, userId, note.id, note.tags);
  note.history.forEach((revision, index) => insertRevision(db, userId, note.id, revision, index + 1));
  syncNoteLinks(db, userId, note.id, note.body);
}

function writeTags(db, userId, noteId, tags) {
  sql(db, 'DELETE FROM note_tags WHERE user_id = ? AND note_id = ?').run(userId, noteId);
  const insert = sql(db, 'INSERT INTO note_tags (user_id, note_id, position, tag) VALUES (?, ?, ?, ?)');
  tags.forEach((tag, position) => insert.run(userId, noteId, position, tag));
}

function insertRevision(db, userId, noteId, revision, seq) {
  sql(db, `INSERT INTO note_revisions (user_id, note_id, id, seq, created_at, saved_at, kept, name, title, body, render_type, tags)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, noteId, revision.id, seq, revision.createdAt, revision.savedAt,
    Number(revision.kept), revision.name, revision.title, revision.body, revision.renderType, JSON.stringify(revision.tags));
  linkRevision(db, userId, noteId, revision.id, revision.body);
}

export function createDbStore(db, userId, { now = () => new Date().toISOString() } = {}) {
  const getNote = (id) => {
    const row = sql(db, `SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? AND id = ?`).get(userId, id);
    if (!row) return null;
    const tags = sql(db, 'SELECT tag FROM note_tags WHERE user_id = ? AND note_id = ? ORDER BY position').all(userId, id);
    return noteFrom(row, tags.map((tag) => tag.tag));
  };
  const getRevision = (id, revisionId) => {
    const row = sql(db, 'SELECT * FROM note_revisions WHERE user_id = ? AND note_id = ? AND id = ?').get(userId, id, revisionId);
    return row ? revisionFrom(row) : null;
  };
  const allNotes = () => readNotes(db, userId);

  // Save the note's current content as a version, then keep at most
  // HISTORY_LIMIT ordinary versions (kept versions are exempt).
  function remember(note, timestamp) {
    const { next } = sql(db, 'SELECT coalesce(max(seq), 0) + 1 AS next FROM note_revisions WHERE user_id = ? AND note_id = ?').get(userId, note.id);
    insertRevision(db, userId, note.id, {
      id: randomUUID(), createdAt: note.updatedAt ?? timestamp, savedAt: timestamp, kept: false, name: '',
      title: note.title, body: note.body, renderType: note.renderType, tags: note.tags,
    }, next);
    sql(db, `DELETE FROM note_revisions WHERE user_id = ? AND note_id = ? AND kept = 0 AND seq NOT IN
      (SELECT seq FROM note_revisions WHERE user_id = ? AND note_id = ? AND kept = 0 ORDER BY seq DESC LIMIT ?)`)
      .run(userId, note.id, userId, note.id, HISTORY_LIMIT);
  }

  // Writes `next` over the stored note only if the stored revision is still
  // `expected`. The write lock is held, so this cannot race another writer;
  // the condition makes the compare-and-set explicit.
  function writeNote(next, expected, { tags = false, body = false } = {}) {
    const result = sql(db, `UPDATE notes SET title = ?, body = ?, render_type = ?, pinned = ?, favorite = ?, revision = ?,
      created_at = ?, updated_at = ?, deleted_at = ?, archived_at = ? WHERE user_id = ? AND id = ? AND revision = ?`).run(
      next.title, next.body, next.renderType, Number(next.pinned), Number(next.favorite), next.revision,
      next.createdAt ?? null, next.updatedAt ?? null, next.deletedAt ?? null, next.archivedAt ?? null, userId, next.id, expected);
    if (result.changes !== 1) throw new ConflictError('Note was changed elsewhere', getNote(next.id));
    if (tags) writeTags(db, userId, next.id, next.tags);
    if (body) syncNoteLinks(db, userId, next.id, next.body);
    return copy(next);
  }

  // Trash past TRASH_RETENTION_DAYS and ordinary versions past
  // HISTORY_RETENTION_DAYS are deleted; `now` is only read when there is
  // something that could expire, as in the JSON store.
  function applyRetention() {
    const pending = sql(db, `SELECT EXISTS (SELECT 1 FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM note_revisions WHERE user_id = ? AND kept = 0) AS pending`).get(userId, userId).pending;
    if (!pending) return;
    const current = Date.parse(now());
    const trashCutoff = current - TRASH_RETENTION_DAYS * DAY_MS;
    const historyCutoff = current - HISTORY_RETENTION_DAYS * DAY_MS;
    transaction(db, () => {
      for (const { id, deleted_at: deletedAt } of sql(db, 'SELECT id, deleted_at FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL').all(userId)) {
        if (Date.parse(deletedAt) < trashCutoff) sql(db, 'DELETE FROM notes WHERE user_id = ? AND id = ?').run(userId, id);
      }
      const versions = sql(db, 'SELECT note_id, id, saved_at FROM note_revisions WHERE user_id = ? AND kept = 0').all(userId);
      for (const { note_id: noteId, id, saved_at: savedAt } of versions) {
        if (!(Date.parse(savedAt) >= historyCutoff)) {
          sql(db, 'DELETE FROM note_revisions WHERE user_id = ? AND note_id = ? AND id = ?').run(userId, noteId, id);
        }
      }
    });
  }

  // Like the JSON store's first file read, the first use of a store applies
  // retention, so a server that was stopped for a while catches up.
  let ready = false;
  const prepare = () => {
    if (ready) return;
    ready = true;
    applyRetention();
  };

  const validRevisionId = (revisionId) => {
    if (!isString(revisionId) || !revisionId) throw new ValidationError('revisionId must be a non-empty string');
  };

  // Flags and lifecycle changes (pin, trash, archive) bump the revision so an
  // open editor elsewhere sees the change, without counting as an edit.
  function setState(id, field, value, { onlyIf }) {
    return transaction(db, () => {
      const note = getNote(id);
      if (!note) return null;
      if (!onlyIf(note)) return copy(note);
      return writeNote({ ...note, [field]: value(), revision: note.revision + 1 }, note.revision);
    });
  }

  return {
    async list(options) {
      prepare();
      return noteQueries.list(allNotes(), options);
    },

    async get(id) {
      prepare();
      const note = getNote(id);
      return note ? copy(note) : null;
    },

    async create(input) {
      const fields = pickFields(input, { partial: false });
      prepare();
      const timestamp = now();
      const note = {
        id: randomUUID(), ...fields, createdAt: timestamp, updatedAt: timestamp, revision: 1,
        deletedAt: null, archivedAt: null, history: [],
      };
      transaction(db, () => insertNote(db, userId, note));
      return copy(note);
    },

    // With `ifRevision`, the update only applies if the note still has that
    // revision; otherwise a ConflictError carries the current note.
    async update(id, input, { ifRevision } = {}) {
      const fields = pickFields(input, { partial: true });
      prepare();
      return transaction(db, () => {
        const note = getNote(id);
        if (!note) return null;
        if (ifRevision !== undefined && ifRevision !== String(note.revision)) {
          throw new ConflictError('Note was changed elsewhere', copy(note));
        }
        const changed = contentChanged(note, fields);
        const flagChanged = FLAGS.some((key) => fields[key] !== undefined && fields[key] !== note[key]);
        if (!changed && !flagChanged) return copy(note);
        let next = { ...note, ...fields, revision: note.revision + 1 };
        if (changed) {
          const timestamp = now();
          remember(note, timestamp);
          next = { ...next, updatedAt: timestamp };
        }
        return writeNote(next, note.revision, { tags: fields.tags !== undefined, body: fields.body !== undefined });
      });
    },

    async history(id) {
      prepare();
      if (!getNote(id)) return null;
      return sql(db, 'SELECT * FROM note_revisions WHERE user_id = ? AND note_id = ? ORDER BY seq DESC').all(userId, id)
        .map(revisionFrom);
    },

    async restore(id, revisionId) {
      validRevisionId(revisionId);
      prepare();
      return transaction(db, () => {
        const note = getNote(id);
        const revision = note && getRevision(id, revisionId);
        if (!revision) return null;
        const fields = { title: revision.title, body: revision.body, renderType: revision.renderType, tags: [...revision.tags] };
        if (!contentChanged(note, fields)) return copy(note);
        const timestamp = now();
        remember(note, timestamp);
        return writeNote({ ...note, ...fields, updatedAt: timestamp, revision: note.revision + 1 }, note.revision,
          { tags: true, body: true });
      });
    },

    // Keeping a version names it and exempts it from the cap and retention.
    async keep(id, revisionId, name) {
      if (!isString(name) || !name.trim()) throw new ValidationError('name must be a non-empty string');
      if (name.trim().length > KEPT_NAME_LIMIT) {
        throw new ValidationError(`name must be at most ${KEPT_NAME_LIMIT} characters`);
      }
      prepare();
      validRevisionId(revisionId);
      if (!getRevision(id, revisionId)) return null;
      sql(db, 'UPDATE note_revisions SET kept = 1, name = ? WHERE user_id = ? AND note_id = ? AND id = ?')
        .run(name.trim(), userId, id, revisionId);
      return copyRevision(getRevision(id, revisionId));
    },

    async unkeep(id, revisionId) {
      prepare();
      validRevisionId(revisionId);
      const revision = getRevision(id, revisionId);
      if (!revision) return null;
      if (revision.kept) {
        sql(db, "UPDATE note_revisions SET kept = 0, name = '' WHERE user_id = ? AND note_id = ? AND id = ?").run(userId, id, revisionId);
      }
      return copyRevision(getRevision(id, revisionId));
    },

    async remove(id) {
      prepare();
      return setState(id, 'deletedAt', now, { onlyIf: (note) => !note.deletedAt }) !== null;
    },

    async recover(id) {
      prepare();
      return setState(id, 'deletedAt', () => null, { onlyIf: (note) => note.deletedAt });
    },

    async archive(id) {
      prepare();
      return setState(id, 'archivedAt', now, { onlyIf: (note) => !note.archivedAt });
    },

    async unarchive(id) {
      prepare();
      return setState(id, 'archivedAt', () => null, { onlyIf: (note) => note.archivedAt });
    },

    // Purging deletes the note's tags, versions, links and preferences with it.
    async purge(id) {
      prepare();
      return sql(db, 'DELETE FROM notes WHERE user_id = ? AND id = ?').run(userId, id).changes > 0;
    },

    async emptyTrash() {
      prepare();
      return { purged: Number(sql(db, 'DELETE FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL').run(userId).changes) };
    },

    async sweep() {
      prepare();
      applyRetention();
    },

    // Every write is committed before its method returns.
    async flush() {},

    async titles() {
      prepare();
      return noteQueries.titles(allNotes());
    },

    async findByTitle(title) {
      if (!titleKey(title)) return null;
      prepare();
      return noteQueries.findByTitle(allNotes(), title);
    },

    async backlinks(id) {
      prepare();
      return noteQueries.backlinks(allNotes(), id);
    },

    // Every image name any body or saved version mentions, including names
    // with no stored image, so an export fails rather than silently omitting one.
    async attachmentsInUse() {
      prepare();
      const bodies = sql(db, 'SELECT body FROM notes WHERE user_id = ? UNION ALL SELECT body FROM note_revisions WHERE user_id = ?')
        .all(userId, userId);
      return attachmentNamesInNotes(bodies);
    },

    async tasks() {
      prepare();
      return noteQueries.tasks(allNotes());
    },

    async tags() {
      prepare();
      return noteQueries.tags(allNotes());
    },

    async exportAll() {
      prepare();
      const notes = readAccountNotes(db, userId);
      return {
        version: 1,
        exportedAt: now(),
        notes: notes.map(({ history, ...note }) => ({
          ...copy(note),
          ...(history.length ? { history: history.map(copyRevision) } : {}),
        })),
      };
    },

    // All-or-nothing: every entry is validated, then everything is written in
    // one transaction. An entry whose id already exists (or appeared earlier
    // in the same import) replaces that note and its versions; the note's
    // preferences are kept.
    async importNotes(input) {
      if (!Array.isArray(input)) throw new ValidationError('notes must be an array');
      const timestamp = now();
      const incoming = input.map((entry, i) => fromImport(entry, i, timestamp));
      incoming.forEach((note, index) => {
        const ids = new Set();
        for (const revision of note.history) {
          if (ids.has(revision.id)) throw new ValidationError(`notes[${index}]: history has a duplicate version id ${revision.id}`);
          ids.add(revision.id);
        }
      });
      prepare();
      return transaction(db, () => {
        let created = 0;
        for (const note of incoming) {
          const existing = getNote(note.id);
          if (existing) {
            note.revision = Math.max(note.revision, existing.revision + 1);
            sql(db, 'DELETE FROM note_revisions WHERE user_id = ? AND note_id = ?').run(userId, note.id);
            writeNote({ ...note }, existing.revision, { tags: true, body: true });
            note.history.forEach((revision, index) => insertRevision(db, userId, note.id, revision, index + 1));
          } else {
            insertNote(db, userId, note);
            created++;
          }
        }
        return { imported: incoming.length, created, updated: incoming.length - created };
      });
    },
  };
}
