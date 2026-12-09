#!/usr/bin/env node
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { openLedger } from './ledger.js';
import { createHandler } from './server/router.js';
import { parseAllowedOrigins } from './server/origins.js';

const base =
  process.platform === 'win32'
    ? (process.env.LOCALAPPDATA ?? homedir())
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : (process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'));
const dir = process.env.MONEE_DATA_DIR || join(base, 'Monee');
const ledger = openLedger(dir);

// Forgot the app password? Anyone who can run this already has the ledger file,
// so turning the password off here gives nothing away.
if (process.argv.includes('--reset-password')) {
  const { enabled } = ledger.lock.status();
  ledger.lock.remove();
  ledger.close();
  console.log(enabled ? 'The app password is off. Run monee to open your ledger and set a new one.' : 'No app password was set.');
  process.exit(0);
}

// Optional extra addresses, e.g. a Tailscale HTTPS name for phone access.
let allowedOrigins;
try {
  allowedOrigins = parseAllowedOrigins(process.env.MONEE_ALLOWED_ORIGIN);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const server = createServer(
  createHandler({ ledger, allowedOrigins, getHost: () => `127.0.0.1:${server.address().port}` }),
);

// A random free port by default; MONEE_PORT picks a fixed one.
const port = Number(process.env.MONEE_PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('MONEE_PORT must be a port number from 0 to 65535.');
  process.exit(1);
}

server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Monee: ${url}\nLedger: ${join(dir, 'ledger.db')}`);
  for (const o of allowedOrigins) console.log(`Also allowed: ${o.origin}`);
  if (allowedOrigins.length && !ledger.lock.status().enabled) {
    console.warn('Warning: monee can be reached from other devices, but no app password is set. Set one in Settings → Security.');
  }
  console.log('Press Ctrl+C to stop.');
  if (!process.argv.includes('--no-browser')) {
    const [cmd, ...args] =
      process.platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.warn('Open the printed URL in your browser.'));
    child.unref();
  }
});
