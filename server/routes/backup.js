import { route, HttpError, MAX_RESTORE_BYTES } from '../api.js';
import { today } from '../../ledger.js';
import { failFields } from '../../ledger/errors.js';
import { appState } from './state.js';

function download(res, type, filename, text) {
  res.writeHead(200, {
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
  res.end(text);
}

route('GET', '/backup', ({ ledger, res }) => {
  const backup = ledger.backup.export();
  if (!backup) throw new HttpError(404, 'There’s nothing to back up yet.');
  download(res, 'application/json', `monee-backup-${today()}.json`, `${JSON.stringify(backup, null, 2)}\n`);
}, { recentPassword: true });

// Every entry, or with ?start=&end= (and q, type, categoryId) only those History shows.
route('GET', '/export.csv', ({ ledger, query, res }) => {
  const [start, end] = [query.get('start'), query.get('end')];
  const some = ['start', 'end', 'q', 'type', 'categoryId'].some((k) => query.has(k));
  if (some && !(start && end)) failFields({ start: 'Choose a start and end date.' });
  const csv = ledger.backup.exportCsv(
    some ? { start, end, q: query.get('q') ?? '', type: query.get('type') || 'all', categoryId: query.get('categoryId') || null } : {},
  );
  if (csv === null) throw new HttpError(404, 'There’s nothing to export yet.');
  download(res, 'text/csv', `monee-entries-${some ? `${start}-to-${end}` : today()}.csv`, csv);
}, { recentPassword: true });

// The client reads the chosen file and sends its text as { json }.
route(
  'POST',
  '/restore',
  ({ ledger, body }) => {
    const restored = ledger.backup.restore(body.json);
    return { restored, state: appState(ledger) };
  },
  { maxBytes: MAX_RESTORE_BYTES, recentPassword: true },
);

// Needs { confirm: "DELETE" } so a stray request can't wipe the ledger.
// Restores one of the daily copies: { day }.
route('POST', '/copies/restore', ({ ledger, body }) => {
  const restored = ledger.copies.restore(body.day);
  return { restored, state: appState(ledger) };
}, { recentPassword: true });

route('POST', '/delete-all', ({ ledger, body }) => {
  if (body.confirm !== 'DELETE') failFields({ confirm: 'Type DELETE to confirm.' });
  ledger.copies.clear();
  ledger.backup.wipe();
  return appState(ledger);
}, { recentPassword: true });
