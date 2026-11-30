import test from 'node:test';
import assert from 'node:assert/strict';
import { money, convert, toAmountText, shortDate, dayMonth, monthYear } from '../../public/format.js';

const USD = { code: 'USD', symbol: '$', digits: 2 };
const JPY = { code: 'JPY', symbol: '¥', digits: 0 };
const CHF = { code: 'CHF', symbol: 'CHF', digits: 2 };

test('money follows the four number formats', () => {
  assert.equal(money(123456, USD, 'us'), '$1,234.56');
  assert.equal(money(123456, USD, 'eu'), '$1.234,56');
  assert.equal(money(123456, USD, 'space'), '$1 234,56');
  assert.equal(money(123456, USD, 'suffix'), '1,234.56 $');
});

test('money signs, zero-decimal currencies and letter symbols', () => {
  assert.equal(money(-450, USD), '−$4.50');
  assert.equal(money(35000, USD, 'us', { signed: true }), '+$350.00');
  assert.equal(money(0, USD, 'us', { signed: true }), '$0.00');
  assert.equal(money(224700, JPY), '¥224,700');
  assert.equal(money(1200, CHF), 'CHF 12.00');
  assert.equal(money(1200, USD, 'us', { symbol: false }), '12.00');
});

test('convert matches the server rounding', () => {
  assert.equal(convert(2450, 2, 2, '0.92'), 2254);
  assert.equal(convert(-450, 2, 2, '0.92'), -414);
  assert.equal(convert(150000, 2, 0, '149.8'), 224700);
});

test('typed amounts become API amount text', () => {
  assert.equal(toAmountText('1,234.5'), '1234.50');
  assert.equal(toAmountText('1.234,5', 'eu'), '1234.50');
  assert.equal(toAmountText('12'), '12.00');
  assert.equal(toAmountText('12', 'us', 0), '12');
  assert.equal(toAmountText('4.567'), null);
  assert.equal(toAmountText('abc'), null);
  assert.equal(toAmountText(''), null);
});

test('dates read like the designs', () => {
  assert.equal(shortDate('2026-11-28'), 'Sat 28 Nov');
  assert.equal(dayMonth('2026-12-01', 2026), '1 Dec');
  assert.equal(dayMonth('2027-01-15', 2026), '15 Jan 2027');
  assert.equal(monthYear('2026-11-01'), 'November 2026');
});
