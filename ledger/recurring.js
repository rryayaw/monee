import { InputError, failFields, parsePositiveId } from './errors.js';
import { parseMinor } from './money.js';
import { CADENCES, CADENCE_HINT, advanceRecurringDate, daysInMonth, isValidDay, today } from './dates.js';
import { periodFor } from './summary.js';

const MAX_TITLE = 60;
const MAX_NOTE = 200;

// Stored kinds are v1's 'expense'/'income'; the app speaks 'purchase'/'income'.
const toStored = (kind) => (kind === 'purchase' ? 'expense' : kind);
const fromStored = (kind) => (kind === 'expense' ? 'purchase' : kind);

const SELECT = `
  SELECT r.id, r.title, r.kind, r.amount, r.cadence, r.anchor_day, r.next_day, r.active,
         r.category_id, r.note, r.outside_allowance, c.name AS category_name
    FROM recurring r
    LEFT JOIN categories c ON c.id = r.category_id`;

function toItem(row, todayIso = today()) {
  return {
    id: row.id,
    kind: fromStored(row.kind),
    amount: row.amount,
    title: row.title,
    categoryId: row.category_id,
    categoryName: row.category_name ?? null,
    cadence: row.cadence,
    anchorDay: row.anchor_day,
    nextDay: row.next_day,
    active: row.active === 1,
    note: row.note ?? null,
    outsideAllowance: row.outside_allowance === 1,
    due: row.active === 1 && row.next_day <= todayIso,
  };
}

export function makeRecurring(db, { categories, entries, getAccount }) {
  const requireAccount = () => {
    const account = getAccount();
    if (!account) throw new InputError('Set up your ledger first.');
    return account;
  };

  const find = (id) => {
    const row = db.prepare(`${SELECT} WHERE r.id = ?`).get(id);
    return row ? toItem(row) : null;
  };

  const requireItem = (id) => {
    const n = parsePositiveId(id);
    const item = n ? find(n) : null;
    if (!item) throw new InputError('That recurring item no longer exists.');
    return item;
  };

  function clean(input, currency, existing) {
    const f = input ?? {};
    const fields = {};

    const kind = String(f.kind ?? '').trim();
    if (kind !== 'purchase' && kind !== 'income') fields.kind = 'Choose Purchase or Income.';

    const title = String(f.title ?? '').trim().replace(/\s+/g, ' ');
    if (!title) fields.title = 'Give it a name, like Rent or Salary.';
    else if (title.length > MAX_TITLE) fields.title = `Keep it to ${MAX_TITLE} characters or fewer.`;

    const amountRes = parseMinor(f.amount, currency);
    if (amountRes.error) fields.amount = amountRes.error;
    else if (amountRes.value <= 0) fields.amount = 'Enter an amount greater than zero.';

    let categoryId = null;
    if (f.categoryId === undefined || f.categoryId === null || f.categoryId === '') {
      if (!fields.kind) categoryId = categories.otherId(kind);
    } else {
      const category = categories.get(f.categoryId);
      if (!category || (!fields.kind && category.kind !== kind)) {
        fields.categoryId = 'Choose one of your categories.';
      } else {
        categoryId = category.id;
      }
    }

    const cadence = String(f.cadence ?? '').trim();
    if (!CADENCES.has(cadence)) fields.cadence = CADENCE_HINT;

    const nextDay = String(f.nextDay ?? '').trim();
    if (!isValidDay(nextDay)) fields.nextDay = 'Enter a valid date.';

    const note = String(f.note ?? '').trim();
    if (note.length > MAX_NOTE) fields.note = `Keep the note to ${MAX_NOTE} characters or fewer.`;

    // Left out means unchanged. It only makes sense for money going out.
    const outside = f.outsideAllowance ?? existing?.outsideAllowance ?? false;
    if (typeof outside !== 'boolean') fields.outsideAllowance = 'Choose on or off.';

    if (Object.keys(fields).length > 0) failFields(fields);
    return {
      kind,
      title,
      amount: amountRes.value,
      categoryId,
      cadence,
      nextDay,
      note: note || null,
      outside: kind === 'purchase' && outside ? 1 : 0,
    };
  }

  return {
    // Active items first, soonest due first.
    list() {
      const todayIso = today();
      return db
        .prepare(`${SELECT} ORDER BY r.active DESC, r.next_day ASC, r.id ASC`)
        .all()
        .map((row) => toItem(row, todayIso));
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
          `INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active, category_id, note, outside_allowance)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          v.title,
          toStored(v.kind),
          v.amount,
          v.cadence,
          Number(v.nextDay.slice(8, 10)),
          v.nextDay,
          v.categoryId,
          v.note,
          v.outside,
        );
      return find(Number(res.lastInsertRowid));
    },

    update(id, input) {
      const account = requireAccount();
      const existing = requireItem(id);
      const v = clean(input, account.currency, existing);
      // A new due date also becomes the new anchor day for month-based cadences,
      // unless the caller says which day it's anchored to and that fits the date.
      // Undo needs this: a bill due on the 31st falls on 28 February, and putting
      // that date back must not turn it into a bill due on the 28th.
      const [y, m, d] = v.nextDay.split('-').map(Number);
      const given = Number(input?.anchorDay);
      const fits = Number.isInteger(given) && given >= 1 && given <= 31 && Math.min(given, daysInMonth(y, m)) === d;
      const anchor = v.nextDay === existing.nextDay ? existing.anchorDay : fits ? given : d;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          `UPDATE recurring
              SET title = ?, kind = ?, amount = ?, cadence = ?, anchor_day = ?, next_day = ?, category_id = ?, note = ?,
                  outside_allowance = ?
            WHERE id = ?`,
        ).run(v.title, toStored(v.kind), v.amount, v.cadence, anchor, v.nextDay, v.categoryId, v.note, v.outside, existing.id);
        // Keeping rent out of the allowance after it's paid should still help
        // this month. Months that are over stay as they were.
        if (Boolean(v.outside) !== existing.outsideAllowance) {
          const { startDay } = db.prepare('SELECT allowance_start_day AS startDay FROM settings WHERE id = 1').get() ?? {};
          db.prepare('UPDATE entries SET outside_allowance = ? WHERE recurring_id = ? AND amount < 0 AND day >= ?').run(
            v.outside,
            existing.id,
            periodFor(today(), startDay ?? 1).start,
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return find(existing.id);
    },

    setActive(id, active) {
      requireAccount();
      const item = requireItem(id);
      db.prepare('UPDATE recurring SET active = ? WHERE id = ?').run(active ? 1 : 0, item.id);
      return find(item.id);
    },

    // Entries it logged keep their due date, so they still count as recurring;
    // only the link goes, since SQLite may give the id to a later item.
    remove(id) {
      requireAccount();
      const item = requireItem(id);
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE entries SET recurring_id = NULL WHERE recurring_id = ?').run(item.id);
        db.prepare('DELETE FROM recurring WHERE id = ?').run(item.id);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return item;
    },

    // Only now does the money count: log a real entry and move to the next due date.
    // `amount` and `day` change just this one, for a bill that varies or was
    // paid on another day. The item itself keeps its usual amount.
    confirm(id, { amount, day: paidOn } = {}) {
      const account = requireAccount();
      const fields = {};
      let paid = null;
      if (amount !== undefined) {
        const parsed = parseMinor(amount, account.currency);
        if (parsed.error) fields.amount = parsed.error;
        else if (parsed.value <= 0) fields.amount = 'Enter an amount greater than zero.';
        paid = parsed.value;
      }
      if (paidOn !== undefined) {
        if (!isValidDay(paidOn)) fields.day = 'Enter a valid date.';
        else if (paidOn > today()) fields.day = 'Choose a date no later than today.';
      }
      if (Object.keys(fields).length > 0) failFields(fields);
      db.exec('BEGIN IMMEDIATE');
      try {
        const item = requireItem(id);
        if (!item.active) throw new InputError('Resume this item before confirming it.');
        const todayIso = today();
        const day = paidOn ?? (item.nextDay <= todayIso ? item.nextDay : todayIso);
        const nextDay = advanceRecurringDate(item.nextDay, item.cadence, item.anchorDay);
        const signed = (item.kind === 'purchase' ? -1 : 1) * (paid ?? item.amount);
        const res = db
          .prepare(
            `INSERT INTO entries (day, amount, title, category, category_id, note, created_at, recurring_id, due_day, outside_allowance)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(day, signed, item.title, item.title, item.categoryId, item.note, new Date().toISOString(), item.id, item.nextDay, item.outsideAllowance ? 1 : 0);
        db.prepare('UPDATE recurring SET next_day = ? WHERE id = ?').run(nextDay, item.id);
        db.exec('COMMIT');
        return { entry: entries.get(Number(res.lastInsertRowid)), item: find(item.id), currency: account.currency };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // Not paid or received this time: move on without logging anything.
    skip(id) {
      requireAccount();
      const item = requireItem(id);
      if (!item.active) throw new InputError('Resume this item before skipping it.');
      const nextDay = advanceRecurringDate(item.nextDay, item.cadence, item.anchorDay);
      db.prepare('UPDATE recurring SET next_day = ? WHERE id = ?').run(nextDay, item.id);
      return find(item.id);
    },
  };
}
