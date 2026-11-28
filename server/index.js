import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { Router } from './router.js';
import { Hub } from './hub.js';
import { userFromRequest } from './auth.js';
import { HttpError } from './util.js';
import * as authRoutes from './routes/auth.js';
import * as projectRoutes from './routes/projects.js';
import * as missionRoutes from './routes/missions.js';
import * as peopleRoutes from './routes/people.js';
import * as roomRoutes from './routes/rooms.js';
import * as webhookRoutes from './routes/webhooks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const MAX_BODY = 1_000_000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const STREAM = Symbol('stream');

export function createApp(opts = {}) {
  const config = {
    port: opts.port ?? Number(process.env.PORT || 3000),
    dbPath: opts.dbPath ?? process.env.DB_PATH ?? path.join(ROOT, 'data', 'omoc.db'),
    secureCookies: opts.secureCookies ?? process.env.COOKIE_SECURE === '1',
    fetch: opts.fetch ?? globalThis.fetch,
    authRateLimit: opts.authRateLimit ?? 20, // attempts per minute per client
  };
  const db = openDb(config.dbPath);
  const hub = new Hub();
  const router = new Router();
  const deps = { db, hub, config };
  for (const m of [authRoutes, projectRoutes, missionRoutes, peopleRoutes, roomRoutes, webhookRoutes]) m.register(router, deps);

  const hits = new Map();
  const limited = (ip) => {
    const minute = Math.floor(Date.now() / 60000);
    const key = `${ip}:${minute}`;
    const n = (hits.get(key) ?? 0) + 1;
    hits.set(key, n);
    if (hits.size > 5000) for (const k of hits.keys()) if (!k.endsWith(`:${minute}`)) hits.delete(k);
    return n > config.authRateLimit;
  };

  const baseHeaders = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'content-security-policy': CSP, 'x-frame-options': 'DENY' };

  function send(res, status, body, extra = {}) {
    const data = JSON.stringify(body);
    res.writeHead(status, { ...baseHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
    res.end(data);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Request body is too large.', 'too_large');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  async function api(req, res, url) {
    const found = router.match(req.method, url.pathname);
    if (!found) return send(res, 404, { error: { message: 'No such endpoint.', code: 'not_found' } });
    const { route, params } = found;
    const cookies = [];
    const ctx = {
      req, res, params, STREAM,
      query: Object.fromEntries(url.searchParams),
      user: route.opts.webhook ? null : userFromRequest(db, req),
      body: null, raw: null,
      setCookie: (c) => cookies.push(c),
    };
    try {
      if (route.opts.limit === 'auth' && limited(req.socket.remoteAddress)) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.', 'rate_limited');
      if (req.method !== 'GET') {
        if (!route.opts.webhook) {
          const origin = req.headers.origin;
          if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked.', 'bad_origin');
        }
        ctx.raw = await readBody(req);
        if (!route.opts.raw && ctx.raw.length) {
          if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send JSON with Content-Type: application/json.', 'bad_type');
          try {
            ctx.body = JSON.parse(ctx.raw.toString('utf8'));
          } catch {
            throw new HttpError(400, 'Request body is not valid JSON.', 'bad_json');
          }
        }
      }
      const result = await route.handler(ctx, deps);
      if (result === STREAM) return;
      const { status, body } = result && result.body !== undefined && result.status ? result : { status: 200, body: result };
      send(res, status, body, cookies.length ? { 'set-cookie': cookies } : {});
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: { message: err.message, code: err.code } });
      console.error(err);
      send(res, 500, { error: { message: 'Something went wrong on our side.', code: 'internal' } });
    }
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: { message: 'Method not allowed.' } });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || !path.extname(rel)) rel = '/index.html';
    const file = path.resolve(WEB, '.' + rel);
    if (file !== WEB && !file.startsWith(WEB + path.sep)) return send(res, 403, { error: { message: 'Forbidden.' } });
    try {
      const data = await readFile(file);
      res.writeHead(200, { ...baseHeaders, 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      res.writeHead(404, { ...baseHeaders, 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  }

  const handle = (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    (url.pathname.startsWith('/api/') ? api(req, res, url) : serveStatic(req, res, url)).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: { message: 'Something went wrong on our side.' } });
    });
  };
  const server = http.createServer(handle);

  return {
    server, db, config, hub, handle,
    async listen(port = config.port) {
      await new Promise((resolve) => server.listen(port, resolve));
      return server.address().port;
    },
    async close() {
      hub.closeAll();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dbPath = process.env.DB_PATH ?? path.join(ROOT, 'data', 'omoc.db');
  await mkdir(path.dirname(dbPath), { recursive: true });
  const app = createApp({ dbPath });
  const port = await app.listen();
  console.log(`Open Meridian of Code is running at http://localhost:${port}`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
}
