import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openLedger, today, csvSafeTextCell, advanceRecurringDate, InputError } from '../ledger.js';

const CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');

function startServer(dir) {
  const child = spawn(process.execPath, [CLI_PATH, '--no-browser'], {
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

test('Milestone 4: recurring table schema and csvSafeTextCell formula neutralization', () => {
  // Formula-injection neutralization (raw and leading-whitespace) + RFC 4180 quoting
  assert.equal(csvSafeTextCell('Lunch'), 'Lunch');
  assert.equal(csvSafeTextCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvSafeTextCell('+cmd'), "'+cmd");
  assert.equal(csvSafeTextCell('-1+1'), "'-1+1");
  assert.equal(csvSafeTextCell('@evil'), "'@evil");
  assert.equal(csvSafeTextCell('  =1+1'), "'  =1+1");
  assert.equal(csvSafeTextCell('\t=1+1'), "'\t=1+1");
  assert.equal(csvSafeTextCell('\r=1+1'), '"\'\r=1+1"');
  assert.equal(csvSafeTextCell('  +2+2'), "'  +2+2");
  assert.equal(csvSafeTextCell('=SUM(1,2)'), '"\'=SUM(1,2)"');
  assert.equal(csvSafeTextCell('Coffee, "Large"'), '"Coffee, ""Large"""');
  assert.equal(csvSafeTextCell('Line 1\nLine 2'), '"Line 1\nLine 2"');

  // Verify recurring table schema created on startup
  const dir = mkdtempSync(join(tmpdir(), 'monee-m4-schema-'));
  try {
    const ledger = openLedger(dir);
    ledger.close();

    const db = new DatabaseSync(join(dir, 'ledger.db'));
    try {
      const cols = db
        .prepare('PRAGMA table_info(recurring)')
        .all()
        .map((c) => c.name);
      assert.deepEqual(cols, [
        'id',
        'title',
        'kind',
        'amount',
        'cadence',
        'anchor_day',
        'next_day',
        'active',
        'category_id',
        'note',
      ]);

      // Valid insert works
      db.prepare(
        'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run('Rent', 'expense', 120000, 'monthly', 1, '2026-12-01', 1);

      // CHECK constraints reject invalid kind, amount <= 0, cadence, anchor_day, active
      assert.throws(() =>
        db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run('BadKind', 'transfer', 100, 'monthly', 1, '2026-12-01', 1),
      );
      assert.throws(() =>
        db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run('ZeroAmt', 'expense', 0, 'monthly', 1, '2026-12-01', 1),
      );
      assert.throws(() =>
        db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run('BadCadence', 'expense', 100, 'daily', 1, '2026-12-01', 1),
      );
      assert.throws(() =>
        db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run('BadAnchor', 'expense', 100, 'monthly', 32, '2026-12-01', 1),
      );
      assert.throws(() =>
        db
          .prepare(
            'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run('BadActive', 'expense', 100, 'monthly', 1, '2026-12-01', 2),
      );
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Milestone 4: JSON backup, atomic restore (file upload + paste fallback), and safe CSV export', { timeout: 25000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m4-test-'));
  let srv;

  function buildMultipart(boundary, parts) {
    const chunks = [];
    for (const part of parts) {
      chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'));
      if (part.filename !== undefined) {
        chunks.push(
          Buffer.from(
            `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.contentType ?? 'application/json'}\r\n\r\n`,
            'utf8',
          ),
        );
      } else {
        chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n\r\n`, 'utf8'));
      }
      chunks.push(Buffer.isBuffer(part.value) ? part.value : Buffer.from(String(part.value), 'utf8'));
      chunks.push(Buffer.from('\r\n', 'utf8'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    return Buffer.concat(chunks);
  }

  try {
    srv = await startServer(dir);
    const get = (path = '/') => fetch(`${srv.url}${path}`, { redirect: 'manual' });
    const postForm = (path, fields, origin = srv.url) =>
      fetch(`${srv.url}${path}`, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams(fields),
        redirect: 'manual',
      });
    const postMultipart = (path, boundary, body, origin = srv.url) =>
      rawRequest({
        port: srv.port,
        method: 'POST',
        path,
        headers: {
          Host: `127.0.0.1:${srv.port}`,
          Origin: origin,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
        },
        body,
      });

    // 1. Pre-setup: /backup.json and /export.csv return 404
    const preBackup = await get('/backup.json');
    assert.equal(preBackup.status, 404);
    assert.equal(preBackup.headers.get('cache-control'), 'no-store');
    assert.equal(preBackup.headers.get('x-content-type-options'), 'nosniff');

    const preCsv = await get('/export.csv');
    assert.equal(preCsv.status, 404);
    assert.equal(preCsv.headers.get('cache-control'), 'no-store');
    assert.equal(preCsv.headers.get('x-content-type-options'), 'nosniff');

    // 2. Setup account + entries (including special chars, formula payloads, and one soft-deleted row)
    const d = today();
    assert.equal((await postForm('/', { action: 'setup', currency: 'USD', amount: '100.00' })).status, 303);
    assert.equal(
      (await postForm('/settings', { action: 'preferences', number_format: 'eu', date_format: 'dmy' })).status,
      303,
    );

    const seedEntries = [
      { kind: 'income', day: d, category: 'Allowance', amount: '100.00' },
      { kind: 'expense', day: d, category: 'Coffee, "Large"', amount: '7.35' },
      { kind: 'expense', day: d, category: '=SUM(A1)', amount: '1.00' },
      { kind: 'expense', day: d, category: '+cmd', amount: '2.00' },
      { kind: 'expense', day: d, category: '-1+1', amount: '3.00' },
      { kind: 'expense', day: d, category: '@evil', amount: '4.00' },
      { kind: 'expense', day: d, category: 'Deleted Row', amount: '50.00' },
    ];
    for (const item of seedEntries) {
      assert.equal((await postForm('/', { action: 'entry', ...item })).status, 303);
    }
    // Soft-delete entry #7 ("Deleted Row")
    assert.equal((await postForm('/', { action: 'delete', id: '7' })).status, 303);

    // Insert a whitespace-prefixed formula entry and recurring rules directly into SQLite
    const directDb = new DatabaseSync(join(dir, 'ledger.db'));
    try {
      directDb
        .prepare('INSERT INTO entries (day, category, amount, deleted_at) VALUES (?, ?, ?, NULL)')
        .run(d, '  =1+1', -500);
      directDb
        .prepare(
          'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run('Rent', 'expense', 120000, 'monthly', 1, '2026-12-01', 1);
      directDb
        .prepare(
          'INSERT INTO recurring (title, kind, amount, cadence, anchor_day, next_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run('Side Gig', 'income', 25000, 'biweekly', 15, '2026-12-15', 0);
    } finally {
      directDb.close();
    }

    // 3. Verify /settings Data & Backup UI accessibility & landmarks
    const settingsHtml = await (await get('/settings')).text();
    assertLandmarksAndHeadings(settingsHtml, { expectNav: true });
    assert.match(settingsHtml, /<h2 id="backup-heading">Data &amp; backup<\/h2>/);
    assert.match(settingsHtml, /href="\/backup\.json"/);
    assert.match(settingsHtml, /href="\/export\.csv"/);
    assert.match(settingsHtml, /enctype="multipart\/form-data"/);
    assert.match(settingsHtml, /id="restore-file"[^>]*type="file"[^>]*name="backup"[^>]*accept="\.json,application\/json"/);
    assert.match(settingsHtml, /<textarea id="restore-json" name="backup_json"/);
    assert.match(settingsHtml, /Warning:/i);

    // 4. Verify GET /backup.json schema, headers, settings, recurring, and exclusion of soft-deleted rows
    const backupRes = await get('/backup.json');
    assert.equal(backupRes.status, 200);
    assert.equal(backupRes.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(backupRes.headers.get('cache-control'), 'no-store');
    assert.equal(backupRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(backupRes.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(
      backupRes.headers.get('content-disposition'),
      `attachment; filename="monee-backup-${d}.json"`,
    );
    const backupText = await backupRes.text();
    const backupObj = JSON.parse(backupText);

    assert.equal(backupObj.format, 'monee-backup');
    assert.equal(backupObj.version, 1);
    assert.ok(!Number.isNaN(Date.parse(backupObj.exported_at)), 'exported_at is valid ISO date');
    assert.deepEqual(backupObj.account, { currency: 'USD', opening: 10000 });
    assert.deepEqual(backupObj.settings, { number_format: 'eu', date_format: 'dmy' });
    assert.equal(backupObj.entries.length, 7);
    assert.ok(!backupObj.entries.some((e) => e.category === 'Deleted Row'), 'soft-deleted row excluded');
    assert.deepEqual(backupObj.recurring, [
      {
        id: 1,
        title: 'Rent',
        kind: 'expense',
        amount: 120000,
        cadence: 'monthly',
        anchor_day: 1,
        next_day: '2026-12-01',
        active: true,
      },
      {
        id: 2,
        title: 'Side Gig',
        kind: 'income',
        amount: 25000,
        cadence: 'biweekly',
        anchor_day: 15,
        next_day: '2026-12-15',
        active: false,
      },
    ]);

    // 5. Verify GET /export.csv RFC 4180 escaping, CRLF endings, canonical dot decimals despite EU prefs, and formula neutralization
    const csvRes = await get('/export.csv');
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(csvRes.headers.get('cache-control'), 'no-store');
    assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(csvRes.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(
      csvRes.headers.get('content-disposition'),
      `attachment; filename="monee-transactions-${d}.csv"`,
    );
    const csvText = await csvRes.text();
    assert.ok(csvText.endsWith('\r\n'), 'CSV uses CRLF endings');
    const csvLines = csvText.slice(0, -2).split('\r\n');
    assert.equal(csvLines[0], 'date,type,category,amount,currency');
    assert.equal(csvLines.length, 8); // header + 7 active entries (soft-deleted excluded)
    assert.doesNotMatch(csvText, /Deleted Row/);
    // ORDER BY day DESC, id DESC -> newest id first
    assert.equal(csvLines[1], `${d},expense,'  =1+1,-5.00,USD`);
    assert.equal(csvLines[2], `${d},expense,'@evil,-4.00,USD`);
    assert.equal(csvLines[3], `${d},expense,'-1+1,-3.00,USD`);
    assert.equal(csvLines[4], `${d},expense,'+cmd,-2.00,USD`);
    assert.equal(csvLines[5], `${d},expense,'=SUM(A1),-1.00,USD`);
    assert.equal(csvLines[6], `${d},expense,"Coffee, ""Large""",-7.35,USD`);
    assert.equal(csvLines[7], `${d},income,Allowance,100.00,USD`);

    // 6. Invalid / oversized restore payloads return 413/400 and leave existing DB 100% untouched
    const assertStateUnchanged = async () => {
      const current = await (await get('/backup.json')).json();
      assert.deepEqual(current.account, backupObj.account);
      assert.deepEqual(current.settings, backupObj.settings);
      assert.deepEqual(current.entries, backupObj.entries);
      assert.deepEqual(current.recurring, backupObj.recurring);
    };

    // Bad Origin on multipart restore returns 403
    const badOriginMp = buildMultipart('----MoneeOriginBoundary', [
      { name: 'action', value: 'restore' },
      { name: 'backup', filename: 'b.json', value: backupText },
    ]);
    assert.equal(
      (await postMultipart('/settings', '----MoneeOriginBoundary', badOriginMp, 'http://evil.example')).status,
      403,
    );

    // Missing boundary parameter and malformed multipart bodies (including missing header separator across part boundary) return 400
    const noBoundaryRes = await rawRequest({
      port: srv.port,
      method: 'POST',
      path: '/settings',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Origin: srv.url,
        'Content-Type': 'multipart/form-data',
        'Content-Length': 4,
      },
      body: Buffer.from('test'),
    });
    assert.equal(noBoundaryRes.status, 400);

    const malformedPartBody = Buffer.from(
      '--B1\r\nContent-Disposition: form-data; name="action"\r\n--B1\r\nContent-Disposition: form-data; name="backup"; filename="a.json"\r\n\r\n{}\r\n--B1--\r\n',
    );
    assert.equal((await postMultipart('/settings', 'B1', malformedPartBody)).status, 400);
    await assertStateUnchanged();

    // > 1 MiB multipart returns 413
    const bigBoundary = '----MoneeBigBoundary';
    const oversizedMultipart = buildMultipart(bigBoundary, [
      { name: 'action', value: 'restore' },
      { name: 'backup', filename: 'big.json', value: Buffer.alloc(1048600, 0x61) },
    ]);
    const bigMpRes = await postMultipart('/settings', bigBoundary, oversizedMultipart);
    assert.equal(bigMpRes.status, 413);
    await assertStateUnchanged();

    // > 1 MiB urlencoded restore returns 413
    const oversizedUrlEncoded = Buffer.from(`action=restore&backup_json=${'a'.repeat(1048600)}`);
    const bigFormRes = await rawRequest({
      port: srv.port,
      method: 'POST',
      path: '/settings',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Origin: srv.url,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': oversizedUrlEncoded.length,
      },
      body: oversizedUrlEncoded,
    });
    assert.equal(bigFormRes.status, 413);
    await assertStateUnchanged();

    // Empty file upload returns 400 with inline aria-invalid on #restore-file
    const emptyBoundary = '----MoneeEmptyBoundary';
    const emptyUpload = buildMultipart(emptyBoundary, [
      { name: 'action', value: 'restore' },
      { name: 'backup', filename: 'empty.json', value: '' },
    ]);
    const emptyUploadRes = await postMultipart('/settings', emptyBoundary, emptyUpload);
    assert.equal(emptyUploadRes.status, 400);
    assert.match(emptyUploadRes.body, /role="alert"/);
    assert.match(emptyUploadRes.body, /id="restore-file"[^>]*aria-invalid="true"[^>]*aria-describedby="restore-file-error"/);
    assert.match(emptyUploadRes.body, /id="restore-file-error"/);
    await assertStateUnchanged();

    // Malformed JSON paste returns 400, preserves textarea, sets aria-invalid + aria-describedby
    const badJsonRes = await postForm('/settings', { action: 'restore', backup_json: '{bad json' });
    assert.equal(badJsonRes.status, 400);
    const badJsonHtml = await badJsonRes.text();
    assert.match(badJsonHtml, /role="alert"/);
    assert.match(
      badJsonHtml,
      /id="restore-json"[^>]*aria-invalid="true"[^>]*aria-describedby="restore-json-error"[^>]*>\{bad json<\/textarea>/,
    );
    assert.match(badJsonHtml, /id="restore-json-error"/);
    await assertStateUnchanged();

    // Wrong version, unsupported currency, invalid dates, invalid amounts, invalid recurring all return 400 & leave DB untouched
    const invalidPayloads = [
      { ...backupObj, format: 'other-app' },
      { ...backupObj, version: 2 },
      { ...backupObj, account: { currency: 'BTC', opening: 0 } },
      { ...backupObj, account: { currency: 'USD', opening: 12.5 } },
      { ...backupObj, settings: { number_format: 'uk', date_format: 'iso' } },
      { ...backupObj, entries: [{ id: 1, day: '2026-02-29', category: 'Bad Date', amount: -100 }] },
      { ...backupObj, entries: [{ id: 1, day: d, category: 'Zero', amount: 0 }] },
      { ...backupObj, entries: [{ id: 1, day: d, category: 'Float', amount: -1.5 }] },
      { ...backupObj, entries: [{ id: 1, day: d, category: '   ', amount: -100 }] },
      {
        ...backupObj,
        recurring: [
          {
            id: 1,
            title: 'Bad Rule',
            kind: 'expense',
            amount: -100,
            cadence: 'monthly',
            anchor_day: 1,
            next_day: '2026-12-01',
            active: true,
          },
        ],
      },
      {
        ...backupObj,
        recurring: [
          {
            id: 1,
            title: 'Bad Active',
            kind: 'expense',
            amount: 100,
            cadence: 'monthly',
            anchor_day: 1,
            next_day: '2026-12-01',
            active: 1,
          },
        ],
      },
    ];
    for (const payload of invalidPayloads) {
      const badRes = await postForm('/settings', {
        action: 'restore',
        backup_json: JSON.stringify(payload),
      });
      assert.equal(badRes.status, 400);
      await assertStateUnchanged();
    }

    // 7. Restore via multipart/form-data file upload (different currency EUR, settings, multiline category, recurring rules)
    const eurBackup = {
      format: 'monee-backup',
      version: 1,
      exported_at: '2026-11-26T10:00:00.000Z',
      account: { currency: 'EUR', opening: 50000 },
      settings: { number_format: 'us', date_format: 'short' },
      entries: [
        { id: 10, day: '2026-11-20', category: 'Client Invoice', amount: 150000 },
        { id: 11, day: '2026-11-21', category: 'Line 1\nLine 2', amount: -2550 },
      ],
      recurring: [
        {
          id: 5,
          title: 'Studio Rent',
          kind: 'expense',
          amount: 80000,
          cadence: 'monthly',
          anchor_day: 1,
          next_day: '2026-12-01',
          active: true,
        },
      ],
    };
    const uploadBoundary = '----MoneeRestoreBoundary1234';
    const uploadBody = buildMultipart(uploadBoundary, [
      { name: 'action', value: 'restore' },
      { name: 'backup', filename: 'eur-backup.json', value: JSON.stringify(eurBackup) },
    ]);
    const uploadRes = await postMultipart('/settings', uploadBoundary, uploadBody);
    assert.equal(uploadRes.status, 303);
    assert.match(uploadRes.headers.location, /^\/settings\?flash=[a-f0-9]{24}$/);

    const uploadFlashHtml = await (await get(uploadRes.headers.location)).text();
    assert.match(
      uploadFlashHtml,
      /<div class="notice" role="status"><p>Restored backup \(EUR, 2 transactions, 1 recurring rule\)\. Current balance: EUR 1,974\.50\.<\/p><\/div>/,
    );

    // Verify persistence across server restart after multipart restore
    await srv.stop();
    srv = await startServer(dir);

    const eurHomeHtml = await (await get('/')).text();
    assert.match(eurHomeHtml, /<h1>EUR 1,974\.50<\/h1>/);
    assert.match(eurHomeHtml, /<time datetime="2026-11-20">20 Nov 2026<\/time>/);

    const eurBackupAfter = await (await get('/backup.json')).json();
    assert.deepEqual(eurBackupAfter.account, eurBackup.account);
    assert.deepEqual(eurBackupAfter.settings, eurBackup.settings);
    assert.deepEqual(eurBackupAfter.entries, eurBackup.entries);
    assert.deepEqual(eurBackupAfter.recurring, eurBackup.recurring);

    // Verify multiline category is RFC 4180 quoted in CSV export
    const eurCsv = await (await get('/export.csv')).text();
    assert.equal(
      eurCsv,
      'date,type,category,amount,currency\r\n2026-11-21,expense,"Line 1\nLine 2",-25.50,EUR\r\n2026-11-20,income,Client Invoice,1500.00,EUR\r\n',
    );

    // Quoted boundary parameter works identically for multipart restore
    const quotedBoundary = '----MoneeQuotedBoundary';
    const quotedBody = buildMultipart(quotedBoundary, [
      { name: 'action', value: 'restore' },
      { name: 'backup', filename: 'eur-quoted.json', value: JSON.stringify(eurBackup) },
    ]);
    const quotedRes = await rawRequest({
      port: srv.port,
      method: 'POST',
      path: '/settings',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Origin: srv.url,
        'Content-Type': `multipart/form-data; boundary="${quotedBoundary}"`,
        'Content-Length': quotedBody.length,
      },
      body: quotedBody,
    });
    assert.equal(quotedRes.status, 303);

    // 8. Restore via pasted JSON fallback (application/x-www-form-urlencoded) to 0-decimal currency JPY
    const jpyBackup = {
      format: 'monee-backup',
      version: 1,
      exported_at: '2026-11-26T11:00:00.000Z',
      account: { currency: 'JPY', opening: 10000 },
      settings: { number_format: 'eu', date_format: 'mdy' },
      entries: [
        { id: 1, day: '2026-11-25', category: 'Ramen', amount: -1200 },
        { id: 2, day: '2026-11-26', category: 'Bonus', amount: 50000 },
      ],
      recurring: [
        {
          id: 1,
          title: 'Transit Pass',
          kind: 'expense',
          amount: 10000,
          cadence: 'monthly',
          anchor_day: 1,
          next_day: '2026-12-01',
          active: false,
        },
      ],
    };
    const pasteRes = await postForm('/settings', {
      action: 'restore',
      backup_json: JSON.stringify(jpyBackup),
    });
    assert.equal(pasteRes.status, 303);
    const pasteFlashHtml = await (await get(pasteRes.headers.get('location'))).text();
    assert.match(
      pasteFlashHtml,
      /<div class="notice" role="status"><p>Restored backup \(JPY, 2 transactions, 1 recurring rule\)\. Current balance: JPY 58\.800\.<\/p><\/div>/,
    );

    // Verify persistence across server restart after pasted JSON restore
    await srv.stop();
    srv = await startServer(dir);

    const jpyHomeHtml = await (await get('/')).text();
    assert.match(jpyHomeHtml, /<h1>JPY 58\.800<\/h1>/);
    assert.match(jpyHomeHtml, /<time datetime="2026-11-26">11\/26\/2026<\/time>/);

    const jpyBackupAfter = await (await get('/backup.json')).json();
    assert.deepEqual(jpyBackupAfter.account, jpyBackup.account);
    assert.deepEqual(jpyBackupAfter.settings, jpyBackup.settings);
    assert.deepEqual(jpyBackupAfter.entries, jpyBackup.entries);
    assert.deepEqual(jpyBackupAfter.recurring, jpyBackup.recurring);

    const jpyCsv = await (await get('/export.csv')).text();
    assert.equal(
      jpyCsv,
      'date,type,category,amount,currency\r\n2026-11-26,income,Bonus,50000,JPY\r\n2026-11-25,expense,Ramen,-1200,JPY\r\n',
    );
  } finally {
    if (srv) await srv.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Milestone 5: advanceRecurringDate cadence clamping and safe-integer overflow protection', () => {
  // Weekly & biweekly (including month and year rollovers)
  assert.equal(advanceRecurringDate('2026-11-26', 'weekly', 26), '2026-12-03');
  assert.equal(advanceRecurringDate('2026-12-28', 'weekly', 28), '2027-01-04');
  assert.equal(advanceRecurringDate('2026-11-26', 'biweekly', 26), '2026-12-10');
  assert.equal(advanceRecurringDate('2026-12-20', 'biweekly', 20), '2027-01-03');

  // Monthly month-end clamping (non-leap year)
  assert.equal(advanceRecurringDate('2026-01-31', 'monthly', 31), '2026-02-28');
  assert.equal(advanceRecurringDate('2026-02-28', 'monthly', 31), '2026-03-31');
  assert.equal(advanceRecurringDate('2026-03-31', 'monthly', 31), '2026-04-30');
  assert.equal(advanceRecurringDate('2026-04-30', 'monthly', 31), '2026-05-31');
  assert.equal(advanceRecurringDate('2026-12-31', 'monthly', 31), '2027-01-31');

  // Monthly month-end clamping (leap year)
  assert.equal(advanceRecurringDate('2028-01-31', 'monthly', 31), '2028-02-29');
  assert.equal(advanceRecurringDate('2028-02-29', 'monthly', 31), '2028-03-31');

  // Yearly leap-year clamping (Feb 29 -> Feb 28 -> ... -> Feb 29)
  assert.equal(advanceRecurringDate('2028-02-29', 'yearly', 29), '2029-02-28');
  assert.equal(advanceRecurringDate('2029-02-28', 'yearly', 29), '2030-02-28');
  assert.equal(advanceRecurringDate('2030-02-28', 'yearly', 29), '2031-02-28');
  assert.equal(advanceRecurringDate('2031-02-28', 'yearly', 29), '2032-02-29');

  // Invalid date / cadence rejected
  assert.throws(() => advanceRecurringDate('2026-02-29', 'monthly', 29), InputError);
  assert.throws(() => advanceRecurringDate('2026-01-15', 'daily', 15), InputError);

  // Atomic safe-integer balance overflow protection on confirm_recurring
  const dir = mkdtempSync(join(tmpdir(), 'monee-m5-overflow-'));
  try {
    const ledger = openLedger(dir);
    try {
      ledger.save({ action: 'setup', currency: 'JPY', amount: '0' });
      const db = new DatabaseSync(join(dir, 'ledger.db'));
      try {
        db.prepare('UPDATE account SET opening = ? WHERE id = 1').run(Number.MAX_SAFE_INTEGER - 5);
      } finally {
        db.close();
      }
      const added = ledger.saveUpcoming({
        action: 'add_recurring',
        title: 'Overflow Windfall',
        kind: 'income',
        amount: '10',
        cadence: 'monthly',
        next_day: today(),
      });
      assert.throws(
        () => ledger.saveUpcoming({ action: 'confirm_recurring', id: String(added.rule.id) }),
        InputError,
      );
      const after = ledger.state();
      assert.equal(after.rows.length, 0, 'overflowing confirm must roll back entry insert');
      assert.equal(after.recurring[0].next_day, today(), 'overflowing confirm must roll back date advance');

      // Verify edit_recurring preserves anchor_day when next_day is unchanged and updates it when changed
      const monthEnd = ledger.saveUpcoming({
        action: 'add_recurring',
        title: 'Month-End Bill',
        kind: 'expense',
        amount: '50',
        cadence: 'monthly',
        next_day: '2026-01-31',
      });
      // Advance once to 2026-02-28 (anchor_day stays 31)
      ledger.saveUpcoming({ action: 'skip_recurring', id: String(monthEnd.rule.id) });
      // Edit title without changing next_day -> anchor_day must remain 31
      const keptAnchor = ledger.saveUpcoming({
        action: 'edit_recurring',
        id: String(monthEnd.rule.id),
        title: 'Renamed Month-End Bill',
        kind: 'expense',
        amount: '60',
        cadence: 'monthly',
        next_day: '2026-02-28',
      });
      assert.equal(keptAnchor.rule.anchor_day, 31);
      // Skipping again must bounce back to 2026-03-31
      const skippedBack = ledger.saveUpcoming({ action: 'skip_recurring', id: String(monthEnd.rule.id) });
      assert.equal(skippedBack.nextDay, '2026-03-31');
      // Editing next_day to 2026-03-15 updates anchor_day to 15
      const changedAnchor = ledger.saveUpcoming({
        action: 'edit_recurring',
        id: String(monthEnd.rule.id),
        title: 'Renamed Month-End Bill',
        kind: 'expense',
        amount: '60',
        cadence: 'monthly',
        next_day: '2026-03-15',
      });
      assert.equal(changedAnchor.rule.anchor_day, 15);

      // Pause the earlier-dated rule and verify state().recurring orders active rules before paused rules
      ledger.saveUpcoming({ action: 'toggle_recurring', id: String(added.rule.id) });
      const ordered = ledger.state().recurring;
      assert.equal(ordered[0].id, monthEnd.rule.id, 'active rule ordered before paused rule');
      assert.equal(ordered[1].id, added.rule.id, 'paused rule ordered after active rules');
    } finally {
      ledger.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Milestone 5: upcoming recurring income & subscriptions lifecycle, isolation, nav badge, and backup round-trip', { timeout: 25000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monee-m5-test-'));
  let srv;

  function shiftIsoDay(isoDay, deltaDays) {
    const [y, m, d] = isoDay.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
  }

  function formatDmy(isoDay) {
    const [y, m, d] = isoDay.split('-');
    return `${d}/${m}/${y}`;
  }

  try {
    srv = await startServer(dir);
    const get = (path = '/') => fetch(`${srv.url}${path}`, { redirect: 'manual' });
    const post = (path, fields, origin = srv.url) =>
      fetch(`${srv.url}${path}`, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams(fields),
        redirect: 'manual',
      });

    // Pre-setup POST /upcoming rejected with 400
    assert.equal(
      (
        await post('/upcoming', {
          action: 'add_recurring',
          title: 'Rent',
          kind: 'expense',
          amount: '100.00',
          cadence: 'monthly',
          next_day: today(),
        })
      ).status,
      400,
    );

    // Setup ledger: opening USD 100.00 + initial Allowance +50.00 => balance 150.00, monthIncome 50.00, monthExpense 0.00
    const d = today();
    const yesterday = shiftIsoDay(d, -1);
    const futureDay = shiftIsoDay(d, 10);
    const yesterdayInCurrentMonth = yesterday.startsWith(d.slice(0, 7));

    assert.equal((await post('/', { action: 'setup', currency: 'USD', amount: '100.00' })).status, 303);
    assert.equal(
      (await post('/', { action: 'entry', kind: 'income', day: d, category: 'Allowance', amount: '50.00' })).status,
      303,
    );

    const assertHomeUnchanged = async (label) => {
      const homeHtml = await (await get('/')).text();
      assert.match(homeHtml, /<h1>USD 150\.00<\/h1>/, `${label}: balance unchanged`);
      assert.match(homeHtml, /Income USD 50\.00/, `${label}: monthly income unchanged`);
      assert.match(homeHtml, /Expenses USD 0\.00/, `${label}: monthly expenses unchanged`);
      return homeHtml;
    };

    // Security checks on POST /upcoming
    assert.equal(
      (
        await post(
          '/upcoming',
          { action: 'add_recurring', title: 'Rent', kind: 'expense', amount: '10.00', cadence: 'monthly', next_day: d },
          'http://evil.example',
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${srv.url}/upcoming`, {
          method: 'POST',
          headers: { Origin: srv.url, 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
      415,
    );
    const oversizedUpcoming = await rawRequest({
      port: srv.port,
      method: 'POST',
      path: '/upcoming',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Origin: srv.url,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': 9000,
      },
      body: `action=add_recurring&title=${'a'.repeat(8970)}`,
    });
    assert.equal(oversizedUpcoming.status, 413);
    assert.equal(oversizedUpcoming.headers.connection, 'close');

    // Empty /upcoming accessibility, isolation copy, jump-add, defaults, and plain Upcoming nav link
    const emptyUpcomingHtml = await (await get('/upcoming')).text();
    assertLandmarksAndHeadings(emptyUpcomingHtml, { expectNav: true });
    assert.match(emptyUpcomingHtml, /<h1 id="upcoming-heading">Upcoming<\/h1>/);
    assert.match(emptyUpcomingHtml, /do <strong>not<\/strong> affect your actual balance or monthly totals/i);
    const jumpIdx = emptyUpcomingHtml.indexOf('<a class="jump-add" href="#add-recurring">Add recurring item</a>');
    const listHeadingIdx = emptyUpcomingHtml.indexOf('<h2 class="tape-heading">Scheduled items</h2>');
    assert.ok(jumpIdx > 0 && jumpIdx < listHeadingIdx, 'jump-add link appears before scheduled items');
    assert.match(emptyUpcomingHtml, /id="add-recurring-kind"[\s\S]*?<option value="expense" selected>Expense<\/option>/);
    assert.match(emptyUpcomingHtml, /id="add-recurring-cadence"[\s\S]*?<option value="monthly" selected>Monthly<\/option>/);
    assert.match(emptyUpcomingHtml, new RegExp(`id="add-recurring-next-day"[^>]*value="${d}"`));
    assert.match(emptyUpcomingHtml, /<a href="\/upcoming" aria-current="page">Upcoming<\/a>/);

    // Invalid add_recurring returns 400 with preserved inputs and inline field errors
    const badAdd = await post('/upcoming', {
      action: 'add_recurring',
      title: '   ',
      kind: 'income',
      amount: '-5.00',
      cadence: 'daily',
      next_day: '2026-02-30',
    });
    assert.equal(badAdd.status, 400);
    const badAddHtml = await badAdd.text();
    assert.match(badAddHtml, /role="alert"/);
    assert.match(badAddHtml, /id="add-recurring-title"[^>]*aria-invalid="true"[^>]*aria-describedby="add-recurring-title-error"/);
    assert.match(badAddHtml, /id="add-recurring-amount"[^>]*value="-5\.00"[^>]*aria-invalid="true"/);
    assert.match(badAddHtml, /id="add-recurring-cadence"[^>]*aria-invalid="true"/);
    assert.match(badAddHtml, /id="add-recurring-next-day"[^>]*value="2026-02-30"[^>]*aria-invalid="true"/);
    assert.match(badAddHtml, /id="add-recurring-kind"[\s\S]*?<option value="income" selected>Income<\/option>/);

    // Add 3 rules:
    // #1 Overdue weekly expense (yesterday, $12.50)
    // #2 Due-today monthly income (today, $200.00)
    // #3 Scheduled future biweekly expense (futureDay, $15.00)
    const add1 = await post('/upcoming', {
      action: 'add_recurring',
      title: 'Streaming Plan',
      kind: 'expense',
      amount: '12.50',
      cadence: 'weekly',
      next_day: yesterday,
    });
    assert.equal(add1.status, 303);
    const add1Flash = await (await get(add1.headers.get('location'))).text();
    assert.match(add1Flash, /<div class="notice" role="status"><p>Added weekly expense Streaming Plan \(-USD 12\.50\)/);

    assert.equal(
      (
        await post('/upcoming', {
          action: 'add_recurring',
          title: 'Monthly Salary',
          kind: 'income',
          amount: '200.00',
          cadence: 'monthly',
          next_day: d,
        })
      ).status,
      303,
    );
    assert.equal(
      (
        await post('/upcoming', {
          action: 'add_recurring',
          title: 'Gym Membership',
          kind: 'expense',
          amount: '15.00',
          cadence: 'biweekly',
          next_day: futureDay,
        })
      ).status,
      303,
    );

    // Strict invariant: adding recurring rules NEVER changes balance or monthly totals on /
    const homeWith2Due = await assertHomeUnchanged('after adding recurring rules');

    // Nav due-count badge shows (2) ONLY for active rules with next_day <= today() across /, /upcoming, /settings
    for (const route of ['/', '/upcoming', '/settings']) {
      const pageHtml = route === '/' ? homeWith2Due : await (await get(route)).text();
      assertLandmarksAndHeadings(pageHtml, { expectNav: true });
      assert.match(
        pageHtml,
        /aria-label="Upcoming, 2 items due">Upcoming <span class="nav-badge" aria-hidden="true">\(2\)<\/span><\/a>/,
        `nav due badge on ${route}`,
      );
    }

    // Verify status badges, type badges, +/- signs, <time>, and unique rule-specific aria-labels
    const upcomingHtml = await (await get('/upcoming')).text();
    assert.match(upcomingHtml, /<span class="status-badge status-overdue">Overdue<\/span>/);
    assert.match(upcomingHtml, /<span class="status-badge status-due">Due today<\/span>/);
    assert.match(upcomingHtml, /<span class="status-badge status-scheduled">Scheduled<\/span>/);
    assert.match(upcomingHtml, /<span class="kind-badge kind-expense">Expense<\/span>/);
    assert.match(upcomingHtml, /<span class="kind-badge kind-income">Income<\/span>/);
    assert.match(upcomingHtml, /<b class="amount">-USD 12\.50<\/b>/);
    assert.match(upcomingHtml, /<b class="amount">\+USD 200\.00<\/b>/);
    assert.match(upcomingHtml, /<b class="amount">-USD 15\.00<\/b>/);
    assert.match(upcomingHtml, new RegExp(`<time datetime="${yesterday}">${yesterday}<\\/time>`));
    assert.match(upcomingHtml, new RegExp(`<time datetime="${d}">${d}<\\/time>`));
    assert.match(upcomingHtml, new RegExp(`<time datetime="${futureDay}">${futureDay}<\\/time>`));

    // Rule-specific aria-labels starting with visible button text
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Confirm paid for Streaming Plan, weekly expense USD 12\\.50, next due ${yesterday}">Confirm paid<\\/button>`),
    );
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Confirm received for Monthly Salary, monthly income USD 200\\.00, next due ${d}">Confirm received<\\/button>`),
    );
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Skip Streaming Plan, weekly expense USD 12\\.50, next due ${yesterday}">Skip<\\/button>`),
    );
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Edit Streaming Plan, weekly expense USD 12\\.50, next due ${yesterday}">Edit<\\/a>`),
    );
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Pause Streaming Plan, weekly expense USD 12\\.50, next due ${yesterday}">Pause<\\/button>`),
    );
    assert.match(
      upcomingHtml,
      new RegExp(`aria-label="Delete Streaming Plan, weekly expense USD 12\\.50, next due ${yesterday}">Delete<\\/button>`),
    );

    // Server-driven edit (?edit=1): pre-populated, Save changes, Cancel, separate Delete form
    const editRuleHtml = await (await get('/upcoming?edit=1')).text();
    assertLandmarksAndHeadings(editRuleHtml, { expectNav: true });
    assert.match(editRuleHtml, /<article class="recurring-card is-editing" id="recurring-1">/);
    assert.match(editRuleHtml, /id="edit-recurring-1-title"[^>]*value="Streaming Plan"/);
    assert.match(editRuleHtml, /id="edit-recurring-1-amount"[^>]*value="12\.50"/);
    assert.match(editRuleHtml, /<a class="btn btn-secondary" href="\/upcoming#recurring-1">Cancel<\/a>/);

    // Cancel closes editor cleanly with zero side effects
    const canceledHtml = await (await get('/upcoming')).text();
    assert.doesNotMatch(canceledHtml, /class="editor"/);

    // Invalid edit returns 400, keeps editor open, preserves submitted inputs + inline errors
    const badEdit = await post('/upcoming', {
      action: 'edit_recurring',
      id: '1',
      title: 'Edited Streaming',
      kind: 'expense',
      amount: '0',
      cadence: 'weekly',
      next_day: 'bad-date',
    });
    assert.equal(badEdit.status, 400);
    const badEditHtml = await badEdit.text();
    const editSlice = badEditHtml.slice(
      badEditHtml.indexOf('<div class="editor">'),
      badEditHtml.indexOf('<section class="entry" id="add-recurring"'),
    );
    assert.match(editSlice, /role="alert"/);
    assert.match(editSlice, /id="edit-recurring-1-title"[^>]*value="Edited Streaming"/);
    assert.match(editSlice, /id="edit-recurring-1-amount"[^>]*value="0"[^>]*aria-invalid="true"/);
    assert.match(editSlice, /id="edit-recurring-1-next-day"[^>]*value="bad-date"[^>]*aria-invalid="true"/);

    // Valid edit updates rule without altering balance or monthly totals on /
    const okEdit = await post('/upcoming', {
      action: 'edit_recurring',
      id: '1',
      title: 'Music & Video',
      kind: 'expense',
      amount: '14.00',
      cadence: 'weekly',
      next_day: yesterday,
    });
    assert.equal(okEdit.status, 303);
    await assertHomeUnchanged('after editing recurring rule');

    // Pause rule #1: status becomes Paused, no Confirm/Skip while paused, dueCount drops 2 -> 1
    const pauseRes = await post('/upcoming', { action: 'toggle_recurring', id: '1' });
    assert.equal(pauseRes.status, 303);
    const pausedHtml = await (await get(pauseRes.headers.get('location'))).text();
    assert.match(pausedHtml, /role="status".*Paused Music &amp; Video/);
    assert.match(pausedHtml, /aria-label="Upcoming, 1 item due">Upcoming <span class="nav-badge" aria-hidden="true">\(1\)<\/span><\/a>/);
    const pausedCardStart = pausedHtml.indexOf('id="recurring-1"');
    const pausedCardEnd = pausedHtml.indexOf('</article>', pausedCardStart);
    const pausedCard = pausedHtml.slice(pausedCardStart, pausedCardEnd);
    assert.match(pausedCard, /<span class="status-badge status-paused">Paused<\/span>/);
    assert.match(pausedCard, />Resume<\/button>/);
    assert.doesNotMatch(pausedCard, /confirm_recurring/);
    assert.doesNotMatch(pausedCard, /skip_recurring/);
    await assertHomeUnchanged('after pausing recurring rule');

    // Paused rule cannot be confirmed or skipped (400)
    const confirmPaused = await post('/upcoming', { action: 'confirm_recurring', id: '1' });
    assert.equal(confirmPaused.status, 400);
    assert.match(await confirmPaused.text(), /role="alert"/);
    const skipPaused = await post('/upcoming', { action: 'skip_recurring', id: '1' });
    assert.equal(skipPaused.status, 400);
    assert.match(await skipPaused.text(), /role="alert"/);
    await assertHomeUnchanged('after rejected confirm/skip on paused rule');

    // Resume rule #1: active again, dueCount back to 2
    const resumeRes = await post('/upcoming', { action: 'toggle_recurring', id: '1' });
    assert.equal(resumeRes.status, 303);
    const resumedHtml = await (await get(resumeRes.headers.get('location'))).text();
    assert.match(resumedHtml, /aria-label="Upcoming, 2 items due"/);
    await assertHomeUnchanged('after resuming recurring rule');

    // Skip rule #1 (weekly): advances next_day by 7 days, does NOT insert entry, balance/totals untouched
    const expectedAfterSkip = advanceRecurringDate(yesterday, 'weekly', Number(yesterday.slice(8, 10)));
    const skipRes = await post('/upcoming', { action: 'skip_recurring', id: '1' });
    assert.equal(skipRes.status, 303);
    const skipFlashHtml = await (await get(skipRes.headers.get('location'))).text();
    assert.match(
      skipFlashHtml,
      new RegExp(`role="status".*Skipped Music &amp; Video \\(${yesterday}\\)\\. Next due: ${expectedAfterSkip}\\.`),
    );
    assert.match(skipFlashHtml, /aria-label="Upcoming, 1 item due"/);
    await assertHomeUnchanged('after skipping recurring rule');

    // Confirm rule #2 (Monthly Salary, due today, +200.00): atomically logs entry, updates balance & monthly income, advances next_day
    const expectedNextSalary = advanceRecurringDate(d, 'monthly', Number(d.slice(8, 10)));
    const confirmIncomeRes = await post('/upcoming', { action: 'confirm_recurring', id: '2' });
    assert.equal(confirmIncomeRes.status, 303);
    const confirmIncomeHtml = await (await get(confirmIncomeRes.headers.get('location'))).text();
    assert.match(
      confirmIncomeHtml,
      new RegExp(
        `role="status".*Confirmed received: Monthly Salary \\(\\+USD 200\\.00\\) logged for ${d}\\. Current balance: USD 350\\.00\\. Next due: ${expectedNextSalary}\\.`,
      ),
    );
    // Due count is now 0 -> plain Upcoming nav link
    assert.match(confirmIncomeHtml, /<a href="\/upcoming" aria-current="page">Upcoming<\/a>/);

    const homeAfterIncome = await (await get('/')).text();
    assert.match(homeAfterIncome, /<h1>USD 350\.00<\/h1>/);
    assert.match(homeAfterIncome, /Income USD 250\.00/);
    assert.match(homeAfterIncome, /Expenses USD 0\.00/);
    assert.match(homeAfterIncome, /<strong>Monthly Salary<\/strong>/);

    // Add an overdue expense (#4) and confirm it -> entry logged with rule.next_day (yesterday)
    assert.equal(
      (
        await post('/upcoming', {
          action: 'add_recurring',
          title: 'Phone Bill',
          kind: 'expense',
          amount: '30.00',
          cadence: 'monthly',
          next_day: yesterday,
        })
      ).status,
      303,
    );
    const expectedNextPhone = advanceRecurringDate(yesterday, 'monthly', Number(yesterday.slice(8, 10)));
    const confirmOverdueRes = await post('/upcoming', { action: 'confirm_recurring', id: '4' });
    assert.equal(confirmOverdueRes.status, 303);
    const confirmOverdueHtml = await (await get(confirmOverdueRes.headers.get('location'))).text();
    assert.match(
      confirmOverdueHtml,
      new RegExp(
        `role="status".*Confirmed paid: Phone Bill \\(-USD 30\\.00\\) logged for ${yesterday}\\. Current balance: USD 320\\.00\\. Next due: ${expectedNextPhone}\\.`,
      ),
    );

    const homeAfterOverdue = await (await get('/')).text();
    assert.match(homeAfterOverdue, /<h1>USD 320\.00<\/h1>/);
    assert.match(
      homeAfterOverdue,
      new RegExp(`<time datetime="${yesterday}">${yesterday}<\\/time>[\\s\\S]*?<strong>Phone Bill<\\/strong>`),
    );
    if (yesterdayInCurrentMonth) {
      assert.match(homeAfterOverdue, /Expenses USD 30\.00/);
    }

    // Confirm future-dated rule #3 (Gym Membership, futureDay, -15.00):
    // entry is logged with day = today() (maintaining day <= today() invariant) and next_day advances from futureDay
    const expectedNextGym = advanceRecurringDate(futureDay, 'biweekly', Number(futureDay.slice(8, 10)));
    const confirmFutureRes = await post('/upcoming', { action: 'confirm_recurring', id: '3' });
    assert.equal(confirmFutureRes.status, 303);
    const confirmFutureHtml = await (await get(confirmFutureRes.headers.get('location'))).text();
    assert.match(
      confirmFutureHtml,
      new RegExp(
        `role="status".*Confirmed paid: Gym Membership \\(-USD 15\\.00\\) logged for ${d}\\. Current balance: USD 305\\.00\\. Next due: ${expectedNextGym}\\.`,
      ),
    );

    const homeAfterFutureConfirm = await (await get('/')).text();
    assert.match(homeAfterFutureConfirm, /<h1>USD 305\.00<\/h1>/);
    assert.match(
      homeAfterFutureConfirm,
      new RegExp(`<time datetime="${d}">${d}<\\/time>[\\s\\S]*?<strong>Gym Membership<\\/strong>`),
    );

    // Delete recurring rule #4 (Phone Bill): removes rule without touching already-logged Phone Bill transaction
    const delRuleRes = await post('/upcoming', { action: 'delete_recurring', id: '4' });
    assert.equal(delRuleRes.status, 303);
    const afterDelRuleHtml = await (await get(delRuleRes.headers.get('location'))).text();
    assert.match(afterDelRuleHtml, /role="status".*Deleted recurring expense Phone Bill/);
    assert.doesNotMatch(afterDelRuleHtml, /id="recurring-4"/);

    const homeAfterRuleDelete = await (await get('/')).text();
    assert.match(homeAfterRuleDelete, /<h1>USD 305\.00<\/h1>/);
    assert.match(homeAfterRuleDelete, /<strong>Phone Bill<\/strong>/);

    // Switch formatting preferences (EU + DMY) and verify /upcoming honors them while keeping <time datetime> ISO
    assert.equal(
      (await post('/settings', { action: 'preferences', number_format: 'eu', date_format: 'dmy' })).status,
      303,
    );
    const upcomingEuHtml = await (await get('/upcoming')).text();
    assert.match(upcomingEuHtml, /USD 305,00/);
    assert.match(upcomingEuHtml, /\+USD 200,00/);
    assert.match(
      upcomingEuHtml,
      new RegExp(`<time datetime="${expectedNextSalary}">${formatDmy(expectedNextSalary).replaceAll('/', '\\/')}<\\/time>`),
    );

    // Round-trip recurring rules through GET /backup.json -> mutate -> POST /settings restore -> server restart
    const backupBefore = await (await get('/backup.json')).json();
    assert.equal(backupBefore.recurring.length, 3);

    // Pause rule #2 and delete rule #1 before restoring
    assert.equal((await post('/upcoming', { action: 'toggle_recurring', id: '2' })).status, 303);
    assert.equal((await post('/upcoming', { action: 'delete_recurring', id: '1' })).status, 303);
    assert.equal((await (await get('/backup.json')).json()).recurring.length, 2);

    const restoreRes = await post('/settings', {
      action: 'restore',
      backup_json: JSON.stringify(backupBefore),
    });
    assert.equal(restoreRes.status, 303);

    await srv.stop();
    srv = await startServer(dir);

    const backupAfterRestart = await (await get('/backup.json')).json();
    assert.deepEqual(backupAfterRestart.account, backupBefore.account);
    assert.deepEqual(backupAfterRestart.settings, backupBefore.settings);
    assert.deepEqual(backupAfterRestart.entries, backupBefore.entries);
    assert.deepEqual(backupAfterRestart.recurring, backupBefore.recurring);

    const upcomingAfterRestart = await (await get('/upcoming')).text();
    assert.match(upcomingAfterRestart, /Music &amp; Video/);
    assert.match(upcomingAfterRestart, /Monthly Salary/);
    assert.match(upcomingAfterRestart, /Gym Membership/);
    assert.match(upcomingAfterRestart, /USD 305,00/);
  } finally {
    if (srv) await srv.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});



