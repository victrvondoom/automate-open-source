import { createApp } from '../server/index.js';
import { sign } from '../server/webhooks.js';

export async function startApp(opts = {}) {
  const app = createApp({ dbPath: ':memory:', authRateLimit: 10_000, ...opts });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  return { app, base, close: () => app.close() };
}

/** Minimal cookie-aware client. */
export function client(base) {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) cookie = c.startsWith('omoc_session=;') ? '' : c.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    put: (p, b = {}) => call('PUT', p, b),
    patch: (p, b = {}) => call('PATCH', p, b),
    del: (p) => call('DELETE', p),
    raw: call,
  };
}

let n = 0;
export async function signUp(base, role, extra = {}) {
  const c = client(base);
  n++;
  const body = { email: `user${n}@example.com`, password: 'correct-horse-9', name: `User ${n}`, github_username: `user${n}`, role, accept_agreement: true, ...extra };
  const r = await c.post('/api/auth/register', body);
  if (r.status !== 201) throw new Error('signup failed: ' + JSON.stringify(r.data));
  return { c, user: r.data.user, body };
}

export const PROFILE = {
  skills: [{ name: 'React', level: 4 }, { name: 'TypeScript', level: 3 }],
  domains: ['web'],
  types: ['code', 'docs'],
  hours_per_week: 6,
  goal: 'portfolio',
};

export async function sendWebhook(base, projectId, secret, event, payload, delivery = `d-${Math.random().toString(36).slice(2)}`) {
  const raw = JSON.stringify(payload);
  const res = await fetch(`${base}/api/webhooks/github/${projectId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': sign(secret, raw) },
    body: raw,
  });
  return { status: res.status, data: await res.json(), delivery };
}

export async function makeProject(base, mentor, extra = {}) {
  const r = await mentor.post('/api/projects', {
    name: 'Tide', description: 'A tiny tide table library for the web.', repo_url: 'https://github.com/acme/tide',
    stack: ['React', 'TypeScript', 'Rust'], domains: ['web'], types: ['code', 'docs'], hours_per_week: 4, ...extra,
  });
  if (r.status !== 201) throw new Error('project failed: ' + JSON.stringify(r.data));
  const id = r.data.id;
  const dash = await mentor.get(`/api/projects/${id}/dashboard`);
  return { id, secret: dash.data.webhook.secret };
}

export const prPayload = (over = {}) => ({
  action: 'closed',
  pull_request: {
    number: 7, title: 'Fix tide rounding', html_url: 'https://github.com/acme/tide/pull/7', merged: true,
    user: { login: 'user2' }, created_at: '2026-11-01T10:00:00Z', merged_at: '2026-11-03T10:00:00Z', closed_at: '2026-11-03T10:00:00Z',
  },
  ...over,
});
