import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, client, signUp, PROFILE, makeProject, sendWebhook, prPayload } from './helpers.js';

let ctx;
before(async () => { ctx = await startApp(); });
after(() => ctx.close());

test('registration requires the agreement and rejects duplicates', async () => {
  const c = client(ctx.base);
  const base = { email: 'a@example.com', password: 'longenough1', name: 'Ada', github_username: 'ada-l', role: 'mentee' };
  let r = await c.post('/api/auth/register', { ...base, accept_agreement: false });
  assert.equal(r.status, 400);
  assert.equal(r.data.error.code, 'agreement_required');
  r = await c.post('/api/auth/register', { ...base, accept_agreement: true });
  assert.equal(r.status, 201);
  r = await client(ctx.base).post('/api/auth/register', { ...base, github_username: 'other', accept_agreement: true });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'email_taken');
  r = await client(ctx.base).post('/api/auth/register', { ...base, email: 'b@example.com', accept_agreement: true });
  assert.equal(r.data.error.code, 'github_taken');
});

test('weak passwords and bad usernames are rejected with readable errors', async () => {
  const c = client(ctx.base);
  let r = await c.post('/api/auth/register', { email: 'w@example.com', password: 'short', name: 'Wes', github_username: 'wes', role: 'mentee', accept_agreement: true });
  assert.equal(r.status, 400);
  assert.match(r.data.error.message, /Password needs at least 8/);
  r = await c.post('/api/auth/register', { email: 'w@example.com', password: 'longenough1', name: 'Wes', github_username: '-bad-', role: 'mentee', accept_agreement: true });
  assert.equal(r.status, 400);
});

test('login, session, logout', async () => {
  const { c, body } = await signUp(ctx.base, 'mentee');
  assert.equal((await c.get('/api/me')).data.user.email, body.email);
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/me')).data.user, null);
  const bad = await c.post('/api/auth/login', { email: body.email, password: 'wrong-password' });
  assert.equal(bad.status, 401);
  const ok = await c.post('/api/auth/login', { email: body.email, password: body.password });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/me')).data.user.github_username, body.github_username);
});

test('mutations without JSON content type or from another origin are refused', async () => {
  const { c } = await signUp(ctx.base, 'mentee');
  const r1 = await c.raw('POST', '/api/auth/logout', undefined, { origin: 'https://evil.example', 'content-type': 'application/json' });
  assert.equal(r1.status, 403);
  const res = await fetch(ctx.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"email":"x"}' });
  assert.equal(res.status, 415);
});

test('only mentors can register projects; project owner controls the dashboard', async () => {
  const mentee = (await signUp(ctx.base, 'mentee')).c;
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const input = { name: 'Gale', description: 'Wind data toolkit for builders.', repo_url: 'https://github.com/acme/gale', stack: ['Python'] };
  assert.equal((await mentee.post('/api/projects', input)).status, 403);
  assert.equal((await client(ctx.base).post('/api/projects', input)).status, 401);
  const made = await mentor.post('/api/projects', input);
  assert.equal(made.status, 201);
  assert.equal((await mentor.post('/api/projects', input)).data.error.code, 'repo_taken');
  assert.equal((await mentee.get(`/api/projects/${made.data.id}/dashboard`)).status, 403);
  const dash = await mentor.get(`/api/projects/${made.data.id}/dashboard`);
  assert.match(dash.data.webhook.url, /\/api\/webhooks\/github\/\d+$/);
  const pub = await mentee.get(`/api/projects/${made.data.id}`);
  assert.equal(JSON.stringify(pub.data).includes(dash.data.webhook.secret), false, 'secret must never appear in public view');
  assert.equal((await mentor.post('/api/projects', { ...input, repo_url: 'https://gitlab.com/a/b' })).status, 400);
});

test('onboarding produces explained matches; skill gap and learning path are computed', async () => {
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const proj = await makeProject(ctx.base, mentor, { repo_url: 'https://github.com/acme/match-me', name: 'Match Me' });
  await sendWebhook(ctx.base, proj.id, proj.secret, 'issues', { action: 'opened', issue: { number: 1, title: 'Add docs', state: 'open', html_url: 'https://github.com/acme/match-me/issues/1', created_at: new Date().toISOString(), labels: [{ name: 'good first issue' }] } });

  const { c: mentee } = await signUp(ctx.base, 'mentee');
  assert.equal((await mentee.get('/api/matches')).data.onboarded, false);
  assert.equal((await mentee.put('/api/me/profile', { ...PROFILE, goal: 'nonsense' })).status, 400);
  assert.equal((await mentee.put('/api/me/profile', PROFILE)).status, 200);
  const m = (await mentee.get('/api/matches')).data;
  const hit = m.matches.find((x) => x.id === proj.id);
  assert.ok(hit, 'project should be suggested');
  assert.ok(hit.match.score > 30);
  assert.deepEqual(hit.match.gap, ['Rust']);
  assert.ok(hit.match.reasons.some((r) => /good-first-issue/.test(r)));
  assert.ok(m.matches.length <= 5);

  const detail = (await mentee.get(`/api/projects/${proj.id}`)).data;
  assert.deepEqual(detail.skills.gap, ['Rust']);
  assert.match(detail.skills.path.items[0].resources[0].url, /^https:\/\/doc\.rust-lang\.org/);
  assert.ok(detail.skills.path.hours >= 1);
});

test('webhook rejects bad signatures and replays; merged PR becomes a verifiable contribution', async () => {
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const proj = await makeProject(ctx.base, mentor, { repo_url: 'https://github.com/acme/hooked', name: 'Hooked' });
  const { c: dev, user } = await signUp(ctx.base, 'mentee', { github_username: 'octo-dev' });

  const payload = prPayload({ pull_request: { ...prPayload().pull_request, user: { login: 'Octo-Dev' } } });
  const bad = await sendWebhook(ctx.base, proj.id, 'wrong-secret', 'pull_request', payload);
  assert.equal(bad.status, 401);

  const ok = await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request', payload, 'delivery-1');
  assert.equal(ok.status, 202);
  const replay = await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request', payload, 'delivery-1');
  assert.equal(replay.data.duplicate, true);
  // same PR redelivered under a new delivery id must not double-award
  await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request', payload, 'delivery-2');

  const prof = (await dev.get('/api/profile/octo-dev')).data;
  assert.equal(prof.stats.points, 20);
  assert.equal(prof.stats.mergedPrs, 1);
  assert.equal(prof.contributions.length, 1);
  assert.equal(prof.verification.valid, true);
  assert.deepEqual(prof.skillGraph.map((s) => s.name).sort(), ['React', 'Rust', 'TypeScript']);

  // tamper with history: verification must notice
  ctx.app.db.prepare("UPDATE contributions SET points = 999 WHERE subject = 'octo-dev'").run();
  assert.equal((await dev.get('/api/profile/octo-dev')).data.verification.valid, false);
  assert.ok(user);
});

test('three merged PRs earn the Meridian Mentor tag and unlock session slots', async () => {
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const proj = await makeProject(ctx.base, mentor, { repo_url: 'https://github.com/acme/ladder', name: 'Ladder' });
  const { c: dev } = await signUp(ctx.base, 'mentee', { github_username: 'climber' });
  const future = new Date(Date.now() + 86400e3).toISOString();
  assert.equal((await dev.post('/api/slots', { starts_at: future, skill_area: 'React' })).status, 403);
  for (let i = 1; i <= 3; i++) {
    const p = prPayload();
    p.pull_request = { ...p.pull_request, number: 100 + i, user: { login: 'climber' } };
    await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request', p);
  }
  const me = (await dev.get('/api/me')).data;
  assert.ok(me.stats.badges.some((b) => b.label === 'Meridian Mentor'));
  assert.equal((await dev.post('/api/slots', { starts_at: future, skill_area: 'react' })).status, 201);
  const list = (await dev.get('/api/mentors')).data.mentors.find((m) => m.github_username === 'climber');
  assert.equal(list.tag, 'Meridian Mentor');
  assert.equal(list.slots[0].skill_area, 'React');
});

test('push, review and issue events drive project health', async () => {
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const proj = await makeProject(ctx.base, mentor, { repo_url: 'https://github.com/acme/vital', name: 'Vital' });
  const mentee = (await signUp(ctx.base, 'mentee')).c;
  assert.equal((await mentee.get(`/api/projects/${proj.id}`)).data.health.vitality, 'Unknown');

  const day = new Date(Date.now() - 2 * 864e5).toISOString();
  await sendWebhook(ctx.base, proj.id, proj.secret, 'push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: 'abc', message: 'init\n\nbody', timestamp: day, author: { username: 'dev1' } }] });
  await sendWebhook(ctx.base, proj.id, proj.secret, 'push', { ref: 'refs/heads/feature', repository: { default_branch: 'main' }, commits: [{ id: 'zzz', message: 'wip', timestamp: day, author: { username: 'dev1' } }] });
  const opened = new Date(Date.now() - 30 * 3600e3).toISOString();
  const reviewed = new Date(Date.now() - 24 * 3600e3).toISOString();
  const pr = { number: 5, title: 'Add thing', html_url: 'u', user: { login: 'dev2' }, created_at: opened };
  await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request', { action: 'opened', pull_request: pr });
  await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request_review', { action: 'submitted', pull_request: pr, review: { id: 9, user: { login: 'maint' }, submitted_at: reviewed } });
  await sendWebhook(ctx.base, proj.id, proj.secret, 'pull_request_review', { action: 'submitted', pull_request: pr, review: { id: 10, user: { login: 'dev2' }, submitted_at: reviewed } }); // self review ignored

  const h = (await mentee.get(`/api/projects/${proj.id}`)).data.health;
  assert.equal(h.vitality, 'Active');
  assert.equal(h.lastCommitDays, 2);
  assert.equal(h.commitsPerWeek.reduce((a, b) => a + b, 0), 1, 'feature-branch commit ignored');
  assert.equal(h.medianReviewHours, 6);
  assert.equal(h.prSample, 1);
});

test('missions: claim race, submit, approve awards points once', async () => {
  const mentor = (await signUp(ctx.base, 'mentor')).c;
  const proj = await makeProject(ctx.base, mentor, { repo_url: 'https://github.com/acme/quests', name: 'Quests' });
  const a = await signUp(ctx.base, 'mentee', { github_username: 'quester-a' });
  const b = await signUp(ctx.base, 'mentee', { github_username: 'quester-b' });
  assert.equal((await a.c.post(`/api/projects/${proj.id}/missions`, { title: 'Nope', description: 'Not allowed here', effort: 'S' })).status, 403);
  const mission = (await mentor.post(`/api/projects/${proj.id}/missions`, { title: 'Port the parser', description: 'Port the parser to the new tokenizer.', effort: 'M', skills: ['rust'] })).data;

  const [r1, r2] = await Promise.all([a.c.post(`/api/missions/${mission.id}/claim`), b.c.post(`/api/missions/${mission.id}/claim`)]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const winner = r1.status === 200 ? a : b;
  const loser = r1.status === 200 ? b : a;

  assert.equal((await loser.c.post(`/api/missions/${mission.id}/submit`, { pr_url: 'https://github.com/acme/quests/pull/1' })).status, 403);
  assert.equal((await winner.c.post(`/api/missions/${mission.id}/approve`)).status, 403);
  assert.equal((await winner.c.post(`/api/missions/${mission.id}/submit`, { pr_url: 'not a url' })).status, 400);
  await winner.c.post(`/api/missions/${mission.id}/submit`, { pr_url: 'https://github.com/acme/quests/pull/1' });
  assert.equal((await mentor.post(`/api/missions/${mission.id}/request-changes`, { note: 'Add tests please.' })).status, 200);
  await winner.c.post(`/api/missions/${mission.id}/submit`, { pr_url: 'https://github.com/acme/quests/pull/1' });
  const approved = await mentor.post(`/api/missions/${mission.id}/approve`);
  assert.equal(approved.data.awarded, 60);
  assert.equal((await mentor.post(`/api/missions/${mission.id}/approve`)).status, 409);

  const prof = (await winner.c.get(`/api/profile/${winner.user.github_username}`)).data;
  assert.equal(prof.stats.points, 60);
  assert.ok(prof.stats.badges.some((x) => x.id === 'mission-runner'));
  const lb = (await winner.c.get('/api/leaderboard')).data.leaderboard;
  assert.equal(lb.find((r) => r.isMe).points, 60);
});

test('mentor sessions: booking race, completion rules and feedback', async () => {
  const mentor = await signUp(ctx.base, 'mentor');
  const a = await signUp(ctx.base, 'mentee');
  const b = await signUp(ctx.base, 'mentee');
  assert.equal((await mentor.c.post('/api/slots', { starts_at: '2020-01-01T00:00:00Z', skill_area: 'Go' })).status, 400);
  const startsAt = new Date(Date.now() + 3600e3).toISOString();
  const slot = (await mentor.c.post('/api/slots', { starts_at: startsAt, skill_area: 'Go' })).data;
  assert.equal((await mentor.c.post('/api/slots', { starts_at: startsAt, skill_area: 'Go' })).status, 409);
  assert.equal((await mentor.c.post(`/api/slots/${slot.id}/book`)).status, 403);
  const [r1, r2] = await Promise.all([a.c.post(`/api/slots/${slot.id}/book`), b.c.post(`/api/slots/${slot.id}/book`)]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const booker = r1.status === 200 ? a : b;
  assert.equal((await mentor.c.post(`/api/slots/${slot.id}/complete`)).status, 409, 'too early');
  ctx.app.db.prepare('UPDATE mentor_slots SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 3600e3).toISOString(), slot.id);
  assert.equal((await booker.c.post(`/api/slots/${slot.id}/complete`)).status, 403);
  assert.equal((await mentor.c.post(`/api/slots/${slot.id}/complete`)).status, 200);
  assert.equal((await booker.c.post(`/api/slots/${slot.id}/feedback`, { rating: 9 })).status, 400);
  assert.equal((await booker.c.post(`/api/slots/${slot.id}/feedback`, { rating: 5, feedback: 'Clear and patient.' })).status, 200);
  assert.equal((await booker.c.post(`/api/slots/${slot.id}/feedback`, { rating: 1 })).status, 409);
  const entry = (await a.c.get('/api/mentors')).data.mentors.find((m) => m.id === mentor.user.id);
  assert.equal(entry.average, 5);
  assert.equal(entry.sessions, 1);
});

test('rooms: access is limited to members, threads per issue, messages persist', async () => {
  const mentor = await signUp(ctx.base, 'mentor');
  const proj = await makeProject(ctx.base, mentor.c, { repo_url: 'https://github.com/acme/chat', name: 'Chat' });
  await sendWebhook(ctx.base, proj.id, proj.secret, 'issues', { action: 'opened', issue: { number: 12, title: 'Flaky test', state: 'open', html_url: 'u', created_at: new Date().toISOString(), labels: [] } });
  const outsider = await signUp(ctx.base, 'mentee');
  const member = await signUp(ctx.base, 'mentee');

  assert.equal((await outsider.c.get(`/api/projects/${proj.id}/room`)).status, 403);
  assert.equal((await member.c.post(`/api/projects/${proj.id}/join`)).status, 200);
  const room = (await member.c.get(`/api/projects/${proj.id}/room`)).data;
  assert.equal(room.threads[room.threads.length - 1].title, 'General');

  assert.equal((await member.c.post(`/api/projects/${proj.id}/threads`, { issue_number: 99 })).status, 404);
  const t = (await member.c.post(`/api/projects/${proj.id}/threads`, { issue_number: 12 })).data;
  assert.equal(t.created, true);
  assert.equal((await mentor.c.post(`/api/projects/${proj.id}/threads`, { issue_number: 12 })).data.created, false);

  assert.equal((await outsider.c.post(`/api/threads/${t.id}/messages`, { body: 'hi' })).status, 403);
  assert.equal((await member.c.post(`/api/threads/${t.id}/messages`, { body: '   ' })).status, 400);
  assert.equal((await member.c.post(`/api/threads/${t.id}/messages`, { body: '<img src=x onerror=alert(1)>' })).status, 201);
  const msgs = (await mentor.c.get(`/api/threads/${t.id}/messages`)).data.messages;
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].body, '<img src=x onerror=alert(1)>', 'stored verbatim; the UI renders text only');
});

test('SSE stream delivers new messages to subscribers', async () => {
  const mentor = await signUp(ctx.base, 'mentor');
  const proj = await makeProject(ctx.base, mentor.c, { repo_url: 'https://github.com/acme/live', name: 'Live' });
  const room = (await mentor.c.get(`/api/projects/${proj.id}/room`)).data;
  const threadId = room.threads[0].id;
  const cookie = (await mentor.c.raw('GET', '/api/me')) && undefined;
  void cookie;
  const login = await fetch(ctx.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: mentor.body.email, password: mentor.body.password }) });
  const session = login.headers.getSetCookie()[0].split(';')[0];
  const ac = new AbortController();
  const res = await fetch(`${ctx.base}/api/threads/${threadId}/stream`, { headers: { cookie: session }, signal: ac.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  await reader.read(); // retry/connected preamble
  await mentor.c.post(`/api/threads/${threadId}/messages`, { body: 'hello live' });
  const { value } = await reader.read();
  assert.match(new TextDecoder().decode(value), /event: message[\s\S]*hello live/);
  ac.abort();
});

test('GitHub skill prefill aggregates languages and surfaces failures', async () => {
  const repos = [
    { language: 'TypeScript', fork: false }, { language: 'TypeScript', fork: false }, { language: 'Python', fork: false },
    { language: 'Rust', fork: true }, { language: 'Shell', fork: false },
  ];
  repos.push({ language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false }, { language: 'Go', fork: false });
  const stub = await startApp({ fetch: async () => ({ ok: true, status: 200, json: async () => repos }) });
  try {
    const u = await signUp(stub.base, 'mentee');
    const r = await u.c.get('/api/me/github-skills');
    // 11 usable repos: Go 8 (73%) -> 4, TypeScript 2 (18%) -> 3, Python 1 (9%) -> 2; forks and unmapped languages ignored
    assert.deepEqual(r.data.skills, [{ name: 'Go', level: 4 }, { name: 'TypeScript', level: 3 }, { name: 'Python', level: 2 }]);
  } finally {
    await stub.close();
  }

  const down = await startApp({ fetch: async () => { throw new Error('offline'); } });
  try {
    const u2 = await signUp(down.base, 'mentee');
    const r2 = await u2.c.get('/api/me/github-skills');
    assert.equal(r2.status, 502);
    assert.equal(r2.data.error.code, 'github_unreachable');
  } finally {
    await down.close();
  }
});

test('static files are served and path traversal is blocked', async () => {
  const res = await fetch(ctx.base + '/%2e%2e/package.json');
  assert.notEqual(res.status, 200);
  const stats = await (await fetch(ctx.base + '/api/stats')).json();
  assert.equal(typeof stats.projects, 'number');
});
