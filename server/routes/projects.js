import { randomBytes } from 'node:crypto';
import { tx, json } from '../db.js';
import { str, int, strList, httpUrl, parseRepoUrl, bad, conflict, nowIso, HttpError, oneOf } from '../util.js';
import { DOMAINS, TYPES, canonicalSkill } from '../catalog.js';
import { computeHealth } from '../health.js';
import { scoreProject, skillGap, learningPath, friendlyIssueCount } from '../matching.js';
import { requireUser, requireMentor, loadProject, loadOwnedProject, isMember, issuesOf, profileOf, mentorRating, parseProject } from '../lib.js';
import { statsFor } from '../points.js';

const CHANNEL_KEYS = ['discord', 'matrix', 'slack', 'forum', 'email'];

function channelsFrom(v) {
  if (v == null) return {};
  if (typeof v !== 'object') throw bad('Channels must be an object.');
  const out = {};
  for (const k of CHANNEL_KEYS) {
    if (!v[k]) continue;
    out[k] = k === 'email' ? str(v[k], 'Email channel', { max: 200 }) : httpUrl(v[k], `${k} link`);
  }
  return out;
}

function projectInput(b) {
  return {
    name: str(b.name, 'Project name', { min: 2, max: 80 }),
    description: str(b.description, 'Description', { min: 10, max: 1000 }),
    stack: strList(b.stack, 'Stack', { max: 12 }).map(canonicalSkill),
    domains: strList(b.domains, 'Domains').filter((d) => DOMAINS.includes(d)),
    types: strList(b.types, 'Contribution types').filter((t) => TYPES.includes(t)),
    hours_per_week: int(b.hours_per_week ?? 4, 'Hours per week', { min: 1, max: 40 }),
    channels: channelsFrom(b.channels),
  };
}

export function register(router, { db }) {
  const ownerCard = (ownerId) => {
    const o = db.prepare('SELECT id, name, github_username, role FROM users WHERE id = ?').get(ownerId);
    return { ...o, ...mentorRating(db, ownerId), openSlots: db.prepare("SELECT COUNT(*) AS n FROM mentor_slots WHERE mentor_id = ? AND status = 'open' AND starts_at > ?").get(ownerId, nowIso()).n };
  };

  function card(row, viewerProfile) {
    const project = parseProject(row);
    const health = computeHealth(db, row);
    const issues = issuesOf(db, row.id);
    const open = issues.filter((i) => i.state === 'open');
    const out = {
      ...project,
      health: { vitality: health.vitality, lastCommitDays: health.lastCommitDays, medianReviewHours: health.medianReviewHours },
      openIssues: open.length,
      friendlyIssues: friendlyIssueCount(issues),
      memberCount: db.prepare('SELECT COUNT(*) AS n FROM project_members WHERE project_id = ?').get(row.id).n,
      owner: db.prepare('SELECT name, github_username FROM users WHERE id = ?').get(row.owner_id),
    };
    if (viewerProfile?.onboarded && !project.archived) {
      const m = scoreProject(viewerProfile, project, health, issues);
      out.match = { score: m.score, reasons: m.reasons, gap: m.gap };
    }
    return out;
  }

  router.post('/api/projects', (ctx) => {
    const user = requireMentor(ctx);
    const repo = parseRepoUrl(ctx.body?.repo_url);
    const input = projectInput(ctx.body ?? {});
    if (db.prepare('SELECT 1 FROM projects WHERE repo_url = ?').get(repo.url)) throw conflict('This repository is already registered.', 'repo_taken');
    const secret = randomBytes(24).toString('hex');
    const id = tx(db, () => {
      const r = db
        .prepare(
          `INSERT INTO projects (owner_id, name, description, repo_url, repo_owner, repo_name, stack, domains, types, hours_per_week, channels, webhook_secret, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(user.id, input.name, input.description, repo.url, repo.owner, repo.name, JSON.stringify(input.stack), JSON.stringify(input.domains), JSON.stringify(input.types), input.hours_per_week, JSON.stringify(input.channels), secret, nowIso());
      db.prepare('INSERT INTO threads (project_id, issue_number, title, created_by, created_at) VALUES (?, NULL, ?, ?, ?)').run(r.lastInsertRowid, 'General', user.id, nowIso());
      return Number(r.lastInsertRowid);
    });
    return { status: 201, body: { id } };
  });

  router.patch('/api/projects/:id', (ctx) => {
    const { row } = loadOwnedProject(db, ctx, ctx.params.id);
    const input = projectInput({ ...parseProject(row), ...ctx.body });
    const archived = ctx.body?.archived == null ? row.archived : ctx.body.archived ? 1 : 0;
    db.prepare('UPDATE projects SET name=?, description=?, stack=?, domains=?, types=?, hours_per_week=?, channels=?, archived=? WHERE id=?').run(
      input.name, input.description, JSON.stringify(input.stack), JSON.stringify(input.domains), JSON.stringify(input.types), input.hours_per_week, JSON.stringify(input.channels), archived, row.id
    );
    return { ok: true };
  });

  router.get('/api/projects', (ctx) => {
    const { q = '', stack = '', vitality = '', sort = '' } = ctx.query;
    const profile = ctx.user ? profileOf(db, ctx.user.id) : null;
    let rows = db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all();
    const needle = q.trim().toLowerCase();
    if (needle) rows = rows.filter((r) => `${r.name} ${r.description}`.toLowerCase().includes(needle));
    let cards = rows.map((r) => card(r, profile));
    if (stack) cards = cards.filter((c) => c.stack.some((s) => s.toLowerCase() === stack.toLowerCase()));
    if (vitality) cards = cards.filter((c) => c.health.vitality === vitality);
    if (sort === 'match') cards.sort((a, b) => (b.match?.score ?? -1) - (a.match?.score ?? -1));
    return { projects: cards };
  });

  // The weekly five: top matches for the signed-in contributor.
  router.get('/api/matches', (ctx) => {
    const user = requireUser(ctx);
    const profile = profileOf(db, user.id);
    if (!profile?.onboarded) return { onboarded: false, matches: [] };
    const cards = db
      .prepare('SELECT * FROM projects WHERE archived = 0 AND owner_id != ?')
      .all(user.id)
      .map((r) => card(r, profile))
      .filter((c) => c.match && c.health.vitality !== 'Archived')
      .sort((a, b) => b.match.score - a.match.score)
      .slice(0, 5);
    return { onboarded: true, matches: cards };
  });

  router.get('/api/projects/:id', (ctx) => {
    const { row, project } = loadProject(db, ctx.params.id);
    const profile = ctx.user ? profileOf(db, ctx.user.id) : null;
    const issues = issuesOf(db, row.id);
    const health = computeHealth(db, row);
    const { heatmap, ...healthSummary } = health;
    const view = { ...project, health: healthSummary, heatmap, issues: issues.filter((i) => i.state === 'open').slice(0, 50), owner: ownerCard(row.owner_id) };
    view.memberCount = db.prepare('SELECT COUNT(*) AS n FROM project_members WHERE project_id = ?').get(row.id).n;
    view.openMissions = db.prepare("SELECT COUNT(*) AS n FROM missions WHERE project_id = ? AND status = 'open'").get(row.id).n;
    view.viewer = {
      isOwner: ctx.user?.id === row.owner_id,
      isMember: ctx.user ? isMember(db, row.id, ctx.user.id) : false,
    };
    if (profile?.onboarded) {
      const m = scoreProject(profile, project, health, issues);
      view.match = { score: m.score, reasons: m.reasons };
      view.skills = { have: m.have, gap: m.gap, path: learningPath(m.gap) };
    } else if (ctx.user) {
      view.skills = { have: [], gap: project.stack, path: learningPath(project.stack), needsProfile: true };
    }
    return view;
  });

  router.post('/api/projects/:id/join', (ctx) => {
    const user = requireUser(ctx);
    const { row } = loadProject(db, ctx.params.id);
    if (row.archived) throw conflict('This project is archived and not accepting new contributors.', 'archived');
    if (row.owner_id === user.id) throw conflict('You own this project, so you already have its workspace.', 'is_owner');
    db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, joined_at) VALUES (?, ?, ?)').run(row.id, user.id, nowIso());
    return { ok: true, roomUrl: `#/room/${row.id}` };
  });

  router.delete('/api/projects/:id/join', (ctx) => {
    const user = requireUser(ctx);
    const { row } = loadProject(db, ctx.params.id);
    db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(row.id, user.id);
    return { ok: true };
  });

  // Community-rated maintainer responsiveness. Members only, one vote each.
  router.put('/api/projects/:id/rating', (ctx) => {
    const user = requireUser(ctx);
    const { row } = loadProject(db, ctx.params.id);
    if (!isMember(db, row.id, user.id)) throw new HttpError(403, 'Join the workspace before rating the maintainers.', 'forbidden');
    const score = int(ctx.body?.score, 'Score', { min: 1, max: 5 });
    db.prepare('INSERT INTO project_ratings (project_id, user_id, score) VALUES (?, ?, ?) ON CONFLICT (project_id, user_id) DO UPDATE SET score = excluded.score').run(row.id, user.id, score);
    return { ok: true };
  });

  router.get('/api/projects/:id/dashboard', (ctx) => {
    const { row, project } = loadOwnedProject(db, ctx, ctx.params.id);
    const health = computeHealth(db, row);
    const proto = ctx.req.headers['x-forwarded-proto']?.split(',')[0] ?? 'http';
    const base = `${proto}://${ctx.req.headers.host}`;
    const events = db.prepare('SELECT kind, actor, title, occurred_at FROM project_events WHERE project_id = ? ORDER BY occurred_at DESC LIMIT 25').all(row.id);
    const members = db
      .prepare('SELECT u.id, u.name, u.github_username, m.joined_at FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.joined_at')
      .all(row.id);
    const contributors = db
      .prepare(
        `SELECT c.subject AS github_username, COUNT(*) AS contributions, SUM(c.points) AS points,
                SUM(c.kind = 'pr_merged') AS merged_prs, u.name AS name
         FROM contributions c LEFT JOIN users u ON lower(u.github_username) = c.subject
         WHERE c.project_id = ? GROUP BY c.subject ORDER BY points DESC`
      )
      .all(row.id);
    const deliveries = db.prepare('SELECT COUNT(*) AS n, MAX(received_at) AS last FROM webhook_deliveries WHERE project_id = ?').get(row.id);
    return {
      project,
      health,
      webhook: { url: `${base}/api/webhooks/github/${row.id}`, secret: row.webhook_secret, deliveries: deliveries.n, lastDeliveryAt: deliveries.last, events: ['push', 'pull_request', 'pull_request_review', 'issues'] },
      events,
      members,
      contributors,
    };
  });

  router.post('/api/projects/:id/webhook-secret', (ctx) => {
    const { row } = loadOwnedProject(db, ctx, ctx.params.id);
    const secret = randomBytes(24).toString('hex');
    db.prepare('UPDATE projects SET webhook_secret = ? WHERE id = ?').run(secret, row.id);
    return { secret };
  });

  // Pull open issues straight from GitHub (public repos) so a project is useful before its webhook fires.
  router.post('/api/projects/:id/sync-issues', async (ctx, { config }) => {
    const { row } = loadOwnedProject(db, ctx, ctx.params.id);
    let items;
    try {
      const res = await config.fetch(`https://api.github.com/repos/${row.repo_owner}/${row.repo_name}/issues?state=open&per_page=50`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'open-meridian-of-code' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 404) throw new HttpError(404, 'GitHub cannot see this repository. It must be public.', 'github_not_found');
      if (!res.ok) throw new Error(String(res.status));
      items = await res.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, 'Could not reach GitHub just now. Try again in a minute.', 'github_unreachable');
    }
    let n = 0;
    for (const i of items.filter((x) => !x.pull_request)) {
      db.prepare(
        `INSERT INTO project_issues (project_id, number, title, labels, state, url, opened_at) VALUES (?, ?, ?, ?, 'open', ?, ?)
         ON CONFLICT (project_id, number) DO UPDATE SET title = excluded.title, labels = excluded.labels, url = excluded.url`
      ).run(row.id, i.number, String(i.title).slice(0, 200), JSON.stringify(i.labels.map((l) => l.name)), i.html_url, i.created_at);
      n++;
    }
    return { synced: n };
  });

  router.get('/api/projects/:id/office-hours', (ctx) => {
    const { row } = loadProject(db, ctx.params.id);
    const showLink = ctx.user && (row.owner_id === ctx.user.id || isMember(db, row.id, ctx.user.id));
    const list = db.prepare('SELECT id, starts_at, duration_min, topic, link FROM office_hours WHERE project_id = ? AND starts_at > ? ORDER BY starts_at LIMIT 10').all(row.id, new Date(Date.now() - 3600e3).toISOString());
    return { officeHours: list.map((o) => ({ ...o, link: showLink ? o.link : null })) };
  });

  router.post('/api/projects/:id/office-hours', (ctx) => {
    const { row } = loadOwnedProject(db, ctx, ctx.params.id);
    const startsAt = new Date(str(ctx.body?.starts_at, 'Start time'));
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now()) throw bad('Start time must be a date in the future.');
    const duration = oneOf(int(ctx.body?.duration_min ?? 30, 'Duration', { min: 15, max: 180 }), 'Duration', [15, 30, 45, 60, 90, 120, 180]);
    db.prepare('INSERT INTO office_hours (project_id, starts_at, duration_min, topic, link) VALUES (?, ?, ?, ?, ?)').run(
      row.id, startsAt.toISOString(), duration, str(ctx.body?.topic, 'Topic', { max: 120 }), httpUrl(ctx.body?.link, 'Meeting link')
    );
    return { status: 201, body: { ok: true } };
  });
}
