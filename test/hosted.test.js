import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../accounts.js';
import { createApp } from '../server.js';
import { migrate } from '../migrate.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

async function hosted(t) {
  const root = await mkdtemp(join(tmpdir(), 'noot-hosted-'));
  const accounts = createAccounts(join(root, 'data'));
  const server = createApp({ accounts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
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
  return { root, accounts, send, register };
}

test('hosted browser API authenticates, isolates notes and images, and reports conflicts', async (t) => {
  const { send, register } = await hosted(t);
  const page = await send('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await page.text(), /id="root"/);
  assert.equal((await send('/api/notes')).status, 401);
  assert.equal((await send('/attachments/anything.png')).status, 401);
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

test('migration preserves existing file notes and attachments and refuses overwrites', async (t) => {
  const { root, register } = await hosted(t);
  const user = await register('legacy@example.test');
  const source = join(root, 'old');
  await mkdir(join(source, 'attachments'), { recursive: true });
  const note = [{ id: 'old-id', title: 'Existing note', body: 'old text' }];
  await writeFile(join(source, 'notes.json'), JSON.stringify(note));
  await writeFile(join(source, 'attachments', 'image.png'), PNG);
  const dataDir = join(root, 'data');
  await migrate({ dataDir, email: user.user.email, sourceDir: source });
  const destination = join(dataDir, 'users', user.user.id);
  assert.deepEqual(JSON.parse(await readFile(join(destination, 'notes.json'), 'utf8')), note);
  assert.deepEqual(await readFile(join(destination, 'attachments', 'image.png')), PNG);
  assert.deepEqual(JSON.parse(await readFile(join(source, 'notes.json'), 'utf8')), note);
  await assert.rejects(migrate({ dataDir, email: user.user.email, sourceDir: source }), /will not overwrite/);
  const accountFile = await readFile(join(dataDir, 'accounts.json'), 'utf8');
  assert.ok(!accountFile.includes('correct horse battery staple'));
});
