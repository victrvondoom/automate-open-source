import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256, nowIso } from './util.js';

const SESSION_DAYS = 30;
export const COOKIE = 'omoc_session';

const derive = (pw, salt) =>
  new Promise((resolve, reject) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? reject(e) : resolve(k))));

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await derive(pw, salt)).toString('hex')}`;
}

const DUMMY = hashPassword('not-a-real-password');

export async function verifyPassword(pw, stored) {
  const [scheme, saltHex, keyHex] = (stored ?? (await DUMMY)).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await derive(pw, Buffer.from(saltHex, 'hex'));
  return stored != null && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, expires);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  return token;
}

export function destroySession(db, token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function sessionCookie(token, { secure }) {
  const attrs = [`${COOKIE}=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${SESSION_DAYS * 86400}`];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export const clearCookie = (secure) => `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;

export function userFromRequest(db, req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.github_username, u.created_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(sha256(token), nowIso()) ?? null
  );
}
