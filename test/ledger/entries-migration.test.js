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
