import { h } from '../ui/dom.js';
import { segmented, chips, field, button, nextId } from '../ui/controls.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { toast } from '../ui/toast.js';
import { ledgerCurrency, fmt, amountForApi, categoryOptions, nowTime, load, entriesChanged } from './common.js';
import { sectionHeader, entryRow, entryMeta } from '../ui/rows.js';

const KINDS = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'income', label: 'Income' },
];

// The form keeps its own state between redraws, so typing never resets.
const form = blankForm();
let errors = {};

function blankForm(kind = 'purchase') {
  return { kind, amount: '', title: '', categoryId: null, day: null, time: '', note: '' };
}

function resetForm(kind) {
  Object.assign(form, blankForm(kind));
  errors = {};
}

// Big amount input with the currency symbol in front.
function amountInput() {
  const id = nextId('amount');
  const { symbol } = ledgerCurrency();
  return h(
    'div',
    { class: ['amount-field', errors.amount && 'has-error'] },
    h('label', { class: 'field-label', for: id }, 'Amount'),
    h(
      'div',
      { class: 'amount-line' },
      h('span', { class: 'amount-symbol', 'aria-hidden': 'true' }, symbol),
      h('input', {
        id,
        class: 'amount-input t-value',
        inputmode: 'decimal',
        autocomplete: 'off',
        placeholder: ledgerCurrency().digits ? '0.00' : '0',
        value: form.amount,
        'aria-invalid': errors.amount ? 'true' : null,
        'aria-describedby': errors.amount ? `${id}-error` : null,
        oninput: (e) => {
          form.amount = e.target.value;
        },
      }),
    ),
    errors.amount && h('p', { class: 'field-error', id: `${id}-error` }, errors.amount),
  );
}

function categoryPicker() {
  return h(
    'div',
    { class: 'category-field' },
    h(
      'div',
      { class: 'category-head' },
      h('span', { class: 'field-label', id: 'log-category-label' }, 'Category'),
    ),
    chips({
      label: 'Category',
      options: categoryOptions(form.kind),
      value: form.categoryId,
      onChange: (id) => {
        form.categoryId = form.categoryId === id ? null : id;
        store.setUi({});
      },
    }),
    errors.categoryId && h('p', { class: 'field-error' }, errors.categoryId),
  );
}

function whenFields() {
  return h(
    'div',
    { class: 'field-pair' },
    field({
      label: 'Date',
      type: 'date',
      value: form.day ?? store.data.today,
      max: store.data.today,
      error: errors.day,
      onInput: (v) => {
        form.day = v;
      },
    }),
    field({
      label: 'Time',
      type: 'time',
      value: form.time,
      error: errors.time,
      onInput: (v) => {
        form.time = v;
      },
    }),
  );
}

async function submit(e) {
  e.preventDefault();
  const kind = form.kind;
  try {
    const res = await api.createEntry({
      kind,
      amount: amountForApi(form.amount),
      title: form.title,
      categoryId: form.categoryId,
      day: form.day ?? store.data.today,
      time: form.time || nowTime(),
      note: form.note,
    });
    resetForm(kind);
    entriesChanged({ summary: res.summary });
    const entry = res.entry;
    toast(`${entry.title} logged · ${fmt(entry.amount, { signed: entry.amount > 0 })}`, {
      action: 'Undo',
      onAction: async () => {
        const undone = await api.deleteEntry(entry.id);
        entriesChanged({ summary: undone.summary });
        toast(`${entry.title} removed`);
      },
    });
  } catch (err) {
    errors = err.fields ?? {};
    if (!err.fields || !Object.keys(err.fields).length) toast(err.message);
    store.setUi({});
  }
}

export function logForm() {
  return h(
    'form',
    { class: 'log-form', onsubmit: submit, novalidate: true, 'aria-label': 'Log a purchase or income' },
    segmented({
      label: 'Type',
      options: KINDS,
      value: form.kind,
      onChange: (kind) => {
        if (kind !== form.kind) {
          form.kind = kind;
          form.categoryId = null;
          store.setUi({});
        }
      },
    }),
    amountInput(),
    field({
      label: 'What',
      value: form.title,
      placeholder: form.kind === 'purchase' ? 'e.g. Coffee' : 'e.g. Freelance job',
      error: errors.title,
      maxlength: 60,
      onInput: (v) => {
        form.title = v;
      },
    }),
    categoryPicker(),
    whenFields(),
    field({
      label: 'Note',
      value: form.note,
      placeholder: 'Optional',
      error: errors.note,
      maxlength: 200,
      onInput: (v) => {
        form.note = v;
      },
    }),
    h(
      'div',
      { class: 'form-buttons' },
      button({ label: form.kind === 'purchase' ? 'Log purchase' : 'Log income', kind: 'primary', type: 'submit', class: 'grow' }),
      button({
        label: 'Clear',
        onClick: () => {
          resetForm(form.kind);
          store.setUi({});
        },
      }),
    ),
  );
}

// Everything dated today, newest first. Tapping a row opens Edit entry.
function loggedToday() {
  const { today } = store.data;
  const slot = load('log:today', `${today}:${store.data.entriesVersion ?? 0}`, () =>
    api.history({ start: today, end: today, limit: 50 }),
  );
  const entries = slot.value?.entries ?? [];
  const currency = ledgerCurrency();
  const { numberFormat } = store.data.settings;
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'logged-today' },
    sectionHeader('Logged today', entries.length ? 'tap a row to edit' : null, { id: 'logged-today' }),
    entries.length
      ? h(
          'ul',
          { class: 'rows' },
          entries.map((e) =>
            h('li', null, entryRow(e, { currency, numberFormat, meta: entryMeta(e), onOpen: (entry) => openEntry(entry) })),
          ),
        )
      : !slot.loading && h('p', { class: 'empty' }, h('strong', null, 'Nothing logged today'), 'Entries you log appear here. Tap one to edit it.'),
  );
}

// Filled in by the Edit entry sheet.
let openEntry = () => {};
export const setEntryOpener = (fn) => {
  openEntry = fn;
};

export function renderLog() {
  return h(
    'div',
    { class: 'view view-log' },
    h('h1', { class: 'visually-hidden' }, 'Log'),
    logForm(),
    loggedToday(),
  );
}
