import { h } from '../ui/dom.js';
import { segmented, chips, field, button } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { openSheet, confirmSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { ledgerCurrency, amountForApi, amountInputText, categoryOptions } from './common.js';

export const CADENCES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Every 3 months' },
  { value: 'yearly', label: 'Yearly' },
];

export const cadenceLabel = (c) => CADENCES.find((x) => x.value === c)?.label ?? c;

const KINDS = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'income', label: 'Income' },
];

// The same day next month, clamped to the month's end (31 Jan → 28 Feb).
export function nextMonth(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// Add a new recurring item, or edit one (`item` given). `prefill` seeds a new one.
export function openRecurringSheet(item = null, prefill = {}) {
  const editing = Boolean(item);
  const draft = editing
    ? {
        kind: item.kind,
        amount: amountInputText(item.amount),
        title: item.title,
        categoryId: item.categoryId,
        cadence: item.cadence,
        nextDay: item.nextDay,
        note: item.note ?? '',
      }
    : {
        kind: 'purchase',
        amount: '',
        title: '',
        categoryId: null,
        cadence: 'monthly',
        nextDay: nextMonth(store.data.today),
        note: '',
        ...prefill,
      };
  let errors = {};
  const { symbol, digits } = ledgerCurrency();

  const done = (res, message) => {
    store.patch({ recurring: res.recurring });
    sheet.close();
    toast(message);
  };

  async function save() {
    const body = { ...draft, amount: amountForApi(draft.amount) };
    try {
      const res = editing ? await api.updateRecurring(item.id, body) : await api.createRecurring(body);
      done(res, editing ? `${res.item.title} saved` : `${res.item.title} added. It counts once you confirm it.`);
    } catch (err) {
      errors = err.fields ?? {};
      if (!Object.keys(errors).length) toast(err.message);
      sheet.update();
    }
  }

  async function remove() {
    const ok = await confirmSheet({
      title: `Delete ${item.title}?`,
      message: 'It stops showing as coming up. Anything you already confirmed stays in your history.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    try {
      done(await api.deleteRecurring(item.id), `${item.title} deleted`);
    } catch (err) {
      toast(err.message);
    }
  }

  async function togglePause() {
    try {
      const res = item.active ? await api.pauseRecurring(item.id) : await api.resumeRecurring(item.id);
      done(res, item.active ? `${item.title} paused` : `${item.title} resumed`);
    } catch (err) {
      toast(err.message);
    }
  }

  const sheet = openSheet({
    title: editing ? 'Edit recurring' : 'Add recurring',
    subtitle: 'Bills and pay that repeat. Nothing counts until you confirm it.',
    render: () => [
      segmented({
        label: 'Type',
        name: 'rs-kind',
        options: KINDS,
        value: draft.kind,
        onChange: (kind) => {
          if (kind === draft.kind) return;
          draft.kind = kind;
          draft.categoryId = null;
          sheet.update();
        },
      }),
      amountField({
        id: 'rs-amount',
        value: draft.amount,
        symbol,
        digits,
        error: errors.amount,
        onInput: (v) => {
          draft.amount = v;
        },
      }),
      field({
        id: 'rs-title',
        label: 'Name',
        value: draft.title,
        placeholder: draft.kind === 'purchase' ? 'e.g. Rent' : 'e.g. Salary',
        error: errors.title,
        maxlength: 60,
        onInput: (v) => {
          draft.title = v;
        },
      }),
      h(
        'div',
        { class: 'category-field' },
        h('span', { class: 'field-label' }, 'Category'),
        chips({
          name: 'rs-category',
          label: 'Category',
          options: categoryOptions(draft.kind),
          value: draft.categoryId,
          onChange: (id) => {
            draft.categoryId = id;
            sheet.update();
          },
        }),
        errors.categoryId && h('p', { class: 'field-error' }, errors.categoryId),
      ),
      h(
        'div',
        { class: 'category-field' },
        h('span', { class: 'field-label' }, 'Repeats'),
        chips({
          name: 'rs-cadence',
          label: 'Repeats',
          options: CADENCES,
          value: draft.cadence,
          onChange: (c) => {
            draft.cadence = c;
            sheet.update();
          },
        }),
        errors.cadence && h('p', { class: 'field-error' }, errors.cadence),
      ),
      field({
        id: 'rs-next',
        label: 'Next due',
        type: 'date',
        value: draft.nextDay,
        error: errors.nextDay,
        onInput: (v) => {
          draft.nextDay = v;
        },
      }),
      field({
        id: 'rs-note',
        label: 'Note',
        value: draft.note,
        placeholder: 'Optional',
        error: errors.note,
        maxlength: 200,
        onInput: (v) => {
          draft.note = v;
        },
      }),
      h(
        'p',
        { class: 'note-box' },
        'Won’t change your balance. When it’s due it shows in Log under Recurring, and only counts once you tap Confirm.',
      ),
      h(
        'div',
        { class: 'sheet-footer' },
        editing && button({ label: 'Delete', kind: 'text', class: 'push', onClick: remove }),
        editing && button({ label: item.active ? 'Pause' : 'Resume', onClick: togglePause }),
        !editing && button({ label: 'Cancel', onClick: () => sheet.close() }),
        button({ label: editing ? 'Save' : 'Add recurring', kind: 'primary', onClick: save }),
      ),
    ],
  });
}
