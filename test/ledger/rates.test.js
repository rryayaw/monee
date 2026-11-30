import test from 'node:test';
import assert from 'node:assert/strict';
import { today } from '../../ledger.js';
import { normalizeRate } from '../../ledger/rates.js';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '0' });
  return t;
}

test('rates are kept as exact decimal text', () => {
  assert.equal(normalizeRate('0.92'), '0.92');
  assert.equal(normalizeRate('0149.800'), '149.8');
  assert.equal(normalizeRate(' 1 '), '1');
  assert.equal(normalizeRate('0.00006329'), '0.00006329');
  for (const bad of ['0', '0.000', '-1', '1,5', '1.123456789', 'abc', '']) {
    assert.equal(normalizeRate(bad), null, bad);
  }
});

test('there are no rates and no last-updated date until you add some', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.deepEqual(ledger.rates.get(), { updatedAt: null, showConverted: null, rates: [] });
  } finally {
    cleanup();
  }
});

test('saving rates replaces the list in order and stamps today', () => {
  const { ledger, cleanup } = setUp();
  try {
    const saved = ledger.rates.save([
      { code: 'eur', perUnit: '0.92' },
      { code: 'GBP', perUnit: '0.79' },
      { code: 'JPY', perUnit: '149.80' },
    ]);
    assert.equal(saved.updatedAt, today());
    assert.deepEqual(saved.rates, [
      { code: 'EUR', name: 'Euro', perUnit: '0.92' },
      { code: 'GBP', name: 'British pound', perUnit: '0.79' },
      { code: 'JPY', name: 'Japanese yen', perUnit: '149.8' },
    ]);
    assert.deepEqual(ledger.rates.save([{ code: 'GBP', perUnit: '0.8' }]).rates.map((r) => r.code), ['GBP']);
  } finally {
    cleanup();
  }
});

test('bad rates are rejected per row', () => {
  const { ledger, cleanup } = setUp();
  try {
    try {
      ledger.rates.save([
        { code: 'USD', perUnit: '1' },
        { code: 'EUR', perUnit: '0' },
        { code: 'EUR', perUnit: '0.9' },
        { code: 'ZZZ', perUnit: '2' },
      ]);
      assert.fail('expected an error');
    } catch (err) {
      assert.deepEqual(Object.keys(err.fields).sort(), [
        'rates.0.code',
        'rates.1.perUnit',
        'rates.2.code',
        'rates.3.code',
      ]);
    }
  } finally {
    cleanup();
  }
});

test('a second display currency must have a rate, and is cleared when its rate goes', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.throws(() => ledger.rates.setShowConverted('EUR'), /Add a rate/);
    ledger.rates.save([{ code: 'EUR', perUnit: '0.92' }]);
    assert.equal(ledger.rates.setShowConverted('eur').showConverted, 'EUR');
    assert.equal(ledger.rates.save([{ code: 'EUR', perUnit: '0.93' }]).showConverted, 'EUR');
    assert.equal(ledger.rates.save([]).showConverted, null);
    assert.equal(ledger.rates.setShowConverted(null).showConverted, null);
  } finally {
    cleanup();
  }
});

test('ledger amounts convert with the saved rate', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.rates.save([{ code: 'JPY', perUnit: '149.80' }]);
    assert.equal(ledger.rates.convert(248160, 'JPY'), 371744);
    assert.equal(ledger.rates.convert(100, 'EUR'), null, 'no rate, no conversion');
  } finally {
    cleanup();
  }
});
