import { h, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { monthYear, dayMonth } from '../format.js';
import { fmt, load } from './common.js';
import { segmented, button, chips } from '../ui/controls.js';
import { sectionHeader, entryRow, entryMeta } from '../ui/rows.js';
import { ledgerCurrency } from './common.js';
import { shortDate } from '../format.js';
import { openEntrySheet } from './entry-sheet.js';

// Which month (allowance period) is on screen: any day inside it.
const view = { day: null, catKind: 'purchase', showAllCats: false, pages: 1, q: '', type: 'all', categoryId: '' };
const PAGE = 20;

const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

function monthData() {
  const day = view.day ?? store.data.today;
  const { settings } = store.data;
  const key = [day, store.data.entriesVersion ?? 0, settings.allowanceStartDay].join(':');
  return load('history:summary', key, () => api.summary(day));
}

function monthSwitcher(summary, total) {
  const { today } = store.data;
  const { period } = summary;
  const isCurrent = period.start <= today && today <= period.end;
  const thisYear = Number(today.slice(0, 4));
  const go = (day) => {
    view.day = day;
    view.pages = 1;
    store.setUi({});
  };
  const end = isCurrent ? today : period.end;
  return h(
    'div',
    { class: 'month' },
    h(
      'div',
      { class: 'month-switcher' },
      h(
        'button',
        { type: 'button', class: 'icon-btn round', 'aria-label': 'Previous month', onclick: () => go(addDays(period.start, -1)) },
        icon(ICONS.chevronLeft),
      ),
      h(
        'h2',
        { class: 'month-title t-title', 'aria-live': 'polite' },
        // calendar months read as "November 2026"; payday months as "15 Nov – 14 Dec"
        period.start.endsWith('-01') ? monthYear(period.start) : `${dayMonth(period.start, thisYear)} – ${dayMonth(period.end, thisYear)}`,
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn round',
          'aria-label': 'Next month',
          disabled: isCurrent,
          onclick: () => go(addDays(period.end, 1)),
        },
        icon(ICONS.chevronRight),
      ),
    ),
    h(
      'p',
      { class: 'month-sub t-caption muted' },
      `${dayMonth(period.start, thisYear)} – ${dayMonth(end, thisYear)}${total === undefined ? '' : ` · ${total} ${total === 1 ? 'entry' : 'entries'}`}`,
    ),
  );
}

function stats(s) {
  const stat = (label, value, cls) => h('div', { class: 'stat' }, h('span', { class: 't-caption muted' }, label), h('span', { class: ['stat-value', cls] }, value));
  return h(
    'div',
    { class: 'stats' },
    stat('Spent', fmt(s.spentMonth)),
    stat('Earned', fmt(s.earnedMonth), s.earnedMonth > 0 && 'money-in'),
    stat('Net', fmt(s.netMonth, { signed: true }), s.netMonth > 0 && 'money-in'),
  );
}

// Bars for each category's share of spending (or earning) this month.
function byCategory(data) {
  const list = data.byCategory[view.catKind];
  const shown = view.showAllCats ? list : list.slice(0, 5);
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'by-category' },
    sectionHeader('By category', view.catKind === 'purchase' ? 'share of spending' : 'share of income', { id: 'by-category' }),
    segmented({
      label: 'Show',
      name: 'hist-cat-kind',
      options: [
        { value: 'purchase', label: 'Spent' },
        { value: 'income', label: 'Earned' },
      ],
      value: view.catKind,
      onChange: (k) => {
        view.catKind = k;
        view.showAllCats = false;
        store.setUi({});
      },
    }),
    list.length
      ? h(
          'ul',
          { class: 'cat-bars' },
          shown.map((c) => {
            const pct = Math.round(c.share * 100);
            return h(
              'li',
              { class: 'cat-bar' },
              h(
                'div',
                { class: 'cat-bar-line' },
                h('span', { class: 'cat-bar-name' }, c.name),
                h('span', { class: ['cat-bar-amount', view.catKind === 'income' && 'money-in'] }, fmt(c.total)),
                h('span', { class: 'cat-bar-pct t-caption muted' }, `${pct}%`),
              ),
              h(
                'div',
                { class: 'cat-bar-track', role: 'presentation' },
                h('span', { class: ['cat-bar-fill', view.catKind === 'income' && 'is-income'], style: { width: `${Math.max(1, c.share * 100)}%` } }),
              ),
            );
          }),
        )
      : h('p', { class: 'empty' }, h('strong', null, 'No categories to show'), 'Once you log a few entries, you’ll see where the money went.'),
    list.length > 5 &&
      h(
        'div',
        null,
        button({
          label: view.showAllCats ? 'Show top 5' : `Show all ${list.length} categories`,
          kind: 'text',
          onClick: () => {
            view.showAllCats = !view.showAllCats;
            store.setUi({});
          },
        }),
      ),
  );
}

function entriesData(period) {
  const key = [period.start, period.end, view.pages, view.q, view.type, view.categoryId, store.data.entriesVersion ?? 0].join(':');
  return load('history:entries', key, () =>
    api.history({
      start: period.start,
      end: period.end,
      q: view.q,
      type: view.type,
      categoryId: view.categoryId,
      limit: PAGE * view.pages,
    }),
  );
}

let searchTimer;
const filtersOn = () => Boolean(view.q || view.type !== 'all' || view.categoryId);

function filters() {
  const setFilter = (patch) => {
    Object.assign(view, patch, { pages: 1 });
    store.setUi({});
  };
  const cats = [...store.data.categories.purchase, ...store.data.categories.income];
  const typeOptions = [
    { value: 'all', label: 'All' },
    { value: 'purchase', label: 'Purchases' },
    { value: 'income', label: 'Income' },
  ];
  return h(
    'div',
    { class: 'filters' },
    h(
      'label',
      { class: 'search' },
      h('span', { class: 'visually-hidden' }, 'Search entries'),
      icon(ICONS.search),
      h('input', {
        id: 'hist-search',
        type: 'search',
        class: 'search-input',
        placeholder: 'Search entries',
        value: view.q,
        oninput: (e) => {
          clearTimeout(searchTimer);
          const q = e.target.value;
          // wait for a pause in typing before searching
          searchTimer = setTimeout(() => setFilter({ q }), 250);
        },
      }),
    ),
    h(
      'div',
      { class: 'filter-row' },
      chips({ label: 'Show', name: 'hist-type', options: typeOptions, value: view.type, onChange: (type) => setFilter({ type, categoryId: '' }) }),
      h(
        'label',
        { class: 'metric-chip' },
        h('span', { class: 'visually-hidden' }, 'Category'),
        h(
          'select',
          { id: 'hist-cat', class: 'metric-select small', onchange: (e) => setFilter({ categoryId: e.target.value }) },
          h('option', { value: '', selected: !view.categoryId }, 'All categories'),
          cats
            .filter((c) => view.type === 'all' || c.kind === view.type)
            .map((c) =>
              h(
                'option',
                { value: String(c.id), selected: String(c.id) === String(view.categoryId) },
                view.type === 'all' ? `${c.name} (${c.kind === 'income' ? 'income' : 'purchase'})` : c.name,
              ),
            ),
        ),
      ),
    ),
  );
}

// Every entry in the month, newest first, under a header per day with the day's net.
function entriesList(period) {
  const slot = entriesData(period);
  const page = slot.value;
  const entries = page?.entries ?? [];
  const currency = ledgerCurrency();
  const { numberFormat } = store.data.settings;
  const groups = [];
  for (const e of entries) {
    if (groups.at(-1)?.day !== e.day) groups.push({ day: e.day, entries: [] });
    groups.at(-1).entries.push(e);
  }
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'entries-title' },
    sectionHeader('Entries', 'newest first', { id: 'entries-title' }),
    filters(),
    groups.length
      ? groups.map((g) => {
          const net = page.dayTotals[g.day] ?? 0;
          return h(
            'div',
            { class: 'day-group' },
            h(
              'h3',
              { class: 'day-head' },
              h('span', null, shortDate(g.day)),
              h('span', { class: net > 0 ? 'money-in' : null }, fmt(net, { signed: net > 0 })),
            ),
            h(
              'ul',
              { class: 'rows' },
              g.entries.map((e) =>
                h('li', null, entryRow(e, { currency, numberFormat, meta: entryMeta(e), onOpen: openEntrySheet })),
              ),
            ),
          );
        })
      : !slot.loading && filtersOn()
        ? h('p', { class: 'empty' }, h('strong', null, 'Nothing matches'), 'Try other words, or clear the filters.')
        : !slot.loading &&
          h(
            'div',
            { class: 'empty' },
            h('strong', null, 'No entries this month'),
            'Everything you log shows up here, grouped by day.',
            h('a', { class: 'btn btn-secondary', href: '#log' }, 'Go to Log'),
          ),
    page &&
      page.total > 0 &&
      h(
        'div',
        { class: 'entries-foot' },
        h('span', { class: 't-caption muted', 'aria-live': 'polite' }, `Showing ${entries.length} of ${page.total}`),
        h('span', { class: 'spacer' }),
        page.hasMore &&
          button({
            label: 'Load more',
            kind: 'text',
            onClick: () => {
              view.pages += 1;
              store.setUi({});
            },
          }),
        h('a', { class: 'btn btn-text', href: '/api/export.csv', download: '' }, 'Export CSV'),
      ),
  );
}

export function renderHistory() {
  const slot = monthData();
  const data = slot.value;
  return h(
    'div',
    { class: 'view view-history' },
    h('h1', { class: 'visually-hidden' }, 'History'),
    data &&
      h(
        'div',
        { class: 'history-left' },
        h(
          'div',
          { class: 'history-summary' },
          monthSwitcher(data.summary, filtersOn() ? undefined : entriesData(data.summary.period).value?.total),
          stats(data.summary),
        ),
        byCategory(data),
      ),
    data && h('div', { class: 'history-right' }, entriesList(data.summary.period)),
  );
}

// Leaving History and coming back starts on the current month again.
export const resetHistory = () => {
  Object.assign(view, { day: null, pages: 1 });
};
