import { serveStatic, APP_CSP } from './static.js';
import './routes/index.js';
import { handleApi } from './api.js';
import { makeGuard } from './lock.js';

// Builds the request handler. `getHost` returns "127.0.0.1:<port>" once the
// server is listening; requests for any other Host are refused, which blocks
// DNS-rebinding attacks from web pages. `allowedOrigins` (from
// server/origins.js) adds origins such as a Tailscale HTTPS name: their hosts
// are accepted, and writes may come from them.
// `now` is for tests that need the session clock to move.
export function createHandler({ ledger, getHost, now, allowedOrigins = [] }) {
  const guard = makeGuard(ledger, now ? { now } : undefined);
  return async function handle(req, res) {
    const host = getHost();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', APP_CSP);

    function sendText(code, text, extraHeaders = {}) {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', ...extraHeaders });
      res.end(text);
    }

    const extra = allowedOrigins.find((o) => o.host === req.headers.host);
    if (req.headers.host !== host && !extra) return sendText(403, 'Local requests only.');
    // Pages may only make changes from this monee's own address or a configured one.
    // Reached through a configured https:// name (tailscale serve), so the
    // session cookie can be marked Secure.
    req.viaHttps = Boolean(extra && extra.origin.startsWith('https:'));
    const origins = new Set([`http://${host}`, ...allowedOrigins.map((o) => o.origin)]);

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${host}`); // only the path and query are used
    } catch {
      return sendText(400, 'Invalid request URL.');
    }
    const { pathname, searchParams } = parsedUrl;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApi(req, res, { ledger, guard, origins, pathname: pathname.slice(4) || '/', searchParams });
    }

    // Everything else is the app itself, from public/.
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(405, 'Method not allowed');
    if (await serveStatic(res, pathname.slice(1))) return;
    return sendText(404, 'Not found');
  };
}
