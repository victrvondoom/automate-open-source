import { createHmac, timingSafeEqual } from 'node:crypto';
import { addContribution, POINTS } from './points.js';
import { nowIso } from './util.js';

export function verifySignature(secret, rawBody, header) {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const sign = (secret, rawBody) => 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');

const isBot = (login) => !login || /\[bot\]$/i.test(login);

function addEvent(db, projectId, kind, ref, actor, title, at) {
  db.prepare(
    `INSERT OR IGNORE INTO project_events (project_id, kind, ref, actor, title, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(projectId, kind, String(ref), actor ?? '', (title ?? '').slice(0, 160), at ?? nowIso());
}

function reward(db, project, login, kind, ref, title, url, at, points = POINTS[kind]) {
  if (isBot(login)) return;
  addContribution(db, { username: login, project_id: project.id, kind, ref, title, url, points, occurred_at: at });
}

function upsertIssue(db, projectId, issue) {
  db.prepare(
    `INSERT INTO project_issues (project_id, number, title, labels, state, url, opened_at, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (project_id, number) DO UPDATE SET title = excluded.title, labels = excluded.labels,
       state = excluded.state, url = excluded.url, closed_at = excluded.closed_at`
  ).run(
    projectId,
    issue.number,
    String(issue.title).slice(0, 200),
    JSON.stringify((issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean)),
    issue.state === 'closed' ? 'closed' : 'open',
    issue.html_url ?? issue.url ?? '',
    issue.created_at ?? nowIso(),
    issue.closed_at ?? null
  );
}

/** Apply one verified GitHub webhook event to a project. Returns a short description of what happened. */
export function processEvent(db, project, event, p) {
  switch (event) {
    case 'ping':
      return 'pong';

    case 'push': {
      const def = p.repository?.default_branch;
      if (def && p.ref !== `refs/heads/${def}`) return 'ignored: not the default branch';
      let n = 0;
      for (const c of p.commits ?? []) {
        const actor = c.author?.username ?? c.author?.name ?? '';
        addEvent(db, project.id, 'commit', c.id, actor, String(c.message ?? '').split('\n')[0], c.timestamp);
        n++;
      }
      return `recorded ${n} commits`;
    }

    case 'pull_request': {
      const pr = p.pull_request;
      if (!pr) return 'ignored: no pull request';
      const author = pr.user?.login;
      if (['opened', 'reopened', 'ready_for_review'].includes(p.action)) {
        addEvent(db, project.id, 'pr_opened', pr.number, author, pr.title, pr.created_at);
        return 'pull request opened';
      }
      if (p.action === 'closed') {
        addEvent(db, project.id, 'pr_opened', pr.number, author, pr.title, pr.created_at);
        if (pr.merged) {
          addEvent(db, project.id, 'pr_merged', pr.number, author, pr.title, pr.merged_at);
          reward(db, project, author, 'pr_merged', pr.number, `Merged: ${pr.title}`, pr.html_url, pr.merged_at);
          return 'pull request merged';
        }
        addEvent(db, project.id, 'pr_closed', pr.number, author, pr.title, pr.closed_at);
        return 'pull request closed';
      }
      return `ignored: pull_request.${p.action}`;
    }

    case 'pull_request_review': {
      if (p.action !== 'submitted') return `ignored: review.${p.action}`;
      const pr = p.pull_request;
      const rv = p.review;
      if (!pr || !rv) return 'ignored: incomplete review payload';
      if (rv.user?.login?.toLowerCase() === pr.user?.login?.toLowerCase()) return 'ignored: self review';
      const ref = `${pr.number}:${rv.id}`;
      addEvent(db, project.id, 'pr_opened', pr.number, pr.user?.login, pr.title, pr.created_at);
      addEvent(db, project.id, 'pr_review', ref, rv.user?.login, pr.title, rv.submitted_at);
      reward(db, project, rv.user?.login, 'review', ref, `Reviewed: ${pr.title}`, rv.html_url ?? pr.html_url, rv.submitted_at);
      return 'review recorded';
    }

    case 'issues': {
      const issue = p.issue;
      if (!issue || issue.pull_request) return 'ignored: not an issue';
      upsertIssue(db, project.id, issue);
      if (p.action === 'closed' && issue.state_reason === 'completed' && issue.assignees?.[0]) {
        reward(db, project, issue.assignees[0].login, 'issue_resolved', issue.number, `Resolved: ${issue.title}`, issue.html_url, issue.closed_at);
      }
      return `issue ${p.action}`;
    }

    default:
      return `ignored: ${event}`;
  }
}
