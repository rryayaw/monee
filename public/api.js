// Talks to the local monee server. Every call returns parsed JSON or throws
// an ApiError carrying the server's message and per-field messages.

export class ApiError extends Error {
  constructor(status, message, fields = {}, retryAfter = 0, reauth = false) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.retryAfter = retryAfter;
    this.reauth = reauth;
  }
}

// Called when the server says monee is locked (idle too long, or locked in
// another tab), so the app can show the lock screen.
let onLocked = () => {};
export const whenLocked = (fn) => {
  onLocked = fn;
};

async function request(method, path, body) {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, 'monee isn’t responding. Is it still running?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && data?.error?.locked) onLocked();
    const e = data?.error;
    const err = new ApiError(res.status, e?.message ?? 'Something went wrong.', e?.fields ?? {}, e?.retryAfter ?? 0, Boolean(e?.reauth));
    err.detail = e ?? {};
    throw err;
  }
  return data;
}

const qs = (params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const api = {
  state: () => request('GET', '/state'),
  setup: (body) => request('POST', '/setup', body),

  titles: (kind) => request('GET', `/entries/titles${qs({ kind })}`),
  createEntry: (body) => request('POST', '/entries', body),
  updateEntry: (id, body) => request('PATCH', `/entries/${id}`, body),
  deleteEntry: (id) => request('DELETE', `/entries/${id}`),
  restoreEntry: (id) => request('POST', `/entries/${id}/restore`),

  createRecurring: (body) => request('POST', '/recurring', body),
  updateRecurring: (id, body) => request('PATCH', `/recurring/${id}`, body),
  deleteRecurring: (id) => request('DELETE', `/recurring/${id}`),
  confirmRecurring: (id, changes) => request('POST', `/recurring/${id}/confirm`, changes),
  skipRecurring: (id) => request('POST', `/recurring/${id}/skip`),
  pauseRecurring: (id) => request('POST', `/recurring/${id}/pause`),
  resumeRecurring: (id) => request('POST', `/recurring/${id}/resume`),

  createCategory: (body) => request('POST', '/categories', body),
  renameCategory: (id, name) => request('PATCH', `/categories/${id}`, { name }),
  reorderCategories: (kind, ids) => request('PUT', '/categories/order', { kind, ids }),
  deleteCategory: (id) => request('DELETE', `/categories/${id}`),

  updateSettings: (patch) => request('PATCH', '/settings', patch),
  setOpening: (body) => request('PUT', '/account/opening', body),
  saveRates: (rates) => request('PUT', '/rates', { rates }),
  showConverted: (code) => request('PUT', '/rates/show', { code }),
  changeCurrency: (body) => request('POST', '/account/currency', body),

  summary: (day) => request('GET', `/summary${qs({ day })}`),
  rangeSummary: (start, end) => request('GET', `/summary${qs({ start, end })}`),
  exportHref: (params) => `/api/export.csv${qs(params)}`,
  history: (params) => request('GET', `/history${qs(params)}`),

  calendarHistory: (month) => request('GET', `/calendar/history${qs({ month })}`),
  calendarRecurring: (month) => request('GET', `/calendar/recurring${qs({ month })}`),

  setLogos: (on) => request('PUT', '/logos', { on }),
  fetchLogos: () => request('POST', '/logos/fetch'),

  restore: (json) => request('POST', '/restore', { json }),
  restoreCopy: (day) => request('POST', '/copies/restore', { day }),
  deleteAll: () => request('POST', '/delete-all', { confirm: 'DELETE' }),

  lockStatus: () => request('GET', '/lock'),
  unlock: (password) => request('POST', '/unlock', { password }),
  lock: () => request('POST', '/lock'),
  ping: () => request('GET', '/lock/ping'),
  confirmPassword: (password) => request('POST', '/lock/confirm', { password }),
  setPassword: (body) => request('PUT', '/password', body),
  removePassword: (current) => request('POST', '/password/remove', { current }),
  setLockAfter: (idleMinutes) => request('PATCH', '/lock', { idleMinutes }),

  phoneStatus: () => request('GET', '/phone'),
  phoneOn: () => request('POST', '/phone'),
  phoneOff: () => request('POST', '/phone/off'),
};
