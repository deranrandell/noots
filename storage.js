// Where notes live. Each person chooses a folder for notes.json and
// attachments/. That choice is kept outside the project in their home folder.
// Existing project-local data is detected once so upgrading keeps old notes.
import { access, constants, copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createStore, ValidationError } from './store.js';
import { createAttachments } from './attachments.js';

const NOTES_FILE = 'notes.json';
const ATTACHMENTS_DIR = 'attachments';

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

async function readSettings(file) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return {};
    throw err;
  }
}

async function writeSettings(file, data) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

// Copy the files of a flat folder, never overwriting what is already there.
async function copyFolder(from, to) {
  let names;
  try {
    names = await readdir(from);
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  await mkdir(to, { recursive: true });
  for (const name of names) {
    if (name.endsWith('.tmp') || (await exists(join(to, name)))) continue;
    await copyFile(join(from, name), join(to, name));
  }
}

// Subfolders of `path`, for the folder picker: hidden entries are skipped. A
// path that is not a readable folder is a ValidationError.
export async function listFolders(path) {
  if (typeof path !== 'string' || !isAbsolute(path.trim())) {
    throw new ValidationError('path must be an absolute folder path');
  }
  const dir = resolve(path.trim());
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(err.code)) throw new ValidationError(`Cannot open ${dir}`);
    throw err;
  }
  const folders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({ name: entry.name, path: join(dir, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, folders };
}

async function directoryExists(dir) {
  try {
    return (await stat(dir)).isDirectory();
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(err.code)) return false;
    throw err;
  }
}

export async function createStorage({ settingsFile, defaultDir = null, legacyDir = null, legacySettingsFile = null, storeOptions = {} }) {
  const settings = await readSettings(settingsFile);
  let requests = Promise.resolve();
  const open = (dir) => dir ? ({
    dir,
    store: createStore(join(dir, NOTES_FILE), storeOptions),
    attachments: createAttachments(join(dir, ATTACHMENTS_DIR)),
  }) : ({ dir: null, store: null, attachments: null });
  const savedDir = typeof settings.notesDir === 'string' && isAbsolute(settings.notesDir)
    ? resolve(settings.notesDir) : null;
  let chosen = null;
  let unavailableDir = null;
  if (savedDir) {
    if (await directoryExists(savedDir)) chosen = savedDir;
    else unavailableDir = savedDir;
  } else if (defaultDir) {
    chosen = resolve(defaultDir);
  } else {
    const legacySettings = legacySettingsFile ? await readSettings(legacySettingsFile) : {};
    const previousDir = typeof legacySettings.notesDir === 'string' && isAbsolute(legacySettings.notesDir)
      ? resolve(legacySettings.notesDir) : null;
    if (previousDir && await directoryExists(previousDir)) chosen = previousDir;
    else if (legacyDir && await exists(join(legacyDir, NOTES_FILE))) chosen = resolve(legacyDir);
    if (chosen) {
      await writeSettings(settingsFile, { ...settings, notesDir: chosen });
      settings.notesDir = chosen;
    }
  }

  const storage = {
    ...open(chosen),
    defaultDir: defaultDir ? resolve(defaultDir) : null,
    unavailableDir,

    // API requests share this queue with relocation, so no edit can land in
    // the old folder between the final flush and the switch.
    withRequest(action) {
      const task = requests.then(action);
      requests = task.catch(() => {});
      return task;
    },

    // Switch to `newDir`. A folder that already holds notes is simply opened;
    // any other folder receives a copy of the current notes and attachments
    // first, and the originals stay where they are. Returns what happened.
    async relocate(newDir) {
      if (typeof newDir !== 'string' || !newDir.trim()) {
        throw new ValidationError('notesDir must be a folder path');
      }
      if (!isAbsolute(newDir.trim())) throw new ValidationError('The storage folder must be an absolute path');
      const dir = resolve(newDir.trim());
      if (dir === storage.dir) return { notesDir: dir, changed: false, copied: false };
      try {
        await mkdir(dir, { recursive: true });
        await access(dir, constants.W_OK);
        if (!(await stat(dir)).isDirectory()) throw new Error('not a directory');
      } catch {
        throw new ValidationError(`Cannot use ${dir}: it is not a folder this app can write to`);
      }
      let copied = false;
      if (storage.store && !(await exists(join(dir, NOTES_FILE)))) {
        await storage.store.flush();
        const source = join(storage.dir, NOTES_FILE);
        if (await exists(source)) {
          await copyFile(source, join(dir, NOTES_FILE));
          copied = true;
        }
        await copyFolder(join(storage.dir, ATTACHMENTS_DIR), join(dir, ATTACHMENTS_DIR));
      }
      await writeSettings(settingsFile, { ...settings, notesDir: dir });
      settings.notesDir = dir;
      Object.assign(storage, open(dir));
      storage.unavailableDir = null;
      return { notesDir: dir, changed: true, copied };
    },
  };
  return storage;
}
