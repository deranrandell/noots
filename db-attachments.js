// Image attachments for one account, stored as blobs in the database. Same
// methods as the file-based attachments.js, plus read() for serving.
import { createHash, randomUUID } from 'node:crypto';
import { ATTACHMENT_NAME, DEFAULT_MAX_BYTES, detectType, TYPES, validateBackupImages } from './attachments.js';
import { ValidationError } from './store.js';
import { linkNewImages, sql, transaction } from './db.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const asBuffer = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
const MIME_BY_EXT = Object.fromEntries(Object.values(TYPES).map(({ ext, mime }) => [ext, mime]));

// Stores validated image bytes; the caller has checked them. `createdAt` is in
// epoch ms and starts the sweep's grace period.
export function insertImage(db, userId, name, bytes, createdAt) {
  sql(db, 'INSERT INTO attachments (user_id, name, mime, size, sha256, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, name, MIME_BY_EXT[name.slice(name.lastIndexOf('.') + 1)], bytes.length, sha256(bytes), createdAt, bytes);
}

export function createDbAttachments(db, userId, { maxBytes = DEFAULT_MAX_BYTES, now = Date.now } = {}) {
  const stored = (name) => sql(db, 'SELECT data FROM attachments WHERE user_id = ? AND name = ?').get(userId, name);

  return {
    maxBytes,

    async save(buffer) {
      if (buffer.length > maxBytes) {
        const limit = Math.max(1, Math.round(maxBytes / 1024 / 1024));
        throw new ValidationError(`Image is too large (the limit is ${limit} MB)`);
      }
      const kind = detectType(buffer);
      if (!kind) throw new ValidationError('Only PNG, JPEG, GIF and WebP images are supported');
      const { ext, mime } = TYPES[kind];
      const name = `${randomUUID()}.${ext}`;
      insertImage(db, userId, name, buffer, now());
      return { name, url: `/attachments/${name}`, type: mime, size: buffer.length };
    },

    // { type, bytes } for a well-formed name this account owns, else null.
    async read(name) {
      if (!ATTACHMENT_NAME.test(name)) return null;
      const row = sql(db, 'SELECT mime, data FROM attachments WHERE user_id = ? AND name = ?').get(userId, name);
      return row ? { type: row.mime, bytes: asBuffer(row.data) } : null;
    },

    async export(names) {
      const entries = [];
      for (const name of [...names].sort()) {
        if (!ATTACHMENT_NAME.test(name)) throw new ValidationError(`Invalid attachment reference: ${name}`);
        // A missing image must fail the backup rather than produce a file that
        // looks complete but cannot restore the note.
        const row = stored(name);
        if (!row) throw new Error(`Attachment ${name} is missing`);
        entries.push({ name, data: asBuffer(row.data).toString('base64') });
      }
      return entries;
    },

    // Adds backup images in one transaction and returns the newly added names.
    // Existing identical images are left alone; different bytes under an
    // existing name reject the whole restore.
    async restore(entries) {
      const validated = validateBackupImages(entries, maxBytes);
      return transaction(db, () => {
        const added = [];
        for (const { name, bytes } of validated) {
          const existing = stored(name);
          if (existing) {
            if (!asBuffer(existing.data).equals(bytes)) throw new ValidationError(`Attachment ${name} already exists with different content`);
            continue;
          }
          insertImage(db, userId, name, bytes, now());
          added.push(name);
        }
        linkNewImages(db, userId, added);
        return added;
      });
    },

    // Undoes a restore. An image a note or version uses is kept.
    async remove(names) {
      transaction(db, () => {
        for (const name of names) {
          sql(db, `DELETE FROM attachments WHERE user_id = ? AND name = ?
            AND NOT EXISTS (SELECT 1 FROM note_attachments WHERE user_id = ? AND attachment = ?)
            AND NOT EXISTS (SELECT 1 FROM revision_attachments WHERE user_id = ? AND attachment = ?)`)
            .run(userId, name, userId, name, userId, name);
        }
      });
    },

    // Delete images no note or saved version links to, once older than the
    // grace period so an edit in progress can still reference a new upload.
    // `inUse` (names mentioned in any body) is honoured as well.
    async sweep({ inUse = new Set(), olderThanMs }) {
      const cutoff = now() - olderThanMs;
      return transaction(db, () => {
        const unused = sql(db, `SELECT name FROM attachments a WHERE user_id = ? AND created_at <= ?
          AND NOT EXISTS (SELECT 1 FROM note_attachments l WHERE l.user_id = a.user_id AND l.attachment = a.name)
          AND NOT EXISTS (SELECT 1 FROM revision_attachments l WHERE l.user_id = a.user_id AND l.attachment = a.name)`)
          .all(userId, cutoff).map((row) => row.name).filter((name) => !inUse.has(name));
        for (const name of unused) sql(db, 'DELETE FROM attachments WHERE user_id = ? AND name = ?').run(userId, name);
        return { removed: unused.length };
      });
    },
  };
}
