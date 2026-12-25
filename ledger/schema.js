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

// Seeded on first run. "Other" is added to each list automatically.
export const DEFAULT_CATEGORIES = Object.freeze({
  purchase: [
    'Food & drink',
    'Groceries',
    'Transport',
    'Bills',
    'Coffee & snacks',
    'Shopping',
    'Fun',
    'Health',
  ],
  income: ['Salary', 'Freelance', 'Gifts', 'Refunds', 'Interest'],
});

// Fills an empty categories table with the defaults (and Other for each kind).
export function seedCategories(db) {
  const insert = db.prepare(
    'INSERT INTO categories (kind, name, position, is_other) VALUES (?, ?, ?, ?)',
  );
  for (const [kind, names] of Object.entries(DEFAULT_CATEGORIES)) {
    names.forEach((name, i) => insert.run(kind, name, i + 1, 0));
    insert.run(kind, 'Other', names.length + 1, 1);
  }
}

const hasColumn = (db, table, column) =>
  db.prepare(`PRAGMA table_info(${table})`).all().some((col) => col.name === column);

export const MIGRATIONS = [
  // 1: soft delete for entries (v1 databases made before Undo existed lack it)
  (db) => {
    if (!hasColumn(db, 'entries', 'deleted_at')) {
      db.exec('ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL');
    }
  },

  // 2: user-managed categories, seeded with defaults
  (db) => {
    db.exec(`
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('purchase', 'income')),
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        is_other INTEGER NOT NULL DEFAULT 0 CHECK (is_other IN (0, 1))
      );
      CREATE UNIQUE INDEX categories_one_other ON categories (kind) WHERE is_other = 1;
    `);
    seedCategories(db);
  },

  // 3: richer entries — what it was, its category, a note, the time and when it was logged
  (db) => {
    db.exec(`
      ALTER TABLE entries ADD COLUMN title TEXT;
      ALTER TABLE entries ADD COLUMN category_id INTEGER REFERENCES categories (id);
      ALTER TABLE entries ADD COLUMN note TEXT;
      ALTER TABLE entries ADD COLUMN time TEXT;
      ALTER TABLE entries ADD COLUMN created_at TEXT;
      CREATE INDEX entries_day ON entries (day);
      CREATE INDEX entries_category ON entries (category_id);
    `);
  },

  // 4: v1 entries had one free-text "category" that was really a description.
  //    Keep it as the title and file the entry under Other.
  (db) => {
    db.exec(`
      UPDATE entries SET title = category WHERE title IS NULL;
      UPDATE entries
         SET category_id = (
           SELECT id FROM categories
            WHERE is_other = 1
              AND kind = CASE WHEN entries.amount > 0 THEN 'income' ELSE 'purchase' END
         )
       WHERE category_id IS NULL;
    `);
  },

  // 5: allow "every 3 months" (quarterly). SQLite can't alter a CHECK, so rebuild the table.
  (db) => {
    db.exec(`
      CREATE TABLE recurring_new (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
        amount INTEGER NOT NULL CHECK (amount > 0),
        cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
        anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
        next_day TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
      );
      INSERT INTO recurring_new SELECT id, title, kind, amount, cadence, anchor_day, next_day, active FROM recurring;
      DROP TABLE recurring;
      ALTER TABLE recurring_new RENAME TO recurring;
    `);
  },

  // 6: recurring items get a category (Other for existing ones) and a note
  (db) => {
    db.exec(`
      ALTER TABLE recurring ADD COLUMN category_id INTEGER REFERENCES categories (id);
      ALTER TABLE recurring ADD COLUMN note TEXT;
      UPDATE recurring
         SET category_id = (
           SELECT id FROM categories
            WHERE is_other = 1
              AND kind = CASE WHEN recurring.kind = 'income' THEN 'income' ELSE 'purchase' END
         );
    `);
  },

  // 7: the date the starting balance was true on ("as of")
  (db) => {
    db.exec('ALTER TABLE account ADD COLUMN opening_day TEXT');
  },

  // 8: four number formats: 1,234.56 / 1.234,56 / 1 234,56 / 1,234.56 $ (rebuild for the CHECK)
  (db) => {
    db.exec(`
      CREATE TABLE settings_new (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        number_format TEXT NOT NULL DEFAULT 'us' CHECK (number_format IN ('us', 'eu', 'space', 'suffix')),
        date_format TEXT NOT NULL DEFAULT 'iso' CHECK (date_format IN ('iso', 'dmy', 'mdy', 'short'))
      );
      INSERT INTO settings_new SELECT id, number_format, date_format FROM settings;
      DROP TABLE settings;
      ALTER TABLE settings_new RENAME TO settings;
    `);
  },

  // 9: Home's big number, the monthly allowance, and whether to open full page
  (db) => {
    db.exec(`
      ALTER TABLE settings ADD COLUMN big_number TEXT NOT NULL DEFAULT 'balance'
        CHECK (big_number IN ('balance', 'allowance_left', 'spent_month', 'earned_month', 'net_month', 'net_total'));
      ALTER TABLE settings ADD COLUMN allowance INTEGER CHECK (allowance IS NULL OR allowance > 0);
      ALTER TABLE settings ADD COLUMN allowance_start_day INTEGER NOT NULL DEFAULT 1
        CHECK (allowance_start_day BETWEEN 1 AND 28);
      ALTER TABLE settings ADD COLUMN allowance_rollover INTEGER NOT NULL DEFAULT 0
        CHECK (allowance_rollover IN (0, 1));
      ALTER TABLE settings ADD COLUMN start_expanded INTEGER NOT NULL DEFAULT 0
        CHECK (start_expanded IN (0, 1));
    `);
  },

  // 10: conversion rates the user types in (never fetched), and when they last changed them
  (db) => {
    db.exec(`
      CREATE TABLE rates (
        code TEXT PRIMARY KEY CHECK (length(code) = 3 AND code = upper(code)),
        per_unit TEXT NOT NULL,
        position INTEGER NOT NULL
      );
      ALTER TABLE settings ADD COLUMN rates_updated_at TEXT;
      ALTER TABLE settings ADD COLUMN show_converted TEXT;
    `);
  },

  // 11: Home can show several numbers: which ones (comma-separated, main first),
  //     how they're laid out, and which one the Swipe layout was left on
  (db) => {
    db.exec(`
      ALTER TABLE settings ADD COLUMN home_metrics TEXT;
      ALTER TABLE settings ADD COLUMN home_layout TEXT NOT NULL DEFAULT 'single'
        CHECK (home_layout IN ('single', 'spotlight', 'tiles', 'swipe'));
      ALTER TABLE settings ADD COLUMN home_focus TEXT;
    `);
  },

  // 12: an optional app password (a salted scrypt hash, never the password itself)
  //     and how long the app may sit idle before it locks again. Kept apart from
  //     settings so backups never carry it and restores never change it.
  (db) => {
    db.exec(`
      CREATE TABLE app_lock (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        idle_minutes INTEGER NOT NULL DEFAULT 15 CHECK (idle_minutes IN (1, 5, 15, 60)),
        changed_at TEXT NOT NULL
      );
    `);
  },

  // 13: Home hides its numbers until you tap the eye (on by default, older ledgers too)
  (db) => {
    db.exec(`
      ALTER TABLE settings ADD COLUMN hide_balance INTEGER NOT NULL DEFAULT 1
        CHECK (hide_balance IN (0, 1));
    `);
  },

  // 14: entries remember the recurring item they came from and the due date they
  //     covered (it can differ from the entry's own day when confirmed early)
  (db) => {
    db.exec(`
      ALTER TABLE entries ADD COLUMN recurring_id INTEGER;
      ALTER TABLE entries ADD COLUMN due_day TEXT;
    `);
    linkRecurringEntries(db);
  },

  // 15: company logos for recurring items, off until turned on (a row in
  //     logo_access), and the ones saved so far. A row without an image is a
  //     site that had none to use.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS logo_access (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        turned_on_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS logos (
        domain TEXT PRIMARY KEY,
        type TEXT,
        image BLOB,
        tried_at TEXT NOT NULL
      );
    `);
  },

  // 16: bills can be kept out of the monthly allowance. Entries keep their own
  //     mark, so earlier months stay as they were when the bill changes.
  (db) => {
    for (const table of ['recurring', 'entries']) {
      db.exec(`
        ALTER TABLE ${table} ADD COLUMN outside_allowance INTEGER NOT NULL DEFAULT 0
          CHECK (outside_allowance IN (0, 1));
      `);
    }
  },
];

// Older entries don't say whether they came from a recurring item. Confirming
// has always logged the item's own name and no time, while anything typed into
// Log gets a time, so a match on both is taken as a confirmed bill or pay.
// Also used when restoring backups made before entries kept the link.
export function linkRecurringEntries(db) {
  db.exec(`
    UPDATE entries
       SET due_day = day,
           recurring_id = (
             SELECT MIN(r.id) FROM recurring r
              WHERE lower(r.title) = lower(entries.title)
                AND (r.kind = 'income') = (entries.amount > 0)
           )
     WHERE due_day IS NULL
       AND time IS NULL
       AND EXISTS (
             SELECT 1 FROM recurring r
              WHERE lower(r.title) = lower(entries.title)
                AND (r.kind = 'income') = (entries.amount > 0)
           )
  `);
}

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db) {
  db.exec(BASELINE);
  let version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `This ledger was saved by a newer version of monee (schema ${version}). Update monee to open it.`,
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
