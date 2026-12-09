import { route } from '../api.js';
import { today } from '../../ledger.js';
import { CURRENCIES } from '../../ledger/currencies.js';

// Everything the app needs to draw its first screen in one request.
// Before setup, only the currency list (for first launch) is filled in.
export function appState(ledger) {
  const account = ledger.account.get();
  const base = { today: today(), currencies: CURRENCIES };
  if (!account) return { ...base, ready: false };
  return {
    ...base,
    ready: true,
    account,
    settings: ledger.settings.get(),
    categories: {
      purchase: ledger.categories.list('purchase'),
      income: ledger.categories.list('income'),
    },
    rates: ledger.rates.get(),
    recurring: ledger.recurring.list(),
    summary: ledger.summary.get(),
    lock: ledger.lock.status(),
  };
}

route('GET', '/state', ({ ledger }) => appState(ledger));
