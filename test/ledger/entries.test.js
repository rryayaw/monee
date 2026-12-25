import test from 'node:test';
import assert from 'node:assert/strict';
import { today } from '../../ledger.js';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '1500' });
  return t;
}

const catId = (ledger, kind, name) => ledger.categories.list(kind).find((c) => c.name === name).id;

test('a purchase is stored as a negative amount with its category and details', () => {
  const { ledger, cleanup } = setUp();
  try {
    const food = catId(ledger, 'purchase', 'Food & drink');
    const e = ledger.entries.create({
      kind: 'purchase',
      amount: '4.50',
      title: ' Coffee ',
      categoryId: food,
      day: today(),
      time: '09:40',
      note: 'oat milk',
    });
    assert.equal(e.kind, 'purchase');
    assert.equal(e.amount, -450);
    assert.equal(e.title, 'Coffee');
    assert.equal(e.categoryId, food);
    assert.equal(e.categoryName, 'Food & drink');
    assert.equal(e.time, '09:40');
    assert.equal(e.note, 'oat milk');
    assert.ok(e.createdAt);
    assert.deepEqual(ledger.entries.get(e.id), e);
  } finally {
    cleanup();
  }
});

test('income is positive, and a missing category or title falls back sensibly', () => {
  const { ledger, cleanup } = setUp();
  try {
    const e = ledger.entries.create({ kind: 'income', amount: '350', day: today() });
    assert.equal(e.amount, 35000);
    assert.equal(e.categoryId, ledger.categories.otherId('income'));
    assert.equal(e.title, 'Other', 'empty What uses the category name');
    assert.equal(e.time, null);
    assert.equal(e.note, null);
  } finally {
    cleanup();
  }
});

test('earlier titles come back once each, newest first, with their last category and amount', () => {
  const { ledger, cleanup } = setUp();
  try {
    const food = catId(ledger, 'purchase', 'Food & drink');
    const fun = catId(ledger, 'purchase', 'Fun');
    const add = (title, amount, day, categoryId, kind = 'purchase') => ledger.entries.create({ kind, title, amount, day, categoryId });
    add('Coffee', '3', '2026-01-05', food);
    add('coffee', '3.50', '2026-02-05', fun);
    add('Cinema', '12', '2026-01-20', fun);
    add('', '9', '2026-03-01', null); // called "Other": nothing was typed or chosen
    add('Pay', '900', '2026-01-25', null, 'income');
    const gone = add('Mistake', '1', '2026-03-02', food);
    ledger.entries.remove(gone.id);

    assert.deepEqual(ledger.entries.titles({ kind: 'purchase' }), [
      { title: 'coffee', categoryId: fun, amount: 350 },
      { title: 'Cinema', categoryId: fun, amount: 1200 },
    ]);
    assert.deepEqual(ledger.entries.titles({ kind: 'income' }).map((t) => t.title), ['Pay']);
    assert.throws(() => ledger.entries.titles({ kind: 'transfer' }), (err) => Boolean(err.fields.kind));
    assert.throws(() => ledger.entries.titles(), (err) => Boolean(err.fields.kind));
  } finally {
    cleanup();
  }
});

test('invalid input is rejected with a message per field', () => {
  const { ledger, cleanup } = setUp();
  try {
    const salary = catId(ledger, 'income', 'Salary');
    try {
      ledger.entries.create({
        kind: 'purchase',
        amount: '0',
        categoryId: salary,
        day: '2999-01-01',
        time: '25:00',
        title: 'x'.repeat(61),
      });
      assert.fail('expected an error');
    } catch (err) {
      assert.equal(err.name, 'InputError');
      assert.deepEqual(Object.keys(err.fields).sort(), ['amount', 'categoryId', 'day', 'time', 'title']);
    }
    assert.throws(() => ledger.entries.create({ kind: 'gift', amount: '1', day: today() }), /Purchase or Income/);
  } finally {
    cleanup();
  }
});

test('entries can be edited, including switching between purchase and income', () => {
  const { ledger, cleanup } = setUp();
  try {
    const e = ledger.entries.create({ kind: 'purchase', amount: '10', title: 'Gift', day: today() });
    const gifts = catId(ledger, 'income', 'Gifts');
    const updated = ledger.entries.update(e.id, {
      kind: 'income',
      amount: '12.25',
      title: 'Gift back',
      categoryId: gifts,
      day: today(),
    });
    assert.equal(updated.amount, 1225);
    assert.equal(updated.categoryName, 'Gifts');
    assert.equal(updated.createdAt, e.createdAt, 'logging time is unchanged by edits');
    assert.throws(() => ledger.entries.update(9999, { kind: 'income', amount: '1', day: today() }), /no longer exists/);
  } finally {
    cleanup();
  }
});

test('deleted entries disappear and can be restored', () => {
  const { ledger, cleanup } = setUp();
  try {
    const e = ledger.entries.create({ kind: 'purchase', amount: '2', title: 'Parking', day: today() });
    assert.equal(ledger.entries.remove(e.id).title, 'Parking');
    assert.equal(ledger.entries.get(e.id), null);
    assert.throws(() => ledger.entries.remove(e.id), /no longer exists/);
    assert.equal(ledger.entries.restore(e.id).id, e.id);
    assert.throws(() => ledger.entries.restore(e.id), /can’t be brought back/);
  } finally {
    cleanup();
  }
});

test('entries need a ledger to be set up first', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.throws(() => ledger.entries.create({ kind: 'purchase', amount: '1', day: today() }), /Set up/);
  } finally {
    cleanup();
  }
});
