import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// The policy for every response: scripts, styles, fonts, the app manifest and
// API calls from this origin only.
export const APP_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

// Serves a file from public/. `path` is relative to it ("" means index.html).
// Returns false if there is no such file, so the caller can 404.
export async function serveStatic(res, path) {
  let decoded;
  try {
    decoded = decodeURIComponent(path || 'index.html');
  } catch {
    return false;
  }
  const rel = normalize(decoded).replace(/^[/\\]+/, '');
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT) || rel.split(sep).some((part) => part.startsWith('.'))) return false;
  const type = TYPES[extname(file).toLowerCase()];
  if (!type) return false;
  let data;
  try {
    data = await readFile(file);
  } catch {
    return false;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
  res.end(data);
  return true;
}
