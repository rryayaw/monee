// Creates the tables on first run and upgrades older databases in place.
//
// The v1 tables below are the baseline. Every later change is a numbered
// step in MIGRATIONS; PRAGMA user_version records how many steps a database
// has already run, so each step runs exactly once.

const BASELINE = `
  CREATE TABLE IF NOT EXISTS account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    currency TEXT NOT NULL,
    opening INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    number_format TEXT NOT NULL DEFAULT 'us' CHECK (number_format IN ('us', 'eu')),
    date_format TEXT NOT NULL DEFAULT 'iso' CHECK (date_format IN ('iso', 'dmy', 'mdy', 'short'))
  );
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY,
    day TEXT NOT NULL,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recurring (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'yearly')),
    anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
    next_day TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  );
`;

const hasColumn = (db, table, column) =>
  db.prepare(`PRAGMA table_info(${table})`).all().some((col) => col.name === column);

export const MIGRATIONS = [
  // 1: soft delete for entries (v1 databases made before Undo existed lack it)
  (db) => {
    if (!hasColumn(db, 'entries', 'deleted_at')) {
      db.exec('ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL');
    }
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db) {
  db.exec(BASELINE);
  let version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `This ledger was saved by a newer version of Monee (schema ${version}). Update Monee to open it.`,
    );
  }
  while (version < SCHEMA_VERSION) {
    db.exec('BEGIN IMMEDIATE');
    try {
      MIGRATIONS[version](db);
      version += 1;
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
