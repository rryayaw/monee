import { h } from '../ui/dom.js';
import { segmented, chips, field, button, toggle } from '../ui/controls.js';
import { amountField } from '../ui/amount.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { toast } from '../ui/toast.js';
import { ledgerCurrency, fmt, amountForApi, amountInputText, categoryOptions, nowTime, load, entriesChanged } from './common.js';
import { sectionHeader, entryRow, entryMeta } from '../ui/rows.js';
import { dayMonth, plainAmount } from '../format.js';
import { openRecurringSheet, recurringFields, cadenceLabel, nextMonth } from './recurring-sheet.js';
import { openRecurringItem } from './due-sheet.js';
import { openCategoriesSheet } from './categories-sheet.js';

const KINDS = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'income', label: 'Income' },
  { value: 'recurring', label: 'Recurring' },
];

// Inside the Recurring tab the direction reads as money out / in, so it
// doesn't repeat the Purchase / Income switch right above it.
const RECURRING_KINDS = [
  { value: 'purchase', label: 'Money out' },
  { value: 'income', label: 'Money in' },
];

// The form keeps its own state between redraws, so typing never resets.
const form = blankForm();
let errors = {};

function blankForm(kind = 'purchase') {
  return { kind, amount: '', title: '', categoryId: null, day: null, time: '', note: '', repeat: false, more: false };
}

function resetForm(kind) {
  Object.assign(form, blankForm(kind));
  errors = {};
}

// The Recurring tab keeps its own draft, so switching tabs doesn't mix them.
const rec = blankRecurring();
let recErrors = {};

function blankRecurring(kind = 'purchase') {
  return { kind, amount: '', title: '', categoryId: null, cadence: 'monthly', nextDay: null, note: '', outsideAllowance: false };
}

function resetRecurring() {
  Object.assign(rec, blankRecurring(rec.kind));
  recErrors = {};
}

// Forgets anything half-typed, when the ledger is replaced or deleted.
export function resetLog() {
  resetForm();
  Object.assign(rec, blankRecurring());
  recErrors = {};
}

function amountInput() {
  const { symbol, digits } = ledgerCurrency();
  return amountField({
    value: form.amount,
    symbol,
    digits,
    error: errors.amount,
    onInput: (v) => {
      form.amount = v;
    },
  });
}

function categoryPicker() {
  return h(
    'div',
    { class: 'category-field' },
    h(
      'div',
      { class: 'category-head' },
      h('span', { class: 'field-label', id: 'log-category-label' }, 'Category'),
      h('button', { type: 'button', class: 'link-btn', onclick: () => openCategoriesSheet(form.kind) }, 'Edit categories'),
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

const isToday = () => !form.day || form.day === store.data.today;

// Things logged before, matching what's typed (the latest ones when nothing
// is). Picking one fills in its category, and its amount if none is typed.
function suggestions() {
  const { kind } = form;
  const slot = load(`log:titles:${kind}`, store.data.entriesVersion ?? 0, () => api.titles(kind));
  const titles = slot.value?.titles ?? [];
  const row = h('div', { class: 'suggestions', role: 'group', 'aria-label': 'Logged before', hidden: !titles.length });
  const matching = () => {
    const typed = form.title.trim().toLowerCase();
    if (!typed) return titles;
    const starts = titles.filter((t) => t.title.toLowerCase().startsWith(typed));
    const has = titles.filter((t) => !starts.includes(t) && t.title.toLowerCase().includes(typed));
    return [...starts, ...has];
  };
  const pick = (t) => {
    form.title = t.title;
    if (categoryOptions(kind).some((c) => c.value === t.categoryId)) form.categoryId = t.categoryId;
    if (!form.amount.trim()) form.amount = amountInputText(t.amount);
    store.setUi({});
  };
  const fill = () =>
    row.replaceChildren(
      ...matching()
        .slice(0, 3)
        .map((t, i) => h('button', { type: 'button', class: 'chip', dataset: { key: `log-suggest:${i}` }, onclick: () => pick(t) }, t.title)),
    );
  fill();
  return { row, fill };
}

// Date, time, note and repeat are folded away: most things are logged the
// moment they happen. The row says what they're set to.
function moreRow() {
  const day = isToday() ? 'Today' : dayMonth(form.day, Number(store.data.today.slice(0, 4)));
  const set = [form.time ? `${day} at ${form.time}` : day, form.note.trim() && 'note', form.repeat && 'repeats'].filter(Boolean).join(' · ');
  return h(
    'button',
    {
      type: 'button',
      class: 'more-row',
      dataset: { key: 'log-more' },
      'aria-expanded': String(form.more),
      onclick: () => {
        form.more = !form.more;
        store.setUi({});
      },
    },
    h('span', { class: 'more-set' }, set),
    h('span', { class: 'more-label' }, form.more ? 'Close' : 'Date, note, repeat'),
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
      // now, if it's for today; an earlier day has no time unless one is typed
      time: form.time || (isToday() ? nowTime() : ''),
      note: form.note,
    });
    const repeat = form.repeat;
    resetForm(kind);
    entriesChanged({ summary: res.summary });
    const { entry } = res;
    const logged = (item) =>
      toast(
        item
          ? `${entry.title} logged, and repeats ${cadenceLabel(item.cadence).toLowerCase()}`
          : `${entry.title} logged · ${fmt(entry.amount, { signed: entry.amount > 0 })}`,
        {
          action: 'Undo',
          onAction: async () => {
            const undone = await api.deleteEntry(entry.id);
            const left = item && (await api.deleteRecurring(item.id));
            entriesChanged({ summary: undone.summary, ...(left && { recurring: left.recurring }) });
            toast(`${entry.title} removed`);
          },
        },
      );
    if (!repeat) return logged(null);
    // Same details, starting a month after this one. Undo comes once the
    // sheet has closed, so it isn't stuck underneath.
    openRecurringSheet(
      null,
      {
        kind,
        amount: amountInputText(entry.amount),
        title: entry.title,
        categoryId: entry.categoryId,
        nextDay: nextMonth(entry.day),
        note: entry.note ?? '',
      },
      { onDone: logged },
    );
  } catch (err) {
    errors = err.fields ?? {};
    if (errors.day || errors.time || errors.note) form.more = true;
    if (!err.fields || !Object.keys(err.fields).length) toast(err.message);
    store.setUi({});
  }
}

function typeSwitch() {
  return segmented({
    label: 'Type',
    name: 'log-type',
    options: KINDS,
    value: form.kind,
    onChange: (kind) => {
      if (kind !== form.kind) {
        form.kind = kind;
        form.categoryId = null;
        store.setUi({});
      }
    },
  });
}

async function submitRecurring(e) {
  e.preventDefault();
  try {
    const res = await api.createRecurring({ ...rec, nextDay: rec.nextDay ?? nextMonth(store.data.today), amount: amountForApi(rec.amount) });
    resetRecurring();
    store.patch({ recurring: res.recurring });
    toast(`${res.item.title} added. It counts once you confirm it.`);
  } catch (err) {
    recErrors = err.fields ?? {};
    if (!Object.keys(recErrors).length) toast(err.message);
    store.setUi({});
  }
}

// Log → Recurring: add rent, pay or a subscription without logging it now.
function recurringForm() {
  const { symbol, digits } = ledgerCurrency();
  if (!rec.nextDay) rec.nextDay = nextMonth(store.data.today);
  return h(
    'form',
    { class: 'log-form', onsubmit: submitRecurring, novalidate: true, 'aria-label': 'Add a recurring item' },
    typeSwitch(),
    recurringFields({
      draft: rec,
      errors: recErrors,
      update: () => store.setUi({}),
      symbol,
      digits,
      prefix: 'log-rec',
      kinds: RECURRING_KINDS,
    }),
    h('p', { class: 'note-box' }, 'Won’t change your balance. When it’s due it shows under Recurring with a Confirm button, and only counts once you tap it.'),
    h(
      'div',
      { class: 'form-buttons' },
      button({ label: 'Add recurring', kind: 'primary', type: 'submit', class: 'grow' }),
      button({
        label: 'Clear',
        onClick: () => {
          resetRecurring();
          store.setUi({});
        },
      }),
    ),
  );
}

export function logForm() {
  if (form.kind === 'recurring') return recurringForm();
  const suggest = suggestions();
  return h(
    'form',
    { class: 'log-form', onsubmit: submit, novalidate: true, 'aria-label': 'Log a purchase or income' },
    typeSwitch(),
    amountInput(),
    h(
      'div',
      { class: 'what-field' },
      field({
        id: 'log-title',
        label: 'What (optional)',
        value: form.title,
        placeholder: form.kind === 'purchase' ? 'e.g. Coffee' : 'e.g. Freelance job',
        error: errors.title,
        maxlength: 60,
        autocomplete: 'off',
        onInput: (v) => {
          form.title = v;
          suggest.fill();
        },
      }),
      suggest.row,
    ),
    categoryPicker(),
    moreRow(),
    form.more && [
      whenFields(),
      field({
        id: 'log-note',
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
        { class: 'setting-line' },
        h(
          'label',
          { class: 'setting-text', for: 'log-repeat' },
          h('span', { class: 't-label' }, 'Repeat this'),
          h('span', { class: 't-caption muted' }, 'Turn it into a recurring item'),
        ),
        toggle({
          id: 'log-repeat',
          label: 'Repeat this',
          checked: form.repeat,
          onChange: (on) => {
            form.repeat = on;
            store.setUi({});
          },
        }),
      ),
    ],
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

// Undo: the due date has already moved on, so put it back.
async function dueAgain(item, patch = {}) {
  const back = await api.updateRecurring(item.id, { ...item, amount: plainAmount(item.amount, ledgerCurrency().digits) });
  entriesChanged({ ...patch, recurring: back.recurring, summary: back.summary });
  toast(`${item.title} is due again`);
}

// Logs a due bill or pay. `changes` ({ amount, day }) are for this one only;
// a problem with those is thrown, for the sheet they were typed in.
export async function confirmItem(item, changes) {
  try {
    const res = await api.confirmRecurring(item.id, changes);
    const { entry } = res;
    const { today } = store.data;
    entriesChanged({ summary: res.summary, recurring: res.recurring });
    const dated = entry.day === today ? '' : `, dated ${dayMonth(entry.day, Number(today.slice(0, 4)))}`;
    toast(`${item.title} ${item.kind === 'income' ? 'received' : 'paid'} · ${fmt(entry.amount, { signed: entry.amount > 0 })}${dated}`, {
      action: 'Undo',
      onAction: async () => {
        const undone = await api.deleteEntry(entry.id);
        await dueAgain(item, { summary: undone.summary });
      },
    });
    return true;
  } catch (err) {
    if (changes && Object.keys(err.fields ?? {}).length) throw err;
    toast(err.message);
    return false;
  }
}

// Not paid or received this time: moves to the next date without logging anything.
export async function skipItem(item) {
  try {
    const res = await api.skipRecurring(item.id);
    entriesChanged({ recurring: res.recurring });
    toast(`${item.title} skipped`, { action: 'Undo', onAction: () => dueAgain(item) });
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

export const confirmButton = (item) =>
  h(
    'button',
    {
      type: 'button',
      class: 'btn btn-pill confirm-btn',
      'aria-label': `Confirm ${item.title} ${item.kind === 'income' ? 'received' : 'paid'}`,
      onclick: () => confirmItem(item),
    },
    'Confirm',
  );

// Recurring items: due ones get a Confirm button. Tapping one that's due
// offers another amount, another date or skipping; any other opens to edit.
export function recurringList({ limit } = {}) {
  const items = store.data.recurring ?? [];
  const { today } = store.data;
  const thisYear = Number(today.slice(0, 4));
  const currency = ledgerCurrency();
  const { numberFormat } = store.data.settings;
  const shown = limit ? items.slice(0, limit) : items;
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'recurring-title' },
    sectionHeader('Recurring', 'counts once confirmed', { id: 'recurring-title' }),
    shown.length
      ? h(
          'ul',
          { class: 'rows' },
          shown.map((item) => {
            const signed = item.kind === 'purchase' ? -item.amount : item.amount;
            const when = !item.active
              ? 'paused'
              : item.due
                ? item.nextDay < today
                  ? `overdue since ${dayMonth(item.nextDay, thisYear)}`
                  : 'due today'
                : `due ${dayMonth(item.nextDay, thisYear)}`;
            const meta = [item.categoryName, cadenceLabel(item.cadence).toLowerCase(), when].filter(Boolean).join(' · ');
            return h(
              'li',
              { class: 'recurring-item' },
              entryRow(
                { title: item.title, amount: signed },
                { currency, numberFormat, meta, onOpen: () => openRecurringItem(item) },
              ),
              item.due &&
                confirmButton(item),
            );
          }),
        )
      : h('p', { class: 'empty' }, h('strong', null, 'No recurring items'), 'Rent, pay, subscriptions. They wait here until you confirm them, so your balance stays real.'),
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

// From Home's quick actions: open Log ready to type an amount.
let focusAmount = false;
export function startLog(kind) {
  if (form.kind !== kind) {
    form.kind = kind;
    form.categoryId = null;
  }
  focusAmount = true;
  if (location.hash === '#log') store.setUi({});
  else location.hash = '#log';
}

// Opening Log on a computer: the cursor waits in the amount. Not on touch
// screens, where that brings up the keyboard, and not when tabs are being
// moved through with the keyboard.
export function readyToType() {
  if (matchMedia('(pointer: fine)').matches && !document.activeElement?.matches(':focus-visible')) focusAmount = true;
}

// From Edit entry: the same thing again, today.
export function logAgain(entry) {
  resetForm(entry.kind);
  Object.assign(form, {
    amount: amountInputText(entry.amount),
    title: entry.title,
    categoryId: entry.categoryId,
    note: entry.note ?? '',
  });
  startLog(entry.kind);
  window.scrollTo({ top: 0 });
}

// Opens Log on the Recurring tab, ready to type an amount.
export function startRecurring() {
  form.kind = 'recurring';
  focusAmount = true;
  if (location.hash === '#log') store.setUi({});
  else location.hash = '#log';
  window.scrollTo({ top: 0 });
}

export function renderLog() {
  if (focusAmount) {
    focusAmount = false;
    requestAnimationFrame(() => document.querySelector('.log-form .amount-input, .log-form #log-rec-amount')?.focus());
  }
  return h(
    'div',
    { class: 'view view-log' },
    h('h1', { class: 'visually-hidden' }, 'Log'),
    h('div', { class: 'log-main' }, logForm()),
    h('div', { class: 'log-side' }, recurringList(), loggedToday()),
  );
}
