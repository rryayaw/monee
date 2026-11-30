import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENCIES, currency } from '../../ledger/currencies.js';
import { digits } from '../../ledger/money.js';

test('the currency list has unique ISO codes with names, symbols and decimals', () => {
  const codes = CURRENCIES.map((c) => c.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const c of CURRENCIES) {
    assert.match(c.code, /^[A-Z]{3}$/);
    assert.ok(c.name && c.symbol);
    assert.ok([0, 2].includes(c.digits));
  }
});

test('v1 currencies are still supported with the same decimals', () => {
  assert.deepEqual(
    ['USD', 'EUR', 'GBP', 'IDR', 'JPY'].map((c) => digits.get(c)),
    [2, 2, 2, 0, 0],
  );
  assert.equal(currency('cad').name, 'Canadian dollar');
  assert.equal(currency('XXX'), null);
});
