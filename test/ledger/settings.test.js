import test from 'node:test';
import assert from 'node:assert/strict';
import { tempLedger } from '../helpers.js';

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
