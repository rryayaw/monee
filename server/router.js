import { serveStatic, APP_CSP } from './static.js';
import './routes/index.js';
import { handleApi } from './api.js';
import { makeGuard } from './lock.js';

// Builds the request handler. `getHost` returns "127.0.0.1:<port>" once the
// server is listening; requests for any other Host are refused, which blocks
// DNS-rebinding attacks from web pages. `allowedOrigins` (from
// server/origins.js, or a function returning them, since phone access can be
// turned on while monee runs) adds origins such as a Tailscale HTTPS name:
// their hosts are accepted, and writes may come from them. `phone` (from
// cli/phone.js) sets phone access up from Settings.
// `fetchLogo` replaces going to a company's website, for tests.
// `now` is for tests that need the session clock to move.
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'tailscale-user-login'];

export function createHandler({ ledger, getHost, now, allowedOrigins = [], phone = null, fetchLogo }) {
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

    const allowed = typeof allowedOrigins === 'function' ? allowedOrigins() : allowedOrigins;
    const extra = allowed.find((o) => o.host === req.headers.host);
    if (req.headers.host !== host && !extra) return sendText(403, 'Local requests only.');
    // Pages may only make changes from this monee's own address or a configured one.
    // Reached through a configured https:// name (tailscale serve), so the
    // session cookie can be marked Secure.
    req.viaHttps = Boolean(extra && extra.origin.startsWith('https:'));
    // Opened on this computer, not through another device. Anything that came
    // through a proxy (tailscale serve adds X-Forwarded-For and Tailscale-*
    // headers) counts as another device, whatever Host it claims.
    const forwarded = FORWARDED.some((name) => req.headers[name] !== undefined);
    req.local = req.headers.host === host && !forwarded;
    const origins = new Set([`http://${host}`, ...allowed.map((o) => o.origin)]);

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${host}`); // only the path and query are used
    } catch {
      return sendText(400, 'Invalid request URL.');
    }
    const { pathname, searchParams } = parsedUrl;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApi(req, res, { ledger, guard, phone, fetchLogo, origins, pathname: pathname.slice(4) || '/', searchParams });
    }

    // Everything else is the app itself, from public/.
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(405, 'Method not allowed');
    if (await serveStatic(res, pathname.slice(1))) return;
    return sendText(404, 'Not found');
  };
}
