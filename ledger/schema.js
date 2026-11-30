// Creates the tables on first run and upgrades older databases in place.
export function migrate(db) {
  db.exec(`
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
      amount INTEGER NOT NULL,
      deleted_at TEXT DEFAULT NULL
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
  `);

  // Additive migration for legacy databases created before deleted_at existed
  const entryColumns = db.prepare('PRAGMA table_info(entries)').all();
  if (!entryColumns.some((col) => col.name === 'deleted_at')) {
    db.exec('ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL');
  }
}
