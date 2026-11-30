import { h } from '../ui/dom.js';
import { store } from '../store.js';
import { ledgerCurrency, fmt, load } from './common.js';
import { spendChart } from '../ui/chart.js';
import { api } from '../api.js';
import { money, dayMonth, convert } from '../format.js';
import { sectionHeader } from '../ui/rows.js';
import { startLog } from './log.js';
import { openRecurringSheet } from './recurring-sheet.js';
import { openEntrySheet } from './entry-sheet.js';

// The values the big number can show, with the caption under each.
export const METRICS = [
  { id: 'balance', label: 'Balance' },
  { id: 'allowance_left', label: 'Allowance left' },
  { id: 'spent_month', label: 'Spent this month' },
  { id: 'earned_month', label: 'Earned this month' },
  { id: 'net_month', label: 'Net this month' },
  { id: 'net_total', label: 'Net since start' },
];

export function metricValue(id, summary) {
  switch (id) {
    case 'allowance_left':
      return summary.allowance ? summary.allowance.left : null;
    case 'spent_month':
      return summary.spentMonth;
    case 'earned_month':
      return summary.earnedMonth;
    case 'net_month':
      return summary.netMonth;
    case 'net_total':
      return summary.netTotal;
    default:
      return summary.balance;
  }
}

// Signed metrics show + / − and turn blue when positive.
const SIGNED = new Set(['net_month', 'net_total']);

function caption(id, s) {
  const signedNet = h('span', { class: s.netMonth > 0 ? 'money-in' : null }, fmt(s.netMonth, { signed: true }));
  switch (id) {
    case 'allowance_left': {
      const a = s.allowance;
      if (!a) return 'Set a monthly allowance in Settings';
      return a.left > 0
        ? `about ${fmt(a.perDayLeft)} a day for ${a.daysLeft} ${a.daysLeft === 1 ? 'day' : 'days'} left`
        : `over by ${fmt(-a.left)} this month`;
    }
    case 'spent_month':
      return s.allowance ? `of ${fmt(s.allowance.amount)} allowance` : 'purchases this month';
    case 'earned_month':
      return 'income this month';
    case 'net_month':
      return 'earned minus spent this month';
    case 'net_total':
      return 'earned minus spent since you started';
    default:
      return [signedNet, ' this month'];
  }
}

// Big number: the symbol small and grey, the number large and light.
function bigValue(id, s) {
  const currency = ledgerCurrency();
  const value = metricValue(id, s);
  if (value === null) return h('p', { class: 'big-value t-display muted' }, '—');
  const { numberFormat } = store.data.settings;
  const number = money(value, currency, numberFormat, { signed: SIGNED.has(id), symbol: false });
  const suffix = numberFormat === 'suffix';
  return h(
    'p',
    { class: ['big-value', SIGNED.has(id) && value > 0 && 'money-in'] },
    !suffix && h('span', { class: 'big-symbol', 'aria-hidden': 'true' }, currency.symbol),
    h('span', { class: 't-display' }, number),
    suffix && h('span', { class: 'big-symbol', 'aria-hidden': 'true' }, ` ${currency.symbol}`),
    h('span', { class: 'visually-hidden' }, ` ${currency.code}`),
  );
}

// "≈ €1,760.06 at your rate" under the big number, when a second currency is on.
function convertedLine(id, s) {
  const { rates, currencies, settings } = store.data;
  const code = rates.showConverted;
  const rate = rates.rates.find((r) => r.code === code);
  const value = metricValue(id, s);
  if (!rate || value === null) return null;
  const target = currencies.find((c) => c.code === code);
  const amount = convert(value, ledgerCurrency().digits, target.digits, rate.perUnit);
  return h(
    'p',
    { class: 't-small muted converted' },
    `≈ ${money(amount, target, settings.numberFormat, { signed: SIGNED.has(id) })}`,
    h('span', { class: 'visually-hidden' }, ` in ${target.name}, at your rate`),
  );
}

let peek = null; // a metric shown just for now, without changing the default

// The chip above the big number. Picking another value shows it until you
// leave Home; the default stays whatever Settings says.
function metricPicker(current, s) {
  return h(
    'label',
    { class: 'metric-chip' },
    h('span', { class: 'visually-hidden' }, 'Show '),
    h(
      'select',
      {
        class: 'metric-select',
        onchange: (e) => {
          peek = e.target.value === store.data.settings.bigNumber ? null : e.target.value;
          store.setUi({});
        },
      },
      METRICS.map((m) => {
        const v = metricValue(m.id, s);
        const text = v === null ? `${m.label} · off` : `${m.label} · ${fmt(v, { signed: SIGNED.has(m.id) })}`;
        return h('option', { value: m.id, selected: m.id === current }, m.id === current ? m.label : text);
      }),
    ),
  );
}

function overview() {
  const s = store.data.summary;
  const id = peek ?? store.data.settings.bigNumber;
  const metric = METRICS.find((m) => m.id === id) ?? METRICS[0];
  return h(
    'section',
    { class: 'overview', 'aria-label': 'Overview' },
    h(
      'div',
      { class: 'big' },
      metricPicker(metric.id, s),
      bigValue(metric.id, s),
      convertedLine(metric.id, s),
      h('p', { class: 't-small muted' }, caption(metric.id, s)),
    ),
    h(
      'div',
      { class: 'quick-actions' },
      h('button', { type: 'button', class: 'action action-primary', onclick: () => startLog('purchase') }, 'Purchase'),
      h('button', { type: 'button', class: 'action', onclick: () => startLog('income') }, 'Income'),
      h('button', { type: 'button', class: 'action', onclick: () => openRecurringSheet() }, 'Recurring'),
    ),
  );
}

const daysUntil = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// The next few recurring items. Expected money, not counted until confirmed.
function comingUp() {
  const { today } = store.data;
  const thisYear = Number(today.slice(0, 4));
  const items = (store.data.recurring ?? []).filter((r) => r.active).slice(0, 3);
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'coming-up' },
    sectionHeader('Coming up', 'expected, not counted yet', { id: 'coming-up' }),
    items.length
      ? h(
          'ul',
          { class: 'upcoming' },
          items.map((r) => {
            const days = daysUntil(today, r.nextDay);
            const badge = days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? `${days} ${days === 1 ? 'day' : 'days'}` : null;
            const signed = r.kind === 'purchase' ? -r.amount : r.amount;
            return h(
              'li',
              null,
              h(
                'button',
                { type: 'button', class: 'upcoming-row', onclick: () => openRecurringSheet(r) },
                h('span', { class: 'upcoming-date' }, dayMonth(r.nextDay, thisYear)),
                h('span', { class: 'upcoming-title' }, r.title, badge && h('span', { class: 'badge' }, badge)),
                h('span', { class: ['row-amount', signed > 0 && 'money-in'] }, fmt(signed, { signed: signed > 0 })),
              ),
            );
          }),
        )
      : h(
          'div',
          { class: 'empty' },
          h('strong', null, 'Nothing coming up'),
          'Add rent, pay or subscriptions to see them before they’re due.',
          h('button', { type: 'button', class: 'btn btn-text', onclick: () => openRecurringSheet() }, '+ Add recurring'),
        ),
  );
}

// This month's numbers (chart series, categories), reloaded after changes.
export function monthSummary() {
  const { today, settings } = store.data;
  const key = [today, store.data.entriesVersion ?? 0, settings.allowance, settings.allowanceStartDay].join(':');
  return load('home:summary', key, () => api.summary(today));
}

function spending() {
  const { today } = store.data;
  const s = store.data.summary;
  const slot = monthSummary();
  const days = slot.value?.dailySpend ?? [];
  const pace = s.allowance?.dailyPace ?? null;
  const thisYear = Number(today.slice(0, 4));
  const total = days.reduce((a, d) => a + d.spent, 0);
  const busiest = days.reduce((a, d) => (d.spent > (a?.spent ?? 0) ? d : a), null);
  const axis = (v, full) => (full ? fmt(v) : String(Math.round(v / 10 ** ledgerCurrency().digits)));
  const description =
    `Spending this month: ${fmt(total)} in total` +
    (busiest ? `, most on ${dayMonth(busiest.day, thisYear)} at ${fmt(busiest.spent)}` : '') +
    (pace ? `. Daily allowance ${fmt(pace)}.` : '.');
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'spending' },
    sectionHeader('Spending this month', `${dayMonth(s.period.start, thisYear)} – ${dayMonth(today, thisYear)}`, { id: 'spending' }),
    total === 0 && !slot.loading
      ? h('p', { class: 'empty tall' }, h('strong', null, 'No spending yet'), 'Your daily chart starts with your first purchase.')
      : days.length > 0 &&
          h(
            'figure',
            { class: 'chart-figure' },
            (() => {
              const svg = spendChart({ days, pace, today, label: axis });
              svg.setAttribute('aria-label', description);
              return svg;
            })(),
            h(
              'figcaption',
              { class: 'chart-legend' },
              pace && h('span', null, h('i', { class: 'key under' }), 'under allowance'),
              h('span', null, h('i', { class: 'key over' }), pace ? 'over allowance' : 'spent'),
              pace && h('span', null, h('i', { class: 'key pace' }), `daily allowance ${fmt(pace)}`),
            ),
          ),
  );
}

// The three latest entries this month, with a link to everything else.
function recent() {
  const { today } = store.data;
  const { period } = store.data.summary;
  const thisYear = Number(today.slice(0, 4));
  const slot = load('home:recent', `${period.start}:${store.data.entriesVersion ?? 0}`, () =>
    api.history({ start: period.start, end: period.end, limit: 3 }),
  );
  const page = slot.value;
  const entries = page?.entries ?? [];
  return h(
    'section',
    { class: 'stack', 'aria-labelledby': 'recent' },
    sectionHeader('Recent', 'latest first', { id: 'recent' }),
    entries.length
      ? [
          h(
            'ul',
            { class: 'recent' },
            entries.map((e) =>
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'recent-row',
                    'aria-label': `${e.title}, ${e.categoryName}, ${dayMonth(e.day, thisYear)}, ${fmt(e.amount, { signed: e.amount > 0 })}. Edit`,
                    onclick: () => openEntrySheet(e),
                  },
                  h('span', { class: 'upcoming-date' }, dayMonth(e.day, thisYear)),
                  h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, e.title), h('span', { class: 'row-meta' }, e.categoryName)),
                  h('span', { class: ['row-amount', e.amount > 0 && 'money-in'] }, fmt(e.amount, { signed: e.amount > 0 })),
                ),
              ),
            ),
          ),
          h(
            'div',
            { class: 'recent-foot' },
            h('span', { class: 't-caption muted' }, `${entries.length} of ${page.total} this month`),
            h('a', { class: 'more-link', href: '#history' }, 'All history →'),
          ),
        ]
      : !slot.loading &&
          h('p', { class: 'empty' }, h('strong', null, 'Nothing logged yet'), 'Use Purchase or Income above to log your first entry. It takes a few seconds.'),
  );
}

export function renderHome() {
  return h(
    'div',
    { class: 'view view-home' },
    h('h1', { class: 'visually-hidden' }, 'Home'),
    h('div', { class: 'home-col' }, overview(), comingUp()),
    h('div', { class: 'home-col' }, spending()),
    h('div', { class: 'home-col' }, recent()),
  );
}

export const setPeek = (id) => {
  peek = id;
};
