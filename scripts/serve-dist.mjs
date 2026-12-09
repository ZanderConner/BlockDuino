// Serve dist/ the way GitHub Pages does: under /<repo>/, with 404.html (and a
// 404 status) for unknown paths, and no SPA fallback. Used by the e2e tests.
//   node scripts/serve-dist.mjs [port]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.argv[2] ?? 4173);
const base = process.env.BASE_PATH ?? '/BlockDuino/';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.cur': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

// Files are cached in memory: several test browsers download the ~25 MB
// compiler at once, and /mnt/c (WSL) disk reads are slow.
const cache = new Map();
function send(res, status, file) {
  if (!cache.has(file)) cache.set(file, readFileSync(file));
  res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(cache.get(file));
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (path.startsWith(base)) {
    let file = normalize(join(dist, path.slice(base.length)));
    if (file.startsWith(dist)) {
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      if (existsSync(file)) return send(res, 200, file);
    }
  }
  send(res, 404, join(dist, '404.html'));
}).listen(port, () => console.log(`Serving dist/ at http://localhost:${port}${base}`));
