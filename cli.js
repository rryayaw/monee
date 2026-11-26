#!/usr/bin/env node
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { openLedger, InputError, today } from './ledger.js';
import {
  render,
  renderSettings,
  renderUpcoming,
  formatMoney,
  formatSignedMoney,
  formatAbsMoney,
  formatDate,
  NUMBER_FORMAT_LABELS,
  DATE_FORMAT_LABELS,
  CADENCE_LABELS,
} from './view.js';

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
const MAX_BACKUP_BYTES = 1048576;
const MAX_MULTIPART_PARTS = 16;
const HEADER_SEP = Buffer.from('\r\n\r\n');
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

function extractMultipartBoundary(contentTypeHeader) {
  if (typeof contentTypeHeader !== 'string') return null;
  const parts = contentTypeHeader.split(';');
  if (parts[0].trim().toLowerCase() !== 'multipart/form-data') return null;
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i].trim();
    const eq = seg.indexOf('=');
    if (eq === -1) continue;
    const key = seg.slice(0, eq).trim().toLowerCase();
    if (key !== 'boundary') continue;
    let val = seg.slice(eq + 1).trim();
    if (val.startsWith('"')) {
      if (val.length < 2 || !val.endsWith('"')) return null;
      val = val.slice(1, -1);
    }
    if (!val || val.length > 70 || val.includes('\r') || val.includes('\n')) return null;
    return val;
  }
  return null;
}

function parseContentDisposition(headersText) {
  const lines = headersText.split('\r\n');
  let dispLine = null;
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    if (line.slice(0, colon).trim().toLowerCase() === 'content-disposition') {
      dispLine = line.slice(colon + 1).trim();
      break;
    }
  }
  if (!dispLine) return null;
  const firstSemi = dispLine.indexOf(';');
  if (firstSemi === -1) return null;
  if (dispLine.slice(0, firstSemi).trim().toLowerCase() !== 'form-data') return null;

  const params = new Map();
  let i = firstSemi + 1;
  while (i < dispLine.length) {
    while (i < dispLine.length && (dispLine[i] === ' ' || dispLine[i] === '\t' || dispLine[i] === ';')) {
      i++;
    }
    if (i >= dispLine.length) break;
    const eq = dispLine.indexOf('=', i);
    if (eq === -1) break;
    const key = dispLine.slice(i, eq).trim().toLowerCase();
    i = eq + 1;
    while (i < dispLine.length && (dispLine[i] === ' ' || dispLine[i] === '\t')) i++;
    let val = '';
    if (dispLine[i] === '"') {
      i++;
      while (i < dispLine.length && dispLine[i] !== '"') {
        if (dispLine[i] === '\\' && i + 1 < dispLine.length) i++;
        val += dispLine[i];
        i++;
      }
      if (dispLine[i] === '"') i++;
    } else {
      const semi = dispLine.indexOf(';', i);
      val = (semi === -1 ? dispLine.slice(i) : dispLine.slice(i, semi)).trim();
      i = semi === -1 ? dispLine.length : semi + 1;
    }
    if (key) params.set(key, val);
  }
  return params;
}

function parseMultipartFormData(body, boundary) {
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const crlfDelim = Buffer.from(`\r\n--${boundary}`, 'latin1');
  let pos = body.indexOf(delim);
  if (pos === -1) return null;

  const fields = new Map();
  const files = new Map();
  let partCount = 0;

  while (pos !== -1) {
    pos += delim.length;
    if (pos + 2 <= body.length && body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      return { fields, files };
    }
    if (pos + 2 > body.length || body[pos] !== 0x0d || body[pos + 1] !== 0x0a) {
      return null;
    }
    pos += 2;
    partCount += 1;
    if (partCount > MAX_MULTIPART_PARTS) return null;

    const headerEnd = body.indexOf(HEADER_SEP, pos);
    if (headerEnd === -1) return null;
    const earlyDelim = body.indexOf(crlfDelim, pos);
    if (earlyDelim !== -1 && earlyDelim < headerEnd) return null;
    const headersText = body.subarray(pos, headerEnd).toString('utf8');
    const contentStart = headerEnd + HEADER_SEP.length;

    const nextDelim = body.indexOf(crlfDelim, contentStart);
    if (nextDelim === -1) return null;

    const payload = body.subarray(contentStart, nextDelim);
    const disp = parseContentDisposition(headersText);
    if (!disp || !disp.has('name')) return null;

    const fieldName = disp.get('name');
    if (disp.has('filename')) {
      files.set(fieldName, { filename: disp.get('filename'), data: payload });
    } else {
      fields.set(fieldName, payload.toString('utf8'));
    }

    pos = nextDelim + 2;
  }

  return null;
}

const server = createServer(async (req, res) => {
  const host = `127.0.0.1:${server.address().port}`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );

  function sendText(code, text, extraHeaders = {}) {
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', ...extraHeaders });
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

  if (pathname === '/backup.json') {
    if (req.method !== 'GET') return sendText(405, 'Method not allowed');
    try {
      const backup = ledger.exportBackup();
      if (!backup) return sendText(404, 'Ledger not set up.');
      const filename = `monee-backup-${today()}.json`;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(`${JSON.stringify(backup, null, 2)}\n`);
    } catch (e) {
      console.error(e.message);
      return sendText(500, 'Could not export backup.');
    }
  }

  if (pathname === '/export.csv') {
    if (req.method !== 'GET') return sendText(405, 'Method not allowed');
    try {
      const csv = ledger.exportCsv();
      if (csv === null) return sendText(404, 'Ledger not set up.');
      const filename = `monee-transactions-${today()}.csv`;
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(csv);
    } catch (e) {
      console.error(e.message);
      return sendText(500, 'Could not export transactions.');
    }
  }

  if (pathname === '/upcoming') {
    try {
      if (req.method === 'GET') {
        const state = ledger.state();
        if (!state.account) return redirect('/');
        const flash = consumeFlash(searchParams.get('flash'));
        const editParam = searchParams.get('edit');
        const editId = editParam && /^\d+$/.test(editParam) ? Number(editParam) : null;
        return sendHtml(200, renderUpcoming(state, { flash, editId }));
      }

      if (req.method === 'POST') {
        if (req.headers.origin !== `http://${host}`) return sendText(403, 'Invalid origin');
        const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
        if (contentType !== 'application/x-www-form-urlencoded') {
          return sendText(415, 'Expected a form');
        }
        const rawBody = await readBody(req, MAX_FORM_BYTES);
        if (rawBody === null) return sendText(413, 'Form too large', { Connection: 'close' });
        const params = new URLSearchParams(rawBody.toString('utf8'));
        const formValues = Object.fromEntries(params);

        try {
          const result = ledger.saveUpcoming(params);
          const nf = result.settings?.number_format ?? 'us';
          const df = result.settings?.date_format ?? 'iso';
          let flashRecord;
          if (result.action === 'added') {
            const signed = result.rule.kind === 'expense' ? -result.rule.amount : result.rule.amount;
            const cadenceName = (CADENCE_LABELS[result.rule.cadence] ?? result.rule.cadence).toLowerCase();
            flashRecord = {
              kind: 'added',
              message: `Added ${cadenceName} ${result.rule.kind} ${result.rule.title} (${formatSignedMoney(signed, result.currency, nf)}), next due ${formatDate(result.rule.next_day, df)}.`,
            };
          } else if (result.action === 'updated') {
            const signed = result.rule.kind === 'expense' ? -result.rule.amount : result.rule.amount;
            flashRecord = {
              kind: 'updated',
              message: `Updated ${result.rule.kind} ${result.rule.title} (${formatSignedMoney(signed, result.currency, nf)}), next due ${formatDate(result.rule.next_day, df)}.`,
            };
          } else if (result.action === 'paused') {
            flashRecord = {
              kind: 'paused',
              message: `Paused ${result.rule.title}. It will not count as due until resumed.`,
            };
          } else if (result.action === 'resumed') {
            flashRecord = {
              kind: 'resumed',
              message: `Resumed ${result.rule.title}. Next due ${formatDate(result.rule.next_day, df)}.`,
            };
          } else if (result.action === 'deleted') {
            flashRecord = {
              kind: 'deleted',
              message: `Deleted recurring ${result.rule.kind} ${result.rule.title}. Past logged transactions were not changed.`,
            };
          } else if (result.action === 'confirmed') {
            const verb = result.rule.kind === 'income' ? 'received' : 'paid';
            flashRecord = {
              kind: 'confirmed',
              message: `Confirmed ${verb}: ${result.rule.title} (${formatSignedMoney(result.entry.amount, result.currency, nf)}) logged for ${formatDate(result.entryDay, df)}. Current balance: ${formatMoney(result.balance, result.currency, nf)}. Next due: ${formatDate(result.nextDay, df)}.`,
            };
          } else if (result.action === 'skipped') {
            flashRecord = {
              kind: 'skipped',
              message: `Skipped ${result.rule.title} (${formatDate(result.skippedDay, df)}). Next due: ${formatDate(result.nextDay, df)}.`,
            };
          }
          const token = createFlash(flashRecord);
          return redirect(`/upcoming?flash=${token}`);
        } catch (e) {
          if (!(e instanceof InputError)) throw e;
          const state = ledger.state();
          if (!state.account) {
            return sendHtml(400, render(state, { error: e.message }));
          }
          const editId =
            formValues.action === 'edit_recurring' && formValues.id && /^\d+$/.test(formValues.id)
              ? Number(formValues.id)
              : null;
          return sendHtml(
            400,
            renderUpcoming(state, {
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
  }

  if (pathname === '/settings') {
    try {
      if (req.method === 'GET') {
        const state = ledger.state();
        if (!state.account) return redirect('/');
        const flash = consumeFlash(searchParams.get('flash'));
        return sendHtml(200, renderSettings(state, { flash }));
      }

      if (req.method === 'POST') {
        if (req.headers.origin !== `http://${host}`) return sendText(403, 'Invalid origin');
        const contentTypeHeader = req.headers['content-type'] ?? '';
        const contentType = contentTypeHeader.split(';')[0]?.trim().toLowerCase();

        if (
          contentType !== 'application/x-www-form-urlencoded' &&
          contentType !== 'multipart/form-data'
        ) {
          return sendText(415, 'Expected a form');
        }

        let formValues = {};
        try {
          let result;
          if (contentType === 'multipart/form-data') {
            const boundary = extractMultipartBoundary(contentTypeHeader);
            if (!boundary) {
              return sendText(400, 'Invalid multipart boundary');
            }
            const rawBody = await readBody(req, MAX_BACKUP_BYTES);
            if (rawBody === null) {
              return sendText(413, 'Backup file too large (max 1 MiB).', { Connection: 'close' });
            }
            const parsed = parseMultipartFormData(rawBody, boundary);
            if (!parsed) {
              formValues = { action: 'restore' };
              throw new InputError('Could not read uploaded backup file.', {
                backup: 'Could not read uploaded backup file.',
              });
            }
            const action = parsed.fields.get('action') ?? '';
            formValues = { action };
            if (action !== 'restore') {
              throw new InputError('Refresh your settings and try again.');
            }
            const file = parsed.files.get('backup');
            if (!file || file.data.length === 0) {
              throw new InputError('Choose a JSON backup file to restore.', {
                backup: 'Choose a JSON backup file to restore.',
              });
            }
            result = ledger.restoreBackup(file.data.toString('utf8'), 'backup');
          } else {
            const rawBody = await readBody(req, MAX_BACKUP_BYTES);
            if (rawBody === null) {
              return sendText(413, 'Payload too large', { Connection: 'close' });
            }
            const params = new URLSearchParams(rawBody.toString('utf8'));
            formValues = Object.fromEntries(params);
            if (formValues.action !== 'restore' && rawBody.length > MAX_FORM_BYTES) {
              return sendText(413, 'Form too large', { Connection: 'close' });
            }
            if (formValues.action === 'restore') {
              result = ledger.restoreBackup(params.get('backup_json') ?? '', 'backup_json');
            } else {
              result = ledger.saveSettings(params);
            }
          }

          let flashRecord;
          if (result.action === 'preferences') {
            const nfLabel = NUMBER_FORMAT_LABELS[result.settings.number_format];
            const dfLabel = DATE_FORMAT_LABELS[result.settings.date_format];
            flashRecord = {
              kind: 'preferences',
              message: `Saved display preferences (${nfLabel}, ${dfLabel}).`,
            };
          } else if (result.action === 'opening') {
            const nf = result.settings.number_format;
            flashRecord = {
              kind: 'opening',
              message: `Updated starting balance to ${formatMoney(result.opening, result.currency, nf)}. Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
            };
          } else if (result.action === 'restore') {
            const nf = result.settings.number_format;
            const entryWord = result.entryCount === 1 ? 'transaction' : 'transactions';
            const ruleWord = result.recurringCount === 1 ? 'recurring rule' : 'recurring rules';
            flashRecord = {
              kind: 'restore',
              message: `Restored backup (${result.currency}, ${result.entryCount} ${entryWord}, ${result.recurringCount} ${ruleWord}). Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
            };
          }
          const token = createFlash(flashRecord);
          return redirect(`/settings?flash=${token}`);
        } catch (e) {
          if (!(e instanceof InputError)) throw e;
          const state = ledger.state();
          if (!state.account) {
            return sendHtml(400, render(state, { error: e.message }));
          }
          return sendHtml(
            400,
            renderSettings(state, {
              error: e.message,
              fieldErrors: e.fields,
              formValues,
            }),
          );
        }
      }

      return sendText(405, 'Method not allowed');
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
      if (rawBody === null) return sendText(413, 'Form too large', { Connection: 'close' });
      const params = new URLSearchParams(rawBody.toString('utf8'));
      const formValues = Object.fromEntries(params);

      try {
        const result = ledger.save(params);
        const nf = result.settings?.number_format ?? 'us';
        const df = result.settings?.date_format ?? 'iso';
        let flashRecord;
        if (result.action === 'setup') {
          flashRecord = {
            kind: 'setup',
            message: `Ledger opened in ${result.currency}. Starting balance: ${formatMoney(result.opening, result.currency, nf)}.`,
          };
        } else if (result.action === 'added') {
          flashRecord = {
            kind: 'added',
            message: `Recorded ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency, nf)}). Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
          };
        } else if (result.action === 'updated') {
          flashRecord = {
            kind: 'updated',
            message: `Updated ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency, nf)}). Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
          };
        } else if (result.action === 'deleted') {
          flashRecord = {
            kind: 'deleted',
            message: `Deleted ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency, nf)}). Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
            undoId: result.entry.id,
            undoLabel: `Undo deleting ${result.entry.category} on ${formatDate(result.entry.day, df)}, ${result.kind} ${formatAbsMoney(result.entry.amount, result.currency, nf)}`,
          };
        } else if (result.action === 'restored') {
          flashRecord = {
            kind: 'restored',
            message: `Restored ${result.kind} ${result.entry.category} (${formatSignedMoney(result.entry.amount, result.currency, nf)}). Current balance: ${formatMoney(result.balance, result.currency, nf)}.`,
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
