import { route } from '../api.js';
import { appState } from './state.js';

// Replaces the list and stamps today as "last updated". Rates are never fetched.
route('PUT', '/rates', ({ ledger, body }) => ({ rates: ledger.rates.save(body.rates) }));

route('PUT', '/rates/show', ({ ledger, body }) => ({
  rates: ledger.rates.setShowConverted(body.code ?? null),
}));

// Converts every stored amount, so the whole app state comes back.
route('POST', '/account/currency', ({ ledger, body }) => {
  ledger.account.changeCurrency(body);
  return appState(ledger);
});
