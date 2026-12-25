import { h } from '../ui/dom.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { monthYear, shortDate } from '../format.js';
import { fmt } from './common.js';
import { sectionHeader } from '../ui/rows.js';
import { button } from '../ui/controls.js';
import { firstDay, letterTile, checkIcon } from '../ui/calendar.js';
import { makeMonthView, monthTotal } from './month-view.js';
import { cadenceLabel, openRecurringSheet } from './recurring-sheet.js';
import { openRecurringItem } from './due-sheet.js';
import { openEntrySheet } from './entry-sheet.js';
import { getMissingLogos } from './logos.js';
import { confirmItem, skipItem, startRecurring } from './log.js';

// Bills and pay: what's confirmed, what's overdue and what's still to come.

const SHORT_LIST = 5;
const SHORT_CONFIRMED = 3;

export const recurringMonth = makeMonthView({
  id: 'recurring',
  loaders: (month) => ({ data: () => api.calendarRecurring(month) }),
});

const isIncome = (i) => i.kind === 'income';
const waiting = (i) => i.status !== 'confirmed';
const signed = (i) => fmt(isIncome(i) ? i.amount : -i.amount, { signed: isIncome(i) });

function cellsFor(data) {
  const byDay = {};
  for (const i of data?.items ?? []) (byDay[i.day] ??= []).push(i);
  return Object.fromEntries(
    Object.entries(byDay).map(([day, items]) => [
      day,
      {
        tiles: items.map((i) => ({ title: i.title, income: isIncome(i), logo: i.logo })),
        late: items.some((i) => i.status === 'overdue'),
        done: !items.some(waiting),
        label: items.map((i) => `${i.title} ${signed(i)}, ${i.status}`).join('; '),
      },
    ]),
  );
}

function row(item, { actions = false } = {}) {
  const source = (store.data.recurring ?? []).find((r) => r.id === item.itemId);
  const meta = [shortDate(item.day), item.status === 'overdue' && 'overdue', item.cadence && cadenceLabel(item.cadence).toLowerCase()]
    .filter(Boolean)
    .join(' · ');
  const open = item.entry ? () => openEntrySheet(item.entry) : source ? () => (item.next ? openRecurringItem(source) : openRecurringSheet(source)) : null;
  const text = [
    letterTile({ title: item.title, income: isIncome(item), logo: item.logo }, 'tile-row'),
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, item.title), h('span', { class: 'row-meta' }, meta)),
    h('span', { class: ['row-amount', isIncome(item) && 'money-in'] }, signed(item)),
  ];
  return h(
    'li',
    { class: 'row bill-row' },
    open ? h('button', { type: 'button', class: 'bill-open', onclick: open, 'aria-label': `${item.title}, ${meta}, ${signed(item)}. Edit` }, text) : text,
    actions &&
      source &&
      item.next &&
      h(
        'span',
        { class: 'bill-actions' },
        button({ label: 'Confirm', kind: 'primary', class: 'btn-small', 'aria-label': `Confirm ${item.title}`, onClick: () => confirmItem(source) }),
        button({ label: 'Skip', class: 'btn-small', 'aria-label': `Skip ${item.title}`, onClick: () => skipItem(source) }),
      ),
  );
}

const rows = (items, options) => h('ul', { class: 'rows' }, items.map((i) => row(i, options(i))));

function lists(data, { month, day, showAll }) {
  const { today } = store.data;
  const name = monthYear(firstDay(month)).split(' ')[0];
  if (day) {
    const items = data.items.filter((i) => i.day === day);
    return h(
      'section',
      { class: 'stack', 'aria-labelledby': 'bills-day' },
      sectionHeader(
        shortDate(day),
        button({ label: `Show all of ${name}`, kind: 'text', class: 'aside-btn', onClick: () => recurringMonth.set({ day: null }) }),
        { id: 'bills-day' },
      ),
      // On its own day, the next date of an item can be confirmed early.
      items.length ? rows(items, () => ({ actions: true })) : h('p', { class: 'empty' }, 'Nothing here any more.'),
    );
  }

  const past = month < today.slice(0, 7);
  const due = [...data.earlier, ...data.items.filter(waiting)];
  const done = data.items.filter((i) => !waiting(i)).reverse();
  const shownDue = showAll || past ? due : due.slice(0, SHORT_LIST);
  const shownDone = showAll || past ? done : done.slice(0, SHORT_CONFIRMED);
  const more = shownDue.length < due.length || shownDone.length < done.length;
  if (!due.length && !done.length) {
    return h(
      'div',
      { class: 'empty' },
      h('strong', null, `Nothing recurring in ${name}`),
      'Add rent, pay or subscriptions to see them here.',
      button({ label: 'Add one in Log', kind: 'text', onClick: () => startRecurring() }),
    );
  }
  return [
    due.length > 0 &&
      h(
        'section',
        { class: 'stack', 'aria-labelledby': 'bills-due' },
        sectionHeader(past ? 'Not confirmed' : 'Coming up', 'counts once confirmed', { id: 'bills-due' }),
        rows(shownDue, (i) => ({ actions: i.day <= today })),
      ),
    !due.length && !past && h('p', { class: 'empty' }, `Nothing left in ${name}.`),
    done.length > 0 &&
      h(
        'section',
        { class: 'stack', 'aria-labelledby': 'bills-done' },
        sectionHeader('Confirmed', `${done.length} in ${name}`, { id: 'bills-done' }),
        rows(shownDone, () => ({})),
      ),
    (more || (showAll && !past && (due.length > SHORT_LIST || done.length > SHORT_CONFIRMED))) &&
      h(
        'div',
        null,
        button({
          label: showAll ? 'Show fewer' : `Show all ${due.length + done.length}`,
          kind: 'text',
          'data-key': 'bills-all',
          onClick: () => recurringMonth.set({ showAll: !showAll }),
        }),
      ),
  ];
}

function total(data, month) {
  const now = store.data.today.slice(0, 7);
  const name = monthYear(firstDay(month)).split(' ')[0];
  const past = month < now;
  const income = past ? data.received : data.toReceive;
  return monthTotal(past ? data.paid : data.toPay, [
    past ? `Paid in ${name}` : month === now ? `Still due in ${name}` : `Due in ${name}`,
    income > 0 && [' · ', h('span', { class: 'money-in' }, fmt(income, { signed: true })), past ? ' came in' : ' expected in'],
  ]);
}

function key(data) {
  const parts = [
    data.items.some((i) => !waiting(i)) && h('span', null, checkIcon(10), 'confirmed'),
    data.items.some((i) => i.status === 'overdue') && h('span', null, h('i', { class: 'key-late' }), 'overdue'),
  ].filter(Boolean);
  return parts.length > 0 && h('div', { class: 'cal-key', 'aria-hidden': 'true' }, parts);
}

// Returns the left side (total, calendar) and the right side (lists).
export function renderRecurringCalendar() {
  const onPage = recurringMonth.load(recurringMonth.month);
  const around = recurringMonth.around;
  const beside = recurringMonth.load(around.month);
  if (onPage.data.value?.logosWanted && !onPage.data.loading) getMissingLogos();
  return {
    left: [
      beside.data.value && total(beside.data.value, around.month),
      h('div', null, recurringMonth.calendar(onPage.data.value, cellsFor(onPage.data.value)), onPage.data.value && key(onPage.data.value)),
    ],
    right: [recurringMonth.failed(around.month, beside), beside.data.value && lists(beside.data.value, around)],
  };
}
