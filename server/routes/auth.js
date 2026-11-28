import { tx } from '../db.js';
import { hashPassword, verifyPassword, createSession, destroySession, sessionCookie, clearCookie, readCookie, COOKIE } from '../auth.js';
import { str, oneOf, int, strList, bad, conflict, nowIso, HttpError } from '../util.js';
import { SKILLS, SKILL_GROUPS, DOMAINS, TYPES, GOALS, GITHUB_LANGUAGE_MAP, canonicalSkill } from '../catalog.js';
import { requireUser, profileOf } from '../lib.js';
import { statsFor } from '../points.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB = /^[a-z\d](?:[a-z\d-]{0,38})$/i;

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, github_username: u.github_username });

export function register(router, { db, config }) {
  router.get('/api/catalog', () => ({ skills: SKILLS, groups: SKILL_GROUPS, domains: DOMAINS, types: TYPES, goals: GOALS }));

  router.post('/api/auth/register', { limit: 'auth' }, async (ctx) => {
    const b = ctx.body ?? {};
    const email = str(b.email, 'Email', { max: 200 }).toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid email address.');
    const password = str(b.password, 'Password', { min: 8, max: 200 });
    const name = str(b.name, 'Name', { min: 2, max: 80 });
    const github = str(b.github_username, 'GitHub username', { max: 39 });
    if (!GITHUB.test(github)) throw bad('GitHub username can use letters, numbers and single hyphens.');
    const role = oneOf(b.role, 'Role', ['mentee', 'mentor']);
    if (b.accept_agreement !== true) throw bad('Accept the contributor agreement to create an account.', 'agreement_required');

    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw conflict('An account with this email already exists. Sign in instead.', 'email_taken');
    if (db.prepare('SELECT 1 FROM users WHERE github_username = ?').get(github)) throw conflict('That GitHub username is already linked to an account.', 'github_taken');

    const hash = await hashPassword(password);
    const now = nowIso();
    const id = tx(db, () => {
      const r = db
        .prepare('INSERT INTO users (email, name, password_hash, role, github_username, agreement_accepted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(email, name, hash, role, github, now, now);
      db.prepare('INSERT INTO profiles (user_id) VALUES (?)').run(r.lastInsertRowid);
      return Number(r.lastInsertRowid);
    });
    const token = createSession(db, id);
    ctx.setCookie(sessionCookie(token, { secure: config.secureCookies }));
    return { status: 201, body: { user: publicUser({ id, email, name, role, github_username: github }) } };
  });

  router.post('/api/auth/login', { limit: 'auth' }, async (ctx) => {
    const email = str(ctx.body?.email, 'Email').toLowerCase();
    const password = str(ctx.body?.password, 'Password', { max: 200 });
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = await verifyPassword(password, row?.password_hash ?? null);
    if (!row || !ok) throw new HttpError(401, 'Email or password is incorrect.', 'bad_credentials');
    ctx.setCookie(sessionCookie(createSession(db, row.id), { secure: config.secureCookies }));
    return { user: publicUser(row) };
  });

  router.post('/api/auth/logout', (ctx) => {
    const token = readCookie(ctx.req, COOKIE);
    if (token) destroySession(db, token);
    ctx.setCookie(clearCookie(config.secureCookies));
    return { ok: true };
  });

  router.get('/api/me', (ctx) => {
    if (!ctx.user) return { user: null };
    const stats = statsFor(db, ctx.user.github_username);
    return { user: publicUser(ctx.user), profile: profileOf(db, ctx.user.id), stats };
  });

  router.put('/api/me/profile', (ctx) => {
    const user = requireUser(ctx);
    const b = ctx.body ?? {};
    if (!Array.isArray(b.skills) || b.skills.length > 30) throw bad('Skills must be a list of up to 30 items.');
    const seen = new Set();
    const skills = [];
    for (const s of b.skills) {
      const name = canonicalSkill(str(s?.name, 'Skill name', { max: 40 }));
      const level = int(s?.level, `Level for ${name}`, { min: 1, max: 5 });
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      skills.push({ name, level });
    }
    const domains = strList(b.domains, 'Interests').filter((d) => DOMAINS.includes(d));
    const types = strList(b.types, 'Contribution types').filter((t) => TYPES.includes(t));
    const hours = int(b.hours_per_week, 'Hours per week', { min: 1, max: 40 });
    const goal = oneOf(b.goal, 'Goal', GOALS);
    const bio = str(b.bio, 'Bio', { max: 400, optional: true });
    db.prepare(
      `UPDATE profiles SET skills = ?, domains = ?, types = ?, hours_per_week = ?, goal = ?, bio = ?, onboarded_at = COALESCE(onboarded_at, ?) WHERE user_id = ?`
    ).run(JSON.stringify(skills), JSON.stringify(domains), JSON.stringify(types), hours, goal, bio, nowIso(), user.id);
    return { profile: profileOf(db, user.id) };
  });

  // Pre-fill skills from the user's public GitHub repositories (language share of non-fork repos).
  router.get('/api/me/github-skills', async (ctx) => {
    const user = requireUser(ctx);
    let repos;
    try {
      const res = await config.fetch(`https://api.github.com/users/${encodeURIComponent(user.github_username)}/repos?per_page=100&sort=pushed`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'open-meridian-of-code' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status === 404) throw new HttpError(404, 'GitHub has no user with that username. Add skills by hand instead.', 'github_not_found');
      if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
      repos = await res.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, 'Could not reach GitHub just now. Add your skills by hand, or try again.', 'github_unreachable');
    }
    const counts = new Map();
    let total = 0;
    for (const r of repos.filter((r) => !r.fork && r.language)) {
      const skill = GITHUB_LANGUAGE_MAP[r.language];
      if (!skill) continue;
      counts.set(skill, (counts.get(skill) ?? 0) + 1);
      total++;
    }
    const skills = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, level: n / total >= 0.3 ? 4 : n / total >= 0.1 ? 3 : 2 }));
    return { skills, repos: repos.length };
  });
}
