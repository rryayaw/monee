import { route, HttpError } from '../api.js';

// Settings → Security → Phone access. See cli/phone.js for what turning it on does.
// Changing it only works from this computer, and turning it on needs the
// app password set and entered again.

const available = (phone) => {
  if (!phone) throw new HttpError(404, 'Phone access isn’t available in this copy of monee.');
  return phone;
};

const state = (phone, req) => ({ ...available(phone).status(), here: req.local });

route('GET', '/phone', ({ phone, req }) => state(phone, req));

route(
  'POST',
  '/phone',
  async ({ ledger, phone, req }) => {
    available(phone);
    if (!ledger.lock.status().enabled) {
      throw new HttpError(409, 'Set an app password first, so only you can open monee on your phone.', { needsPassword: true });
    }
    const result = await phone.turnOn();
    if (result.approve) {
      throw new HttpError(409, 'Tailscale needs HTTPS turned on for your devices. It’s a one-time step.', {
        approveUrl: result.approve,
      });
    }
    if (result.problem) throw new HttpError(409, result.problem);
    return { ...state(phone, req), local: result.local };
  },
  { localOnly: true, recentPassword: true },
);

route(
  'POST',
  '/phone/off',
  ({ phone, req }) => {
    available(phone).turnOff();
    return state(phone, req);
  },
  { localOnly: true },
);
