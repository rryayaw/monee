import { isIP } from 'node:net';
import { MAX_IMAGE_BYTES } from '../ledger/logos.js';

// Gets a company's logo from its own website: the icon it offers for browser
// tabs and home screens. This is the only place monee uses the internet, and
// only after logos are turned on in Settings. The request says nothing about
// the ledger or that it comes from monee.

const TIMEOUT = 8000;
const MAX_PAGE_BYTES = 1572864;
const MAX_REDIRECTS = 5;
const GOOD_SIZE = 96; // sharp enough for a tile on a phone
const MIN_SIZE = 32;
const AT_ONCE = 4;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; icon-fetcher)',
  Accept: 'text/html, image/png, image/*;q=0.9',
};

// Only ordinary public websites over https, wherever a page or redirect points.
export function isPublicSite(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return url.protocol === 'https:' && !url.username && !url.port && host.includes('.') && !isIP(host) && !/\.(local|localhost|internal|lan|home|arpa)$/.test(host);
}

async function readUpTo(res, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > max) break; // leaving the loop cancels the download
  }
  return { bytes: Buffer.concat(chunks), whole: size <= max };
}

async function get(address, max, fetcher) {
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isPublicSite(url)) return null;
    const res = await fetcher(url.href, {
      redirect: 'manual',
      credentials: 'omit',
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!next) return { ok: res.ok, url, ...(await readUpTo(res, max)) };
    await res.body?.cancel();
    url = new URL(next, url);
  }
  return null;
}

// What an image really is, from its first bytes, and how wide. SVG is left
// out on purpose: it can carry scripts.
export function readImage(b) {
  if (b.length < 26) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { type: 'image/png', size: b.readUInt32BE(16) };
  if (b.readUInt32BE(0) === 0x00000100) {
    const count = Math.min(b.readUInt16LE(4), Math.floor((b.length - 6) / 16));
    const sizes = Array.from({ length: count }, (_, i) => b[6 + i * 16] || 256);
    return sizes.length ? { type: 'image/x-icon', size: Math.max(...sizes) } : null;
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image/jpeg', size: GOOD_SIZE };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { type: 'image/webp', size: GOOD_SIZE };
  return null;
}

// The icons a page links to, most promising first.
export function iconLinks(html, base) {
  const attribute = (tag, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replaceAll('&amp;', '&');
  };
  const links = [];
  for (const [tag] of html.matchAll(/<link\b[^>]{0,2000}>/gi)) {
    const rel = attribute(tag, 'rel').toLowerCase().split(/\s+/);
    const apple = rel.some((r) => r.startsWith('apple-touch-icon'));
    const href = attribute(tag, 'href');
    if ((!apple && !rel.includes('icon')) || !href || /\.svg(\?|$)|^data:/i.test(href)) continue;
    const size = Number.parseInt(attribute(tag, 'sizes'), 10) || (apple ? 180 : 16);
    try {
      links.push({ url: new URL(href, base).href, size });
    } catch {
      // not an address
    }
  }
  return links.sort((a, b) => b.size - a.size).map((l) => l.url);
}

// { type, bytes }, or null when the site has nothing to use. Throws when the
// site can't be reached, so that can be tried again.
export async function fetchLogo(domain, fetcher = fetch) {
  const home = `https://${domain}/`;
  const page = await get(home, MAX_PAGE_BYTES, fetcher);
  const base = page?.url.href ?? home;
  const candidates = [
    ...(page ? iconLinks(page.bytes.toString('utf8'), base).slice(0, 4) : []),
    new URL('/apple-touch-icon.png', base).href,
    new URL('/favicon.ico', base).href,
  ];
  let best = null;
  for (const address of new Set(candidates)) {
    const file = await get(address, MAX_IMAGE_BYTES, fetcher).catch(() => null);
    const image = file?.ok && file.whole ? readImage(file.bytes) : null;
    if (!image || image.size < MIN_SIZE || image.size <= (best?.size ?? 0)) continue;
    best = { ...image, bytes: file.bytes };
    if (best.size >= GOOD_SIZE) break;
  }
  return best && { type: best.type, bytes: best.bytes };
}

// Gets every logo the ledger still wants, a few at a time. Returns how many
// were saved. A second call while one is running shares its result.
const running = new WeakMap();
export function fetchWanted(ledger, getLogo = fetchLogo) {
  if (running.has(ledger)) return running.get(ledger);
  const queue = ledger.logos.wanted();
  let saved = 0;
  const worker = async () => {
    while (queue.length && ledger.logos.isOn()) {
      const domain = queue.shift();
      let image;
      try {
        image = await getLogo(domain);
      } catch {
        continue; // offline, or the site didn't answer: ask again another time
      }
      if (ledger.logos.save(domain, image)) saved += 1;
    }
  };
  const all = Promise.all(Array.from({ length: AT_ONCE }, worker))
    .then(() => saved)
    .finally(() => running.delete(ledger));
  running.set(ledger, all);
  return all;
}
