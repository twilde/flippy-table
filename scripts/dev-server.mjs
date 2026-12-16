// Zero-dependency local dev server that runs the exact Cloudflare Worker (worker/index.js)
// alongside ./public static assets (with CSP headers) on http://localhost:8788.

import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number.parseInt(process.env.PORT || '8788', 10);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function getLocalGitVersion() {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (/^[0-9a-f]{7,40}$/i.test(sha)) {
      return { sha: sha.toLowerCase(), short: sha.slice(0, 7).toLowerCase() };
    }
  } catch {
    // Ignore git errors.
  }
  return { sha: null, short: 'dev' };
}

async function serveStaticAsset(pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    return null;
  }
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) return null;
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        ...SECURITY_HEADERS,
      },
    });
  } catch {
    if (pathname === '/version.json') {
      return new Response(JSON.stringify(getLocalGitVersion()), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS,
        },
      });
    }
    return null;
  }
}

async function serveNotFound() {
  try {
    const data = await fs.readFile(path.join(PUBLIC_DIR, '404.html'));
    return new Response(data, {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

const env = {
  SCORE_SIGNING_KEY: process.env.SCORE_SIGNING_KEY || '',
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      const hit = await serveStaticAsset(u.pathname);
      return hit || serveNotFound();
    },
  },
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);

    // Mirror Cloudflare Workers Static Assets behavior: serve static files first,
    // route non-static paths (/api/*) to worker/index.js.
    let response = null;
    if (req.method === 'GET' || req.method === 'HEAD') {
      response = await serveStaticAsset(url.pathname);
    }

    if (!response) {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers: req.headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      response = await worker.fetch(webReq, env);
    }

    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const out = Buffer.from(await response.arrayBuffer());
    res.end(req.method === 'HEAD' ? undefined : out);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'Internal dev server error' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Flippy Table dev server (Worker + Assets) running at http://localhost:${PORT}`);
});
