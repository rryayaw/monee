import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrTerminal, formatBits } from '../../cli/qr.js';

const finderAt = (m, x0, y0) => {
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      if (m[y0 + y][x0 + x] !== (ring !== 2)) return false;
    }
  }
  return true;
};

test('picks the smallest version that fits', () => {
  assert.equal(qrMatrix('hi').length, 21); // version 1
  assert.equal(qrMatrix('https://my-mac.tail1234.ts.net').length, 29); // version 3
  assert.equal(qrMatrix('y'.repeat(213)).length, 57); // version 10
  assert.throws(() => qrMatrix('y'.repeat(214)), /Too long/);
});

test('has the three finder patterns, timing lines and a valid format', () => {
  const m = qrMatrix('https://my-mac.tail1234.ts.net');
  const n = m.length;
  assert.ok(finderAt(m, 0, 0) && finderAt(m, n - 7, 0) && finderAt(m, 0, n - 7));
  for (let i = 8; i < n - 8; i++) {
    assert.equal(m[6][i], i % 2 === 0);
    assert.equal(m[i][6], i % 2 === 0);
  }
  // Read the format bits back from beside the top-left finder.
  let bits = 0;
  const read = [];
  for (let i = 0; i <= 5; i++) read.push(m[i][8]);
  read.push(m[7][8], m[8][8], m[8][7]);
  for (let i = 9; i < 15; i++) read.push(m[8][14 - i]);
  read.forEach((b, i) => (bits |= Number(b) << i));
  assert.ok([...Array(8).keys()].some((mask) => formatBits(mask) === bits));
  assert.equal(m[n - 8][8], true); // the dark module
});

test('is the same every time and draws in the terminal', () => {
  assert.deepEqual(qrMatrix('abc'), qrMatrix('abc'));
  const lines = qrTerminal('hi').split('\n');
  assert.equal(lines.length, Math.ceil((21 + 4) / 2));
  assert.ok(lines.every((l) => l.startsWith('\x1b[30;107m') && l.endsWith('\x1b[0m')));
});
