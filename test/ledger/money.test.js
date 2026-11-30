import test from 'node:test';
import assert from 'node:assert/strict';
import { convertMinor } from '../../ledger/money.js';

test('conversion is exact and rounds half away from zero', () => {
  // $24.50 at 0.92 EUR = €22.54
  assert.equal(convertMinor(2450, 2, 2, '0.92'), 2254);
  // $1,500.00 at 149.8 JPY = ¥224,700
  assert.equal(convertMinor(150000, 2, 0, '149.8'), 224700);
  // ¥1,000 at 0.0067 USD = $6.70
  assert.equal(convertMinor(1000, 0, 2, '0.0067'), 670);
  // $0.01 at 0.5 = €0.005 → €0.01; negatives mirror
  assert.equal(convertMinor(1, 2, 2, '0.5'), 1);
  assert.equal(convertMinor(-1, 2, 2, '0.5'), -1);
  assert.equal(convertMinor(-450, 2, 2, '0.92'), -414);
  // a classic floating-point trap: 0.1 + 0.2 style rates stay exact
  assert.equal(convertMinor(1000000003, 2, 2, '0.3'), 300000001);
});
