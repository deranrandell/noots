import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

test('the Electron client has no database and ships no server modules', async () => {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.build.files, ['dist/**', 'electron/**', 'package.json']);
  for (const name of await readdir(join(root, 'electron'))) {
    if (!name.endsWith('.js')) continue;
    const source = await readFile(join(root, 'electron', name), 'utf8');
    assert.doesNotMatch(source, /node:sqlite|better-sqlite3|\.\.\/(db|db-store|db-attachments|db-preferences|data-dir|accounts|store|server)\.js/, name);
  }
});
