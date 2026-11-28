# Open Meridian of Code (OMoC)

A year-round open source contribution platform. Contributors get matched to projects by skill, build a verified portfolio, book mentors and talk to maintainers in per-issue rooms. Maintainers register a repo, connect one webhook, post missions and watch project health.

This repository is a working implementation of the original OMoC flow diagram and feature list. It has no runtime dependencies: Node 22.13+ with its built-in SQLite, and a plain ES-module frontend with no build step. Fonts (Instrument Serif, Hanken Grotesk, DM Mono, all SIL OFL) are self-hosted in `web/fonts`, and the hero globe is drawn on a canvas from `web/land.json` (Natural Earth land, sampled).

![Top five matches](docs/screenshots/top-five.png)

## Run it

```bash
npm start                 # http://localhost:3000, database in data/omoc.db
npm run seed              # optional: demo projects, people and activity (fictional repos)
npm test                  # API and domain tests
npm run e2e               # real-browser journey with Playwright, writes screenshots to evidence/
```

Demo accounts after `npm run seed` (password `meridian-demo`): `maya@demo.omoc.local` and `jonas@demo.omoc.local` (mentors), `priya@demo.omoc.local` and `leo@demo.omoc.local` (contributors).

Environment: `PORT` (default 3000), `DB_PATH`, `COOKIE_SECURE=1` when served over HTTPS.

## What is built, mapped to the flow diagram

| Diagram box | Where it lives |
|---|---|
| Sign up / log in, register as mentor or mentee, agreement acceptance | `#/auth`, a three-step wizard. The agreement must be accepted server-side too. |
| Onboarding: skills (pre-fill, add frameworks, rate), interests (domains, type, hours), goal | `#/onboarding`. "Pre-fill" reads your public GitHub repos and maps languages to skills. |
| Shows top 5 projects, or skip to `/projects` | `#/matches` (five cards with reasons and gaps) and `#/projects` (search, stack, health filters). |
| Contributor profile (own points + leaderboard) | `#/me`, public at `#/u/<github-username>`, plus `#/leaderboard`. |
| Project page: info, repo, mentor, open issues, join workspace | `#/projects/<id>`. Joining the workspace unlocks the project's single room. |
| Mentor: project setup incl. channels | `#/setup` (stack, domains, help wanted, hours, Discord/Matrix/Slack/forum/email). |
| Project dashboard using webhook + contributor list | `#/manage/<id>`: webhook URL and secret, delivery status, contributors, activity feed, health. |
| Join the collaborative room | `#/room/<id>`: threads per issue, live messages, people, channels. |

README features beyond the diagram: learning paths (skill gap with curated docs), reputation missions, cross-project mentorship sessions, project health dashboard, office hours.

## How it works

**Matching** is a transparent formula, not a language model. Score = skills 45% + domains 20% + kind of work 10% + weekly time fit 10% + open `good first issue` / `help wanted` issues 10% + project vitality 5%. Every match returns the reasons and the skill gap, and the gap feeds the learning path (`server/matching.js`).

**Webhook** (`POST /api/webhooks/github/:projectId`) verifies GitHub's `X-Hub-Signature-256` HMAC over the raw body with a per-project secret, de-duplicates by `X-GitHub-Delivery`, then handles `push`, `pull_request`, `pull_request_review` and `issues`. Merged PRs (20 pts), reviews (4) and issues closed as completed (6) become contributions. Redelivering the same PR never double-awards.

**Verified portfolio**: each contribution stores the hash of the previous one for that GitHub username. `GET /api/profile/:username` recomputes the chain and reports the first altered entry. This makes edits detectable by anyone who keeps the head hash; it does not stop the operator of the database from rewriting the whole chain.

**Project health** is computed from real webhook events: last commit, commits per week, median time to first review, 26-week activity grid, maintainer ratings by workspace members. Badge rules: Active (commit within 21 days and median first review within 7), Slow (within 60 days, or slow reviews), Needs Help (60+ days), Archived (owner flag), Unknown (no events yet).

**Mentorship**: mentor accounts, and anyone with 3 merged PRs (the Meridian Mentor tag), can offer 30-minute sessions by skill. Booking is an atomic update so two people cannot take the same slot. Mentees rate completed sessions.

**Rooms**: messages persist in SQLite and stream to open browsers over Server-Sent Events. A reconnecting client fetches what it missed. Message text is rendered with `textContent`, never as HTML.

## Connect a real repository

1. Sign in as a mentor, register the project at `#/setup`.
2. On the dashboard copy the payload URL and secret into GitHub: Settings, Webhooks, Add webhook, content type `application/json`, events Push, Pull requests, Pull request reviews, Issues. GitHub must be able to reach your server over the public internet.
3. Optional: "Sync open issues from GitHub" loads current issues for public repos.

No GitHub yet? Send signed sample events:

```bash
node scripts/send-webhook.js --project 1 --secret <secret> --sample merged-pr --author octocat
```

## Deploying

**Demo (Vercel):** `api/index.js` and `vercel.json` deploy the app as a serverless function. Vercel has no persistent disk, so the SQLite database lives in `/tmp`, is seeded with the fictional demo data on cold start, and is lost when the instance is recycled. Treat sign-ups there as disposable, and live chat only reaches people served by the same instance.

**Durable:** run `npm start` on any host with a persistent disk (Render, Fly.io, a VPS) with `DB_PATH` on that disk and `COOKIE_SECURE=1` behind HTTPS. Run a single process; the live-chat hub and rate limiter are in-memory.

## Security notes

- Passwords use scrypt with a per-user salt. Sessions are random tokens stored hashed, in `HttpOnly; SameSite=Lax` cookies.
- State-changing requests require `Content-Type: application/json` and reject a mismatched `Origin`.
- Authorization is enforced on the server: project owners only for dashboards, missions and secrets; room access for the owner and joined members only; the webhook secret never appears in public project responses.
- A strict Content-Security-Policy, no inline scripts, no `innerHTML` anywhere in the frontend.
- Auth endpoints are rate limited per IP (in-memory, so per process).

## Known limits

- No email digest. "Your five" is shown in the app; sending a weekly email needs a mail provider.
- Rewards are reputation points only. Paid bounties and the platform fee are not implemented.
- Rooms have threads, office hours with a meeting link and live chat. Embedded screen-share pair programming is not built; use the meeting link.
- GitHub pre-fill and issue sync call `api.github.com` unauthenticated, so they are subject to GitHub's rate limits.
- The agreement text is placeholder copy and needs legal review before launch.
- The SSE hub and rate limiter are in-process. Running several server processes needs a shared broker and store.
- Curated learning links point to official docs and were not link-checked.

## Layout

```
server/      http server, router, routes/, matching, health, webhook handling, hash-chained points
web/         index.html, styles.css, app.js (router), views/ (one file per area)
scripts/     seed, send-webhook, e2e (Playwright)
test/        node:test API and domain tests
docs/       curated screenshots (full e2e run writes evidence/, which is git-ignored)
```
