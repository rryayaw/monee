import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger, today } from '../../ledger.js';
import { addDays } from '../../ledger/summary.js';
import { tempDir, tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '5000', openingDay: '2026-01-10' });
  return t;
}

const log = (ledger, kind, amount, day, title, extra = {}) =>
  ledger.entries.create({ kind, amount, day, title, time: '10:00', ...extra });
const item = (ledger, title, amount, nextDay, extra = {}) =>
  ledger.recurring.create({ kind: 'purchase', title, amount, cadence: 'monthly', nextDay, ...extra });

const THIS_MONTH = today().slice(0, 7);
// The 15th, n months from now: always a real date, and never in this month unless n is 0.
const inMonths = (n) => {
  const [y, m] = THIS_MONTH.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 15)).toISOString().slice(0, 10);
};

test('the History calendar adds up each day without recurring purchases', () => {
  const { ledger, cleanup } = setUp();
  try {
    log(ledger, 'purchase', '4.50', '2026-02-03', 'Coffee');
    log(ledger, 'purchase', '20', '2026-02-03', 'Groceries');
    log(ledger, 'income', '350', '2026-02-05', 'Freelance');
    log(ledger, 'purchase', '7', '2026-03-01', 'March');
    ledger.entries.remove(log(ledger, 'purchase', '99', '2026-02-03', 'Deleted').id);
    ledger.recurring.confirm(item(ledger, 'Rent', '900', '2026-02-03').id);
    ledger.recurring.confirm(item(ledger, 'Netflix', '18', '2026-02-20').id);
    ledger.recurring.confirm(item(ledger, 'Salary', '2400', '2026-02-05', { kind: 'income' }).id);

    const feb = ledger.calendar.history({ month: '2026-02' });
    assert.deepEqual(feb.days, {
      '2026-02-03': { spent: 2450, earned: 0, count: 2, income: [] },
      '2026-02-05': { spent: 0, earned: 275000, count: 2, income: ['Salary', 'Freelance'] },
    });
    assert.equal(feb.spent, 2450);
    assert.equal(feb.earned, 275000, 'recurring income still counts');
    // The balance and the full history are untouched by what the calendar leaves out.
    assert.equal(ledger.summary.totals({ start: '2026-02-01', end: '2026-02-28' }).spentMonth, 94250);
  } finally {
    cleanup();
  }
});

test('the History calendar reaches back to the first entry, even before the starting day', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.equal(ledger.calendar.history().first, '2026-01');
    log(ledger, 'purchase', '5', '2025-11-30', 'Backdated');
    const now = ledger.calendar.history();
    assert.deepEqual([now.month, now.first, now.last], [THIS_MONTH, '2025-11', THIS_MONTH]);
  } finally {
    cleanup();
  }
});

test('calendars refuse bad months and months they cannot show', () => {
  const { ledger, cleanup } = setUp();
  try {
    for (const month of ['2026-13', '2026-1', 'nope', '2026-02-01', 7]) {
      assert.throws(() => ledger.calendar.history({ month }), /Please check|valid month/i);
      assert.throws(() => ledger.calendar.recurring({ month }), /Please check|valid month/i);
    }
    assert.throws(() => ledger.calendar.history({ month: inMonths(1).slice(0, 7) }));
    assert.throws(() => ledger.calendar.recurring({ month: inMonths(25).slice(0, 7) }));
    assert.equal(ledger.calendar.recurring({ month: inMonths(24).slice(0, 7) }).items.length, 0);
  } finally {
    cleanup();
  }
});

test('the Recurring calendar works out dates still to come', () => {
  const { ledger, cleanup } = setUp();
  try {
    const month = inMonths(2).slice(0, 7);
    item(ledger, 'Rent', '900', inMonths(1));
    item(ledger, 'Salary', '2400', inMonths(2), { kind: 'income' });
    item(ledger, 'Lesson', '20', `${month}-01`, { cadence: 'weekly' });
    const paused = item(ledger, 'Paused', '5', `${month}-02`);
    ledger.recurring.setActive(paused.id, false);

    const cal = ledger.calendar.recurring({ month });
    assert.deepEqual(
      cal.items.filter((i) => i.title !== 'Lesson').map((i) => [i.title, i.day, i.status, i.next]),
      [
        ['Salary', inMonths(2), 'due', true],
        ['Rent', inMonths(2), 'due', false],
      ].sort((a, b) => a[1].localeCompare(b[1])),
    );
    const lessons = cal.items.filter((i) => i.title === 'Lesson').map((i) => i.day);
    assert.deepEqual(lessons.slice(0, 4), [0, 7, 14, 21].map((n) => addDays(`${month}-01`, n)));
    assert.equal(cal.toPay, 90000 + 2000 * lessons.length);
    assert.equal(cal.toReceive, 240000);
    assert.deepEqual([cal.paid, cal.received], [0, 0]);
  } finally {
    cleanup();
  }
});

test('month-end bills stay on the last day in the Recurring calendar', () => {
  const { ledger, cleanup } = setUp();
  try {
    // A bill due on the 31st, looked at in months of every length.
    const year = Number(THIS_MONTH.slice(0, 4)) + 1;
    item(ledger, 'Rent', '900', `${year}-01-31`);
    const last = (m) => new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
    for (const m of [2, 3, 4]) {
      const cal = ledger.calendar.recurring({ month: last(m).slice(0, 7) });
      assert.deepEqual(cal.items.map((i) => i.day), [last(m)]);
    }
  } finally {
    cleanup();
  }
});

test('confirming ticks the due date, and undoing or deleting the entry clears it', () => {
  const { ledger, cleanup } = setUp();
  try {
    const rent = item(ledger, 'Rent', '900', '2026-02-03');
    const { entry } = ledger.recurring.confirm(rent.id);
    assert.equal(entry.recurring, true);
    const [tick] = ledger.calendar.recurring({ month: '2026-02' }).items;
    assert.deepEqual([tick.day, tick.status, tick.itemId, tick.entry.id], ['2026-02-03', 'confirmed', rent.id, entry.id]);
    assert.equal(ledger.calendar.recurring({ month: '2026-02' }).paid, 90000);

    ledger.entries.remove(entry.id);
    assert.deepEqual(ledger.calendar.recurring({ month: '2026-02' }).items, []);
    ledger.entries.restore(entry.id);
    assert.equal(ledger.calendar.recurring({ month: '2026-02' }).items.length, 1);
  } finally {
    cleanup();
  }
});

test('a bill confirmed early is ticked on its due date, not on the day it was paid', () => {
  const { ledger, cleanup } = setUp();
  try {
    const due = inMonths(1);
    const { entry } = ledger.recurring.confirm(item(ledger, 'Rent', '900', due).id);
    assert.equal(entry.day, today());
    const cal = ledger.calendar.recurring({ month: due.slice(0, 7) });
    assert.deepEqual(cal.items.map((i) => [i.day, i.status]), [[due, 'confirmed']]);
    assert.equal(ledger.calendar.history().spent, 0);
  } finally {
    cleanup();
  }
});

test('dates still waiting from past months show in the current month only', () => {
  const { ledger, cleanup } = setUp();
  try {
    item(ledger, 'Rent', '900', inMonths(-1), { cadence: 'yearly' });
    const now = ledger.calendar.recurring();
    assert.deepEqual(now.earlier.map((i) => [i.title, i.day, i.status, i.next]), [['Rent', inMonths(-1), 'overdue', true]]);
    assert.equal(now.toPay, 90000);
    assert.equal(now.first, inMonths(-1).slice(0, 7));
    const before = ledger.calendar.recurring({ month: inMonths(-1).slice(0, 7) });
    assert.deepEqual([before.items.length, before.earlier.length], [1, 0]);
  } finally {
    cleanup();
  }
});

test('deleting a recurring item keeps its past bills recurring, and a new item does not inherit them', () => {
  const { ledger, cleanup } = setUp();
  try {
    const gym = item(ledger, 'Gym', '30', '2026-02-03');
    const { entry } = ledger.recurring.confirm(gym.id);
    ledger.recurring.remove(gym.id);
    const other = item(ledger, 'Phone', '15', '2026-04-03');
    assert.equal(other.id, gym.id, 'SQLite gives the freed id to the next item');
    const [tick] = ledger.calendar.recurring({ month: '2026-02' }).items;
    assert.deepEqual([tick.title, tick.itemId], ['Gym', null]);
    assert.equal(ledger.entries.get(entry.id).recurring, true);
    assert.equal(ledger.calendar.history({ month: '2026-02' }).spent, 0);
  } finally {
    cleanup();
  }
});

test('history can leave out purchases from recurring items', () => {
  const { ledger, cleanup } = setUp();
  try {
    log(ledger, 'purchase', '4', '2026-02-03', 'Coffee');
    ledger.recurring.confirm(item(ledger, 'Rent', '900', '2026-02-03').id);
    ledger.recurring.confirm(item(ledger, 'Salary', '2400', '2026-02-04', { kind: 'income' }).id);
    const feb = { start: '2026-02-01', end: '2026-02-28' };
    assert.deepEqual(ledger.history.list(feb).entries.map((e) => e.title), ['Salary', 'Coffee', 'Rent']);
    const page = ledger.history.list({ ...feb, hideRecurring: true });
    assert.deepEqual(page.entries.map((e) => e.title), ['Salary', 'Coffee']);
    assert.equal(page.total, 2);
    assert.equal(page.dayTotals['2026-02-03'], -400);
  } finally {
    cleanup();
  }
});

test('an older ledger marks bills it already confirmed, but not purchases typed into Log', () => {
  const { dir, cleanup } = tempDir();
  try {
    const first = openLedger(dir);
    first.account.setup({ currency: 'USD', opening: '0' });
    const rent = item(first, 'Rent', '900', '2026-02-03');
    first.recurring.confirm(rent.id);
    log(first, 'purchase', '900', '2026-02-10', 'rent'); // typed in, so it has a time
    log(first, 'income', '50', '2026-02-11', 'Rent', { time: null }); // the other direction
    log(first, 'purchase', '3', '2026-02-12', 'Coffee', { time: null }); // no such item
    first.close();

    // Undo migration 14, as a 2.2.0 ledger would be.
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec('ALTER TABLE entries DROP COLUMN recurring_id; ALTER TABLE entries DROP COLUMN due_day; ALTER TABLE entries DROP COLUMN outside_allowance; ALTER TABLE recurring DROP COLUMN outside_allowance; PRAGMA user_version = 13');
    db.close();

    const ledger = openLedger(dir);
    const feb = { start: '2026-02-01', end: '2026-02-28' };
    assert.deepEqual(
      ledger.history.list(feb).entries.map((e) => [e.title, e.day, e.recurring]),
      [
        ['Coffee', '2026-02-12', false],
        ['Rent', '2026-02-11', false],
        ['rent', '2026-02-10', false],
        ['Rent', '2026-02-03', true],
      ],
    );
    assert.equal(ledger.calendar.recurring({ month: '2026-02' }).items[0].itemId, rent.id);
    ledger.close();
  } finally {
    cleanup();
  }
});
