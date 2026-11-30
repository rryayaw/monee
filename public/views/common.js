import { money, toAmountText } from '../format.js';
import { store } from '../store.js';

// The ledger currency's details (symbol, digits) from the currency list.
export function ledgerCurrency(data = store.data) {
  return data.currencies.find((c) => c.code === data.account.currency) ?? { code: data.account.currency, symbol: '', digits: 2 };
}

// Formats ledger money with the user's number format.
export function fmt(amount, opts = {}) {
  return money(amount, ledgerCurrency(), store.data.settings.numberFormat, opts);
}

// Minor units → the editable text shown in amount inputs ("4.50").
export function amountInputText(minor) {
  const { digits } = ledgerCurrency();
  const abs = Math.abs(minor);
  return digits ? `${Math.floor(abs / 10 ** digits)}.${String(abs % 10 ** digits).padStart(digits, '0')}` : String(abs);
}

// Typed text → API amount text, or the raw text so the server can explain the problem.
export function amountForApi(text) {
  const { digits } = ledgerCurrency();
  return toAmountText(text, store.data.settings.numberFormat, digits) ?? String(text ?? '');
}

export const categoryOptions = (kind) =>
  store.data.categories[kind].map((c) => ({ value: c.id, label: c.name }));

// The current time as HH:MM.
export const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
