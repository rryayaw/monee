import { route } from '../api.js';

// Only the keys sent are changed. The summary comes back too, since the
// allowance and its start day change Home's numbers.
route('PATCH', '/settings', ({ ledger, body }) => ({
  settings: ledger.settings.update(body),
  summary: ledger.summary.get(),
}));

route('PUT', '/account/opening', ({ ledger, body }) => ({
  account: ledger.account.setOpening(body),
  summary: ledger.summary.get(),
}));
