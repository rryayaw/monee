import { route } from '../api.js';
import { failFields } from '../../ledger/errors.js';
import { parseMinor } from '../../ledger/money.js';
import { currency } from '../../ledger/currencies.js';
import { NUMBER_FORMATS } from '../../ledger/settings.js';
import { appState } from './state.js';

// First launch sends everything at once from its last step, so quitting
// halfway leaves nothing behind.
route('POST', '/setup', ({ ledger, body }) => {
  const { currency: code, opening, openingDay, numberFormat = 'us', allowance = null, allowanceStartDay = 1 } = body;

  // Check the optional settings before creating the account, so a bad
  // allowance can't leave a half-finished setup.
  const fields = {};
  if (!NUMBER_FORMATS.has(numberFormat)) fields.numberFormat = 'Choose one of the number formats.';
  const c = currency(code);
  if (c && allowance !== null && allowance !== '') {
    const res = parseMinor(allowance, c.code);
    if (res.error) fields.allowance = res.error;
    else if (res.value <= 0) fields.allowance = 'Enter an amount above zero, or skip this step.';
  }
  const day = Number(allowanceStartDay);
  if (!Number.isInteger(day) || day < 1 || day > 28) fields.allowanceStartDay = 'Choose a day from 1 to 28.';
  if (Object.keys(fields).length > 0) failFields(fields);

  ledger.account.setup({ currency: code, opening, openingDay });
  ledger.settings.update({
    numberFormat,
    allowance: allowance === '' ? null : allowance,
    allowanceStartDay: day,
  });
  return appState(ledger);
});
