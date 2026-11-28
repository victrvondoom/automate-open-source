import { json } from './db.js';
import { unauthorized, forbidden, notFound } from './util.js';

export const requireUser = (ctx) => {
  if (!ctx.user) throw unauthorized();
  return ctx.user;
};

export function requireMentor(ctx) {
  const u = requireUser(ctx);
  if (u.role !== 'mentor') throw forbidden('Only mentor accounts can do this.');
  return u;
}

export function parseProject(row) {
  return {
    id: row.id,
    owner_id: row.owner_id,
    name: row.name,
    description: row.description,
    repo_url: row.repo_url,
    repo_owner: row.repo_owner,
    repo_name: row.repo_name,
    stack: json(row.stack, []),
    domains: json(row.domains, []),
    types: json(row.types, []),
    hours_per_week: row.hours_per_week,
    channels: json(row.channels, {}),
    archived: !!row.archived,
    created_at: row.created_at,
  };
}

export function loadProject(db, id) {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(id));
  if (!row) throw notFound('Project not found.');
  return { row, project: parseProject(row) };
}

export function loadOwnedProject(db, ctx, id) {
  const user = requireUser(ctx);
  const loaded = loadProject(db, id);
  if (loaded.row.owner_id !== user.id) throw forbidden('Only the project owner can do this.');
  return loaded;
}

export const isMember = (db, projectId, userId) =>
  !!db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId);

export const canAccessRoom = (db, project, user) => !!user && (project.owner_id === user.id || isMember(db, project.id, user.id));

export const issuesOf = (db, projectId, { state } = {}) =>
  db
    .prepare(`SELECT number, title, labels, state, url, opened_at FROM project_issues WHERE project_id = ? ${state ? 'AND state = ?' : ''} ORDER BY number DESC`)
    .all(...(state ? [projectId, state] : [projectId]))
    .map((i) => ({ ...i, labels: json(i.labels, []) }));

export function profileOf(db, userId) {
  const r = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  if (!r) return null;
  return {
    skills: json(r.skills, []),
    domains: json(r.domains, []),
    types: json(r.types, []),
    hours_per_week: r.hours_per_week,
    goal: r.goal,
    bio: r.bio,
    onboarded: !!r.onboarded_at,
  };
}

export function mentorRating(db, mentorId) {
  const r = db.prepare('SELECT AVG(rating) AS avg, COUNT(rating) AS n, COUNT(*) AS sessions FROM mentor_slots WHERE mentor_id = ? AND status = ?').get(mentorId, 'done');
  return { average: r.n ? Math.round(r.avg * 10) / 10 : null, votes: r.n, sessions: r.sessions };
}
