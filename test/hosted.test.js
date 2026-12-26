import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../accounts.js';
import { createApp } from '../server.js';
import { migrate } from '../migrate.js';
import { openDataDirectory } from '../data-dir.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

// A server over the SQLite database in `root`/data. Pass an earlier root to
// restart against the same data.
async function hosted(t, appOptions = {}, root) {
  root ??= await mkdtemp(join(tmpdir(), 'noot-hosted-'));
  const dataDir = join(root, 'data');
  const db = await openDataDirectory(dataDir);
  const accounts = createAccounts(db);
  const server = createApp({ accounts, ...appOptions });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  };
  t.after(stop);
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) => fetch(base + path, {
    method,
    headers: { ...(body && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...headers },
    body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined,
  });
  const register = async (email) => {
    const res = await send('/api/auth/register', { method: 'POST', body: { email, password: 'correct horse battery staple' } });
    assert.equal(res.status, 200);
    const { user, csrf } = await res.json();
    return { user, csrf, cookie: res.headers.get('set-cookie').split(';')[0] };
  };
  const signIn = async (email) => {
    const res = await send('/api/auth/login', { method: 'POST', body: { email, password: 'correct horse battery staple' } });
    assert.equal(res.status, 200);
    const { user, csrf } = await res.json();
    return { user, csrf, cookie: res.headers.get('set-cookie').split(';')[0] };
  };
  return { root, dataDir, accounts, send, register, signIn, stop };
}

test('local development accepts both loopback names on the configured Vite port', async (t) => {
  const { send } = await hosted(t, {
    publicOrigin: 'http://127.0.0.1:3101',
    devOrigin: 'http://127.0.0.1:5173',
  });
  const origin = 'http://localhost:5173';
  const created = await send('/api/auth/register', {
    method: 'POST', headers: { Origin: origin },
    body: { email: 'local@example.test', password: 'abc' },
  });
  assert.equal(created.status, 200);
  assert.equal((await send('/api/auth/config', { headers: { Origin: 'http://localhost:5174' } })).status, 403);
  assert.equal((await send('/api/auth/config', { headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('hosted browser API authenticates, isolates notes and images, and reports conflicts', async (t) => {
  const { send, register } = await hosted(t);
  const page = await send('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await page.text(), /id="root"/);
  assert.equal((await send('/api/notes')).status, 401);
  assert.equal((await send('/attachments/anything.png')).status, 401);
  assert.equal((await send('/api/auth/config', { headers: { Origin: 'http://localhost:5173' } })).status, 403);
  const alice = await register('alice@example.test');
  const bob = await register('bob@example.test');
  assert.equal((await send('/api/notes', { cookie: alice.cookie, method: 'POST', body: { title: 'Secret' } })).status, 403);
  const created = await send('/api/notes', { cookie: alice.cookie, csrf: alice.csrf, method: 'POST', body: { title: 'Secret' } });
  assert.equal(created.status, 201);
  const note = await created.json();
  assert.deepEqual(await (await send('/api/notes', { cookie: bob.cookie })).json(), []);
  assert.equal((await send(`/api/notes/${note.id}`, { cookie: bob.cookie })).status, 404);
  assert.equal((await send(`/api/notes/${note.id}`, { cookie: alice.cookie, csrf: alice.csrf, method: 'PUT', body: { body: 'no precondition' } })).status, 428);
  const update = await send(`/api/notes/${note.id}`, { cookie: alice.cookie, csrf: alice.csrf, method: 'PUT', headers: { 'If-Match': `"${note.revision}"` }, body: { body: 'first edit' } });
  assert.equal(update.status, 200);
  const conflict = await send(`/api/notes/${note.id}`, { cookie: alice.cookie, csrf: alice.csrf, method: 'PUT', headers: { 'If-Match': `"${note.revision}"` }, body: { body: 'second edit' } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).note.body, 'first edit');
  const image = await send('/api/attachments', { cookie: alice.cookie, csrf: alice.csrf, method: 'POST', body: PNG, headers: { 'Content-Type': 'image/png' } });
  assert.equal(image.status, 201);
  const { url } = await image.json();
  assert.equal((await send(url, { cookie: bob.cookie })).status, 404);
  const imageResponse = await send(url, { cookie: alice.cookie });
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get('cache-control'), 'private, no-store');
  assert.equal((await send('/api/settings', { cookie: alice.cookie })).status, 200);
  assert.equal((await send('/api/settings', { cookie: alice.cookie, csrf: alice.csrf, method: 'PUT', body: { notesDir: '/tmp' } })).status, 405);
  assert.equal((await send('/api/folders', { cookie: alice.cookie })).status, 404);
  assert.equal((await send('/api/export', { cookie: bob.cookie })).status, 200);
  assert.equal((await send('/api/auth/logout', { cookie: alice.cookie, csrf: alice.csrf, method: 'POST' })).status, 204);
  assert.equal((await send('/api/notes', { cookie: alice.cookie })).status, 401);
  const login = await send('/api/auth/login', { method: 'POST', body: { email: 'alice@example.test', password: 'correct horse battery staple' } });
  assert.equal(login.status, 200);
  assert.equal((await send('/api/auth/login', { method: 'POST', body: { email: 'alice@example.test', password: 'wrong' } })).status, 401);
  assert.equal((await send('/api/auth/config')).status, 200);
  assert.equal((await send('/api/notes', { cookie: bob.cookie, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('migration imports a legacy notes folder into an account and refuses overwrites', async (t) => {
  const { root, dataDir, register, send } = await hosted(t);
  const user = await register('legacy@example.test');
  const source = join(root, 'old');
  const name = '0a1b2c3d-0000-4000-8000-00000000000a.png';
  await mkdir(join(source, 'attachments'), { recursive: true });
  const note = [{ id: 'old-id', title: 'Existing note', body: `old text ![i](/attachments/${name})` }];
  await writeFile(join(source, 'notes.json'), JSON.stringify(note));
  await writeFile(join(source, 'attachments', name), PNG);
  const result = await migrate({ dataDir, email: user.user.email, sourceDir: source });
  assert.deepEqual([result.notes, result.attachments], [1, 1]);
  const migrated = await (await send('/api/notes/old-id', { cookie: user.cookie })).json();
  assert.deepEqual([migrated.id, migrated.title, migrated.body], ['old-id', 'Existing note', note[0].body]);
  assert.deepEqual(Buffer.from(await (await send(`/attachments/${name}`, { cookie: user.cookie })).arrayBuffer()), PNG);
  assert.deepEqual(JSON.parse(await readFile(join(source, 'notes.json'), 'utf8')), note);
  assert.deepEqual(await readFile(join(source, 'attachments', name)), PNG);
  await assert.rejects(migrate({ dataDir, email: user.user.email, sourceDir: source }), /will not overwrite/);
  const files = await Promise.all(['noot.db', 'noot.db-wal'].map((file) => readFile(join(dataDir, file)).catch(() => Buffer.alloc(0))));
  assert.ok(!Buffer.concat(files).includes('correct horse battery staple'));
});

test('two signed-in clients keep revision conflict feedback, including after a server restart', async (t) => {
  const first = await hosted(t);
  const browser = await first.register('shared@example.test');
  const desktop = await first.signIn('shared@example.test');
  assert.notEqual(browser.cookie, desktop.cookie);
  const put = (send, client, id, revision, body) => send(`/api/notes/${id}`, {
    cookie: client.cookie, csrf: client.csrf, method: 'PUT', headers: { 'If-Match': `"${revision}"` }, body,
  });
  const note = await (await first.send('/api/notes', {
    cookie: browser.cookie, csrf: browser.csrf, method: 'POST', body: { title: 'Plan', body: 'v1' },
  })).json();
  assert.equal((await first.send(`/api/notes/${note.id}`, { cookie: desktop.cookie })).headers.get('etag'), '"1"');
  const saved = await put(first.send, browser, note.id, 1, { body: 'from the browser' });
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('etag'), '"2"');
  const stale = await put(first.send, desktop, note.id, 1, { body: 'from the desktop' });
  assert.equal(stale.status, 409);
  const { note: current } = await stale.json();
  assert.deepEqual([current.revision, current.body], [2, 'from the browser']);
  await first.stop();

  const second = await hosted(t, {}, first.root);
  assert.equal((await put(second.send, desktop, note.id, 1, { body: 'from the desktop' })).status, 409,
    'the revision and the desktop session survive a restart');
  const resolved = await put(second.send, desktop, note.id, 2, { body: 'merged' });
  assert.equal(resolved.status, 200);
  assert.equal((await resolved.json()).revision, 3);
  const history = await (await second.send(`/api/notes/${note.id}/history`, { cookie: browser.cookie })).json();
  assert.deepEqual(history.map((version) => version.body), ['from the browser', 'v1']);
});

test('preferences are kept per account on the server and imported per setting without overwriting', async (t) => {
  const { send, register } = await hosted(t);
  const alice = await register('prefs-alice@example.test');
  const bob = await register('prefs-bob@example.test');
  const as = (client, path, options = {}) => send(path, { cookie: client.cookie, csrf: client.csrf, ...options });
  assert.deepEqual(await (await as(alice, '/api/preferences')).json(), { user: {}, notes: {} });
  assert.equal((await send('/api/preferences', { cookie: alice.cookie, method: 'PATCH', body: { theme: 'dark' } })).status, 403);
  const saved = await as(alice, '/api/preferences', { method: 'PATCH', body: { theme: 'dark' } });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { theme: 'dark' });
  assert.equal((await as(alice, '/api/preferences', { method: 'PATCH', body: { theme: 'blue' } })).status, 400);
  const note = await (await as(alice, '/api/notes', { method: 'POST', body: { title: 'n' } })).json();
  assert.equal((await as(alice, `/api/notes/${note.id}/preferences`, { method: 'PATCH', body: { view: 'split' } })).status, 200);
  assert.equal((await as(alice, `/api/notes/${note.id}/preferences`, { method: 'PATCH', body: { pageFormat: 'a4' } })).status, 200);
  assert.equal((await as(alice, `/api/notes/${note.id}/preferences`, { method: 'PATCH', body: { pageFormat: 'poster' } })).status, 400);
  assert.equal((await as(bob, `/api/notes/${note.id}/preferences`, { method: 'PATCH', body: { view: 'split' } })).status, 404);
  const imported = await (await as(alice, '/api/preferences/import', { method: 'POST', body: {
    user: { theme: 'light', defaultView: 'preview' },
    notes: { [note.id]: { view: 'write', locked: true }, 'not-mine': { view: 'split' } },
  } })).json();
  assert.deepEqual(imported.preferences, {
    user: { theme: 'dark', defaultView: 'preview' },
    notes: { [note.id]: { view: 'split', locked: true, pageFormat: 'a4' } },
  });
  assert.deepEqual(imported.unknownNotes, ['not-mine']);
  assert.deepEqual(await (await as(bob, '/api/preferences')).json(), { user: {}, notes: {} });
});
