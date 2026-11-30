import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceRecurringDate, CADENCES } from '../../ledger/dates.js';

test('every 3 months moves three calendar months, keeping the anchor day', () => {
  assert.ok(CADENCES.has('quarterly'));
  assert.equal(advanceRecurringDate('2026-01-15', 'quarterly'), '2026-04-15');
  assert.equal(advanceRecurringDate('2026-11-30', 'quarterly'), '2027-02-28', 'clamps to month end');
  assert.equal(advanceRecurringDate('2027-02-28', 'quarterly', 30), '2027-05-30', 'returns to the anchor');
  assert.equal(advanceRecurringDate('2026-10-31', 'quarterly'), '2027-01-31', 'crosses the year');
});

test('monthly still behaves as before', () => {
  assert.equal(advanceRecurringDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(advanceRecurringDate('2026-12-05', 'monthly'), '2027-01-05');
});

test('unknown cadences explain the choices', () => {
  assert.throws(() => advanceRecurringDate('2026-01-01', 'daily'), /Every 3 months/);
});
