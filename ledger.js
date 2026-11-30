import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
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
import { makeBackup } from './ledger/backup-v2.js';
import { makeSettings } from './ledger/settings.js';
import { csvSafeTextCell } from './ledger/backup.js';
import { CADENCES, today, isValidDay, advanceRecurringDate } from './ledger/dates.js';

export { InputError, digits, CADENCES, today, isValidDay, advanceRecurringDate, csvSafeTextCell };

// Opens (or creates) the ledger in `dir` and returns one object per area:
// account, categories, entries, recurring, settings, rates, summary,
// history and backup. See ledger/*.js for what each can do.
export function openLedger(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'ledger.db'));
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
  const backup = makeBackup(db);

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
    backup,
  };
}
