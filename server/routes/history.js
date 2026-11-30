import { route } from '../api.js';
import { today, isValidDay } from '../../ledger.js';
import { failFields } from '../../ledger/errors.js';

const dayParam = (query) => {
  const day = query.get('day') || today();
  if (!isValidDay(day)) failFields({ day: 'Enter a valid date.' });
  return day;
};

// The numbers for the month (allowance period) containing ?day=, default today:
// totals, allowance, spending by category and the daily chart series.
route('GET', '/summary', ({ ledger, query }) => {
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
    limit: query.has('limit') ? Number(query.get('limit')) : 20,
    offset: query.has('offset') ? Number(query.get('offset')) : 0,
  });
});
