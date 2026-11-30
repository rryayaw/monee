import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../../ledger.js';
import { tempDir } from '../helpers.js';

// Builds a database exactly as v1 left it: v1 tables, user_version 0.
function writeV1Ledger(dir) {
  const db = new DatabaseSync(join(dir, 'ledger.db'));
  db.exec(`
    CREATE TABLE account (id INTEGER PRIMARY KEY CHECK (id = 1), currency TEXT NOT NULL, opening INTEGER NOT NULL);
    CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1),
      number_format TEXT NOT NULL DEFAULT 'us' CHECK (number_format IN ('us', 'eu')),
      date_format TEXT NOT NULL DEFAULT 'iso' CHECK (date_format IN ('iso', 'dmy', 'mdy', 'short')));
    CREATE TABLE entries (id INTEGER PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL,
      amount INTEGER NOT NULL, deleted_at TEXT DEFAULT NULL);
    INSERT INTO account VALUES (1, 'USD', 150000);
    INSERT INTO settings (id) VALUES (1);
    INSERT INTO entries (day, category, amount) VALUES ('2026-11-02', 'Lunch', -1250);
    INSERT INTO entries (day, category, amount) VALUES ('2026-11-03', 'Paycheck', 200000);
  `);
  db.close();
}

test('v1 entries keep their text as the title and move under Other', () => {
  const { dir, cleanup } = tempDir();
  try {
    writeV1Ledger(dir);
    const ledger = openLedger(dir);
    const purchaseOther = ledger.categories.otherId('purchase');
    const incomeOther = ledger.categories.otherId('income');
    ledger.close();

    const db = new DatabaseSync(join(dir, 'ledger.db'));
    const rows = db.prepare('SELECT category, title, category_id FROM entries ORDER BY id').all();
    db.close();
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      [
        { category: 'Lunch', title: 'Lunch', category_id: purchaseOther },
        { category: 'Paycheck', title: 'Paycheck', category_id: incomeOther },
      ],
    );
  } finally {
    cleanup();
  }
});

test('entries saved through the v1 screens get a title and the Other category', () => {
  const { dir, cleanup } = tempDir();
  try {
    const ledger = openLedger(dir);
    ledger.save({ action: 'setup', currency: 'USD', amount: '100' });
    const added = ledger.save({ action: 'entry', kind: 'expense', amount: '5', category: 'Tea', day: '2026-11-01' });
    ledger.save({
      action: 'entry',
      id: String(added.entry.id),
      kind: 'income',
      amount: '5',
      category: 'Refund',
      day: '2026-11-01',
    });
    const incomeOther = ledger.categories.otherId('income');
    ledger.close();

    const db = new DatabaseSync(join(dir, 'ledger.db'));
    const row = db.prepare('SELECT title, category_id, created_at FROM entries').get();
    db.close();
    assert.equal(row.title, 'Refund');
    assert.equal(row.category_id, incomeOther, 'switching to income moves it to income Other');
    assert.ok(row.created_at);
  } finally {
    cleanup();
  }
});
