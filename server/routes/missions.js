import { tx, json } from '../db.js';
import { str, oneOf, int, strList, httpUrl, bad, conflict, forbidden, notFound, nowIso } from '../util.js';
import { canonicalSkill } from '../catalog.js';
import { requireUser, loadOwnedProject, loadProject } from '../lib.js';
import { addContribution } from '../points.js';

const EFFORT_POINTS = { S: 30, M: 60, L: 120 };
const MAX_ACTIVE_CLAIMS = 3;

export function register(router, { db }) {
  const view = (m) => ({
    id: m.id,
    project_id: m.project_id,
    project_name: m.project_name,
    owner_id: m.owner_id,
    title: m.title,
    description: m.description,
    effort: m.effort,
    points: m.points,
    skills: json(m.skills, []),
    status: m.status,
    claimed_by: m.claimed_by ? { id: m.claimed_by, name: m.claimer_name, github_username: m.claimer_github } : null,
    pr_url: m.pr_url,
    review_note: m.review_note,
    created_at: m.created_at,
  });

  const SELECT = `SELECT m.*, p.name AS project_name, p.owner_id AS owner_id, u.name AS claimer_name, u.github_username AS claimer_github
                  FROM missions m JOIN projects p ON p.id = m.project_id LEFT JOIN users u ON u.id = m.claimed_by`;

  const load = (id) => {
    const m = db.prepare(`${SELECT} WHERE m.id = ?`).get(Number(id));
    if (!m) throw notFound('Mission not found.');
    return m;
  };

  router.get('/api/missions', (ctx) => {
    const { project, status } = ctx.query;
    const where = [];
    const args = [];
    if (project) (where.push('m.project_id = ?'), args.push(Number(project)));
    if (status) (where.push('m.status = ?'), args.push(status));
    const rows = db.prepare(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE m.status WHEN 'open' THEN 0 WHEN 'claimed' THEN 1 WHEN 'submitted' THEN 2 ELSE 3 END, m.points DESC, m.id DESC LIMIT 200`).all(...args);
    return { missions: rows.map(view) };
  });

  router.post('/api/projects/:id/missions', (ctx) => {
    const { row } = loadOwnedProject(db, ctx, ctx.params.id);
    const b = ctx.body ?? {};
    const effort = oneOf(b.effort, 'Effort', ['S', 'M', 'L']);
    const points = b.points == null ? EFFORT_POINTS[effort] : int(b.points, 'Points', { min: 10, max: 500 });
    const r = db
      .prepare('INSERT INTO missions (project_id, title, description, effort, points, skills, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, str(b.title, 'Title', { min: 4, max: 120 }), str(b.description, 'Description', { min: 10, max: 1500 }), effort, points, JSON.stringify(strList(b.skills, 'Skills', { max: 8 }).map(canonicalSkill)), nowIso());
    return { status: 201, body: { id: Number(r.lastInsertRowid) } };
  });

  router.post('/api/missions/:id/claim', (ctx) => {
    const user = requireUser(ctx);
    const m = load(ctx.params.id);
    const { row } = loadProject(db, m.project_id);
    if (row.owner_id === user.id) throw forbidden('Maintainers cannot claim their own missions.');
    const active = db.prepare("SELECT COUNT(*) AS n FROM missions WHERE claimed_by = ? AND status IN ('claimed','submitted')").get(user.id).n;
    if (active >= MAX_ACTIVE_CLAIMS) throw conflict(`You can hold ${MAX_ACTIVE_CLAIMS} missions at once. Finish or release one first.`, 'claim_limit');
    // single atomic UPDATE: only one claimer can win
    const r = db.prepare("UPDATE missions SET status = 'claimed', claimed_by = ?, review_note = NULL WHERE id = ? AND status = 'open'").run(user.id, m.id);
    if (!r.changes) throw conflict('Someone else claimed this mission first.', 'already_claimed');
    return { ok: true };
  });

  router.post('/api/missions/:id/release', (ctx) => {
    const user = requireUser(ctx);
    const m = load(ctx.params.id);
    if (m.claimed_by !== user.id || !['claimed', 'submitted'].includes(m.status)) throw forbidden('You are not working on this mission.');
    db.prepare("UPDATE missions SET status = 'open', claimed_by = NULL, pr_url = NULL WHERE id = ?").run(m.id);
    return { ok: true };
  });

  router.post('/api/missions/:id/submit', (ctx) => {
    const user = requireUser(ctx);
    const m = load(ctx.params.id);
    if (m.claimed_by !== user.id || m.status !== 'claimed') throw forbidden('Claim this mission before submitting work.');
    db.prepare("UPDATE missions SET status = 'submitted', pr_url = ? WHERE id = ?").run(httpUrl(ctx.body?.pr_url, 'Pull request link'), m.id);
    return { ok: true };
  });

  router.post('/api/missions/:id/approve', (ctx) => {
    const m = load(ctx.params.id);
    loadOwnedProject(db, ctx, m.project_id);
    if (m.status !== 'submitted') throw conflict('Only submitted missions can be approved.', 'not_submitted');
    const claimer = db.prepare('SELECT github_username FROM users WHERE id = ?').get(m.claimed_by);
    tx(db, () => {
      db.prepare("UPDATE missions SET status = 'done', completed_at = ? WHERE id = ? AND status = 'submitted'").run(nowIso(), m.id);
      addContribution(db, { username: claimer.github_username, project_id: m.project_id, kind: 'mission', ref: m.id, title: `Mission: ${m.title}`, url: m.pr_url ?? '', points: m.points, occurred_at: nowIso() });
    });
    return { ok: true, awarded: m.points };
  });

  router.post('/api/missions/:id/request-changes', (ctx) => {
    const m = load(ctx.params.id);
    loadOwnedProject(db, ctx, m.project_id);
    if (m.status !== 'submitted') throw conflict('Only submitted missions can be sent back.', 'not_submitted');
    db.prepare("UPDATE missions SET status = 'claimed', review_note = ? WHERE id = ?").run(str(ctx.body?.note, 'Note', { max: 500 }), m.id);
    return { ok: true };
  });

  router.post('/api/missions/:id/cancel', (ctx) => {
    const m = load(ctx.params.id);
    loadOwnedProject(db, ctx, m.project_id);
    if (m.status === 'done') throw conflict('Completed missions cannot be cancelled.', 'already_done');
    db.prepare("UPDATE missions SET status = 'cancelled' WHERE id = ?").run(m.id);
    return { ok: true };
  });
}
