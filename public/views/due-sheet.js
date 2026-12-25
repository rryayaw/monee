import { h } from '../ui/dom.js';
import { button, field } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { openSheet } from '../ui/sheet.js';
import { store } from '../store.js';
import { dayMonth } from '../format.js';
import { ledgerCurrency, amountForApi, amountInputText } from './common.js';
import { cadenceLabel, openRecurringSheet } from './recurring-sheet.js';
import { confirmItem, skipItem } from './log.js';

// Tapping a recurring item: one that's due asks what to do about it, any
// other opens for editing.
export const openRecurringItem = (item) => (item.due ? openDueSheet(item) : openRecurringSheet(item));

// A bill or pay that's due: confirm it as it is, with another amount or date
// for just this one, or skip it.
function openDueSheet(item) {
  const { today } = store.data;
  const income = item.kind === 'income';
  const { symbol, digits } = ledgerCurrency();
  const draft = { amount: amountInputText(item.amount), day: item.nextDay };
  let errors = {};

  async function confirm() {
    try {
      if (await confirmItem(item, { amount: amountForApi(draft.amount), day: draft.day })) sheet.close();
    } catch (err) {
      errors = err.fields;
      sheet.update();
    }
  }

  const sheet = openSheet({
    title: item.title,
    subtitle: `${item.nextDay < today ? 'Was due' : 'Due'} ${item.nextDay === today ? 'today' : dayMonth(item.nextDay, Number(today.slice(0, 4)))} · ${cadenceLabel(item.cadence).toLowerCase()}`,
    width: 440,
    focusField: false,
    render: () => [
      amountField({
        id: 'due-amount',
        label: income ? 'Received' : 'Paid',
        value: draft.amount,
        symbol,
        digits,
        error: errors.amount,
        onInput: (v) => {
          draft.amount = v;
        },
      }),
      field({
        id: 'due-day',
        label: income ? 'Received on' : 'Paid on',
        type: 'date',
        value: draft.day,
        max: today,
        error: errors.day,
        onInput: (v) => {
          draft.day = v;
        },
      }),
      h(
        'p',
        { class: 't-small muted' },
        'Changes here are for this one only. ',
        h(
          'button',
          {
            type: 'button',
            class: 'link-btn',
            onclick: () => {
              sheet.close();
              openRecurringSheet(item);
            },
          },
          'Edit every one',
        ),
      ),
      h(
        'div',
        { class: 'sheet-footer' },
        button({ label: 'Skip this one', kind: 'text', class: 'push', onClick: async () => (await skipItem(item)) && sheet.close() }),
        button({ label: income ? 'Confirm received' : 'Confirm paid', kind: 'primary', onClick: confirm }),
      ),
    ],
  });
}
