import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tempLedger, tempDir } from '../helpers.js';
import { makePhone, runPhone, readPhoneConfig, launchAgentPlist, tailscaleName, PHONE_PORT, LAUNCH_LABEL } from '../../cli/phone.js';

const NAME = 'my-mac.tail1234.ts.net';
const status = (over = {}) =>
  JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${NAME}.` }, ...over });

// A stand-in for tailscale and launchctl that records what was run.
function fakeSystem({ installed = true, statusJson = status(), serveStatus = 0, bootstrapStatus = 0, approve } = {}) {
  const calls = [];
  const serve = async (bin, args) => {
    calls.push([bin, ...args].join(' '));
    return approve ? { status: null, out: '', approve } : { status: serveStatus, out: serveStatus ? 'oops\n' : '' };
  };
  const run = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'launchctl') return { status: args[0] === 'bootstrap' ? bootstrapStatus : 0, stdout: '' };
    if (!installed) return { status: null, stdout: '' };
    if (args[0] === 'version') return { status: 0, stdout: '1.80.0' };
    if (args[0] === 'status') return { status: 0, stdout: statusJson };
    if (args[0] === 'serve') return { status: serveStatus, stdout: '' };
    return { status: 1, stdout: '' };
  };
  return { run, serve, calls };
}

function setup(t, system, { platform = 'darwin', answers = [], cli = '/usr/local/lib/node_modules/@rryayaw/monee/cli.js', env = {} } = {}) {
  const led = tempLedger();
  const home = tempDir();
  t.after(() => {
    led.cleanup();
    home.cleanup();
  });
  const out = [];
  const queue = [...answers];
  const phone = makePhone({
    dir: led.dir,
    env,
    platform,
    home: home.dir,
    node: '/usr/local/bin/node',
    cli,
    uid: 501,
    run: system.run,
    serve: system.serve,
    waitForServer: async () => true,
  });
  const deps = {
    ledger: led.ledger,
    phone,
    ask: async () => {
      if (!queue.length) throw new Error('No more answers.');
      return queue.shift();
    },
    print: (text) => out.push(text),
  };
  return { ...led, home: home.dir, out, phone, text: () => out.join('\n'), deps };
}

test('without Tailscale it explains how to get it and changes nothing', async (t) => {
  const sys = fakeSystem({ installed: false });
  const s = setup(t, sys);
  assert.equal(await runPhone([], s.deps), 1);
  assert.match(s.text(), /Install Tailscale/);
  assert.equal(readPhoneConfig(s.dir), null);
  assert.ok(!sys.calls.some((c) => c.startsWith('launchctl')));
});

test('Tailscale signed out or without a name is reported plainly', async (t) => {
  for (const [json, pattern] of [
    [status({ BackendState: 'NeedsLogin' }), /isn’t connected/],
    ['', /isn’t running/],
    [status({ Self: { DNSName: '' } }), /MagicDNS/],
  ]) {
    const s = setup(t, fakeSystem({ statusJson: json }));
    assert.equal(await runPhone([], s.deps), 1);
    assert.match(s.text(), pattern);
    assert.equal(readPhoneConfig(s.dir), null);
  }
});

test('sets everything up when a password is already on', async (t) => {
  const sys = fakeSystem();
  const s = setup(t, sys);
  await s.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], s.deps), 0);

  assert.deepEqual(readPhoneConfig(s.dir), { origin: `https://${NAME}`, host: NAME, port: PHONE_PORT });
  assert.deepEqual(s.phone.origins(), [{ origin: `https://${NAME}`, host: NAME }]);
  assert.equal(statSync(join(s.dir, 'phone.json')).mode & 0o777, 0o600);

  const plist = readFileSync(join(s.home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`), 'utf8');
  assert.match(plist, /<string>\/usr\/local\/lib\/node_modules\/@rryayaw\/monee\/cli\.js<\/string>/);
  assert.match(plist, /<string>--no-browser<\/string>/);
  assert.ok(plist.includes(`<string>${s.dir}</string>`));

  assert.ok(sys.calls.includes(`launchctl bootstrap gui/501 ${join(s.home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`)}`));
  // Served to the tailnet only (serve, never funnel), forwarding to 127.0.0.1.
  assert.ok(sys.calls.includes(`tailscale serve --bg http://127.0.0.1:${PHONE_PORT}`));
  assert.ok(!sys.calls.some((c) => c.includes('funnel')));
  assert.match(s.text(), new RegExp(`https://${NAME.replace(/\./g, '\\.')}`));
  assert.match(s.text(), /Scan this/);
});

test('asks for a password when none is set, and refuses weak or mismatched ones', async (t) => {
  const s = setup(t, fakeSystem(), { answers: ['password', 'two words here', 'two words there', 'two words here', 'two words here'] });
  assert.equal(await runPhone([], s.deps), 0);
  assert.match(s.text(), /too easy to guess/);
  assert.match(s.text(), /don’t match/);
  assert.equal(s.ledger.lock.status().enabled, true);
  assert.equal(await s.ledger.lock.verify('two words here'), true);
});

test('stops without a password when none can be asked for', async (t) => {
  const s = setup(t, fakeSystem(), { answers: [] });
  assert.equal(await runPhone([], s.deps), 1);
  assert.match(s.text(), /Settings → Security/);
  assert.equal(readPhoneConfig(s.dir), null);
});

test('reports a failed tailscale serve or background start', async (t) => {
  const a = setup(t, fakeSystem({ serveStatus: 1 }));
  await a.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], a.deps), 1);
  assert.match(a.text(), /couldn’t share monee: oops/);

  const b = setup(t, fakeSystem({ bootstrapStatus: 5 }));
  await b.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], b.deps), 1);
  assert.match(b.text(), /Couldn’t start monee in the background/);
});

test('an npx copy is asked to install first, since it can vanish', async (t) => {
  const s = setup(t, fakeSystem(), { cli: '/Users/me/.npm/_npx/abc123/node_modules/@rryayaw/monee/cli.js' });
  await s.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], s.deps), 1);
  assert.match(s.text(), /npm install -g @rryayaw\/monee/);
});

test('off undoes the setup', async (t) => {
  const sys = fakeSystem();
  const s = setup(t, sys);
  await s.ledger.lock.setPassword('correct horse battery');
  await runPhone([], s.deps);
  assert.equal(await runPhone(['off'], s.deps), 0);
  assert.equal(readPhoneConfig(s.dir), null);
  assert.ok(!existsSync(join(s.home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`)));
  assert.ok(sys.calls.includes('tailscale serve --https=443 off'));
  assert.ok(sys.calls.includes(`launchctl bootout gui/501/${LAUNCH_LABEL}`));
});

test('other platforms skip the background service', async (t) => {
  const sys = fakeSystem();
  const s = setup(t, sys, { platform: 'linux' });
  await s.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], s.deps), 0);
  assert.ok(!sys.calls.some((c) => c.startsWith('launchctl')));
  assert.match(s.text(), /Keep monee running/);
});

test('unknown arguments print usage', async (t) => {
  const s = setup(t, fakeSystem());
  assert.equal(await runPhone(['on'], s.deps), 1);
  assert.match(s.text(), /Usage/);
});

test('a damaged phone.json is refused, not trusted', (t) => {
  const d = tempDir();
  t.after(d.cleanup);
  mkdirSync(d.dir, { recursive: true });
  for (const bad of ['{', '{"origin":"http://x.ts.net","port":4517}', '{"origin":"https://x.ts.net/path","port":4517}', '{"origin":"https://x.ts.net","port":0}']) {
    writeFileSync(join(d.dir, 'phone.json'), bad);
    assert.throws(() => readPhoneConfig(d.dir), /damaged/);
  }
});

test('tailscale names are checked before use', () => {
  const run = (json) => () => ({ status: 0, stdout: json });
  assert.deepEqual(tailscaleName(run(status()), 'tailscale'), { state: 'ready', name: NAME });
  assert.ok(tailscaleName(run(status({ Self: { DNSName: 'evil.com/<x>' } })), 'tailscale').problem);
});

test('the launch agent plist escapes paths', () => {
  const plist = launchAgentPlist({ node: '/n', cli: '/a&b/<c>.js', dataDir: '/d', logFile: '/l' });
  assert.match(plist, /\/a&amp;b\/&lt;c&gt;\.js/);
});

test('the first time, Tailscale’s link to turn on HTTPS is passed on', async (t) => {
  const s = setup(t, fakeSystem({ approve: 'https://login.tailscale.com/f/serve?node=abc' }));
  await s.ledger.lock.setPassword('correct horse battery');
  assert.equal(await runPhone([], s.deps), 1);
  assert.match(s.text(), /https:\/\/login\.tailscale\.com\/f\/serve\?node=abc/);
});

test('the background copy doesn’t restart itself', async (t) => {
  const sys = fakeSystem();
  const s = setup(t, sys, { env: { MONEE_BACKGROUND: '1' } });
  assert.deepEqual(await s.phone.turnOn(), { url: `https://${NAME}`, local: `http://127.0.0.1:${PHONE_PORT}` });
  assert.ok(!sys.calls.some((c) => c.startsWith('launchctl')));
  s.phone.turnOff();
  assert.ok(!sys.calls.some((c) => c.startsWith('launchctl')));
  assert.ok(!existsSync(join(s.home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`)));
});

test('status gives Settings what it needs, with the QR code once on', async (t) => {
  const s = setup(t, fakeSystem());
  assert.deepEqual(
    { ...s.phone.status(), qr: undefined },
    { on: false, url: null, qr: undefined, tailscale: 'ready', name: NAME, problem: null, installProblem: null, background: true },
  );
  await s.phone.turnOn();
  const on = s.phone.status();
  assert.equal(on.on, true);
  assert.equal(on.qr.length, 29);
  assert.match(on.qr[0], /^[01]+$/);
  assert.equal(setup(t, fakeSystem({ installed: false })).phone.status().tailscale, 'missing');
});

test('a damaged phone.json can still be turned off', (t) => {
  const s = setup(t, fakeSystem());
  writeFileSync(join(s.dir, 'phone.json'), '{');
  const phone = makePhone({ dir: s.dir, env: {}, platform: 'linux', home: s.home, run: fakeSystem().run });
  assert.match(phone.damaged.message, /damaged/);
  phone.turnOff();
  assert.equal(readPhoneConfig(s.dir), null);
});
