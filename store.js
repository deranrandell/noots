import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { extractTasks, extractWikiLinks } from './src/lib/markdown.js';
import { normaliseTag } from './src/lib/tags.js';

export class ValidationError extends Error {}

// Thrown when an update's precondition (the revision the caller last saw) no
// longer holds; carries the current note so the caller can show or merge it.
export class ConflictError extends Error {
  constructor(message, note) {
    super(message);
    this.note = note;
  }
}

const SNIPPET_LENGTH = 140;
const SNIPPET_LEAD = 40;
// At most this many ordinary (not kept) revisions are held per note.
export const HISTORY_LIMIT = 30;
// Ordinary revisions and trashed notes are dropped once older than this.
export const HISTORY_RETENTION_DAYS = 7;
export const TRASH_RETENTION_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const KEPT_NAME_LIMIT = 120;
// "/attachments/<uuid>.<ext>" as written into note bodies by the editor.
const ATTACHMENT_REF = /\/attachments\/([0-9a-f-]{36}\.(?:png|jpg|gif|webp))\b/g;

export function attachmentNamesInNotes(notes) {
  const names = new Set();
  const scan = (body) => {
    if (typeof body !== 'string') return;
    for (const match of body.matchAll(ATTACHMENT_REF)) names.add(match[1]);
  };
  for (const note of notes) {
    scan(note?.body);
    if (Array.isArray(note?.history)) for (const revision of note.history) scan(revision?.body);
  }
  return names;
}

export const isString = (value) => typeof value === 'string';
export const validRevision = (value) => Number.isSafeInteger(value) && value > 0;
export const validRenderType = (value) => value === 'markdown' || value === 'latex';

// Apply the same tag rule as the client, then drop empties and duplicates.
export function normaliseTags(tags) {
  const out = [];
  for (const raw of tags) {
    const tag = normaliseTag(raw);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

const FIELDS = {
  title: { valid: isString, type: 'a string', empty: () => '' },
  body: { valid: isString, type: 'a string', empty: () => '' },
  renderType: { valid: validRenderType, type: 'markdown or latex', empty: () => 'markdown' },
  tags: {
    valid: (value) => Array.isArray(value) && value.every(isString),
    type: 'an array of strings',
    empty: () => [],
    clean: normaliseTags,
  },
  pinned: { valid: (value) => typeof value === 'boolean', type: 'a boolean', empty: () => false },
  favorite: { valid: (value) => typeof value === 'boolean', type: 'a boolean', empty: () => false },
};
// Flags that can change without counting as an edit (no new updatedAt or history).
export const FLAGS = ['pinned', 'favorite'];

export function pickFields(input, { partial }) {
  const out = {};
  for (const [key, { valid, type, empty, clean }] of Object.entries(FIELDS)) {
    const value = input?.[key];
    if (value === undefined) {
      if (!partial) out[key] = empty();
      continue;
    }
    if (!valid(value)) throw new ValidationError(`${key} must be ${type}`);
    out[key] = clean ? clean(value) : value;
  }
  return out;
}

export const validDate = (value) => (isString(value) && !Number.isNaN(Date.parse(value)) ? value : undefined);

export const copyRevision = (revision) => ({ ...revision, tags: [...revision.tags] });

// Enforce HISTORY_LIMIT on ordinary revisions (oldest first) while leaving
// kept revisions alone; `revisions` is in chronological order.
export function capHistory(revisions) {
  let ordinary = revisions.filter((revision) => !revision.kept).length;
  return revisions.filter((revision) => revision.kept || ordinary-- <= HISTORY_LIMIT);
}

function parseHistory(value, { strict = false, savedAt } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    if (strict) throw new ValidationError('history must be an array');
    return [];
  }
  const revisions = [];
  for (const [index, revision] of value.entries()) {
    const valid = revision !== null && typeof revision === 'object' && !Array.isArray(revision)
      && isString(revision.id) && revision.id
      && validDate(revision.createdAt)
      && (revision.savedAt === undefined || validDate(revision.savedAt))
      && (revision.kept === undefined || typeof revision.kept === 'boolean')
      && (revision.name === undefined || isString(revision.name))
      && isString(revision.title) && isString(revision.body)
      && (revision.renderType === undefined || validRenderType(revision.renderType))
      && Array.isArray(revision.tags) && revision.tags.every(isString);
    if (!valid) {
      if (strict) throw new ValidationError(`history[${index}] is invalid`);
      continue;
    }
    const kept = revision.kept === true;
    revisions.push({
      id: revision.id,
      createdAt: revision.createdAt,
      // Files from before savedAt existed leave it undefined; load() fills it in.
      savedAt: validDate(revision.savedAt) ?? savedAt,
      kept,
      name: kept ? (revision.name ?? '').trim().slice(0, KEPT_NAME_LIMIT) : '',
      title: revision.title,
      body: revision.body,
      renderType: revision.renderType ?? 'markdown',
      tags: normaliseTags(revision.tags),
    });
  }
  return capHistory(revisions);
}

// Fill in fields missing from notes written by older versions (or hand edits).
function fromDisk(note) {
  return {
    ...note,
    title: isString(note.title) ? note.title : '',
    body: isString(note.body) ? note.body : '',
    renderType: validRenderType(note.renderType) ? note.renderType : 'markdown',
    tags: Array.isArray(note.tags) ? normaliseTags(note.tags.filter(isString)) : [],
    pinned: note.pinned === true,
    favorite: note.favorite === true,
    revision: validRevision(note.revision) ? note.revision : 1,
    deletedAt: validDate(note.deletedAt) ?? null,
    archivedAt: validDate(note.archivedAt) ?? null,
    history: parseHistory(note.history),
  };
}

export const copy = (note) => ({
  id: note.id,
  title: note.title,
  body: note.body,
  renderType: note.renderType,
  tags: [...note.tags],
  pinned: note.pinned,
  favorite: note.favorite,
  revision: note.revision,
  createdAt: note.createdAt,
  updatedAt: note.updatedAt,
  deletedAt: note.deletedAt,
  archivedAt: note.archivedAt,
});

export const contentChanged = (note, fields) =>
  (fields.title !== undefined && fields.title !== note.title)
  || (fields.body !== undefined && fields.body !== note.body)
  || (fields.renderType !== undefined && fields.renderType !== note.renderType)
  || (fields.tags !== undefined && (fields.tags.length !== note.tags.length
    || fields.tags.some((tag, i) => tag !== note.tags[i])));

function remember(note, timestamp) {
  note.history.push({
    id: randomUUID(),
    createdAt: note.updatedAt,
    savedAt: timestamp,
    kept: false,
    name: '',
    title: note.title,
    body: note.body,
    renderType: note.renderType,
    tags: [...note.tags],
  });
  note.history = capHistory(note.history);
}

// The stored revision (not a copy) with this id on this note, or null.
function findRevision(notes, id, revisionId) {
  if (!isString(revisionId) || !revisionId) {
    throw new ValidationError('revisionId must be a non-empty string');
  }
  const note = notes.find((n) => n.id === id);
  return note?.history.find((entry) => entry.id === revisionId) ?? null;
}

// Absent or null means "not set"; anything else must be a parseable date.
function parseOptionalDate(value, field) {
  if (value === undefined || value === null) return null;
  if (validDate(value)) return value;
  throw new ValidationError(`${field} must be an ISO date string or null`);
}

// Validate one import entry; `index` is used in error messages.
export function fromImport(input, index, timestamp) {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new ValidationError('must be an object');
    }
    return {
      id: isString(input.id) && input.id ? input.id : randomUUID(),
      ...pickFields(input, { partial: false }),
      createdAt: validDate(input.createdAt) ?? timestamp,
      updatedAt: validDate(input.updatedAt) ?? timestamp,
      revision: validRevision(input.revision) ? input.revision : 1,
      deletedAt: parseOptionalDate(input.deletedAt, 'deletedAt'),
      archivedAt: parseOptionalDate(input.archivedAt, 'archivedAt'),
      history: parseHistory(input.history, { strict: true, savedAt: timestamp }),
    };
  } catch (err) {
    if (err instanceof ValidationError) throw new ValidationError(`notes[${index}]: ${err.message}`);
    throw err;
  }
}

// A note matches when it carries every selected tag and every search term.
function matches(note, terms, tags) {
  if (!tags.every((tag) => note.tags.includes(tag))) return false;
  // Newline-joined so a term can't match across two fields.
  const text = [note.title, note.body, ...note.tags].join('\n').toLowerCase();
  return terms.every((term) => text.includes(term));
}

// Collapse whitespace and cut a ~140 char window, starting a little before the
// first body match of any search term when there is one.
function snippet(body, terms) {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text.length <= SNIPPET_LENGTH) return text;
  const lower = text.toLowerCase();
  const hits = terms.map((term) => lower.indexOf(term)).filter((i) => i !== -1);
  const first = hits.length ? Math.min(...hits) : 0;
  let start = Math.min(Math.max(0, first - SNIPPET_LEAD), text.length - SNIPPET_LENGTH);
  // Don't split a surrogate pair (e.g. an emoji) at either edge.
  if (/[\uDC00-\uDFFF]/.test(text[start])) start++;
  let end = start + SNIPPET_LENGTH;
  if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

const time = (note) => Date.parse(note.updatedAt) || 0;
const byPinnedThenRecent = (a, b) => b.pinned - a.pinned || time(b) - time(a);
const live = (notes) => notes.filter((note) => !note.deletedAt);
// Notes that belong in the main list: neither trashed nor archived.
const active = (notes) => notes.filter((note) => !note.deletedAt && !note.archivedAt);
const byDeleted = (a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt);
const summary = (note, terms) => ({
  id: note.id,
  title: note.title,
  tags: [...note.tags],
  pinned: note.pinned,
  favorite: note.favorite,
  renderType: note.renderType,
  previewSource: note.body.slice(0, 1000),
  snippet: snippet(note.body, terms),
  updatedAt: note.updatedAt,
});
// Case-insensitive, whitespace-trimmed title used for wiki-link lookups.
export const titleKey = (title) => (isString(title) ? title.trim().toLowerCase() : '');

// Read-only questions about a set of full notes (tags included). The JSON-file
// store and the SQLite store both answer them here, so their results match.
export const noteQueries = {
  // Live, unarchived notes by default; `trash: true` lists the trash instead
  // (newest deletion first), `archived: true` the archive, and
  // `favorites: true` narrows the main list to favourite notes.
  // `tags` (or a single `tag`) narrows to notes carrying all of them.
  list(notes, { q = '', tag = '', tags = [], trash = false, archived = false, favorites = false } = {}) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const wanted = normaliseTags([tag, ...tags]);
    const found = notes.filter((note) => Boolean(note.deletedAt) === trash
      && (trash || Boolean(note.archivedAt) === archived)
      && (!favorites || (note.favorite && !note.deletedAt && !note.archivedAt))
      && matches(note, terms, wanted));
    if (trash) {
      return found.sort(byDeleted).map((note) => ({ ...summary(note, terms), deletedAt: note.deletedAt }));
    }
    if (archived) {
      return found.sort(byPinnedThenRecent).map((note) => ({ ...summary(note, terms), archivedAt: note.archivedAt }));
    }
    return found.sort(byPinnedThenRecent).map((note) => summary(note, terms));
  },

  // Live notes with a non-blank title, in list order: the targets wiki links can resolve to.
  titles(notes) {
    return live(notes)
      .filter((note) => note.title.trim())
      .sort(byPinnedThenRecent)
      .map((note) => ({ id: note.id, title: note.title }));
  },

  // Case-insensitive, whitespace-trimmed title match; the most recently edited note wins.
  findByTitle(notes, title) {
    const wanted = titleKey(title);
    if (!wanted) return null;
    const [note] = live(notes)
      .filter((n) => n.title.trim().toLowerCase() === wanted)
      .sort((a, b) => time(b) - time(a));
    return note ? copy(note) : null;
  },

  // Live notes (other than the note itself) whose body wiki-links to this note's title.
  backlinks(notes, id) {
    const target = notes.find((n) => n.id === id);
    if (!target) return null;
    const wanted = target.title.trim().toLowerCase();
    if (!wanted) return [];
    return live(notes)
      .filter((note) => note.id !== id && note.renderType === 'markdown'
        && extractWikiLinks(note.body).some((title) => title.toLowerCase() === wanted))
      .sort(byPinnedThenRecent)
      .map((note) => summary(note, []));
  },

  // Every checklist item in every active note, in the same order as list().
  tasks(notes) {
    return active(notes)
      .filter((note) => note.renderType === 'markdown')
      .sort(byPinnedThenRecent)
      .flatMap((note) => extractTasks(note.body)
        .map((task) => ({ noteId: note.id, noteTitle: note.title, ...task })));
  },

  tags(notes) {
    const counts = new Map();
    for (const note of active(notes)) {
      for (const name of note.tags) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  },
};

// JSON-file backed note store. Notes are cached in memory after the first
// read; writes are serialised and go through a temp file + rename so a crash
// mid-write can't leave a truncated data file.
export function createStore(filePath, { now = () => new Date().toISOString() } = {}) {
  let loading;
  let writing = Promise.resolve();

  // Retention is applied when the file is first read and again by sweep():
  // trash older than TRASH_RETENTION_DAYS and ordinary (not kept) revisions
  // older than HISTORY_RETENTION_DAYS are dropped. Revisions written before
  // savedAt existed are stamped with the current time, so they start a fresh
  // window instead of vanishing. Mutates `notes` in place and reports whether
  // anything changed; `now` is only consulted when there is something to do.
  function applyRetention(notes) {
    const pending = notes.some((note) => note.deletedAt
      || note.history.some((revision) => !revision.kept || !revision.savedAt));
    if (!pending) return false;
    const timestamp = now();
    const current = Date.parse(timestamp);
    const trashCutoff = current - TRASH_RETENTION_DAYS * DAY_MS;
    const historyCutoff = current - HISTORY_RETENTION_DAYS * DAY_MS;
    let changed = false;
    const kept = notes.filter((note) => {
      if (note.deletedAt && Date.parse(note.deletedAt) < trashCutoff) return false;
      for (const revision of note.history) {
        if (!revision.savedAt) {
          revision.savedAt = timestamp;
          changed = true;
        }
      }
      const history = note.history.filter((revision) => revision.kept || Date.parse(revision.savedAt) >= historyCutoff);
      if (history.length !== note.history.length) {
        note.history = history;
        changed = true;
      }
      return true;
    });
    if (kept.length !== notes.length) {
      notes.splice(0, notes.length, ...kept);
      changed = true;
    }
    return changed;
  }

  function load() {
    loading ??= readFile(filePath, 'utf8')
      .then(async (text) => {
        const raw = JSON.parse(text);
        const notes = raw.map(fromDisk);
        // Files from before archiving or favourites existed are rewritten so the fields are persisted.
        const legacy = raw.some((note) => note?.archivedAt === undefined || note?.favorite === undefined
          || !validRevision(note?.revision) || !validRenderType(note?.renderType));
        if (applyRetention(notes) || legacy) await save(notes);
        return notes;
      })
      .catch((err) => {
        if (err.code === 'ENOENT') return [];
        loading = undefined;
        throw err;
      });
    return loading;
  }

  function save(notes) {
    writing = writing
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(filePath), { recursive: true });
        const tmp = `${filePath}.tmp`;
        await writeFile(tmp, JSON.stringify(notes, null, 2));
        await rename(tmp, filePath);
      });
    return writing;
  }

  return {
    async list(options) {
      return noteQueries.list(await load(), options);
    },

    async get(id) {
      const note = (await load()).find((n) => n.id === id);
      return note ? copy(note) : null;
    },

    async create(input) {
      const fields = pickFields(input, { partial: false });
      const notes = await load();
      const timestamp = now();
      const note = {
        id: randomUUID(),
        ...fields,
        createdAt: timestamp,
        updatedAt: timestamp,
        revision: 1,
        deletedAt: null,
        archivedAt: null,
        history: [],
      };
      notes.push(note);
      await save(notes);
      return copy(note);
    },

    // Pinning alone doesn't count as an edit, so it doesn't reorder by recency.
    // With `ifRevision`, the update only applies if the note still has that
    // revision; otherwise a ConflictError carries the current note.
    async update(id, input, { ifRevision } = {}) {
      const fields = pickFields(input, { partial: true });
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      if (!note) return null;
      if (ifRevision !== undefined && ifRevision !== String(note.revision)) {
        throw new ConflictError('Note was changed elsewhere', copy(note));
      }
      const changed = contentChanged(note, fields);
      const flagChanged = FLAGS.some((key) => fields[key] !== undefined && fields[key] !== note[key]);
      if (!changed && !flagChanged) return copy(note);
      if (changed) {
        const timestamp = now();
        remember(note, timestamp);
        Object.assign(note, fields, { updatedAt: timestamp });
      } else {
        Object.assign(note, fields);
      }
      note.revision++;
      await save(notes);
      return copy(note);
    },

    async history(id) {
      const note = (await load()).find((n) => n.id === id);
      return note ? note.history.map(copyRevision).reverse() : null;
    },

    async restore(id, revisionId) {
      if (!isString(revisionId) || !revisionId) {
        throw new ValidationError('revisionId must be a non-empty string');
      }
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      const revision = note?.history.find((entry) => entry.id === revisionId);
      if (!revision) return null;
      const fields = { title: revision.title, body: revision.body, renderType: revision.renderType, tags: [...revision.tags] };
      if (contentChanged(note, fields)) {
        const timestamp = now();
        remember(note, timestamp);
        Object.assign(note, fields, { updatedAt: timestamp });
        note.revision++;
        await save(notes);
      }
      return copy(note);
    },

    // Keeping a revision names it and exempts it from both the version cap and
    // the retention window. Keeping an already kept revision renames it.
    async keep(id, revisionId, name) {
      if (!isString(name) || !name.trim()) throw new ValidationError('name must be a non-empty string');
      if (name.trim().length > KEPT_NAME_LIMIT) {
        throw new ValidationError(`name must be at most ${KEPT_NAME_LIMIT} characters`);
      }
      const notes = await load();
      const revision = findRevision(notes, id, revisionId);
      if (!revision) return null;
      Object.assign(revision, { kept: true, name: name.trim() });
      await save(notes);
      return copyRevision(revision);
    },

    // An un-kept revision is ordinary again. Nothing is removed right away; it
    // is simply subject to the cap and retention like any other revision.
    async unkeep(id, revisionId) {
      const notes = await load();
      const revision = findRevision(notes, id, revisionId);
      if (!revision) return null;
      if (revision.kept) {
        Object.assign(revision, { kept: false, name: '' });
        await save(notes);
      }
      return copyRevision(revision);
    },

    // Deleting moves a note to the trash; `purge` and `emptyTrash` are permanent.
    async remove(id) {
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      if (!note) return false;
      if (!note.deletedAt) {
        note.deletedAt = now();
        note.revision++;
        await save(notes);
      }
      return true;
    },

    async recover(id) {
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      if (!note) return null;
      if (note.deletedAt) {
        note.deletedAt = null;
        note.revision++;
        await save(notes);
      }
      return copy(note);
    },

    // Archiving puts a note away without starting the trash timer. Like
    // pinning it is not an edit, so updatedAt (and the conflict check) are
    // untouched. A trashed archived note returns to the archive on recover.
    async archive(id) {
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      if (!note) return null;
      if (!note.archivedAt) {
        note.archivedAt = now();
        note.revision++;
        await save(notes);
      }
      return copy(note);
    },

    async unarchive(id) {
      const notes = await load();
      const note = notes.find((n) => n.id === id);
      if (!note) return null;
      if (note.archivedAt) {
        note.archivedAt = null;
        note.revision++;
        await save(notes);
      }
      return copy(note);
    },

    async purge(id) {
      const notes = await load();
      const index = notes.findIndex((n) => n.id === id);
      if (index === -1) return false;
      notes.splice(index, 1);
      await save(notes);
      return true;
    },

    async emptyTrash() {
      const notes = await load();
      const kept = live(notes);
      const purged = notes.length - kept.length;
      if (purged) {
        notes.splice(0, notes.length, ...kept);
        await save(notes);
      }
      return { purged };
    },

    // Re-applies retention to the loaded notes (see applyRetention). The
    // server calls this periodically so a long-running instance keeps up.
    async sweep() {
      const notes = await load();
      if (applyRetention(notes)) await save(notes);
    },

    // Resolves once every queued write has reached disk, so the file can be
    // copied or moved safely.
    async flush() {
      await writing;
    },

    async titles() {
      return noteQueries.titles(await load());
    },

    async findByTitle(title) {
      if (!titleKey(title)) return null;
      return noteQueries.findByTitle(await load(), title);
    },

    async backlinks(id) {
      return noteQueries.backlinks(await load(), id);
    },

    // Names of every attachment referenced by any note, trashed notes and
    // history included, so recover/restore never points at a deleted file.
    async attachmentsInUse() {
      return attachmentNamesInNotes(await load());
    },

    async tasks() {
      return noteQueries.tasks(await load());
    },

    async tags() {
      return noteQueries.tags(await load());
    },

    async exportAll() {
      const notes = await load();
      return {
        version: 1,
        exportedAt: now(),
        notes: notes.map((note) => ({
          ...copy(note),
          ...(note.history.length ? { history: note.history.map(copyRevision) } : {}),
        })),
      };
    },

    // All-or-nothing: every entry is validated before anything is changed. An
    // entry whose id already exists (or appeared earlier in the same import)
    // replaces that note; any other non-empty id is kept as given.
    async importNotes(input) {
      if (!Array.isArray(input)) throw new ValidationError('notes must be an array');
      const timestamp = now();
      const incoming = input.map((entry, i) => fromImport(entry, i, timestamp));
      const notes = await load();
      const next = [...notes];
      const positions = new Map(next.map((note, i) => [note.id, i]));
      let created = 0;
      for (const note of incoming) {
        if (positions.has(note.id)) {
          note.revision = Math.max(note.revision, next[positions.get(note.id)].revision + 1);
          next[positions.get(note.id)] = note;
        } else {
          positions.set(note.id, next.push(note) - 1);
          created++;
        }
      }
      await save(next);
      notes.splice(0, notes.length, ...next);
      return { imported: incoming.length, created, updated: incoming.length - created };
    },
  };
}
