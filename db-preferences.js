// Interface preferences for one account, and per note. Values are validated
// against an allow-list so every client reads back something it understands.
// Preferences never change a note's revision, so they cannot cause conflicts.
import { ValidationError } from './store.js';
import { sql, transaction } from './db.js';
import { PAGE_FORMATS } from './src/lib/page-format.js';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const oneOf = (...options) => (value) => options.includes(value);
const boolean = (value) => typeof value === 'boolean';
const view = oneOf('write', 'split', 'preview');
const hex = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const palette = (value) => isPlainObject(value)
  && Object.entries(value).every(([key, colour]) => ['accent', 'bg', 'text'].includes(key) && hex(colour));
const colours = (value) => isPlainObject(value)
  && Object.entries(value).every(([mode, chosen]) => ['light', 'dark'].includes(mode) && palette(chosen));

export const TEXT_SIZES = [100, 112, 125, 140];

export const USER_PREFERENCES = {
  theme: oneOf('system', 'light', 'dark'),
  colors: colours,
  defaultRenderType: oneOf('markdown', 'latex'),
  defaultView: view,
  // Percent of the browser's own size; 112 is the default.
  textSize: oneOf(...TEXT_SIZES),
  spellcheck: boolean,
  autocorrect: boolean,
  tourSeen: boolean,
  tourSampleCreated: boolean,
};
export const NOTE_PREFERENCES = {
  view,
  locked: (value) => typeof value === 'boolean',
  pageFormat: oneOf(...PAGE_FORMATS),
};

function checked(patch, rules) {
  if (!isPlainObject(patch)) throw new ValidationError('Preferences must be a JSON object');
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(rules, key)) throw new ValidationError(`Unknown preference: ${key}`);
    if (value !== null && !rules[key](value)) throw new ValidationError(`Invalid value for preference ${key}`);
  }
  return Object.entries(patch);
}

const decode = (rows) => Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value)]));

export function createDbPreferences(db, userId) {
  const noteExists = (noteId) => Boolean(sql(db, 'SELECT 1 FROM notes WHERE user_id = ? AND id = ?').get(userId, noteId));
  const userValues = () => decode(sql(db, 'SELECT key, value FROM user_preferences WHERE user_id = ? ORDER BY key').all(userId));
  const noteValues = (noteId) => decode(sql(db, 'SELECT key, value FROM note_preferences WHERE user_id = ? AND note_id = ? ORDER BY key')
    .all(userId, noteId));
  const setUser = (key, value) => (value === null
    ? sql(db, 'DELETE FROM user_preferences WHERE user_id = ? AND key = ?').run(userId, key)
    : sql(db, `INSERT INTO user_preferences (user_id, key, value) VALUES (?, ?, ?)
        ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`).run(userId, key, JSON.stringify(value)));
  const setNote = (noteId, key, value) => (value === null
    ? sql(db, 'DELETE FROM note_preferences WHERE user_id = ? AND note_id = ? AND key = ?').run(userId, noteId, key)
    : sql(db, `INSERT INTO note_preferences (user_id, note_id, key, value) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id, note_id, key) DO UPDATE SET value = excluded.value`).run(userId, noteId, key, JSON.stringify(value)));

  function all() {
    const notes = {};
    for (const row of sql(db, 'SELECT note_id, key, value FROM note_preferences WHERE user_id = ? ORDER BY note_id, key').all(userId)) {
      (notes[row.note_id] ??= {})[row.key] = JSON.parse(row.value);
    }
    return { user: userValues(), notes };
  }

  // Adds each valid setting that has no stored value yet; stored values win.
  function adopt(values, rules, insert) {
    const outcome = { imported: [], kept: [], rejected: [] };
    for (const [key, value] of Object.entries(isPlainObject(values) ? values : {})) {
      if (!Object.hasOwn(rules, key) || value === null || !rules[key](value)) outcome.rejected.push(key);
      else if (insert(key, JSON.stringify(value)).changes) outcome.imported.push(key);
      else outcome.kept.push(key);
    }
    return outcome;
  }

  return {
    async get() {
      return all();
    },

    // Sets the given account preferences; null removes one. Returns them all.
    async update(patch) {
      const entries = checked(patch, USER_PREFERENCES);
      transaction(db, () => entries.forEach(([key, value]) => setUser(key, value)));
      return userValues();
    },

    // Same for one note; null when the account has no such note.
    async updateNote(noteId, patch) {
      const entries = checked(patch, NOTE_PREFERENCES);
      return transaction(db, () => {
        if (!noteExists(noteId)) return null;
        entries.forEach(([key, value]) => setNote(noteId, key, value));
        return noteValues(noteId);
      });
    },

    // Preferences a browser kept in localStorage before they moved to the
    // server. Reports, per setting, whether it was imported, kept (a stored
    // value already existed) or rejected (unknown or invalid), and which notes
    // this account does not have.
    async importLocal(input) {
      if (!isPlainObject(input)) throw new ValidationError('Preferences must be a JSON object');
      return transaction(db, () => {
        const user = adopt(input.user, USER_PREFERENCES, (key, value) =>
          sql(db, 'INSERT INTO user_preferences (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(userId, key, value));
        const notes = {};
        const unknownNotes = [];
        for (const [noteId, values] of Object.entries(isPlainObject(input.notes) ? input.notes : {})) {
          if (!noteExists(noteId)) {
            unknownNotes.push(noteId);
            continue;
          }
          notes[noteId] = adopt(values, NOTE_PREFERENCES, (key, value) =>
            sql(db, 'INSERT INTO note_preferences (user_id, note_id, key, value) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
              .run(userId, noteId, key, value));
        }
        return { user, notes, unknownNotes, preferences: all() };
      });
    },
  };
}
