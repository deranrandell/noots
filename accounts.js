import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { sql, transaction } from './db.js';
import { createDbStore } from './db-store.js';
import { createDbAttachments } from './db-attachments.js';
import { createDbPreferences } from './db-preferences.js';

const scrypt = promisify(scryptCallback);
export class AccountInputError extends Error {}
const COOKIE = 'noot_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const token = () => randomBytes(32).toString('hex');
const validEmail = (email) => typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
// const validPassword = (password) => typeof password === 'string' && password.length >= 12 && password.length <= 1024;
const validPassword = (password) => typeof password === 'string' && password.length > 0;
const publicUser = (user) => ({ id: user.id, email: user.email });
const normalEmail = (email) => String(email || '').trim().toLowerCase();
// Sessions are looked up by a hash of the cookie value, so the database never
// holds a token that could be replayed.
export const sessionTokenHash = (id) => createHash('sha256').update(id).digest('hex');
// Unused attachments younger than this are kept by the maintenance sweep.
const ATTACHMENT_GRACE_MS = 60 * 60 * 1000;

export function createAccounts(db, { now = Date.now } = {}) {
  const stores = new Map();
  async function hash(password, salt) { return (await scrypt(password, salt, 64)).toString('hex'); }
  const findByEmail = (email) => sql(db, 'SELECT id, email, password_salt, password_hash FROM users WHERE email = ?').get(email);
  function issue(user) {
    const session = { id: token(), userId: user.id, csrf: token(), expiresAt: now() + SESSION_MS };
    sql(db, 'DELETE FROM sessions WHERE expires_at <= ?').run(now());
    sql(db, 'INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)')
      .run(sessionTokenHash(session.id), user.id, session.csrf, session.expiresAt);
    return { session, user: publicUser(user) };
  }
  return {
    async register(email, password) {
      email = typeof email === 'string' ? email.trim().toLowerCase() : email;
      if (!validEmail(email)) throw new AccountInputError('Enter a valid email address');
      if (!validPassword(password)) throw new AccountInputError('Enter a password');
      if (findByEmail(email)) throw new AccountInputError('Account already exists');
      const salt = token();
      const user = { id: randomUUID(), email, passwordHash: await hash(password, salt) };
      return transaction(db, () => {
        // Another registration may have taken the address while hashing.
        if (findByEmail(email)) throw new AccountInputError('Account already exists');
        sql(db, 'INSERT INTO users (id, email, password_salt, password_hash) VALUES (?, ?, ?, ?)').run(user.id, email, salt, user.passwordHash);
        return issue(user);
      });
    },
    async login(email, password) {
      const user = findByEmail(normalEmail(email));
      // A hash even for unknown accounts avoids a cheap account enumeration timing signal.
      const expected = user?.password_hash || '0'.repeat(128);
      const actual = await hash(String(password || ''), user?.password_salt || '0'.repeat(64));
      if (!user || !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'))) return null;
      return transaction(db, () => issue(user));
    },
    async session(id) {
      if (typeof id !== 'string' || !id) return null;
      const row = sql(db, `SELECT s.user_id, s.csrf, s.expires_at, u.email FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`).get(sessionTokenHash(id), now());
      if (!row) return null;
      return {
        session: { id, userId: row.user_id, csrf: row.csrf, expiresAt: row.expires_at },
        user: { id: row.user_id, email: row.email },
      };
    },
    async logout(id) {
      if (typeof id === 'string') sql(db, 'DELETE FROM sessions WHERE token_hash = ?').run(sessionTokenHash(id));
    },
    async findUser(email) {
      const user = findByEmail(normalEmail(email));
      return user ? publicUser(user) : null;
    },
    // Retention, the attachment sweep and expired sessions, for every account.
    async sweepAll() {
      sql(db, 'DELETE FROM sessions WHERE expires_at <= ?').run(now());
      for (const { id } of sql(db, 'SELECT id FROM users').all()) {
        const storage = this.storageFor(id);
        await storage.withRequest(async () => {
          await storage.store.sweep();
          await storage.attachments.sweep({ inUse: await storage.store.attachmentsInUse(), olderThanMs: ATTACHMENT_GRACE_MS });
        });
      }
    },
    storageFor(userId) {
      if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error('Invalid account ID');
      if (!stores.has(userId)) {
        let requestQueue = Promise.resolve();
        stores.set(userId, {
          withRequest(action) { const next = requestQueue.then(action); requestQueue = next.catch(() => {}); return next; },
          store: createDbStore(db, userId),
          attachments: createDbAttachments(db, userId),
          preferences: createDbPreferences(db, userId),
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
