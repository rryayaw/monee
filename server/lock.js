import { randomBytes, createHash } from 'node:crypto';

// Sessions and sign-in throttling for the optional app password.
//
// - After the right password, the browser gets a random 256-bit token in an
//   HttpOnly, SameSite=Strict cookie. Only its SHA-256 is kept, in memory, so
//   restarting Monee locks it again.
// - A session ends after the chosen idle time, after 12 hours whatever
//   happens, on "Lock now", and for every browser when the password changes.
// - Downloading or replacing the whole ledger needs the password again
//   ("confirmed" within the last 5 minutes; unlocking counts).
// - Wrong passwords are throttled: after 5 in a row each further try waits
//   longer (30 s, 1 min, 2 min … up to 15 min). Only one check runs at a time.

export const COOKIE = 'monee_session';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 20;
const CONFIRM_MS = 5 * 60 * 1000;
const FREE_TRIES = 5;
const FIRST_WAIT_MS = 30 * 1000;
const MAX_WAIT_MS = 15 * 60 * 1000;

const digest = (token) => createHash('sha256').update(token).digest('base64url');

export function readCookie(req, name = COOKIE) {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
    }
  }
  return null;
}

export function makeGuard(ledger, { now = () => Date.now() } = {}) {
  const sessions = new Map(); // digest -> { created, seen }
  let failures = 0;
  let waitUntil = 0;
  let checking = false;

  const idleMs = () => ledger.lock.status().idleMinutes * 60 * 1000;

  function find(req) {
    const token = readCookie(req);
    if (!token) return null;
    const key = digest(token);
    const s = sessions.get(key);
    if (!s) return null;
    const t = now();
    if (t - s.created > MAX_AGE_MS || t - s.seen > idleMs()) {
      sessions.delete(key);
      return null;
    }
    return { key, s };
  }

  const guard = {
    enabled: () => ledger.lock.status().enabled,

    // True when the request may use the ledger. Without a password, always.
    // `touch` keeps the session alive (every gated request does).
    unlocked(req, { touch = false } = {}) {
      if (!guard.enabled()) return true;
      const found = find(req);
      if (found && touch) found.s.seen = now();
      return Boolean(found);
    },

    // True when this browser entered the password in the last 5 minutes.
    // Without a password set, always.
    confirmed(req) {
      if (!guard.enabled()) return true;
      const found = find(req);
      return Boolean(found && now() - found.s.confirmed <= CONFIRM_MS);
    },

    // Marks this browser's session as just confirmed. Call after check() === 'ok'.
    markConfirmed(req) {
      const found = find(req);
      if (found) found.s.confirmed = now();
      return Boolean(found);
    },

    // Starts a new session and sets its cookie on `res`. Any session the
    // request already had is ended first, so a token is never reused.
    open(req, res) {
      guard.close(req, res);
      const token = randomBytes(32).toString('base64url');
      const t = now();
      sessions.set(digest(token), { created: t, seen: t, confirmed: t });
      while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
      const secure = req.viaHttps ? '; Secure' : '';
      res.setHeader(
        'Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE_MS / 1000}${secure}`,
      );
    },

    // Ends this request's session and clears its cookie.
    close(req, res) {
      const token = readCookie(req);
      if (token) sessions.delete(digest(token));
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
    },

    closeAll() {
      sessions.clear();
    },

    // Seconds until another password try is allowed (0 = now).
    retryAfter() {
      return Math.max(0, Math.ceil((waitUntil - now()) / 1000));
    },

    // Checks a password against the saved one, with throttling. Returns
    // 'ok', 'wrong' or 'wait'. Wrong tries count whichever form they came from.
    async check(password) {
      if (checking || guard.retryAfter() > 0) return 'wait';
      checking = true;
      try {
        const ok = await ledger.lock.verify(password);
        if (ok) {
          failures = 0;
          waitUntil = 0;
          return 'ok';
        }
        failures += 1;
        if (failures >= FREE_TRIES) {
          waitUntil = now() + Math.min(FIRST_WAIT_MS * 2 ** (failures - FREE_TRIES), MAX_WAIT_MS);
        }
        return 'wrong';
      } finally {
        checking = false;
      }
    },
  };
  return guard;
}
