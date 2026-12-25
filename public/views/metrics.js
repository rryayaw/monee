import { h } from '../ui/dom.js';
import { fmt } from './common.js';

// The numbers Home can show, what each means, and the line under it.
// Shared by Home, its layout picker and Settings.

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

// How far spending is past this month's allowance, or 0.
export const overAllowance = (s) => Math.max(0, -(s.allowance?.planned ?? 0));

// The name and amount to show: past the allowance, "Over allowance €20"
// rather than "Allowance left −€20".
export function shownMetric(id, s) {
  const over = id === 'allowance_left' && overAllowance(s);
  return over ? { label: 'Over allowance', value: over } : { label: metricLabel(id), value: metricValue(id, s) };
}

// Signed metrics show + / − and turn blue when positive.
export const SIGNED = new Set(['net_month', 'net_total']);

export function caption(id, s) {
  const signedNet = h('span', { class: s.netMonth > 0 ? 'money-in' : null }, fmt(s.netMonth, { signed: true }));
  switch (id) {
    case 'allowance_left': {
      const a = s.allowance;
      if (!a) return 'Set a monthly allowance in Settings';
      if (overAllowance(s)) return `${fmt(a.spent)} spent of ${fmt(a.amount + a.carried)}`;
      const perDay = `about ${fmt(a.perDayLeft)} a day for ${a.daysLeft} ${a.daysLeft === 1 ? 'day' : 'days'} left`;
      // Less money than the plan allows: say so, rather than promise money that isn't there.
      if (a.limitedByBalance) return a.left > 0 ? `${perDay}, limited by your balance` : 'your balance has nothing left to spend';
      return a.left > 0 ? perDay : 'nothing left this month';
    }
    case 'spent_month':
      if (!s.allowance) return 'purchases this month';
      // some bills are kept out of the allowance
      if (s.outsideMonth > 0) return `${fmt(s.allowance.spent)} of it counts towards your ${fmt(s.allowance.amount)} allowance`;
      return `of ${fmt(s.allowance.amount)} allowance`;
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

export const METRIC_HELP = {
  balance: 'What you have right now, starting balance included.',
  allowance_left: 'Monthly allowance minus what you’ve spent this month, except bills kept out of it.',
  spent_month: 'Every purchase this month.',
  earned_month: 'Every income this month.',
  net_month: 'Earned minus spent this month.',
  net_total: 'Earned minus spent since you started monee.',
};

export const metricLabel = (id) => (METRICS.find((m) => m.id === id) ?? METRICS[0]).label;

// The numbers Home shows, main first, from settings (old ledgers: just the big number).
export function homeMetrics(settings) {
  const list = (settings.homeMetrics ?? [settings.bigNumber]).filter((id) => METRICS.some((m) => m.id === id));
  return list.length ? list : ['balance'];
}
