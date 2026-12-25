import { route, HttpError } from '../api.js';
import { fetchWanted } from '../logos.js';

route('PUT', '/logos', ({ ledger, body }) => ({ logos: ledger.logos.setOn(body.on) }));

// Asks company sites for the logos still missing. Does nothing while logos are off.
route('POST', '/logos/fetch', async ({ ledger, fetchLogo }) => ({ saved: await fetchWanted(ledger, fetchLogo) }));

// A saved logo. Never goes to the internet itself.
route('GET', '/logos/(?<domain>[a-z0-9.-]+)', ({ ledger, params, res }) => {
  const logo = ledger.logos.get(params.domain);
  if (!logo) throw new HttpError(404, 'No logo saved.');
  res.writeHead(200, {
    'Content-Type': logo.type,
    'Content-Length': logo.bytes.length,
    // The page redraws often; this keeps the logo from blinking.
    'Cache-Control': 'private, max-age=3600',
  });
  res.end(logo.bytes);
});
