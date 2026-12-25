import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './helpers.js';

const PASSWORD = 'a quiet ledger phrase';
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0] ?? '';
const as = (api, cookie) => ({
  cookie,
  get: (path) => api.request('GET', path, undefined, { Cookie: cookie }),
  post: (path, body = {}) => api.request('POST', path, body, { Cookie: cookie }),
  put: (path, body = {}) => api.request('PUT', path, body, { Cookie: cookie }),
  patch: (path, body = {}) => api.request('PATCH', path, body, { Cookie: cookie }),
});

async function withPassword() {
  const api = await startApi();
  await api.post('/api/setup', { currency: 'USD', opening: '100' });
  const res = await api.put('/api/password', { password: PASSWORD });
  assert.equal(res.status, 200);
  return { api, cookie: cookieOf(res) };
}

test('without a password everything stays open', async () => {
  const api = await startApi();
  try {
    assert.deepEqual((await api.get('/api/lock')).json, { enabled: false, idleMinutes: 15, unlocked: true, retryAfter: 0 });
    assert.equal((await api.get('/api/state')).status, 200);
  } finally {
    await api.close();
  }
});

test('setting a password locks every route but the lock screen', async () => {
  const { api, cookie } = await withPassword();
  try {
    assert.match(cookie, /^monee_session=[A-Za-z0-9_-]{43}$/);
    const set = await api.put('/api/password', { password: 'another long phrase' });
    assert.equal(set.status, 401, 'changing it needs a session');

    for (const path of ['/api/state', '/api/history', '/api/export.csv', '/api/backup', '/api/lock/ping']) {
      const res = await api.get(path);
      assert.equal(res.status, 401, path);
      assert.equal(res.json.error.locked, true);
    }
    assert.equal((await api.post('/api/entries', { kind: 'purchase', amount: '1', title: 'x' })).status, 401);
    assert.equal((await api.post('/api/delete-all', { confirm: 'DELETE' })).status, 401);
    assert.equal((await api.get('/api/lock')).json.unlocked, false);

    // the browser that set it stays unlocked
    const me = as(api, cookie);
    assert.equal((await me.get('/api/state')).status, 200);
    assert.equal((await me.get('/api/lock')).json.unlocked, true);
  } finally {
    await api.close();
  }
});

test('the session cookie is HttpOnly, SameSite=Strict and never holds the password', async () => {
  const { api } = await withPassword();
  try {
    const res = await api.post('/api/unlock', { password: PASSWORD });
    const header = res.headers.get('set-cookie');
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
    assert.match(header, /Path=\//);
    assert.ok(!header.includes('quiet'));
    assert.ok(!JSON.stringify(res.json).includes('scrypt'));
  } finally {
    await api.close();
  }
});

test('unlocking needs the right password and gives a new session each time', async () => {
  const { api, cookie: first } = await withPassword();
  try {
    const wrong = await api.post('/api/unlock', { password: 'not it at all' });
    assert.equal(wrong.status, 422);
    assert.equal(wrong.json.error.fields.password, 'That password isn’t right.');
    assert.equal((await api.post('/api/unlock', {})).status, 422);
    assert.equal((await api.post('/api/unlock', { password: 12345678 })).status, 422);

    const ok = await as(api, first).post('/api/unlock', { password: PASSWORD });
    assert.equal(ok.status, 200);
    const second = cookieOf(ok);
    assert.notEqual(second, first);
    assert.equal((await as(api, first).get('/api/state')).status, 401, 'old token ended');
    assert.equal((await as(api, second).get('/api/state')).status, 200);
    assert.equal((await as(api, 'monee_session=forged').get('/api/state')).status, 401);
  } finally {
    await api.close();
  }
});

test('unlocking from another site is refused', async () => {
  const { api } = await withPassword();
  try {
    const res = await api.request('POST', '/api/unlock', { password: PASSWORD }, { Origin: 'http://evil.example' });
    assert.equal(res.status, 403);
  } finally {
    await api.close();
  }
});

test('lock now ends the session', async () => {
  const { api, cookie } = await withPassword();
  try {
    const me = as(api, cookie);
    const res = await me.post('/api/lock');
    assert.equal(res.json.unlocked, false);
    assert.match(res.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await me.get('/api/state')).status, 401);
  } finally {
    await api.close();
  }
});

test('wrong passwords are throttled after five tries', async () => {
  const { api } = await withPassword();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await api.post('/api/unlock', { password: `wrong guess ${i}` })).status, 422);
    const blocked = await api.post('/api/unlock', { password: PASSWORD });
    assert.equal(blocked.status, 429, 'even the right password waits');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.ok((await api.get('/api/lock')).json.retryAfter > 0);
  } finally {
    await api.close();
  }
});

test('changing the password needs the current one and signs out other browsers', async () => {
  const { api, cookie } = await withPassword();
  try {
    const other = cookieOf(await api.post('/api/unlock', { password: PASSWORD }));
    const me = as(api, cookie);

    const weak = await me.put('/api/password', { current: PASSWORD, password: 'password' });
    assert.equal(weak.status, 422);
    assert.ok(weak.json.error.fields.password);
    const wrong = await me.put('/api/password', { current: 'not the current one', password: 'a brand new phrase' });
    assert.equal(wrong.status, 422);
    assert.ok(wrong.json.error.fields.current);

    const ok = await me.put('/api/password', { current: PASSWORD, password: 'a brand new phrase' });
    assert.equal(ok.status, 200);
    assert.equal((await as(api, other).get('/api/state')).status, 401, 'other browser signed out');
    assert.equal((await as(api, cookieOf(ok)).get('/api/state')).status, 200);
    assert.equal((await api.post('/api/unlock', { password: PASSWORD })).status, 422, 'old password gone');
  } finally {
    await api.close();
  }
});

test('the idle time can be changed, and only to an allowed value', async () => {
  const { api, cookie } = await withPassword();
  try {
    const me = as(api, cookie);
    assert.equal((await me.patch('/api/lock', { idleMinutes: 60 })).json.idleMinutes, 60);
    assert.equal((await me.patch('/api/lock', { idleMinutes: 7 })).status, 422);
    assert.equal((await api.patch('/api/lock', { idleMinutes: 5 })).status, 401);
  } finally {
    await api.close();
  }
});

test('turning the password off needs the current one', async () => {
  const { api, cookie } = await withPassword();
  try {
    const me = as(api, cookie);
    assert.equal((await me.post('/api/password/remove', { current: 'not the current one' })).status, 422);
    const off = await me.post('/api/password/remove', { current: PASSWORD });
    assert.equal(off.status, 200);
    assert.equal(off.json.enabled, false);
    assert.equal((await api.get('/api/state')).status, 200, 'open again');
    assert.equal((await api.post('/api/password/remove', { current: PASSWORD })).status, 422, 'nothing to turn off');
  } finally {
    await api.close();
  }
});

test('sessions end after the idle time and after 12 hours', async () => {
  const { makeGuard } = await import('../../server/lock.js');
  let clock = 0;
  const ledger = { lock: { status: () => ({ enabled: true, idleMinutes: 5 }), verify: async () => false } };
  const guard = makeGuard(ledger, { now: () => clock });
  const headers = {};
  const res = { setHeader: (k, v) => (headers[k] = v) };
  guard.open({ headers: {} }, res);
  const req = { headers: { cookie: headers['Set-Cookie'].split(';')[0] } };

  clock = 4 * 60 * 1000;
  assert.equal(guard.unlocked(req, { touch: true }), true);
  clock += 4 * 60 * 1000;
  assert.equal(guard.unlocked(req), true, 'activity kept it alive');
  clock += 5 * 60 * 1000 + 1;
  assert.equal(guard.unlocked(req), false, 'idle too long');

  guard.open({ headers: {} }, res);
  const req2 = { headers: { cookie: headers['Set-Cookie'].split(';')[0] } };
  for (let i = 0; i <= 12 * 15; i++) {
    clock += 4 * 60 * 1000;
    guard.unlocked(req2, { touch: true });
  }
  assert.equal(guard.unlocked(req2), false, 'ended after 12 hours of use');
});

test('a slow wait grows after each wrong try past five, up to 15 minutes', async () => {
  const { makeGuard } = await import('../../server/lock.js');
  let clock = 0;
  const ledger = { lock: { status: () => ({ enabled: true, idleMinutes: 15 }), verify: async (p) => p === 'right one' } };
  const guard = makeGuard(ledger, { now: () => clock });
  for (let i = 0; i < 5; i++) assert.equal(await guard.check('nope'), 'wrong');
  assert.equal(guard.retryAfter(), 30);
  assert.equal(await guard.check('right one'), 'wait');
  clock += 30 * 1000;
  assert.equal(await guard.check('nope'), 'wrong');
  assert.equal(guard.retryAfter(), 60);
  for (let i = 0; i < 10; i++) {
    clock += 60 * 60 * 1000;
    await guard.check('nope');
  }
  assert.equal(guard.retryAfter(), 15 * 60);
  clock += 15 * 60 * 1000;
  assert.equal(await guard.check('right one'), 'ok');
  assert.equal(guard.retryAfter(), 0);
});

test('first-launch setup can turn on the password and keep this browser unlocked', async () => {
  const api = await startApi();
  try {
    assert.equal((await api.get('/api/state')).json.lock.enabled, false, 'shown before setup');
    const res = await api.post('/api/setup', { currency: 'USD', opening: '100', password: PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.json.lock.enabled, true);
    const cookie = cookieOf(res);
    assert.match(cookie, /^monee_session=/);
    assert.equal((await as(api, cookie).get('/api/state')).status, 200);
    assert.equal((await api.get('/api/state')).status, 401, 'other browsers locked');
    assert.equal((await api.post('/api/unlock', { password: PASSWORD })).status, 200);
  } finally {
    await api.close();
  }
});

test('a weak setup password is refused and nothing is set up', async () => {
  const api = await startApi();
  try {
    for (const password of ['short', 'password123', 42]) {
      const res = await api.post('/api/setup', { currency: 'USD', opening: '100', password });
      assert.equal(res.status, 422, String(password));
      assert.ok(res.json.error.fields.password);
    }
    const state = (await api.get('/api/state')).json;
    assert.equal(state.ready, false);
    assert.equal(state.lock.enabled, false);
    assert.equal((await api.post('/api/setup', { currency: 'USD', opening: '100' })).status, 200, 'skipping works');
  } finally {
    await api.close();
  }
});

test('setup after delete-all cannot replace an existing password', async () => {
  const { api, cookie } = await withPassword();
  try {
    const me = as(api, cookie);
    assert.equal((await me.post('/api/delete-all', { confirm: 'DELETE' })).status, 200);
    const res = await me.post('/api/setup', { currency: 'USD', opening: '1', password: 'a sneaky new phrase' });
    assert.equal(res.status, 422);
    assert.ok(res.json.error.fields.password);
    assert.equal((await api.post('/api/unlock', { password: PASSWORD })).status, 200, 'old password still works');
    assert.equal((await me.post('/api/setup', { currency: 'USD', opening: '1' })).status, 200);
  } finally {
    await api.close();
  }
});

test('downloads, restore and delete-all need the password from the last 5 minutes', async () => {
  let clock = Date.now();
  const api = await startApi({ now: () => clock });
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    const backupJson = (await api.get('/api/backup')).text;
    const me = as(api, cookieOf(await api.put('/api/password', { password: PASSWORD })));

    // setting or entering the password counts as confirming it
    assert.equal((await me.get('/api/backup')).status, 200);

    clock += 5 * 60 * 1000 + 1;
    assert.equal((await me.get('/api/state')).status, 200, 'still unlocked');
    for (const [method, path, body] of [
      ['GET', '/api/backup'],
      ['GET', '/api/export.csv'],
      ['POST', '/api/restore', { json: backupJson }],
      ['POST', '/api/copies/restore', { day: '2026-02-01' }],
      ['POST', '/api/delete-all', { confirm: 'DELETE' }],
    ]) {
      const res = await api.request(method, path, body, { Cookie: me.cookie });
      assert.equal(res.status, 403, path);
      assert.equal(res.json.error.reauth, true, path);
    }

    const wrong = await me.post('/api/lock/confirm', { password: 'not the password' });
    assert.equal(wrong.status, 422);
    assert.ok(wrong.json.error.fields.password);
    assert.equal((await me.get('/api/backup')).status, 403, 'a wrong password confirms nothing');
    assert.equal((await api.post('/api/lock/confirm', { password: PASSWORD })).status, 401, 'needs a session');

    assert.equal((await me.post('/api/lock/confirm', { password: PASSWORD })).status, 200);
    assert.equal((await me.get('/api/backup')).status, 200);
    assert.equal((await me.get('/api/export.csv')).status, 200);
    assert.equal((await me.post('/api/restore', { json: backupJson })).status, 200);
    assert.equal((await me.post('/api/delete-all', { confirm: 'DELETE' })).status, 200);
  } finally {
    await api.close();
  }
});

test('without a password, whole-ledger actions need no confirming', async () => {
  const api = await startApi();
  try {
    await api.post('/api/setup', { currency: 'USD', opening: '100' });
    assert.equal((await api.get('/api/backup')).status, 200);
    assert.equal((await api.post('/api/lock/confirm', {})).json.confirmed, true);
  } finally {
    await api.close();
  }
});
