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

route('GET', '/export.csv', ({ ledger, res }) => {
  const csv = ledger.backup.exportCsv();
  if (csv === null) throw new HttpError(404, 'There’s nothing to export yet.');
  download(res, 'text/csv', `monee-entries-${today()}.csv`, csv);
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
route('POST', '/delete-all', ({ ledger, body }) => {
  if (body.confirm !== 'DELETE') failFields({ confirm: 'Type DELETE to confirm.' });
  ledger.backup.wipe();
  return appState(ledger);
}, { recentPassword: true });
