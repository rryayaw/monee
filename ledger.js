import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const digits = new Map([
  ['USD', 2],
  ['EUR', 2],
  ['GBP', 2],
  ['IDR', 0],
  ['JPY', 0],
]);

export const NUMBER_FORMATS = new Set(['us', 'eu']);
export const DATE_FORMATS = new Set(['iso', 'dmy', 'mdy', 'short']);
export const CADENCES = new Set(['weekly', 'biweekly', 'monthly', 'yearly']);
export const DEFAULT_SETTINGS = Object.freeze({ number_format: 'us', date_format: 'iso' });

const MAX_BACKUP_ENTRIES = 50000;
const MAX_BACKUP_RECURRING = 1000;
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class InputError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'InputError';
    this.fields = fields;
  }
}

export function isValidDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const stamp = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(stamp.getTime()) && stamp.toISOString().slice(0, 10) === day;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function advanceRecurringDate(
  nextDay,
  cadence,
  anchorDay = Number(String(nextDay ?? '').slice(8, 10)),
) {
  if (!isValidDay(nextDay)) {
    throw new InputError('Enter a valid calendar date (YYYY-MM-DD).');
  }
  const [year, month, day] = nextDay.split('-').map(Number);
  const anchor = Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : day;

  if (cadence === 'weekly' || cadence === 'biweekly') {
    const deltaDays = cadence === 'weekly' ? 7 : 14;
    const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
    const targetYear = dt.getUTCFullYear();
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    return dt.toISOString().slice(0, 10);
  }

  if (cadence === 'monthly') {
    const targetYear = month === 12 ? year + 1 : year;
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    const targetMonth = month === 12 ? 1 : month + 1;
    const targetDay = Math.min(anchor, daysInMonth(targetYear, targetMonth));
    return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  if (cadence === 'yearly') {
    const targetYear = year + 1;
    if (targetYear > 9999) {
      throw new InputError('Next due date is out of range.');
    }
    const targetDay = Math.min(anchor, daysInMonth(targetYear, month));
    return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  throw new InputError('Choose Weekly, Biweekly, Monthly, or Yearly.');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function formatMajorDecimal(minorUnits, currency) {
  const p = digits.get(currency) ?? 2;
  const sign = minorUnits < 0 ? '-' : '';
  const abs = Math.abs(minorUnits);
  const scale = 10 ** p;
  const whole = Math.floor(abs / scale);
  const frac = p > 0 ? `.${String(abs % scale).padStart(p, '0')}` : '';
  return `${sign}${whole}${frac}`;
}

export function csvSafeTextCell(value) {
  let text = String(value ?? '');
  if (CSV_FORMULA_PREFIX.test(text) || CSV_FORMULA_PREFIX.test(text.trimStart())) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function parseMinor(text, currency) {
  const p = digits.get(currency);
  if (p === undefined) {
    return { error: 'Choose a supported currency.' };
  }
  const raw = String(text ?? '').trim();
  const match = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match || (match[3]?.length ?? 0) > p) {
    const hint =
      p === 0
        ? `Enter a whole number in ${currency} (no decimals or commas).`
        : `Enter a valid amount in ${currency} with up to ${p} decimal places (no commas).`;
    return { error: hint };
  }
  const value = Number(match[1] + match[2] + (match[3] ?? '').padEnd(p, '0'));
  if (!Number.isSafeInteger(value)) {
    return { error: `Amount is out of range for ${currency}.` };
  }
  return { value: value === 0 ? 0 : value };
}

function failFields(fields) {
  const messages = Object.values(fields);
  const summary =
    messages.length === 1 ? messages[0] : 'Please correct the highlighted fields below.';
  throw new InputError(summary, fields);
}

function parsePositiveId(raw) {
  const text = String(raw ?? '');
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateBackupPayload(rawJson, fieldKey = 'backup') {
  const fail = (message) => failFields({ [fieldKey]: message });

  if (typeof rawJson !== 'string') {
    fail('Provide a JSON backup to restore.');
  }
  const cleaned = rawJson.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    fail('Provide a JSON backup to restore.');
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    fail('Backup must be valid JSON.');
  }

  if (!isPlainObject(parsed)) {
    fail('Backup root must be a JSON object.');
  }
  if (parsed.format !== 'monee-backup') {
    fail('Unsupported backup format. Expected "monee-backup".');
  }
  if (parsed.version !== 1) {
    fail('Unsupported backup version. Only version 1 is supported.');
  }

  if (!isPlainObject(parsed.account)) {
    fail('Backup is missing a valid account object.');
  }
  const { currency, opening } = parsed.account;
  if (typeof currency !== 'string' || !digits.has(currency)) {
    fail('Backup contains an unsupported currency.');
  }
  if (typeof opening !== 'number' || !Number.isSafeInteger(opening)) {
    fail('Backup opening balance must be a safe integer.');
  }

  if (!isPlainObject(parsed.settings)) {
    fail('Backup is missing a valid settings object.');
  }
  const { number_format, date_format } = parsed.settings;
  if (typeof number_format !== 'string' || !NUMBER_FORMATS.has(number_format)) {
    fail('Backup contains an invalid number_format setting.');
  }
  if (typeof date_format !== 'string' || !DATE_FORMATS.has(date_format)) {
    fail('Backup contains an invalid date_format setting.');
  }

  if (!Array.isArray(parsed.entries)) {
    fail('Backup entries must be an array.');
  }
  if (parsed.entries.length > MAX_BACKUP_ENTRIES) {
    fail(`Backup exceeds the maximum of ${MAX_BACKUP_ENTRIES} transactions.`);
  }

  const usedEntryIds = new Set();
  let maxEntryId = 0;
  for (let i = 0; i < parsed.entries.length; i++) {
    const item = parsed.entries[i];
    if (!isPlainObject(item)) {
      fail(`Entry #${i + 1} must be an object.`);
    }
    if (item.id !== undefined) {
      if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0) {
        fail(`Entry #${i + 1} has an invalid id.`);
      }
      if (usedEntryIds.has(item.id)) {
        fail(`Entry #${i + 1} has a duplicate id (${item.id}).`);
      }
      usedEntryIds.add(item.id);
      if (item.id > maxEntryId) maxEntryId = item.id;
    }
  }

  let nextEntryId = maxEntryId + 1;
  let runningBalance = opening;
  let totalIncome = 0;
  let totalExpense = 0;
  const validatedEntries = [];

  for (let i = 0; i < parsed.entries.length; i++) {
    const item = parsed.entries[i];
    if (!isValidDay(item.day)) {
      fail(`Entry #${i + 1} has an invalid calendar date.`);
    }
    if (typeof item.category !== 'string') {
      fail(`Entry #${i + 1} has an invalid category.`);
    }
    const category = item.category.trim();
    if (category.length < 1 || category.length > 60) {
      fail(`Entry #${i + 1} category must be between 1 and 60 characters.`);
    }
    if (typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount === 0) {
      fail(`Entry #${i + 1} amount must be a non-zero safe integer.`);
    }

    runningBalance += item.amount;
    if (item.amount > 0) totalIncome += item.amount;
    else totalExpense -= item.amount;
    if (
      !Number.isSafeInteger(runningBalance) ||
      !Number.isSafeInteger(totalIncome) ||
      !Number.isSafeInteger(totalExpense)
    ) {
      fail('Backup totals exceed safe integer range.');
    }

    const id = item.id !== undefined ? item.id : nextEntryId++;
    if (!Number.isSafeInteger(id) || id <= 0) {
      fail(`Entry #${i + 1} id is out of range.`);
    }
    validatedEntries.push({ id, day: item.day, category, amount: item.amount });
  }

  if (!Array.isArray(parsed.recurring)) {
    fail('Backup recurring rules must be an array.');
  }
  if (parsed.recurring.length > MAX_BACKUP_RECURRING) {
    fail(`Backup exceeds the maximum of ${MAX_BACKUP_RECURRING} recurring rules.`);
  }

  const usedRecurringIds = new Set();
  let maxRecurringId = 0;
  for (let i = 0; i < parsed.recurring.length; i++) {
    const item = parsed.recurring[i];
    if (!isPlainObject(item)) {
      fail(`Recurring rule #${i + 1} must be an object.`);
    }
    if (item.id !== undefined) {
      if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0) {
        fail(`Recurring rule #${i + 1} has an invalid id.`);
      }
      if (usedRecurringIds.has(item.id)) {
        fail(`Recurring rule #${i + 1} has a duplicate id (${item.id}).`);
      }
      usedRecurringIds.add(item.id);
      if (item.id > maxRecurringId) maxRecurringId = item.id;
    }
  }

  let nextRecurringId = maxRecurringId + 1;
  const validatedRecurring = [];
  for (let i = 0; i < parsed.recurring.length; i++) {
    const item = parsed.recurring[i];
    if (typeof item.title !== 'string') {
      fail(`Recurring rule #${i + 1} has an invalid title.`);
    }
    const title = item.title.trim();
    if (title.length < 1 || title.length > 60) {
      fail(`Recurring rule #${i + 1} title must be between 1 and 60 characters.`);
    }
    if (item.kind !== 'income' && item.kind !== 'expense') {
      fail(`Recurring rule #${i + 1} kind must be "income" or "expense".`);
    }
    if (typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount <= 0) {
      fail(`Recurring rule #${i + 1} amount must be a positive safe integer.`);
    }
    if (typeof item.cadence !== 'string' || !CADENCES.has(item.cadence)) {
      fail(`Recurring rule #${i + 1} has an invalid cadence.`);
    }
    if (
      typeof item.anchor_day !== 'number' ||
      !Number.isInteger(item.anchor_day) ||
      item.anchor_day < 1 ||
      item.anchor_day > 31
    ) {
      fail(`Recurring rule #${i + 1} anchor_day must be an integer from 1 to 31.`);
    }
    if (!isValidDay(item.next_day)) {
      fail(`Recurring rule #${i + 1} has an invalid next_day calendar date.`);
    }
    if (typeof item.active !== 'boolean') {
      fail(`Recurring rule #${i + 1} active must be a boolean.`);
    }
    const id = item.id !== undefined ? item.id : nextRecurringId++;
    if (!Number.isSafeInteger(id) || id <= 0) {
      fail(`Recurring rule #${i + 1} id is out of range.`);
    }
    validatedRecurring.push({
      id,
      title,
      kind: item.kind,
      amount: item.amount,
      cadence: item.cadence,
      anchor_day: item.anchor_day,
      next_day: item.next_day,
      active: item.active,
    });
  }

  return {
    account: { currency, opening },
    settings: { number_format, date_format },
    entries: validatedEntries,
    recurring: validatedRecurring,
  };
}

export function openLedger(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'ledger.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      currency TEXT NOT NULL,
      opening INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      number_format TEXT NOT NULL DEFAULT 'us' CHECK (number_format IN ('us', 'eu')),
      date_format TEXT NOT NULL DEFAULT 'iso' CHECK (date_format IN ('iso', 'dmy', 'mdy', 'short'))
    );
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      category TEXT NOT NULL,
      amount INTEGER NOT NULL,
      deleted_at TEXT DEFAULT NULL
    );
    CREATE TABLE IF NOT EXISTS recurring (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'yearly')),
      anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
      next_day TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
    );
  `);

  // Additive migration for legacy databases created before deleted_at existed
  const entryColumns = db.prepare('PRAGMA table_info(entries)').all();
  if (!entryColumns.some((col) => col.name === 'deleted_at')) {
    db.exec('ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL');
  }

  const getAccount = () => db.prepare('SELECT id, currency, opening FROM account WHERE id = 1').get();
  const getSettings = () => {
    const row = db.prepare('SELECT number_format, date_format FROM settings WHERE id = 1').get();
    return row
      ? { number_format: row.number_format, date_format: row.date_format }
      : { ...DEFAULT_SETTINGS };
  };

  // Ensure default settings row exists whenever an account already exists
  if (getAccount()) {
    db.exec('INSERT OR IGNORE INTO settings (id) VALUES (1)');
  }

  const getActiveRows = () =>
    db
      .prepare(
        'SELECT id, day, category, amount FROM entries WHERE deleted_at IS NULL ORDER BY day DESC, id DESC',
      )
      .all();

  const getRecurringRows = () =>
    db
      .prepare(
        'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring ORDER BY id ASC',
      )
      .all();

  const getOrderedRecurringRows = () =>
    db
      .prepare(
        'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring ORDER BY active DESC, next_day ASC, id ASC',
      )
      .all();

  function validateRecurringFields(f, currency) {
    const fields = {};
    const title = String(f.title ?? '').trim();
    if (!title) {
      fields.title = 'Enter a title (for example, Rent or Salary).';
    } else if (title.length > 60) {
      fields.title = 'Title must be 60 characters or fewer.';
    }

    const kind = String(f.kind ?? '').trim();
    if (kind !== 'expense' && kind !== 'income') {
      fields.kind = 'Choose Expense or Income.';
    }

    const amountRes = parseMinor(f.amount, currency);
    if (amountRes.error) {
      fields.amount = amountRes.error;
    } else if (amountRes.value <= 0) {
      fields.amount = 'Enter an amount greater than zero.';
    }

    const cadence = String(f.cadence ?? '').trim();
    if (!CADENCES.has(cadence)) {
      fields.cadence = 'Choose Weekly, Biweekly, Monthly, or Yearly.';
    }

    const next_day = String(f.next_day ?? '').trim();
    if (!isValidDay(next_day)) {
      fields.next_day = 'Enter a valid calendar date (YYYY-MM-DD).';
    }

    if (Object.keys(fields).length > 0) failFields(fields);

    return {
      title,
      kind,
      amount: amountRes.value,
      cadence,
      next_day,
    };
  }

  function computeSummary(account, rows) {
    if (!account) return { balance: 0, monthIncome: 0, monthExpense: 0 };
    const month = today().slice(0, 7);
    let balance = account.opening;
    let monthIncome = 0;
    let monthExpense = 0;
    for (const r of rows) {
      balance += r.amount;
      if (r.day.startsWith(month)) {
        if (r.amount > 0) monthIncome += r.amount;
        else monthExpense -= r.amount;
      }
    }
    return { balance, monthIncome, monthExpense };
  }

  return {
    close: () => db.close(),
    state() {
      const account = getAccount() ?? null;
      const settings = account ? getSettings() : { ...DEFAULT_SETTINGS };
      const rows = account ? getActiveRows() : [];
      const { balance, monthIncome, monthExpense } = computeSummary(account, rows);
      const recurring = account ? getOrderedRecurringRows() : [];
      const todayIso = today();
      const dueCount = recurring.filter((r) => r.active === 1 && r.next_day <= todayIso).length;
      return { account, settings, rows, balance, monthIncome, monthExpense, recurring, dueCount };
    },
    exportBackup() {
      const account = getAccount();
      if (!account) return null;
      const entries = db
        .prepare('SELECT id, day, category, amount FROM entries WHERE deleted_at IS NULL ORDER BY id ASC')
        .all()
        .map((e) => ({
          id: e.id,
          day: e.day,
          category: e.category,
          amount: e.amount,
        }));
      const recurring = getRecurringRows().map((r) => ({
        id: r.id,
        title: r.title,
        kind: r.kind,
        amount: r.amount,
        cadence: r.cadence,
        anchor_day: r.anchor_day,
        next_day: r.next_day,
        active: Boolean(r.active),
      }));
      return {
        format: 'monee-backup',
        version: 1,
        exported_at: new Date().toISOString(),
        account: { currency: account.currency, opening: account.opening },
        settings: getSettings(),
        entries,
        recurring,
      };
    },
    exportCsv() {
      const account = getAccount();
      if (!account) return null;
      const rows = getActiveRows();
      const lines = ['date,type,category,amount,currency'];
      for (const r of rows) {
        const type = r.amount > 0 ? 'income' : 'expense';
        const amount = formatMajorDecimal(r.amount, account.currency);
        lines.push(
          [r.day, type, csvSafeTextCell(r.category), amount, account.currency].join(','),
        );
      }
      return `${lines.join('\r\n')}\r\n`;
    },
    restoreBackup(rawJson, fieldKey = 'backup') {
      const account = getAccount();
      if (!account) {
        throw new InputError('Create your ledger before restoring a backup.');
      }

      const validated = validateBackupPayload(rawJson, fieldKey);

      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('DELETE FROM entries');
        db.exec('DELETE FROM recurring');
        db.exec('DELETE FROM settings');
        db.exec('DELETE FROM account');

        db.prepare('INSERT INTO account (id, currency, opening) VALUES (1, ?, ?)').run(
          validated.account.currency,
          validated.account.opening,
        );
        db.prepare('INSERT INTO settings (id, number_format, date_format) VALUES (1, ?, ?)').run(
          validated.settings.number_format,
          validated.settings.date_format,
        );
        const insertEntry = db.prepare(
          'INSERT INTO entries (id, day, category, amount, deleted_at) VALUES (?, ?, ?, ?, NULL)',
        );
        for (const e of validated.entries) {
          insertEntry.run(e.id, e.day, e.category, e.amount);
        }
        const insertRecurring = db.prepare(
          'INSERT INTO recurring (id, title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        for (const r of validated.recurring) {
          insertRecurring.run(
            r.id,
            r.title,
            r.kind,
            r.amount,
            r.cadence,
            r.anchor_day,
            r.next_day,
            r.active ? 1 : 0,
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const { balance } = computeSummary(validated.account, validated.entries);
      return {
        action: 'restore',
        currency: validated.account.currency,
        balance,
        entryCount: validated.entries.length,
        recurringCount: validated.recurring.length,
        settings: validated.settings,
      };
    },
    saveSettings(form) {
      const f = form instanceof URLSearchParams ? Object.fromEntries(form) : { ...form };
      const account = getAccount();
      if (!account) {
        throw new InputError('Create your ledger before changing settings.');
      }

      if (f.action === 'preferences') {
        const fields = {};
        const number_format = String(f.number_format ?? '').trim();
        const date_format = String(f.date_format ?? '').trim();
        if (!NUMBER_FORMATS.has(number_format)) {
          fields.number_format = 'Choose a valid number format.';
        }
        if (!DATE_FORMATS.has(date_format)) {
          fields.date_format = 'Choose a valid date format.';
        }
        if (Object.keys(fields).length > 0) failFields(fields);

        db.prepare(
          `INSERT INTO settings (id, number_format, date_format) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET number_format = excluded.number_format, date_format = excluded.date_format`,
        ).run(number_format, date_format);

        return {
          action: 'preferences',
          settings: { number_format, date_format },
        };
      }

      if (f.action === 'opening') {
        const fields = {};
        const amountRes = parseMinor(f.amount, account.currency);
        if (amountRes.error) {
          fields.amount = amountRes.error;
        }
        if (Object.keys(fields).length > 0) failFields(fields);

        const rows = getActiveRows();
        const updatedAccount = { ...account, opening: amountRes.value };
        const { balance } = computeSummary(updatedAccount, rows);
        if (!Number.isSafeInteger(balance)) {
          failFields({ amount: `Starting balance puts total balance out of range for ${account.currency}.` });
        }

        db.prepare('UPDATE account SET opening = ? WHERE id = 1').run(amountRes.value);
        return {
          action: 'opening',
          currency: account.currency,
          opening: amountRes.value,
          balance,
          settings: getSettings(),
        };
      }

      throw new InputError('Refresh your settings and try again.');
    },
    saveUpcoming(form) {
      const f = form instanceof URLSearchParams ? Object.fromEntries(form) : { ...form };
      const account = getAccount();
      if (!account) {
        throw new InputError('Create your ledger before managing upcoming items.');
      }

      if (f.action === 'add_recurring') {
        const { title, kind, amount, cadence, next_day } = validateRecurringFields(f, account.currency);
        const anchor_day = Number(next_day.slice(8, 10));
        const res = db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, 1)',
          )
          .run(title, kind, amount, cadence, anchor_day, next_day);
        return {
          action: 'added',
          rule: {
            id: Number(res.lastInsertRowid),
            title,
            kind,
            amount,
            cadence,
            anchor_day,
            next_day,
            active: 1,
          },
          currency: account.currency,
          settings: getSettings(),
        };
      }

      if (f.action === 'edit_recurring') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Recurring item not found.');
        const existing = db
          .prepare(
            'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring WHERE id = ?',
          )
          .get(id);
        if (!existing) throw new InputError('Recurring item not found.');

        const { title, kind, amount, cadence, next_day } = validateRecurringFields(f, account.currency);
        const anchor_day =
          next_day !== existing.next_day ? Number(next_day.slice(8, 10)) : existing.anchor_day;

        const res = db
          .prepare(
            'UPDATE recurring SET title = ?, kind = ?, amount = ?, cadence = ?, anchor_day = ?, next_day = ? WHERE id = ?',
          )
          .run(title, kind, amount, cadence, anchor_day, next_day, id);
        if (!res.changes) throw new InputError('Recurring item not found.');

        return {
          action: 'updated',
          rule: {
            id,
            title,
            kind,
            amount,
            cadence,
            anchor_day,
            next_day,
            active: existing.active,
          },
          currency: account.currency,
          settings: getSettings(),
        };
      }

      if (f.action === 'toggle_recurring') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Recurring item not found.');
        const existing = db
          .prepare(
            'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring WHERE id = ?',
          )
          .get(id);
        if (!existing) throw new InputError('Recurring item not found.');

        const nextActive = existing.active ? 0 : 1;
        db.prepare('UPDATE recurring SET active = ? WHERE id = ?').run(nextActive, id);
        return {
          action: nextActive ? 'resumed' : 'paused',
          rule: { ...existing, active: nextActive },
          currency: account.currency,
          settings: getSettings(),
        };
      }

      if (f.action === 'delete_recurring') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Recurring item not found.');
        const existing = db
          .prepare(
            'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring WHERE id = ?',
          )
          .get(id);
        if (!existing) throw new InputError('Recurring item not found.');

        db.prepare('DELETE FROM recurring WHERE id = ?').run(id);
        return {
          action: 'deleted',
          rule: existing,
          currency: account.currency,
          settings: getSettings(),
        };
      }

      if (f.action === 'confirm_recurring') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Recurring item not found.');

        let confirmed;
        db.exec('BEGIN IMMEDIATE');
        try {
          const rule = db
            .prepare(
              'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring WHERE id = ?',
            )
            .get(id);
          if (!rule) {
            throw new InputError('Recurring item not found.');
          }
          if (!rule.active) {
            throw new InputError('Paused recurring items cannot be confirmed. Resume it first.');
          }

          const todayIso = today();
          const entryDay = rule.next_day <= todayIso ? rule.next_day : todayIso;
          const signedAmount = rule.kind === 'expense' ? -rule.amount : rule.amount;
          const nextDay = advanceRecurringDate(rule.next_day, rule.cadence, rule.anchor_day);

          const activeRows = getActiveRows();
          const currentSummary = computeSummary(account, activeRows);
          const nextBalance = currentSummary.balance + signedAmount;
          const isCurrentMonth = entryDay.startsWith(todayIso.slice(0, 7));
          const nextMonthIncome =
            isCurrentMonth && signedAmount > 0
              ? currentSummary.monthIncome + signedAmount
              : currentSummary.monthIncome;
          const nextMonthExpense =
            isCurrentMonth && signedAmount < 0
              ? currentSummary.monthExpense - signedAmount
              : currentSummary.monthExpense;

          if (
            !Number.isSafeInteger(nextBalance) ||
            !Number.isSafeInteger(nextMonthIncome) ||
            !Number.isSafeInteger(nextMonthExpense)
          ) {
            throw new InputError(
              `Confirming ${rule.title} would put balance out of range for ${account.currency}.`,
            );
          }

          const insertRes = db
            .prepare('INSERT INTO entries (day, category, amount, deleted_at) VALUES (?, ?, ?, NULL)')
            .run(entryDay, rule.title, signedAmount);
          const entryId = Number(insertRes.lastInsertRowid);

          db.prepare('UPDATE recurring SET next_day = ? WHERE id = ?').run(nextDay, rule.id);
          const settings = getSettings();
          db.exec('COMMIT');

          confirmed = {
            action: 'confirmed',
            rule: { ...rule, next_day: nextDay },
            entry: { id: entryId, day: entryDay, category: rule.title, amount: signedAmount },
            entryDay,
            nextDay,
            currency: account.currency,
            balance: nextBalance,
            settings,
          };
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return confirmed;
      }

      if (f.action === 'skip_recurring') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Recurring item not found.');
        const rule = db
          .prepare(
            'SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring WHERE id = ?',
          )
          .get(id);
        if (!rule) throw new InputError('Recurring item not found.');
        if (!rule.active) {
          throw new InputError('Paused recurring items cannot be skipped. Resume it first.');
        }

        const nextDay = advanceRecurringDate(rule.next_day, rule.cadence, rule.anchor_day);
        db.prepare('UPDATE recurring SET next_day = ? WHERE id = ?').run(nextDay, rule.id);
        return {
          action: 'skipped',
          rule: { ...rule, next_day: nextDay },
          skippedDay: rule.next_day,
          nextDay,
          currency: account.currency,
          settings: getSettings(),
        };
      }

      throw new InputError('Refresh upcoming items and try again.');
    },
    save(form) {
      const f = form instanceof URLSearchParams ? Object.fromEntries(form) : { ...form };
      const account = getAccount();

      if (f.action === 'setup') {
        if (account) {
          throw new InputError('Your ledger is already set up.');
        }
        const fields = {};
        const currency = String(f.currency ?? '').trim();
        if (!digits.has(currency)) {
          fields.currency = 'Choose a supported currency.';
        }
        const amountRes = digits.has(currency)
          ? parseMinor(f.amount, currency)
          : /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.test(String(f.amount ?? '').trim())
            ? { value: 0 }
            : { error: 'Enter a valid starting balance.' };
        if (amountRes.error) {
          fields.amount = amountRes.error;
        }
        if (Object.keys(fields).length > 0) failFields(fields);

        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('INSERT INTO account (id, currency, opening) VALUES (1, ?, ?)').run(
            currency,
            amountRes.value,
          );
          db.exec('INSERT OR IGNORE INTO settings (id) VALUES (1)');
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return {
          action: 'setup',
          currency,
          opening: amountRes.value,
          balance: amountRes.value,
          settings: getSettings(),
        };
      }

      if (!account) {
        throw new InputError('Create your ledger before recording transactions.');
      }

      if (f.action === 'delete') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Transaction not found.');
        const existing = db
          .prepare('SELECT id, day, category, amount FROM entries WHERE id = ? AND deleted_at IS NULL')
          .get(id);
        if (!existing) throw new InputError('Transaction not found or already deleted.');

        const deletedAt = new Date().toISOString();
        const res = db
          .prepare('UPDATE entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(deletedAt, id);
        if (!res.changes) throw new InputError('Transaction not found or already deleted.');

        const { balance } = computeSummary(account, getActiveRows());
        return {
          action: 'deleted',
          entry: existing,
          kind: existing.amount > 0 ? 'income' : 'expense',
          currency: account.currency,
          balance,
          settings: getSettings(),
        };
      }

      if (f.action === 'undo') {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Transaction could not be restored.');
        const deleted = db
          .prepare(
            'SELECT id, day, category, amount FROM entries WHERE id = ? AND deleted_at IS NOT NULL',
          )
          .get(id);
        if (!deleted) throw new InputError('Transaction could not be restored.');

        const res = db
          .prepare('UPDATE entries SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
          .run(id);
        if (!res.changes) throw new InputError('Transaction could not be restored.');

        const { balance } = computeSummary(account, getActiveRows());
        return {
          action: 'restored',
          entry: deleted,
          kind: deleted.amount > 0 ? 'income' : 'expense',
          currency: account.currency,
          balance,
          settings: getSettings(),
        };
      }

      if (f.action !== 'entry') {
        throw new InputError('Refresh your ledger and try again.');
      }

      const fields = {};
      const kind = String(f.kind ?? '').trim();
      if (kind !== 'expense' && kind !== 'income') {
        fields.kind = 'Choose Expense or Income.';
      }

      const amountRes = parseMinor(f.amount, account.currency);
      if (amountRes.error) {
        fields.amount = amountRes.error;
      } else if (amountRes.value <= 0) {
        fields.amount = 'Enter an amount greater than zero.';
      }

      const category = String(f.category ?? '').trim();
      if (!category) {
        fields.category = 'Enter a category (for example, Lunch).';
      } else if (category.length > 60) {
        fields.category = 'Category must be 60 characters or fewer.';
      }

      const day = String(f.day ?? '').trim();
      if (!isValidDay(day)) {
        fields.day = 'Enter a valid calendar date (YYYY-MM-DD).';
      } else if (day > today()) {
        fields.day = 'Choose a date no later than today.';
      }

      if (Object.keys(fields).length > 0) failFields(fields);

      const signed = kind === 'expense' ? -amountRes.value : amountRes.value;
      let entryId;
      if (!f.id) {
        const res = db
          .prepare('INSERT INTO entries (day, category, amount) VALUES (?, ?, ?)')
          .run(day, category, signed);
        entryId = Number(res.lastInsertRowid);
      } else {
        const id = parsePositiveId(f.id);
        if (!id) throw new InputError('Transaction not found.');
        const res = db
          .prepare(
            'UPDATE entries SET day = ?, category = ?, amount = ? WHERE id = ? AND deleted_at IS NULL',
          )
          .run(day, category, signed, id);
        if (!res.changes) {
          throw new InputError('Transaction not found.');
        }
        entryId = id;
      }

      const { balance } = computeSummary(account, getActiveRows());
      return {
        action: f.id ? 'updated' : 'added',
        entry: { id: entryId, day, category, amount: signed },
        kind,
        currency: account.currency,
        balance,
        settings: getSettings(),
      };
    },
  };
}
