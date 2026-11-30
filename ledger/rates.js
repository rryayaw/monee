import { InputError, failFields } from './errors.js';
import { currency } from './currencies.js';
import { today } from './dates.js';
import { convertMinor, digits } from './money.js';

const MAX_RATES = 20;

// A rate is "how much of that currency one unit of the ledger currency buys",
// kept as exact decimal text (up to 12 whole digits and 8 decimals).
export function normalizeRate(value) {
  const text = String(value ?? '').trim();
  const match = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(text);
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, '');
  const frac = (match[2] ?? '').replace(/0+$/, '');
  if (/^0+$/.test(whole) && !frac) return null; // zero is not a rate
  return frac ? `${whole}.${frac}` : whole;
}

// a ÷ b for two rate texts, rounded half up to 8 decimals. Returns null if
// the result is too small to keep (rounds to zero).
export function divideRates(a, b) {
  const scale = (t) => {
    const [w, f = ''] = String(t).split('.');
    return { n: BigInt(w + f), d: 10n ** BigInt(f.length) };
  };
  const x = scale(a);
  const y = scale(b);
  // (x.n / x.d) / (y.n / y.d) × 10^8
  const num = x.n * y.d * 10n ** 8n;
  const den = x.d * y.n;
  const q = (num * 2n + den) / (den * 2n);
  if (q === 0n) return null;
  const text = q.toString().padStart(9, '0');
  return normalizeRate(`${text.slice(0, -8)}.${text.slice(-8)}`);
}

export function makeRates(db, { getAccount }) {
  const requireAccount = () => {
    const account = getAccount();
    if (!account) throw new InputError('Set up your ledger first.');
    return account;
  };

  return {
    get() {
      const meta =
        db.prepare('SELECT rates_updated_at, show_converted FROM settings WHERE id = 1').get() ?? {};
      const rates = db
        .prepare('SELECT code, per_unit FROM rates ORDER BY position, code')
        .all()
        .map((r) => ({ code: r.code, name: currency(r.code)?.name ?? r.code, perUnit: r.per_unit }));
      return {
        updatedAt: meta.rates_updated_at ?? null,
        showConverted: meta.show_converted ?? null,
        rates,
      };
    },

    // Replaces the whole list, in order, and stamps today as "last updated".
    // A shown-converted currency that is no longer listed is switched off.
    save(list) {
      const account = requireAccount();
      if (!Array.isArray(list)) throw new InputError('Refresh and try again.');
      if (list.length > MAX_RATES) failFields({ rates: `You can keep up to ${MAX_RATES} rates.` });
      const fields = {};
      const seen = new Set();
      const clean = list.map((item, i) => {
        const code = String(item?.code ?? '').trim().toUpperCase();
        const perUnit = normalizeRate(item?.perUnit);
        if (!currency(code)) fields[`rates.${i}.code`] = 'Choose a currency.';
        else if (code === account.currency) fields[`rates.${i}.code`] = 'That’s your ledger currency.';
        else if (seen.has(code)) fields[`rates.${i}.code`] = `${code} is already listed.`;
        if (!perUnit) fields[`rates.${i}.perUnit`] = 'Enter a rate above zero, like 0.92.';
        seen.add(code);
        return { code, perUnit };
      });
      if (Object.keys(fields).length > 0) failFields(fields);

      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('DELETE FROM rates');
        const insert = db.prepare('INSERT INTO rates (code, per_unit, position) VALUES (?, ?, ?)');
        clean.forEach((r, i) => insert.run(r.code, r.perUnit, i + 1));
        db.prepare(
          `UPDATE settings
              SET rates_updated_at = ?,
                  show_converted = CASE WHEN show_converted IN (SELECT code FROM rates) THEN show_converted END
            WHERE id = 1`,
        ).run(today());
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return this.get();
    },

    // A ledger amount in another listed currency, or null if there's no rate for it.
    convert(amount, code) {
      const account = requireAccount();
      const target = currency(code);
      const row = target && db.prepare('SELECT per_unit FROM rates WHERE code = ?').get(target.code);
      if (!row) return null;
      return convertMinor(amount, digits.get(account.currency), target.digits, row.per_unit);
    },

    // Which listed currency (if any) to show as a second line under amounts.
    setShowConverted(code) {
      requireAccount();
      const value = code === null || code === '' ? null : String(code).toUpperCase();
      if (value && !db.prepare('SELECT 1 FROM rates WHERE code = ?').get(value)) {
        failFields({ showConverted: 'Add a rate for that currency first.' });
      }
      db.prepare('UPDATE settings SET show_converted = ? WHERE id = 1').run(value);
      return this.get();
    },
  };
}
