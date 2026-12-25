import test from 'node:test';
import assert from 'node:assert/strict';
import { today } from '../../ledger.js';
import { fetchLogo, iconLinks, isPublicSite, readImage } from '../../server/logos.js';
import { startApi } from './helpers.js';

const png = (width) => {
  const b = Buffer.alloc(40);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(width, 16);
  return b;
};
const html = (body) => new Response(body, { headers: { 'Content-Type': 'text/html' } });
const moved = (to) => new Response(null, { status: 302, headers: { Location: to } });

// A made-up internet: address → response. Anything else is a 404.
function internet(pages) {
  const asked = [];
  const fetcher = async (url, init) => {
    asked.push({ url, init });
    return pages[url]?.() ?? new Response('', { status: 404 });
  };
  return { fetcher, asked };
}

async function setUp(options) {
  const api = await startApi(options);
  api.ledger.account.setup({ currency: 'USD', opening: '100' });
  for (const title of ['Netflix', 'Rent', 'Spotify']) {
    api.ledger.recurring.create({ kind: 'purchase', title, amount: '10', cadence: 'monthly', nextDay: today() });
  }
  return api;
}

test('nothing is asked for until logos are turned on, and then only known companies', async () => {
  const asked = [];
  const api = await setUp({
    fetchLogo: async (domain) => {
      asked.push(domain);
      if (domain === 'spotify.com') throw new Error('offline');
      return { type: 'image/png', bytes: png(180) };
    },
  });
  try {
    assert.equal((await api.get('/api/state')).json.logos, false);
    assert.equal((await api.get('/api/calendar/recurring')).json.logosWanted, false);
    assert.deepEqual((await api.post('/api/logos/fetch')).json, { saved: 0 });
    assert.deepEqual(asked, []);

    assert.deepEqual((await api.put('/api/logos', { on: true })).json, { logos: true });
    assert.equal((await api.get('/api/calendar/recurring')).json.logosWanted, true);
    assert.deepEqual(asked, [], 'looking at the calendar asks nobody');
    assert.deepEqual((await api.post('/api/logos/fetch')).json, { saved: 1 });
    assert.deepEqual(asked.sort(), ['netflix.com', 'spotify.com']);

    const image = await api.get('/api/logos/netflix.com');
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await api.get('/api/logos/spotify.com')).status, 404);
    assert.equal((await api.get('/api/calendar/recurring')).json.logosWanted, true, 'an unreachable site is tried again');

    await api.put('/api/logos', { on: false });
    assert.equal((await api.get('/api/logos/netflix.com')).status, 404);
  } finally {
    await api.close();
  }
});

test('bad input, other pages and locked sessions can’t turn logos on or read them', async () => {
  const api = await setUp({ fetchLogo: async () => assert.fail('asked a website') });
  try {
    assert.equal((await api.put('/api/logos', { on: 'yes' })).status, 422);
    assert.equal((await api.put('/api/logos', {})).status, 422);
    assert.equal((await api.request('PUT', '/api/logos', { on: true }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await api.get('/api/logos/..%2f..%2fledger.db')).status, 404);
    await api.ledger.lock.setPassword('correct horse battery');
    assert.equal((await api.put('/api/logos', { on: true })).status, 401);
    assert.equal((await api.post('/api/logos/fetch')).status, 401);
    assert.equal((await api.get('/api/logos/netflix.com')).status, 401);
    assert.equal(api.ledger.logos.isOn(), false);
  } finally {
    await api.close();
  }
});

test('a logo comes from the company’s own page, following its redirects', async () => {
  const { fetcher, asked } = internet({
    'https://netflix.com/': () => moved('https://www.netflix.com/en'),
    'https://www.netflix.com/en': () =>
      html('<link rel="icon" sizes="16x16" href="/small.png"><link href="/big.png?a=1&amp;b=2" rel="apple-touch-icon">'),
    'https://www.netflix.com/big.png?a=1&b=2': () => new Response(png(180)),
    'https://www.netflix.com/small.png': () => new Response(png(16)),
  });
  const logo = await fetchLogo('netflix.com', fetcher);
  assert.deepEqual([logo.type, logo.bytes.readUInt32BE(16)], ['image/png', 180]);
  assert.equal(asked.length, 3, 'stops at the first good one');
  const sent = JSON.stringify(asked).toLowerCase();
  assert.ok(!sent.includes('monee') && !sent.includes('cookie') && !sent.includes('referer'));
});

test('it falls back to the usual places, and gives up on tiny, broken or huge files', async () => {
  const usual = internet({ 'https://pln.co.id/apple-touch-icon.png': () => new Response(png(152)) });
  assert.equal((await fetchLogo('pln.co.id', usual.fetcher)).type, 'image/png');

  const useless = internet({
    'https://pln.co.id/': () => html('<link rel="icon" href="/logo.svg"><link rel="icon" sizes="192x192" href="/fake.png">'),
    'https://pln.co.id/fake.png': () => html('<script>alert(1)</script> not an image at all'),
    'https://pln.co.id/apple-touch-icon.png': () => new Response(Buffer.concat([png(512), Buffer.alloc(400000)])),
    'https://pln.co.id/favicon.ico': () => new Response(png(16)),
  });
  assert.equal(await fetchLogo('pln.co.id', useless.fetcher), null);

  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(fetchLogo('pln.co.id', offline), /fetch failed/);
});

test('pages can’t send monee to this computer, the home network or an unsafe address', async () => {
  for (const bad of ['http://a.com/', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://192.168.1.1/x.png', 'https://2130706433/', 'https://printer.local/', 'https://a.com:8443/', 'https://me:pw@a.com/', 'file:///etc/passwd']) {
    assert.equal(isPublicSite(new URL(bad)), false, bad);
  }
  assert.equal(isPublicSite(new URL('https://www.netflix.com/icon.png')), true);

  const { fetcher, asked } = internet({
    'https://grab.com/': () => html('<link rel="icon" href="https://192.168.1.1/admin.png"><link rel="icon" href="/hop.png">'),
    'https://grab.com/hop.png': () => moved('http://127.0.0.1:4517/api/state'),
    'https://grab.com/favicon.ico': () => moved('https://grab.com/favicon.ico'),
  });
  assert.equal(await fetchLogo('grab.com', fetcher), null);
  assert.ok(asked.every(({ url }) => url.startsWith('https://grab.com/')));
  assert.ok(asked.length < 12, 'a redirect loop ends');
});

test('icon links and image headers are read carefully', () => {
  const links = iconLinks(
    `<link rel=icon href=a.png sizes=32x32><LINK REL='shortcut icon' HREF='b.ico'><link rel="mask-icon" href="c.png">
     <link rel="stylesheet" href="d.css"><link rel="icon" href="data:image/png;base64,AA"><link rel="icon" href="https://["><link rel="apple-touch-icon-precomposed" href="//cdn.a.com/e.png">`,
    'https://a.com/x/',
  );
  assert.deepEqual(links, ['https://cdn.a.com/e.png', 'https://a.com/x/a.png', 'https://a.com/x/b.ico']);

  const ico = Buffer.alloc(60);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(2, 4);
  ico[6] = 16;
  ico[22] = 0; // 0 means 256
  assert.deepEqual(readImage(ico), { type: 'image/x-icon', size: 256 });
  assert.equal(readImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(readImage(Buffer.from([0x89, 0x50])), null);
});
