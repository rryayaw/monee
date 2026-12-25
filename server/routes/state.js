import { readFileSync } from 'node:fs';
import { route } from '../api.js';
import { today } from '../../ledger.js';
import { CURRENCIES } from '../../ledger/currencies.js';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

// Everything the app needs to draw its first screen in one request.
// Before setup, only the currency list (for first launch) is filled in.
export function appState(ledger) {
  const account = ledger.account.get();
  const base = { version, today: today(), currencies: CURRENCIES, lock: ledger.lock.status() };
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
    logos: ledger.logos.isOn(),
    copies: ledger.copies.status(),
    summary: ledger.summary.get(),
  };
}

// `phone` says whether phone access is on (null when this monee can't set it up).
route('GET', '/state', ({ ledger, phone }) => ({
  ...appState(ledger),
  phone: phone ? { on: Boolean(phone.config()) } : null,
}));
