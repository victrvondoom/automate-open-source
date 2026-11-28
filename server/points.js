import { sha256, nowIso } from './util.js';

export const POINTS = { pr_merged: 20, review: 4, issue_resolved: 6 };
export const MENTOR_MERGED_PRS = 3;

const GENESIS = 'GENESIS';
const hashOf = (prev, c) =>
  sha256([prev, c.subject, c.project_id, c.kind, c.ref, c.title, c.points, c.occurred_at].join('\u001f'));

/**
 * Append a contribution to the subject's hash chain. Idempotent per (project, kind, ref, subject).
 * Returns true when a new row was written.
 */
export function addContribution(db, c) {
  const subject = c.username.toLowerCase();
  const row = { subject, project_id: c.project_id, kind: c.kind, ref: String(c.ref), title: c.title.slice(0, 200), points: c.points, occurred_at: c.occurred_at ?? nowIso() };
  const exists = db
    .prepare('SELECT 1 FROM contributions WHERE project_id = ? AND kind = ? AND ref = ? AND subject = ?')
    .get(row.project_id, row.kind, row.ref, subject);
  if (exists) return false;
  const prev = db.prepare('SELECT hash FROM contributions WHERE subject = ? ORDER BY id DESC LIMIT 1').get(subject)?.hash ?? GENESIS;
  db.prepare(
    `INSERT INTO contributions (subject, project_id, kind, ref, title, url, points, occurred_at, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(subject, row.project_id, row.kind, row.ref, row.title, c.url ?? '', row.points, row.occurred_at, prev, hashOf(prev, row));
  return true;
}

/** Recompute the chain for a subject; reports the first broken link, if any. */
export function verifyChain(db, username) {
  const rows = db.prepare('SELECT * FROM contributions WHERE subject = ? ORDER BY id').all(username.toLowerCase());
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prev_hash !== prev || r.hash !== hashOf(prev, r)) return { valid: false, length: rows.length, brokenAt: r.id, head: null };
    prev = r.hash;
  }
  return { valid: true, length: rows.length, brokenAt: null, head: rows.length ? prev : null };
}

export function statsFor(db, username) {
  const rows = db
    .prepare('SELECT kind, COUNT(*) AS n, COALESCE(SUM(points),0) AS pts FROM contributions WHERE subject = ? GROUP BY kind')
    .all(username.toLowerCase());
  const by = Object.fromEntries(rows.map((r) => [r.kind, r]));
  const mergedPrs = by.pr_merged?.n ?? 0;
  const reviews = by.review?.n ?? 0;
  const missions = by.mission?.n ?? 0;
  const points = rows.reduce((a, r) => a + r.pts, 0);
  return { points, mergedPrs, reviews, missions, mentorEligible: mergedPrs >= MENTOR_MERGED_PRS, badges: badgesFor({ points, mergedPrs, reviews, missions }) };
}

export function badgesFor({ points, mergedPrs, reviews, missions }) {
  const b = [];
  if (mergedPrs >= 1) b.push({ id: 'first-merge', label: 'First merge' });
  if (mergedPrs >= MENTOR_MERGED_PRS) b.push({ id: 'meridian-mentor', label: 'Meridian Mentor' });
  if (reviews >= 5) b.push({ id: 'reviewer', label: 'Reviewer' });
  if (missions >= 1) b.push({ id: 'mission-runner', label: 'Mission runner' });
  if (points >= 100) b.push({ id: 'centurion', label: '100 points' });
  return b;
}
