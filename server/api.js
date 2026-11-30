import { InputError } from '../ledger.js';
import { readBody } from './http.js';

const MAX_JSON_BYTES = 65536;
export const MAX_RESTORE_BYTES = 4 * 1048576;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Routes are [method, path pattern, handler]. Named groups in the pattern
// become `params`. Handlers return the JSON body to send (status 200), or
// throw InputError (422) / HttpError.
const routes = [];

export function route(method, pattern, handler, { maxBytes = MAX_JSON_BYTES } = {}) {
  routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler, maxBytes });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJson(req, maxBytes) {
  const raw = await readBody(req, maxBytes);
  if (raw === null) throw new HttpError(413, 'That request is too large.');
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'The request body isn’t valid JSON.');
  }
}

export async function handleApi(req, res, { ledger, host, pathname, searchParams }) {
  try {
    const writes = req.method !== 'GET' && req.method !== 'HEAD';
    if (writes) {
      // Only pages served by this Monee may change data.
      if (req.headers.origin !== `http://${host}`) throw new HttpError(403, 'Invalid origin.');
      const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
      // Requests without a body (Undo, Confirm, Delete…) need no content type.
      const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'];
      if (hasBody && type !== 'application/json') {
        throw new HttpError(415, 'Send JSON (Content-Type: application/json).');
      }
    }

    const path = pathname.replace(/\/+$/, '') || '/';
    let allowed = false;
    for (const r of routes) {
      const match = r.pattern.exec(path);
      if (!match) continue;
      allowed = true;
      if (r.method !== req.method) continue;
      const body = writes ? await readJson(req, r.maxBytes) : {};
      const data = await r.handler({ ledger, params: match.groups ?? {}, query: searchParams, body, req, res });
      if (!res.headersSent) sendJson(res, 200, data ?? { ok: true });
      return;
    }
    throw new HttpError(allowed ? 405 : 404, allowed ? 'Method not allowed.' : 'Not found.');
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof InputError) {
      return sendJson(res, 422, { error: { message: err.message, fields: err.fields ?? {} } });
    }
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: { message: err.message } });
    }
    console.error(err);
    return sendJson(res, 500, { error: { message: 'Something went wrong. Your data is unchanged.' } });
  }
}
