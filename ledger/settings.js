import { InputError, failFields } from './errors.js';
import { parseMinor } from './money.js';

// us: $1,234.56   eu: $1.234,56   space: $1 234,56   suffix: 1,234.56 $
export const NUMBER_FORMATS = new Set(['us', 'eu', 'space', 'suffix']);
export const DATE_FORMATS = new Set(['iso', 'dmy', 'mdy', 'short']);
// What Home's big number can show. Balance is the default.
export const BIG_NUMBERS = new Set([
  'balance',
  'allowance_left',
  'spent_month',
  'earned_month',
  'net_month',
  'net_total',
]);

// How Home lays out its numbers: one big one, one big with smaller ones
// under it, equal tiles, or one at a time that you swipe through.
export const HOME_LAYOUTS = new Set(['single', 'spotlight', 'tiles', 'swipe']);

// The numbers Home shows, main first: a list of unique BIG_NUMBERS.
export function parseHomeMetrics(value) {
  const list = Array.isArray(value) ? value.map(String) : null;
  if (!list || list.length < 1 || list.length > BIG_NUMBERS.size) {
    return { error: 'Choose at least one number to show.' };
  }
  if (list.some((id) => !BIG_NUMBERS.has(id)) || new Set(list).size !== list.length) {
    return { error: 'Choose each number once, from the list.' };
  }
  return { value: list.join(',') };
}

// Each setting: its column, how to read it from the row, and how to validate a new value.
const FIELDS = {
  numberFormat: {
    column: 'number_format',
    read: (v) => v,
    parse(value) {
      const v = String(value ?? '');
      if (!NUMBER_FORMATS.has(v)) return { error: 'Choose one of the number formats.' };
      return { value: v };
    },
  },
  dateFormat: {
    column: 'date_format',
    read: (v) => v,
    parse(value) {
      const v = String(value ?? '');
      if (!DATE_FORMATS.has(v)) return { error: 'Choose one of the date formats.' };
      return { value: v };
    },
  },
  bigNumber: {
    column: 'big_number',
    read: (v) => v,
    parse(value) {
      const v = String(value ?? '');
      if (!BIG_NUMBERS.has(v)) return { error: 'Choose what the big number shows.' };
      return { value: v };
    },
  },
  // Stored as "balance,spent_month"; read as a list. Empty means just the big number.
  homeMetrics: {
    column: 'home_metrics',
    read: (v) => (v ? v.split(',') : null),
    parse: parseHomeMetrics,
  },
  homeLayout: {
    column: 'home_layout',
    read: (v) => v,
    parse(value) {
      const v = String(value ?? '');
      if (!HOME_LAYOUTS.has(v)) return { error: 'Choose one of the layouts.' };
      return { value: v };
    },
  },
  // The number the Swipe layout is showing, so Home opens on it next time.
  homeFocus: {
    column: 'home_focus',
    read: (v) => v,
    parse(value) {
      if (value === null) return { value: null };
      const v = String(value ?? '');
      if (!BIG_NUMBERS.has(v)) return { error: 'Choose what the big number shows.' };
      return { value: v };
    },
  },
  // null means the allowance is turned off.
  allowance: {
    column: 'allowance',
    read: (v) => v,
    parse(value, { currency }) {
      if (value === null || value === '') return { value: null };
      const res = parseMinor(value, currency);
      if (res.error) return res;
      if (res.value <= 0) return { error: 'Enter an amount greater than zero, or turn the allowance off.' };
      return res;
    },
  },
  allowanceStartDay: {
    column: 'allowance_start_day',
    read: (v) => v,
    parse(value) {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 28) return { error: 'Choose a day from 1 to 28.' };
      return { value: n };
    },
  },
  allowanceRollover: { column: 'allowance_rollover', read: (v) => v === 1, parse: parseBoolean },
  startExpanded: { column: 'start_expanded', read: (v) => v === 1, parse: parseBoolean },
  // Home opens with its numbers hidden; the eye button shows them.
  hideBalance: { column: 'hide_balance', read: (v) => v === 1, parse: parseBoolean },
};

function parseBoolean(value) {
  if (typeof value !== 'boolean') return { error: 'Choose on or off.' };
  return { value: value ? 1 : 0 };
}

export function makeSettings(db, { getAccount }) {
  const columns = () => Object.values(FIELDS).map((f) => f.column);

  return {
    get() {
      const row = db.prepare(`SELECT ${columns().join(', ')} FROM settings WHERE id = 1`).get() ?? {};
      const s = Object.fromEntries(
        Object.entries(FIELDS).map(([key, f]) => [key, row[f.column] === undefined ? null : f.read(row[f.column])]),
      );
      // Ledgers from before Home had several numbers show just their big number.
      if (!s.homeMetrics && s.bigNumber) s.homeMetrics = [s.bigNumber];
      return s;
    },

    // Only the keys given are changed.
    update(patch = {}) {
      const account = getAccount();
      if (!account) throw new InputError('Set up your ledger first.');
      const fields = {};
      const sets = [];
      const values = [];
      for (const [key, value] of Object.entries(patch)) {
        const f = Object.hasOwn(FIELDS, key) ? FIELDS[key] : null;
        if (!f) {
          fields[key] = 'Unknown setting.';
          continue;
        }
        const res = f.parse(value, { currency: account.currency });
        if (res.error) fields[key] = res.error;
        else {
          sets.push(`${f.column} = ?`);
          values.push(res.value);
        }
      }
      if (Object.keys(fields).length > 0) failFields(fields);
      // The main number is the first one Home shows; keep big_number in step.
      if (patch.homeMetrics !== undefined && patch.bigNumber === undefined) {
        sets.push('big_number = ?');
        values.push(String(patch.homeMetrics[0]));
      }
      if (sets.length > 0) {
        db.exec('INSERT OR IGNORE INTO settings (id) VALUES (1)');
        db.prepare(`UPDATE settings SET ${sets.join(', ')} WHERE id = 1`).run(...values);
      }
      return this.get();
    },
  };
}
