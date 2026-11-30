import { h } from '../ui/dom.js';
import { store } from '../store.js';
import { ledgerCurrency, fmt } from './common.js';
import { money, dayMonth } from '../format.js';
import { sectionHeader } from '../ui/rows.js';
import { startLog } from './log.js';
import { openRecurringSheet } from './recurring-sheet.js';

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

export function renderHome() {
  return h('div', { class: 'view view-home' }, h('h1', { class: 'visually-hidden' }, 'Home'), overview(), comingUp());
}

export const setPeek = (id) => {
  peek = id;
};
