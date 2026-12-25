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
                COALESCE(-SUM(CASE WHEN amount < 0 THEN amount END), 0) AS spent,
                COALESCE(-SUM(CASE WHEN amount < 0 AND outside_allowance = 1 THEN amount END), 0) AS outside
           FROM entries
          WHERE deleted_at IS NULL AND day BETWEEN ? AND ?`,
      )
      .get(start, end);

  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

  // Where History starts: entries can be older than the starting balance.
  const firstDay = () => {
    const { first } = db.prepare('SELECT MIN(day) AS first FROM entries WHERE deleted_at IS NULL').get();
    return [getAccount()?.openingDay, first, today()].filter(Boolean).sort()[0];
  };

  // Unused (or overspent) allowance from every finished period since the ledger began.
  function carriedOver(amount, startDay, firstDay, current) {
    let carried = 0;
    let p = periodFor(firstDay, startDay);
    for (let i = 0; i < 600 && p.start < current.start; i++) {
      const { spent, outside } = sumBetween(p.start, p.end);
      carried += amount - (spent - outside);
      p = periodFor(addDays(p.end, 1), startDay);
    }
    return carried;
  }

  function allowanceFor(s, period, day, spent, openingDay, balance) {
    if (!s.allowance) return null;
    const carried = s.allowanceRollover
      ? carriedOver(s.allowance, s.allowanceStartDay, openingDay ?? day, period)
      : 0;
    const available = s.allowance + carried;
    // What the plan still allows. You can't spend money you don't have, so
    // when the balance is lower, that's what's really left.
    const planned = available - spent;
    const limitedByBalance = balance < planned;
    const left = limitedByBalance ? balance : planned;
    const daysInPeriod = daysBetween(period.start, period.end);
    const daysLeft = daysBetween(day, period.end);
    return {
      amount: s.allowance,
      carried,
      spent,
      planned,
      left,
      limitedByBalance,
      daysInPeriod,
      daysLeft,
      // The usual daily budget (the dashed line on Home's chart)…
      dailyPace: Math.round(s.allowance / daysInPeriod),
      // …and what's left per day for the rest of this period, today included.
      perDayLeft: left > 0 ? Math.floor(left / daysLeft) : 0,
    };
  }

  return {
    periodFor: (day = today()) => periodFor(day, settings.get().allowanceStartDay ?? 1),

    // Spent, earned and net for any date range (both ends included), in the
    // same shape as get()'s month totals so History can show either.
    totals({ start, end }) {
      const { spent, earned } = sumBetween(start, end);
      return { period: { start, end }, spentMonth: spent, earnedMonth: earned, netMonth: earned - spent };
    },

    // The month before the one containing `day`, to compare with: up to the
    // same point while that month is still going, all of it once it's over.
    // Null when the ledger doesn't cover it from its first day.
    before(day, now = today()) {
      const startDay = settings.get().allowanceStartDay ?? 1;
      const period = periodFor(day, startDay);
      if (period.start > now) return null;
      const last = periodFor(addDays(period.start, -1), startDay);
      if (last.start < firstDay()) return null;
      const whole = period.end <= now;
      const same = addDays(last.start, daysBetween(period.start, now) - 1);
      const end = whole || same > last.end ? last.end : same;
      const { spent, earned } = sumBetween(last.start, end);
      return { period: { start: last.start, end }, whole, spent, earned };
    },

    // Totals per category for a period, biggest first, with each one's share (0–1).
    byCategory(kind, { start, end }) {
      const sign = kind === 'income' ? '>' : '<';
      const rows = db
        .prepare(
          `SELECT c.id, c.name, ABS(SUM(e.amount)) AS total
             FROM entries e
             JOIN categories c ON c.id = e.category_id
            WHERE e.deleted_at IS NULL AND e.amount ${sign} 0 AND e.day BETWEEN ? AND ?
            GROUP BY c.id
            ORDER BY total DESC, c.position`,
        )
        .all(start, end);
      const sum = rows.reduce((acc, r) => acc + r.total, 0);
      return rows.map((r) => ({
        categoryId: r.id,
        name: r.name,
        total: r.total,
        share: sum ? r.total / sum : 0,
      }));
    },

    // Spending for every day of a period, zero-filled, for the Home chart.
    // `outside` is the part of it in bills kept out of the allowance.
    dailySpend({ start, end }) {
      const byDay = new Map(
        db
          .prepare(
            `SELECT day, -SUM(amount) AS spent, -SUM(amount * outside_allowance) AS outside FROM entries
              WHERE deleted_at IS NULL AND amount < 0 AND day BETWEEN ? AND ?
              GROUP BY day`,
          )
          .all(start, end)
          .map((r) => [r.day, r]),
      );
      const days = [];
      for (let d = start; d <= end; d = addDays(d, 1)) {
        const { spent = 0, outside = 0 } = byDay.get(d) ?? {};
        days.push({ day: d, spent, ...(outside > 0 && { outside }) });
      }
      return days;
    },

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

      const balance = account.opening + total;
      return {
        currency: account.currency,
        period,
        firstDay: firstDay(),
        balance,
        spentMonth: month.spent,
        // …of which bills kept out of the allowance
        outsideMonth: month.outside,
        earnedMonth: month.earned,
        netMonth: month.earned - month.spent,
        netTotal: total,
        allowance: allowanceFor(s, period, day, month.spent - month.outside, account.openingDay, balance),
      };
    },
  };
}
