// A process marker prevents a restore from racing a running server. A crash
// leaves a marker behind; the next process may reclaim it once its PID is gone.
import { readFileSync, unlinkSync } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const LOCK_FILE = 'noot.lock';

function running(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

export async function claimDataLock(dataDir, owner) {
  dataDir = resolve(dataDir);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, LOCK_FILE);
  const token = randomUUID();
  for (let attempt = 0; attempt < 3; attempt++) {
    let handle;
    try {
      handle = await open(file, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, owner, token }));
      await handle.sync();
      await handle.close();
      return () => {
        try {
          if (JSON.parse(readFileSync(file, 'utf8')).token === token) unlinkSync(file);
        } catch {
          // A missing or replaced marker is no longer ours to remove.
        }
      };
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {});
        await unlink(file).catch(() => {});
      }
      if (error.code !== 'EEXIST') throw error;
    }

    let contents;
    try {
      contents = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    let previous;
    try {
      previous = JSON.parse(contents);
    } catch {
      const age = Date.now() - (await stat(file)).mtimeMs;
      if (age < 5000) throw new Error(`The noot data directory is being opened; retry in a moment`);
    }
    if (running(previous?.pid)) {
      throw new Error(
        `Cannot start ${owner}: ${previous.owner || 'another process'} is using ${dataDir} (PID ${previous.pid})`,
      );
    }
    if ((await readFile(file, 'utf8')) === contents) await unlink(file);
  }
  throw new Error(`Could not claim the noot data directory ${dataDir}; retry in a moment`);
}
