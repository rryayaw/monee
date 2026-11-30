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
    assert.throws(() => openLedger(dir), /newer version of Monee/);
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
