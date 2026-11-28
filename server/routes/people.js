import { json } from '../db.js';
import { str, int, bad, conflict, forbidden, notFound, nowIso } from '../util.js';
import { canonicalSkill } from '../catalog.js';
import { requireUser, profileOf, mentorRating } from '../lib.js';
import { statsFor, verifyChain, MENTOR_MERGED_PRS } from '../points.js';

const SLOT_MINUTES = 30;
const MAX_UPCOMING_BOOKINGS = 3;

export function register(router, { db }) {
  router.get('/api/stats', () => ({
    projects: db.prepare('SELECT COUNT(*) AS n FROM projects WHERE archived = 0').get().n,
    contributors: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'mentee'").get().n,
    mentors: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'mentor'").get().n,
    mergedPrs: db.prepare("SELECT COUNT(*) AS n FROM contributions WHERE kind = 'pr_merged'").get().n,
    missionsOpen: db.prepare("SELECT COUNT(*) AS n FROM missions WHERE status = 'open'").get().n,
  }));

  router.get('/api/leaderboard', (ctx) => {
    const rows = db
      .prepare(
        `SELECT u.name, u.github_username, u.role, SUM(c.points) AS points, COUNT(*) AS contributions, SUM(c.kind = 'pr_merged') AS merged_prs
         FROM contributions c JOIN users u ON lower(u.github_username) = c.subject
         GROUP BY c.subject ORDER BY points DESC, merged_prs DESC LIMIT 50`
      )
      .all();
    const me = ctx.user?.github_username.toLowerCase();
    return { leaderboard: rows.map((r, i) => ({ rank: i + 1, ...r, isMe: r.github_username.toLowerCase() === me })) };
  });

  // Public, shareable proof-of-work profile.
  router.get('/api/profile/:username', (ctx) => {
    const user = db.prepare('SELECT id, name, github_username, role, created_at FROM users WHERE github_username = ?').get(ctx.params.username);
    if (!user) throw notFound('No contributor with that GitHub username.');
    const stats = statsFor(db, user.github_username);
    const contributions = db
      .prepare(
        `SELECT c.id, c.kind, c.title, c.url, c.points, c.occurred_at, c.hash, p.id AS project_id, p.name AS project_name
         FROM contributions c JOIN projects p ON p.id = c.project_id WHERE c.subject = ? ORDER BY c.occurred_at DESC, c.id DESC LIMIT 100`
      )
      .all(user.github_username.toLowerCase());

    // Skill graph from work actually shipped: each contribution's points flow to the stack of its project.
    const byProject = db
      .prepare('SELECT p.stack, SUM(c.points) AS pts FROM contributions c JOIN projects p ON p.id = c.project_id WHERE c.subject = ? GROUP BY c.project_id')
      .all(user.github_username.toLowerCase());
    const weights = new Map();
    for (const bp of byProject) for (const s of json(bp.stack, [])) weights.set(s, (weights.get(s) ?? 0) + bp.pts);
    const max = Math.max(1, ...weights.values());
    const skillGraph = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, pts]) => ({ name, points: pts, share: Math.round((pts / max) * 100) }));

    const rank = db
      .prepare(`SELECT COUNT(*) + 1 AS rank FROM (SELECT subject, SUM(points) AS p FROM contributions GROUP BY subject) WHERE p > ?`)
      .get(stats.points).rank;
    const isMe = ctx.user?.id === user.id;
    return {
      user: { name: user.name, github_username: user.github_username, role: user.role, joined: user.created_at },
      stats: { ...stats, rank: stats.points ? rank : null },
      skillGraph,
      contributions,
      verification: verifyChain(db, user.github_username),
      profile: isMe ? profileOf(db, user.id) : undefined,
    };
  });

  // ---- mentorship ----
  const eligibleMentors = () =>
    db.prepare('SELECT id, name, github_username, role FROM users ORDER BY name').all().filter((u) => u.role === 'mentor' || statsFor(db, u.github_username).mentorEligible);

  router.get('/api/mentors', (ctx) => {
    const now = nowIso();
    const mentors = eligibleMentors().map((m) => {
      const stats = statsFor(db, m.github_username);
      const profile = profileOf(db, m.id);
      return {
        ...m,
        tag: stats.badges.some((b) => b.id === 'meridian-mentor') ? 'Meridian Mentor' : m.role === 'mentor' ? 'Maintainer mentor' : null,
        mergedPrs: stats.mergedPrs,
        topSkills: (profile?.skills ?? []).sort((a, b) => b.level - a.level).slice(0, 4).map((s) => s.name),
        ...mentorRating(db, m.id),
        slots: db.prepare("SELECT id, starts_at, skill_area FROM mentor_slots WHERE mentor_id = ? AND status = 'open' AND starts_at > ? ORDER BY starts_at LIMIT 8").all(m.id, now),
      };
    });
    return { mentors, slotMinutes: SLOT_MINUTES };
  });

  router.post('/api/slots', (ctx) => {
    const user = requireUser(ctx);
    const stats = statsFor(db, user.github_username);
    if (user.role !== 'mentor' && !stats.mentorEligible) throw forbidden(`Offer sessions after ${MENTOR_MERGED_PRS} merged pull requests, or register as a mentor.`);
    const startsAt = new Date(str(ctx.body?.starts_at, 'Start time'));
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() + 60e3) throw bad('Start time must be in the future.');
    const area = canonicalSkill(str(ctx.body?.skill_area, 'Skill area', { max: 40 }));
    const iso = startsAt.toISOString();
    const clash = db.prepare("SELECT 1 FROM mentor_slots WHERE mentor_id = ? AND starts_at = ?").get(user.id, iso);
    if (clash) throw conflict('You already offered a session at that time.', 'slot_exists');
    const open = db.prepare("SELECT COUNT(*) AS n FROM mentor_slots WHERE mentor_id = ? AND status != 'done' AND starts_at > ?").get(user.id, nowIso()).n;
    if (open >= 20) throw conflict('You have 20 upcoming sessions already.', 'slot_limit');
    const r = db.prepare('INSERT INTO mentor_slots (mentor_id, starts_at, skill_area) VALUES (?, ?, ?)').run(user.id, iso, area);
    return { status: 201, body: { id: Number(r.lastInsertRowid) } };
  });

  router.post('/api/slots/:id/book', (ctx) => {
    const user = requireUser(ctx);
    const slot = db.prepare('SELECT * FROM mentor_slots WHERE id = ?').get(Number(ctx.params.id));
    if (!slot) throw notFound('Session not found.');
    if (slot.mentor_id === user.id) throw forbidden('You cannot book your own session.');
    if (slot.starts_at <= nowIso()) throw conflict('That session already started.', 'slot_past');
    const upcoming = db.prepare("SELECT COUNT(*) AS n FROM mentor_slots WHERE mentee_id = ? AND status = 'booked' AND starts_at > ?").get(user.id, nowIso()).n;
    if (upcoming >= MAX_UPCOMING_BOOKINGS) throw conflict(`You can hold ${MAX_UPCOMING_BOOKINGS} upcoming sessions at once.`, 'booking_limit');
    const r = db.prepare("UPDATE mentor_slots SET status = 'booked', mentee_id = ? WHERE id = ? AND status = 'open'").run(user.id, slot.id);
    if (!r.changes) throw conflict('Someone just booked that session. Pick another time.', 'slot_taken');
    return { ok: true };
  });

  router.post('/api/slots/:id/cancel', (ctx) => {
    const user = requireUser(ctx);
    const slot = db.prepare('SELECT * FROM mentor_slots WHERE id = ?').get(Number(ctx.params.id));
    if (!slot) throw notFound('Session not found.');
    if (slot.status === 'done') throw conflict('Completed sessions cannot be cancelled.', 'slot_done');
    if (slot.mentor_id === user.id) db.prepare('DELETE FROM mentor_slots WHERE id = ?').run(slot.id);
    else if (slot.mentee_id === user.id) db.prepare("UPDATE mentor_slots SET status = 'open', mentee_id = NULL WHERE id = ?").run(slot.id);
    else throw forbidden();
    return { ok: true };
  });

  router.post('/api/slots/:id/complete', (ctx) => {
    const user = requireUser(ctx);
    const slot = db.prepare('SELECT * FROM mentor_slots WHERE id = ?').get(Number(ctx.params.id));
    if (!slot) throw notFound('Session not found.');
    if (slot.mentor_id !== user.id) throw forbidden('Only the mentor can mark a session complete.');
    if (slot.status !== 'booked') throw conflict('Only booked sessions can be completed.', 'not_booked');
    if (slot.starts_at > nowIso()) throw conflict('You can complete a session once it has started.', 'too_early');
    db.prepare("UPDATE mentor_slots SET status = 'done' WHERE id = ?").run(slot.id);
    return { ok: true };
  });

  router.post('/api/slots/:id/feedback', (ctx) => {
    const user = requireUser(ctx);
    const slot = db.prepare('SELECT * FROM mentor_slots WHERE id = ?').get(Number(ctx.params.id));
    if (!slot) throw notFound('Session not found.');
    if (slot.mentee_id !== user.id) throw forbidden('Only the mentee can rate this session.');
    if (slot.status !== 'done') throw conflict('Rate a session after the mentor marks it complete.', 'not_done');
    if (slot.rating) throw conflict('You already rated this session.', 'already_rated');
    db.prepare('UPDATE mentor_slots SET rating = ?, feedback = ? WHERE id = ?').run(int(ctx.body?.rating, 'Rating', { min: 1, max: 5 }), str(ctx.body?.feedback, 'Feedback', { max: 500, optional: true }), slot.id);
    return { ok: true };
  });

  router.get('/api/my/sessions', (ctx) => {
    const user = requireUser(ctx);
    const rows = db
      .prepare(
        `SELECT s.id, s.starts_at, s.skill_area, s.status, s.rating, s.feedback,
                mu.name AS mentor_name, mu.github_username AS mentor_github, ee.name AS mentee_name, ee.github_username AS mentee_github,
                s.mentor_id = ? AS as_mentor
         FROM mentor_slots s JOIN users mu ON mu.id = s.mentor_id LEFT JOIN users ee ON ee.id = s.mentee_id
         WHERE s.mentor_id = ? OR s.mentee_id = ? ORDER BY s.starts_at DESC LIMIT 60`
      )
      .all(user.id, user.id, user.id);
    return { sessions: rows.map((r) => ({ ...r, as_mentor: !!r.as_mentor })) };
  });
}
