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
