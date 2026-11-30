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
