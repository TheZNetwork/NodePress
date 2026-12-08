import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { db, getOption } from './db.js';
import { parseCookies, readBody, parseMultipart, sha256, hmac } from './util.js';

const routes = [];

export function route(method, path, handler) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  routes.push({ method, re, keys, handler });
}

const MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

async function serveStatic(ctx, baseDir, rel) {
  const full = normalize(join(baseDir, rel));
  if (!full.startsWith(normalize(baseDir) + sep)) return false;
  const type = MIME[extname(full).toLowerCase()];
  if (!type) return false;
  try {
    const data = await readFile(full);
    ctx.res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    ctx.res.end(data);
    return true;
  } catch { return false; }
}

function loadSession(token) {
  if (!token) return null;
  return db.prepare(
    `SELECT u.id, u.username, u.display_name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).get(sha256(token), Date.now()) ?? null;
}

async function makeCtx(req, res, url) {
  const cookies = parseCookies(req.headers.cookie);
  const ctx = {
    req, res, url, params: {}, cookies,
    token: cookies.sid || null,
    user: loadSession(cookies.sid),
    form: null, parts: null,
    get csrf() { return this.user ? hmac(getOption('secret'), this.token) : ''; },
    field(name) {
      if (this.form) return this.form.get(name);
      return this.parts?.find((p) => p.name === name && p.filename === undefined)?.data.toString('utf8') ?? null;
    },
    fields(name) { return this.form ? this.form.getAll(name) : []; },
    html(body, status = 200, headers = {}) {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
      res.end(body);
    },
    send(body, type, status = 200) {
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    },
    redirect(to, headers = {}) { res.writeHead(302, { Location: to, ...headers }); res.end(); },
    setCookie(value, maxAgeSec) {
      return `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
    },
    get ip() { return req.socket.remoteAddress || ''; },
    get origin() { return `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`; },
  };

  if (req.method === 'POST') {
    const body = await readBody(req);
    const ct = req.headers['content-type'] || '';
    if (ct.startsWith('multipart/form-data')) {
      const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(ct);
      ctx.parts = parseMultipart(body, boundary?.[1] || boundary?.[2] || '');
    } else {
      ctx.form = new URLSearchParams(body.toString('utf8'));
    }
  }
  return ctx;
}

export async function dispatch(req, res, { publicDir, uploadDir, notFound, onError }) {
  let ctx;
  try {
    const url = new URL(req.url, 'http://localhost');
    ctx = await makeCtx(req, res, url);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (url.pathname.startsWith('/admin')) res.setHeader('X-Frame-Options', 'DENY');

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname.startsWith('/assets/') && (await serveStatic(ctx, publicDir, url.pathname.slice(8)))) return;
      if (url.pathname.startsWith('/uploads/') && (await serveStatic(ctx, uploadDir, decodeURIComponent(url.pathname.slice(9))))) return;
    }

    const method = req.method === 'HEAD' ? 'GET' : req.method;
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      r.keys.forEach((k, i) => (ctx.params[k] = decodeURIComponent(m[i + 1])));
      return await r.handler(ctx);
    }
    return notFound(ctx);
  } catch (err) {
    return onError(ctx, res, err);
  }
}
