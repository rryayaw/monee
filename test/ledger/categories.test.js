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
