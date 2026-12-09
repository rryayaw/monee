import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllowedOrigins } from '../server/origins.js';
import { checkNewPassword } from '../ledger/lock.js';
import { qrMatrix, qrTerminal } from './qr.js';

// Using monee on your phone over Tailscale. Shared by `monee phone` and
// Settings → Security → Phone access.
//
// Turning it on:
// 1. Finds Tailscale on this computer and reads its private name
//    (my-mac.tail1234.ts.net). An app password must already be set.
// 2. Saves phone.json in the data folder, so monee always uses the same port
//    and accepts that name.
// 3. On macOS, starts monee in the background now and whenever you log in.
// 4. Runs `tailscale serve`, which gives the name HTTPS and forwards it to
//    monee on 127.0.0.1. Only your own Tailscale devices can reach it.
// Turning it off undoes all of it.

export const PHONE_PORT = 4517;
export const LAUNCH_LABEL = 'io.github.rryayaw.monee';
const CONFIG = 'phone.json';

const TAILSCALE_PATHS = [
  'tailscale',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/opt/homebrew/bin/tailscale',
  '/usr/local/bin/tailscale',
];

// The saved phone setup, or null when phone access is off.
export function readPhoneConfig(dir) {
  let text;
  try {
    text = readFileSync(join(dir, CONFIG), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const broken = () => new Error(`${join(dir, CONFIG)} is damaged. Run "monee phone off", then "monee phone".`);
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    throw broken();
  }
  const port = saved?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw broken();
  let origins;
  try {
    origins = parseAllowedOrigins(saved.origin);
  } catch {
    throw broken();
  }
  if (origins.length !== 1 || !origins[0].origin.startsWith('https:')) throw broken();
  return { origin: origins[0].origin, host: origins[0].host, port };
}

export function launchAgentPlist({ node, cli, dataDir, logFile }) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const str = (s) => `<string>${esc(s)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${str(LAUNCH_LABEL)}
  <key>ProgramArguments</key>
  <array>${str(node)}${str(cli)}${str('--no-browser')}</array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>MONEE_DATA_DIR</key>${str(dataDir)}
    <key>MONEE_BACKGROUND</key>${str('1')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key>${str(logFile)}
  <key>StandardErrorPath</key>${str(logFile)}
</dict>
</plist>
`;
}

// Reads `tailscale status --json`. Returns { name } or { state, problem } in plain words.
export function tailscaleName(run, bin) {
  const r = run(bin, ['status', '--json']);
  let status;
  try {
    status = JSON.parse(r.stdout);
  } catch {
    return { state: 'signed-out', problem: 'Tailscale isn’t running. Open the Tailscale app and sign in.' };
  }
  if (status.BackendState !== 'Running') {
    return { state: 'signed-out', problem: 'Tailscale isn’t connected. Open the Tailscale app and sign in.' };
  }
  const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) {
    return {
      state: 'no-name',
      problem: 'Tailscale didn’t give this computer a name. Turn on MagicDNS on the DNS page of the Tailscale admin console.',
    };
  }
  return { state: 'ready', name };
}

function defaultRun(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// The link Tailscale prints to turn on HTTPS. Only its own login site is
// trusted, since the page shows it as a link.
export function findApproveLink(text) {
  return String(text).match(/https:\/\/login\.tailscale\.com\/[A-Za-z0-9/?=&._~%-]+/)?.[0] ?? null;
}

// `tailscale serve --bg`. The first time on a network, Tailscale prints a
// link to turn on HTTPS and waits; that link is passed back instead of waiting.
function defaultServe(bin, args) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return resolve({ status: null, out });
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve({ status: null, out });
    }, 20000);
    const onData = (chunk) => {
      out += chunk;
      const link = findApproveLink(out);
      if (link) {
        clearTimeout(timer);
        child.kill();
        resolve({ status: null, out, approve: link });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', () => resolve({ status: null, out }));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code, out });
    });
  });
}

async function waitForMonee(port, ms = 10000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/lock`);
      if (res.ok && 'enabled' in (await res.json())) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// Everything that touches the system comes in through the options, so tests can stand in for it.
export function makePhone({
  dir,
  env = process.env,
  platform = process.platform,
  home,
  node = process.execPath,
  cli,
  uid = process.getuid?.(),
  run = defaultRun,
  serve = defaultServe,
  waitForServer = waitForMonee,
}) {
  const mac = platform === 'darwin';
  // This process is the background copy that launchd started.
  const background = env.MONEE_BACKGROUND === '1';
  const plistPath = join(home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`);
  const logFile = join(home, 'Library', 'Logs', 'monee.log');
  const domain = `gui/${uid}`;
  // A damaged phone.json keeps phone access off; `monee phone off` clears it.
  let saved = null;
  let damaged = null;
  try {
    saved = readPhoneConfig(dir);
  } catch (err) {
    damaged = err;
  }

  const findTailscale = () => {
    if (env.MONEE_TAILSCALE) return env.MONEE_TAILSCALE;
    return TAILSCALE_PATHS.find((bin) => run(bin, ['version']).status === 0) ?? null;
  };
  // An npx copy lives in a cache that can be cleared, so it can't start at login.
  const temporaryCopy = mac && /[\\/]_npx[\\/]/.test(cli ?? '');

  return {
    damaged,
    config: () => saved,
    origins: () => (saved ? [{ origin: saved.origin, host: saved.host }] : []),

    // What Settings shows. `tailscale` is 'missing', 'signed-out', 'no-name' or 'ready'.
    status() {
      const bin = findTailscale();
      const ts = bin ? tailscaleName(run, bin) : { state: 'missing' };
      return {
        on: Boolean(saved),
        url: saved?.origin ?? null,
        qr: saved ? qrMatrix(saved.origin).map((row) => row.map(Number).join('')) : null,
        tailscale: ts.state,
        name: ts.name ?? null,
        problem: ts.problem ?? null,
        installProblem: temporaryCopy
          ? 'monee is running from npx, so it can’t start in the background. Install it with: npm install -g @rryayaw/monee'
          : null,
        background: mac,
      };
    },

    // Returns { url, local } when done, { approve } when Tailscale needs HTTPS
    // turned on first, or { problem } in plain words. The caller makes sure an
    // app password is set.
    async turnOn() {
      const bin = findTailscale();
      if (!bin) return { problem: 'Install Tailscale on this computer and your phone, and sign in on both.' };
      const ts = tailscaleName(run, bin);
      if (ts.problem) return { problem: ts.problem };
      if (temporaryCopy) return { problem: this.status().installProblem };

      const origin = `https://${ts.name}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, CONFIG), `${JSON.stringify({ origin, port: PHONE_PORT }, null, 2)}\n`, { mode: 0o600 });
      saved = readPhoneConfig(dir);

      if (mac) {
        mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true });
        mkdirSync(join(home, 'Library', 'Logs'), { recursive: true });
        writeFileSync(plistPath, launchAgentPlist({ node, cli, dataDir: dir, logFile }));
        // The background copy already reads the new name; anything else
        // (re)starts it with the new settings.
        if (!background) {
          run('launchctl', ['bootout', `${domain}/${LAUNCH_LABEL}`]);
          const loaded = run('launchctl', ['bootstrap', domain, plistPath]);
          if (loaded.status !== 0 || !(await waitForServer(PHONE_PORT))) {
            return { problem: `Couldn’t start monee in the background. See ${logFile}.` };
          }
        }
      }

      const served = await serve(bin, ['serve', '--bg', `http://127.0.0.1:${PHONE_PORT}`]);
      if (served.approve) return { approve: served.approve };
      if (served.status !== 0) {
        const said = served.out.trim().split('\n').pop();
        return { problem: `Tailscale couldn’t share monee${said ? `: ${said}` : '.'}` };
      }
      return { url: origin, local: `http://127.0.0.1:${PHONE_PORT}` };
    },

    turnOff() {
      const bin = findTailscale();
      if (bin && (saved || damaged)) run(bin, ['serve', '--https=443', 'off']);
      rmSync(join(dir, CONFIG), { force: true });
      saved = null;
      damaged = null;
      if (mac) {
        rmSync(plistPath, { force: true });
        // The background copy can't stop itself mid-request; it won't start again at login.
        if (!background) run('launchctl', ['bootout', `${domain}/${LAUNCH_LABEL}`]);
      }
    },
  };
}

// Asks for a line of text without showing it.
export function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    if (!input.isTTY) return reject(new Error('Not a terminal.'));
    output.write(question);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    let text = '';
    const finish = () => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
    };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          finish();
          return resolve(text);
        }
        if (ch === '\u0003' || ch === '\u0004') {
          finish();
          return reject(new Error('Cancelled.'));
        }
        if (ch === '\u007f' || ch === '\b') text = [...text].slice(0, -1).join('');
        else if (ch >= ' ') text += ch;
      }
    }
    input.on('data', onData);
  });
}

async function ensurePassword(ledger, ask, say) {
  if (ledger.lock.status().enabled) {
    say('✓ App password is on');
    return true;
  }
  say('Phone access needs an app password, so only you can open monee.');
  say('Use at least 8 characters. A few words together is easy to remember.\n');
  for (let tries = 0; tries < 3; tries++) {
    let password;
    let again;
    try {
      password = await ask('Choose a password: ');
      try {
        checkNewPassword(password);
      } catch (err) {
        say(err.message);
        continue;
      }
      again = await ask('Type it again: ');
    } catch {
      say('\nSet an app password in monee’s Settings → Security, then run "monee phone" again.');
      return false;
    }
    if (again !== password) {
      say('The two passwords don’t match.');
      continue;
    }
    await ledger.lock.setPassword(password);
    say('✓ App password is on');
    return true;
  }
  return false;
}

// Runs `monee phone [off]`. Returns the exit code.
export async function runPhone(args, { ledger, phone, ask = askHidden, print = (text) => console.log(text) }) {
  const say = print;
  if (args[0] === 'off') {
    phone.turnOff();
    say('Phone access is off. monee is back to this computer only.');
    return 0;
  }
  if (args.length) {
    say('Usage: monee phone       set up monee on your phone\n       monee phone off   turn phone access off');
    return 1;
  }

  const status = phone.status();
  if (status.tailscale === 'missing') {
    say('monee reaches your phone through Tailscale, a free private network between your own devices.\n');
    say('1. Install Tailscale on this computer: https://tailscale.com/download');
    say('2. Install it on your phone from the App Store or Google Play.');
    say('3. Sign in on both with the same account.');
    say('4. Run "monee phone" again.');
    return 1;
  }
  if (status.problem) {
    say(`${status.problem} Then run "monee phone" again.`);
    return 1;
  }
  say(`✓ Tailscale is connected (${status.name})`);
  if (status.installProblem) {
    say(status.installProblem);
    return 1;
  }

  if (!(await ensurePassword(ledger, ask, say))) return 1;

  const result = await phone.turnOn();
  if (result.approve) {
    say('\nTailscale needs HTTPS turned on for your devices (once). Open this link and allow it:');
    say(`  ${result.approve}`);
    say('Then run "monee phone" again.');
    return 1;
  }
  if (result.problem) {
    say(result.problem);
    return 1;
  }
  if (status.background) say('✓ monee runs in the background and starts when you log in');
  say(`✓ Shared with your Tailscale devices only, at ${result.url}`);

  say(`\nScan this with your phone’s camera:\n\n${qrTerminal(result.url)}\n`);
  say(`Or open ${result.url} on your phone. Then add it to your Home Screen:`);
  say('  iPhone: Share → Add to Home Screen    Android: ⋮ → Install app');
  if (status.background) say('\nYour computer has to be awake for your phone to reach it.');
  else say(`\nKeep monee running here (just run "monee"; it now uses port ${PHONE_PORT}).`);
  say('To turn this off: monee phone off, or Settings → Security → Phone access.');
  return 0;
}
