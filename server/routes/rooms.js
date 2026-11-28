import { str, bad, conflict, forbidden, notFound, nowIso, int, HttpError } from '../util.js';
import { requireUser, loadProject, canAccessRoom } from '../lib.js';

const PAGE = 100;

export function register(router, { db, hub }) {
  function roomAccess(ctx, projectId) {
    const user = requireUser(ctx);
    const { row, project } = loadProject(db, projectId);
    if (!canAccessRoom(db, project, user)) throw forbidden('Join this project to enter its room.');
    return { user, row, project };
  }

  function loadThread(ctx, threadId) {
    const thread = db.prepare('SELECT * FROM threads WHERE id = ?').get(Number(threadId));
    if (!thread) throw notFound('Thread not found.');
    return { thread, ...roomAccess(ctx, thread.project_id) };
  }

  const messageView = (m) => ({ id: m.id, thread_id: m.thread_id, body: m.body, created_at: m.created_at, author: { id: m.user_id, name: m.name, github_username: m.github_username } });

  router.get('/api/projects/:id/room', (ctx) => {
    const { row, project, user } = roomAccess(ctx, ctx.params.id);
    const threads = db
      .prepare(
        `SELECT t.id, t.issue_number, t.title, t.created_at,
                (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS messages,
                (SELECT MAX(created_at) FROM messages m WHERE m.thread_id = t.id) AS last_message_at
         FROM threads t WHERE t.project_id = ? ORDER BY t.issue_number IS NOT NULL, COALESCE(last_message_at, t.created_at) DESC`
      )
      .all(row.id);
    const members = db
      .prepare('SELECT u.id, u.name, u.github_username FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.joined_at')
      .all(row.id);
    const owner = db.prepare('SELECT id, name, github_username FROM users WHERE id = ?').get(row.owner_id);
    return { project: { id: project.id, name: project.name, channels: project.channels, repo_url: project.repo_url }, threads, members, owner, me: { id: user.id } };
  });

  // One thread per open issue, created on demand.
  router.post('/api/projects/:id/threads', (ctx) => {
    const { row, user } = roomAccess(ctx, ctx.params.id);
    const number = int(ctx.body?.issue_number, 'Issue number', { min: 1 });
    const issue = db.prepare('SELECT title FROM project_issues WHERE project_id = ? AND number = ?').get(row.id, number);
    if (!issue) throw notFound('That issue is not on this project.');
    const existing = db.prepare('SELECT id FROM threads WHERE project_id = ? AND issue_number = ?').get(row.id, number);
    if (existing) return { id: existing.id, created: false };
    const r = db.prepare('INSERT INTO threads (project_id, issue_number, title, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(row.id, number, `#${number} ${issue.title}`.slice(0, 160), user.id, nowIso());
    return { status: 201, body: { id: Number(r.lastInsertRowid), created: true } };
  });

  router.get('/api/threads/:id/messages', (ctx) => {
    const { thread } = loadThread(ctx, ctx.params.id);
    const after = ctx.query.after ? Number(ctx.query.after) : 0;
    if (!Number.isInteger(after) || after < 0) throw bad('after must be a message id.');
    const rows = db
      .prepare(
        `SELECT m.*, u.name, u.github_username FROM messages m JOIN users u ON u.id = m.user_id
         WHERE m.thread_id = ? AND m.id > ? ORDER BY m.id ${after ? 'ASC' : 'DESC'} LIMIT ?`
      )
      .all(thread.id, after, PAGE);
    if (!after) rows.reverse();
    return { thread: { id: thread.id, title: thread.title, issue_number: thread.issue_number }, messages: rows.map(messageView) };
  });

  router.post('/api/threads/:id/messages', (ctx) => {
    const { thread, user } = loadThread(ctx, ctx.params.id);
    const body = str(ctx.body?.body, 'Message', { max: 2000 });
    const r = db.prepare('INSERT INTO messages (thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(thread.id, user.id, body, nowIso());
    const msg = messageView({ id: Number(r.lastInsertRowid), thread_id: thread.id, user_id: user.id, name: user.name, github_username: user.github_username, body, created_at: nowIso() });
    hub.publish(thread.id, msg);
    return { status: 201, body: msg };
  });

  router.get('/api/threads/:id/stream', (ctx) => {
    const { thread } = loadThread(ctx, ctx.params.id);
    const res = ctx.res;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n: connected\n\n');
    const unsubscribe = hub.subscribe(thread.id, res);
    const beat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
    ctx.req.on('close', () => {
      clearInterval(beat);
      unsubscribe();
    });
    return ctx.STREAM;
  });
}
