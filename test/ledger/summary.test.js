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
