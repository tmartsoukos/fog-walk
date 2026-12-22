import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const globalModules = execSync('npm root -g').toString().trim();
export const { chromium, devices } = createRequire(join(globalModules, 'x.js'))('playwright');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** Σερβίρει το app κάτω από /fog-walk/, όπως το GitHub Pages. */
export async function serve() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/blank') {
      res.writeHead(200, { 'content-type': TYPES['.html'] });
      return res.end('<!doctype html><title>δοκιμή</title>');
    }
    const rel = path.replace(/^\/fog-walk\//, '') || 'index.html';
    const file = normalize(join(root, rel));
    try {
      if (!path.startsWith('/fog-walk/') || !file.startsWith(normalize(root))) throw new Error('404');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, app: `${origin}/fog-walk/`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
