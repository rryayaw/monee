import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllowedOrigins } from '../server/origins.js';
import { checkNewPassword } from '../ledger/lock.js';
import { qrTerminal } from './qr.js';

// `monee phone`: one command to open monee on your phone over Tailscale.
//
// 1. Finds Tailscale on this computer and reads its private name
//    (my-mac.tail1234.ts.net).
// 2. Makes sure an app password is set (asks for one if not).
// 3. Saves phone.json in the data folder, so monee always uses the same port
//    and accepts that name.
// 4. On macOS, starts monee in the background now and whenever you log in.
// 5. Runs `tailscale serve`, which gives the name HTTPS and forwards it to
//    monee on 127.0.0.1. It's only reachable by your own Tailscale devices.
// 6. Prints a QR code to scan with the phone's camera.
//
// `monee phone off` undoes all of it.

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
  return { origin: origins[0].origin, port };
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
  <dict><key>MONEE_DATA_DIR</key>${str(dataDir)}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key>${str(logFile)}
  <key>StandardErrorPath</key>${str(logFile)}
</dict>
</plist>
`;
}

// Reads `tailscale status --json`. Returns { name } or { problem } in plain words.
export function tailscaleName(run, bin) {
  const r = run(bin, ['status', '--json']);
  let status;
  try {
    status = JSON.parse(r.stdout);
  } catch {
    return { problem: 'Tailscale isn’t running. Open the Tailscale app, sign in, then run "monee phone" again.' };
  }
  if (status.BackendState !== 'Running') {
    return { problem: 'Tailscale isn’t connected. Open the Tailscale app, sign in, then run "monee phone" again.' };
  }
  const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) {
    return {
      problem:
        'Tailscale didn’t give this computer a name. Turn on MagicDNS in the Tailscale admin console (DNS page), then run "monee phone" again.',
    };
  }
  return { name };
}

function defaultRun(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

function findTailscale(run, env) {
  if (env.MONEE_TAILSCALE) return env.MONEE_TAILSCALE;
  return TAILSCALE_PATHS.find((bin) => run(bin, ['version']).status === 0) ?? null;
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

// Runs `monee phone [off]`. Returns the exit code. Everything that touches
// the system comes in through `deps`, so tests can stand in for it.
export async function runPhone(args, deps) {
  const {
    dir,
    ledger,
    env = process.env,
    platform = process.platform,
    home,
    node = process.execPath,
    cli,
    uid = process.getuid?.(),
    run = defaultRun,
    ask = askHidden,
    print = (text) => console.log(text),
    waitForServer = waitForMonee,
  } = deps;
  const say = print;
  const mac = platform === 'darwin';
  const plistPath = join(home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`);
  const domain = `gui/${uid}`;
  const tailscale = findTailscale(run, env);

  if (args[0] === 'off') {
    if (tailscale) run(tailscale, ['serve', '--https=443', 'off']);
    if (mac) {
      run('launchctl', ['bootout', `${domain}/${LAUNCH_LABEL}`]);
      rmSync(plistPath, { force: true });
    }
    rmSync(join(dir, CONFIG), { force: true });
    say('Phone access is off. monee is back to this computer only.');
    return 0;
  }
  if (args.length) {
    say('Usage: monee phone       set up monee on your phone\n       monee phone off   turn phone access off');
    return 1;
  }

  if (!tailscale) {
    say('monee reaches your phone through Tailscale, a free private network between your own devices.\n');
    say('1. Install Tailscale on this computer: https://tailscale.com/download');
    say('2. Install it on your phone from the App Store or Google Play.');
    say('3. Sign in on both with the same account.');
    say('4. Run "monee phone" again.');
    return 1;
  }
  const ts = tailscaleName(run, tailscale);
  if (ts.problem) {
    say(ts.problem);
    return 1;
  }
  say(`✓ Tailscale is connected (${ts.name})`);

  if (!(await ensurePassword(ledger, ask, say))) return 1;

  const port = PHONE_PORT;
  const origin = `https://${ts.name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, CONFIG), `${JSON.stringify({ origin, port }, null, 2)}\n`, { mode: 0o600 });

  if (mac) {
    if (/[\\/]_npx[\\/]/.test(cli)) {
      say('\nmonee needs to be installed to start with your Mac. Run:');
      say('  npm install -g @rryayaw/monee');
      say('then "monee phone" again.');
      return 1;
    }
    mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true });
    const logFile = join(home, 'Library', 'Logs', 'monee.log');
    writeFileSync(plistPath, launchAgentPlist({ node, cli, dataDir: dir, logFile }));
    run('launchctl', ['bootout', `${domain}/${LAUNCH_LABEL}`]); // restart with the new settings
    const loaded = run('launchctl', ['bootstrap', domain, plistPath]);
    if (loaded.status !== 0 || !(await waitForServer(port))) {
      say(`Couldn’t start monee in the background. See ${logFile}.`);
      return 1;
    }
    say('✓ monee runs in the background and starts when you log in');
  }

  // Tailscale may print a link here to turn on HTTPS for your network (first time only).
  const served = run(tailscale, ['serve', '--bg', `http://127.0.0.1:${port}`], { stdio: 'inherit' });
  if (served.status !== 0) {
    say('Tailscale couldn’t share monee. Follow its message above, then run "monee phone" again.');
    return 1;
  }
  say(`✓ Shared with your Tailscale devices only, at ${origin}`);

  say(`\nScan this with your phone’s camera:\n\n${qrTerminal(origin)}\n`);
  say(`Or open ${origin} on your phone. Then add it to your Home Screen:`);
  say('  iPhone: Share → Add to Home Screen    Android: ⋮ → Install app');
  if (mac) say('\nYour Mac has to be awake for your phone to reach it.');
  else say(`\nKeep monee running here (just run "monee"; it now uses port ${port}).`);
  say('To turn this off: monee phone off');
  return 0;
}
