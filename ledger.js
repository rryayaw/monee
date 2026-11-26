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

export function openLedger(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'ledger.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      currency TEXT NOT NULL,
      opening INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      category TEXT NOT NULL,
      amount INTEGER NOT NULL,
      deleted_at TEXT DEFAULT NULL
    );
  `);

  // Additive migration for legacy databases created before deleted_at existed
  const entryColumns = db.prepare('PRAGMA table_info(entries)').all();
  if (!entryColumns.some((col) => col.name === 'deleted_at')) {
    db.exec('ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL');
  }

  const getAccount = () => db.prepare('SELECT id, currency, opening FROM account WHERE id = 1').get();
  const getActiveRows = () =>
    db
      .prepare(
        'SELECT id, day, category, amount FROM entries WHERE deleted_at IS NULL ORDER BY day DESC, id DESC',
      )
      .all();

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
      const rows = account ? getActiveRows() : [];
      const { balance, monthIncome, monthExpense } = computeSummary(account, rows);
      return { account, rows, balance, monthIncome, monthExpense };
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

        db.prepare('INSERT INTO account (id, currency, opening) VALUES (1, ?, ?)').run(
          currency,
          amountRes.value,
        );
        return {
          action: 'setup',
          currency,
          opening: amountRes.value,
          balance: amountRes.value,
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
      };
    },
  };
}
