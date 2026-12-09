#!/usr/bin/env node
// Preview the Chrome side panel as an ordinary web page, for development.
// A web page cannot call Yahoo Finance or the ForexFactory calendar directly
// (CORS), so this server also forwards those calls with an honest User-Agent.
// The installed extension does not use this server at all.
//
//   npm run dev            -> http://localhost:5179/panel.html
//   PORT=8080 npm run dev
//
// Preview-only URL options: ?now=2026-12-09T08:30 (simulated clock, New York
// time), ?tab=market|journal|settings (open a tab). Data is kept in localStorage.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const PORT = Number(process.env.PORT) || 5179;
const USER_AGENT = 'trade-guard-fx/1.0';

// Only these upstream paths are forwarded: this must not become an open proxy.
const ROUTES = [
  { prefix: '/proxy/yahoo1/', upstream: 'https://query1.finance.yahoo.com/', allow: /^v8\/finance\/chart\/[^/]+$/ },
  { prefix: '/proxy/yahoo2/', upstream: 'https://query2.finance.yahoo.com/', allow: /^v8\/finance\/chart\/[^/]+$/ },
  { prefix: '/proxy/ff/', upstream: 'https://nfs.faireconomy.media/', allow: /^ff_calendar_thisweek\.json$/ },
];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

async function proxy(res, route, url) {
  const rest = url.pathname.slice(route.prefix.length);
  if (!route.allow.test(rest)) {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('Not an allowed data path');
    return;
  }
  const target = `${route.upstream}${rest}${url.search}`;
  try {
    const up = await fetch(target, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,*/*' }, signal: AbortSignal.timeout(20000) });
    const body = Buffer.from(await up.arrayBuffer());
    res.writeHead(up.status, {
      'content-type': up.headers.get('content-type') || 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(body);
    console.log(`${up.status} ${target}`);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'text/plain' }).end(`Upstream error: ${e.message}`);
    console.log(`502 ${target} ${e.message}`);
  }
}

async function serveFile(res, pathname) {
  let file;
  try { file = resolve(ROOT, `.${decodeURIComponent(pathname)}`); } catch { res.writeHead(400).end(); return; }
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  if (url.pathname === '/') {
    res.writeHead(302, { location: '/panel.html' }).end();
    return;
  }
  const route = ROUTES.find((r) => url.pathname.startsWith(r.prefix));
  if (route) await proxy(res, route, url);
  else await serveFile(res, url.pathname);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Trade Guard FX panel preview: http://localhost:${PORT}/panel.html`);
  console.log(`Serving ${ROOT}`);
});
