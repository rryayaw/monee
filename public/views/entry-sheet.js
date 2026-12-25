import { h } from '../ui/dom.js';
import { segmented, chips, field, button } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { openSheet, confirmSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { shortDate } from '../format.js';
import { logAgain } from './log.js';
import { ledgerCurrency, fmt, amountForApi, amountInputText, categoryOptions, entriesChanged } from './common.js';

const KINDS = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'income', label: 'Income' },
];

// "Logged today at 09:40" / "Logged Sat 28 Nov at 09:40"
function loggedLine(entry) {
  if (!entry.createdAt) return null;
  const d = new Date(entry.createdAt);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `Logged ${iso === store.data.today ? 'today' : shortDate(iso)} at ${time}`;
}

// Deleting asks first, then offers Undo for a few seconds.
async function deleteEntry(entry, sheet) {
  const ok = await confirmSheet({
    title: 'Delete this entry?',
    detail: h(
      'div',
      { class: 'note-box summary-box' },
      h('span', null, h('strong', null, entry.title), h('span', { class: 'muted' }, ` · ${[entry.categoryName, shortDate(entry.day), entry.time].filter(Boolean).join(' · ')}`)),
      h('span', { class: entry.amount > 0 ? 'money-in' : null }, fmt(entry.amount, { signed: entry.amount > 0 })),
    ),
    message: 'It will be removed from your balance and history. You can undo right after.',
    confirmLabel: 'Delete',
    cancelLabel: 'Keep it',
  });
  if (!ok) return;
  try {
    const res = await api.deleteEntry(entry.id);
    sheet.close();
    entriesChanged({ summary: res.summary });
    const back = entry.amount < 0 ? `${fmt(-entry.amount)} back in your balance` : `${fmt(entry.amount)} taken off your balance`;
    toast(`${entry.title} deleted · ${back}`, {
      action: 'Undo',
      onAction: async () => {
        const restored = await api.restoreEntry(entry.id);
        entriesChanged({ summary: restored.summary });
        toast(`${entry.title} is back`);
      },
    });
  } catch (err) {
    toast(err.message);
  }
}

export function openEntrySheet(entry) {
  const draft = {
    kind: entry.kind,
    amount: amountInputText(entry.amount),
    title: entry.title,
    categoryId: entry.categoryId,
    day: entry.day,
    time: entry.time ?? '',
    note: entry.note ?? '',
  };
  let errors = {};
  const { symbol, digits } = ledgerCurrency();

  async function save() {
    try {
      const res = await api.updateEntry(entry.id, {
        ...draft,
        amount: amountForApi(draft.amount),
      });
      sheet.close();
      entriesChanged({ summary: res.summary });
      toast(`${res.entry.title} saved`);
    } catch (err) {
      errors = err.fields ?? {};
      if (!Object.keys(errors).length) toast(err.message);
      sheet.update();
    }
  }

  const sheet = openSheet({
    title: 'Edit entry',
    subtitle: loggedLine(entry),
    render: () => [
      segmented({
        label: 'Type',
        name: 'es-kind',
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
        id: 'es-amount',
        value: draft.amount,
        symbol,
        digits,
        error: errors.amount,
        onInput: (v) => {
          draft.amount = v;
        },
      }),
      field({
        id: 'es-title',
        label: 'What',
        value: draft.title,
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
          name: 'es-category',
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
        { class: 'field-pair' },
        field({
          id: 'es-day',
          label: 'Date',
          type: 'date',
          value: draft.day,
          max: store.data.today,
          error: errors.day,
          onInput: (v) => {
            draft.day = v;
          },
        }),
        field({
          id: 'es-time',
          label: 'Time',
          type: 'time',
          value: draft.time,
          error: errors.time,
          onInput: (v) => {
            draft.time = v;
          },
        }),
      ),
      field({
        id: 'es-note',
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
        { class: 't-small muted' },
        'Bought or received the same again? ',
        h(
          'button',
          {
            type: 'button',
            class: 'link-btn',
            onclick: () => {
              sheet.close();
              logAgain(entry);
            },
          },
          'Log it again',
        ),
      ),
      h(
        'div',
        { class: 'sheet-footer' },
        button({ label: 'Delete', 'aria-label': 'Delete entry', kind: 'text', class: 'push', onClick: () => deleteEntry(entry, sheet) }),
        button({ label: 'Cancel', onClick: () => sheet.close() }),
        button({ label: 'Save changes', kind: 'primary', onClick: save }),
      ),
    ],
  });
}
