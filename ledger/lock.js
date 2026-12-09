import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { failFields } from './errors.js';

const scrypt = promisify(scryptCb);

// The optional app password. Only a salted scrypt hash is stored, in its own
// table (see migration 12), never in settings or backups.
//
// Rules follow NIST SP 800-63B: at least 8 characters, long passphrases
// allowed (up to 128), any characters including spaces and emoji, no forced
// mix of symbols or digits, and the most common passwords refused. Text is
// NFKC-normalised first so the same password typed on another keyboard matches.

export const MIN_LENGTH = 8;
export const MAX_LENGTH = 128;
export const IDLE_MINUTES = [1, 5, 15, 60];

// scrypt cost from the OWASP password storage cheat sheet (N=2^16, r=8, p=2,
// about 64 MiB). Saved with each hash so it can be raised later.
const COST = { N: 2 ** 16, r: 8, p: 2 };
const KEY_BYTES = 32;
const SALT_BYTES = 16;

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword',
  '12345678', '123456789', '1234567890', '0987654321', '87654321', '11111111', '00000000',
  '12341234', '11223344', '12121212', 'qwertyui', 'qwertyuiop', 'qwerty123', 'qwerty12',
  'asdfghjk', 'asdfghjkl', '1q2w3e4r', '1qaz2wsx', 'zaq12wsx', 'abcd1234', 'abc12345',
  'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'whatever',
  'trustno1', 'letmein1', 'welcome1', 'welcome123', 'monkey123', 'dragon123', 'changeme',
  'admin123', 'administrator', 'monee123', 'moneemonee', 'money123', 'moneymoney',
]);

const normalize = (text) => text.normalize('NFKC');

// Checks a new password and returns it normalised, or throws an InputError for `field`.
export function checkNewPassword(raw, field = 'password') {
  if (typeof raw !== 'string' || raw.length === 0) failFields({ [field]: 'Enter a password.' });
  const text = normalize(raw);
  const length = [...text].length;
  if (length < MIN_LENGTH) failFields({ [field]: `Use at least ${MIN_LENGTH} characters.` });
  if (length > MAX_LENGTH) failFields({ [field]: `Use ${MAX_LENGTH} characters or fewer.` });
  if (COMMON.has(text.toLowerCase()) || /^(.)\1+$/u.test(text)) {
    failFields({ [field]: 'That password is too easy to guess. Try a few words together.' });
  }
  return text;
}

async function derive(text, salt, { N, r, p }) {
  return scrypt(text, salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
}

export async function hashPassword(text) {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(text, salt, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyHash(raw, stored) {
  if (typeof raw !== 'string' || raw.length === 0 || [...raw].length > MAX_LENGTH * 4) return false;
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isSafeInteger)) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (expected.length !== KEY_BYTES) return false;
  const key = await derive(normalize(raw), salt, { N, r, p });
  return timingSafeEqual(key, expected);
}

export function makeLock(db) {
  const row = () => db.prepare('SELECT password_hash, idle_minutes FROM app_lock WHERE id = 1').get();
  const now = () => new Date().toISOString();

  return {
    // { enabled, idleMinutes }. idleMinutes is the default (15) when off.
    status() {
      const r = row();
      return { enabled: Boolean(r), idleMinutes: r ? r.idle_minutes : 15 };
    },

    // True only when a password is set and `password` matches it.
    async verify(password) {
      const r = row();
      if (!r) return false;
      return verifyHash(password, r.password_hash);
    },

    // Sets or replaces the password. The caller checks the current one first.
    async setPassword(password, { idleMinutes } = {}) {
      const text = checkNewPassword(password);
      const hash = await hashPassword(text);
      const minutes = idleMinutes === undefined ? this.status().idleMinutes : checkIdle(idleMinutes);
      db.prepare(
        `INSERT INTO app_lock (id, password_hash, idle_minutes, changed_at) VALUES (1, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET password_hash = excluded.password_hash,
           idle_minutes = excluded.idle_minutes, changed_at = excluded.changed_at`,
      ).run(hash, minutes, now());
      return this.status();
    },

    setIdleMinutes(minutes) {
      const m = checkIdle(minutes);
      if (!row()) failFields({ idleMinutes: 'Set a password first.' });
      db.prepare('UPDATE app_lock SET idle_minutes = ? WHERE id = 1').run(m);
      return this.status();
    },

    // Turns the password off. The caller checks the current one first
    // (or it's the `monee --reset-password` command run on this computer).
    remove() {
      db.prepare('DELETE FROM app_lock').run();
      return this.status();
    },
  };
}

function checkIdle(minutes) {
  if (!IDLE_MINUTES.includes(minutes)) {
    failFields({ idleMinutes: `Lock after must be one of ${IDLE_MINUTES.join(', ')} minutes.` });
  }
  return minutes;
}
