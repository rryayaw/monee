import { h, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { monthYear, shortDate } from '../format.js';
import { fmt, ledgerCurrency } from './common.js';
import { segmented, button, chips } from '../ui/controls.js';
import { sectionHeader, entryRow, entryMeta } from '../ui/rows.js';
import { firstDay, lastDay, heatLevels } from '../ui/calendar.js';
import { cancelFlip, flipping } from '../ui/page-curl.js';
import { forgetNumber } from '../ui/rolling.js';
import { makeMonthView, monthTotal, loadVersion, redraw } from './month-view.js';
import { recurringMonth, renderRecurringCalendar } from './recurring-calendar.js';
import { renderHistoryDetail, openDetailOn } from './history-detail.js';
import { openEntrySheet } from './entry-sheet.js';

// The History tab: two calendars on a switch. History is what happened,
// without recurring purchases; Recurring is bills and pay. "More detail"
// opens everything as a searchable list.

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'purchase', label: 'Spent' },
  { value: 'income', label: 'Income' },
];
const LATEST = 6;
const MONTH_LIMIT = 200; // the most the server sends at once

const fetchEntries = (start, end, type) => () =>
  api.history({ start, end, type, hideRecurring: 1, limit: MONTH_LIMIT });

const historyMonth = makeMonthView({
  id: 'history',
  loaders: (month) => ({
    data: () => api.calendarHistory(month),
    entries: fetchEntries(firstDay(month), lastDay(month), 'all'),
  }),
});

const view = { calendar: 'history', filter: 'all', detail: false, scroll: 0 };

const matches = (entry) => view.filter === 'all' || entry.kind === view.filter;

function cellsFor(data) {
  if (!data) return {};
  const showSpent = view.filter !== 'income';
  const showIncome = view.filter !== 'purchase';
  const heat = heatLevels(Object.fromEntries(Object.entries(data.days).map(([day, d]) => [day, showSpent ? d.spent : 0])));
  const cells = {};
  for (const [day, d] of Object.entries(data.days)) {
    const label = [
      showSpent && d.spent > 0 && `spent ${fmt(d.spent)}`,
      showIncome && d.earned > 0 && `${fmt(d.earned)} came in`,
    ].filter(Boolean);
    if (!label.length) continue;
    cells[day] = {
      tiles: showIncome ? d.income.map((title) => ({ title, income: true })) : [],
      heat: heat[day],
      label: label.join(', '),
    };
  }
  return cells;
}

function total(data, month) {
  const name = monthYear(firstDay(month)).split(' ')[0];
  if (view.filter === 'income') return monthTotal(data.earned, `Came in during ${name}`);
  return monthTotal(data.spent, [
    `Spent in ${name}, without recurring`,
    view.filter === 'all' && data.earned > 0 && [' · ', h('span', { class: 'money-in' }, fmt(data.earned, { signed: true })), ' came in'],
  ]);
}

// The month's entries that fit the day and the filter. A month with more
// than the server sends at once asks for just those instead.
function entriesFor(slot, { month, day }) {
  if (!slot.value?.hasMore) return { entries: (slot.value?.entries ?? []).filter((e) => (!day || e.day === day) && matches(e)), loading: slot.loading };
  const [start, end] = day ? [day, day] : [firstDay(month), lastDay(month)];
  const own = loadVersion(`history:list:${start}:${end}:${view.filter}`, fetchEntries(start, end, view.filter));
  return { entries: own.value?.entries ?? [], loading: own.loading };
}

function openDetail() {
  if (flipping()) return;
  view.scroll = window.scrollY;
  view.detail = true;
  openDetailOn({ month: historyMonth.month, type: view.filter });
  redraw();
  window.scrollTo(0, 0);
  document.querySelector('[data-key="detail-back"]')?.focus({ preventScroll: true });
}

function closeDetail() {
  view.detail = false;
  redraw();
  window.scrollTo(0, view.scroll);
  document.querySelector('[data-key="more-detail"]')?.focus({ preventScroll: true });
}

function list(slot, around) {
  const { month, day } = around;
  const name = monthYear(firstDay(month)).split(' ')[0];
  const { entries, loading } = entriesFor(slot, around);
  const shown = day ? entries : entries.slice(0, LATEST);
  const isNow = month === store.data.today.slice(0, 7);
  const options = { currency: ledgerCurrency(), numberFormat: store.data.settings.numberFormat, onOpen: openEntrySheet };
  const aside = day
    ? button({ label: `Show all of ${name}`, kind: 'text', class: 'aside-btn', onClick: () => historyMonth.set({ day: null }) })
    : entries.length > 0 && button({ label: 'See all →', kind: 'text', class: 'aside-btn', onClick: openDetail });
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'latest-title' },
    sectionHeader(day ? shortDate(day) : isNow ? 'Latest' : `Latest in ${name}`, aside, { id: 'latest-title' }),
    shown.length
      ? h(
          'ul',
          { class: 'rows' },
          shown.map((e) => h('li', null, entryRow(e, { ...options, meta: day ? entryMeta(e) : [shortDate(e.day), entryMeta(e)].filter(Boolean).join(' · ') }))),
        )
      : !loading &&
        h(
          'p',
          { class: 'empty' },
          h('strong', null, view.filter === 'income' ? `Nothing came in during ${name}` : `No purchases logged in ${name}`),
          view.filter !== 'income' && 'Bills you’ve confirmed are under Recurring.',
        ),
  );
}

function key(data) {
  const days = Object.values(data.days);
  const parts = [
    view.filter !== 'income' && days.some((d) => d.spent > 0) && h('span', null, h('i', { class: 'key-heat' }), 'darker = spent more'),
    view.filter !== 'purchase' && days.some((d) => d.earned > 0) && h('span', null, h('i', { class: 'key-in' }), 'income'),
  ].filter(Boolean);
  return parts.length > 0 && h('div', { class: 'cal-key', 'aria-hidden': 'true' }, parts);
}

function renderHistoryCalendar() {
  const onPage = historyMonth.load(historyMonth.month);
  const around = historyMonth.around;
  const beside = historyMonth.load(around.month);
  return {
    left: [
      chips({
        label: 'Show',
        name: 'cal-filter',
        options: FILTERS,
        value: view.filter,
        onChange: (filter) => {
          if (flipping()) return;
          view.filter = filter;
          historyMonth.set({ day: null });
        },
      }),
      beside.data.value && total(beside.data.value, around.month),
      h('div', null, historyMonth.calendar(onPage.data.value, cellsFor(onPage.data.value)), onPage.data.value && key(onPage.data.value)),
    ],
    right: [
      historyMonth.failed(around.month, beside),
      beside.entries.value && list(beside.entries, around),
      h(
        'button',
        { type: 'button', class: 'more-detail', dataset: { key: 'more-detail' }, onclick: openDetail },
        h(
          'span',
          { class: 'row-text' },
          h('span', { class: 't-body-medium' }, 'More detail'),
          h('span', { class: 't-small muted' }, 'Everything, with categories, date ranges, search and export'),
        ),
        icon(ICONS.chevronRight),
      ),
    ],
  };
}

export function renderHistory() {
  if (view.detail) return renderHistoryDetail({ onBack: closeDetail });
  const { left, right } = view.calendar === 'recurring' ? renderRecurringCalendar() : renderHistoryCalendar();
  return h(
    'div',
    { class: 'view view-history' },
    h('h1', { class: 'visually-hidden' }, 'History'),
    h(
      'div',
      { class: 'history-left' },
      segmented({
        label: 'Calendar',
        name: 'cal-which',
        options: [
          { value: 'history', label: 'History' },
          { value: 'recurring', label: 'Recurring' },
        ],
        value: view.calendar,
        onChange: (calendar) => {
          cancelFlip();
          view.calendar = calendar;
          redraw();
        },
      }),
      left,
    ),
    h('div', { class: 'history-right' }, right),
  );
}

// Leaving History and coming back starts on this month's History calendar
// again, unless Home asked for the Recurring one.
let openOn = 'history';
export function resetHistory() {
  cancelFlip();
  forgetNumber();
  historyMonth.reset();
  recurringMonth.reset();
  Object.assign(view, { calendar: openOn, filter: 'all', detail: false, scroll: 0 });
  openOn = 'history';
}

export function openRecurringCalendar() {
  openOn = 'recurring';
  location.hash = '#history';
  window.scrollTo({ top: 0 });
}
