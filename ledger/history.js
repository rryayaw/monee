import { failFields, parsePositiveId } from './errors.js';
import { isValidDay } from './dates.js';
import { toEntry } from './entries.js';

const TYPES = new Set(['all', 'purchase', 'income']);
const MAX_LIMIT = 200;

// Escapes LIKE wildcards so a search for "50%" matches the text "50%".
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function makeHistory(db) {
  return {
    // Entries in a date range, newest first, with optional search and filters.
    // `hideRecurring` leaves out purchases that came from a recurring item.
    // Returns one page plus the total count and per-day totals for the range.
    list({ start, end, q = '', type = 'all', categoryId = null, hideRecurring = false, limit = 20, offset = 0 } = {}) {
      const fields = {};
      if (!isValidDay(start)) fields.start = 'Enter a valid start date.';
      if (!isValidDay(end)) fields.end = 'Enter a valid end date.';
      if (!TYPES.has(type)) fields.type = 'Choose All, Purchases or Income.';
      const category = categoryId === null || categoryId === '' ? null : parsePositiveId(categoryId);
      if (categoryId !== null && categoryId !== '' && !category) fields.categoryId = 'Unknown category.';
      const size = Number(limit);
      const skip = Number(offset);
      if (!Number.isInteger(size) || size < 1 || size > MAX_LIMIT) fields.limit = `Ask for 1 to ${MAX_LIMIT}.`;
      if (!Number.isInteger(skip) || skip < 0) fields.offset = 'Offset must be zero or more.';
      if (Object.keys(fields).length > 0) failFields(fields);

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
        where.push(
          "(e.title LIKE ? ESCAPE '\\' OR e.note LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')",
        );
        const p = likePattern(text);
        args.push(p, p, p);
      }
      const from = `FROM entries e LEFT JOIN categories c ON c.id = e.category_id WHERE ${where.join(' AND ')}`;

      const { total } = db.prepare(`SELECT COUNT(*) AS total ${from}`).get(...args);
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
        hasMore: skip + rows.length < total,
        dayTotals,
      };
    },
  };
}
