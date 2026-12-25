import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../../ledger.js';
import { tempLedger, tempDir } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '0' });
  return t;
}

test('settings start with US number format and ISO dates', () => {
  const { ledger, cleanup } = setUp();
  try {
    const s = ledger.settings.get();
    assert.equal(s.numberFormat, 'us');
    assert.equal(s.dateFormat, 'iso');
  } finally {
    cleanup();
  }
});

test('all four number formats can be chosen', () => {
  const { ledger, cleanup } = setUp();
  try {
    for (const f of ['eu', 'space', 'suffix', 'us']) {
      assert.equal(ledger.settings.update({ numberFormat: f }).numberFormat, f);
    }
    assert.throws(() => ledger.settings.update({ numberFormat: 'roman' }), /number formats/);
    assert.throws(() => ledger.settings.update({ colour: 'blue' }), /Unknown setting/);
  } finally {
    cleanup();
  }
});

test('settings can only change once the ledger is set up', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    assert.throws(() => ledger.settings.update({ numberFormat: 'eu' }), /Set up/);
  } finally {
    cleanup();
  }
});

test('Home and allowance settings have sensible defaults', () => {
  const { ledger, cleanup } = setUp();
  try {
    const s = ledger.settings.get();
    assert.equal(s.bigNumber, 'balance');
    assert.equal(s.allowance, null, 'the allowance starts off');
    assert.equal(s.allowanceStartDay, 1);
    assert.equal(s.allowanceRollover, false);
    assert.equal(s.startExpanded, false);
  } finally {
    cleanup();
  }
});

test('the allowance, its start day and rollover can be set and turned off', () => {
  const { ledger, cleanup } = setUp();
  try {
    const s = ledger.settings.update({
      allowance: '1800',
      allowanceStartDay: 15,
      allowanceRollover: true,
      bigNumber: 'allowance_left',
      startExpanded: true,
    });
    assert.equal(s.allowance, 180000);
    assert.equal(s.allowanceStartDay, 15);
    assert.equal(s.allowanceRollover, true);
    assert.equal(s.bigNumber, 'allowance_left');
    assert.equal(s.startExpanded, true);
    assert.equal(ledger.settings.update({ allowance: null }).allowance, null);
  } finally {
    cleanup();
  }
});

test('bad Home and allowance values are rejected', () => {
  const { ledger, cleanup } = setUp();
  try {
    try {
      ledger.settings.update({
        allowance: '0',
        allowanceStartDay: 31,
        allowanceRollover: 'yes',
        bigNumber: 'vibes',
      });
      assert.fail('expected an error');
    } catch (err) {
      assert.deepEqual(Object.keys(err.fields).sort(), [
        'allowance',
        'allowanceRollover',
        'allowanceStartDay',
        'bigNumber',
      ]);
    }
  } finally {
    cleanup();
  }
});

test('Home shows just the big number until more are chosen', () => {
  const { ledger, cleanup } = setUp();
  try {
    const s = ledger.settings.get();
    assert.deepEqual(s.homeMetrics, ['balance']);
    assert.equal(s.homeLayout, 'single');
    assert.equal(s.homeFocus, null);
    assert.deepEqual(ledger.settings.update({ bigNumber: 'net_month' }).homeMetrics, ['net_month']);
  } finally {
    cleanup();
  }
});

test('several Home numbers, a layout and the swipe position are saved; the first is the main one', () => {
  const { ledger, cleanup } = setUp();
  try {
    const s = ledger.settings.update({
      homeMetrics: ['spent_month', 'balance', 'allowance_left'],
      homeLayout: 'swipe',
      homeFocus: 'balance',
    });
    assert.deepEqual(s.homeMetrics, ['spent_month', 'balance', 'allowance_left']);
    assert.equal(s.bigNumber, 'spent_month', 'big_number follows the main number');
    assert.equal(s.homeLayout, 'swipe');
    assert.equal(s.homeFocus, 'balance');
  } finally {
    cleanup();
  }
});

test('bad Home layouts and number lists are rejected', () => {
  const { ledger, cleanup } = setUp();
  try {
    for (const patch of [
      { homeMetrics: [] },
      { homeMetrics: ['balance', 'balance'] },
      { homeMetrics: ['balance', 'vibes'] },
      { homeMetrics: 'balance' },
      { homeLayout: 'carousel' },
      { homeFocus: 'vibes' },
      { constructor: 'x' },
    ]) {
      assert.throws(() => ledger.settings.update(patch), (err) => Object.keys(err.fields).length === 1, JSON.stringify(patch));
    }
  } finally {
    cleanup();
  }
});

test('Home numbers start hidden, and hiding them can be turned off and on', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.equal(ledger.settings.get().hideBalance, true);
    assert.equal(ledger.settings.update({ hideBalance: false }).hideBalance, false);
    assert.equal(ledger.settings.update({ hideBalance: true }).hideBalance, true);
    assert.throws(() => ledger.settings.update({ hideBalance: 'no' }), /on or off/);
    assert.throws(() => ledger.settings.update({ hideBalance: 0 }), /on or off/);
  } finally {
    cleanup();
  }
});

test('an older ledger gains hidden Home numbers and keeps its other settings', () => {
  const { dir, cleanup } = tempDir();
  try {
    const first = openLedger(dir);
    first.account.setup({ currency: 'USD', opening: '0' });
    first.settings.update({ numberFormat: 'eu', startExpanded: true });
    first.close();
    // Undo migrations 13 and 14, as a 2.1.0 ledger would be.
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec('ALTER TABLE entries DROP COLUMN recurring_id; ALTER TABLE entries DROP COLUMN due_day; ALTER TABLE settings DROP COLUMN hide_balance; ALTER TABLE entries DROP COLUMN outside_allowance; ALTER TABLE recurring DROP COLUMN outside_allowance; PRAGMA user_version = 12');
    db.close();
    const ledger = openLedger(dir);
    const s = ledger.settings.get();
    assert.deepEqual([s.hideBalance, s.numberFormat, s.startExpanded], [true, 'eu', true]);
    ledger.close();
  } finally {
    cleanup();
  }
});
