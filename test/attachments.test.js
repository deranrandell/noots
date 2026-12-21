import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, utimes, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAttachments, detectType } from '../attachments.js';
import { ValidationError } from '../store.js';

// Minimal byte sequences that satisfy each format's magic-number check.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]);

let dir;

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'noot-attach-')), 'attachments');
});

describe('detectType', () => {
  test('recognises png, jpeg, gif and webp by their magic bytes', () => {
    assert.equal(detectType(PNG), 'png');
    assert.equal(detectType(JPEG), 'jpeg');
    assert.equal(detectType(GIF), 'gif');
    assert.equal(detectType(Buffer.from('GIF87a......')), 'gif');
    assert.equal(detectType(WEBP), 'webp');
  });

  test('rejects anything else, including svg and truncated headers', () => {
    assert.equal(detectType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
    assert.equal(detectType(Buffer.from('RIFF....WAVE')), null);
    assert.equal(detectType(Buffer.from([0x89, 0x50])), null);
    assert.equal(detectType(Buffer.alloc(0)), null);
    assert.equal(detectType(Buffer.from('plain text')), null);
  });
});

describe('createAttachments', () => {
  test('save stores the image under a uuid name with the right extension', async () => {
    const attachments = createAttachments(dir);
    const saved = await attachments.save(PNG);
    assert.match(saved.name, /^[0-9a-f-]{36}\.png$/);
    assert.deepEqual(saved, {
      name: saved.name, url: '/attachments/' + saved.name, type: 'image/png', size: PNG.length,
    });
    assert.deepEqual(await readFile(join(dir, saved.name)), PNG);
    assert.equal((await attachments.save(JPEG)).name.endsWith('.jpg'), true);
    assert.equal((await attachments.save(GIF)).type, 'image/gif');
    assert.equal((await attachments.save(WEBP)).name.endsWith('.webp'), true);
    assert.equal((await readdir(dir)).length, 4, 'no temp files left behind');
  });

  test('save rejects non-images and oversized files without writing anything', async () => {
    const attachments = createAttachments(dir, { maxBytes: 32 });
    await assert.rejects(
      attachments.save(Buffer.from('not an image')),
      (err) => err instanceof ValidationError && /PNG, JPEG, GIF/.test(err.message),
    );
    await assert.rejects(
      attachments.save(Buffer.concat([PNG, Buffer.alloc(64)])),
      (err) => err instanceof ValidationError && /too large/i.test(err.message),
    );
    await assert.rejects(attachments.save(Buffer.alloc(0)), ValidationError);
    assert.deepEqual(await readdir(dir).catch(() => []), []);
  });

  test('resolve only accepts well-formed attachment names', async () => {
    const attachments = createAttachments(dir);
    const { name } = await attachments.save(PNG);
    assert.equal(attachments.resolve(name), join(dir, name));
    const bad = ['../server.js', 'x.png', name.toUpperCase(), name + '.txt', name.replace('.png', '.svg'), '', '/' + name];
    for (const candidate of bad) assert.equal(attachments.resolve(candidate), null, candidate);
  });

  test('backup restores an uploaded image in a fresh folder', async () => {
    const source = createAttachments(dir);
    const saved = await source.save(PNG);
    const backup = await source.export(new Set([saved.name]));
    const destination = createAttachments(join(await mkdtemp(join(tmpdir(), 'noot-restore-')), 'attachments'));
    assert.deepEqual(await destination.restore(backup), [saved.name]);
    assert.deepEqual(await readFile(destination.resolve(saved.name)), PNG);
    assert.deepEqual(await destination.restore(backup), [], 'restoring an identical image is safe');
    await destination.remove([saved.name]);
    await assert.rejects(readFile(destination.resolve(saved.name)), { code: 'ENOENT' });
  });

  test('backup rejects malformed image data and conflicting names', async () => {
    const attachments = createAttachments(dir);
    const { name } = await attachments.save(PNG);
    await assert.rejects(attachments.restore([{ name, data: 'not base64!' }]), ValidationError);
    await assert.rejects(attachments.restore([{ name: '../bad.png', data: PNG.toString('base64') }]), ValidationError);
    await assert.rejects(attachments.restore([{ name, data: JPEG.toString('base64') }]), ValidationError);
    const changed = Buffer.concat([PNG, Buffer.from('different')]);
    await assert.rejects(attachments.restore([{ name, data: changed.toString('base64') }]), ValidationError);
    assert.deepEqual(await readFile(attachments.resolve(name)), PNG);
  });

  test('sweep removes unreferenced files that are old enough and leaves everything else', async () => {
    const attachments = createAttachments(dir);
    const kept = await attachments.save(PNG);
    const stale = await attachments.save(JPEG);
    const fresh = await attachments.save(GIF);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(join(dir, kept.name), old, old);
    await utimes(join(dir, stale.name), old, old);
    await writeFile(join(dir, 'stray.txt'), 'not ours');

    const hour = 60 * 60 * 1000;
    assert.deepEqual(await attachments.sweep({ inUse: new Set([kept.name]), olderThanMs: hour }), { removed: 1 });
    assert.deepEqual((await readdir(dir)).sort(), [kept.name, fresh.name, 'stray.txt'].sort());

    await mkdir(join(dir, 'empty'));
    assert.deepEqual(await createAttachments(join(dir, 'empty')).sweep({ inUse: new Set(), olderThanMs: 0 }), { removed: 0 });
    assert.deepEqual(await createAttachments(join(dir, 'missing')).sweep({ inUse: new Set(), olderThanMs: 0 }), { removed: 0 });
  });
});
