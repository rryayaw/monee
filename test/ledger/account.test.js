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
    assert.equal(ledger.summary.get().balance, 25050);
    assert.equal(ledger.summary.get().earnedMonth, 0);
    assert.throws(() => ledger.account.setOpening({ opening: '1.234' }), /decimal/);
  } finally {
    cleanup();
  }
});

test('changing currency converts every amount at the confirmed rate', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    ledger.account.setup({ currency: 'USD', opening: '1500', openingDay: '2026-11-01' });
    const coffee = ledger.entries.create({ kind: 'purchase', amount: '4.50', title: 'Coffee', day: today() });
    const gone = ledger.entries.create({ kind: 'purchase', amount: '0.01', title: 'Gum', day: today() });
    ledger.entries.remove(gone.id);
    const rent = ledger.recurring.create({
      kind: 'purchase', title: 'Rent', amount: '900', cadence: 'monthly', nextDay: '2026-12-01',
    });
    ledger.settings.update({ allowance: '1800' });
    ledger.rates.save([
      { code: 'EUR', perUnit: '0.92' },
      { code: 'JPY', perUnit: '149.8' },
    ]);
    ledger.rates.setShowConverted('EUR');
    const before = ledger.rates.get().updatedAt;

    const account = ledger.account.changeCurrency({ currency: 'EUR', rate: '0.92' });
    assert.deepEqual(account, { currency: 'EUR', opening: 138000, openingDay: '2026-11-01' });
    assert.equal(ledger.entries.get(coffee.id).amount, -414);
    assert.equal(ledger.entries.restore(gone.id).amount, -1, 'tiny amounts never round to zero');
    assert.equal(ledger.recurring.get(rent.id).amount, 82800);
    assert.equal(ledger.settings.get().allowance, 165600);

    const rates = ledger.rates.get();
    assert.deepEqual(rates.rates, [
      { code: 'JPY', name: 'Japanese yen', perUnit: '162.82608696' },
      { code: 'USD', name: 'US dollar', perUnit: '1.08695652' },
    ]);
    assert.equal(rates.updatedAt, before, 'the last-updated date is kept');
    assert.equal(rates.showConverted, 'USD', 'showing EUR switches to the old currency');
  } finally {
    cleanup();
  }
});

test('changing currency needs a different currency and a valid rate', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    ledger.account.setup({ currency: 'USD', opening: '1' });
    try {
      ledger.account.changeCurrency({ currency: 'USD', rate: '0' });
      assert.fail('expected an error');
    } catch (err) {
      assert.deepEqual(Object.keys(err.fields).sort(), ['currency', 'rate']);
    }
    assert.equal(ledger.account.get().currency, 'USD');
  } finally {
    cleanup();
  }
});
