import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { createStore } from './store.js';
import { createAttachments } from './attachments.js';

const scrypt = promisify(scryptCallback);
export class AccountInputError extends Error {}
const COOKIE = 'noot_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const token = () => randomBytes(32).toString('hex');
const validEmail = (email) => typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
const validPassword = (password) => typeof password === 'string' && password.length >= 12 && password.length <= 1024;
const publicUser = (user) => ({ id: user.id, email: user.email });

export function createAccounts(dataDir) {
  const file = join(dataDir, 'accounts.json');
  const stores = new Map();
  let state;
  let queue = Promise.resolve();
  async function load() {
    if (state) return state;
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    try { state = JSON.parse(await readFile(file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { users: [], sessions: [] };
    }
    if (!Array.isArray(state.users) || !Array.isArray(state.sessions)) throw new Error('Invalid accounts file');
    return state;
  }
  async function persist() {
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(state), { mode: 0o600 });
    await rename(temp, file);
  }
  function locked(action) {
    const next = queue.then(async () => { await load(); return action(); });
    queue = next.catch(() => {});
    return next;
  }
  async function hash(password, salt) { return (await scrypt(password, salt, 64)).toString('hex'); }
  function issue(user) {
    const session = { id: token(), userId: user.id, csrf: token(), expiresAt: Date.now() + SESSION_MS };
    state.sessions = state.sessions.filter((item) => item.expiresAt > Date.now());
    state.sessions.push(session);
    return { session, user: publicUser(user) };
  }
  return {
    async register(email, password) {
      return locked(async () => {
        email = typeof email === 'string' ? email.trim().toLowerCase() : email;
        if (!validEmail(email)) throw new AccountInputError('Enter a valid email address');
        if (!validPassword(password)) throw new AccountInputError('Password must be 12 to 1024 characters');
        if (state.users.some((item) => item.email === email)) throw new AccountInputError('Account already exists');
        const salt = token();
        const user = { id: randomUUID(), email, salt, passwordHash: await hash(password, salt) };
        state.users.push(user);
        const result = issue(user);
        await persist();
        return result;
      });
    },
    async login(email, password) {
      return locked(async () => {
        const user = state.users.find((item) => item.email === String(email || '').trim().toLowerCase());
        // A hash even for unknown accounts avoids a cheap account enumeration timing signal.
        const expected = user?.passwordHash || '0'.repeat(128);
        const actual = await hash(String(password || ''), user?.salt || '0'.repeat(64));
        if (!user || !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'))) return null;
        const result = issue(user);
        await persist();
        return result;
      });
    },
    async session(id) {
      await queue;
      await load();
      const session = state.sessions.find((item) => item.id === id && item.expiresAt > Date.now());
      const user = session && state.users.find((item) => item.id === session.userId);
      return user ? { session, user: publicUser(user) } : null;
    },
    async logout(id) {
      return locked(async () => { state.sessions = state.sessions.filter((item) => item.id !== id); await persist(); });
    },
    async findUser(email) {
      await queue; await load();
      const user = state.users.find((item) => item.email === String(email).trim().toLowerCase());
      return user ? publicUser(user) : null;
    },
    async sweepAll() {
      await queue; await load();
      for (const user of state.users) {
        const storage = this.storageFor(user.id);
        await storage.withRequest(async () => {
          await storage.store.sweep();
          await storage.attachments.sweep({ inUse: await storage.store.attachmentsInUse(), olderThanMs: 60 * 60 * 1000 });
        });
      }
    },
    storageFor(userId) {
      if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error('Invalid account ID');
      if (!stores.has(userId)) {
        const dir = join(dataDir, 'users', userId);
        let requestQueue = Promise.resolve();
        stores.set(userId, {
          withRequest(action) { const next = requestQueue.then(action); requestQueue = next.catch(() => {}); return next; },
          store: createStore(join(dir, 'notes.json')),
          attachments: createAttachments(join(dir, 'attachments')),
        });
      }
      return stores.get(userId);
    },
  };
}

export function sessionCookie(id, secure) {
  return `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; ${secure ? 'Secure; ' : ''}Max-Age=${SESSION_MS / 1000}`;
}
export function clearSessionCookie(secure) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; ${secure ? 'Secure; ' : ''}Max-Age=0`;
}
export function cookieSession(req) {
  return req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
}
