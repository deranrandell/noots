// Copy an existing file-backed notes folder into one account without changing the source.
import { cp, lstat, mkdir, readFile, rename, rm, copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAccounts } from './accounts.js';

export async function migrate({ dataDir, email, sourceDir }) {
  if (!dataDir || !email || !sourceDir) throw new Error('Supply DATA_DIR, account email and source folder');
  const accounts = createAccounts(resolve(dataDir));
  const user = await accounts.findUser(email);
  if (!user) throw new Error('Create the account in noot before migrating its notes');
  const source = resolve(sourceDir);
  const destination = join(resolve(dataDir), 'users', user.id);
  if (source === destination) throw new Error('Source and destination must differ');
  const notesFile = join(source, 'notes.json');
  const notes = JSON.parse(await readFile(notesFile, 'utf8'));
  if (!Array.isArray(notes)) throw new Error('Source notes.json must contain an array');
  try { await lstat(destination); throw new Error('Account already has a notes folder; migration will not overwrite it'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await mkdir(temporary, { mode: 0o700 });
    await copyFile(notesFile, join(temporary, 'notes.json'));
    try { await cp(join(source, 'attachments'), join(temporary, 'attachments'), { recursive: true, errorOnExist: true, force: false }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
  return { notes: notes.length, destination };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const result = await migrate({ dataDir: process.env.DATA_DIR, email: process.argv[2], sourceDir: process.argv[3] });
    console.log(`Copied ${result.notes} notes to ${result.destination}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
