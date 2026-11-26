#!/usr/bin/env node
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { openLedger, InputError } from './ledger.js';
import { render, renderPlaceholder, formatMoney, formatSignedMoney, formatAbsMoney } from './view.js';

const base =
  process.platform === 'win32'
    ? (process.env.LOCALAPPDATA ?? homedir())
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : (process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'));
const dir = process.env.MONEE_DATA_DIR || join(base, 'Monee');
const ledger = openLedger(dir);
const logo = readFileSync(new URL('./assets/logo.png', import.meta.url));

const MAX_FORM_BYTES = 8192;
const MAX_FLASH_ENTRIES = 64;
const FLASH_TTL_MS = 10 * 60 * 1000;
const flashStore = new Map();

function pruneFlashes(now = Date.now()) {
  for (const [token, item] of flashStore) {
    if (item.expiresAt <= now) flashStore.delete(token);
  }
}

function createFlash(record) {
  const now = Date.now();
  pruneFlashes(now);
  while (flashStore.size >= MAX_FLASH_ENTRIES) {
    const oldest = flashStore.keys().next().value;
    if (oldest === undefined) break;
    flashStore.delete(oldest);
  }
  const token = randomBytes(12).toString('hex');
  flashStore.set(token, { ...record, expiresAt: now + FLASH_TTL_MS });
  return token;
}

function consumeFlash(token) {
  if (!token || typeof token !== 'string') return null;
  const item = flashStore.get(token);
  if (!item) return null;
  flashStore.delete(token);
  if (item.expiresAt <= Date.now()) return null;
  const { expiresAt: _expiresAt, ...record } = item;
  return record;
}

async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  const host = `127.0.0.1:${server.address().port}`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );

  function sendText(code, text) {
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text);
  }

  function sendHtml(code, html) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }

  function redirect(location) {
    res.writeHead(303, { Location: location });
    res.end();
  }

  if (req.headers.host !== host) return sendText(403, 'Local requests only.');

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, `http://${host}`);
  } catch {
    return sendText(400, 'Invalid request URL.');
  }

  const { pathname, searchParams } = parsedUrl;

  if (pathname === '/assets/logo.png') {
    if (req.method !== 'GET') return sendText(405, 'Method not allowed');
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': logo.length });
    return res.end(logo);
  }

  if (pathname === '/upcoming' || pathname === '/settings') {
    if (req.method !== 'GET') return sendText(405, 'Method not allowed');
    try {
      const state = ledger.state();
      if (!state.account) return redirect('/');
      const page =
        pathname === '/upcoming'
          ? {
              route: '/upcoming',
              heading: 'Upcoming',
              sectionLabel: '02 / Recurring',
              description:
                'Recurring income and subscriptions are coming soon. Expected items stay separate from your daily tape until confirmed.',
            }
          : {
              route: '/settings',
              heading: 'Settings',
              sectionLabel: '03 / Preferences',
              description:
                'Display preferences, starting balance adjustments, JSON backup/restore, and CSV export are coming soon.',
            };
      return sendHtml(200, renderPlaceholder(page));
    } catch (e) {
      console.error(e.message);
      return sendText(500, 'Could not access ledger.');
    }
  }

  if (pathname !== '/') return sendText(404, 'Not found');

  try {
    if (req.method === 'GET') {
      const flash = consumeFlash(searchParams.get('flash'));
      const editParam = searchParams.get('edit');
      const editId = editParam && /^\d+$/.test(editParam) ? Number(editParam) : null;
      return sendHtml(200, render(ledger.state(), { flash, editId }));
    }

    if (req.method === 'POST') {
      if (req.headers.origin !== `http://${host}`) return sendText(403, 'Invalid origin');
      const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
      if (contentType !== 'application/x-www-form-urlencoded') {
        return sendText(415, 'Expected a form');
      }
      const rawBody = await readBody(req, MAX_FORM_BYTES);
      if (rawBody === null) return sendText(413, 'Form too large');
      const params = new URLSearchParams(rawBody.toString('utf8'));
      const formValues = Object.fromEntries(params);

      try {
        const result = ledger.save(params);
        let flashRecord;
        if (result.action === 'setup') {
          flashRecord = {
            kind: 'setup',
            message: `Ledger opened in ${result.currency}. Starting balance: ${formatMoney(result.opening, result.currency)}.`,
          };
        } else if (result.action === 'added') {
          flashRecord = {
            kind: 'added',
            message: `Recorded ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency)}). Current balance: ${formatMoney(result.balance, result.currency)}.`,
          };
        } else if (result.action === 'updated') {
          flashRecord = {
            kind: 'updated',
            message: `Updated ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency)}). Current balance: ${formatMoney(result.balance, result.currency)}.`,
          };
        } else if (result.action === 'deleted') {
          flashRecord = {
            kind: 'deleted',
            message: `Deleted ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency)}). Current balance: ${formatMoney(result.balance, result.currency)}.`,
            undoId: result.entry.id,
            undoLabel: `Undo deleting ${result.entry.category} on ${result.entry.day}, ${result.kind} ${formatAbsMoney(result.entry.amount, result.currency)}`,
          };
        } else if (result.action === 'restored') {
          flashRecord = {
            kind: 'restored',
            message: `Restored ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency)}). Current balance: ${formatMoney(result.balance, result.currency)}.`,
          };
        }
        const token = createFlash(flashRecord);
        return redirect(`/?flash=${token}`);
      } catch (e) {
        if (!(e instanceof InputError)) throw e;
        const editId =
          formValues.action === 'entry' && formValues.id && /^\d+$/.test(formValues.id)
            ? Number(formValues.id)
            : null;
        return sendHtml(
          400,
          render(ledger.state(), {
            error: e.message,
            fieldErrors: e.fields,
            formValues,
            editId,
          }),
        );
      }
    }

    return sendText(405, 'Method not allowed');
  } catch (e) {
    console.error(e.message);
    return sendText(500, 'Could not access ledger.');
  }
});

server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Monee: ${url}\nLedger: ${join(dir, 'ledger.db')}\nPress Ctrl+C to stop.`);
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
