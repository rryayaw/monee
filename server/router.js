import { serveStatic } from './static.js';
import './routes/index.js';
import { handleApi } from './api.js';
import { handleV1 } from './v1.js';

// Content Security Policy for every response. Kept strict: only same-origin
// resources, no framing, no inline scripts.
const CSP =
  "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

// Builds the request handler. `getHost` returns "127.0.0.1:<port>" once the
// server is listening; requests for any other Host are refused, which blocks
// DNS-rebinding attacks from web pages.
export function createHandler({ ledger, getHost }) {
  return async function handle(req, res) {
    const host = getHost();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', CSP);

    function sendText(code, text, extraHeaders = {}) {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', ...extraHeaders });
      res.end(text);
    }

    if (req.headers.host !== host) return sendText(403, 'Local requests only.');

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${host}`);
    } catch {
      return sendText(400, 'Invalid request URL.');
    }
    const { pathname, searchParams } = parsedUrl;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApi(req, res, { ledger, host, pathname: pathname.slice(4) || '/', searchParams });
    }

    // The new app lives under /app/ until it replaces the v1 pages at /.
    if (pathname === '/app') {
      res.writeHead(308, { Location: '/app/' });
      return res.end();
    }
    if (pathname.startsWith('/app/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(405, 'Method not allowed');
      if (await serveStatic(res, pathname.slice(5))) return;
      return sendText(404, 'Not found');
    }

    return handleV1(req, res, { ledger, host, pathname, searchParams, sendText });
  };
}
