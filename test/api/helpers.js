import { createServer } from 'node:http';
import { once } from 'node:events';
import { tempLedger } from '../helpers.js';
import { createHandler } from '../../server/router.js';

// Runs the real request handler in-process on a random port.
// `now` replaces the session clock (see server/lock.js).
export async function startApi({ now, allowedOrigins, phone, fetchLogo } = {}) {
  const t = tempLedger('monee-api-');
  const server = createServer(
    createHandler({ ledger: t.ledger, getHost: () => `127.0.0.1:${server.address().port}`, now, allowedOrigins, phone, fetchLogo }),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, body, headers = {}) {
    const init = { method, headers: { Origin: origin, ...headers } };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers['Content-Type'] ??= 'application/json';
    }
    const res = await fetch(origin + path, init);
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON (downloads)
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  return {
    ledger: t.ledger,
    origin,
    request,
    get: (path) => request('GET', path),
    post: (path, body = {}) => request('POST', path, body),
    patch: (path, body = {}) => request('PATCH', path, body),
    put: (path, body = {}) => request('PUT', path, body),
    del: (path) => request('DELETE', path),
    async close() {
      server.close();
      await once(server, 'close');
      t.cleanup();
    },
  };
}
