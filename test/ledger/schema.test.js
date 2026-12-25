import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../../ledger.js';
import { SCHEMA_VERSION } from '../../ledger/schema.js';
import { tempDir } from '../helpers.js';

const userVersion = (dir) => {
  const db = new DatabaseSync(join(dir, 'ledger.db'));
  const v = db.prepare('PRAGMA user_version').get().user_version;
  db.close();
  return v;
};

test('a new ledger is stamped with the current schema version', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    assert.equal(userVersion(dir), SCHEMA_VERSION);
  } finally {
    cleanup();
  }
});

test('reopening a ledger does not rerun migrations', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    openLedger(dir).close();
    assert.equal(userVersion(dir), SCHEMA_VERSION);
  } finally {
    cleanup();
  }
});

test('a ledger from a newer Monee is refused instead of damaged', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db.close();
    assert.throws(() => openLedger(dir), /newer version of monee/);
  } finally {
    cleanup();
  }
});

test('entries have columns for title, category, note, time and created_at', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    const cols = db.prepare('PRAGMA table_info(entries)').all().map((c) => c.name);
    db.close();
    for (const col of ['title', 'category_id', 'note', 'time', 'created_at', 'deleted_at']) {
      assert.ok(cols.includes(col), `entries.${col} exists`);
    }
  } finally {
    cleanup();
  }
});

test('recurring items accept the quarterly cadence', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.prepare(
      "INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day) VALUES ('Water', 'expense', 6000, 'quarterly', 1, '2027-01-01')",
    ).run();
    db.close();
  } finally {
    cleanup();
  }
});

test('an older ledger gains bills outside the allowance, with everything still counted', () => {
  const { dir, cleanup } = tempDir();
  try {
    const first = openLedger(dir);
    first.account.setup({ currency: 'USD', opening: '1000' });
    first.settings.update({ allowance: '500' });
    const bill = first.recurring.create({ kind: 'purchase', title: 'Rent', amount: '300', cadence: 'monthly', nextDay: '2026-01-05' });
    first.recurring.confirm(bill.id, { day: '2026-01-05' });
    first.close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec('ALTER TABLE entries DROP COLUMN outside_allowance; ALTER TABLE recurring DROP COLUMN outside_allowance; PRAGMA user_version = 15');
    db.close();

    const ledger = openLedger(dir);
    const s = ledger.summary.get({ day: '2026-01-10' });
    assert.deepEqual([s.balance, s.spentMonth, s.outsideMonth, s.allowance.spent], [70000, 30000, 0, 30000]);
    assert.equal(ledger.recurring.get(bill.id).outsideAllowance, false);
    ledger.close();
    assert.equal(userVersion(dir), SCHEMA_VERSION);
  } finally {
    cleanup();
  }
});
