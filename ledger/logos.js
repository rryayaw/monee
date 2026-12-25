import { InputError, failFields } from './errors.js';
import { companyFor, isCompany } from './companies.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/x-icon']);
export const MAX_IMAGE_BYTES = 307200;
const RETRY_AFTER = 7 * 86400000; // for a site that had no usable logo

// Company logos for the Recurring calendar. Off until the owner turns them on,
// since getting them is the only thing monee uses the internet for. Kept apart
// from settings, so a backup never carries the choice and a restore never
// changes it. This module only stores them; server/logos.js does the asking.
export function makeLogos(db, { getAccount, recurring }) {
  const isOn = () => Boolean(db.prepare('SELECT 1 FROM logo_access WHERE id = 1').get());

  function clear() {
    db.exec('DELETE FROM logos; DELETE FROM logo_access');
  }

  return {
    isOn,

    // Turning them off also removes the saved ones.
    setOn(on) {
      if (typeof on !== 'boolean') failFields({ on: 'Choose on or off.' });
      if (!getAccount()) throw new InputError('Set up your ledger first.');
      if (on) db.prepare('INSERT OR IGNORE INTO logo_access (id, turned_on_at) VALUES (1, ?)').run(new Date().toISOString());
      else clear();
      return isOn();
    },

    // The company sites still to ask: known names among the recurring items
    // and what they've logged, without a saved logo or a recent try.
    wanted(now = Date.now()) {
      if (!isOn()) return [];
      const logged = db
        .prepare('SELECT DISTINCT title FROM entries WHERE deleted_at IS NULL AND due_day IS NOT NULL')
        .all();
      const domains = new Set([...recurring.list(), ...logged].map((r) => companyFor(r.title)).filter(Boolean));
      for (const row of db.prepare('SELECT domain, image IS NOT NULL AS saved, tried_at FROM logos').all()) {
        if (row.saved || now - Date.parse(row.tried_at) < RETRY_AFTER) domains.delete(row.domain);
      }
      return [...domains];
    },

    // `image` is { type, bytes }, or null when the site had none to use.
    // Ignored if logos were turned off while it was on its way.
    save(domain, image) {
      if (!isCompany(domain)) throw new InputError('Unknown company.');
      if (image && (!IMAGE_TYPES.has(image.type) || !image.bytes?.length || image.bytes.length > MAX_IMAGE_BYTES)) {
        throw new InputError('That isn’t an image monee can use.');
      }
      if (!isOn()) return false;
      db.prepare('INSERT OR REPLACE INTO logos (domain, type, image, tried_at) VALUES (?, ?, ?, ?)').run(
        domain,
        image?.type ?? null,
        image?.bytes ?? null,
        new Date().toISOString(),
      );
      return Boolean(image);
    },

    // The saved logo's domain for each title, for a whole list at once.
    finder() {
      const saved = new Set(db.prepare('SELECT domain FROM logos WHERE image IS NOT NULL').all().map((r) => r.domain));
      return (title) => {
        const domain = saved.size ? companyFor(title) : null;
        return domain && saved.has(domain) ? domain : null;
      };
    },

    get(domain) {
      const row = db.prepare('SELECT type, image FROM logos WHERE domain = ? AND image IS NOT NULL').get(domain);
      return row ? { type: row.type, bytes: Buffer.from(row.image) } : null;
    },
  };
}
