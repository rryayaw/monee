import { failFields } from './errors.js';
import { advanceRecurringDate, isValidDay, today } from './dates.js';
import { toEntry } from './entries.js';

// How far ahead the Recurring calendar can look.
export const MONTHS_AHEAD = 24;

const monthOf = (day) => day.slice(0, 7);

function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const lastDay = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

// The two calendars in the History tab, one calendar month at a time.
// History is what happened, without bills that came from a recurring item;
// Recurring is those bills and pay, confirmed and still to come.
export function makeCalendar(db, { getAccount, recurring, logos }) {
  function parseMonth(month, latest) {
    const value = month ?? monthOf(today());
    if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value) || !isValidDay(`${value}-01`)) {
      failFields({ month: 'Enter a valid month (YYYY-MM).' });
    }
    if (value > latest) failFields({ month: 'Choose an earlier month.' });
    return value;
  }

  return {
    // Each day's spending and income, and the month's totals. Purchases that
    // came from a recurring item are left out; income always counts.
    history({ month } = {}) {
      const now = monthOf(today());
      const m = parseMonth(month, now);
      const range = [`${m}-01`, lastDay(m)];
      const days = {};
      let spent = 0;
      let earned = 0;
      const rows = db
        .prepare(
          `SELECT day, amount, title FROM entries
            WHERE deleted_at IS NULL AND day BETWEEN ? AND ? AND (amount > 0 OR due_day IS NULL)
            ORDER BY day, amount DESC, id`,
        )
        .all(...range);
      for (const r of rows) {
        const d = (days[r.day] ??= { spent: 0, earned: 0, count: 0, income: [] });
        d.count += 1;
        if (r.amount > 0) {
          d.earned += r.amount;
          d.income.push(r.title);
          earned += r.amount;
        } else {
          d.spent -= r.amount;
          spent -= r.amount;
        }
      }
      const { day } = db.prepare('SELECT MIN(day) AS day FROM entries WHERE deleted_at IS NULL').get();
      const start = [day, getAccount()?.openingDay, today()].filter(Boolean).sort()[0];
      return { month: m, first: monthOf(start), last: now, spent, earned, days };
    },

    // Every due date in the month: confirmed ones (from the entries they
    // logged) and ones still to come (worked out from each item's next due
    // date). `next` marks the only date of an item that can be confirmed or
    // skipped now. `earlier` holds dates still waiting from past months, so
    // the current month can show them too.
    recurring({ month } = {}) {
      const todayIso = today();
      const now = monthOf(todayIso);
      const last = shiftMonth(now, MONTHS_AHEAD);
      const m = parseMonth(month, last);
      const [start, end] = [`${m}-01`, lastDay(m)];

      const logoFor = logos.finder();
      const items = db
        .prepare(
          `SELECT e.*, c.name AS category_name, r.cadence
             FROM entries e
             LEFT JOIN categories c ON c.id = e.category_id
             LEFT JOIN recurring r ON r.id = e.recurring_id
            WHERE e.deleted_at IS NULL AND e.due_day BETWEEN ? AND ?`,
        )
        .all(start, end)
        .map((row) => {
          const entry = toEntry(row);
          return {
            day: row.due_day,
            status: 'confirmed',
            itemId: row.recurring_id ?? null,
            kind: entry.kind,
            title: entry.title,
            amount: Math.abs(entry.amount),
            cadence: row.cadence ?? null,
            next: false,
            logo: logoFor(entry.title),
            entry,
          };
        });

      const earlier = [];
      const active = recurring.list().filter((r) => r.active);
      for (const r of active) {
        let day = r.nextDay;
        while (day <= end) {
          const due = {
            day,
            status: day < todayIso ? 'overdue' : 'due',
            itemId: r.id,
            kind: r.kind,
            title: r.title,
            amount: r.amount,
            cadence: r.cadence,
            next: day === r.nextDay,
            logo: logoFor(r.title),
            entry: null,
          };
          if (day >= start) items.push(due);
          else if (m === now) earlier.push(due);
          day = advanceRecurringDate(day, r.cadence, r.anchorDay);
        }
      }
      // Within a day, what still needs attention comes first.
      const order = (a, b) =>
        a.day.localeCompare(b.day) || (a.status === 'confirmed') - (b.status === 'confirmed') || b.amount - a.amount;
      items.sort(order);
      earlier.sort(order);

      const sum = (list, kind, confirmed) =>
        list
          .filter((i) => i.kind === kind && (i.status === 'confirmed') === confirmed)
          .reduce((total, i) => total + i.amount, 0);
      const { day } = db
        .prepare('SELECT MIN(due_day) AS day FROM entries WHERE deleted_at IS NULL AND due_day IS NOT NULL')
        .get();
      const first = [day, ...active.map((r) => r.nextDay), todayIso].filter(Boolean).sort()[0];
      return {
        month: m,
        first: monthOf(first),
        last,
        toPay: sum([...earlier, ...items], 'purchase', false),
        toReceive: sum([...earlier, ...items], 'income', false),
        paid: sum(items, 'purchase', true),
        received: sum(items, 'income', true),
        items,
        earlier,
      };
    },
  };
}
