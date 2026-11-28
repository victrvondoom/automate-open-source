#!/usr/bin/env node
// Send a correctly signed GitHub-style webhook to a running Meridian server. Useful before you have wired up GitHub.
//   node scripts/send-webhook.js --project 1 --secret <secret> --sample merged-pr --author octocat
//   node scripts/send-webhook.js --project 1 --secret <secret> --event push --payload ./push.json
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { sign } from '../server/webhooks.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const base = args.url ?? 'http://localhost:3000';
if (!args.project || !args.secret) {
  console.error('Usage: send-webhook.js --project <id> --secret <secret> (--sample merged-pr|open-issue|push [--author name] | --event <name> --payload <file>) [--url http://localhost:3000]');
  process.exit(2);
}

const now = new Date();
const iso = (hoursAgo) => new Date(now - hoursAgo * 36e5).toISOString();
const n = Math.floor(Math.random() * 9000) + 100;
const author = args.author ?? 'octocat';
const samples = {
  'merged-pr': ['pull_request', { action: 'closed', pull_request: { number: n, title: 'Sample: fix off-by-one in pagination', html_url: `https://github.com/example/repo/pull/${n}`, merged: true, user: { login: author }, created_at: iso(30), merged_at: iso(1), closed_at: iso(1) } }],
  'open-issue': ['issues', { action: 'opened', issue: { number: n, title: 'Sample: improve error message', state: 'open', html_url: `https://github.com/example/repo/issues/${n}`, created_at: iso(0), labels: [{ name: 'good first issue' }] } }],
  push: ['push', { ref: 'refs/heads/main', repository: { default_branch: 'main' }, commits: [{ id: randomUUID().replaceAll('-', ''), message: 'Sample commit', timestamp: iso(0), author: { username: author } }] }],
};

let event, payload;
if (args.sample) {
  if (!samples[args.sample]) { console.error(`Unknown sample. Choose: ${Object.keys(samples).join(', ')}`); process.exit(2); }
  [event, payload] = samples[args.sample];
} else {
  event = args.event;
  payload = JSON.parse(await readFile(args.payload, 'utf8'));
}

const raw = JSON.stringify(payload);
const res = await fetch(`${base}/api/webhooks/github/${args.project}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': randomUUID(), 'x-hub-signature-256': sign(args.secret, raw) },
  body: raw,
});
console.log(res.status, await res.text());
