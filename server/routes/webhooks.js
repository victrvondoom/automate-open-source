import { tx } from '../db.js';
import { HttpError, bad, nowIso } from '../util.js';
import { verifySignature, processEvent } from '../webhooks.js';

export function register(router, { db }) {
  // GitHub webhook receiver. Raw body is required so the HMAC covers exactly what GitHub signed.
  router.post('/api/webhooks/github/:id', { raw: true, webhook: true }, (ctx) => {
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(ctx.params.id));
    if (!project) throw new HttpError(404, 'Unknown project.', 'not_found');

    if (!verifySignature(project.webhook_secret, ctx.raw, ctx.req.headers['x-hub-signature-256'])) {
      throw new HttpError(401, 'Signature did not match this project\'s webhook secret.', 'bad_signature');
    }
    const event = ctx.req.headers['x-github-event'];
    const delivery = ctx.req.headers['x-github-delivery'];
    if (!event || !delivery) throw bad('Missing X-GitHub-Event or X-GitHub-Delivery header.');

    let payload;
    try {
      payload = JSON.parse(ctx.raw.toString('utf8'));
    } catch {
      throw bad('Body is not valid JSON.');
    }

    return tx(db, () => {
      const fresh = db.prepare('INSERT OR IGNORE INTO webhook_deliveries (project_id, delivery_id, event, received_at) VALUES (?, ?, ?, ?)').run(project.id, String(delivery), String(event), nowIso());
      if (!fresh.changes) return { status: 200, body: { ok: true, duplicate: true } };
      return { status: 202, body: { ok: true, result: processEvent(db, project, event, payload) } };
    });
  });
}
