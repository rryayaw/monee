import { failFields, parsePositiveId } from './errors.js';
import { isValidDay } from './dates.js';
import { toEntry } from './entries.js';

const TYPES = new Set(['all', 'purchase', 'income']);
const MAX_LIMIT = 200;

// Escapes LIKE wildcards so a search for "50%" matches the text "50%".
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Checks the dates, search and filters shared by the list and the CSV export.
// Returns the FROM … WHERE for them, its arguments, and a message per wrong field.
function filterEntries({ start, end, q = '', type = 'all', categoryId = null, hideRecurring = false }) {
  const fields = {};
  if (!isValidDay(start)) fields.start = 'Enter a valid start date.';
  if (!isValidDay(end)) fields.end = 'Enter a valid end date.';
  if (!TYPES.has(type)) fields.type = 'Choose All, Purchases or Income.';
  const category = categoryId === null || categoryId === '' ? null : parsePositiveId(categoryId);
  if (categoryId !== null && categoryId !== '' && !category) fields.categoryId = 'Unknown category.';

  const where = ['e.deleted_at IS NULL', 'e.day BETWEEN ? AND ?'];
  const args = [start, end];
  if (type === 'purchase') where.push('e.amount < 0');
  if (type === 'income') where.push('e.amount > 0');
  if (hideRecurring) where.push('(e.amount > 0 OR e.due_day IS NULL)');
  if (category) {
    where.push('e.category_id = ?');
    args.push(category);
  }
  const text = String(q ?? '').trim();
  if (text) {
    where.push("(e.title LIKE ? ESCAPE '\\' OR e.note LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
    const p = likePattern(text);
    args.push(p, p, p);
  }
  return { fields, args, from: `FROM entries e LEFT JOIN categories c ON c.id = e.category_id WHERE ${where.join(' AND ')}` };
}

export function makeHistory(db) {
  return {
    // Entries in a date range, newest first, with optional search and filters.
    // `hideRecurring` leaves out purchases that came from a recurring item.
    // Returns one page plus the count, net and per-day totals of everything that matches.
    list({ limit = 20, offset = 0, ...filters } = {}) {
      const { fields, from, args } = filterEntries(filters);
      const size = Number(limit);
      const skip = Number(offset);
      if (!Number.isInteger(size) || size < 1 || size > MAX_LIMIT) fields.limit = `Ask for 1 to ${MAX_LIMIT}.`;
      if (!Number.isInteger(skip) || skip < 0) fields.offset = 'Offset must be zero or more.';
      if (Object.keys(fields).length > 0) failFields(fields);

      const { total, net } = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(e.amount), 0) AS net ${from}`).get(...args);
      const rows = db
        .prepare(
          `SELECT e.id, e.day, e.time, e.amount, e.title, e.note, e.category_id, e.created_at,
                  e.due_day, c.name AS category_name
             ${from}
            ORDER BY e.day DESC, COALESCE(e.time, '') DESC, e.id DESC
            LIMIT ? OFFSET ?`,
        )
        .all(...args, size, skip);
      const dayTotals = Object.fromEntries(
        db
          .prepare(`SELECT e.day, SUM(e.amount) AS net ${from} GROUP BY e.day`)
          .all(...args)
          .map((r) => [r.day, r.net]),
      );

      return {
        entries: rows.map(toEntry),
        total,
        net,
        hasMore: skip + rows.length < total,
        dayTotals,
      };
    },

    // Every matching entry, oldest first, for the CSV export.
    // Without dates it's the whole ledger.
    rows({ start, end, ...filters } = {}) {
      const { fields, from, args } = filterEntries({ start: start ?? '0001-01-01', end: end ?? '9999-12-31', ...filters });
      if (Object.keys(fields).length > 0) failFields(fields);
      return db
        .prepare(
          `SELECT e.day, e.time, e.amount, e.title, e.note, c.name AS category
             ${from}
            ORDER BY e.day, COALESCE(e.time, ''), e.id`,
        )
        .all(...args);
    },
  };
}
