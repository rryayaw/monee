import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftMonth, lastDay, monthGrid, initials, tintFor, heatLevels } from '../../public/ui/calendar.js';

test('months move across years and know their last day', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(lastDay('2026-02'), '2026-02-28');
  assert.equal(lastDay('2028-02'), '2028-02-29');
  assert.equal(lastDay('2026-12'), '2026-12-31');
});

test('a month page is six weeks starting on a Monday', () => {
  const december = monthGrid('2026-12'); // the 1st is a Tuesday
  assert.equal(december.length, 42);
  assert.equal(december[0], '2026-11-30');
  assert.equal(december[1], '2026-12-01');
  assert.equal(december.at(-1), '2027-01-10');
  assert.equal(monthGrid('2027-02')[0], '2027-02-01', 'starts on a Monday itself');
  assert.equal(monthGrid('2026-11')[6], '2026-11-01', 'starts on a Sunday');
});

test('letter tiles take two letters and always the same tint', () => {
  assert.equal(initials('Piano lesson'), 'PL');
  assert.equal(initials('  Rent '), 'Re');
  assert.equal(initials('X'), 'X');
  assert.equal(initials('🎹 lesson'), '🎹L', 'an emoji stays whole');
  assert.equal(tintFor('Rent'), tintFor('Rent'));
  assert.ok(tintFor('🎹') >= 0 && tintFor('🎹') < 6);
});

test('days are shaded against the month’s average, whatever the currency', () => {
  const days = { a: 100, b: 1000, c: 4000, d: 0 };
  const levels = heatLevels(days);
  assert.deepEqual(levels, { a: 1, b: 1, c: 3 });
  const big = Object.fromEntries(Object.entries(days).map(([k, v]) => [k, v * 15000]));
  assert.deepEqual(heatLevels(big), levels);
  assert.deepEqual(heatLevels({ only: 5 }), { only: 2 });
  assert.deepEqual(heatLevels({}), {});
});
