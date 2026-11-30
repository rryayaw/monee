import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CATEGORIES } from '../../ledger/schema.js';
import { tempLedger } from '../helpers.js';

test('a new ledger is seeded with default purchase and income categories', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    const purchase = ledger.categories.list('purchase').map((c) => c.name);
    const income = ledger.categories.list('income').map((c) => c.name);
    assert.deepEqual(purchase, [...DEFAULT_CATEGORIES.purchase, 'Other']);
    assert.deepEqual(income, [...DEFAULT_CATEGORIES.income, 'Other']);
  } finally {
    cleanup();
  }
});

test('each kind has exactly one Other category, listed last', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    for (const kind of ['purchase', 'income']) {
      const list = ledger.categories.list(kind);
      assert.equal(list.filter((c) => c.isOther).length, 1);
      assert.equal(list.at(-1).isOther, true);
      assert.equal(ledger.categories.otherId(kind), list.at(-1).id);
    }
  } finally {
    cleanup();
  }
});

test('listing an unknown kind is rejected', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.throws(() => ledger.categories.list('savings'), /Purchase or Income/);
  } finally {
    cleanup();
  }
});

test('new categories are added before Other', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    const pets = ledger.categories.create({ kind: 'purchase', name: '  Pets  ' });
    assert.equal(pets.name, 'Pets');
    const names = ledger.categories.list('purchase').map((c) => c.name);
    assert.deepEqual(names.slice(-2), ['Pets', 'Other']);
  } finally {
    cleanup();
  }
});

test('category names must be present, short and unique within their kind', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.throws(() => ledger.categories.create({ kind: 'purchase', name: ' ' }), /Enter a category name/);
    assert.throws(
      () => ledger.categories.create({ kind: 'purchase', name: 'x'.repeat(31) }),
      /30 characters/,
    );
    assert.throws(() => ledger.categories.create({ kind: 'purchase', name: 'groceries' }), /already/);
    // the same name is fine under the other kind
    assert.equal(ledger.categories.create({ kind: 'income', name: 'Groceries' }).kind, 'income');
  } finally {
    cleanup();
  }
});

test('categories can be renamed, but Other cannot', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    const fun = ledger.categories.list('purchase').find((c) => c.name === 'Fun');
    assert.equal(ledger.categories.rename(fun.id, 'Going out').name, 'Going out');
    assert.equal(ledger.categories.rename(fun.id, 'going out').name, 'going out');
    const other = ledger.categories.otherId('purchase');
    assert.throws(() => ledger.categories.rename(other, 'Misc'), /can’t be renamed/);
    assert.throws(() => ledger.categories.rename(9999, 'Nope'), /not found/);
  } finally {
    cleanup();
  }
});

test('reorder sets a new order and keeps Other last', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    const ids = ledger.categories
      .list('income')
      .filter((c) => !c.isOther)
      .map((c) => c.id);
    const reversed = [...ids].reverse();
    const list = ledger.categories.reorder('income', reversed);
    assert.deepEqual(
      list.map((c) => c.id),
      [...reversed, ledger.categories.otherId('income')],
    );
    assert.throws(() => ledger.categories.reorder('income', ids.slice(1)), /Refresh/);
    assert.throws(() => ledger.categories.reorder('income', [...ids.slice(1), ids[1]]), /Refresh/);
  } finally {
    cleanup();
  }
});

test('removing a category moves its entries to Other; Other itself stays', async () => {
  const { today } = await import('../../ledger.js');
  const { ledger, cleanup } = tempLedger();
  try {
    ledger.save({ action: 'setup', currency: 'USD', amount: '0' });
    const fun = ledger.categories.list('purchase').find((c) => c.name === 'Fun');
    const kept = ledger.entries.create({ kind: 'purchase', amount: '9', title: 'Cinema', categoryId: fun.id, day: today() });
    const gone = ledger.entries.create({ kind: 'purchase', amount: '3', title: 'Arcade', categoryId: fun.id, day: today() });
    ledger.entries.remove(gone.id);

    const result = ledger.categories.remove(fun.id);
    assert.equal(result.movedEntries, 2, 'deleted entries move too, so Undo lands in Other');
    assert.equal(ledger.categories.get(fun.id), null);
    assert.equal(ledger.entries.get(kept.id).categoryName, 'Other');
    assert.equal(ledger.entries.restore(gone.id).categoryName, 'Other');

    assert.throws(() => ledger.categories.remove(ledger.categories.otherId('purchase')), /can’t be removed/);
  } finally {
    cleanup();
  }
});
