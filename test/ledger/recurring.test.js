import test from 'node:test';
import assert from 'node:assert/strict';
import { today } from '../../ledger.js';
import { addDays } from '../../ledger/summary.js';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '1500' });
  return t;
}

const catId = (ledger, kind, name) => ledger.categories.list(kind).find((c) => c.name === name).id;

const rent = (ledger, overrides = {}) =>
  ledger.recurring.create({
    kind: 'purchase',
    title: 'Rent',
    amount: '900',
    categoryId: catId(ledger, 'purchase', 'Bills'),
    cadence: 'monthly',
    nextDay: '2026-01-31',
    note: 'landlord',
    ...overrides,
  });

test('a recurring item keeps its kind, category, cadence and note', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger);
    assert.equal(item.kind, 'purchase');
    assert.equal(item.amount, 90000);
    assert.equal(item.categoryName, 'Bills');
    assert.equal(item.cadence, 'monthly');
    assert.equal(item.anchorDay, 31);
    assert.equal(item.note, 'landlord');
    assert.equal(item.active, true);
    assert.equal(item.due, true, 'a past due date is due');
    assert.deepEqual(ledger.recurring.list().map((r) => r.id), [item.id]);
  } finally {
    cleanup();
  }
});

test('creating a recurring item does not touch the balance', () => {
  const { ledger, cleanup } = setUp();
  try {
    const before = ledger.summary.get().balance;
    rent(ledger);
    assert.equal(ledger.summary.get().balance, before);
  } finally {
    cleanup();
  }
});

test('invalid recurring input is rejected per field', () => {
  const { ledger, cleanup } = setUp();
  try {
    try {
      ledger.recurring.create({ kind: 'income', title: '', amount: '-1', cadence: 'daily', nextDay: 'soon' });
      assert.fail('expected an error');
    } catch (err) {
      assert.deepEqual(Object.keys(err.fields).sort(), ['amount', 'cadence', 'nextDay', 'title']);
    }
    assert.throws(
      () => rent(ledger, { categoryId: catId(ledger, 'income', 'Salary') }),
      /Choose one of your categories/,
    );
  } finally {
    cleanup();
  }
});

test('confirming logs a real entry in the item’s category and moves the due date', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger);
    const { entry, item: after } = ledger.recurring.confirm(item.id);
    assert.equal(entry.amount, -90000);
    assert.equal(entry.title, 'Rent');
    assert.equal(entry.categoryName, 'Bills');
    assert.equal(entry.note, 'landlord');
    assert.equal(entry.day, '2026-01-31', 'an overdue item is logged on its due date');
    assert.equal(after.nextDay, '2026-02-28');
    assert.equal(ledger.summary.get().balance, 150000 - 90000);
  } finally {
    cleanup();
  }
});

test('an item due in the future is logged today when confirmed early', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger, { nextDay: '2999-01-15', kind: 'income', title: 'Pay', categoryId: undefined });
    assert.equal(item.due, false);
    const { entry } = ledger.recurring.confirm(item.id);
    assert.equal(entry.day, today());
    assert.equal(entry.categoryName, 'Other');
  } finally {
    cleanup();
  }
});

test('confirming with another amount or date changes only that one', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger);
    const { entry, item: after } = ledger.recurring.confirm(item.id, { amount: '912.50', day: '2026-02-03' });
    assert.equal(entry.amount, -91250);
    assert.equal(entry.day, '2026-02-03');
    assert.equal(after.amount, 90000, 'the item keeps its usual amount');
    assert.equal(after.nextDay, '2026-02-28', 'and moves on from its due date, not the day it was paid');
    const [due] = ledger.calendar.recurring({ month: '2026-01' }).items;
    assert.equal(due.status, 'confirmed');
    assert.equal(due.day, '2026-01-31');

    const before = ledger.summary.get().balance;
    for (const [bad, field] of [[{ amount: '0' }, 'amount'], [{ amount: 'lots' }, 'amount'], [{ day: '2999-01-01' }, 'day'], [{ day: 'soon' }, 'day']]) {
      assert.throws(() => ledger.recurring.confirm(item.id, bad), (err) => Boolean(err.fields[field]));
    }
    assert.equal(ledger.summary.get().balance, before);
    assert.equal(ledger.recurring.get(item.id).nextDay, '2026-02-28');
  } finally {
    cleanup();
  }
});

test('skip, pause, resume, edit and remove', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger, { cadence: 'quarterly', nextDay: '2026-11-30' });
    assert.equal(ledger.recurring.skip(item.id).nextDay, '2027-02-28');

    assert.equal(ledger.recurring.setActive(item.id, false).active, false);
    assert.throws(() => ledger.recurring.confirm(item.id), /Resume/);
    assert.throws(() => ledger.recurring.skip(item.id), /Resume/);
    assert.equal(ledger.recurring.setActive(item.id, true).active, true);

    const edited = ledger.recurring.update(item.id, {
      kind: 'purchase',
      title: 'Rent (new flat)',
      amount: '950',
      cadence: 'monthly',
      nextDay: '2027-03-01',
    });
    assert.equal(edited.title, 'Rent (new flat)');
    assert.equal(edited.anchorDay, 1, 'a new due date becomes the new anchor');
    assert.equal(edited.categoryName, 'Other');

    assert.equal(ledger.recurring.remove(item.id).id, item.id);
    assert.equal(ledger.recurring.get(item.id), null);
    assert.throws(() => ledger.recurring.remove(item.id), /no longer exists/);
  } finally {
    cleanup();
  }
});

test('removing a category moves recurring items to Other', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger);
    ledger.categories.remove(item.categoryId);
    assert.equal(ledger.recurring.get(item.id).categoryName, 'Other');
  } finally {
    cleanup();
  }
});

test('putting a due date back keeps the day of the month it was anchored to', () => {
  const { ledger, cleanup } = setUp();
  try {
    const item = rent(ledger, { nextDay: '2026-01-31' });
    const feb = ledger.recurring.skip(item.id);
    assert.equal(feb.nextDay, '2026-02-28');
    ledger.recurring.skip(item.id);
    const body = { ...feb, amount: '900' };
    assert.equal(ledger.recurring.update(item.id, body).anchorDay, 31, 'undo restores the 31st');
    assert.equal(ledger.recurring.skip(item.id).nextDay, '2026-03-31');
    // An anchor that doesn't fit the date is ignored.
    assert.equal(ledger.recurring.update(item.id, { ...body, nextDay: '2026-04-10' }).anchorDay, 10);
    assert.equal(ledger.recurring.update(item.id, { ...body, nextDay: '2026-04-30', anchorDay: 99 }).anchorDay, 30);
  } finally {
    cleanup();
  }
});

test('a bill kept out of the allowance still counts as spent, but not against the allowance', () => {
  const { ledger, cleanup } = setUp();
  try {
    const day = today();
    ledger.settings.update({ allowance: '500' });
    const make = (title, amount, more) =>
      ledger.recurring.create({ kind: 'purchase', title, amount, cadence: 'monthly', nextDay: day, ...more });
    const bill = make('Rent', '300', { outsideAllowance: true });
    const gym = make('Gym', '20');
    assert.equal(bill.outsideAllowance, true);
    assert.equal(gym.outsideAllowance, false, 'off unless chosen');
    const before = ledger.summary.get();
    ledger.recurring.confirm(bill.id);
    ledger.recurring.confirm(gym.id);

    const s = ledger.summary.get();
    assert.equal(s.balance, before.balance - 32000);
    assert.equal(s.spentMonth, 32000);
    assert.equal(s.outsideMonth, 30000);
    assert.equal(s.allowance.spent, 2000);
    assert.equal(s.allowance.planned, 48000);
    const spent = ledger.summary.dailySpend({ start: day, end: day });
    assert.deepEqual(spent, [{ day, spent: 32000, outside: 30000 }]);
  } finally {
    cleanup();
  }
});

test('changing whether a bill counts applies to this month, not to earlier ones', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.settings.update({ allowance: '500' });
    const { start } = ledger.summary.periodFor(today());
    const lastMonth = addDays(start, -3);
    const bill = ledger.recurring.create({ kind: 'purchase', title: 'Rent', amount: '300', cadence: 'weekly', nextDay: lastMonth });
    ledger.recurring.confirm(bill.id, { day: lastMonth });
    const { item } = ledger.recurring.confirm(bill.id, { day: today() });
    const edit = (patch) => ledger.recurring.update(bill.id, { ...item, amount: '300', ...patch });

    assert.equal(edit({ outsideAllowance: true }).outsideAllowance, true);
    assert.equal(ledger.summary.get().allowance.spent, 0);
    assert.equal(ledger.summary.get({ day: lastMonth }).outsideMonth, 0, 'the month before is left alone');

    assert.equal(edit({ outsideAllowance: undefined }).outsideAllowance, true, 'left out means unchanged');
    assert.throws(() => edit({ outsideAllowance: 'yes' }), (err) => Boolean(err.fields.outsideAllowance));
    assert.equal(edit({ outsideAllowance: false }).outsideAllowance, false);
    assert.equal(ledger.summary.get().allowance.spent, 30000);

    const pay = ledger.recurring.create({ kind: 'income', title: 'Pay', amount: '900', cadence: 'monthly', nextDay: today(), outsideAllowance: true });
    assert.equal(pay.outsideAllowance, false, 'only for money going out');
  } finally {
    cleanup();
  }
});
