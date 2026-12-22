// Image attachments for notes: files under data/attachments, named by uuid.
// Zero dependencies. The image type comes from the file's magic bytes, never
// from what the client claims, and SVG is deliberately unsupported (scripts
// in an SVG would run in the app's origin if the file were opened directly).
import { link, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ValidationError } from './store.js';

export const TYPES = {
  png: { ext: 'png', mime: 'image/png' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  gif: { ext: 'gif', mime: 'image/gif' },
  webp: { ext: 'webp', mime: 'image/webp' },
};
export const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
export const ATTACHMENT_NAME = /^[0-9a-f-]{36}\.(png|jpg|gif|webp)$/;
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

const startsWith = (buffer, bytes, offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((byte, i) => buffer[offset + i] === byte);
const ascii = (text) => [...text].map((ch) => ch.charCodeAt(0));

// 'png' | 'jpeg' | 'gif' | 'webp' from the file header, or null.
export function detectType(buffer) {
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(buffer, ascii('GIF87a')) || startsWith(buffer, ascii('GIF89a'))) return 'gif';
  if (startsWith(buffer, ascii('RIFF')) && startsWith(buffer, ascii('WEBP'), 8)) return 'webp';
  return null;
}

// Why stored image bytes are not a valid attachment named `name`, or null when
// they are: the bytes must be a supported image whose type matches the name's
// extension, within the size limit.
export function imageProblem(name, bytes, maxBytes = DEFAULT_MAX_BYTES) {
  if (!ATTACHMENT_NAME.test(name)) return 'the name is not <uuid>.<png|jpg|gif|webp>';
  const kind = detectType(bytes);
  if (!kind) return 'the bytes are not a PNG, JPEG, GIF or WebP image';
  if (TYPES[kind].ext !== name.slice(name.lastIndexOf('.') + 1)) return `the bytes are ${kind}, not .${name.slice(name.lastIndexOf('.') + 1)}`;
  if (bytes.length > maxBytes) return `the image is larger than ${maxBytes} bytes`;
  return null;
}

// Backup entries ({ name, data: base64 }) as { name, bytes }, or a
// ValidationError naming the first invalid entry.
export function validateBackupImages(entries, maxBytes = DEFAULT_MAX_BYTES) {
  if (!Array.isArray(entries)) throw new ValidationError('attachments must be an array');
  const seen = new Set();
  return entries.map((entry, index) => {
    const name = entry?.name;
    const encoded = entry?.data;
    if (typeof name !== 'string' || !ATTACHMENT_NAME.test(name) || seen.has(name)
      || typeof encoded !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new ValidationError(`attachments[${index}] is invalid`);
    }
    seen.add(name);
    const bytes = Buffer.from(encoded, 'base64');
    if (imageProblem(name, bytes, maxBytes)) throw new ValidationError(`attachments[${index}] has an invalid image or size`);
    return { name, bytes };
  });
}

export function createAttachments(dir, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const validateBackup = (entries) => validateBackupImages(entries, maxBytes);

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
      await mkdir(dir, { recursive: true });
      const tmp = join(dir, `${name}.tmp`);
      await writeFile(tmp, buffer);
      await rename(tmp, join(dir, name));
      return { name, url: `/attachments/${name}`, type: mime, size: buffer.length };
    },

    // Absolute path for a well-formed attachment name, else null. The name
    // pattern leaves no room for path separators or traversal.
    resolve(name) {
      return ATTACHMENT_NAME.test(name) ? join(dir, name) : null;
    },

    async export(names) {
      const entries = [];
      for (const name of [...names].sort()) {
        const file = this.resolve(name);
        if (!file) throw new ValidationError(`Invalid attachment reference: ${name}`);
        // A missing image must fail the backup rather than produce a file that
        // looks complete but cannot restore the note.
        const bytes = await readFile(file);
        entries.push({ name, data: bytes.toString('base64') });
      }
      return entries;
    },

    // Returns newly installed names so the caller can undo them if importing
    // notes fails. Existing identical files are left alone.
    async restore(entries) {
      const validated = validateBackup(entries);
      const added = [];
      await mkdir(dir, { recursive: true });
      try {
        for (const { name, bytes } of validated) {
          const file = join(dir, name);
          const tmp = join(dir, `${randomUUID()}.tmp`);
          await writeFile(tmp, bytes);
          try {
            try {
              await link(tmp, file);
              added.push(name);
            } catch (err) {
              if (err.code !== 'EEXIST') throw err;
              const existing = await readFile(file);
              if (!existing.equals(bytes)) throw new ValidationError(`Attachment ${name} already exists with different content`);
            }
          } finally {
            await unlink(tmp);
          }
        }
      } catch (err) {
        await this.remove(added);
        throw err;
      }
      return added;
    },

    async remove(names) {
      for (const name of names) {
        const file = this.resolve(name);
        if (file) await unlink(file).catch((err) => { if (err.code !== 'ENOENT') throw err; });
      }
    },

    // Delete attachment files nobody references, but only once they are old
    // enough that an edit in progress can't still be about to reference them.
    async sweep({ inUse, olderThanMs }) {
      let names;
      try {
        names = await readdir(dir);
      } catch (err) {
        if (err.code === 'ENOENT') return { removed: 0 };
        throw err;
      }
      const cutoff = Date.now() - olderThanMs;
      let removed = 0;
      for (const name of names) {
        if (!ATTACHMENT_NAME.test(name) || inUse.has(name)) continue;
        const { mtimeMs } = await stat(join(dir, name));
        if (mtimeMs > cutoff) continue;
        await unlink(join(dir, name));
        removed++;
      }
      return { removed };
    },
  };
}
