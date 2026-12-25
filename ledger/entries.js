import { InputError, failFields, parsePositiveId } from './errors.js';
import { parseMinor } from './money.js';
import { isValidDay, today } from './dates.js';

export const ENTRY_KINDS = new Set(['purchase', 'income']);
const MAX_TITLE = 60;
const MAX_NOTE = 200;
const MOST_TITLES = 300;

const SELECT = `
  SELECT e.id, e.day, e.time, e.amount, e.title, e.note, e.category_id, e.created_at, e.deleted_at,
         e.recurring_id, e.due_day,
         c.name AS category_name
    FROM entries e
    LEFT JOIN categories c ON c.id = e.category_id`;

export function toEntry(row) {
  return {
    id: row.id,
    kind: row.amount > 0 ? 'income' : 'purchase',
    amount: row.amount,
    title: row.title,
    categoryId: row.category_id,
    categoryName: row.category_name ?? null,
    day: row.day,
    time: row.time ?? null,
    note: row.note ?? null,
    createdAt: row.created_at ?? null,
    // logged by confirming a recurring item (kept even if that item is deleted later)
    recurring: Boolean(row.due_day),
  };
}

export function makeEntries(db, { categories, getAccount }) {
  const requireAccount = () => {
    const account = getAccount();
    if (!account) throw new InputError('Set up your ledger first.');
    return account;
  };

  const find = (id, { deleted = false } = {}) => {
    const row = db
      .prepare(`${SELECT} WHERE e.id = ? AND e.deleted_at IS ${deleted ? 'NOT NULL' : 'NULL'}`)
      .get(id);
    return row ? toEntry(row) : null;
  };

  // Validates the fields shared by create and update and returns the row values.
  function clean(input, currency) {
    const f = input ?? {};
    const fields = {};

    const kind = String(f.kind ?? '').trim();
    if (!ENTRY_KINDS.has(kind)) fields.kind = 'Choose Purchase or Income.';

    const amountRes = parseMinor(f.amount, currency);
    if (amountRes.error) fields.amount = amountRes.error;
    else if (amountRes.value <= 0) fields.amount = 'Enter an amount greater than zero.';

    let category = null;
    if (f.categoryId === undefined || f.categoryId === null || f.categoryId === '') {
      if (ENTRY_KINDS.has(kind)) category = categories.get(categories.otherId(kind));
    } else {
      category = categories.get(f.categoryId);
      if (!category || (ENTRY_KINDS.has(kind) && category.kind !== kind)) {
        fields.categoryId = 'Choose one of your categories.';
      }
    }

    let title = String(f.title ?? '').trim().replace(/\s+/g, ' ');
    if (title.length > MAX_TITLE) fields.title = `Keep it to ${MAX_TITLE} characters or fewer.`;

    const day = String(f.day ?? '').trim();
    if (!isValidDay(day)) fields.day = 'Enter a valid date.';
    else if (day > today()) fields.day = 'Choose a date no later than today.';

    let time = f.time === undefined || f.time === null ? '' : String(f.time).trim();
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fields.time = 'Enter a time like 09:40.';

    const note = String(f.note ?? '').trim();
    if (note.length > MAX_NOTE) fields.note = `Keep the note to ${MAX_NOTE} characters or fewer.`;

    if (Object.keys(fields).length > 0) failFields(fields);

    // "What" is optional; an empty one falls back to the category name.
    if (!title) title = category.name;
    return {
      amount: kind === 'purchase' ? -amountRes.value : amountRes.value,
      title,
      categoryId: category.id,
      day,
      time: time || null,
      note: note || null,
    };
  }

  return {
    // What was logged before, newest first: each title once, with the category
    // and amount it had last time. Entries called "Other" for
    // want of a title and a category are left out.
    titles({ kind } = {}) {
      if (!ENTRY_KINDS.has(kind)) failFields({ kind: 'Choose Purchase or Income.' });
      return db
        .prepare(
          `SELECT e.title, e.category_id, ABS(e.amount) AS amount,
                  MAX(e.day || COALESCE(e.time, '00:00') || printf('%012d', e.id)) AS last
             FROM entries e
             LEFT JOIN categories c ON c.id = e.category_id
            WHERE e.deleted_at IS NULL AND ${kind === 'income' ? 'e.amount > 0' : 'e.amount < 0'}
              AND NOT (e.category_id = ? AND e.title = c.name)
            GROUP BY LOWER(e.title)
            ORDER BY last DESC
            LIMIT ${MOST_TITLES}`,
        )
        .all(categories.otherId(kind))
        .map((row) => ({ title: row.title, categoryId: row.category_id, amount: row.amount }));
    },

    get(id) {
      const n = parsePositiveId(id);
      return n ? find(n) : null;
    },

    create(input) {
      const account = requireAccount();
      const v = clean(input, account.currency);
      const res = db
        .prepare(
          `INSERT INTO entries (day, time, amount, title, category, category_id, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(v.day, v.time, v.amount, v.title, v.title, v.categoryId, v.note, new Date().toISOString());
      return find(Number(res.lastInsertRowid));
    },

    update(id, input) {
      const account = requireAccount();
      const n = parsePositiveId(id);
      if (!n || !find(n)) throw new InputError('That entry no longer exists.');
      const v = clean(input, account.currency);
      db.prepare(
        `UPDATE entries SET day = ?, time = ?, amount = ?, title = ?, category = ?, category_id = ?, note = ?
          WHERE id = ? AND deleted_at IS NULL`,
      ).run(v.day, v.time, v.amount, v.title, v.title, v.categoryId, v.note, n);
      return find(n);
    },

    // Soft delete, so the entry can come back with restore().
    remove(id) {
      requireAccount();
      const n = parsePositiveId(id);
      const entry = n ? find(n) : null;
      if (!entry) throw new InputError('That entry no longer exists.');
      db.prepare('UPDATE entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(
        new Date().toISOString(),
        n,
      );
      return entry;
    },

    restore(id) {
      requireAccount();
      const n = parsePositiveId(id);
      const entry = n ? find(n, { deleted: true }) : null;
      if (!entry) throw new InputError('That entry can’t be brought back.');
      db.prepare('UPDATE entries SET deleted_at = NULL WHERE id = ?').run(n);
      return find(n);
    },
  };
}
