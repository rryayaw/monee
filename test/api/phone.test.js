import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApi } from './helpers.js';

const PASSWORD = 'a quiet ledger phrase';
const TAILNET = 'https://my-mac.tail1234.ts.net';
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0] ?? '';

// Stands in for cli/phone.js.
function fakePhone({ result = { url: TAILNET, local: 'http://127.0.0.1:4517' } } = {}) {
  let on = false;
  const calls = [];
  return {
    calls,
    config: () => (on ? { origin: TAILNET, host: 'my-mac.tail1234.ts.net', port: 4517 } : null),
    origins: () => (on ? [{ origin: TAILNET, host: 'my-mac.tail1234.ts.net' }] : []),
    status: () => ({ on, url: on ? TAILNET : null, qr: on ? ['101'] : null, tailscale: 'ready', name: 'my-mac.tail1234.ts.net' }),
    async turnOn() {
      calls.push('on');
      if (result.url) on = true;
      return result;
    },
    turnOff() {
      calls.push('off');
      on = false;
    },
  };
}

async function start(phone) {
  const api = await startApi({ phone, allowedOrigins: () => phone.origins() });
  await api.post('/api/setup', { currency: 'USD', opening: '100' });
  return api;
}

const withCookie = (api, cookie) => ({
  get: (path) => api.request('GET', path, undefined, { Cookie: cookie }),
  post: (path, body = {}) => api.request('POST', path, body, { Cookie: cookie }),
});

// fetch() won't let a test set Host, so the phone's requests go through node:http.
function fromPhone(api, { method = 'GET', path, cookie }) {
  const { port } = new URL(api.origin);
  return new Promise((resolve, reject) => {
    const headers = { Host: 'my-mac.tail1234.ts.net', Origin: TAILNET };
    if (method !== 'GET') Object.assign(headers, { 'Content-Length': 2, 'Content-Type': 'application/json' });
    if (cookie) headers.Cookie = cookie;
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || 'null') }));
    });
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : '{}');
  });
}

test('turning phone access on needs an app password first', async () => {
  const phone = fakePhone();
  const api = await start(phone);
  try {
    const res = await api.post('/api/phone');
    assert.equal(res.status, 409);
    assert.equal(res.json.error.needsPassword, true);
    assert.deepEqual(phone.calls, []);
  } finally {
    await api.close();
  }
});

test('turning it on needs the password entered recently, then reports the address', async () => {
  let clock = Date.now();
  const phone = fakePhone();
  const api = await startApi({ phone, allowedOrigins: () => phone.origins(), now: () => clock });
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    const me = withCookie(api, cookieOf(await api.put('/api/password', { password: PASSWORD })));
    clock += 6 * 60 * 1000;
    await me.get('/api/lock/ping'); // still unlocked, but the password is no longer recent
    const stale = await me.post('/api/phone');
    assert.equal(stale.status, 403);
    assert.equal(stale.json.error.reauth, true);
    assert.deepEqual(phone.calls, []);

    assert.equal((await me.post('/api/lock/confirm', { password: PASSWORD })).status, 200);
    const on = await me.post('/api/phone');
    assert.equal(on.status, 200);
    assert.equal(on.json.on, true);
    assert.equal(on.json.here, true);
    assert.equal(on.json.local, 'http://127.0.0.1:4517');
    assert.equal((await me.get('/api/state')).json.phone.on, true);
  } finally {
    await api.close();
  }
});

test('Tailscale’s HTTPS link and other problems come back as messages', async () => {
  for (const [result, check] of [
    [{ approve: 'https://login.tailscale.com/f/serve?node=abc' }, (e) => assert.equal(e.approveUrl, 'https://login.tailscale.com/f/serve?node=abc')],
    [{ problem: 'Tailscale isn’t connected.' }, (e) => assert.equal(e.message, 'Tailscale isn’t connected.')],
  ]) {
    const phone = fakePhone({ result });
    const api = await start(phone);
    try {
      const me = withCookie(api, cookieOf(await api.put('/api/password', { password: PASSWORD })));
      const res = await me.post('/api/phone');
      assert.equal(res.status, 409);
      check(res.json.error);
    } finally {
      await api.close();
    }
  }
});

test('the phone can see the setup but not change it', async () => {
  const phone = fakePhone();
  const api = await start(phone);
  try {
    const me = withCookie(api, cookieOf(await api.put('/api/password', { password: PASSWORD })));
    assert.equal((await me.post('/api/phone')).status, 200);

    const unlocked = await fromPhone(api, { method: 'POST', path: '/api/unlock' });
    assert.equal(unlocked.status, 422, 'needs the password from the phone too');
    const { port } = new URL(api.origin);
    const cookie = await new Promise((resolve) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/api/unlock', method: 'POST', headers: { Host: 'my-mac.tail1234.ts.net', Origin: TAILNET, 'Content-Type': 'application/json' } },
        (res) => {
          res.resume();
          resolve(res.headers['set-cookie'][0].split(';')[0]);
        },
      );
      req.end(JSON.stringify({ password: PASSWORD }));
    });

    const seen = await fromPhone(api, { path: '/api/phone', cookie });
    assert.equal(seen.status, 200);
    assert.equal(seen.json.here, false);
    for (const path of ['/api/phone', '/api/phone/off']) {
      const res = await fromPhone(api, { method: 'POST', path, cookie });
      assert.equal(res.status, 403);
      assert.match(res.json.error.message, /computer that runs monee/);
    }
    assert.deepEqual(phone.calls, ['on']);
  } finally {
    await api.close();
  }
});

test('the app password can’t be turned off while phone access is on', async () => {
  const phone = fakePhone();
  const api = await start(phone);
  try {
    const me = withCookie(api, cookieOf(await api.put('/api/password', { password: PASSWORD })));
    await me.post('/api/phone');
    const blocked = await me.post('/api/password/remove', { current: PASSWORD });
    assert.equal(blocked.status, 409);
    assert.match(blocked.json.error.message, /Turn off phone access first/);

    assert.equal((await me.post('/api/phone/off')).json.on, false);
    assert.equal((await me.post('/api/password/remove', { current: PASSWORD })).status, 200);
  } finally {
    await api.close();
  }
});

test('without a phone setup available the routes say so', async () => {
  const api = await startApi();
  try {
    assert.equal((await api.get('/api/phone')).status, 404);
    assert.equal((await api.get('/api/state')).json.phone, null);
  } finally {
    await api.close();
  }
});
