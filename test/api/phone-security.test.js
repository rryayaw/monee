import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApi } from './helpers.js';
import { findApproveLink, tailscaleName } from '../../cli/phone.js';

// Attacks on phone access: other hosts and sites, forged "local" requests,
// guessing the password from another device, and leaking files.

const PASSWORD = 'a quiet ledger phrase';
const NAME = 'my-mac.tail1234.ts.net';
const TAILNET = `https://${NAME}`;
// What tailscale serve adds to every request it forwards.
const VIA_TAILSCALE = { 'X-Forwarded-For': '100.64.0.7', 'X-Forwarded-Proto': 'https', 'Tailscale-User-Login': 'someone@example.com' };

function phoneOn() {
  let on = true;
  const calls = [];
  return {
    calls,
    config: () => (on ? { origin: TAILNET, host: NAME, port: 4517 } : null),
    origins: () => (on ? [{ origin: TAILNET, host: NAME }] : []),
    status: () => ({ on, url: on ? TAILNET : null, qr: null, tailscale: 'ready', name: NAME }),
    async turnOn() {
      calls.push('on');
      on = true;
      return { url: TAILNET, local: 'http://127.0.0.1:4517' };
    },
    turnOff() {
      calls.push('off');
      on = false;
    },
  };
}

// Any request with any headers (fetch() won't set Host).
function send(api, { method = 'GET', path, headers = {}, body }) {
  const { port } = new URL(api.origin);
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (body !== undefined) {
      h['Content-Type'] ??= 'application/json';
      h['Content-Length'] = Buffer.byteLength(body);
    }
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: h, agent: false }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

// A request from the phone, as tailscale serve passes it on.
const fromPhone = (api, { method = 'GET', path, cookie, body, origin = TAILNET, host = NAME, extra = {} }) =>
  send(api, {
    method,
    path,
    body: body ?? (method === 'GET' ? undefined : '{}'),
    headers: { Host: host, ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...VIA_TAILSCALE, ...extra },
  });

async function setup({ now } = {}) {
  const phone = phoneOn();
  const api = await startApi({ phone, allowedOrigins: () => phone.origins(), now });
  await api.post('/api/setup', { currency: 'USD', opening: '100' });
  const set = await api.put('/api/password', { password: PASSWORD });
  const local = set.headers.get('set-cookie').split(';')[0];
  return { api, phone, local };
}

async function phoneCookie(api) {
  const res = await fromPhone(api, { method: 'POST', path: '/api/unlock', body: JSON.stringify({ password: PASSWORD }) });
  assert.equal(res.status, 200);
  return { cookie: res.headers['set-cookie'][0].split(';')[0], raw: res.headers['set-cookie'][0] };
}

test('other host names are refused even with phone access on (DNS rebinding)', async () => {
  const { api } = await setup();
  try {
    for (const host of ['evil.example', `${NAME}.evil.example`, `evil.${NAME}`, `${NAME}:443`, 'localhost:4517', '100.64.0.1']) {
      for (const path of ['/', '/api/state', '/api/lock']) {
        assert.equal((await send(api, { path, headers: { Host: host } })).status, 403, `${host}${path}`);
      }
    }
  } finally {
    await api.close();
  }
});

test('changes through the phone address need the phone’s exact origin (CSRF)', async () => {
  const { api } = await setup();
  try {
    const { cookie } = await phoneCookie(api);
    const state = (await fromPhone(api, { path: '/api/state', cookie })).json;
    const entry = JSON.stringify({ kind: 'purchase', amount: '5', title: 'Coffee', categoryId: state.categories.purchase[0].id, day: state.today });
    for (const origin of [null, 'https://evil.example', `http://${NAME}`, `${TAILNET}.evil.example`, 'null']) {
      const res = await fromPhone(api, { method: 'POST', path: '/api/entries', cookie, body: entry, origin });
      assert.equal(res.status, 403, `origin ${origin}`);
    }
    assert.equal((await fromPhone(api, { method: 'POST', path: '/api/entries', cookie, body: entry })).status, 200, 'the real phone can');
  } finally {
    await api.close();
  }
});

test('nothing from the ledger reaches the phone before the password', async () => {
  const { api } = await setup();
  try {
    for (const path of ['/api/state', '/api/phone', '/api/history', '/api/backup', '/api/export.csv', '/api/lock/ping']) {
      const res = await fromPhone(api, { path });
      assert.equal(res.status, 401, path);
      assert.doesNotMatch(res.text, /USD|100/, `${path} leaks nothing`);
    }
    const lock = await fromPhone(api, { path: '/api/lock' });
    assert.deepEqual(Object.keys(lock.json).sort(), ['enabled', 'idleMinutes', 'retryAfter', 'unlocked']);
    assert.equal(lock.json.unlocked, false);
  } finally {
    await api.close();
  }
});

test('the phone’s session cookie is Secure, HttpOnly and SameSite=Strict', async () => {
  const { api } = await setup();
  try {
    const { raw, cookie } = await phoneCookie(api);
    assert.match(raw, /; HttpOnly/);
    assert.match(raw, /; SameSite=Strict/);
    assert.match(raw, /; Secure/);
    assert.doesNotMatch(raw, new RegExp(PASSWORD));
    assert.equal((await fromPhone(api, { path: '/api/state', cookie })).status, 200);
    assert.equal((await fromPhone(api, { path: '/api/state', cookie: 'monee_session=forged' })).status, 401);
  } finally {
    await api.close();
  }
});

test('guessing from the phone is throttled, and the wait applies everywhere', async () => {
  const { api } = await setup();
  try {
    const wrong = JSON.stringify({ password: 'not the password' });
    for (let i = 0; i < 5; i++) {
      assert.equal((await fromPhone(api, { method: 'POST', path: '/api/unlock', body: wrong })).status, 422);
    }
    const blocked = await fromPhone(api, { method: 'POST', path: '/api/unlock', body: JSON.stringify({ password: PASSWORD }) });
    assert.equal(blocked.status, 429, 'even the right password waits');
    assert.ok(Number(blocked.headers['retry-after']) > 0);
    assert.equal((await api.post('/api/unlock', { password: PASSWORD })).status, 429, 'and on this computer too');
  } finally {
    await api.close();
  }
});

test('the phone can’t change phone access, even pretending to be this computer', async () => {
  const { api, phone } = await setup();
  try {
    const { cookie } = await phoneCookie(api);
    await fromPhone(api, { method: 'POST', path: '/api/lock/confirm', cookie, body: JSON.stringify({ password: PASSWORD }) });
    const { port } = new URL(api.origin);
    const local = `127.0.0.1:${port}`;
    // A device on the tailnet sending Host: 127.0.0.1 through tailscale serve,
    // with each of the headers a proxy adds.
    for (const header of Object.keys(VIA_TAILSCALE).concat('X-Forwarded-Host', 'Forwarded')) {
      for (const path of ['/api/phone', '/api/phone/off']) {
        const res = await send(api, {
          method: 'POST',
          path,
          body: '{}',
          headers: { Host: local, Origin: `http://${local}`, Cookie: cookie, [header]: 'x' },
        });
        assert.equal(res.status, 403, `${header} ${path}`);
      }
    }
    assert.deepEqual(phone.calls, []);
  } finally {
    await api.close();
  }
});

test('whole-ledger downloads from the phone need the password again', async () => {
  let clock = Date.now();
  const { api } = await setup({ now: () => clock });
  try {
    const { cookie } = await phoneCookie(api);
    clock += 6 * 60 * 1000;
    await fromPhone(api, { path: '/api/lock/ping', cookie });
    for (const [method, path] of [['GET', '/api/backup'], ['GET', '/api/export.csv'], ['POST', '/api/delete-all']]) {
      const res = await fromPhone(api, { method, path, cookie, body: method === 'POST' ? JSON.stringify({ confirm: 'DELETE' }) : undefined });
      assert.equal(res.status, 403, path);
      assert.equal(res.json.error.reauth, true);
    }
  } finally {
    await api.close();
  }
});

test('turning phone access off shuts the phone out at once', async () => {
  const { api, local } = await setup();
  try {
    const { cookie } = await phoneCookie(api);
    assert.equal((await fromPhone(api, { path: '/api/state', cookie })).status, 200);
    assert.equal((await api.request('POST', '/api/phone/off', {}, { Cookie: local })).status, 200);
    assert.equal((await fromPhone(api, { path: '/api/state', cookie })).status, 403, 'its address is refused now');
    assert.equal((await fromPhone(api, { path: '/' })).status, 403);
  } finally {
    await api.close();
  }
});

test('responses to the phone keep the security headers', async () => {
  const { api } = await setup();
  try {
    for (const path of ['/', '/api/lock']) {
      const res = await fromPhone(api, { path });
      assert.match(res.headers['content-security-policy'], /default-src 'none'/);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
    }
  } finally {
    await api.close();
  }
});

test('phone.json and the ledger can’t be downloaded', async () => {
  const { api } = await setup();
  try {
    for (const path of ['/phone.json', '/ledger.db', '/../phone.json', '/%2e%2e/phone.json', '/..%2fledger.db', '/public/../phone.json']) {
      const res = await fromPhone(api, { path });
      assert.ok(res.status === 403 || res.status === 404 || res.status === 400, `${path} → ${res.status}`);
      assert.doesNotMatch(res.text, /"origin"|SQLite/);
    }
  } finally {
    await api.close();
  }
});

test('only Tailscale’s own login site is passed on as the HTTPS link', () => {
  assert.equal(
    findApproveLink('To enable, visit:\n  https://login.tailscale.com/f/serve?node=n123ABC\n'),
    'https://login.tailscale.com/f/serve?node=n123ABC',
  );
  for (const text of [
    'visit javascript:alert(1)',
    'visit http://login.tailscale.com/f/serve',
    'visit https://login.tailscale.com.evil.example/f/serve',
    'visit https://evil.example/https://login.tailscale.com/',
    'visit https://login-tailscale.com/f/serve',
  ]) {
    const link = findApproveLink(text);
    assert.ok(link === null || link.startsWith('https://login.tailscale.com/'), text);
    if (link) assert.ok(!text.startsWith('visit https://evil'), text);
  }
  assert.equal(findApproveLink('https://login.tailscale.com/a"><script>'), 'https://login.tailscale.com/a');
});

test('a strange Tailscale name is never used as an address', () => {
  const run = (name) => () => ({ status: 0, stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: name } }) });
  for (const bad of ['evil.example/<x>', 'a b.ts.net', 'host', '"onmouseover=1".ts.net', 'a.ts.net:8080', 'user@a.ts.net', '']) {
    assert.ok(tailscaleName(run(bad), 'tailscale').problem, bad);
  }
  assert.equal(tailscaleName(run('My-Mac.Tail1234.ts.net.'), 'tailscale').name, NAME);
});
