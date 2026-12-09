import { route } from '../api.js';
import { failFields } from '../../ledger/errors.js';
import { parseMinor } from '../../ledger/money.js';
import { currency } from '../../ledger/currencies.js';
import { NUMBER_FORMATS } from '../../ledger/settings.js';
import { checkNewPassword } from '../../ledger/lock.js';
import { appState } from './state.js';

// First launch sends everything at once from its last step, so quitting
// halfway leaves nothing behind. An optional `password` turns on the app
// password too, and this browser stays unlocked.
route('POST', '/setup', async ({ ledger, guard, req, res, body }) => {
  const { currency: code, opening, openingDay, numberFormat = 'us', allowance = null, allowanceStartDay = 1 } = body;
  const password = body.password ?? null;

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
  if (password !== null) {
    // An existing password (kept through "Delete all data") is only changed
    // from Settings, where the current one is asked for.
    if (ledger.lock.status().enabled) fields.password = 'An app password is already set. Change it in Settings.';
    else {
      try {
        checkNewPassword(password);
      } catch (err) {
        fields.password = err.fields?.password ?? err.message;
      }
    }
  }
  if (Object.keys(fields).length > 0) failFields(fields);

  ledger.account.setup({ currency: code, opening, openingDay });
  ledger.settings.update({
    numberFormat,
    allowance: allowance === '' ? null : allowance,
    allowanceStartDay: day,
  });
  if (password !== null) {
    await ledger.lock.setPassword(password);
    guard.closeAll();
    guard.open(req, res);
  }
  return appState(ledger);
});
