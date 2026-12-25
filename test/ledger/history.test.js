import test from 'node:test';
import assert from 'node:assert/strict';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  const { ledger } = t;
  ledger.account.setup({ currency: 'USD', opening: '0', openingDay: '2026-10-01' });
  const id = (kind, name) => ledger.categories.list(kind).find((c) => c.name === name).id;
  const add = (kind, amount, day, title, cat, extra = {}) =>
    ledger.entries.create({ kind, amount, day, title, categoryId: cat && id(kind, cat), ...extra });
  add('purchase', '4.50', '2026-11-28', 'Coffee', 'Food & drink', { time: '09:40' });
  add('purchase', '64.20', '2026-11-28', 'Groceries', 'Groceries', { time: '09:12', note: 'Fresh Market' });
  add('income', '350', '2026-11-27', 'Freelance logo job', 'Freelance');
  add('purchase', '20', '2026-11-26', 'Bus card top-up', 'Transport');
  add('purchase', '7', '2026-10-31', 'Last month', 'Fun');
  const gone = add('purchase', '1', '2026-11-25', 'Deleted', 'Fun');
  ledger.entries.remove(gone.id);
  return { ...t, id };
}

const NOV = { start: '2026-11-01', end: '2026-11-30' };

test('lists the month newest first, by day then time', () => {
  const { ledger, cleanup } = setUp();
  try {
    const page = ledger.history.list(NOV);
    assert.deepEqual(
      page.entries.map((e) => e.title),
      ['Coffee', 'Groceries', 'Freelance logo job', 'Bus card top-up'],
    );
    assert.equal(page.total, 4);
    assert.equal(page.hasMore, false);
    assert.deepEqual(page.dayTotals, { '2026-11-28': -6870, '2026-11-27': 35000, '2026-11-26': -2000 });
  } finally {
    cleanup();
  }
});

test('pages with limit and offset', () => {
  const { ledger, cleanup } = setUp();
  try {
    const first = ledger.history.list({ ...NOV, limit: 3 });
    assert.equal(first.entries.length, 3);
    assert.equal(first.hasMore, true);
    const rest = ledger.history.list({ ...NOV, limit: 3, offset: 3 });
    assert.deepEqual(rest.entries.map((e) => e.title), ['Bus card top-up']);
    assert.equal(rest.hasMore, false);
  } finally {
    cleanup();
  }
});

test('filters by type and category, and searches title, note and category', () => {
  const { ledger, cleanup, id } = setUp();
  try {
    const titles = (opts) => ledger.history.list({ ...NOV, ...opts }).entries.map((e) => e.title);
    assert.deepEqual(titles({ type: 'income' }), ['Freelance logo job']);
    assert.equal(titles({ type: 'purchase' }).length, 3);
    assert.deepEqual(titles({ categoryId: id('purchase', 'Transport') }), ['Bus card top-up']);
    assert.deepEqual(titles({ q: 'fresh' }), ['Groceries'], 'matches the note');
    assert.deepEqual(titles({ q: 'food' }), ['Coffee'], 'matches the category name');
    assert.deepEqual(titles({ q: '%' }), [], 'wildcards are literal');

    const found = ledger.history.list({ ...NOV, type: 'purchase', limit: 1 });
    const all = ledger.history.list({ ...NOV, type: 'purchase' }).entries;
    assert.equal(found.net, all.reduce((sum, e) => sum + e.amount, 0), 'the net covers every match, not just this page');
    assert.equal(ledger.history.list({ ...NOV, q: '%' }).net, 0);
  } finally {
    cleanup();
  }
});

test('bad history queries are rejected', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.throws(() => ledger.history.list({ start: 'x', end: NOV.end }), /start date/);
    assert.throws(() => ledger.history.list({ ...NOV, type: 'gifts' }), /All, Purchases or Income/);
    assert.throws(() => ledger.history.list({ ...NOV, limit: 500 }), /1 to 200/);
  } finally {
    cleanup();
  }
});
