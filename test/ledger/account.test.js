import test from 'node:test';
import assert from 'node:assert/strict';
import { today } from '../../ledger.js';
import { tempLedger } from '../helpers.js';

test('setup records the currency, starting balance and its date', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.equal(ledger.account.get(), null);
    const account = ledger.account.setup({ currency: 'usd', opening: '1500', openingDay: '2026-11-01' });
    assert.deepEqual(account, { currency: 'USD', opening: 150000, openingDay: '2026-11-01' });
    assert.throws(() => ledger.account.setup({ currency: 'EUR', opening: '1' }), /already set up/);
  } finally {
    cleanup();
  }
});

test('setup defaults the starting date to today and validates input', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    try {
      ledger.account.setup({ currency: 'XXX', openingDay: '2999-01-01' });
      assert.fail('expected an error');
    } catch (err) {
      assert.deepEqual(Object.keys(err.fields).sort(), ['currency', 'openingDay']);
    }
    assert.equal(ledger.account.setup({ currency: 'JPY', opening: '5000' }).openingDay, today());
  } finally {
    cleanup();
  }
});

test('changing the starting balance moves the balance but not income', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    ledger.account.setup({ currency: 'USD', opening: '100', openingDay: '2026-11-01' });
    const updated = ledger.account.setOpening({ opening: '250.50' });
    assert.equal(updated.opening, 25050);
    assert.equal(updated.openingDay, '2026-11-01', 'the date is kept when not given');
    assert.equal(ledger.state().balance, 25050);
    assert.equal(ledger.state().monthIncome, 0);
    assert.throws(() => ledger.account.setOpening({ opening: '1.234' }), /decimal/);
  } finally {
    cleanup();
  }
});
