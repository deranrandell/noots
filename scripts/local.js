import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const webUrl = 'http://127.0.0.1:5173';
const apiUrl = 'http://127.0.0.1:3101';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = new Set();
let stopping = false;

function startNpm(args, env = process.env) {
  const child = spawn(npm, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

function ended(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

function stopChild(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) stopChild(child);
  setTimeout(() => process.exit(code), 5000).unref();
}

process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
process.on('SIGHUP', () => stop());
if (process.platform !== 'win32') {
  process.on('exit', () => {
    for (const child of children) stopChild(child);
  });
}

async function portIsFree(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') resolve(false);
      else reject(error);
    });
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function ready() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !stopping) {
    try {
      const [page, api] = await Promise.all([
        fetch(webUrl, { signal: AbortSignal.timeout(1000) }),
        fetch(`${webUrl}/api/auth/config`, { signal: AbortSignal.timeout(1000) }),
      ]);
      if (page.ok && api.ok && typeof (await api.json()).signup === 'boolean') return;
    } catch { /* The servers may still be starting. */ }
    await delay(250);
  }
  throw new Error('The local web UI did not start within 30 seconds');
}

async function main() {
  const [apiFree, webFree] = await Promise.all([portIsFree(3101), portIsFree(5173)]);
  if (apiFree !== webFree) {
    throw new Error('Only one local port is available. Stop the process on 3101 or 5173, then retry.');
  }
  if (!existsSync(join(root, 'node_modules', 'vite', 'package.json'))
    || !existsSync(join(root, 'node_modules', 'electron', 'package.json'))) {
    console.log('Installing dependencies (first run)...');
    const installation = await ended(startNpm(['ci']));
    if (installation.code !== 0) throw new Error('npm ci failed');
  }

  if (apiFree) {
    const dev = startNpm(['run', 'dev'], {
      ...process.env,
      PUBLIC_ORIGIN: apiUrl,
      DEV_ORIGIN: webUrl,
      DATA_DIR: join(root, '.dev', 'data'),
      PORT: '3101',
    });
    dev.once('error', (error) => { console.error(error); stop(1); });
    dev.once('exit', (code) => {
      if (!stopping) {
        console.error(`Local server stopped (${code ?? 'signal'}).`);
        stop(code || 1);
      }
    });
  } else {
    console.log('Using the local server already running on ports 3101 and 5173.');
  }
  await ready();
  if (stopping) return;
  console.log(`\nWeb UI: ${webUrl}/`);
  console.log('Opening Electron. Use the same account in both windows.');
  console.log(apiFree ? 'Press Ctrl+C here to stop both applications.\n'
    : 'The existing web server will keep running after this launcher exits.\n');
  const desktopEnv = { ...process.env, NOOT_URL: webUrl };
  delete desktopEnv.ELECTRON_RUN_AS_NODE;
  const desktop = startNpm(['run', 'app'], desktopEnv);
  desktop.once('error', (error) => { console.error(error); stop(1); });
  desktop.once('exit', (code) => {
    if (stopping || code === 0) return;
    console.error('Electron failed to start.');
    if (process.platform === 'linux') console.error('For a chrome-sandbox error, see the Linux fix in README.md.');
    stop(code || 1);
  });
}

main().catch((error) => { console.error(error.message); stop(1); });
