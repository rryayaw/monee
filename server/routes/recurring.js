import { route } from '../api.js';

const ID = '(?<id>[0-9]+)';

// Changes return the item and the whole (re-sorted) list.
const withList = (ledger, item) => ({ item, recurring: ledger.recurring.list() });

route('POST', '/recurring', ({ ledger, body }) => withList(ledger, ledger.recurring.create(body)));

// Keeping a bill out of the allowance can change this month's numbers.
route('PATCH', `/recurring/${ID}`, ({ ledger, params, body }) => ({
  ...withList(ledger, ledger.recurring.update(params.id, body)),
  summary: ledger.summary.get(),
}));

route('DELETE', `/recurring/${ID}`, ({ ledger, params }) =>
  withList(ledger, ledger.recurring.remove(params.id)),
);

route('POST', `/recurring/${ID}/pause`, ({ ledger, params }) =>
  withList(ledger, ledger.recurring.setActive(params.id, false)),
);

route('POST', `/recurring/${ID}/resume`, ({ ledger, params }) =>
  withList(ledger, ledger.recurring.setActive(params.id, true)),
);

route('POST', `/recurring/${ID}/skip`, ({ ledger, params }) =>
  withList(ledger, ledger.recurring.skip(params.id)),
);

// Confirming is the only step that touches the balance, so it also returns the summary.
// Optional { amount, day } change just this one.
route('POST', `/recurring/${ID}/confirm`, ({ ledger, params, body }) => {
  const { entry, item } = ledger.recurring.confirm(params.id, { amount: body.amount, day: body.day });
  return { entry, item, recurring: ledger.recurring.list(), summary: ledger.summary.get() };
});
