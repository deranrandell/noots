import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { openDataDirectory } from '../data-dir.js';
import { LegacyImportError, migrateLegacyDataDir, planLegacyImport } from '../legacy-import.js';
import { createAccounts } from '../accounts.js';
import { createApp } from '../server.js';

const PASSWORD = 'synthetic password';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(16)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]);
const PNG_NAME = '0a1b2c3d-0000-4000-8000-000000000001.png';
const GIF_NAME = '0a1b2c3d-0000-4000-8000-000000000002.gif';
const JPG_NAME = '0a1b2c3d-0000-4000-8000-000000000003.jpg';
const DAY = 24 * 60 * 60 * 1000;
const t0 = '2026-12-01T10:00:00.000Z';
const t1 = '2026-12-20T10:00:00.000Z';

function account(email) {
  const salt = randomBytes(32).toString('hex');
  return { id: randomUUID(), email, salt, passwordHash: scryptSync(PASSWORD, salt, 64).toString('hex') };
}

const revision = (index, extra = {}) => ({
  id: `rev-${index}`, createdAt: t0, savedAt: new Date(Date.parse(t1) - index * 1000).toISOString(),
  kept: false, name: '', title: `Version ${index}`, body: `body ${index}`, renderType: 'markdown', tags: ['travel'], ...extra,
});

// A legacy DATA_DIR as the JSON-file server wrote it, with synthetic data only.
async function legacyDataDir() {
  const root = await mkdtemp(join(tmpdir(), 'noot-legacy-'));
  const dataDir = join(root, 'data');
  const alice = account('alice@example.test');
  const bob = account('bob@example.test');
  const tokens = { alice: randomBytes(32).toString('hex'), expired: randomBytes(32).toString('hex'), stranger: randomBytes(32).toString('hex') };
  const csrf = randomBytes(32).toString('hex');
  const accounts = {
    users: [alice, bob],
    sessions: [
      { id: tokens.alice, userId: alice.id, csrf, expiresAt: Date.now() + DAY },
      { id: tokens.expired, userId: alice.id, csrf, expiresAt: Date.now() - 1000 },
      { id: tokens.stranger, userId: randomUUID(), csrf, expiresAt: Date.now() + DAY },
    ],
  };
  const history = [
    revision(0, { kept: true, name: 'First draft', body: `![g](/attachments/${GIF_NAME})` }),
    ...Array.from({ length: 33 }, (_, i) => revision(i + 1)),
  ];
  const withoutSavedAt = revision(34);
  delete withoutSavedAt.savedAt;
  history.push(withoutSavedAt);
  const aliceNotes = [
    { id: 'n-photo', title: 'Photo', body: `![p](/attachments/${PNG_NAME})`, renderType: 'markdown', tags: ['travel', '2026'],
      pinned: true, favorite: false, revision: 37, createdAt: t0, updatedAt: t1, deletedAt: null, archivedAt: null, history },
    { id: 'n-trash', title: 'Binned', body: '', renderType: 'markdown', tags: [], pinned: false, favorite: true, revision: 2,
      createdAt: t0, updatedAt: t0, deletedAt: t1, archivedAt: null, history: [] },
    { id: 'n-archived', title: 'Maths', body: '$x^2$', renderType: 'latex', tags: [], pinned: false, favorite: false, revision: 3,
      createdAt: t0, updatedAt: t0, deletedAt: null, archivedAt: t1, history: [] },
    { id: 'n-legacy', title: 'Old format', body: 'from v1', createdAt: t0, updatedAt: t0 },
  ];
  const bobNotes = [{ id: 'n-photo', title: 'Same id, other account', body: `![b](/attachments/${PNG_NAME})`, renderType: 'markdown',
    tags: [], pinned: false, favorite: false, revision: 1, createdAt: t0, updatedAt: t0, deletedAt: null, archivedAt: null, history: [] }];
  const bobPng = Buffer.concat([PNG, Buffer.from('bob')]);
  await mkdir(join(dataDir, 'users', alice.id, 'attachments'), { recursive: true });
  await mkdir(join(dataDir, 'users', bob.id, 'attachments'), { recursive: true });
  await writeFile(join(dataDir, 'accounts.json'), JSON.stringify(accounts));
  await writeFile(join(dataDir, 'users', alice.id, 'notes.json'), JSON.stringify(aliceNotes, null, 2));
  await writeFile(join(dataDir, 'users', bob.id, 'notes.json'), JSON.stringify(bobNotes, null, 2));
  const images = join(dataDir, 'users', alice.id, 'attachments');
  await writeFile(join(images, PNG_NAME), PNG);
  await writeFile(join(images, GIF_NAME), GIF);
  await writeFile(join(images, JPG_NAME), JPEG);
  await writeFile(join(images, `${randomUUID()}.tmp`), 'interrupted upload');
  await writeFile(join(images, 'readme.txt'), 'not an attachment');
  const old = new Date(Date.now() - 2 * DAY);
  await utimes(join(images, JPG_NAME), old, old);
  await writeFile(join(dataDir, 'users', bob.id, 'attachments', PNG_NAME), bobPng);
  return { root, dataDir, alice, bob, tokens, csrf, aliceNotes, bobNotes, bobPng, history };
}

// Every file under `dir` (except the database) with a hash of its bytes.
async function snapshot(dir) {
  const out = {};
  const walk = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (!entry.name.startsWith('noot.db')) out[relative(dir, path)] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
  };
  await walk(dir);
  return out;
}

const exists = (path) => stat(path).then(() => true, (error) => (error.code === 'ENOENT' ? false : Promise.reject(error)));

async function serve(t, db) {
  const server = createApp({ accounts: createAccounts(db) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, { token, method = 'GET', body } = {}) => fetch(base + path, {
    method,
    headers: { ...(token ? { Cookie: `noot_session=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
}

test('the dry run reports what the migration will import and writes nothing', async () => {
  const { dataDir } = await legacyDataDir();
  const before = await snapshot(dataDir);
  const report = await planLegacyImport(dataDir);
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.deepEqual(report.totals, {
    users: 2, sessions: 1, skippedSessions: 2, notes: 5, revisions: 35, keptRevisions: 1, attachments: 4,
    attachmentBytes: PNG.length + GIF.length + JPEG.length + PNG.length + 3,
  });
  const warnings = report.warnings.map((warning) => `${warning.path}: ${warning.message}`).join('\n');
  assert.match(warnings, /\.tmp: .*not imported/);
  assert.match(warnings, /readme\.txt: .*not imported/);
  assert.match(warnings, /savedAt/);
  assert.match(warnings, /30/);
  assert.deepEqual(await snapshot(dataDir), before);
  assert.equal(await exists(join(dataDir, 'noot.db')), false);
});

test('the first start imports accounts, sessions, notes, history and images and leaves the originals untouched', async (t) => {
  const { dataDir, alice, bob, tokens, csrf, aliceNotes, bobPng, history } = await legacyDataDir();
  const before = await snapshot(dataDir);
  const db = await openDataDirectory(dataDir);
  t.after(() => db.close());
  assert.deepEqual(await snapshot(dataDir), before, 'source files are unchanged and no temporary files remain');
  const send = await serve(t, db);

  const me = await send('/api/auth/me', { token: tokens.alice });
  assert.equal(me.status, 200, 'an existing sign-in keeps working');
  assert.deepEqual(await me.json(), { user: { id: alice.id, email: alice.email }, csrf });
  assert.equal((await send('/api/auth/me', { token: tokens.expired })).status, 401);
  const login = await send('/api/auth/login', { method: 'POST', body: { email: bob.email, password: PASSWORD } });
  assert.equal(login.status, 200, 'password hashes are preserved');

  const photo = await (await send('/api/notes/n-photo', { token: tokens.alice })).json();
  const expected = { ...aliceNotes[0] };
  delete expected.history;
  assert.deepEqual(photo, expected);
  const versions = await (await send('/api/notes/n-photo/history', { token: tokens.alice })).json();
  assert.equal(versions.length, 35, 'every saved version is kept, including those beyond the cap');
  assert.deepEqual(versions.map((version) => version.id), history.map((version) => version.id).reverse());
  assert.deepEqual(versions.at(-1), history[0]);
  assert.ok(versions[0].savedAt, 'a version without savedAt is stamped as the old server did');
  const legacy = await (await send('/api/notes/n-legacy', { token: tokens.alice })).json();
  assert.deepEqual(legacy, { ...aliceNotes[3], renderType: 'markdown', tags: [], pinned: false, favorite: false,
    revision: 1, deletedAt: null, archivedAt: null });
  assert.deepEqual((await (await send('/api/notes?trash=1', { token: tokens.alice })).json()).map((n) => n.id), ['n-trash']);
  assert.deepEqual((await (await send('/api/notes?archived=1', { token: tokens.alice })).json()).map((n) => n.id), ['n-archived']);

  for (const [name, bytes] of [[PNG_NAME, PNG], [GIF_NAME, GIF], [JPG_NAME, JPEG]]) {
    assert.deepEqual(Buffer.from(await (await send(`/attachments/${name}`, { token: tokens.alice })).arrayBuffer()), bytes, name);
  }
  const bobSession = login.headers.get('set-cookie').split(';')[0].split('=')[1];
  assert.deepEqual(Buffer.from(await (await send(`/attachments/${PNG_NAME}`, { token: bobSession })).arrayBuffer()), bobPng);
  assert.equal((await (await send('/api/notes/n-photo', { token: bobSession })).json()).title, 'Same id, other account');

  const links = (table) => db.prepare(`SELECT attachment FROM ${table} WHERE user_id = ?`).all(alice.id).map((row) => row.attachment);
  assert.deepEqual(links('note_attachments'), [PNG_NAME]);
  assert.deepEqual(links('revision_attachments'), [GIF_NAME]);
  const record = db.prepare('SELECT kind, completed_at FROM legacy_imports').all();
  assert.equal(record.length, 1);
  assert.equal(record[0].kind, 'data-dir');
});

test('restarting after a migration opens the database without importing again', async () => {
  const { dataDir } = await legacyDataDir();
  (await openDataDirectory(dataDir)).close();
  const db = await openDataDirectory(dataDir);
  assert.equal(db.prepare('SELECT count(*) AS n FROM legacy_imports').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n, 5);
  db.close();
});

test('a database refuses to start beside legacy files whose data it never imported', async () => {
  const { dataDir, alice } = await legacyDataDir();
  (await openDataDirectory(dataDir)).close();
  const notesFile = join(dataDir, 'users', alice.id, 'notes.json');
  const original = await readFile(notesFile);
  await writeFile(notesFile, JSON.stringify([{ id: 'written-later', title: 'Edited by an old server' }]));
  await assert.rejects(openDataDirectory(dataDir), (error) =>
    error instanceof LegacyImportError && error.message.includes(`users/${alice.id}/notes.json`));
  await writeFile(notesFile, original);
  (await openDataDirectory(dataDir)).close();

  const extra = join(dataDir, 'users', alice.id, 'attachments', '0a1b2c3d-0000-4000-8000-0000000000aa.png');
  await writeFile(extra, PNG);
  await assert.rejects(openDataDirectory(dataDir), LegacyImportError);
  await rm(extra);

  await rename(join(dataDir, 'users'), join(dataDir, '..', 'archived-users'));
  await rename(join(dataDir, 'accounts.json'), join(dataDir, '..', 'archived-accounts.json'));
  (await openDataDirectory(dataDir)).close();
});

test('a fresh database refuses to start once legacy files appear beside it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-fresh-'));
  (await openDataDirectory(root)).close();
  await writeFile(join(root, 'accounts.json'), JSON.stringify({ users: [account('late@example.test')], sessions: [] }));
  await assert.rejects(openDataDirectory(root), /never imported/);
});

const blockingCases = [
  ['an invalid saved version', (notes) => { notes[0].history[3] = { id: 'broken', createdAt: t0 }; }, /history\[3\]/],
  ['a repeated note id', (notes) => { notes[2].id = notes[1].id; }, /repeats an id/],
  ['a repeated version id', (notes) => { notes[0].history[2].id = notes[0].history[1].id; }, /repeats a version id/],
  ['a field the database cannot hold', (notes) => { notes[1].colour = 'red'; }, /fields noot does not store: colour/],
  ['a non-string title', (notes) => { notes[1].title = 42; }, /title must be a string/],
];

for (const [label, corrupt, message] of blockingCases) {
  test(`migration stops on ${label} and leaves the sources untouched`, async () => {
    const { dataDir, alice, aliceNotes } = await legacyDataDir();
    const notes = structuredClone(aliceNotes);
    corrupt(notes);
    await writeFile(join(dataDir, 'users', alice.id, 'notes.json'), JSON.stringify(notes));
    const before = await snapshot(dataDir);
    await assert.rejects(openDataDirectory(dataDir), (error) => error instanceof LegacyImportError && message.test(error.message));
    assert.deepEqual(await snapshot(dataDir), before);
    assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('noot.db')), []);
  });
}

test('migration stops when a used image fails validation, or when a folder has no account', async () => {
  const broken = await legacyDataDir();
  await writeFile(join(broken.dataDir, 'users', broken.alice.id, 'attachments', PNG_NAME), 'not an image');
  await assert.rejects(openDataDirectory(broken.dataDir), /fails validation.*n-photo|n-photo.*fails validation/s);
  assert.equal(await exists(join(broken.dataDir, 'noot.db')), false);

  const orphan = await legacyDataDir();
  const stranger = join(orphan.dataDir, 'users', randomUUID());
  await mkdir(stranger);
  await writeFile(join(stranger, 'notes.json'), JSON.stringify([{ id: 'lost', title: 'No owner' }]));
  await assert.rejects(openDataDirectory(orphan.dataDir), /no account/);

  const unreadable = await legacyDataDir();
  await writeFile(join(unreadable.dataDir, 'users', unreadable.bob.id, 'notes.json'), '[{');
  await assert.rejects(openDataDirectory(unreadable.dataDir), /not valid JSON/);
});

test('an unused image that fails validation is reported and not imported as an attachment', async (t) => {
  const { dataDir, alice } = await legacyDataDir();
  await writeFile(join(dataDir, 'users', alice.id, 'attachments', JPG_NAME), PNG);
  const report = await planLegacyImport(dataDir);
  assert.equal(report.ok, true);
  assert.ok(report.warnings.some((warning) => warning.path.endsWith(JPG_NAME) && /fails validation/.test(warning.message)));
  const db = await openDataDirectory(dataDir);
  t.after(() => db.close());
  assert.equal(db.prepare('SELECT count(*) AS n FROM attachments WHERE name = ?').get(JPG_NAME).n, 0);
});

test('a source file that changes during the migration stops activation', async () => {
  const { dataDir, alice } = await legacyDataDir();
  const notesFile = join(dataDir, 'users', alice.id, 'notes.json');
  await assert.rejects(migrateLegacyDataDir(dataDir, {
    hooks: { beforeActivate: () => writeFile(notesFile, '[]') },
  }), /changed during/);
  assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('noot.db')), []);
});
