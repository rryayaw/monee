import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger, today } from './ledger.js';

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

test('Milestone 2: server-driven edit, cancel, validation, soft-delete, and undo across restarts', { timeout: 15000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m2-test-'));
  let srv;
  try {
    srv = await startServer(dir);
    const get = (path = '/') => fetch(`${srv.url}${path}`, { redirect: 'manual' });
    const post = (fields) =>
      fetch(srv.url, {
        method: 'POST',
        headers: { Origin: srv.url },
        body: new URLSearchParams(fields),
        redirect: 'manual',
      });

    const d = today();
    assert.equal((await post({ action: 'setup', currency: 'USD', amount: '10.00' })).status, 303);
    assert.equal(
      (await post({ action: 'entry', kind: 'income', day: d, category: 'Allowance', amount: '100.00' }))
        .status,
      303,
    );
    assert.equal(
      (await post({ action: 'entry', kind: 'expense', day: d, category: 'Lunch', amount: '7.35' }))
        .status,
      303,
    );

    // Home list uses server-driven edit links with unique transaction-specific accessible names (no <details>)
    const homeHtml = await (await get('/')).text();
    assert.doesNotMatch(homeHtml, /<details\b/);
    assert.doesNotMatch(homeHtml, /<summary\b/);
    assert.match(
      homeHtml,
      new RegExp(
        `<a class="row-action" href="/\\?edit=1#entry-1" aria-label="Edit Allowance on ${d}, income USD 100\\.00">Edit</a>`,
      ),
    );
    assert.match(
      homeHtml,
      new RegExp(
        `<a class="row-action" href="/\\?edit=2#entry-2" aria-label="Edit Lunch on ${d}, expense USD 7\\.35">Edit</a>`,
      ),
    );

    // Opening /?edit=2 renders pre-populated editor with Save changes, Cancel, and separate Delete form
    const editHtml = await (await get('/?edit=2')).text();
    assertLandmarksAndHeadings(editHtml, { expectNav: true });
    assert.match(editHtml, /<article class="transaction is-editing" id="entry-2">/);
    assert.match(editHtml, /id="edit-2-amount"[^>]*value="7\.35"/);
    assert.match(editHtml, /id="edit-2-category"[^>]*value="Lunch"/);
    assert.match(editHtml, /<button type="submit">Save changes<\/button>/);
    assert.match(editHtml, /<a class="btn btn-secondary" href="\/#entry-2">Cancel<\/a>/);
    assert.match(
      editHtml,
      new RegExp(
        `<form class="delete-form" method="post" action="/">[\\s\\S]*?<input type="hidden" name="action" value="delete">[\\s\\S]*?<input type="hidden" name="id" value="2">[\\s\\S]*?aria-label="Delete Lunch on ${d}, expense USD 7\\.35">Delete</button>`,
      ),
    );
    // Delete form must be separate from edit form (edit form closes before delete form opens)
    const editFormCloseIdx = editHtml.indexOf('</form>', editHtml.indexOf('id="edit-2-kind"'));
    const deleteFormIdx = editHtml.indexOf('<form class="delete-form"');
    assert.ok(editFormCloseIdx > 0 && deleteFormIdx > editFormCloseIdx, 'delete form is separate from edit form');

    // Cancel closes cleanly with zero side effects
    const canceledHtml = await (await get('/')).text();
    assert.doesNotMatch(canceledHtml, /class="editor"/);
    assert.match(canceledHtml, /<h1>USD 102\.65<\/h1>/);
    assert.match(canceledHtml, /Expenses USD 7\.35/);

    // Invalid edit keeps editor open, preserves submitted values, and shows inline errors inside editor
    const badEdit = await post({
      action: 'entry',
      id: '2',
      kind: 'income',
      amount: '0',
      category: 'Coffee',
      day: '2099-01-01',
    });
    assert.equal(badEdit.status, 400);
    const badEditHtml = await badEdit.text();
    const editorStart = badEditHtml.indexOf('<div class="editor">');
    const addSectionStart = badEditHtml.indexOf('<section class="entry" id="add-entry"');
    assert.ok(editorStart > 0 && addSectionStart > editorStart);
    const editorSlice = badEditHtml.slice(editorStart, addSectionStart);
    assert.match(editorSlice, /role="alert"/);
    assert.match(editorSlice, /<option value="income" selected>Income<\/option>/);
    assert.match(editorSlice, /id="edit-2-amount"[^>]*value="0"[^>]*aria-invalid="true"/);
    assert.match(editorSlice, /id="edit-2-amount-error"/);
    assert.match(editorSlice, /id="edit-2-category"[^>]*value="Coffee"/);
    assert.match(editorSlice, /id="edit-2-day"[^>]*value="2099-01-01"[^>]*aria-invalid="true"/);
    assert.match(editorSlice, /id="edit-2-day-error"/);

    // Valid edit persists across restart
    const okEdit = await post({
      action: 'entry',
      id: '2',
      kind: 'expense',
      amount: '8.35',
      category: 'Lunch',
      day: d,
    });
    assert.equal(okEdit.status, 303);

    await srv.stop();
    srv = await startServer(dir);
    const afterEditRestart = await (await get('/')).text();
    assert.match(afterEditRestart, /<h1>USD 101\.65<\/h1>/);
    assert.match(afterEditRestart, /Expenses USD 8\.35/);

    // Soft-delete removes entry from tape, balance, and monthly totals, and shows Undo form in role="status"
    const delRes = await post({ action: 'delete', id: '2' });
    assert.equal(delRes.status, 303);
    const delFlashHtml = await (await get(delRes.headers.get('location'))).text();
    assert.match(
      delFlashHtml,
      /<div class="notice" role="status"><p>Deleted expense Lunch \(-USD 8\.35\)\. Current balance: USD 110\.00\.<\/p><form class="undo-form" method="post" action="\/">[\s\S]*?<input type="hidden" name="action" value="undo">[\s\S]*?<input type="hidden" name="id" value="2">[\s\S]*?>Undo<\/button>\s*<\/form><\/div>/,
    );
    assert.match(delFlashHtml, /<h1>USD 110\.00<\/h1>/);
    assert.match(delFlashHtml, /Income USD 100\.00/);
    assert.match(delFlashHtml, /Expenses USD 0\.00/);
    assert.doesNotMatch(delFlashHtml, /id="entry-2"/);

    // Deleting or editing an already soft-deleted entry fails with 400
    assert.equal((await post({ action: 'delete', id: '2' })).status, 400);
    assert.equal(
      (await post({ action: 'entry', id: '2', kind: 'expense', amount: '5.00', category: 'Lunch', day: d }))
        .status,
      400,
    );

    // Soft-delete persists across restart before Undo
    await srv.stop();
    srv = await startServer(dir);
    const deletedPersistedHtml = await (await get('/')).text();
    assert.match(deletedPersistedHtml, /<h1>USD 110\.00<\/h1>/);
    assert.match(deletedPersistedHtml, /Expenses USD 0\.00/);
    assert.doesNotMatch(deletedPersistedHtml, /id="entry-2"/);

    // Undo restores exact entry, balance, and monthly totals, and survives restart
    const undoRes = await post({ action: 'undo', id: '2' });
    assert.equal(undoRes.status, 303);
    const undoFlashHtml = await (await get(undoRes.headers.get('location'))).text();
    assert.match(
      undoFlashHtml,
      /<div class="notice" role="status"><p>Restored expense Lunch \(-USD 8\.35\)\. Current balance: USD 101\.65\.<\/p><\/div>/,
    );
    assert.match(undoFlashHtml, /<h1>USD 101\.65<\/h1>/);
    assert.match(undoFlashHtml, /Income USD 100\.00/);
    assert.match(undoFlashHtml, /Expenses USD 8\.35/);
    assert.match(undoFlashHtml, /id="entry-2"/);

    // Undoing an already active entry fails with 400
    assert.equal((await post({ action: 'undo', id: '2' })).status, 400);

    await srv.stop();
    srv = await startServer(dir);
    const restoredPersistedHtml = await (await get('/')).text();
    assert.match(restoredPersistedHtml, /<h1>USD 101\.65<\/h1>/);
    assert.match(restoredPersistedHtml, /Income USD 100\.00/);
    assert.match(restoredPersistedHtml, /Expenses USD 8\.35/);
    assert.match(restoredPersistedHtml, /id="entry-2"/);
  } finally {
    if (srv) await srv.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Milestone 2: additive migration upgrades legacy DB without deleted_at column', () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m2-legacy-'));
  const dbPath = join(dir, 'ledger.db');
  const d = today();
  try {
    // Create legacy database without deleted_at column
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE account (id INTEGER PRIMARY KEY CHECK (id = 1), currency TEXT NOT NULL, opening INTEGER NOT NULL);
      CREATE TABLE entries (id INTEGER PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL);
    `);
    legacyDb.prepare('INSERT INTO account VALUES (1, ?, ?)').run('USD', 5000);
    legacyDb.prepare('INSERT INTO entries (day, category, amount) VALUES (?, ?, ?)').run(d, 'Coffee', -450);
    legacyDb.close();

    // Opening with openLedger upgrades schema cleanly without data loss
    const ledger = openLedger(dir);
    try {
      const s1 = ledger.state();
      assert.equal(s1.account.currency, 'USD');
      assert.equal(s1.account.opening, 5000);
      assert.equal(s1.balance, 4550);
      assert.equal(s1.rows.length, 1);
      assert.equal(s1.rows[0].category, 'Coffee');

      // Soft-delete and undo work on migrated legacy entry
      const del = ledger.save({ action: 'delete', id: String(s1.rows[0].id) });
      assert.equal(del.action, 'deleted');
      assert.equal(del.balance, 5000);
      assert.equal(ledger.state().rows.length, 0);

      const restored = ledger.save({ action: 'undo', id: String(s1.rows[0].id) });
      assert.equal(restored.action, 'restored');
      assert.equal(restored.balance, 4550);
      assert.equal(ledger.state().rows.length, 1);

      // Additive startup migration also ensures default settings row exists
      assert.deepEqual(ledger.state().settings, { number_format: 'us', date_format: 'iso' });
    } finally {
      ledger.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Milestone 3: personal settings, display preferences, safe opening balance, and locked currency', { timeout: 20000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m3-test-'));
  let srv;
  try {
    // Unit check: pre-setup defaults
    const preLedger = openLedger(dir);
    assert.deepEqual(preLedger.state().settings, { number_format: 'us', date_format: 'iso' });
    preLedger.close();

    srv = await startServer(dir);
    const get = (path = '/') => fetch(`${srv.url}${path}`, { redirect: 'manual' });
    const post = (path, fields, origin = srv.url) =>
      fetch(`${srv.url}${path}`, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams(fields),
        redirect: 'manual',
      });

    // POST /settings before setup is rejected with 400
    assert.equal((await post('/settings', { action: 'opening', amount: '50.00' })).status, 400);

    // Setup ledger in USD with opening 1000.00, add income 234.56 and expense 7.35 on a known date
    const d = today();
    const [yyyy, mm, dd] = d.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const expectedDmy = `${dd}/${mm}/${yyyy}`;
    const expectedMdy = `${mm}/${dd}/${yyyy}`;
    const expectedShort = `${Number(dd)} ${months[Number(mm) - 1]} ${yyyy}`;

    assert.equal((await post('/', { action: 'setup', currency: 'USD', amount: '1000.00' })).status, 303);
    assert.equal(
      (await post('/', { action: 'entry', kind: 'income', day: d, category: 'Salary', amount: '234.56' })).status,
      303,
    );
    assert.equal(
      (await post('/', { action: 'entry', kind: 'expense', day: d, category: 'Lunch', amount: '7.35' })).status,
      303,
    );

    // GET /settings structure, landmarks, headings, pre-populated opening balance, and locked currency
    const settingsRes = await get('/settings');
    assert.equal(settingsRes.status, 200);
    const settingsHtml = await settingsRes.text();
    assertLandmarksAndHeadings(settingsHtml, { expectNav: true });
    assert.match(settingsHtml, /<h1>Settings<\/h1>/);
    assert.match(settingsHtml, /<h2 id="prefs-heading">Display preferences<\/h2>/);
    assert.match(settingsHtml, /<h2 id="opening-heading">Starting balance<\/h2>/);
    assert.match(settingsHtml, /<h2 id="currency-heading">Ledger currency<\/h2>/);
    assert.match(settingsHtml, /id="settings-opening"[^>]*value="1000\.00"/);
    assert.match(settingsHtml, /without altering any transactions or monthly income and expense totals/i);
    assert.match(settingsHtml, /<strong>USD<\/strong>\s*<span class="kind-badge">Locked<\/span>/);
    assert.match(settingsHtml, /cannot be switched in place/i);

    // Security checks on POST /settings
    assert.equal(
      (await post('/settings', { action: 'preferences', number_format: 'eu', date_format: 'dmy' }, 'http://evil.example'))
        .status,
      403,
    );
    assert.equal(
      (
        await fetch(`${srv.url}/settings`, {
          method: 'POST',
          headers: { Origin: srv.url, 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await fetch(`${srv.url}/settings`, {
          method: 'POST',
          headers: { Origin: srv.url, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `action=opening&amount=${'1'.repeat(9000)}`,
        })
      ).status,
      413,
    );

    // Invalid preferences return 400 with inline errors
    const badPrefs = await post('/settings', {
      action: 'preferences',
      number_format: 'bogus',
      date_format: 'bogus',
    });
    assert.equal(badPrefs.status, 400);
    const badPrefsHtml = await badPrefs.text();
    assert.match(badPrefsHtml, /role="alert"/);
    assert.match(badPrefsHtml, /id="settings-number-format"[^>]*aria-invalid="true"/);
    assert.match(badPrefsHtml, /id="settings-date-format"[^>]*aria-invalid="true"/);

    // Switch to EU + DMY, verify 303 flash, persistence across restart, and rendering across /, /settings, /upcoming
    const euDmy = await post('/settings', {
      action: 'preferences',
      number_format: 'eu',
      date_format: 'dmy',
    });
    assert.equal(euDmy.status, 303);
    const euDmyFlash = await (await get(euDmy.headers.get('location'))).text();
    assert.match(euDmyFlash, /<div class="notice" role="status">.*EU \(1\.234,56\).*DD\/MM\/YYYY/);
    assert.match(euDmyFlash, /Current balance: <strong>USD 1\.227,21<\/strong>/);
    assert.match(
      euDmyFlash,
      new RegExp(`<time datetime="${d}">${expectedDmy.replaceAll('/', '\\/')}<\\/time>`),
    );

    // Restart server to confirm SQLite persistence
    await srv.stop();
    srv = await startServer(dir);

    const homeEuDmy = await (await get('/')).text();
    assert.match(homeEuDmy, /<h1>USD 1\.227,21<\/h1>/);
    assert.match(homeEuDmy, /Income USD 234,56/);
    assert.match(homeEuDmy, /Expenses USD 7,35/);
    assert.match(homeEuDmy, /\+USD 234,56/);
    assert.match(homeEuDmy, /-USD 7,35/);
    assert.match(
      homeEuDmy,
      new RegExp(`<time datetime="${d}">${expectedDmy.replaceAll('/', '\\/')}<\\/time>`),
    );
    // Input fields keep ISO date and canonical dot decimal
    assert.match(homeEuDmy, new RegExp(`id="add-day"[^>]*value="${d}"`));
    const editEuHtml = await (await get('/?edit=2')).text();
    assert.match(editEuHtml, /id="edit-2-amount"[^>]*value="7\.35"/);
    assert.match(editEuHtml, new RegExp(`id="edit-2-day"[^>]*value="${d}"`));

    // /upcoming also honors EU + DMY while keeping <time datetime> ISO
    const upcomingEuDmy = await (await get('/upcoming')).text();
    assert.match(upcomingEuDmy, /USD 1\.227,21/);
    assert.match(
      upcomingEuDmy,
      new RegExp(`<time datetime="${d}">${expectedDmy.replaceAll('/', '\\/')}<\\/time>`),
    );

    // Flash message on / also honors EU number format
    const coffeeRes = await post('/', {
      action: 'entry',
      kind: 'expense',
      day: d,
      category: 'Coffee',
      amount: '4.50',
    });
    assert.equal(coffeeRes.status, 303);
    const coffeeFlash = await (await get(coffeeRes.headers.get('location'))).text();
    assert.match(coffeeFlash, /role="status".*-USD 4,50.*USD 1\.222,71/);

    // Switch to MDY and verify <time datetime> stays ISO
    assert.equal(
      (await post('/settings', { action: 'preferences', number_format: 'eu', date_format: 'mdy' })).status,
      303,
    );
    const homeMdy = await (await get('/')).text();
    assert.match(
      homeMdy,
      new RegExp(`<time datetime="${d}">${expectedMdy.replaceAll('/', '\\/')}<\\/time>`),
    );

    // Switch to short date format and verify <time datetime> stays ISO
    assert.equal(
      (await post('/settings', { action: 'preferences', number_format: 'eu', date_format: 'short' })).status,
      303,
    );
    const homeShort = await (await get('/')).text();
    assert.match(homeShort, new RegExp(`<time datetime="${d}">${expectedShort}<\\/time>`));

    // Safe opening balance validation error: preserves invalid input + inline error, leaves DB untouched
    const badOpening = await post('/settings', {
      action: 'opening',
      amount: '1,500.00',
      currency: 'EUR',
    });
    assert.equal(badOpening.status, 400);
    const badOpeningHtml = await badOpening.text();
    assert.match(badOpeningHtml, /role="alert"/);
    assert.match(badOpeningHtml, /id="settings-opening"[^>]*value="1,500\.00"/);
    assert.match(badOpeningHtml, /id="settings-opening"[^>]*aria-invalid="true"/);
    assert.match(
      badOpeningHtml,
      /id="settings-opening"[^>]*aria-describedby="settings-opening-error settings-opening-hint"/,
    );
    assert.match(badOpeningHtml, /id="settings-opening-error"/);

    // Valid negative opening balance updates current balance without altering monthly income/expense totals or currency
    const negOpening = await post('/settings', {
      action: 'opening',
      amount: '-50.00',
      currency: 'EUR',
    });
    assert.equal(negOpening.status, 303);
    const openingFlashHtml = await (await get(negOpening.headers.get('location'))).text();
    // -50.00 + 234.56 - 7.35 - 4.50 = 172.71
    assert.match(openingFlashHtml, /role="status".*-USD 50,00.*USD 172,71/);
    assert.match(openingFlashHtml, /id="settings-opening"[^>]*value="-50\.00"/);
    assert.match(openingFlashHtml, /<strong>USD<\/strong>\s*<span class="kind-badge">Locked<\/span>/);

    // Verify on / that balance updated but monthly Income & Expenses are completely unchanged
    const homeAfterOpening = await (await get('/')).text();
    assert.match(homeAfterOpening, /<h1>USD 172,71<\/h1>/);
    assert.match(homeAfterOpening, /Income USD 234,56/);
    assert.match(homeAfterOpening, /Expenses USD 11,85/);

    // Verify setup cannot overwrite currency once account exists
    assert.equal((await post('/', { action: 'setup', currency: 'EUR', amount: '0' })).status, 400);

    // Verify opening balance persists across restart
    await srv.stop();
    srv = await startServer(dir);
    const homePersisted = await (await get('/')).text();
    assert.match(homePersisted, /<h1>USD 172,71<\/h1>/);
    assert.match(homePersisted, /<small>USD<\/small>/);
  } finally {
    if (srv) await srv.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

