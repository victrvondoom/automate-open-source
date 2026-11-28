import { createHash } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const bad = (message, code = 'invalid') => new HttpError(400, message, code);
export const unauthorized = () => new HttpError(401, 'Sign in to continue.', 'unauthorized');
export const forbidden = (m = 'You do not have access to this.') => new HttpError(403, m, 'forbidden');
export const notFound = (m = 'Not found.') => new HttpError(404, m, 'not_found');
export const conflict = (m, code = 'conflict') => new HttpError(409, m, code);

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const nowIso = () => new Date().toISOString();

export function str(v, name, { min = 1, max = 200, optional = false } = {}) {
  if (v == null || v === '') {
    if (optional) return '';
    throw bad(`${name} is required.`);
  }
  if (typeof v !== 'string') throw bad(`${name} must be text.`);
  const s = v.trim();
  if (s.length < min) throw bad(`${name} needs at least ${min} characters.`);
  if (s.length > max) throw bad(`${name} can be at most ${max} characters.`);
  return s;
}

export function oneOf(v, name, list) {
  if (!list.includes(v)) throw bad(`${name} must be one of: ${list.join(', ')}.`);
  return v;
}

export function int(v, name, { min = 0, max = 1e9 } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

export function strList(v, name, { max = 20, itemMax = 40 } = {}) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw bad(`${name} must be a list.`);
  if (v.length > max) throw bad(`${name} can have at most ${max} items.`);
  const out = [];
  for (const item of v) {
    if (typeof item !== 'string') throw bad(`${name} must contain text only.`);
    const s = item.trim();
    if (!s) continue;
    if (s.length > itemMax) throw bad(`${name} items can be at most ${itemMax} characters.`);
    if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

export function httpUrl(v, name, { optional = false } = {}) {
  if (v == null || v === '') {
    if (optional) return '';
    throw bad(`${name} is required.`);
  }
  let u;
  try {
    u = new URL(String(v).trim());
  } catch {
    throw bad(`${name} must be a full link starting with https://.`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad(`${name} must start with https://.`);
  if (String(v).length > 300) throw bad(`${name} is too long.`);
  return u.toString();
}

export function parseRepoUrl(v) {
  const url = httpUrl(v, 'Repository link');
  const u = new URL(url);
  if (u.hostname !== 'github.com') throw bad('Repository link must point to github.com.');
  const [owner, name] = u.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
  if (!owner || !name) throw bad('Repository link must look like https://github.com/owner/repo.');
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) throw bad('Repository link has unsupported characters.');
  return { url: `https://github.com/${owner}/${name}`, owner, name };
}

export const iso = (d) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());
