import test from 'node:test';
import assert from 'node:assert/strict';
import { periodFor, addDays } from '../../ledger/summary.js';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '1500', openingDay: '2026-10-01' });
  return t;
}

const log = (ledger, kind, amount, day, title = 'x') =>
  ledger.entries.create({ kind, amount, day, title });

test('periods follow the chosen start day, across months and years', () => {
  assert.deepEqual(periodFor('2026-11-28'), { start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(periodFor('2026-11-28', 15), { start: '2026-11-15', end: '2026-12-14' });
  assert.deepEqual(periodFor('2026-11-03', 15), { start: '2026-10-15', end: '2026-11-14' });
  assert.deepEqual(periodFor('2027-01-05', 15), { start: '2026-12-15', end: '2027-01-14' });
  assert.deepEqual(periodFor('2028-02-10'), { start: '2028-02-01', end: '2028-02-29' });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('balance, this month and net since start', () => {
  const { ledger, cleanup } = setUp();
  try {
    log(ledger, 'purchase', '64.20', '2026-11-28');
    log(ledger, 'purchase', '4.50', '2026-11-27');
    log(ledger, 'income', '350', '2026-11-27');
    log(ledger, 'purchase', '100', '2026-10-30'); // last month
    const gone = log(ledger, 'purchase', '999', '2026-11-20');
    ledger.entries.remove(gone.id);

    const s = ledger.summary.get({ day: '2026-11-28' });
    assert.deepEqual(s.period, { start: '2026-11-01', end: '2026-11-30' });
    assert.equal(s.balance, 150000 - 6420 - 450 + 35000 - 10000);
    assert.equal(s.spentMonth, 6870);
    assert.equal(s.earnedMonth, 35000);
    assert.equal(s.netMonth, 35000 - 6870);
    assert.equal(s.netTotal, 35000 - 6870 - 10000, 'net since start leaves out the starting balance');
  } finally {
    cleanup();
  }
});

test('there is no summary before setup', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.equal(ledger.summary.get(), null);
  } finally {
    cleanup();
  }
});

test('no allowance means no allowance figures', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.equal(ledger.summary.get({ day: '2026-11-28' }).allowance, null);
  } finally {
    cleanup();
  }
});

test('allowance left and daily pace for the current month', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.settings.update({ allowance: '1800' });
    log(ledger, 'purchase', '1187.60', '2026-11-10');
    log(ledger, 'income', '500', '2026-11-11'); // income doesn't refill the allowance
    const a = ledger.summary.get({ day: '2026-11-28' }).allowance;
    assert.equal(a.amount, 180000);
    assert.equal(a.carried, 0);
    assert.equal(a.spent, 118760);
    assert.equal(a.left, 61240);
    assert.equal(a.daysInPeriod, 30);
    assert.equal(a.daysLeft, 3);
    assert.equal(a.dailyPace, 6000);
    assert.equal(a.perDayLeft, 20413);
  } finally {
    cleanup();
  }
});

test('overspending shows a negative amount left and nothing per day', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.settings.update({ allowance: '100' });
    log(ledger, 'purchase', '150', '2026-11-02');
    const a = ledger.summary.get({ day: '2026-11-28' }).allowance;
    assert.equal(a.left, -5000);
    assert.equal(a.perDayLeft, 0);
  } finally {
    cleanup();
  }
});

test('rollover carries unused allowance from earlier months', () => {
  const { ledger, cleanup } = setUp(); // started 2026-10-01
  try {
    ledger.settings.update({ allowance: '1000', allowanceRollover: true });
    log(ledger, 'income', '1000', '2026-10-01'); // enough money that the balance doesn't cap what's left
    log(ledger, 'purchase', '700', '2026-10-15'); // October: 300 unused
    log(ledger, 'purchase', '200', '2026-11-05');
    const a = ledger.summary.get({ day: '2026-11-28' }).allowance;
    assert.equal(a.carried, 30000);
    assert.equal(a.left, 100000 + 30000 - 20000);
    ledger.settings.update({ allowanceRollover: false });
    assert.equal(ledger.summary.get({ day: '2026-11-28' }).allowance.carried, 0);
  } finally {
    cleanup();
  }
});

test('spending by category is biggest first with shares', () => {
  const { ledger, cleanup } = setUp();
  try {
    const id = (kind, name) => ledger.categories.list(kind).find((c) => c.name === name).id;
    ledger.entries.create({ kind: 'purchase', amount: '75', day: '2026-11-02', categoryId: id('purchase', 'Bills') });
    ledger.entries.create({ kind: 'purchase', amount: '20', day: '2026-11-03', categoryId: id('purchase', 'Groceries') });
    ledger.entries.create({ kind: 'purchase', amount: '5', day: '2026-11-04', categoryId: id('purchase', 'Groceries') });
    ledger.entries.create({ kind: 'purchase', amount: '50', day: '2026-10-04', categoryId: id('purchase', 'Fun') });
    ledger.entries.create({ kind: 'income', amount: '350', day: '2026-11-04', categoryId: id('income', 'Freelance') });

    const period = ledger.summary.periodFor('2026-11-28');
    const spent = ledger.summary.byCategory('purchase', period);
    assert.deepEqual(
      spent.map((c) => [c.name, c.total, c.share]),
      [
        ['Bills', 7500, 0.75],
        ['Groceries', 2500, 0.25],
      ],
    );
    assert.deepEqual(
      ledger.summary.byCategory('income', period).map((c) => [c.name, c.total]),
      [['Freelance', 35000]],
    );
  } finally {
    cleanup();
  }
});

test('last month is compared up to the same day, or in full once this month is over', () => {
  const { ledger, cleanup } = setUp(); // started 2026-10-01
  try {
    log(ledger, 'purchase', '10', '2026-10-05');
    log(ledger, 'purchase', '20', '2026-10-28');
    log(ledger, 'income', '500', '2026-10-28');
    assert.deepEqual(ledger.summary.before('2026-11-10', '2026-11-10'), {
      period: { start: '2026-10-01', end: '2026-10-10' }, whole: false, spent: 1000, earned: 0,
    });
    assert.deepEqual(ledger.summary.before('2026-11-01', '2026-12-05'), {
      period: { start: '2026-10-01', end: '2026-10-31' }, whole: true, spent: 3000, earned: 50000,
    });
    // a longer month never reaches past the end of a shorter one
    assert.equal(ledger.summary.before('2027-03-01', '2027-03-30').period.end, '2027-02-28');
    assert.equal(ledger.summary.before('2026-10-15', '2026-11-10'), null, 'nothing before the first month');
    assert.equal(ledger.summary.before('2027-01-15', '2026-12-25'), null, 'not for months still to come');
  } finally {
    cleanup();
  }
});

test('daily spending covers every day of the period', () => {
  const { ledger, cleanup } = setUp();
  try {
    log(ledger, 'purchase', '10', '2026-11-03');
    log(ledger, 'purchase', '2.50', '2026-11-03');
    log(ledger, 'income', '99', '2026-11-03');
    const days = ledger.summary.dailySpend(ledger.summary.periodFor('2026-11-28'));
    assert.equal(days.length, 30);
    assert.deepEqual(days[0], { day: '2026-11-01', spent: 0 });
    assert.deepEqual(days[2], { day: '2026-11-03', spent: 1250 });
  } finally {
    cleanup();
  }
});

test('allowance left never shows more than the balance', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    // This month's 2,000 already received and counted in the starting balance; plan set to 4,000.
    ledger.account.setup({ currency: 'USD', opening: '2000', openingDay: '2026-12-01' });
    ledger.settings.update({ allowance: '4000' });
    log(ledger, 'purchase', '332.69', '2026-12-01');
    const a = ledger.summary.get({ day: '2026-12-01' }).allowance;
    assert.equal(a.planned, 400000 - 33269);
    assert.equal(a.left, 200000 - 33269, 'capped at the balance');
    assert.equal(a.limitedByBalance, true);
    assert.equal(a.perDayLeft, Math.floor((200000 - 33269) / 31));

    // A plan within what you have isn't touched.
    ledger.settings.update({ allowance: '2000' });
    const b = ledger.summary.get({ day: '2026-12-01' }).allowance;
    assert.equal(b.left, 200000 - 33269);
    assert.equal(b.limitedByBalance, false);
  } finally {
    cleanup();
  }
});
