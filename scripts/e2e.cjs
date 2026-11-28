/* End-to-end journey in a real browser, against a fresh empty database.
 * Maintainer registers a project and connects a (signed) webhook; a contributor onboards, gets matched,
 * joins the room, chats live with the maintainer, completes a mission and gets a verified profile.
 * Run: npm run e2e   (writes screenshots to evidence/) */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'evidence');
const PORT = 3457;
const BASE = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push([name, 'pass']); console.log('  pass', name); }
  catch (e) { results.push([name, 'FAIL: ' + e.message.split('\n')[0]]); console.log('  FAIL', name, '\n      ', e.message.split('\n').slice(0, 6).join('\n       ')); throw e; }
};

async function webhook(project, secret, event, payload) {
  const raw = JSON.stringify(payload);
  const res = await fetch(`${BASE}/api/webhooks/github/${project}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': `e2e-${Math.random()}`, 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') },
    body: raw,
  });
  return res.status;
}

(async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omoc-e2e-'));
  const server = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: path.join(dbDir, 'e2e.db') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  for (let i = 0; i < 50 && !serverLog.includes('running'); i++) await new Promise((r) => setTimeout(r, 100));

  const browser = await chromium.launch();
  const problems = [];
  const watch = (page, who) => {
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_(BLOCKED|NAME|CONNECTION|INTERNET|TUNNEL|PROXY)/.test(m.text() + (m.location().url ?? ''))) problems.push(`${who} console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${who} pageerror: ${e.message}`));
  };
  const mk = async (who, viewport = { width: 1280, height: 900 }) => {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    const page = await ctx.newPage();
    watch(page, who);
    return { ctx, page };
  };
  const shot = (page, name, full = false) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });

  const A = await mk('maintainer');
  const B = await mk('contributor');
  let project, secret;

  try {
    await step('landing renders with live stats', async () => {
      await A.page.goto(BASE + '/');
      await A.page.getByRole('heading', { name: /Open source/ }).waitFor();
      await A.page.getByText('projects open to contributors').waitFor();
      await A.page.getByText('Matched project').waitFor();
      await A.page.waitForTimeout(600);
      const painted = await A.page.evaluate(() => { const c = document.querySelector('.globe-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
      assert.ok(painted > 20000, `globe canvas should be painted (got ${painted} opaque pixels)`);
      const fonts = await A.page.evaluate(async () => { await document.fonts.ready; return ['Instrument Serif', 'Hanken Grotesk'].map((f) => document.fonts.check(`1em "${f}"`)); });
      assert.deepEqual(fonts, [true, true], 'self-hosted fonts must load');
      await shot(A.page, '01-landing-empty', true);
    });

    await step('maintainer signs up: account, role, agreement', async () => {
      await A.page.getByRole('link', { name: 'Join' }).click();
      await A.page.getByLabel('Your name').fill('Maya Maintainer');
      await A.page.getByLabel('GitHub username').fill('maya-maint');
      await A.page.getByLabel('Email').fill('maya@example.com');
      await A.page.getByLabel('Password').fill('a-long-password-1');
      await A.page.getByRole('button', { name: 'Continue' }).click();
      await A.page.getByText('I maintain or mentor').click();
      await shot(A.page, '02-signup-role');
      await A.page.getByRole('button', { name: 'Continue' }).click();
      await A.page.getByRole('button', { name: 'Create account' }).click();
      await A.page.getByRole('error').waitFor().catch(() => {}); // expect error: agreement not ticked
      assert.ok(await A.page.getByText('Tick the box to accept the agreement.').isVisible(), 'agreement is required');
      await A.page.getByLabel('I accept the contributor agreement').check();
      await A.page.getByRole('button', { name: 'Create account' }).click();
      await A.page.waitForURL(/#\/setup/);
    });

    await step('maintainer registers a project with channels', async () => {
      await A.page.getByLabel('Project name').fill('Tidepool');
      await A.page.getByLabel('GitHub repository').fill('https://github.com/e2e-org/tidepool');
      await A.page.getByLabel('What does it do, and who is it for?').fill('A tiny tide chart library for coastal apps, friendly to first-timers.');
      for (const s of ['React', 'TypeScript', 'Rust']) await A.page.getByRole('button', { name: s, exact: true }).click();
      await A.page.getByRole('button', { name: 'web', exact: true }).click();
      await A.page.getByLabel('Discord invite link').fill('https://discord.gg/e2e');
      await shot(A.page, '03-project-setup', true);
      await A.page.getByRole('button', { name: 'Register project' }).click();
      await A.page.waitForURL(/#\/manage\/\d+/);
      project = Number(A.page.url().match(/manage\/(\d+)/)[1]);
      await A.page.getByText('Waiting for first event').waitFor();
      secret = await A.page.locator('input[type=password][readonly]').inputValue();
      assert.equal(secret.length, 48);
    });

    await step('webhook: bad signature rejected, signed events accepted and shown on the dashboard', async () => {
      assert.equal(await webhook(project, 'wrong', 'ping', { zen: 'x' }), 401);
      const now = Date.now();
      const iso = (h) => new Date(now - h * 36e5).toISOString();
      assert.equal(await webhook(project, secret, 'issues', { action: 'opened', issue: { number: 7, title: 'Add a dark theme', state: 'open', html_url: 'https://github.com/e2e-org/tidepool/issues/7', created_at: iso(5), labels: [{ name: 'good first issue' }] } }), 202);
      assert.equal(await webhook(project, secret, 'push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: 'c1', message: 'Initial chart', timestamp: iso(2), author: { username: 'maya-maint' } }] }), 202);
      const pr = { number: 3, title: 'Round tides near midnight', html_url: 'https://github.com/e2e-org/tidepool/pull/3', user: { login: 'e2e-mentee' }, created_at: iso(30) };
      await webhook(project, secret, 'pull_request', { action: 'opened', pull_request: pr });
      await webhook(project, secret, 'pull_request_review', { action: 'submitted', pull_request: pr, review: { id: 1, user: { login: 'maya-maint' }, submitted_at: iso(26) } });
      await webhook(project, secret, 'pull_request', { action: 'closed', pull_request: { ...pr, merged: true, merged_at: iso(24), closed_at: iso(24) } });
      await A.page.reload();
      await A.page.getByText('Active', { exact: true }).first().waitFor();
      await A.page.getByText('PR merged').waitFor();
      await A.page.getByText('e2e-mentee').first().waitFor();
      await shot(A.page, '04-maintainer-dashboard', true);
    });

    await step('maintainer posts a mission', async () => {
      await A.page.getByLabel('Title').fill('Ship the dark theme');
      await A.page.getByLabel('What done looks like').fill('Add a dark theme using the theming tokens, with a contrast check.');
      await A.page.getByRole('button', { name: 'Post mission' }).click();
      await A.page.getByText('Ship the dark theme').first().waitFor();
    });

    await step('contributor signs up with the same GitHub name the PR used', async () => {
      await B.page.goto(BASE + '/#/auth?mode=register');
      await B.page.getByLabel('Your name').fill('Eli Contributor');
      await B.page.getByLabel('GitHub username').fill('e2e-mentee');
      await B.page.getByLabel('Email').fill('eli@example.com');
      await B.page.getByLabel('Password').fill('another-long-pass-2');
      await B.page.getByRole('button', { name: 'Continue' }).click();
      await B.page.getByRole('button', { name: 'Continue' }).click(); // mentee is the default
      await B.page.getByLabel('I accept the contributor agreement').check();
      await B.page.getByRole('button', { name: 'Create account' }).click();
      await B.page.waitForURL(/#\/onboarding/);
    });

    await step('3-step onboarding wizard validates and saves', async () => {
      await B.page.getByRole('button', { name: 'Continue' }).click();
      await B.page.getByText('Add at least one skill so we can match you.').waitFor();
      await B.page.getByRole('button', { name: 'React', exact: true }).click();
      await B.page.getByRole('button', { name: 'TypeScript', exact: true }).click();
      await B.page.getByRole('group', { name: 'React level' }).getByRole('button', { name: '5 of 5' }).click();
      await shot(B.page, '05-onboarding-skills', true);
      await B.page.getByRole('button', { name: 'Continue' }).click();
      await B.page.getByRole('button', { name: 'Continue' }).click();
      await B.page.getByText('Choose at least one interest and one kind of work.').waitFor();
      await B.page.getByRole('button', { name: 'web', exact: true }).click();
      await B.page.getByRole('button', { name: 'Code', exact: true }).click();
      await B.page.getByRole('button', { name: 'Continue' }).click();
      await B.page.getByText('Give back').click();
      await B.page.getByRole('button', { name: 'Show my top five' }).click();
      await B.page.waitForURL(/#\/matches/);
    });

    await step('top matches explain themselves and flag the skill gap', async () => {
      await B.page.getByRole('heading', { name: 'Tidepool' }).waitFor();
      await B.page.getByText(/Gap: Rust/).waitFor();
      await B.page.getByText(/good-first-issue/).first().waitFor();
      await shot(B.page, '06-top-five', true);
    });

    await step('project page shows health, learning path and issues', async () => {
      await B.page.getByRole('link', { name: 'View project' }).click();
      await B.page.getByRole('heading', { name: 'Before you start' }).waitFor();
      await B.page.getByRole('link', { name: 'The Rust Programming Language (the book)' }).waitFor();
      await B.page.getByText('#7 Add a dark theme').waitFor();
      await B.page.getByText('Active', { exact: true }).first().waitFor();
      await shot(B.page, '07-project-page', true);
    });

    await step('join workspace, open an issue thread, chat is live for the maintainer', async () => {
      await B.page.getByRole('button', { name: 'Join workspace' }).click();
      await B.page.getByRole('link', { name: 'Join the collaborative room' }).waitFor();
      await B.page.getByRole('button', { name: 'Discuss' }).click();
      await B.page.waitForURL(/#\/room\/\d+\?thread=/);
      await B.page.locator('.live:not(.off)').waitFor();
      const threadId = B.page.url().match(/thread=(\d+)/)[1];
      await A.page.goto(`${BASE}/#/room/${project}?thread=${threadId}`);
      await A.page.locator('.live:not(.off)').waitFor();
      await B.page.getByLabel('Message', { exact: true }).fill('Hi! I can take the dark theme. <b>bold?</b>');
      await B.page.getByLabel('Message', { exact: true }).press('Enter');
      await A.page.getByText('Hi! I can take the dark theme. <b>bold?</b>').waitFor({ timeout: 5000 });
      assert.equal(await A.page.locator('.msg b', { hasText: 'bold?' }).count(), 0, 'markup in chat must render as text');
      await A.page.getByLabel('Message', { exact: true }).fill('Great, assigned to you.');
      await A.page.getByLabel('Message', { exact: true }).press('Enter');
      await B.page.getByText('Great, assigned to you.').waitFor({ timeout: 5000 });
      await shot(A.page, '08-room-live');
    });

    await step('mission lifecycle: claim, submit, approve, points land', async () => {
      await B.page.goto(BASE + '/#/missions');
      await B.page.getByRole('button', { name: 'Claim' }).click();
      await B.page.getByLabel('Pull request link').fill('https://github.com/e2e-org/tidepool/pull/9');
      await B.page.getByRole('button', { name: 'Submit work' }).click();
      await B.page.getByText('Waiting for review').first().waitFor();
      await A.page.goto(BASE + '/#/missions?status=submitted');
      await A.page.getByRole('button', { name: 'Approve and award points' }).click();
      await A.page.getByText('Approved. 60 points awarded.').waitFor();
    });

    await step('verified public profile: points, badges, skill graph, chain intact', async () => {
      await B.page.goto(BASE + '/#/me');
      await B.page.getByText('History verified').waitFor();
      await B.page.getByText('80', { exact: true }).first().waitFor(); // 20 merged PR + 60 mission
      await B.page.getByText('First merge').waitFor();
      await B.page.getByText('Mission runner').waitFor();
      await B.page.getByText('Rank 1').waitFor();
      await shot(B.page, '09-profile', true);
    });

    await step('leaderboard lists the contributor', async () => {
      await B.page.goto(BASE + '/#/leaderboard');
      await B.page.getByRole('row', { name: /Eli Contributor/ }).waitFor();
    });

    await step('mentor sessions: maintainer offers a slot, contributor books it', async () => {
      await A.page.goto(BASE + '/#/mentors');
      await A.page.locator('input[type=datetime-local]').fill(new Date(Date.now() + 36e5 * 26).toISOString().slice(0, 16));
      await A.page.getByRole('button', { name: 'Offer session' }).click();
      await A.page.getByText('Session offered.').waitFor();
      await B.page.goto(BASE + '/#/mentors');
      await B.page.getByRole('button', { name: /^JavaScript · / }).click();
      await B.page.getByText('Booked.').waitFor();
      await shot(B.page, '10-mentors', true);
    });

    await step('mobile layout has no horizontal scroll on key pages', async () => {
      const M = await mk('mobile', { width: 390, height: 844 });
      for (const hash of ['/', '/projects', `/projects/${project}`, '/missions', '/mentors', '/leaderboard', '/auth?mode=register']) {
        await M.page.goto(BASE + '/#' + hash);
        await M.page.waitForTimeout(350);
        const overflow = await M.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `${hash} overflows by ${overflow}px`);
        if (hash === `/projects/${project}`) await shot(M.page, '11-mobile-project', false);
        if (hash === '/') await shot(M.page, '12-mobile-landing', false);
      }
      await M.ctx.close();
    });

    await step('no console or page errors during the whole journey', async () => assert.deepEqual(problems, []));
  } catch (e) {
    await shot(A.page, 'FAIL-maintainer').catch(() => {});
    await shot(B.page, 'FAIL-contributor').catch(() => {});
    console.log('\nProblems captured:', problems);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
    console.log('\n' + results.map(([n, r]) => `${r === 'pass' ? 'PASS' : 'FAIL'}  ${n}${r === 'pass' ? '' : ' -> ' + r}`).join('\n'));
    if (process.exitCode) console.log('\nserver log:\n' + serverLog);
  }
})();
