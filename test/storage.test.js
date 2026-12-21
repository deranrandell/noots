import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorage } from '../storage.js';
import { createApp } from '../server.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

test('folder switch waits for queued edits and copies images', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-storage-'));
  const settingsFile = join(root, 'settings.json');
  const firstDir = join(root, 'first');
  const secondDir = join(root, 'second');
  const storage = await createStorage({ settingsFile, defaultDir: firstDir });
  const image = await storage.attachments.save(PNG);
  const note = await storage.store.create({ body: `![image](${image.url})` });

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const edit = storage.withRequest(async () => {
    await gate;
    return storage.store.update(note.id, { title: 'Last edit' });
  });
  const move = storage.withRequest(() => storage.relocate(secondDir));
  release();
  await edit;
  assert.deepEqual(await move, { notesDir: secondDir, changed: true, copied: true });
  assert.equal((await storage.store.get(note.id)).title, 'Last edit');
  assert.deepEqual(await readFile(storage.attachments.resolve(image.name)), PNG);
  assert.equal((await createStorage({ settingsFile, defaultDir: firstDir })).dir, secondDir);
});

test('failed settings save leaves the original folder active', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-storage-'));
  const settingsFile = join(root, 'settings.json');
  const firstDir = join(root, 'first');
  const storage = await createStorage({ settingsFile, defaultDir: firstDir });
  const note = await storage.store.create({ title: 'Keep' });
  await mkdir(`${settingsFile}.tmp`);

  await assert.rejects(storage.withRequest(() => storage.relocate(join(root, 'second'))));
  assert.equal(storage.dir, firstDir);
  assert.equal((await storage.store.get(note.id)).title, 'Keep');
  assert.equal((await createStorage({ settingsFile, defaultDir: firstDir })).dir, firstDir);
});

test('a new computer requires a folder choice and remembers it per user', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-setup-'));
  const settingsFile = join(root, 'user-config', 'settings.json');
  const storage = await createStorage({ settingsFile });
  assert.equal(storage.dir, null);
  assert.equal(storage.store, null);

  const server = createApp({ storage });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let response = await fetch(base + '/api/settings');
    assert.equal((await response.json()).notesDir, null);
    response = await fetch(base + '/api/notes');
    assert.equal(response.status, 409);
    response = await fetch(base + '/api/folders');
    assert.equal(response.status, 200);

    const chosen = join(root, 'my-notes');
    response = await fetch(base + '/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notesDir: chosen }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).notesDir, chosen);
    response = await fetch(base + '/api/notes');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
    assert.equal((await createStorage({ settingsFile })).dir, chosen);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('upgrading finds existing project data without assigning it to new users', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-legacy-'));
  const legacyDir = join(root, 'project-data');
  const settingsFile = join(root, 'user-config', 'settings.json');
  const oldStorage = await createStorage({ settingsFile: join(root, 'old-settings.json'), defaultDir: legacyDir });
  await oldStorage.store.create({ title: 'Existing note' });
  const upgraded = await createStorage({ settingsFile, legacyDir });
  assert.equal(upgraded.dir, legacyDir);
  assert.equal((await upgraded.store.list({}))[0].title, 'Existing note');
  assert.equal(JSON.parse(await readFile(settingsFile, 'utf8')).notesDir, legacyDir);

  const emptyRoot = await mkdtemp(join(tmpdir(), 'noot-clean-'));
  const clean = await createStorage({ settingsFile: join(emptyRoot, 'settings.json'), legacyDir: join(emptyRoot, 'project-data') });
  assert.equal(clean.dir, null);
});

test('a missing saved folder asks for a new choice without recreating the old path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-missing-'));
  const settingsFile = join(root, 'settings.json');
  const missing = join(root, 'removed');
  await writeFile(settingsFile, JSON.stringify({ notesDir: missing }));
  const storage = await createStorage({ settingsFile });
  assert.equal(storage.dir, null);
  assert.equal(storage.unavailableDir, missing);
  await storage.relocate(join(root, 'replacement'));
  assert.equal(storage.unavailableDir, null);
});

test('upgrading keeps a previously selected custom folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noot-custom-'));
  const customDir = join(root, 'custom-notes');
  const legacySettingsFile = join(root, 'project-data', 'settings.json');
  const oldStorage = await createStorage({ settingsFile: legacySettingsFile, defaultDir: customDir });
  await oldStorage.store.create({ title: 'In custom folder' });
  await mkdir(join(root, 'project-data'), { recursive: true });
  await writeFile(legacySettingsFile, JSON.stringify({ notesDir: customDir }));

  const settingsFile = join(root, 'user-config', 'settings.json');
  const upgraded = await createStorage({ settingsFile, legacySettingsFile, legacyDir: join(root, 'project-data') });
  assert.equal(upgraded.dir, customDir);
  assert.equal((await upgraded.store.list({}))[0].title, 'In custom folder');
  assert.equal(JSON.parse(await readFile(settingsFile, 'utf8')).notesDir, customDir);
});
