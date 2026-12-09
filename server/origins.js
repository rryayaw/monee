// Extra origins monee may be reached at, such as a Tailscale HTTPS name
// (`tailscale serve` on this computer forwarding to 127.0.0.1). Off unless
// MONEE_ALLOWED_ORIGIN is set; the server still only listens on 127.0.0.1.

// Parses "https://a.example, https://b.example" into normalised origins.
// Throws an Error with a plain message for anything that isn't a bare origin.
export function parseAllowedOrigins(text) {
  if (text === undefined || text === null || String(text).trim() === '') return [];
  const out = [];
  for (const raw of String(text).split(',')) {
    const entry = raw.trim();
    if (!entry) continue;
    let url;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(`MONEE_ALLOWED_ORIGIN: "${entry}" isn't a URL. Use something like https://my-mac.tail1234.ts.net`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error(`MONEE_ALLOWED_ORIGIN: "${entry}" must start with https:// or http://.`);
    }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
      throw new Error(`MONEE_ALLOWED_ORIGIN: "${entry}" must be just the scheme and host, with no path, query or login.`);
    }
    if (!out.some((o) => o.origin === url.origin)) out.push({ origin: url.origin, host: url.host });
  }
  return out;
}
