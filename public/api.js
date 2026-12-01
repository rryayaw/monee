// Talks to the local Monee server. Every call returns parsed JSON or throws
// an ApiError carrying the server's message and per-field messages.

export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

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
    throw new ApiError(0, 'Monee isn’t responding. Is it still running?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.message ?? 'Something went wrong.', data?.error?.fields ?? {});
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

  createEntry: (body) => request('POST', '/entries', body),
  updateEntry: (id, body) => request('PATCH', `/entries/${id}`, body),
  deleteEntry: (id) => request('DELETE', `/entries/${id}`),
  restoreEntry: (id) => request('POST', `/entries/${id}/restore`),

  createRecurring: (body) => request('POST', '/recurring', body),
  updateRecurring: (id, body) => request('PATCH', `/recurring/${id}`, body),
  deleteRecurring: (id) => request('DELETE', `/recurring/${id}`),
  confirmRecurring: (id) => request('POST', `/recurring/${id}/confirm`),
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
  history: (params) => request('GET', `/history${qs(params)}`),

  restore: (json) => request('POST', '/restore', { json }),
  deleteAll: () => request('POST', '/delete-all', { confirm: 'DELETE' }),
};
