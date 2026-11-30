import { InputError, failFields } from './errors.js';
import { digits, parseMinor } from './money.js';
import { isValidDay, today } from './dates.js';

function toAccount(row) {
  return { currency: row.currency, opening: row.opening, openingDay: row.opening_day ?? null };
}

export function makeAccount(db) {
  const row = () => db.prepare('SELECT currency, opening, opening_day FROM account WHERE id = 1').get();

  const cleanDay = (value, fields) => {
    const day = value === undefined || value === null || value === '' ? today() : String(value).trim();
    if (!isValidDay(day)) fields.openingDay = 'Enter a valid date.';
    else if (day > today()) fields.openingDay = 'Choose a date no later than today.';
    return day;
  };

  return {
    get() {
      const r = row();
      return r ? toAccount(r) : null;
    },

    // First launch: the ledger's currency and what you have today.
    setup({ currency, opening, openingDay } = {}) {
      if (row()) throw new InputError('Your ledger is already set up.');
      const fields = {};
      const code = String(currency ?? '').trim().toUpperCase();
      if (!digits.has(code)) fields.currency = 'Choose a supported currency.';
      const amount = digits.has(code) ? parseMinor(opening ?? '0', code) : { value: 0 };
      if (amount.error) fields.opening = amount.error;
      const day = cleanDay(openingDay, fields);
      if (Object.keys(fields).length > 0) failFields(fields);

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO account (id, currency, opening, opening_day) VALUES (1, ?, ?, ?)').run(
          code,
          amount.value,
          day,
        );
        db.exec('INSERT OR IGNORE INTO settings (id) VALUES (1)');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return this.get();
    },

    // Moves the balance only; it is never counted as income or spending.
    setOpening({ opening, openingDay } = {}) {
      const current = row();
      if (!current) throw new InputError('Set up your ledger first.');
      const fields = {};
      const amount = parseMinor(opening, current.currency);
      if (amount.error) fields.opening = amount.error;
      const day = cleanDay(openingDay ?? current.opening_day, fields);
      if (Object.keys(fields).length > 0) failFields(fields);

      const { total } = db
        .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM entries WHERE deleted_at IS NULL')
        .get();
      if (!Number.isSafeInteger(amount.value + total)) {
        failFields({ opening: `That would put your balance out of range for ${current.currency}.` });
      }
      db.prepare('UPDATE account SET opening = ?, opening_day = ? WHERE id = 1').run(amount.value, day);
      return this.get();
    },
  };
}
