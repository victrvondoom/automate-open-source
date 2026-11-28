// Demo data for local exploration. Everything is created through the same code paths the live app uses
// (password hashing, webhook event processing, hash-chained contributions). The repositories are fictional.
// Usage: npm run seed   (password for every demo account: meridian-demo)
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { openDb } from '../server/db.js';
import { hashPassword } from '../server/auth.js';
import { processEvent } from '../server/webhooks.js';
import { nowIso } from '../server/util.js';

const DAY = 864e5;
const ago = (days, hours = 0) => new Date(Date.now() - days * DAY - hours * 36e5).toISOString();
const PASSWORD = 'meridian-demo';

export async function seed(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new Error('Database already has users. Seed an empty database.');
  const hash = await hashPassword(PASSWORD);
  const addUser = (email, name, gh, role) => {
    const r = db.prepare('INSERT INTO users (email, name, password_hash, role, github_username, agreement_accepted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(email, name, hash, role, gh, nowIso(), nowIso());
    db.prepare('INSERT INTO profiles (user_id) VALUES (?)').run(r.lastInsertRowid);
    return Number(r.lastInsertRowid);
  };
  const maya = addUser('maya@demo.omoc.local', 'Maya Okafor', 'maya-okafor', 'mentor');
  const jonas = addUser('jonas@demo.omoc.local', 'Jonas Reiter', 'jreiter', 'mentor');
  const priya = addUser('priya@demo.omoc.local', 'Priya Nair', 'priya-codes', 'mentee');
  const leo = addUser('leo@demo.omoc.local', 'Leo Marsh', 'leo-writes', 'mentee');

  const profile = (id, skills, domains, types, hours, goal, bio) =>
    db.prepare('UPDATE profiles SET skills=?, domains=?, types=?, hours_per_week=?, goal=?, bio=?, onboarded_at=? WHERE user_id=?').run(JSON.stringify(skills), JSON.stringify(domains), JSON.stringify(types), hours, goal, bio, nowIso(), id);
  profile(priya, [{ name: 'TypeScript', level: 4 }, { name: 'React', level: 4 }, { name: 'Node.js', level: 3 }, { name: 'Rust', level: 1 }], ['web', 'developer-tools'], ['code', 'testing'], 8, 'hired', 'Frontend engineer moving toward tooling.');
  profile(leo, [{ name: 'Python', level: 3 }, { name: 'Documentation', level: 5 }], ['education', 'data'], ['docs', 'code'], 5, 'give-back', 'Technical writer who also codes.');
  profile(maya, [{ name: 'TypeScript', level: 5 }, { name: 'React', level: 5 }, { name: 'Node.js', level: 4 }], ['web'], ['code'], 6, 'give-back', '');

  const addProject = (owner, name, description, repo, stack, domains, types, hours, channels) => {
    const [o, n] = repo.split('/').slice(-2);
    const secret = randomBytes(24).toString('hex');
    const r = db.prepare(`INSERT INTO projects (owner_id, name, description, repo_url, repo_owner, repo_name, stack, domains, types, hours_per_week, channels, webhook_secret, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(owner, name, description, repo, o, n, JSON.stringify(stack), JSON.stringify(domains), JSON.stringify(types), hours, JSON.stringify(channels), secret, ago(90));
    db.prepare('INSERT INTO threads (project_id, issue_number, title, created_by, created_at) VALUES (?, NULL, ?, ?, ?)').run(r.lastInsertRowid, 'General', owner, nowIso());
    return { id: Number(r.lastInsertRowid), row: db.prepare('SELECT * FROM projects WHERE id = ?').get(r.lastInsertRowid) };
  };

  const tideline = addProject(maya, 'Tideline', 'A tide and weather widget library for coastal apps. Small surface area, friendly reviews, lots of room for docs and tests.', 'https://github.com/demo-org/tideline', ['TypeScript', 'React', 'Node.js'], ['web', 'developer-tools'], ['code', 'docs', 'testing'], 5, { discord: 'https://discord.gg/demo-tideline', email: 'maintainers@tideline.example' });
  const quarry = addProject(jonas, 'Quarry', 'An embeddable query planner written in Rust. Async I/O on Tokio, Postgres wire compatibility.', 'https://github.com/demo-org/quarry', ['Rust', 'Tokio', 'PostgreSQL'], ['systems', 'data'], ['code', 'testing'], 10, { matrix: 'https://matrix.to/#/#quarry:example.org' });
  const lantern = addProject(maya, 'Lanternkit', 'Open teaching material and exercises for first-time Python learners. Needs editors, reviewers and exercise authors.', 'https://github.com/demo-org/lanternkit', ['Python', 'Documentation', 'Django'], ['education'], ['docs', 'code'], 3, { forum: 'https://forum.example.org/lanternkit' });

  const fire = (p, event, payload) => processEvent(db, p.row, event, payload);
  const issue = (p, number, title, labels, daysAgo) => fire(p, 'issues', { action: 'opened', issue: { number, title, state: 'open', html_url: `${p.row.repo_url}/issues/${number}`, created_at: ago(daysAgo), labels: labels.map((name) => ({ name })) } });

  // Tideline: busy, quick reviews
  for (let d = 0; d < 80; d += 2) fire(tideline, 'push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: `t${d}a`, message: `Tidy chart axis (${d})`, timestamp: ago(d), author: { username: d % 3 ? 'maya-okafor' : 'priya-codes' } }, ...(d % 5 === 0 ? [{ id: `t${d}b`, message: `Fix tide rounding (${d})`, timestamp: ago(d, 3), author: { username: 'leo-writes' } }] : [])] });
  issue(tideline, 41, 'Add dark theme to the tide chart', ['good first issue', 'design'], 4);
  issue(tideline, 44, 'Document the locale options', ['help wanted', 'documentation'], 6);
  issue(tideline, 47, 'Flaky snapshot test on Windows', ['testing'], 2);
  const pr = (p, number, title, author, openedDaysAgo, reviewedAfterHours, mergedAfterHours) => {
    const opened = ago(openedDaysAgo);
    const base = { number, title, html_url: `${p.row.repo_url}/pull/${number}`, user: { login: author }, created_at: opened };
    fire(p, 'pull_request', { action: 'opened', pull_request: base });
    const reviewAt = new Date(Date.parse(opened) + reviewedAfterHours * 36e5).toISOString();
    fire(p, 'pull_request_review', { action: 'submitted', pull_request: base, review: { id: number * 10, user: { login: 'maya-okafor' }, submitted_at: reviewAt, html_url: base.html_url } });
    const mergedAt = new Date(Date.parse(opened) + mergedAfterHours * 36e5).toISOString();
    fire(p, 'pull_request', { action: 'closed', pull_request: { ...base, merged: true, merged_at: mergedAt, closed_at: mergedAt } });
  };
  pr(tideline, 30, 'Add keyboard navigation to the widget', 'leo-writes', 30, 4, 20);
  pr(tideline, 33, 'Fix tide rounding near midnight', 'leo-writes', 21, 3, 30);
  pr(tideline, 35, 'Document the theming tokens', 'leo-writes', 14, 6, 26);
  pr(tideline, 38, 'Cache forecast requests', 'priya-codes', 9, 5, 40);
  pr(tideline, 40, 'Type the options object strictly', 'priya-codes', 5, 2, 12);

  // Quarry: slower
  for (let d = 38; d < 120; d += 9) fire(quarry, 'push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: `q${d}`, message: `Plan cache refactor (${d})`, timestamp: ago(d), author: { username: 'jreiter' } }] });
  issue(quarry, 12, 'Handle cancelled queries in the executor', ['help wanted'], 40);
  issue(quarry, 15, 'Benchmark the join reorderer', ['good first issue'], 45);
  pr(quarry, 9, 'Add statement timeout', 'jreiter', 55, 240, 260);

  // Lanternkit: needs help
  for (let d = 70; d < 140; d += 14) fire(lantern, 'push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: `l${d}`, message: `Edit lesson ${d}`, timestamp: ago(d), author: { username: 'maya-okafor' } }] });
  issue(lantern, 5, 'Write exercises for loops', ['help wanted', 'good first issue', 'documentation'], 60);
  issue(lantern, 8, 'Proofread the functions chapter', ['help wanted', 'documentation'], 65);

  const mission = (p, title, description, effort, points, skills) => db.prepare('INSERT INTO missions (project_id, title, description, effort, points, skills, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(p.id, title, description, effort, points, JSON.stringify(skills), nowIso());
  mission(tideline, 'Ship the dark theme', 'Add a dark theme to the tide chart using the existing theming tokens, with a contrast check for every series colour.', 'M', 60, ['TypeScript', 'UI Design']);
  mission(tideline, 'Document locale options', 'Write the locale guide with one runnable example per option.', 'S', 30, ['Documentation']);
  mission(quarry, 'Benchmark the join reorderer', 'Add criterion benchmarks for the join reorderer and publish the baseline in the README.', 'L', 120, ['Rust', 'Testing']);
  mission(lantern, 'Exercises for loops', 'Write eight graded exercises on for and while loops with solutions and hints.', 'M', 60, ['Python', 'Documentation']);

  const slot = (mentor, inHours, area) => db.prepare('INSERT INTO mentor_slots (mentor_id, starts_at, skill_area) VALUES (?, ?, ?)').run(mentor, new Date(Date.now() + inHours * 36e5).toISOString(), area);
  slot(maya, 20, 'React'); slot(maya, 44, 'TypeScript'); slot(jonas, 30, 'Rust'); slot(jonas, 70, 'Tokio');
  db.prepare("INSERT INTO office_hours (project_id, starts_at, duration_min, topic, link) VALUES (?, ?, 45, 'First contribution walkthrough', 'https://meet.google.com/demo-tide-line')").run(tideline.id, new Date(Date.now() + 3 * DAY).toISOString());

  db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, joined_at) VALUES (?, ?, ?)').run(tideline.id, priya, nowIso());
  db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, joined_at) VALUES (?, ?, ?)').run(tideline.id, leo, nowIso());
  const general = db.prepare('SELECT id FROM threads WHERE project_id = ? AND issue_number IS NULL').get(tideline.id).id;
  const say = (user, body, minutesAgo) => db.prepare('INSERT INTO messages (thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(general, user, body, new Date(Date.now() - minutesAgo * 6e4).toISOString());
  say(maya, 'Welcome both. The dark theme issue is the best place to start, and I am around for review all week.', 190);
  say(priya, 'Taking the dark theme mission. Do we already have contrast tokens for the series colours?', 175);
  say(maya, 'Yes, see tokens/series.ts. Add the missing ones and I will review the same day.', 168);

  return { password: PASSWORD, users: ['maya@demo.omoc.local', 'jonas@demo.omoc.local', 'priya@demo.omoc.local', 'leo@demo.omoc.local'] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dbPath = process.env.DB_PATH ?? path.join(root, 'data', 'omoc.db');
  await mkdir(path.dirname(dbPath), { recursive: true });
  const db = openDb(dbPath);
  const out = await seed(db);
  db.close();
  console.log(`Seeded demo data into ${dbPath}\nSign in with any of ${out.users.join(', ')}\nPassword: ${out.password}`);
}
