import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApi } from './helpers.js';
import { parseAllowedOrigins } from '../../server/origins.js';

const TAILNET = 'https://my-mac.tail1234.ts.net';

// fetch() won't let a test set Host, so these go through node:http.
function raw(api, { method = 'GET', path, host, origin, body }) {
  const { port } = new URL(api.origin);
  return new Promise((resolve, reject) => {
    const headers = { Host: host };
    if (origin) headers.Origin = origin;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('MONEE_ALLOWED_ORIGIN parsing accepts bare origins only', () => {
  assert.deepEqual(parseAllowedOrigins(undefined), []);
  assert.deepEqual(parseAllowedOrigins('  '), []);
  assert.deepEqual(parseAllowedOrigins(`${TAILNET}/, ${TAILNET}, http://box.local:8080`), [
    { origin: TAILNET, host: 'my-mac.tail1234.ts.net' },
    { origin: 'http://box.local:8080', host: 'box.local:8080' },
  ]);
  for (const bad of ['my-mac.ts.net', 'ftp://my-mac.ts.net', `${TAILNET}/app`, `${TAILNET}?x=1`, `${TAILNET}#a`, 'https://u:p@my-mac.ts.net', 'nonsense']) {
    assert.throws(() => parseAllowedOrigins(bad), /MONEE_ALLOWED_ORIGIN/, bad);
  }
});

test('by default only 127.0.0.1 is accepted', async () => {
  const api = await startApi();
  try {
    assert.equal((await raw(api, { path: '/api/state', host: 'my-mac.tail1234.ts.net' })).status, 403);
    const host = new URL(api.origin).host;
    const write = await raw(api, { method: 'POST', path: '/api/setup', host, origin: TAILNET, body: '{"currency":"USD","opening":"1"}' });
    assert.equal(write.status, 403);
  } finally {
    await api.close();
  }
});

test('a configured origin can read and write; others still cannot', async () => {
  const api = await startApi({ allowedOrigins: parseAllowedOrigins(TAILNET) });
  try {
    const host = 'my-mac.tail1234.ts.net';
    assert.equal((await raw(api, { path: '/', host })).status, 200);
    assert.equal((await raw(api, { path: '/api/state', host })).status, 200);
    const setup = await raw(api, { method: 'POST', path: '/api/setup', host, origin: TAILNET, body: '{"currency":"USD","opening":"1"}' });
    assert.equal(setup.status, 200);
    const entry = '{"kind":"purchase","amount":"2","title":"Tea","day":"2026-12-01"}';
    assert.equal((await raw(api, { method: 'POST', path: '/api/entries', host, origin: TAILNET, body: entry })).status, 200);

    // wrong scheme, foreign origin, foreign host
    assert.equal((await raw(api, { method: 'POST', path: '/api/entries', host, origin: 'http://my-mac.tail1234.ts.net', body: entry })).status, 403);
    assert.equal((await raw(api, { method: 'POST', path: '/api/entries', host, origin: 'https://evil.example', body: entry })).status, 403);
    assert.equal((await raw(api, { method: 'POST', path: '/api/entries', host, body: entry })).status, 403, 'no Origin');
    assert.equal((await raw(api, { path: '/api/state', host: 'evil.example' })).status, 403);

    // the local address still works alongside it
    assert.equal((await api.get('/api/state')).status, 200);
  } finally {
    await api.close();
  }
});

test('the session cookie is Secure when reached through an https origin', async () => {
  const api = await startApi({ allowedOrigins: parseAllowedOrigins(TAILNET) });
  try {
    const host = 'my-mac.tail1234.ts.net';
    await api.post('/api/setup', { currency: 'USD', opening: '1' });
    const set = await api.put('/api/password', { password: 'a quiet ledger phrase' });
    assert.doesNotMatch(set.headers.get('set-cookie'), /Secure/, 'plain http on 127.0.0.1');
    const remote = await raw(api, { method: 'POST', path: '/api/unlock', host, origin: TAILNET, body: '{"password":"a quiet ledger phrase"}' });
    assert.equal(remote.status, 200);
    assert.match(remote.headers['set-cookie'][0], /; Secure/);
    assert.equal((await raw(api, { path: '/api/state', host })).status, 401, 'locked without the cookie');
  } finally {
    await api.close();
  }
});
