import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, openSync, closeSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { InputError } from './ledger/errors.js';
import { digits } from './ledger/money.js';
import { migrate } from './ledger/schema.js';
import { makeAccount } from './ledger/account.js';
import { makeCategories } from './ledger/categories.js';
import { makeEntries } from './ledger/entries.js';
import { makeRecurring } from './ledger/recurring.js';
import { makeRates } from './ledger/rates.js';
import { makeSummary } from './ledger/summary.js';
import { makeHistory } from './ledger/history.js';
import { makeCalendar } from './ledger/calendar.js';
import { makeBackup } from './ledger/backup-v2.js';
import { makeCopies } from './ledger/copies.js';
import { makeSettings } from './ledger/settings.js';
import { makeLogos } from './ledger/logos.js';
import { makeLock } from './ledger/lock.js';
import { csvSafeTextCell } from './ledger/backup.js';
import { CADENCES, today, isValidDay, advanceRecurringDate } from './ledger/dates.js';

export { InputError, digits, CADENCES, today, isValidDay, advanceRecurringDate, csvSafeTextCell };

// Opens (or creates) the ledger in `dir` and returns one object per area:
// account, categories, entries, recurring, settings, rates, summary,
// history, calendar, logos, backup, copies (daily ones) and lock (the optional app password). See ledger/*.js for what each can do.
// Makes the ledger file readable by its owner only. Created empty with that
// mode first so it is never briefly readable by others; existing files (and
// SQLite's -wal/-shm side files, which copy the main file's mode) are fixed
// too. The folder itself is only locked down when Monee creates it, since a
// MONEE_DATA_DIR may be a folder the user shares with other things.
function privateFile(file) {
  if (!existsSync(file)) closeSync(openSync(file, 'a', 0o600));
  for (const f of [file, `${file}-wal`, `${file}-shm`]) {
    try {
      chmodSync(f, 0o600);
    } catch {
      // missing side file, or a file system without Unix permissions (Windows)
    }
  }
}

export function openLedger(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'ledger.db');
  privateFile(file);
  const db = new DatabaseSync(file);
  try {
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }

  const account = makeAccount(db);
  const getAccount = account.get;
  const categories = makeCategories(db);
  const entries = makeEntries(db, { categories, getAccount });
  const recurring = makeRecurring(db, { categories, entries, getAccount });
  const settings = makeSettings(db, { getAccount });
  const rates = makeRates(db, { getAccount });
  const summary = makeSummary(db, { getAccount, settings });
  const history = makeHistory(db);
  const logos = makeLogos(db, { getAccount, recurring });
  const calendar = makeCalendar(db, { getAccount, recurring, logos });
  const backup = makeBackup(db, { history });
  const copies = makeCopies(dir, { backup });
  const lock = makeLock(db);

  return {
    close: () => db.close(),
    account,
    categories,
    entries,
    recurring,
    settings,
    rates,
    summary,
    history,
    calendar,
    logos,
    backup,
    copies,
    lock,
  };
}
