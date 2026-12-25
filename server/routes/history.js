import { route } from '../api.js';
import { today, isValidDay } from '../../ledger.js';
import { failFields } from '../../ledger/errors.js';

const dayParam = (query) => {
  const day = query.get('day') || today();
  if (!isValidDay(day)) failFields({ day: 'Enter a valid date.' });
  return day;
};

// Totals and categories for a custom range, ?start=&end= (both included).
function rangeSummary(ledger, query) {
  const start = query.get('start');
  const end = query.get('end');
  const fields = {};
  if (!isValidDay(start)) fields.start = 'Enter a valid start date.';
  if (!isValidDay(end)) fields.end = 'Enter a valid end date.';
  else if (isValidDay(start) && start > end) fields.end = 'Choose an end date on or after the start date.';
  if (Object.keys(fields).length > 0) failFields(fields);
  if (!ledger.account.get()) return { summary: null };
  const period = { start, end };
  return {
    summary: ledger.summary.totals(period),
    byCategory: {
      purchase: ledger.summary.byCategory('purchase', period),
      income: ledger.summary.byCategory('income', period),
    },
  };
}

// The numbers for the month (allowance period) containing ?day=, default today:
// totals, allowance, spending by category and the daily chart series.
// With ?start=&end= instead, just the totals and categories for that range.
route('GET', '/summary', ({ ledger, query }) => {
  if (query.has('start') || query.has('end')) return rangeSummary(ledger, query);
  const day = dayParam(query);
  const summary = ledger.summary.get({ day });
  if (!summary) return { summary: null };
  const { period } = summary;
  return {
    summary,
    byCategory: {
      purchase: ledger.summary.byCategory('purchase', period),
      income: ledger.summary.byCategory('income', period),
    },
    dailySpend: ledger.summary.dailySpend(period),
    before: ledger.summary.before(day),
  };
});

// One page of entries. Without start/end it uses the month containing today.
route('GET', '/history', ({ ledger, query }) => {
  const fallback = ledger.summary.periodFor(today());
  return ledger.history.list({
    start: query.get('start') || fallback.start,
    end: query.get('end') || fallback.end,
    q: query.get('q') ?? '',
    type: query.get('type') || 'all',
    categoryId: query.get('categoryId') || null,
    hideRecurring: query.get('hideRecurring') === '1',
    limit: query.has('limit') ? Number(query.get('limit')) : 20,
    offset: query.has('offset') ? Number(query.get('offset')) : 0,
  });
});
