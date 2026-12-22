// Imports a legacy noot notes folder (notes.json and attachments/, for example
// from the single-user app) into an existing account in DATA_DIR/noot.db. The
// account must not have notes or images yet. The source folder is only read.
//
//   DATA_DIR=/path npm run migrate -- <account email> <notes folder>
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createAccounts } from './accounts.js';
import { openDataDirectory } from './data-dir.js';
import { importLegacyFolder } from './legacy-import.js';

export async function migrate({ dataDir, email, sourceDir }) {
  if (!dataDir || !email || !sourceDir) throw new Error('Supply DATA_DIR, account email and source folder');
  const db = await openDataDirectory(resolve(dataDir));
  try {
    const user = await createAccounts(db).findUser(email);
    if (!user) throw new Error('Create the account in noot before migrating its notes');
    const report = await importLegacyFolder({ db, userId: user.id, sourceDir });
    return { notes: report.totals.notes, attachments: report.totals.attachments, report };
  } finally {
    db.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    const result = await migrate({ dataDir: process.env.DATA_DIR, email: process.argv[2], sourceDir: process.argv[3] });
    console.log(`Imported ${result.notes} notes and ${result.attachments} images into the account.`);
    for (const { path, message } of result.report.warnings) console.log(`  - ${path}: ${message}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
