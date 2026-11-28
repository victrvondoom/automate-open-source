const DAY = 864e5;

/**
 * Project vitality from real webhook events and community ratings.
 *   Archived   - owner archived the project
 *   Unknown    - no commit events received yet (webhook not connected or idle)
 *   Active     - last commit within 21 days and median first-review time <= 7 days (or no PRs yet)
 *   Slow       - last commit within 60 days, or active but reviews take longer than 7 days
 *   Needs Help - no commit for 60+ days
 */
export function computeHealth(db, project, now = new Date()) {
  const t = now.getTime();
  const events = db
    .prepare('SELECT kind, ref, actor, occurred_at FROM project_events WHERE project_id = ? ORDER BY occurred_at')
    .all(project.id);

  const commits = events.filter((e) => e.kind === 'commit');
  const lastCommit = commits.length ? commits[commits.length - 1].occurred_at : null;
  const lastCommitDays = lastCommit ? Math.floor((t - Date.parse(lastCommit)) / DAY) : null;

  // commits per week, oldest -> newest, 12 buckets
  const weeks = Array.from({ length: 12 }, () => 0);
  for (const c of commits) {
    const age = Math.floor((t - Date.parse(c.occurred_at)) / (7 * DAY));
    if (age >= 0 && age < 12) weeks[11 - age] += 1;
  }

  // heatmap: last 26 weeks, per day, all activity
  const heat = {};
  for (const e of events) {
    const age = (t - Date.parse(e.occurred_at)) / DAY;
    if (age >= 0 && age < 182) {
      const day = e.occurred_at.slice(0, 10);
      heat[day] = (heat[day] ?? 0) + 1;
    }
  }

  // first-response time per PR: opened -> first review (or close/merge if no review)
  const opened = new Map();
  const firstResponse = new Map();
  for (const e of events) {
    if (e.kind === 'pr_opened') opened.set(e.ref, Date.parse(e.occurred_at));
    const prNumber = e.kind === 'pr_review' ? e.ref.split(':')[0] : e.kind === 'pr_merged' || e.kind === 'pr_closed' ? e.ref : null;
    if (prNumber && !firstResponse.has(prNumber)) firstResponse.set(prNumber, Date.parse(e.occurred_at));
  }
  const hours = [];
  for (const [n, o] of opened) {
    const r = firstResponse.get(n);
    if (r != null && r >= o) hours.push((r - o) / 36e5);
  }
  hours.sort((a, b) => a - b);
  const medianReviewHours = hours.length ? hours[Math.floor((hours.length - 1) / 2)] : null;

  const rating = db.prepare('SELECT AVG(score) AS avg, COUNT(*) AS n FROM project_ratings WHERE project_id = ?').get(project.id);
  const contributors90d = new Set(events.filter((e) => t - Date.parse(e.occurred_at) < 90 * DAY && e.actor).map((e) => e.actor.toLowerCase())).size;

  let vitality;
  if (project.archived) vitality = 'Archived';
  else if (lastCommitDays == null) vitality = 'Unknown';
  else if (lastCommitDays <= 21) vitality = medianReviewHours == null || medianReviewHours <= 7 * 24 ? 'Active' : 'Slow';
  else if (lastCommitDays <= 60) vitality = 'Slow';
  else vitality = 'Needs Help';

  return {
    vitality,
    lastCommitAt: lastCommit,
    lastCommitDays,
    commitsPerWeek: weeks,
    medianReviewHours: medianReviewHours == null ? null : Math.round(medianReviewHours * 10) / 10,
    prSample: hours.length,
    responsiveness: rating.n ? { average: Math.round(rating.avg * 10) / 10, votes: rating.n } : null,
    contributors90d,
    heatmap: heat,
  };
}
