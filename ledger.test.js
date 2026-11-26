import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { today } from './ledger.js';

function startServer(dir) {
  const child = spawn(process.execPath, ['cli.js', '--no-browser'], {
    env: { ...process.env, MONEE_DATA_DIR: dir },
  });
  return once(child.stdout, 'data').then(([data]) => {
    const url = data.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const port = Number(new URL(url).port);
    return {
      url,
      port,
      async stop() {
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      },
    };
  });
}

function rawRequest({ port, method = 'GET', path = '/', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function assertLandmarksAndHeadings(html, { expectNav }) {
  assert.match(html, /<a class="skip-link" href="#main-content">Skip to main content<\/a>/);
  const headerIdx = html.indexOf('<header');
  const headerEndIdx = html.indexOf('</header>');
  const mainIdx = html.indexOf('<main id="main-content" tabindex="-1">');
  const mainEndIdx = html.indexOf('</main>');
  const footerIdx = html.indexOf('<footer');
  assert.ok(headerIdx > 0 && headerEndIdx > headerIdx, 'has top-level <header>');
  assert.ok(mainIdx > headerEndIdx, '<header> is outside and before <main>');
  assert.ok(mainEndIdx > mainIdx, 'has closing </main>');
  assert.ok(footerIdx > mainEndIdx, '<footer> is outside and after <main>');

  if (expectNav) {
    assert.match(html, /<nav class="primary-nav" aria-label="Primary">/);
  } else {
    assert.doesNotMatch(html, /<nav\b/);
  }

  const headings = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
  const h1Count = headings.filter((l) => l === 1).length;
  assert.equal(h1Count, 1, `expected exactly one <h1>, got ${h1Count}`);
  assert.equal(headings[0], 1, 'first heading on page must be <h1>');
  for (let i = 1; i < headings.length; i++) {
    assert.ok(
      headings[i] <= headings[i - 1] + 1,
      `heading levels must not skip: ${headings.join(' -> ')}`,
    );
  }
}

test('Milestone 1: onboarding, security headers, accessible core loop, and flash confirmation', { timeout: 15000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m1-test-'));
  let srv;
  try {
    srv = await startServer(dir);
    const { url, port } = srv;
    const get = (path = '/') => fetch(`${url}${path}`, { redirect: 'manual' });
    const post = (fields, origin = url) =>
      fetch(url, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams(fields),
        redirect: 'manual',
      });

    // Security headers + Host enforcement
    const badHost = await rawRequest({
      port,
      path: '/',
      headers: { Host: 'evil.example' },
    });
    assert.equal(badHost.status, 403);
    assert.equal(badHost.headers['x-content-type-options'], 'nosniff');

    const firstRes = await get('/');
    assert.equal(firstRes.status, 200);
    assert.equal(firstRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(firstRes.headers.get('cache-control'), 'no-store');
    assert.match(firstRes.headers.get('content-security-policy'), /default-src 'none'/);

    const setupHtml = await firstRes.text();
    assertLandmarksAndHeadings(setupHtml, { expectNav: false });
    assert.match(setupHtml, /Open your ledger/);
    assert.match(setupHtml, /not counted in this month&#39;s income or expenses/i);
    assert.match(setupHtml, /id="setup-amount"[^>]*value="0"/);

    // Uninitialized /upcoming and /settings redirect to /
    assert.equal((await get('/upcoming')).status, 303);
    assert.equal((await get('/upcoming')).headers.get('location'), '/');
    assert.equal((await get('/settings')).status, 303);

    // Logo static route
    const logo = await get('/assets/logo.png');
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get('content-type'), 'image/png');
    assert.equal(logo.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(Buffer.from(await logo.arrayBuffer()).subarray(1, 4).toString(), 'PNG');

    // Origin check, Content-Type check, size limit check
    assert.equal(
      (await post({ action: 'setup', currency: 'USD', amount: '10.00' }, 'http://example.com')).status,
      403,
    );
    const badType = await fetch(url, {
      method: 'POST',
      headers: { Origin: url, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(badType.status, 415);
    const tooLarge = await fetch(url, {
      method: 'POST',
      headers: { Origin: url, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `action=setup&currency=USD&amount=${'9'.repeat(9000)}`,
    });
    assert.equal(tooLarge.status, 413);

    // Invalid setup preserves currency + amount, renders role="alert" + aria-invalid + aria-describedby
    const badSetup = await post({ action: 'setup', currency: 'EUR', amount: '12.345' });
    assert.equal(badSetup.status, 400);
    const badSetupHtml = await badSetup.text();
    assert.match(badSetupHtml, /role="alert"/);
    assert.match(badSetupHtml, /<option value="EUR" selected>EUR<\/option>/);
    assert.match(badSetupHtml, /id="setup-amount"[^>]*value="12\.345"/);
    assert.match(badSetupHtml, /id="setup-amount"[^>]*aria-invalid="true"/);
    assert.match(badSetupHtml, /id="setup-amount"[^>]*aria-describedby="setup-amount-error setup-amount-hint"/);
    assert.match(badSetupHtml, /id="setup-amount-error"/);

    // Valid setup redirects 303 /?flash=<token>
    const okSetup = await post({ action: 'setup', currency: 'USD', amount: '10.00' });
    assert.equal(okSetup.status, 303);
    const setupLoc = okSetup.headers.get('location');
    assert.match(setupLoc, /^\/\?flash=[a-f0-9]{24}$/);

    // Following flash renders role="status", second load consumes it
    const postSetupHtml = await (await get(setupLoc)).text();
    assertLandmarksAndHeadings(postSetupHtml, { expectNav: true });
    assert.match(postSetupHtml, /<div class="notice" role="status">.*USD 10\.00/);
    assert.match(postSetupHtml, /<a href="\/" aria-current="page">Ledger<\/a>/);
    assert.match(postSetupHtml, /--ink-on-red:\s*#161614/);
    assert.match(postSetupHtml, /--red:\s*#ef5138/);

    const replayHtml = await (await get(setupLoc)).text();
    assert.doesNotMatch(replayHtml, /role="status"/);

    // Query string XSS injection in ?flash= is silently ignored
    const xssFlashHtml = await (await get('/?flash=<script>alert(1)</script>')).text();
    assert.doesNotMatch(xssFlashHtml, /role="status"/);
    assert.doesNotMatch(xssFlashHtml, /alert\(1\)/);

    // Stub nav routes render cleanly with active nav & single h1
    for (const route of ['/upcoming', '/settings']) {
      const r = await get(route);
      assert.equal(r.status, 200);
      const rHtml = await r.text();
      assertLandmarksAndHeadings(rHtml, { expectNav: true });
      assert.match(rHtml, new RegExp(`<a href="${route}" aria-current="page">`));
    }

    // Add form defaults to Expense + today(), jump-add link sits before Daily tape
    assert.match(postSetupHtml, /<option value="expense" selected>Expense<\/option>/);
    assert.match(postSetupHtml, new RegExp(`id="add-day"[^>]*value="${today()}"`));
    const jumpIdx = postSetupHtml.indexOf('<a class="jump-add" href="#add-entry">Add transaction</a>');
    const tapeHeadingIdx = postSetupHtml.indexOf('<h2 class="tape-heading">Daily tape</h2>');
    assert.ok(jumpIdx > 0 && jumpIdx < tapeHeadingIdx, 'jump-add appears before Daily tape');

    // Invalid entry preserves all fields & renders inline field errors
    const badEntry = await post({
      action: 'entry',
      kind: 'income',
      amount: '7.355',
      category: '   ',
      day: '2099-01-01',
    });
    assert.equal(badEntry.status, 400);
    const badEntryHtml = await badEntry.text();
    assert.match(badEntryHtml, /role="alert"/);
    assert.match(badEntryHtml, /<option value="income" selected>Income<\/option>/);
    assert.match(badEntryHtml, /id="add-amount"[^>]*value="7\.355"[^>]*aria-invalid="true"/);
    assert.match(badEntryHtml, /id="add-amount-error"/);
    assert.match(badEntryHtml, /id="add-category"[^>]*aria-invalid="true"/);
    assert.match(badEntryHtml, /id="add-category-error"/);
    assert.match(badEntryHtml, /id="add-day"[^>]*value="2099-01-01"[^>]*aria-invalid="true"/);
    assert.match(badEntryHtml, /id="add-day-error"/);

    // Record income + expense (with single quotes/HTML chars to test escaping)
    const allowanceRes = await post({
      action: 'entry',
      kind: 'income',
      day: today(),
      category: 'Allowance',
      amount: '100.00',
    });
    assert.equal(allowanceRes.status, 303);
    const allowanceFlashHtml = await (await get(allowanceRes.headers.get('location'))).text();
    assert.match(allowanceFlashHtml, /role="status".*Recorded income Allowance \(\+USD 100\.00\)\. Current balance: USD 110\.00\./);

    const lunchRes = await post({
      action: 'entry',
      kind: 'expense',
      day: today(),
      category: "Joe's Lunch",
      amount: '7.35',
    });
    assert.equal(lunchRes.status, 303);
    const lunchFlashHtml = await (await get(lunchRes.headers.get('location'))).text();
    assert.match(lunchFlashHtml, /role="status".*Recorded expense Joe&#39;s Lunch \(-USD 7\.35\)\. Current balance: USD 102\.65\./);
    assert.match(lunchFlashHtml, /<h1>USD 102\.65<\/h1>/);
    assert.match(lunchFlashHtml, /Income USD 100\.00/);
    assert.match(lunchFlashHtml, /Expenses USD 7\.35/);

    // Explicit Income / Expense text badges and +/- signs on tape entries
    assert.match(lunchFlashHtml, /<span class="kind-badge kind-income">Income<\/span>/);
    assert.match(lunchFlashHtml, /<b class="amount">\+USD 100\.00<\/b>/);
    assert.match(lunchFlashHtml, /<span class="kind-badge kind-expense">Expense<\/span>/);
    assert.match(lunchFlashHtml, /<b class="amount">-USD 7\.35<\/b>/);

    // Edit and verify persistence across restart
    const editRes = await post({
      action: 'entry',
      id: '2',
      kind: 'expense',
      day: today(),
      category: 'Lunch',
      amount: '8.35',
    });
    assert.equal(editRes.status, 303);

    await srv.stop();
    srv = await startServer(dir);
    const persistedHtml = await (await fetch(srv.url)).text();
    for (const text of [
      '<h1>USD 101.65</h1>',
      'Income USD 100.00',
      'Expenses USD 8.35',
      'Allowance',
      'Lunch',
    ]) {
      assert.ok(persistedHtml.includes(text), `expected page to include: ${text}`);
    }
  } finally {
    if (srv) await srv.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
