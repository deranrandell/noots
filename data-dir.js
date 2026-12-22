// Opens the server's data directory. DATA_DIR/noot.db is the only store. On
// the first start after upgrading from the JSON-file format, that data is
// imported first (see legacy-import.js). A database beside legacy files it
// never imported is refused, so nobody signs in to an account that looks empty.
import { mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DB_FILE, openDatabase } from './db.js';
import { checkLegacyImported, formatReport, legacyFingerprint, migrateLegacyDataDir } from './legacy-import.js';

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function openDataDirectory(dataDir, { now, log = () => {}, hooks } = {}) {
  dataDir = resolve(dataDir);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, DB_FILE);
  if (!(await exists(file)) && (await legacyFingerprint(dataDir))) {
    const report = await migrateLegacyDataDir(dataDir, { now, hooks });
    log(formatReport(report, `Imported the JSON-file data in ${dataDir} into ${file}. The original files were not changed.`));
  }
  const db = openDatabase(file);
  try {
    const legacy = await legacyFingerprint(dataDir);
    if (legacy) {
      checkLegacyImported(db, legacy, dataDir);
      log(`The JSON-file data in ${dataDir} was imported into ${DB_FILE} and is no longer used. Move it elsewhere once you have checked the import.`);
    }
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
