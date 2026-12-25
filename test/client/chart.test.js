import test from 'node:test';
import assert from 'node:assert/strict';
import { chartScale } from '../../public/ui/chart.js';

test('the chart reaches its highest day', () => {
  assert.deepEqual(chartScale([10, 45, 30], null), { cut: false, top: 50 });
  assert.deepEqual(chartScale([10, 20], 60), { cut: false, top: 80 }, 'and shows the daily allowance');
  assert.deepEqual(chartScale([], null), { cut: false, top: 1 });
});

test('one day far above the rest is cut, so the others stay readable', () => {
  assert.deepEqual(chartScale([900, 45, 30], 29), { cut: true, top: 50 });
  assert.equal(chartScale([900, 400], 29).cut, false, 'two high days are not one exception');
  assert.equal(chartScale([900], 29).cut, false, 'nothing else to make room for');
  assert.equal(chartScale([900, 1], 400).cut, false, 'not far above the daily allowance');
});
