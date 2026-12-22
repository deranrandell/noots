// Imports the JSON-file data format into the SQLite database without changing
// the source files:
//   DATA_DIR/accounts.json                users and sessions
//   DATA_DIR/users/<id>/notes.json        each account's notes with history
//   DATA_DIR/users/<id>/attachments/*     each account's images
// Nothing is dropped silently. Data that cannot be stored exactly stops the
// import with a report; harmless differences are listed as warnings.
//
// Dry run:  DATA_DIR=/path npm run migrate:db -- --dry-run
// Import:   DATA_DIR=/path npm run migrate:db   (the server also does this on its first start)
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chmod, link, lstat, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { ATTACHMENT_NAME, DEFAULT_MAX_BYTES, imageProblem } from './attachments.js';
import {
  attachmentNamesInNotes, HISTORY_LIMIT, isString, KEPT_NAME_LIMIT, normaliseTags, validDate, validRenderType, validRevision,
} from './store.js';
import { DB_FILE, openDatabase, sql, transaction } from './db.js';
import { insertNote, readAccountNotes } from './db-store.js';
import { insertImage } from './db-attachments.js';
import { sessionTokenHash } from './accounts.js';

export class LegacyImportError extends Error {
  constructor(message, report) {
    super(message);
    this.report = report;
  }
}

const NOTE_FIELDS = new Set(['id', 'title', 'body', 'renderType', 'tags', 'pinned', 'favorite', 'revision',
  'createdAt', 'updatedAt', 'deletedAt', 'archivedAt', 'history']);
const VERSION_FIELDS = new Set(['id', 'createdAt', 'savedAt', 'kept', 'name', 'title', 'body', 'renderType', 'tags']);
const USER_FIELDS = new Set(['id', 'email', 'salt', 'passwordHash']);
const ACCOUNT_ID = /^[0-9a-f-]{36}$/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isTemporary = (name) => name.endsWith('.tmp');
const posix = (path) => path.split(sep).join('/');

function newReport() {
  const report = {
    ok: true,
    errors: [],
    warnings: [],
    users: [],
    totals: { users: 0, sessions: 0, skippedSessions: 0, notes: 0, revisions: 0, keptRevisions: 0, attachments: 0, attachmentBytes: 0 },
  };
  return {
    report,
    error(path, message) { report.errors.push({ path, message }); report.ok = false; },
    warn(path, message) { report.warnings.push({ path, message }); },
    errorCount: () => report.errors.length,
  };
}

export function formatReport(report, heading) {
  const t = report.totals;
  const lines = [heading,
    `  accounts: ${t.users}, notes: ${t.notes}, saved versions: ${t.revisions} (${t.keptRevisions} kept), `
    + `images: ${t.attachments} (${t.attachmentBytes} bytes), sign-ins kept: ${t.sessions} (${t.skippedSessions} expired or invalid)`];
  if (report.errors.length) {
    lines.push('Problems that stop the import (fix them, then start again; nothing was written):');
    for (const { path, message } of report.errors) lines.push(`  - ${path}: ${message}`);
  }
  if (report.warnings.length) {
    lines.push('Warnings:');
    for (const { path, message } of report.warnings) lines.push(`  - ${path}: ${message}`);
  }
  return lines.join('\n');
}

// The legacy files under `root`, as { 'relative/path': { size, sha256? } },
// or null when there are none. JSON files are hashed; images have immutable
// names, so their size is enough to notice one added or replaced later.
// Interrupted writes (*.tmp) are ignored.
export async function legacyFingerprint(root, entries = ['accounts.json', 'users']) {
  const files = {};
  const visit = async (path) => {
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (info.isDirectory()) {
      for (const name of (await readdir(path)).sort()) await visit(join(path, name));
    } else if (info.isFile() && !isTemporary(path)) {
      files[posix(relative(root, path))] = path.endsWith('.json')
        ? { size: info.size, sha256: sha256(await readFile(path)) } : { size: info.size };
    }
  };
  for (const entry of entries) await visit(join(root, entry));
  return Object.keys(files).length ? files : null;
}

function fingerprintChanges(recorded, current) {
  const changes = [];
  for (const [path, file] of Object.entries(current ?? {})) {
    const before = recorded?.[path];
    if (!before) changes.push(`${path} was added`);
    else if (before.size !== file.size || before.sha256 !== file.sha256) changes.push(`${path} changed`);
  }
  return changes;
}

async function readJson(path, where, issues) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    issues.error(where, `is not valid JSON (${error.message})`);
    return undefined;
  }
}

// Validates a notes.json array exactly. Missing fields from older formats get
// the values the app already showed for them; anything present but unusable
// is an error, because storing it would change or lose data.
function readNotes(raw, where, issues, migratedAt) {
  if (!Array.isArray(raw)) {
    issues.error(where, 'must hold a JSON array of notes');
    return [];
  }
  const missing = new Map();
  const counts = { tags: 0, names: 0, stamped: 0 };
  const overCap = [];
  const ids = new Set();
  const notes = [];
  raw.forEach((input, index) => {
    const label = `notes[${index}]${isObject(input) && isString(input.id) && input.id ? ` (id ${input.id})` : ''}`;
    const fail = (message) => issues.error(where, `${label} ${message}`);
    const before = issues.errorCount();
    if (!isObject(input)) return fail('is not a note object');
    const extra = Object.keys(input).filter((key) => !NOTE_FIELDS.has(key));
    if (extra.length) fail(`has fields noot does not store: ${extra.join(', ')}`);
    if (!isString(input.id) || !input.id) fail('has no id');
    else if (ids.has(input.id)) fail('repeats an id used earlier in the file');
    else ids.add(input.id);
    const field = (key, valid, fallback, rule) => {
      if (input[key] === undefined) {
        missing.set(key, (missing.get(key) ?? 0) + 1);
        return fallback;
      }
      if (!valid(input[key])) {
        fail(`${key} must be ${rule}`);
        return fallback;
      }
      return input[key];
    };
    const optionalDate = (key) => field(key, (value) => value === null || Boolean(validDate(value)), null, 'a date or null');
    const tagList = (value, onFail) => {
      if (!Array.isArray(value) || !value.every(isString)) return onFail();
      const tags = normaliseTags(value);
      if (!isDeepStrictEqual(tags, value)) counts.tags++;
      return tags;
    };
    const note = {
      id: input.id,
      title: field('title', isString, '', 'a string'),
      body: field('body', isString, '', 'a string'),
      renderType: field('renderType', validRenderType, 'markdown', 'markdown or latex'),
      tags: input.tags === undefined ? (missing.set('tags', (missing.get('tags') ?? 0) + 1), [])
        : tagList(input.tags, () => (fail('tags must be an array of strings'), [])),
      pinned: field('pinned', (value) => typeof value === 'boolean', false, 'true or false'),
      favorite: field('favorite', (value) => typeof value === 'boolean', false, 'true or false'),
      revision: field('revision', validRevision, 1, 'a positive whole number'),
      createdAt: optionalDate('createdAt'),
      updatedAt: optionalDate('updatedAt'),
      deletedAt: optionalDate('deletedAt'),
      archivedAt: optionalDate('archivedAt'),
      history: [],
    };
    const history = field('history', Array.isArray, [], 'an array');
    const versionIds = new Set();
    history.forEach((version, i) => {
      const vfail = (message) => fail(`history[${i}] ${message}`);
      if (!isObject(version)) return vfail('is not a saved version');
      const extraKeys = Object.keys(version).filter((key) => !VERSION_FIELDS.has(key));
      if (extraKeys.length) vfail(`has fields noot does not store: ${extraKeys.join(', ')}`);
      if (!isString(version.id) || !version.id) vfail('has no id');
      else if (versionIds.has(version.id)) vfail('repeats a version id used earlier in this note');
      else versionIds.add(version.id);
      if (!validDate(version.createdAt)) vfail('createdAt must be a date');
      if (version.savedAt !== undefined && !validDate(version.savedAt)) vfail('savedAt must be a date');
      if (version.kept !== undefined && typeof version.kept !== 'boolean') vfail('kept must be true or false');
      if (version.name !== undefined && !isString(version.name)) vfail('name must be a string');
      if (!isString(version.title)) vfail('title must be a string');
      if (!isString(version.body)) vfail('body must be a string');
      if (version.renderType !== undefined && !validRenderType(version.renderType)) vfail('renderType must be markdown or latex');
      const tags = tagList(version.tags, () => (vfail('tags must be an array of strings'), []));
      const kept = version.kept === true;
      const rawName = isString(version.name) ? version.name : '';
      // The app shows a kept version's name trimmed and an ordinary version unnamed.
      const name = kept ? rawName.trim().slice(0, KEPT_NAME_LIMIT) : '';
      if (name !== rawName) counts.names++;
      if (version.savedAt === undefined) counts.stamped++;
      note.history.push({
        id: version.id, createdAt: version.createdAt, savedAt: version.savedAt ?? migratedAt, kept, name,
        title: version.title, body: version.body, renderType: version.renderType ?? 'markdown', tags,
      });
    });
    if (note.history.filter((version) => !version.kept).length > HISTORY_LIMIT) overCap.push(note.id);
    if (issues.errorCount() === before) notes.push(note);
  });
  if (missing.size) {
    issues.warn(where, `filled fields that older notes lack with the values noot already showed: ${
      [...missing].map(([key, count]) => `${key} (${count})`).join(', ')}`);
  }
  if (counts.tags) issues.warn(where, `${counts.tags} tag lists were normalised the way noot already displayed them`);
  if (counts.names) issues.warn(where, `${counts.names} version names were trimmed or cleared the way noot already displayed them`);
  if (counts.stamped) {
    issues.warn(where, `${counts.stamped} saved versions had no savedAt; they were stamped with the migration time, as the previous server did on load`);
  }
  if (overCap.length) {
    issues.warn(where, `notes ${overCap.join(', ')} hold more than ${HISTORY_LIMIT} ordinary saved versions; all were imported, and the usual limit of ${HISTORY_LIMIT} applies at the next edit`);
  }
  return notes;
}

// Reads one account's notes.json and attachments/ under `dir`. `prefix` is
// the path shown in the report. Images that fail validation are never stored:
// one a note uses stops the import, an unused one is reported and skipped.
async function readNotesFolder(dir, prefix, issues, { migratedAt, maxBytes, requireNotes = false }) {
  const where = (name) => (prefix ? `${prefix}/${name}` : name);
  const raw = await readJson(join(dir, 'notes.json'), where('notes.json'), issues);
  if (raw === undefined && requireNotes && issues.errorCount() === 0) issues.error(where('notes.json'), 'was not found');
  const notes = raw === undefined ? [] : readNotes(raw, where('notes.json'), issues, migratedAt);

  const usedBy = new Map();
  for (const note of notes) {
    for (const name of attachmentNamesInNotes([note])) {
      if (!usedBy.has(name)) usedBy.set(name, []);
      usedBy.get(name).push(note.id);
    }
  }
  const images = [];
  const invalid = new Set();
  let entries = [];
  try {
    entries = await readdir(join(dir, 'attachments'), { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, 'attachments', entry.name);
    const shown = where(`attachments/${entry.name}`);
    if (!entry.isFile()) issues.warn(shown, 'is not a file; not imported');
    else if (isTemporary(entry.name)) issues.warn(shown, 'is an interrupted write; not imported');
    else if (!ATTACHMENT_NAME.test(entry.name)) issues.warn(shown, 'is not an attachment name, so no note can show it; not imported');
    else {
      const bytes = await readFile(path);
      const problem = imageProblem(entry.name, bytes, maxBytes);
      if (!problem) {
        const { mtimeMs } = await lstat(path);
        images.push({ name: entry.name, path, shown, size: bytes.length, sha256: sha256(bytes), createdAt: Math.floor(mtimeMs) });
        continue;
      }
      invalid.add(entry.name);
      if (usedBy.has(entry.name)) {
        issues.error(shown, `fails validation (${problem}) and is used by ${usedBy.get(entry.name).join(', ')}; it cannot be imported as a valid image`);
      } else {
        issues.warn(shown, `fails validation (${problem}); no note uses it, so it was not imported`);
      }
    }
  }
  const stored = new Set(images.map((image) => image.name));
  for (const [name, noteIds] of usedBy) {
    if (!stored.has(name) && !invalid.has(name)) {
      issues.warn(where('attachments'), `${noteIds.join(', ')} use ${name}, which was already missing; the link stays broken`);
    }
  }
  return { notes, images };
}

const summarise = (id, notes, images, sessions) => ({
  id,
  notes: notes.length,
  revisions: notes.reduce((sum, note) => sum + note.history.length, 0),
  keptRevisions: notes.reduce((sum, note) => sum + note.history.filter((version) => version.kept).length, 0),
  attachments: images.length,
  attachmentBytes: images.reduce((sum, image) => sum + image.size, 0),
  sessions,
});

function addTotals(report, summary) {
  for (const key of ['notes', 'revisions', 'keptRevisions', 'attachments', 'attachmentBytes']) report.totals[key] += summary[key];
}

// Reads and validates a whole legacy DATA_DIR. Writes nothing.
async function readDataDir(dataDir, { migratedAt, maxBytes, now = Date.now }) {
  const issues = newReport();
  const { report } = issues;
  const fingerprint = await legacyFingerprint(dataDir);
  const accountsFile = await readJson(join(dataDir, 'accounts.json'), 'accounts.json', issues);
  const users = [];
  const sessions = [];
  if (accountsFile !== undefined) {
    if (!isObject(accountsFile) || !Array.isArray(accountsFile.users) || !Array.isArray(accountsFile.sessions)) {
      issues.error('accounts.json', 'must be an object with users and sessions arrays');
    } else {
      const extra = Object.keys(accountsFile).filter((key) => key !== 'users' && key !== 'sessions');
      if (extra.length) issues.error('accounts.json', `has fields noot does not store: ${extra.join(', ')}`);
      const ids = new Set();
      const emails = new Set();
      accountsFile.users.forEach((user, index) => {
        const fail = (message) => issues.error('accounts.json', `users[${index}] ${message}`);
        if (!isObject(user)) return fail('is not an account');
        const unknown = Object.keys(user).filter((key) => !USER_FIELDS.has(key));
        if (unknown.length) fail(`has fields noot does not store: ${unknown.join(', ')}`);
        if (!isString(user.id) || !ACCOUNT_ID.test(user.id)) return fail('has an invalid id');
        if (ids.has(user.id)) return fail('repeats an account id');
        if (!isString(user.email) || !user.email) return fail('has no email address');
        if (emails.has(user.email)) return fail('repeats an email address used by another account');
        if (!isString(user.salt) || !user.salt || !isString(user.passwordHash) || !/^[0-9a-f]{128}$/.test(user.passwordHash)) {
          return fail('has an invalid password hash');
        }
        ids.add(user.id);
        emails.add(user.email);
        users.push(user);
      });
      const tokens = new Set();
      for (const [index, session] of accountsFile.sessions.entries()) {
        const valid = isObject(session) && isString(session.id) && session.id && isString(session.csrf)
          && isString(session.userId) && Number.isSafeInteger(session.expiresAt);
        if (!valid || tokens.has(session.id)) {
          issues.warn('accounts.json', `sessions[${index}] is invalid; that sign-in ends`);
        } else if (!ids.has(session.userId)) {
          issues.warn('accounts.json', `sessions[${index}] belongs to no account; that sign-in ends`);
        } else if (session.expiresAt > now()) {
          tokens.add(session.id);
          sessions.push(session);
          continue;
        }
        report.totals.skippedSessions++;
      }
    }
  }

  const known = new Map(users.map((user) => [user.id, user]));
  const plans = [];
  let folders = [];
  try {
    folders = await readdir(join(dataDir, 'users'), { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const options = { migratedAt, maxBytes };
  for (const folder of folders.sort((a, b) => a.name.localeCompare(b.name))) {
    const prefix = `users/${folder.name}`;
    const dir = join(dataDir, 'users', folder.name);
    if (!folder.isDirectory()) {
      issues.warn(prefix, 'is not a folder; not imported');
      continue;
    }
    for (const entry of await readdir(dir)) {
      if (entry === 'notes.json' || entry === 'attachments') continue;
      issues.warn(`${prefix}/${entry}`, isTemporary(entry) ? 'is an interrupted write; not imported' : 'is not noot data; not imported');
    }
    if (!known.has(folder.name)) {
      const orphan = newReport();
      const { notes, images } = await readNotesFolder(dir, prefix, orphan, options);
      if (notes.length || images.length || orphan.errorCount()) {
        issues.error(prefix, 'has no account in accounts.json; its notes and images would be lost');
      } else {
        issues.warn(prefix, 'has no account in accounts.json and holds no notes or images; not imported');
      }
      continue;
    }
    plans.push({ id: folder.name, ...(await readNotesFolder(dir, prefix, issues, options)) });
  }

  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  const accounts = users.map((user) => {
    const plan = byId.get(user.id) ?? { notes: [], images: [] };
    const own = sessions.filter((session) => session.userId === user.id);
    const summary = summarise(user.id, plan.notes, plan.images, own.length);
    report.users.push(summary);
    addTotals(report, summary);
    return { ...user, sessions: own, notes: plan.notes, images: plan.images };
  });
  report.totals.users = accounts.length;
  report.totals.sessions = sessions.length;
  return { report, accounts, fingerprint };
}

// Dry run: what an import of `dataDir` would do. Writes nothing.
export async function planLegacyImport(dataDir, { now = () => new Date().toISOString(), maxBytes = DEFAULT_MAX_BYTES } = {}) {
  return (await readDataDir(resolve(dataDir), { migratedAt: now(), maxBytes })).report;
}

// Stores one account's images (re-reading each file and checking it still has
// the planned bytes), then its notes, versions, tags and image links.
function writeAccountData(db, userId, { images, notes }) {
  for (const image of images) {
    const bytes = readFileSync(image.path);
    if (sha256(bytes) !== image.sha256) throw new LegacyImportError(`${image.shown} changed during the migration; nothing was activated`);
    insertImage(db, userId, image.name, bytes, image.createdAt);
  }
  for (const note of notes) insertNote(db, userId, note);
}

// Reads back one account and compares it with the plan: notes, every saved
// version, image bytes and the links between them.
function verifyAccount(db, userId, { notes, images }) {
  const problems = [];
  const stored = readAccountNotes(db, userId);
  if (!isDeepStrictEqual(stored, notes)) {
    const different = notes.find((note, i) => !isDeepStrictEqual(stored[i], note));
    problems.push(`account ${userId}: note ${different?.id ?? '(count)'} does not match its source`);
  }
  const rows = sql(db, 'SELECT name, size, sha256, data FROM attachments WHERE user_id = ? ORDER BY name').all(userId);
  const expected = [...images].sort((a, b) => a.name.localeCompare(b.name));
  if (rows.length !== expected.length
    || rows.some((row, i) => row.name !== expected[i].name || row.size !== expected[i].size
      || row.sha256 !== expected[i].sha256 || sha256(row.data) !== expected[i].sha256)) {
    problems.push(`account ${userId}: stored images do not match their files`);
  }
  const names = new Set(images.map((image) => image.name));
  const linked = (body) => [...attachmentNamesInNotes([{ body }])].filter((name) => names.has(name));
  const want = notes.flatMap((note) => linked(note.body).map((name) => `${note.id} ${name}`)).sort();
  const wantVersions = notes.flatMap((note) => note.history.flatMap((version) =>
    linked(version.body).map((name) => `${note.id} ${version.id} ${name}`))).sort();
  const have = sql(db, 'SELECT note_id, attachment FROM note_attachments WHERE user_id = ?').all(userId)
    .map((row) => `${row.note_id} ${row.attachment}`).sort();
  const haveVersions = sql(db, 'SELECT note_id, revision_id, attachment FROM revision_attachments WHERE user_id = ?').all(userId)
    .map((row) => `${row.note_id} ${row.revision_id} ${row.attachment}`).sort();
  if (!isDeepStrictEqual(have, want) || !isDeepStrictEqual(haveVersions, wantVersions)) {
    problems.push(`account ${userId}: image links do not match the notes`);
  }
  return problems;
}

function verifyDatabase(db) {
  const problems = [];
  const integrity = db.prepare('PRAGMA integrity_check').all().map((row) => row.integrity_check);
  if (integrity.join() !== 'ok') problems.push(`integrity check: ${integrity.join('; ')}`);
  if (db.prepare('PRAGMA foreign_key_check').all().length) problems.push('foreign key check failed');
  return problems;
}

function recordImport(db, { kind, userId, source, completedAt, fingerprint, report }) {
  sql(db, 'INSERT INTO legacy_imports (kind, user_id, source, completed_at, fingerprint, report) VALUES (?, ?, ?, ?, ?, ?)')
    .run(kind, userId, source, completedAt, JSON.stringify(fingerprint ?? {}), JSON.stringify(report));
}

// Builds noot.db from a legacy DATA_DIR: everything is written to a temporary
// database in one transaction, verified, and only then linked into place as
// noot.db (never replacing an existing file). Returns the report.
export async function migrateLegacyDataDir(dataDir, { now = () => new Date().toISOString(), maxBytes = DEFAULT_MAX_BYTES, hooks = {} } = {}) {
  dataDir = resolve(dataDir);
  const migratedAt = now();
  const plan = await readDataDir(dataDir, { migratedAt, maxBytes });
  if (!plan.report.ok) {
    throw new LegacyImportError(formatReport(plan.report, `Cannot import the JSON-file data in ${dataDir} without losing data.`), plan.report);
  }
  const target = join(dataDir, DB_FILE);
  const temp = join(dataDir, `${DB_FILE}.${randomUUID()}.tmp`);
  let db;
  try {
    db = openDatabase(temp, { journal: 'delete' });
    await chmod(temp, 0o600);
    transaction(db, () => {
      for (const user of plan.accounts) {
        sql(db, 'INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)')
          .run(user.id, user.email, user.salt, user.passwordHash);
        for (const session of user.sessions) {
          sql(db, 'INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)')
            .run(sessionTokenHash(session.id), user.id, session.csrf, session.expiresAt);
        }
        writeAccountData(db, user.id, user);
      }
      recordImport(db, { kind: 'data-dir', userId: null, source: dataDir, completedAt: migratedAt, fingerprint: plan.fingerprint, report: plan.report });
    });
    const problems = verifyDatabase(db);
    for (const user of plan.accounts) problems.push(...verifyAccount(db, user.id, user));
    if (sql(db, 'SELECT count(*) AS n FROM sessions').get().n !== plan.report.totals.sessions) problems.push('sign-ins do not match');
    if (problems.length) throw new LegacyImportError(`The imported data did not verify, so it was not activated:\n  - ${problems.join('\n  - ')}`, plan.report);
    db.close();
    db = undefined;
    await hooks.beforeActivate?.();
    const current = await legacyFingerprint(dataDir);
    if (!isDeepStrictEqual(current, plan.fingerprint)) {
      const changes = fingerprintChanges(plan.fingerprint, current);
      throw new LegacyImportError(`Source files changed during the migration (${changes.join(', ') || 'a file was removed'}); nothing was activated. Stop anything writing to ${dataDir} and start again.`, plan.report);
    }
    try {
      await link(temp, target);
    } catch (error) {
      if (error.code === 'EEXIST') throw new LegacyImportError(`${target} appeared during the migration; it was left as it is`, plan.report);
      throw error;
    }
  } finally {
    db?.close();
    await rm(temp, { force: true });
    await rm(`${temp}-journal`, { force: true });
  }
  return plan.report;
}

// Refuses to use a database that sits beside legacy files it never imported,
// or legacy files written after the import (for example by an older server).
export function checkLegacyImported(db, current, dataDir) {
  const record = sql(db, "SELECT fingerprint, completed_at FROM legacy_imports WHERE kind = 'data-dir' ORDER BY id DESC LIMIT 1").get();
  const move = `Stop here and choose: to import them, move ${DB_FILE} (with any ${DB_FILE}-wal and ${DB_FILE}-shm) out of ${dataDir} `
    + `and start again; to keep the database as it is, move accounts.json and users/ out of ${dataDir}.`;
  if (!record) {
    throw new LegacyImportError(`${join(dataDir, DB_FILE)} exists, but ${dataDir} also holds JSON-file data that was never imported `
      + `(${Object.keys(current).slice(0, 5).join(', ')}${Object.keys(current).length > 5 ? ', …' : ''}). ${move}`);
  }
  const changes = fingerprintChanges(JSON.parse(record.fingerprint), current);
  if (changes.length) {
    throw new LegacyImportError(`JSON-file data in ${dataDir} was written after it was imported on ${record.completed_at}, `
      + `so those changes were never imported: ${changes.join(', ')}. ${move}`);
  }
}

// Imports a single legacy notes folder (notes.json and attachments/) into an
// existing account that has no notes or images yet. One transaction; the
// source folder is only read.
export async function importLegacyFolder({ db, userId, sourceDir, now = () => new Date().toISOString(), maxBytes = DEFAULT_MAX_BYTES }) {
  const source = resolve(sourceDir);
  const migratedAt = now();
  const issues = newReport();
  const fingerprint = await legacyFingerprint(source, ['notes.json', 'attachments']);
  const plan = await readNotesFolder(source, '', issues, { migratedAt, maxBytes, requireNotes: true });
  const summary = summarise(userId, plan.notes, plan.images, 0);
  issues.report.users.push(summary);
  addTotals(issues.report, summary);
  issues.report.totals.users = 1;
  if (!issues.report.ok) {
    throw new LegacyImportError(formatReport(issues.report, `Cannot import ${source} without losing data.`), issues.report);
  }
  if (!isDeepStrictEqual(await legacyFingerprint(source, ['notes.json', 'attachments']), fingerprint)) {
    throw new LegacyImportError(`${source} changed while it was being read; start again`, issues.report);
  }
  transaction(db, () => {
    const used = sql(db, 'SELECT (SELECT count(*) FROM notes WHERE user_id = ?) + (SELECT count(*) FROM attachments WHERE user_id = ?) AS n')
      .get(userId, userId).n;
    if (used) throw new Error('This account already has notes or images; migration will not overwrite them');
    writeAccountData(db, userId, plan);
    recordImport(db, { kind: 'folder', userId, source, completedAt: migratedAt, fingerprint, report: issues.report });
    const problems = verifyAccount(db, userId, plan);
    if (problems.length) throw new LegacyImportError(`The imported data did not verify, so nothing was kept:\n  - ${problems.join('\n  - ')}`, issues.report);
  });
  return issues.report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const dataDir = resolve(process.env.DATA_DIR || join(fileURLToPath(new URL('.', import.meta.url)), 'data'));
  try {
    if (process.argv.includes('--dry-run')) {
      const report = await planLegacyImport(dataDir);
      console.log(formatReport(report, report.ok
        ? `Dry run: ${dataDir} can be imported. Nothing was written.`
        : `Dry run: ${dataDir} cannot be imported yet. Nothing was written.`));
      if (!report.ok) process.exitCode = 1;
    } else {
      const { openDataDirectory } = await import('./data-dir.js');
      const db = await openDataDirectory(dataDir, { log: (message) => console.log(message) });
      db.close();
      console.log(`${join(dataDir, DB_FILE)} is ready.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
