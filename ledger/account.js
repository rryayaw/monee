import { InputError, failFields } from './errors.js';
import { convertMinor, digits, parseMinor } from './money.js';
import { currency } from './currencies.js';
import { divideRates, normalizeRate } from './rates.js';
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

    // Switches the ledger to another currency. Every stored amount is converted
    // at `rate` (1 old = rate new) so nothing is silently relabelled. Saved
    // conversion rates are re-based to the new currency; their date is kept.
    changeCurrency({ currency: code, rate } = {}) {
      const current = row();
      if (!current) throw new InputError('Set up your ledger first.');
      const fields = {};
      const target = currency(code);
      if (!target) fields.currency = 'Choose a supported currency.';
      else if (target.code === current.currency) fields.currency = 'That’s already your ledger currency.';
      const cleanRate = normalizeRate(rate);
      if (!cleanRate) fields.rate = 'Enter a rate above zero, like 0.92.';
      if (Object.keys(fields).length > 0) failFields(fields);

      const from = digits.get(current.currency);
      const convert = (amount) => {
        let v = convertMinor(amount, from, target.digits, cleanRate);
        if (v === 0 && amount !== 0) v = Math.sign(amount); // never round an entry away
        if (!Number.isSafeInteger(v)) failFields({ rate: 'That rate makes some amounts too large.' });
        return v;
      };

      db.exec('BEGIN IMMEDIATE');
      try {
        const entries = db.prepare('SELECT id, amount, deleted_at FROM entries').all();
        const updateEntry = db.prepare('UPDATE entries SET amount = ? WHERE id = ?');
        let total = convert(current.opening);
        for (const e of entries) {
          const v = convert(e.amount);
          if (!e.deleted_at) total += v;
          updateEntry.run(v, e.id);
        }
        if (!Number.isSafeInteger(total)) failFields({ rate: 'That rate makes your balance too large.' });

        const recurring = db.prepare('SELECT id, amount FROM recurring').all();
        const updateRecurring = db.prepare('UPDATE recurring SET amount = ? WHERE id = ?');
        for (const r of recurring) updateRecurring.run(convert(r.amount), r.id);

        const { allowance } = db.prepare('SELECT allowance FROM settings WHERE id = 1').get() ?? {};
        if (allowance) {
          db.prepare('UPDATE settings SET allowance = ? WHERE id = 1').run(convert(allowance));
        }

        // Re-base saved rates: X per new = (X per old) ÷ (new per old).
        const oldRates = db.prepare('SELECT code, per_unit FROM rates ORDER BY position').all();
        const rebased = oldRates
          .filter((r) => r.code !== target.code)
          .map((r) => ({ code: r.code, perUnit: divideRates(r.per_unit, cleanRate) }))
          .filter((r) => r.perUnit);
        const back = divideRates('1', cleanRate);
        if (back && !rebased.some((r) => r.code === current.currency)) {
          rebased.push({ code: current.currency, perUnit: back });
        }
        db.exec('DELETE FROM rates');
        const insertRate = db.prepare('INSERT INTO rates (code, per_unit, position) VALUES (?, ?, ?)');
        rebased.forEach((r, i) => insertRate.run(r.code, r.perUnit, i + 1));
        db.prepare(
          `UPDATE settings
              SET show_converted = CASE
                    WHEN show_converted = ? THEN ?
                    WHEN show_converted IN (SELECT code FROM rates) THEN show_converted
                  END
            WHERE id = 1`,
        ).run(target.code, back ? current.currency : null);

        db.prepare('UPDATE account SET currency = ?, opening = ? WHERE id = 1').run(
          target.code,
          convert(current.opening),
        );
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
