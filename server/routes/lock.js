import { route, HttpError } from '../api.js';
import { failFields } from '../../ledger/errors.js';
import { checkNewPassword } from '../../ledger/lock.js';

// The optional app password. See server/lock.js for sessions and throttling
// and ledger/lock.js for how the password is stored.

const lockState = (ledger, guard, req) => ({
  ...ledger.lock.status(),
  unlocked: guard.unlocked(req),
  retryAfter: guard.retryAfter(),
});

// Checks `password` with throttling, or throws a field error for `field`.
async function requirePassword(guard, res, password, field) {
  const result = await guard.check(typeof password === 'string' ? password : '');
  if (result === 'wait') {
    const seconds = Math.max(1, guard.retryAfter());
    res.setHeader('Retry-After', String(seconds));
    throw new HttpError(429, `Too many tries. Wait ${waitText(seconds)} and try again.`, { retryAfter: seconds });
  }
  if (result !== 'ok') failFields({ [field]: 'That password isn’t right.' });
}

const waitText = (s) => (s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} minute${s > 60 ? 's' : ''}`);

// Whether a password is set and whether this browser is unlocked. Always open.
route('GET', '/lock', ({ ledger, guard, req }) => lockState(ledger, guard, req), { open: true });

route(
  'POST',
  '/unlock',
  async ({ ledger, guard, req, res, body }) => {
    if (!ledger.lock.status().enabled) return lockState(ledger, guard, req);
    await requirePassword(guard, res, body.password, 'password');
    guard.open(req, res);
    return { ...ledger.lock.status(), unlocked: true, retryAfter: 0 };
  },
  { open: true },
);

// "Lock now": ends this browser's session. Open, so it works however it was left.
route(
  'POST',
  '/lock',
  ({ ledger, guard, req, res }) => {
    guard.close(req, res);
    return { ...ledger.lock.status(), unlocked: !ledger.lock.status().enabled, retryAfter: guard.retryAfter() };
  },
  { open: true },
);

// Confirms the password again before a whole-ledger download, restore or
// delete-all. Counts towards the wrong-password limit like unlocking.
route('POST', '/lock/confirm', async ({ ledger, guard, req, res, body }) => {
  if (!ledger.lock.status().enabled) return { confirmed: true };
  await requirePassword(guard, res, body.password, 'password');
  guard.markConfirmed(req);
  return { confirmed: true };
});

// Keeps an unlocked session alive while someone is using the app.
route('GET', '/lock/ping', () => ({ ok: true }));

// Sets a password, or changes it (needs the current one). Every other
// browser is locked out and this one gets a fresh session.
route('PUT', '/password', async ({ ledger, guard, req, res, body }) => {
  // A weak new password is refused before the current one is checked, so it
  // doesn't use up a try.
  checkNewPassword(body.password);
  if (ledger.lock.status().enabled) await requirePassword(guard, res, body.current, 'current');
  await ledger.lock.setPassword(body.password, { idleMinutes: body.idleMinutes });
  guard.closeAll();
  guard.open(req, res);
  return { ...ledger.lock.status(), unlocked: true, retryAfter: 0 };
});

// Turns the password off. Needs the current one.
route('POST', '/password/remove', async ({ ledger, guard, phone, req, res, body }) => {
  if (!ledger.lock.status().enabled) failFields({ current: 'There’s no password to turn off.' });
  // Phone access always needs a password.
  if (phone?.config()) {
    throw new HttpError(409, 'Turn off phone access first (Settings → Security → Phone access). It needs the password.');
  }
  await requirePassword(guard, res, body.current, 'current');
  ledger.lock.remove();
  guard.closeAll();
  guard.close(req, res);
  return lockState(ledger, guard, req);
});

route('PATCH', '/lock', ({ ledger, guard, req, body }) => {
  ledger.lock.setIdleMinutes(body.idleMinutes);
  return lockState(ledger, guard, req);
});
