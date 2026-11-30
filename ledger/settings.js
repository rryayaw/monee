import { InputError, failFields } from './errors.js';

// us: $1,234.56   eu: $1.234,56   space: $1 234,56   suffix: 1,234.56 $
export const NUMBER_FORMATS = new Set(['us', 'eu', 'space', 'suffix']);
export const DATE_FORMATS = new Set(['iso', 'dmy', 'mdy', 'short']);
export const DEFAULT_SETTINGS = Object.freeze({ number_format: 'us', date_format: 'iso' });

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
};

export function makeSettings(db, { getAccount }) {
  const columns = () => Object.values(FIELDS).map((f) => f.column);

  return {
    get() {
      const row = db.prepare(`SELECT ${columns().join(', ')} FROM settings WHERE id = 1`).get() ?? {};
      return Object.fromEntries(
        Object.entries(FIELDS).map(([key, f]) => [key, row[f.column] === undefined ? null : f.read(row[f.column])]),
      );
    },

    // Only the keys given are changed.
    update(patch = {}) {
      if (!getAccount()) throw new InputError('Set up your ledger first.');
      const fields = {};
      const sets = [];
      const values = [];
      for (const [key, value] of Object.entries(patch)) {
        const f = FIELDS[key];
        if (!f) {
          fields[key] = 'Unknown setting.';
          continue;
        }
        const res = f.parse(value);
        if (res.error) fields[key] = res.error;
        else {
          sets.push(`${f.column} = ?`);
          values.push(res.value);
        }
      }
      if (Object.keys(fields).length > 0) failFields(fields);
      if (sets.length > 0) {
        db.exec('INSERT OR IGNORE INTO settings (id) VALUES (1)');
        db.prepare(`UPDATE settings SET ${sets.join(', ')} WHERE id = 1`).run(...values);
      }
      return this.get();
    },
  };
}
