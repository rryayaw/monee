import test from 'node:test';
import assert from 'node:assert/strict';
import { money, convert, toAmountText, plainAmount, editText, amountWidth, shortDate, dayMonth, monthYear, compactNumber } from '../../public/format.js';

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

test('an amount survives being shown for editing and saved unchanged, in every format', () => {
  for (const format of ['us', 'eu', 'space', 'suffix']) {
    for (const [minor, digits] of [[1234, 2], [5, 2], [90000, 2], [123456789, 2], [-184050, 2], [0, 2], [2000000, 0], [1234, 0]]) {
      const plain = plainAmount(minor, digits);
      assert.equal(toAmountText(editText(plain, format), format, digits), plain, `${minor} in ${format}`);
    }
    for (const rate of ['0.92', '1.085', '15800.5', '0.00006329', '1085']) {
      assert.equal(Number(toAmountText(editText(rate, format), format, 8)), Number(rate), `${rate} in ${format}`);
    }
  }
  assert.equal(editText('12.34', 'eu'), '12,34');
});

test('a decimal typed with the other mark is never read as thousands', () => {
  assert.equal(toAmountText('4,50', 'us'), '4.50');
  assert.equal(toAmountText('4.50', 'eu'), '4.50');
  assert.equal(toAmountText('4.5', 'space'), '4.50');
  assert.equal(toAmountText('0,920', 'us', 8), '0.92000000');
  assert.equal(toAmountText('1,234.56', 'eu'), '1234.56');
  assert.equal(toAmountText('4,50', 'us', 0), null);
});

test('thousands marks count only where they can stand', () => {
  assert.equal(toAmountText('1,234', 'us'), '1234.00');
  assert.equal(toAmountText('1.234', 'eu'), '1234.00');
  assert.equal(toAmountText('1.234', 'us'), null);
  assert.equal(toAmountText('2.000.000', 'eu', 0), '2000000');
  assert.equal(toAmountText('1,00,000.50', 'us'), '100000.50');
  assert.equal(toAmountText('1 234,56', 'space'), '1234.56');
  for (const bad of ['1,23,45', '1.2.3', '1,234,', '.', ',', '1,2,3.4', '12.', '--5', '1.234,567']) assert.equal(toAmountText(bad), null, bad);
});

test('dates read like the designs', () => {
  assert.equal(shortDate('2026-11-28'), 'Sat 28 Nov');
  assert.equal(dayMonth('2026-12-01', 2026), '1 Dec');
  assert.equal(dayMonth('2027-01-15', 2026), '15 Jan 2027');
  assert.equal(monthYear('2026-11-01'), 'November 2026');
});

test('amount width grows with the digits, less for marks', () => {
  assert.ok(amountWidth('21.020.000') > amountWidth('1,404.81'));
  assert.ok(amountWidth('1,404') < amountWidth('14045'));
  assert.equal(amountWidth(''), 0);
});

test('chart axes use short numbers in the chosen format', () => {
  assert.deepEqual([0, 0.25, 50, 750, 1000, 1500, 20000000, 2.5e9].map((n) => compactNumber(n, 'us')), ['0', '0.25', '50', '750', '1K', '1.5K', '20M', '2.5B']);
  assert.equal(compactNumber(1500000, 'eu'), '1,5M');
});
