import { h, icon } from '../ui/dom.js';
import { ICONS } from '../ui/icons.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { monthYear, dayMonth, shortDate, amountWidth } from '../format.js';
import { fmt, load, forget, ledgerCurrency } from './common.js';
import { segmented, button, chips, field } from '../ui/controls.js';
import { sectionHeader, entryRow, entryMeta } from '../ui/rows.js';
import { openEntrySheet } from './entry-sheet.js';
import { downloadWithPassword } from './confirm-password.js';
import { firstDay, lastDay } from '../ui/calendar.js';

// Everything logged, recurring purchases included, with categories, date
// ranges, search and export. Opened from the History calendar.
//
// What's on screen: a month (allowance period, any day inside it) by default,
// or a custom range picked from presets or two dates.
const view = {
  mode: 'month',
  day: null,
  preset: '30d',
  range: null,
  catKind: 'purchase',
  showAllCats: false,
  pages: 1,
  q: '',
  type: 'all',
  categoryId: '',
};
const PAGE = 20;
const MOST_AT_ONCE = 200; // what the server sends per request

const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

// Same day of the month, n months later (start days are 1–28, so always valid).
const addMonths = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10);
};

// The month containing `day` when months start on `startDay` (mirrors ledger/summary.js).
function periodFor(day, startDay = 1) {
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1 - (d < startDay ? 1 : 0), startDay)).toISOString().slice(0, 10);
  return { start, end: addDays(addMonths(start, 1), -1) };
}

const startDay = () => store.data.settings.allowanceStartDay ?? 1;

const periodLabel = ({ start, end }, thisYear) =>
  // calendar months read as "November 2026"; payday months as "15 Nov – 14 Dec"
  start.endsWith('-01') ? monthYear(start) : `${dayMonth(start, thisYear)} – ${dayMonth(end, thisYear)}`;

// Every month from the first one with anything in it up to now, newest first.
function monthOptions() {
  const { today, summary } = store.data;
  const current = periodFor(today, startDay());
  const months = [];
  for (let p = current; months.length < 600; p = periodFor(addDays(p.start, -1), startDay())) {
    months.push(p);
    if (p.start <= summary.firstDay) break;
  }
  return months;
}

const PRESETS = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 3 months' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
];

function presetRange(preset) {
  const { today, summary } = store.data;
  const back = { '7d': 6, '30d': 29, '90d': 89 }[preset];
  if (back !== undefined) return { start: addDays(today, -back), end: today };
  if (preset === 'year') return { start: `${today.slice(0, 4)}-01-01`, end: today };
  return { start: summary.firstDay, end: today };
}

// The dates currently shown, whichever mode is on.
function currentRange() {
  if (view.mode === 'range') return view.preset === 'custom' && view.range ? view.range : presetRange(view.preset);
  return periodFor(view.day ?? store.data.today, startDay());
}

function monthData() {
  const { entriesVersion = 0, settings } = store.data;
  if (view.mode === 'range') {
    const { start, end } = currentRange();
    return load('history:summary', ['range', start, end, entriesVersion].join(':'), () => api.rangeSummary(start, end));
  }
  const day = view.day ?? store.data.today;
  const key = [day, entriesVersion, settings.allowanceStartDay].join(':');
  return load('history:summary', key, () => api.summary(day));
}

const redraw = (patch) => {
  Object.assign(view, patch, { pages: 1 });
  store.setUi({});
};

// The dates come from the view, not the loaded summary, so the picker updates
// at once while the numbers below catch up.
function periodPicker(period, total) {
  const { today } = store.data;
  const thisYear = Number(today.slice(0, 4));
  const end = period.end > today ? today : period.end;
  const count = total === undefined ? '' : ` · ${total} ${total === 1 ? 'entry' : 'entries'}`;
  const days = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;

  const monthPicker = () =>
    h(
      'label',
      { class: 'period-month' },
      h('span', { class: 'visually-hidden' }, 'Month'),
      h(
        'select',
        { id: 'hist-month', class: 'period-select', onchange: (e) => redraw({ day: e.target.value }) },
        monthOptions().map((p) =>
          h('option', { value: p.start, selected: p.start === period.start }, periodLabel(p, thisYear)),
        ),
      ),
    );

  const rangePicker = () => {
    const setDates = (patch) => {
      let { start, end: to } = { ...currentRange(), ...patch };
      if (!start || !to) return;
      if (start > to) [start, to] = [to, start];
      redraw({ preset: 'custom', range: { start, end: to } });
    };
    return h(
      'div',
      { class: 'period-range' },
      chips({
        label: 'Range',
        name: 'hist-preset',
        options: PRESETS,
        value: view.preset,
        onChange: (preset) => redraw({ preset }),
      }),
      h(
        'div',
        { class: 'field-pair' },
        field({ label: 'From', type: 'date', value: period.start, max: today, onChange: (v) => setDates({ start: v }) }),
        field({ label: 'To', type: 'date', value: period.end, max: today, onChange: (v) => setDates({ end: v }) }),
      ),
    );
  };

  return h(
    'div',
    { class: 'period' },
    h(
      'div',
      { class: 'period-head' },
      view.mode === 'month'
        ? monthPicker()
        : h('h2', { class: 't-title' }, `${dayMonth(period.start, thisYear)} – ${dayMonth(end, thisYear)}`),
      segmented({
        label: 'Period',
        name: 'hist-mode',
        options: [
          { value: 'month', label: 'Month' },
          { value: 'range', label: 'Range' },
        ],
        value: view.mode,
        onChange: (mode) => redraw({ mode }),
      }),
    ),
    view.mode === 'range' && rangePicker(),
    h(
      'p',
      { class: 't-caption muted', 'aria-live': 'polite' },
      view.mode === 'month'
        ? `${dayMonth(period.start, thisYear)} – ${dayMonth(end, thisYear)}${count}, recurring included`
        : `${days} ${days === 1 ? 'day' : 'days'}${count}, recurring included`,
    ),
  );
}

// "€40 less than by 25 Nov": this month's spending beside the month before,
// up to the same day while this month is still going.
function versusBefore(before, spent) {
  if (!before) return null;
  const thisYear = Number(store.data.today.slice(0, 4));
  const by = before.whole ? 'the month before' : `by ${dayMonth(before.period.end, thisYear)}`;
  const diff = spent - before.spent;
  const words = diff === 0 ? `The same as ${by}` : `${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} spent than ${by}`;
  return h('p', { class: 't-small muted versus' }, `${words} (${fmt(before.spent)})`);
}

function stats(s) {
  const stat = (label, value, cls) => h('div', { class: 'stat' }, h('span', { class: 't-caption muted' }, label), h('span', { class: ['stat-value', cls] }, value));
  const [spent, earned, net] = [fmt(s.spentMonth), fmt(s.earnedMonth), fmt(s.netMonth, { signed: true })];
  return h(
    'div',
    // the three shrink together until the widest fits
    { class: 'stats', style: { '--ems': Math.max(...[spent, earned, net].map(amountWidth)) } },
    stat('Spent', spent),
    stat('Earned', earned, s.earnedMonth > 0 && 'money-in'),
    stat('Net', net, s.netMonth > 0 && 'money-in'),
  );
}

// Shows one category's entries, or everything again if it's already chosen.
function pickCategory(c) {
  const on = String(view.categoryId) === String(c.categoryId);
  redraw(on ? { type: 'all', categoryId: '' } : { type: view.catKind, categoryId: String(c.categoryId) });
  if (on) return;
  const title = document.getElementById('entries-title');
  if (title && title.getBoundingClientRect().top > window.innerHeight * 0.7) {
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    title.closest('section').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  }
}

// Bars for each category's share of spending (or earning) this month.
// Tapping one shows its entries.
function byCategory(data) {
  const list = data.byCategory[view.catKind];
  const shown = view.showAllCats ? list : list.slice(0, 5);
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'by-category' },
    sectionHeader('By category', 'tap one to see its entries', { id: 'by-category' }),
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
                'button',
                {
                  type: 'button',
                  class: 'cat-bar-line',
                  dataset: { key: `cat-bar:${c.categoryId}` },
                  'aria-pressed': String(String(view.categoryId) === String(c.categoryId)),
                  title: 'Show these entries',
                  onclick: () => pickCategory(c),
                },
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
  const { q, type, categoryId } = view;
  const wanted = PAGE * view.pages;
  return load('history:entries', key, async () => {
    const entries = [];
    let page;
    do {
      page = await api.history({
        start: period.start,
        end: period.end,
        q,
        type,
        categoryId,
        limit: Math.min(MOST_AT_ONCE, wanted - entries.length),
        offset: entries.length,
      });
      entries.push(...page.entries);
    } while (page.hasMore && entries.length < wanted);
    return { ...page, entries };
  });
}

function retryEntries() {
  forget('history:entries');
  store.setUi({});
}

let searchTimer;
const filtersOn = () => Boolean(view.q || view.type !== 'all' || view.categoryId);

const clearFilters = () => {
  clearTimeout(searchTimer);
  redraw({ q: '', type: 'all', categoryId: '' });
};

// "12 entries in December · −€83.20", and the ways out of a filter. Search
// covers the chosen dates only, so it says so and offers the rest.
function matching(page, period) {
  if (!filtersOn() || !page) return null;
  const allTime = view.mode === 'range' && view.preset === 'all';
  const count = page.total ? `${page.total} ${page.total === 1 ? 'entry' : 'entries'}` : 'Nothing';
  return h(
    'div',
    { class: 'matching' },
    h(
      'p',
      { class: 't-small', 'aria-live': 'polite' },
      `${count} ${whenLabel(period)}`,
      page.total > 0 && [' · ', h('strong', { class: page.net > 0 ? 'money-in' : null }, fmt(page.net, { signed: page.net > 0 }))],
    ),
    view.q && !allTime && h('button', { type: 'button', class: 'link-btn', onclick: () => redraw({ mode: 'range', preset: 'all' }) }, 'Search all time'),
    h('button', { type: 'button', class: 'link-btn', onclick: clearFilters }, 'Clear filters'),
  );
}

// "in December" for a calendar month, "in all time", or "in these dates"
function whenLabel(period) {
  if (view.mode === 'range') return view.preset === 'all' ? 'in all time' : 'in these dates';
  return startDay() === 1 ? `in ${monthYear(period.start).split(' ')[0]}` : 'in this month';
}

function filters(period) {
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
        placeholder: `Search ${whenLabel(period)}`,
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
    filters(period),
    matching(page, period),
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
                h('li', null, entryRow(e, { currency, numberFormat, meta: entryMeta(e, e.recurring && 'recurring'), onOpen: openEntrySheet })),
              ),
            ),
          );
        })
      : !slot.loading && !slot.error && filtersOn()
        ? h('p', { class: 'empty' }, h('strong', null, 'Nothing matches'), view.q && !(view.mode === 'range' && view.preset === 'all') ? 'Search only looks at the dates chosen above.' : 'Try other words, or clear the filters.')
        : !slot.loading &&
          !slot.error &&
          h(
            'div',
            { class: 'empty' },
            h('strong', null, view.mode === 'month' ? 'No entries this month' : 'No entries in this range'),
            'Everything you log shows up here, grouped by day.',
            h('a', { class: 'btn btn-secondary', href: '#log' }, 'Go to Log'),
          ),
    slot.error &&
      h(
        'div',
        { class: 'empty', role: 'alert' },
        h('strong', null, 'Couldn’t load these entries'),
        slot.error.message,
        button({ label: 'Try again', kind: 'text', onClick: retryEntries }),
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
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-text',
            onclick: () =>
              downloadWithPassword(
                api.exportHref({ start: period.start, end: period.end, q: view.q, type: view.type, categoryId: view.categoryId }),
                'Enter your password to export these entries.',
              ),
          },
          page.total === 1 ? 'Export this entry' : `Export these ${page.total}`,
        ),
      ),
  );
}

export function renderHistoryDetail({ onBack }) {
  const slot = monthData();
  const data = slot.value;
  const period = currentRange();
  return h(
    'div',
    { class: 'view view-history' },
    h(
      'div',
      { class: 'detail-head' },
      h('button', { type: 'button', class: 'icon-btn', dataset: { key: 'detail-back' }, 'aria-label': 'Back to the calendar', onclick: onBack }, icon(ICONS.chevronLeft)),
      h('h1', { class: 't-title' }, 'More detail'),
    ),
    data &&
      h(
        'div',
        { class: 'history-left' },
        h(
          'div',
          { class: 'history-summary' },
          periodPicker(period, filtersOn() ? undefined : entriesData(period).value?.total),
          h('div', { class: 'stack tight' }, stats(data.summary), view.mode === 'month' && versusBefore(data.before, data.summary.spentMonth)),
        ),
        byCategory(data),
      ),
    data && h('div', { class: 'history-right' }, entriesList(period)),
  );
}

// Opens on the month the calendar was showing. When months start on a payday,
// an earlier calendar month is shown as a range, so the numbers match it.
export function openDetailOn({ month, type = 'all' }) {
  const { today } = store.data;
  const past = month < today.slice(0, 7);
  const asRange = past && startDay() !== 1;
  Object.assign(view, {
    mode: asRange ? 'range' : 'month',
    day: past && !asRange ? firstDay(month) : null,
    preset: asRange ? 'custom' : '30d',
    range: asRange ? { start: firstDay(month), end: lastDay(month) } : null,
    catKind: type === 'income' ? 'income' : 'purchase',
    showAllCats: false,
    pages: 1,
    q: '',
    type,
    categoryId: '',
  });
}
