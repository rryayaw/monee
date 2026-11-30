import { route } from '../api.js';

const ID = '(?<id>[0-9]+)';

const all = (ledger) => ({
  purchase: ledger.categories.list('purchase'),
  income: ledger.categories.list('income'),
});

route('GET', '/categories', ({ ledger }) => ({ categories: all(ledger) }));

route('POST', '/categories', ({ ledger, body }) => ({
  category: ledger.categories.create(body),
  categories: all(ledger),
}));

route('PATCH', `/categories/${ID}`, ({ ledger, params, body }) => ({
  category: ledger.categories.rename(params.id, body.name),
  categories: all(ledger),
}));

route('PUT', '/categories/order', ({ ledger, body }) => {
  ledger.categories.reorder(body.kind, body.ids);
  return { categories: all(ledger) };
});

// Entries and recurring items in the removed category move to Other.
route('DELETE', `/categories/${ID}`, ({ ledger, params }) => ({
  ...ledger.categories.remove(params.id),
  categories: all(ledger),
}));
