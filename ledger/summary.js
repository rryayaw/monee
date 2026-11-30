import { today } from './dates.js';

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;

// Adds days to a YYYY-MM-DD date.
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// The "month" a day falls in when months start on `startDay` (1–28).
// With startDay 15, 2026-11-28 is in the period 2026-11-15 … 2026-12-14.
export function periodFor(day, startDay = 1) {
  const [y, m, d] = day.split('-').map(Number);
  let sy = y;
  let sm = m;
  if (d < startDay) {
    sm -= 1;
    if (sm === 0) {
      sm = 12;
      sy -= 1;
    }
  }
  const start = iso(sy, sm, startDay);
  const ny = sm === 12 ? sy + 1 : sy;
  const nm = sm === 12 ? 1 : sm + 1;
  const end = addDays(iso(ny, nm, startDay), -1);
  return { start, end };
}

export function makeSummary(db, { getAccount, settings }) {
  const sumBetween = (start, end) =>
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) AS earned,
                COALESCE(-SUM(CASE WHEN amount < 0 THEN amount END), 0) AS spent
           FROM entries
          WHERE deleted_at IS NULL AND day BETWEEN ? AND ?`,
      )
      .get(start, end);

  return {
    // Everything Home and History need for "now" (or the period containing `day`).
    get({ day = today() } = {}) {
      const account = getAccount();
      if (!account) return null;
      const s = settings.get();
      const period = periodFor(day, s.allowanceStartDay ?? 1);

      const { total } = db
        .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM entries WHERE deleted_at IS NULL')
        .get();
      const month = sumBetween(period.start, period.end);

      return {
        currency: account.currency,
        period,
        balance: account.opening + total,
        spentMonth: month.spent,
        earnedMonth: month.earned,
        netMonth: month.earned - month.spent,
        netTotal: total,
      };
    },
  };
}
