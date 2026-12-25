import { InputError } from '../ledger.js';
import { readBody } from './http.js';

const MAX_JSON_BYTES = 65536;
// Room for the largest backup monee accepts (see MAX_ENTRIES in ledger/backup-v2.js).
export const MAX_RESTORE_BYTES = 64 * 1048576;

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// Routes are [method, path pattern, handler]. Named groups in the pattern
// become `params`. Handlers return the JSON body to send (status 200), or
// throw InputError (422) / HttpError. When an app password is set, every route
// needs an unlocked session unless it's registered with `open: true`, and
// routes registered with `recentPassword: true` (whole-ledger downloads,
// restore, delete-all) need the password entered in the last few minutes.
// Routes with `localOnly: true` only work from this computer, not a phone.
const routes = [];

export function route(
  method,
  pattern,
  handler,
  { maxBytes = MAX_JSON_BYTES, open = false, recentPassword = false, localOnly = false } = {},
) {
  routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler, maxBytes, open, recentPassword, localOnly });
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

export async function handleApi(req, res, { ledger, guard, phone, fetchLogo, origins, pathname, searchParams }) {
  try {
    const writes = req.method !== 'GET' && req.method !== 'HEAD';
    if (writes) {
      // Only pages served by this Monee may change data.
      if (!origins.has(req.headers.origin)) throw new HttpError(403, 'Invalid origin.');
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
      if (!r.open && !guard.unlocked(req, { touch: true })) {
        throw new HttpError(401, 'Monee is locked. Enter your password.', { locked: true });
      }
      if (r.localOnly && !req.local) {
        throw new HttpError(403, 'Change this on the computer that runs monee.');
      }
      if (r.recentPassword && !guard.confirmed(req)) {
        throw new HttpError(403, 'Enter your password to continue.', { reauth: true });
      }
      const body = writes ? await readJson(req, r.maxBytes) : {};
      const data = await r.handler({ ledger, guard, phone, fetchLogo, params: match.groups ?? {}, query: searchParams, body, req, res });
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
      return sendJson(res, err.status, { error: { message: err.message, ...err.extra } });
    }
    console.error(err);
    return sendJson(res, 500, { error: { message: 'Something went wrong. Your data is unchanged.' } });
  }
}
