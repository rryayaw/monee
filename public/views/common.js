import { money, toAmountText, plainAmount, editText } from '../format.js';
import { store } from '../store.js';

// The ledger currency's details (symbol, digits) from the currency list.
export function ledgerCurrency(data = store.data) {
  return data.currencies.find((c) => c.code === data.account.currency) ?? { code: data.account.currency, symbol: '', digits: 2 };
}

// Formats ledger money with the user's number format.
export function fmt(amount, opts = {}) {
  return money(amount, ledgerCurrency(), store.data.settings.numberFormat, opts);
}

// Minor units → the editable text shown in amount inputs ("4.50", or "4,50"
// when that's the chosen format). A purchase shows without its minus.
export const amountInputText = (minor) => signedInputText(Math.abs(minor));

// The same, keeping a minus: a starting balance can be below zero.
export const signedInputText = (minor) =>
  editText(plainAmount(minor, ledgerCurrency().digits), store.data.settings.numberFormat);

// Typed text → API amount text, or the raw text so the server can explain the problem.
export function amountForApi(text) {
  const { digits } = ledgerCurrency();
  return toAmountText(text, store.data.settings.numberFormat, digits) ?? String(text ?? '');
}

// With "Hide balance" on, Home's numbers stay hidden until the eye button
// shows them. Shown only until monee is opened or unlocked again.
export const numbersHidden = () => Boolean(store.data.settings.hideBalance) && !store.ui.balanceShown;
export const MASK = '••••••';

export const categoryOptions = (kind) =>
  store.data.categories[kind].map((c) => ({ value: c.id, label: c.name }));

// The current time as HH:MM.
export const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// Loads data for a view once per `key` and redraws when it arrives.
// Returns the last loaded value (possibly for an older key) while loading,
// so lists don't flash empty.
const cache = new Map();
export function load(slot, key, fetcher) {
  const entry = cache.get(slot);
  if (!entry || entry.key !== key) {
    const next = { key, value: entry?.value, loading: true };
    cache.set(slot, next);
    next.done = fetcher()
      .then((value) => {
        if (cache.get(slot) === next) {
          next.value = value;
          next.loading = false;
          next.error = null;
          store.setUi({});
        }
      })
      .catch((err) => {
        next.loading = false;
        next.error = err;
        store.setUi({});
      });
    return next;
  }
  return entry;
}

// Drops everything loaded, when the ledger on screen is locked or replaced.
export const forgetAll = () => cache.clear();

// Drops a loaded value, so the next `load` asks again (after an error).
export const forget = (slot) => cache.delete(slot);

// Bump after any change to entries so lists reload.
export const entriesChanged = (patch = {}) =>
  store.patch({ ...patch, entriesVersion: (store.data.entriesVersion ?? 0) + 1 });
