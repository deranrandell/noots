import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachmentNamesInNotes, ConflictError, ValidationError } from './store.js';
import { createAttachments, MIME_BY_EXT } from './attachments.js';
import { homedir } from 'node:os';
import { listFolders } from './storage.js';
import { AccountInputError, createAccounts, sessionCookie, clearSessionCookie, cookieSession } from './accounts.js';
import { openDataDirectory } from './data-dir.js';
import { claimDataLock } from './data-lock.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, 'dist');
const KATEX_DIR = join(HERE, 'node_modules', 'katex', 'dist');
const ATTACHMENTS_DIR = join(HERE, 'data', 'attachments');
// Unreferenced attachments younger than this are left alone: an edit in
// progress may be about to reference them.
const ATTACHMENT_GRACE_MS = 60 * 60 * 1000;
// How often a running server re-applies trash and history retention.
const RETENTION_SWEEP_MS = 60 * 60 * 1000;
const JSON_LIMIT = 2 * 1024 * 1024;
const IMPORT_LIMIT = 128 * 1024 * 1024;

class RequestTooLargeError extends Error {}
class UnsupportedMediaTypeError extends Error {}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
};

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}

async function readJson(req, limit = JSON_LIMIT) {
  const body = await readBody(req, limit);
  if (body === null) throw new RequestTooLargeError('JSON request is too large');
  if (!body.length) return {};
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new UnsupportedMediaTypeError('Content-Type must be application/json');
  }
  const data = JSON.parse(body.toString('utf8'));
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new ValidationError('Body must be a JSON object');
  }
  return data;
}

// Raw request body up to `limit` bytes, or null when it is larger. An
// oversized body is still drained so the client gets a response, not a reset.
async function readBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  let tooBig = Number.isFinite(declared) && declared > limit;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if (tooBig) continue;
    size += chunk.length;
    if (size > limit) {
      tooBig = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(chunk);
  }
  return tooBig ? null : Buffer.concat(chunks);
}

async function sweepAttachments(store, attachments) {
  return attachments.sweep({ inUse: await store.attachmentsInUse(), olderThanMs: ATTACHMENT_GRACE_MS });
}

const notFound = (res) => sendJson(res, 404, { error: 'Note not found' });
const notAvailable = (res) => sendJson(res, 404, { error: 'Not found' });
const revisionNotFound = (res) => sendJson(res, 404, { error: 'Version not found' });
const sendRevision = (res, revision) => (revision ? sendJson(res, 200, revision) : revisionNotFound(res));
// Note responses carry the revision as an ETag so clients can send If-Match on PUT.
const sendNote = (res, note) =>
  (note ? sendJson(res, 200, note, { ETag: `"${note.revision}"` }) : notFound(res));

// If-Match: "<revision>" (or W/"...") becomes the update precondition; "*" means none.
function precondition(req) {
  const header = req.headers['if-match'];
  if (header === undefined || header.trim() === '*') return undefined;
  return header.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
}

// API routes: a path pattern plus one handler per allowed method. Handlers get
// { req, res, store, attachments, storage, query, id, revisionId }, where id
// and revisionId are the decoded path parameters (first and second capture)
// and store/attachments are the storage's current ones.
const ROUTES = [
  {
    path: /^\/api\/notes$/,
    methods: {
      GET: async ({ res, store, query }) =>
        sendJson(res, 200, await store.list({
          q: query.get('q') ?? '',
          tags: query.getAll('tag'),
          trash: query.get('trash') === '1',
          archived: query.get('archived') === '1',
          favorites: query.get('favorites') === '1',
        })),
      POST: async ({ req, res, store }) => sendJson(res, 201, await store.create(await readJson(req))),
    },
  },
  {
    // Listed before the id route so "lookup" is never taken for a note id.
    path: /^\/api\/notes\/lookup$/,
    methods: {
      GET: async ({ res, store, query }) => sendNote(res, await store.findByTitle(query.get('title') ?? '')),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)$/,
    methods: {
      GET: async ({ res, store, id }) => sendNote(res, await store.get(id)),
      PUT: async ({ req, res, store, id }) => {
        const ifRevision = precondition(req);
        return sendNote(res, await store.update(id, await readJson(req), { ifRevision }));
      },
      DELETE: async ({ res, store, id }) => {
        if (!(await store.remove(id))) return notFound(res);
        res.writeHead(204);
        res.end();
      },
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/history$/,
    methods: {
      GET: async ({ res, store, id }) => {
        const history = await store.history(id);
        return history ? sendJson(res, 200, history) : notFound(res);
      },
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/restore$/,
    methods: {
      POST: async ({ req, res, store, id }) =>
        sendNote(res, await store.restore(id, (await readJson(req)).revisionId)),
    },
  },
  {
    // POST { name } keeps (or renames) a version; DELETE makes it ordinary again.
    path: /^\/api\/notes\/([^/]+)\/history\/([^/]+)\/keep$/,
    methods: {
      POST: async ({ req, res, store, id, revisionId }) =>
        sendRevision(res, await store.keep(id, revisionId, (await readJson(req)).name)),
      DELETE: async ({ res, store, id, revisionId }) => sendRevision(res, await store.unkeep(id, revisionId)),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/backlinks$/,
    methods: {
      GET: async ({ res, store, id }) => {
        const links = await store.backlinks(id);
        return links ? sendJson(res, 200, links) : notFound(res);
      },
    },
  },
  {
    path: /^\/api\/titles$/,
    methods: {
      GET: async ({ res, store }) => sendJson(res, 200, await store.titles()),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/recover$/,
    methods: {
      POST: async ({ res, store, id }) => sendNote(res, await store.recover(id)),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/archive$/,
    methods: {
      POST: async ({ res, store, id }) => sendNote(res, await store.archive(id)),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/unarchive$/,
    methods: {
      POST: async ({ res, store, id }) => sendNote(res, await store.unarchive(id)),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/forever$/,
    methods: {
      DELETE: async ({ res, store, attachments, id }) => {
        if (!(await store.purge(id))) return notFound(res);
        await sweepAttachments(store, attachments);
        res.writeHead(204);
        res.end();
      },
    },
  },
  {
    path: /^\/api\/trash$/,
    methods: {
      DELETE: async ({ res, store, attachments }) => {
        const result = await store.emptyTrash();
        await sweepAttachments(store, attachments);
        sendJson(res, 200, result);
      },
    },
  },
  {
    // Where notes are stored. PUT { notesDir } switches folders (see storage.js).
    path: /^\/api\/settings$/,
    methods: {
      GET: async ({ res, storage }) => sendJson(res, 200, {
        notesDir: storage.dir,
        defaultDir: storage.defaultDir,
        unavailableDir: storage.unavailableDir ?? null,
      }),
      PUT: async ({ req, res, storage }) => sendJson(res, 200, await storage.relocate((await readJson(req)).notesDir)),
    },
  },
  {
    // Folder listing for the storage picker; starts at the notes folder.
    path: /^\/api\/folders$/,
    methods: {
      GET: async ({ res, query, storage }) =>
        sendJson(res, 200, await listFolders(query.get('path') || storage.dir || homedir())),
    },
  },
  {
    path: /^\/api\/attachments$/,
    methods: {
      POST: async ({ req, res, attachments }) => {
        const body = await readBody(req, attachments.maxBytes);
        if (body === null) {
          const limit = Math.max(1, Math.round(attachments.maxBytes / 1024 / 1024));
          return sendJson(res, 413, { error: `Image is too large (the limit is ${limit} MB)` });
        }
        try {
          sendJson(res, 201, await attachments.save(body));
        } catch (err) {
          if (err instanceof ValidationError) return sendJson(res, 415, { error: err.message });
          throw err;
        }
      },
    },
  },
  {
    // Interface preferences, stored on the server so every client shares them.
    path: /^\/api\/preferences$/,
    methods: {
      GET: async ({ res, preferences }) => (preferences ? sendJson(res, 200, await preferences.get()) : notAvailable(res)),
      PATCH: async ({ req, res, preferences }) =>
        (preferences ? sendJson(res, 200, await preferences.update(await readJson(req))) : notAvailable(res)),
    },
  },
  {
    // One-time upload of preferences a browser kept locally; stored values win.
    path: /^\/api\/preferences\/import$/,
    methods: {
      POST: async ({ req, res, preferences }) =>
        (preferences ? sendJson(res, 200, await preferences.importLocal(await readJson(req))) : notAvailable(res)),
    },
  },
  {
    path: /^\/api\/notes\/([^/]+)\/preferences$/,
    methods: {
      PATCH: async ({ req, res, preferences, id }) => {
        if (!preferences) return notAvailable(res);
        const saved = await preferences.updateNote(id, await readJson(req));
        return saved ? sendJson(res, 200, saved) : notFound(res);
      },
    },
  },
  {
    path: /^\/api\/tags$/,
    methods: {
      GET: async ({ res, store }) => sendJson(res, 200, await store.tags()),
    },
  },
  {
    path: /^\/api\/tasks$/,
    methods: {
      GET: async ({ res, store }) => sendJson(res, 200, await store.tasks()),
    },
  },
  {
    path: /^\/api\/export$/,
    methods: {
      GET: async ({ res, store, attachments }) => {
        const data = await store.exportAll();
        const filename = `noot-export-${data.exportedAt.slice(0, 10)}.json`;
        const images = await attachments.export(await store.attachmentsInUse());
        const json = JSON.stringify({ ...data, version: 2, attachments: images });
        if (Buffer.byteLength(json) > IMPORT_LIMIT) {
          throw new RequestTooLargeError('Backup exceeds the 128 MB import limit');
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        });
        res.end(json);
      },
    },
  },
  {
    path: /^\/api\/import$/,
    methods: {
      POST: async ({ req, res, store, attachments }) => {
        const data = await readJson(req, IMPORT_LIMIT);
        if (!Array.isArray(data.notes)) throw new ValidationError('notes must be an array');
        if (data.version === 2 && !Array.isArray(data.attachments)) {
          throw new ValidationError('Version 2 backups must include attachments');
        }
        if (data.version === 2) {
          const included = new Set(data.attachments.map((image) => image?.name));
          for (const name of attachmentNamesInNotes(data.notes)) {
            if (!included.has(name)) throw new ValidationError(`Backup is missing attachment ${name}`);
          }
        }
        const added = await attachments.restore(data.attachments ?? []);
        try {
          sendJson(res, 200, await store.importNotes(data.notes));
        } catch (err) {
          await attachments.remove(added);
          throw err;
        }
      },
    },
  },
];

// Returns null for malformed percent-encoding (e.g. '%E0%A4%A').
function decodeParam(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

async function handleApi(req, res, url, storage, accountMode = false) {
  if (accountMode && url.pathname === "/api/settings") {
    return req.method === "GET" ? sendJson(res, 200, { serverOwned: true })
      : sendJson(res, 405, { error: "Method not allowed" }, { Allow: "GET" });
  }
  if (accountMode && url.pathname === "/api/folders") return sendJson(res, 404, { error: "Not found" });
  if (accountMode && req.method === 'PUT' && /^\/api\/notes\/[^/]+$/.test(url.pathname) && (!req.headers['if-match'] || req.headers['if-match'] === '*')) {
    return sendJson(res, 428, { error: 'Reload this note before editing' });
  }
  if (!storage.store && !['/api/settings', '/api/folders'].includes(url.pathname)) {
    return sendJson(res, 409, { error: 'Choose a notes folder in Settings before using noot' });
  }
  for (const { path, methods } of ROUTES) {
    const match = url.pathname.match(path);
    if (!match) continue;
    if (!Object.hasOwn(methods, req.method)) {
      return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: Object.keys(methods).join(', ') });
    }
    const id = match[1] === undefined ? undefined : decodeParam(match[1]);
    const revisionId = match[2] === undefined ? undefined : decodeParam(match[2]);
    if (id === null || revisionId === null) return notFound(res);
    // Read the store and attachments per request: Settings can swap them.
    return methods[req.method]({
      req, res, storage, store: storage.store, attachments: storage.attachments, preferences: storage.preferences,
      query: url.searchParams, id, revisionId,
    });
  }
  sendJson(res, 404, { error: 'Not found' });
}

// GET /attachments/<name>: names are uuids, so responses can be cached forever.
async function serveAttachment(req, res, attachments, pathname, privateData = false) {
  const name = pathname.slice('/attachments/'.length);
  let image = null;
  if (req.method === 'GET' && attachments.read) image = await attachments.read(name);
  else if (req.method === 'GET') {
    const file = attachments.resolve(name);
    try {
      if (file) image = { type: MIME_BY_EXT[extname(file).slice(1)], bytes: await readFile(file) };
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  if (!image) return sendJson(res, 404, { error: 'Not found' });
  res.writeHead(200, {
    'Content-Type': image.type,
    'Cache-Control': privateData ? 'private, no-store' : 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(image.bytes);
}

async function serveStatic(req, res, publicDir, pathname) {
  const file = resolve(publicDir, `.${pathname === '/' ? '/index.html' : pathname}`);
  const type = MIME_TYPES[extname(file)];
  if (req.method !== 'GET' || !type || !file.startsWith(publicDir + sep)) {
    return sendJson(res, 404, { error: 'Not found' });
  }
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...(type.startsWith('text/html') ? { 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" } : {}) });
    res.end(content);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    sendJson(res, 404, { error: 'Not found' });
  }
}

async function serveKatex(req, res, pathname) {
  const name = pathname.slice('/katex/'.length);
  if (req.method !== 'GET' || !/^(?:katex\.mjs|katex\.min\.css|fonts\/KaTeX_[A-Za-z0-9-]+\.(?:woff2?|ttf))$/.test(name)) {
    return sendJson(res, 404, { error: 'Not found' });
  }
  try {
    const content = await readFile(join(KATEX_DIR, name));
    const type = name.endsWith('.css') ? 'text/css; charset=utf-8'
      : name.endsWith('.mjs') ? 'text/javascript; charset=utf-8'
      : name.endsWith('.woff2') ? 'font/woff2'
      : name.endsWith('.woff') ? 'font/woff' : 'font/ttf';
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    sendJson(res, 404, { error: 'Not found' });
  }
}

function fixedStorage(store, attachments) {
  return {
    dir: null,
    defaultDir: null,
    store,
    attachments,
    async relocate() {
      throw new ValidationError('The storage folder cannot be changed in this configuration');
    },
  };
}

export function createApp({ storage, store, attachments, accounts, publicOrigin, devOrigin, allowSignup = true, publicDir = PUBLIC_DIR }) {
  // Given a store and attachments directly (as the tests do), they live in a
  // fixed place and the storage folder cannot be changed.
  if (!accounts) storage ??= fixedStorage(store, attachments ?? createAttachments(ATTACHMENTS_DIR));
  const allowedOrigin = publicOrigin ? new URL(publicOrigin) : null;
  const devOrigins = new Set();
  if (devOrigin) {
    const devUrl = new URL(devOrigin);
    devOrigins.add(devUrl.origin);
    if (devUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(devUrl.hostname)) {
      devUrl.hostname = devUrl.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      devOrigins.add(devUrl.origin);
    }
  }
  const attempts = new Map();
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host;
      let hostname;
      try { hostname = host && new URL(`http://${host}`).hostname; }
      catch { return sendJson(res, 403, { error: 'Forbidden host' }); }
      if (allowedOrigin) {
        if (host !== allowedOrigin.host && !(devOrigin && ['localhost', '127.0.0.1'].includes(hostname))) {
          return sendJson(res, 403, { error: 'Forbidden host' });
        }
      } else if (!['localhost', '127.0.0.1'].includes(hostname)) {
        return sendJson(res, 403, { error: 'Forbidden host' });
      }
      if (req.headers.origin && req.headers.origin !== `${allowedOrigin?.origin || `http://${host}`}`
        && !devOrigins.has(req.headers.origin) && req.headers.origin !== process.env.DEV_ORIGIN) {
        return sendJson(res, 403, { error: 'Forbidden origin' });
      }
      const url = new URL(req.url, 'http://localhost');
      let requestStorage = storage;
      if (accounts && (/^\/api(\/|$)/.test(url.pathname) || url.pathname.startsWith('/attachments/'))) {
        const secure = allowedOrigin?.protocol === 'https:';
        if (url.pathname === '/api/auth/config') {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
          return sendJson(res, 200, { signup: allowSignup });
        }
        if (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/register') {
          if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
          if (url.pathname.endsWith('/register') && !allowSignup) return sendJson(res, 403, { error: 'Registration is disabled' });
          const { email, password } = await readJson(req, 16 * 1024);
          const attemptKey = String(email || '').trim().toLowerCase().slice(0, 254);
          const entry = attempts.get(attemptKey) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
          if (entry.until < Date.now()) { entry.count = 0; entry.until = Date.now() + 15 * 60 * 1000; }
          if (++entry.count > 20) return sendJson(res, 429, { error: 'Too many attempts. Try again later.' });
          if (attempts.size > 10000) {
            for (const [key, value] of attempts) if (value.until < Date.now()) attempts.delete(key);
          }
          attempts.set(attemptKey, entry);
          let result;
          if (url.pathname.endsWith('/login')) result = await accounts.login(email, password);
          else {
            try { result = await accounts.register(email, password); }
            catch (error) {
              if (error instanceof AccountInputError) return sendJson(res, 400, { error: error.message });
              throw error;
            }
          }
          if (!result) return sendJson(res, 401, { error: 'Invalid email or password' });
          res.setHeader('Set-Cookie', sessionCookie(result.session.id, secure));
          return sendJson(res, 200, { user: result.user, csrf: result.session.csrf });
        }
        const id = cookieSession(req);
        const identity = id && await accounts.session(id);
        if (!identity) return sendJson(res, 401, { error: 'Sign in to continue' });
        if (url.pathname === '/api/auth/me') {
          if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
          return sendJson(res, 200, { user: identity.user, csrf: identity.session.csrf });
        }
        if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== identity.session.csrf) {
          return sendJson(res, 403, { error: 'Invalid request token' });
        }
        if (url.pathname === '/api/auth/logout') {
          if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
          await accounts.logout(id);
          res.setHeader('Set-Cookie', clearSessionCookie(secure));
          res.writeHead(204); res.end(); return;
        }
        requestStorage = accounts.storageFor(identity.user.id);
      }
      if (/^\/api(\/|$)/.test(url.pathname)) {
        return await (requestStorage.withRequest?.(() => handleApi(req, res, url, requestStorage, Boolean(accounts)))
          ?? handleApi(req, res, url, requestStorage, Boolean(accounts)));
      }
      if (url.pathname.startsWith('/attachments/')) {
        if (!requestStorage.attachments) return sendJson(res, 404, { error: 'Not found' });
        return await (requestStorage.withRequest?.(() => serveAttachment(req, res, requestStorage.attachments, url.pathname, Boolean(accounts)))
          ?? serveAttachment(req, res, requestStorage.attachments, url.pathname, Boolean(accounts)));
      }
      if (url.pathname.startsWith('/katex/')) return await serveKatex(req, res, url.pathname);
      await serveStatic(req, res, publicDir, url.pathname);
    } catch (err) {
      if (err instanceof RequestTooLargeError) return sendJson(res, 413, { error: err.message });
      if (err instanceof UnsupportedMediaTypeError) return sendJson(res, 415, { error: err.message });
      if (err instanceof ValidationError || err instanceof SyntaxError) {
        return sendJson(res, 400, { error: err.message });
      }
      if (err instanceof ConflictError) {
        return sendJson(res, 409, { error: err.message, note: err.note });
      }
      console.error(err);
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const publicOrigin = process.env.PUBLIC_ORIGIN;
  if (!publicOrigin) throw new Error('Set PUBLIC_ORIGIN to the browser URL before starting the server');
  const origin = new URL(publicOrigin);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('PUBLIC_ORIGIN must be an origin without a path, query or credentials');
  }
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) {
    throw new Error('PUBLIC_ORIGIN must use HTTPS');
  }
  process.umask(0o077);
  const dataDir = resolve(process.env.DATA_DIR || join(HERE, 'data'));
  // Opens DATA_DIR/noot.db. On the first start after upgrading, this imports
  // the JSON-file data first; it refuses to start if legacy files hold data the
  // database never imported.
  let db;
  let releaseLock;
  try {
    releaseLock = await claimDataLock(dataDir, 'server');
    db = await openDataDirectory(dataDir, { log: (message) => console.log(message) });
  } catch (error) {
    releaseLock?.();
    console.error(error.message);
    process.exit(1);
  }
  process.once('exit', releaseLock);
  const accounts = createAccounts(db);
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createApp({ accounts, publicOrigin, devOrigin: process.env.DEV_ORIGIN,
    allowSignup: process.env.ALLOW_SIGNUP !== 'false' }).listen(port, host, () => {
    console.log(`noot serving ${publicOrigin} on ${host}:${port}`);
    accounts.sweepAll().catch((error) => console.error('Maintenance failed:', error));
    setInterval(() => accounts.sweepAll().catch((error) => console.error('Maintenance failed:', error)), RETENTION_SWEEP_MS).unref();
  });
  server.once('error', (error) => {
    console.error(error.message);
    db.close();
    process.exitCode = 1;
  });
  // Every write is committed when its request finishes; closing the database
  // also folds the write-ahead log back into noot.db.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      server.close(() => {
        db.close();
        process.exit(0);
      });
    });
  }
}
