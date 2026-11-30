import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApi } from './helpers.js';

const rawGet = (origin, path) =>
  new Promise((resolve, reject) => {
    const { port } = new URL(origin);
    http
      .get({ host: '127.0.0.1', port, path }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });

test('the app is served at / with a strict same-origin policy', async () => {
  const api = await startApi();
  try {
    const page = await api.get('/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline/);
    assert.equal((await api.get('/app.js')).status, 200);
    assert.equal((await api.get('/api/state')).headers.get('content-security-policy'), csp);
  } finally {
    await api.close();
  }
});

test('static serving refuses paths outside public/ and unknown files', async () => {
  const api = await startApi();
  try {
    assert.equal(await rawGet(api.origin, '/../ledger.js'), 404);
    assert.equal(await rawGet(api.origin, '/%2e%2e/ledger.js'), 404);
    assert.equal(await rawGet(api.origin, '/%2e%2e%5cledger.js'), 404);
    assert.equal((await api.get('/missing.js')).status, 404);
    assert.equal((await api.get('/.env')).status, 404);
  } finally {
    await api.close();
  }
});
