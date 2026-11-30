import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApi } from './helpers.js';

test('unknown API paths answer with a JSON 404', async () => {
  const api = await startApi();
  try {
    const res = await api.get('/api/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.json, { error: { message: 'Not found.' } });
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  } finally {
    await api.close();
  }
});

test('writes need this Monee’s origin and a JSON body', async () => {
  const api = await startApi();
  try {
    const foreign = await api.request('POST', '/api/anything', {}, { Origin: 'http://evil.example' });
    assert.equal(foreign.status, 403);
    const noOrigin = await api.request('POST', '/api/anything', {}, { Origin: '' });
    assert.equal(noOrigin.status, 403);
    const form = await api.request('POST', '/api/anything', 'a=1', {
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    assert.equal(form.status, 415);
  } finally {
    await api.close();
  }
});

test('requests for another Host are refused', async () => {
  const api = await startApi();
  try {
    const { port } = new URL(api.origin);
    const status = await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/api/nope', headers: { Host: 'evil.example' } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    assert.equal(status, 403);
  } finally {
    await api.close();
  }
});

test('writes without a body need no content type', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '0' });
    const { json: state } = await api.get('/api/state');
    const { json } = await api.post('/api/entries', { kind: 'purchase', amount: '1', day: state.today });
    await api.del(`/api/entries/${json.entry.id}`);
    const res = await api.request('POST', `/api/entries/${json.entry.id}/restore`);
    assert.equal(res.status, 200);
  } finally {
    await api.close();
  }
});
