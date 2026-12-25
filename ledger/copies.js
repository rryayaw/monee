import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { failFields } from './errors.js';
import { today, isValidDay } from './dates.js';

// Daily copies of the ledger, kept in `backups/` beside it. They're ordinary
// backup files, so any of them can also be restored by hand. They help after
// a mistake, not after losing the disk.
export const KEEP = 7;
const NAME = /^monee-backup-(\d{4}-\d{2}-\d{2})\.json$/;

export function makeCopies(dir, { backup }) {
  const folder = join(dir, 'backups');
  const fileOf = (day) => join(folder, `monee-backup-${day}.json`);
  let failed = false;

  // The days there's a copy for, newest first. Other files are left alone.
  function days() {
    let names = [];
    try {
      names = readdirSync(folder);
    } catch {
      // no copies yet
    }
    return names
      .map((name) => NAME.exec(name)?.[1])
      .filter((day) => day && isValidDay(day))
      .sort()
      .reverse();
  }

  // Backups differ in when they were made even if nothing else changed.
  const contents = (data) => JSON.stringify({ ...data, exported_at: null });
  function sameAs(day, data) {
    try {
      return contents(JSON.parse(readFileSync(fileOf(day), 'utf8'))) === contents(data);
    } catch {
      return false; // unreadable, so not worth keeping instead of a new one
    }
  }

  return {
    status: () => ({ days: days(), failed }),

    // Saves today's copy unless there is one. If nothing changed since the
    // last copy, that one is given today's date instead, so a quiet week
    // doesn't push out the older, different ones. A full disk or a read-only
    // folder never stops monee: it returns false, and status() says so.
    save(day = today()) {
      try {
        const [last] = days();
        if (last && last >= day) return true;
        const data = backup.export();
        if (!data) return true; // not set up yet
        if (last && sameAs(last, data)) {
          renameSync(fileOf(last), fileOf(day));
        } else {
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          const draft = join(folder, `.${process.pid}.tmp`);
          try {
            writeFileSync(draft, `${JSON.stringify(data)}\n`, { mode: 0o600 });
            renameSync(draft, fileOf(day)); // whole or not at all
          } catch (err) {
            rmSync(draft, { force: true });
            throw err;
          }
          for (const old of days().slice(KEEP)) rmSync(fileOf(old), { force: true });
        }
        failed = false;
      } catch {
        failed = true;
      }
      return !failed;
    },

    // Replaces the ledger with the copy from `day`.
    restore(day) {
      if (!isValidDay(day) || !days().includes(day)) failFields({ backup: 'That copy no longer exists.' });
      return backup.restore(readFileSync(fileOf(day), 'utf8'));
    },

    // Removes every copy, for "Delete all data".
    clear() {
      for (const day of days()) rmSync(fileOf(day), { force: true });
      failed = false;
    },
  };
}
