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

test('the app can be added to a Home Screen: manifest and icons', async () => {
  const api = await startApi();
  try {
    const manifest = await api.get('/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
    assert.equal(manifest.json.display, 'standalone');
    assert.equal(manifest.json.start_url, '/');
    for (const icon of manifest.json.icons) assert.equal((await api.get(`/${icon.src}`)).status, 200, icon.src);
    for (const path of ['/apple-touch-icon.png', '/icon-192.png', '/icon-512.png']) {
      const res = await api.get(path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('content-type'), 'image/png');
    }
    assert.match(manifest.headers.get('content-security-policy'), /manifest-src 'self'/);
    const page = await api.get('/');
    assert.match(page.text, /rel="manifest" href="\.\/manifest\.webmanifest"/);
    assert.match(page.text, /rel="apple-touch-icon"/);
    assert.equal((await api.get('/manifest.json')).status, 404, 'only the real manifest');
  } finally {
    await api.close();
  }
});
