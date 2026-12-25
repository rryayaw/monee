import { route } from '../api.js';

// One month (?month=YYYY-MM, default this month) of each calendar in the History tab.
const month = (query) => ({ month: query.get('month') || undefined });

route('GET', '/calendar/history', ({ ledger, query }) => ledger.calendar.history(month(query)));

route('GET', '/calendar/recurring', ({ ledger, query }) => ({
  ...ledger.calendar.recurring(month(query)),
  // true while logos are on and some haven't been asked for yet
  logosWanted: ledger.logos.wanted().length > 0,
}));
