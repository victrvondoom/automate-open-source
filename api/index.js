// Vercel entry point. Vercel functions have no persistent disk, so this deployment is a DEMO:
// the SQLite database lives in /tmp (per instance, lost on cold start) and is seeded with fictional demo data.
// For a durable deployment run `npm start` on a host with a persistent disk and set DB_PATH.
import { createApp } from '../server/index.js';
import { openDb } from '../server/db.js';
import { seed } from '../scripts/seed.js';

let ready;
function boot() {
  ready ??= (async () => {
    const dbPath = '/tmp/omoc.db';
    const probe = openDb(dbPath);
    const empty = probe.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
    if (empty) await seed(probe);
    probe.close();
    return createApp({ dbPath, secureCookies: true });
  })();
  return ready;
}

export default async function handler(req, res) {
  const app = await boot();
  return app.handle(req, res);
}
