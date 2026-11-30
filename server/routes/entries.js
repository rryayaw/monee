import { route, HttpError } from '../api.js';

// Each change returns the entry and a fresh summary, so the balance on
// screen updates without a second request.
const withSummary = (ledger, entry) => ({ entry, summary: ledger.summary.get() });

route('POST', '/entries', ({ ledger, body }) => withSummary(ledger, ledger.entries.create(body)));

route('GET', '/entries/(?<id>[0-9]+)', ({ ledger, params }) => {
  const entry = ledger.entries.get(params.id);
  if (!entry) throw new HttpError(404, 'That entry no longer exists.');
  return { entry };
});

route('PATCH', '/entries/(?<id>[0-9]+)', ({ ledger, params, body }) =>
  withSummary(ledger, ledger.entries.update(params.id, body)),
);

route('DELETE', '/entries/(?<id>[0-9]+)', ({ ledger, params }) =>
  withSummary(ledger, ledger.entries.remove(params.id)),
);

route('POST', '/entries/(?<id>[0-9]+)/restore', ({ ledger, params }) =>
  withSummary(ledger, ledger.entries.restore(params.id)),
);
