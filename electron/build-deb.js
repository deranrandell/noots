import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const homepage = process.env.NOOT_HOMEPAGE;
const maintainer = process.env.NOOT_MAINTAINER;
if (!homepage || !maintainer || !/^https:\/\//.test(homepage)) {
  console.error('Set NOOT_HOMEPAGE to an HTTPS project URL and NOOT_MAINTAINER to the package maintainer');
  process.exit(1);
}
const result = spawnSync(process.execPath, [
  join('node_modules', 'electron-builder', 'cli.js'), '--linux', 'deb',
  `-c.extraMetadata.homepage=${homepage}`, `-c.linux.maintainer=${maintainer}`,
], { stdio: 'inherit' });
process.exit(result.status ?? 1);
