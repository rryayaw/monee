import { readFileSync } from 'node:fs';
import { digits, today } from './ledger.js';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
const logo = '/assets/logo.png';

export const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatNumber(minorUnits, currency, numberFormat = 'us') {
  const p = digits.get(currency) ?? 2;
  const abs = Math.abs(minorUnits);
  const scale = 10 ** p;
  const whole = Math.floor(abs / scale);
  const frac = p > 0 ? String(abs % scale).padStart(p, '0') : '';
  const groupSep = numberFormat === 'eu' ? '.' : ',';
  const decSep = numberFormat === 'eu' ? ',' : '.';
  const wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, groupSep);
  return p > 0 ? `${wholeStr}${decSep}${frac}` : wholeStr;
}

export function formatAbsMoney(minorUnits, currency, numberFormat = 'us') {
  return `${currency} ${formatNumber(minorUnits, currency, numberFormat)}`;
}

export function formatMoney(minorUnits, currency, numberFormat = 'us') {
  const sign = minorUnits < 0 ? '-' : '';
  return `${sign}${formatAbsMoney(minorUnits, currency, numberFormat)}`;
}

export function formatSignedMoney(minorUnits, currency, numberFormat = 'us') {
  if (minorUnits > 0) return `+${formatAbsMoney(minorUnits, currency, numberFormat)}`;
  if (minorUnits < 0) return `-${formatAbsMoney(minorUnits, currency, numberFormat)}`;
  return formatAbsMoney(0, currency, numberFormat);
}

export function formatDate(isoDay, dateFormat = 'iso') {
  if (typeof isoDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) {
    return String(isoDay ?? '');
  }
  const [yyyy, mm, dd] = isoDay.split('-');
  if (dateFormat === 'dmy') return `${dd}/${mm}/${yyyy}`;
  if (dateFormat === 'mdy') return `${mm}/${dd}/${yyyy}`;
  if (dateFormat === 'short') {
    const mon = MONTHS_SHORT[Number(mm) - 1];
    return mon ? `${Number(dd)} ${mon} ${yyyy}` : isoDay;
  }
  return isoDay;
}

function formatInputAmount(minorUnits, currency) {
  const p = digits.get(currency) ?? 2;
  const abs = Math.abs(minorUnits);
  const scale = 10 ** p;
  const whole = Math.floor(abs / scale);
  const frac = p > 0 ? `.${String(abs % scale).padStart(p, '0')}` : '';
  return `${whole}${frac}`;
}

export function formatSignedInputAmount(minorUnits, currency) {
  const sign = minorUnits < 0 ? '-' : '';
  return `${sign}${formatInputAmount(minorUnits, currency)}`;
}

function shell({ title, route, hasAccount, flash = null, generalError = '', content }) {
  const nav = hasAccount
    ? `<nav class="primary-nav" aria-label="Primary">
        <a href="/"${route === '/' ? ' aria-current="page"' : ''}>Ledger</a>
        <a href="/upcoming"${route === '/upcoming' ? ' aria-current="page"' : ''}>Upcoming</a>
        <a href="/settings"${route === '/settings' ? ' aria-current="page"' : ''}>Settings</a>
      </nav>`
    : '';

  const undoForm = flash?.undoId
    ? `<form class="undo-form" method="post" action="/">
        <input type="hidden" name="action" value="undo">
        <input type="hidden" name="id" value="${esc(flash.undoId)}">
        <button type="submit" class="btn-secondary"${flash.undoLabel ? ` aria-label="${esc(flash.undoLabel)}"` : ''}>Undo</button>
      </form>`
    : '';

  const notice = flash
    ? `<div class="notice" role="status"><p>${esc(flash.message)}</p>${undoForm}</div>`
    : '';

  const alert = generalError
    ? `<div class="alert" role="alert"><p>${esc(generalError)}</p></div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/png" href="${logo}">
  <style>${css}</style>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  <header class="site-header">
    <div class="header-inner">
      <div class="brand">
        <strong class="brand-mark"><img src="${logo}" alt="" width="30" height="30">MONEE</strong>
        <small>Personal ledger / local</small>
      </div>
      ${nav}
    </div>
  </header>
  <main id="main-content" tabindex="-1">
    ${notice}
    ${alert}
    ${content}
  </main>
  <footer class="site-footer">
    <small>Stored on this device</small>
  </footer>
</body>
</html>`;
}

function fieldErrorHtml(id, message) {
  return message ? `<p class="field-error" id="${esc(id)}">${esc(message)}</p>` : '';
}

function entryForm({ currency, prefix, row = null, values = null, error = '', fieldErrors = {} }) {
  const p = digits.get(currency) ?? 2;
  const kindVal = values
    ? String(values.kind ?? 'expense')
    : row
      ? row.amount > 0
        ? 'income'
        : 'expense'
      : 'expense';
  const amountVal = values
    ? String(values.amount ?? '')
    : row
      ? formatInputAmount(row.amount, currency)
      : '';
  const categoryVal = values ? String(values.category ?? '') : row ? row.category : '';
  const dayVal = values ? String(values.day ?? '') : row ? row.day : today();
  const inputMode = p > 0 ? 'decimal' : 'numeric';
  const placeholder = p > 0 ? '0.00' : '0';

  const kindId = `${prefix}-kind`;
  const amountId = `${prefix}-amount`;
  const categoryId = `${prefix}-category`;
  const dayId = `${prefix}-day`;

  const kindErr = fieldErrors.kind ?? '';
  const amountErr = fieldErrors.amount ?? '';
  const categoryErr = fieldErrors.category ?? '';
  const dayErr = fieldErrors.day ?? '';

  const alertHtml = error ? `<div class="alert" role="alert"><p>${esc(error)}</p></div>` : '';
  const actionsHtml = row
    ? `<div class="form-actions">
        <button type="submit">Save changes</button>
        <a class="btn btn-secondary" href="/#entry-${esc(row.id)}">Cancel</a>
      </div>`
    : '<button type="submit">Add transaction</button>';

  return `${alertHtml}
  <form method="post" action="/">
    <input type="hidden" name="action" value="entry">
    ${row ? `<input type="hidden" name="id" value="${esc(row.id)}">` : ''}
    <div class="field">
      <label for="${kindId}">Type</label>
      <select id="${kindId}" name="kind"${kindErr ? ` aria-invalid="true" aria-describedby="${kindId}-error"` : ''}>
        <option value="expense"${kindVal === 'expense' ? ' selected' : ''}>Expense</option>
        <option value="income"${kindVal === 'income' ? ' selected' : ''}>Income</option>
      </select>
      ${fieldErrorHtml(`${kindId}-error`, kindErr)}
    </div>
    <div class="field">
      <label for="${amountId}">Amount (${esc(currency)})</label>
      <input id="${amountId}" type="text" name="amount" inputmode="${inputMode}" autocomplete="off" placeholder="${placeholder}" value="${esc(amountVal)}"${amountErr ? ` aria-invalid="true" aria-describedby="${amountId}-error"` : ''} required>
      ${fieldErrorHtml(`${amountId}-error`, amountErr)}
    </div>
    <div class="field">
      <label for="${categoryId}">Category</label>
      <input id="${categoryId}" type="text" name="category" maxlength="60" list="categories" placeholder="e.g. Lunch" value="${esc(categoryVal)}"${categoryErr ? ` aria-invalid="true" aria-describedby="${categoryId}-error"` : ''} required>
      ${fieldErrorHtml(`${categoryId}-error`, categoryErr)}
    </div>
    <div class="field">
      <label for="${dayId}">Date</label>
      <input id="${dayId}" type="date" name="day" value="${esc(dayVal)}" max="${today()}"${dayErr ? ` aria-invalid="true" aria-describedby="${dayId}-error"` : ''} required>
      ${fieldErrorHtml(`${dayId}-error`, dayErr)}
    </div>
    ${actionsHtml}
  </form>`;
}

export const NUMBER_FORMAT_LABELS = {
  us: 'US (1,234.56)',
  eu: 'EU (1.234,56)',
};

export const DATE_FORMAT_LABELS = {
  iso: 'ISO (2026-11-26)',
  dmy: 'DD/MM/YYYY (26/11/2026)',
  mdy: 'MM/DD/YYYY (11/26/2026)',
  short: 'Short (26 Nov 2026)',
};

export function render(state, opts = {}) {
  const { error = '', fieldErrors = {}, formValues = null, flash = null, editId = null } =
    typeof opts === 'string' ? { error: opts } : opts;
  const { account, settings = { number_format: 'us', date_format: 'iso' }, rows, balance, monthIncome, monthExpense } = state;

  if (!account) {
    const isSetupError = Boolean(error && (!formValues || formValues.action === 'setup'));
    const generalError = error && !isSetupError ? error : '';
    const currencyVal = isSetupError ? (formValues?.currency ?? 'USD') : 'USD';
    const amountVal = isSetupError ? (formValues?.amount ?? '0') : '0';
    const currencyErr = isSetupError ? (fieldErrors.currency ?? '') : '';
    const amountErr = isSetupError ? (fieldErrors.amount ?? '') : '';
    const amountDescribedBy = amountErr
      ? 'setup-amount-error setup-amount-hint'
      : 'setup-amount-hint';

    const content = `<section class="receipt setup" aria-labelledby="setup-heading">
      <small>01 / Getting started</small>
      <h1 id="setup-heading">Open your ledger.</h1>
      <p class="lead">Choose your currency and enter your starting balance. Your starting balance is the money you already have today &mdash; it sets your current balance and is not counted in this month&#39;s income or expenses. Zero is fine.</p>
      ${isSetupError ? `<div class="alert" role="alert"><p>${esc(error)}</p></div>` : ''}
      <form method="post" action="/">
        <input type="hidden" name="action" value="setup">
        <div class="field">
          <label for="setup-currency">Currency</label>
          <select id="setup-currency" name="currency"${currencyErr ? ' aria-invalid="true" aria-describedby="setup-currency-error"' : ''}>
            ${[...digits.keys()].map((c) => `<option value="${c}"${c === currencyVal ? ' selected' : ''}>${c}</option>`).join('')}
          </select>
          ${fieldErrorHtml('setup-currency-error', currencyErr)}
        </div>
        <div class="field">
          <label for="setup-amount">Starting balance</label>
          <input id="setup-amount" type="text" name="amount" inputmode="decimal" autocomplete="off" value="${esc(amountVal)}"${amountErr ? ' aria-invalid="true"' : ''} aria-describedby="${amountDescribedBy}" required>
          ${fieldErrorHtml('setup-amount-error', amountErr)}
          <p class="hint" id="setup-amount-hint">What you already have today (0, positive, or negative). Never counted as monthly income or expenses.</p>
        </div>
        <button type="submit">Create ledger</button>
      </form>
    </section>`;

    return shell({
      title: 'Monee | Open your ledger',
      route: '/',
      hasAccount: false,
      flash,
      generalError,
      content,
    });
  }

  const c = account.currency;
  const nf = settings.number_format;
  const df = settings.date_format;
  const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const isAddError = Boolean(error && formValues?.action === 'entry' && !formValues?.id);
  const failedEditId =
    error && formValues?.action === 'entry' && formValues?.id ? Number(formValues.id) : null;
  const hasFailedEditRow = failedEditId !== null && rows.some((r) => r.id === failedEditId);
  const activeEditId = hasFailedEditRow
    ? failedEditId
    : editId !== null && rows.some((r) => r.id === editId)
      ? editId
      : null;
  const generalError = error && !isAddError && !hasFailedEditRow ? error : '';

  const historyHtml = rows.length
    ? rows
        .map((r) => {
          const isIncome = r.amount > 0;
          const kind = isIncome ? 'income' : 'expense';
          const kindLabel = isIncome ? 'Income' : 'Expense';
          const formattedDay = formatDate(r.day, df);
          const rowContext = `${r.category} on ${formattedDay}, ${kind} ${formatAbsMoney(r.amount, c, nf)}`;
          const isEditing = activeEditId === r.id;
          const isThisEditError = hasFailedEditRow && failedEditId === r.id;

          const controlsHtml = isEditing
            ? `<div class="editor">
                <h3 class="editor-title">Edit transaction</h3>
                ${entryForm({
                  currency: c,
                  prefix: `edit-${r.id}`,
                  row: r,
                  values: isThisEditError ? formValues : null,
                  error: isThisEditError ? error : '',
                  fieldErrors: isThisEditError ? fieldErrors : {},
                })}
                <form class="delete-form" method="post" action="/">
                  <input type="hidden" name="action" value="delete">
                  <input type="hidden" name="id" value="${esc(r.id)}">
                  <button type="submit" class="btn-danger" aria-label="Delete ${esc(rowContext)}">Delete</button>
                </form>
              </div>`
            : `<a class="row-action" href="/?edit=${esc(r.id)}#entry-${esc(r.id)}" aria-label="Edit ${esc(rowContext)}">Edit</a>`;

          return `<article class="transaction${isEditing ? ' is-editing' : ''}" id="entry-${esc(r.id)}">
            <div class="line">
              <div>
                <div class="entry-meta">
                  <time datetime="${esc(r.day)}">${esc(formattedDay)}</time>
                  <span class="kind-badge kind-${kind}">${kindLabel}</span>
                </div>
                <strong>${esc(r.category)}</strong>
              </div>
              <b class="amount">${formatSignedMoney(r.amount, c, nf)}</b>
            </div>
            ${controlsHtml}
          </article>`;
        })
        .join('')
    : '<p class="empty">Nothing on the tape yet. Add your first income or expense to get started.</p>';

  const content = `<div class="dashboard">
    <section class="receipt tape" aria-label="Activity and balance">
      <div class="tape-head">
        <small>01 / Activity</small>
        <small>${esc(c)}</small>
      </div>
      <div class="balance">
        <small>Current balance</small>
        <h1>${formatMoney(balance, c, nf)}</h1>
      </div>
      <div class="month">
        <small>${esc(monthLabel)}</small>
        <div>
          <span>Income ${formatMoney(monthIncome, c, nf)}</span>
          <span>Expenses ${formatMoney(monthExpense, c, nf)}</span>
        </div>
      </div>
      <a class="jump-add" href="#add-entry">Add transaction</a>
      <h2 class="tape-heading">Daily tape</h2>
      <div class="history">${historyHtml}</div>
    </section>
    <section class="entry" id="add-entry" aria-labelledby="add-entry-heading">
      <small>02 / New entry</small>
      <h2 id="add-entry-heading">Add a transaction</h2>
      ${entryForm({
        currency: c,
        prefix: 'add',
        values: isAddError ? formValues : null,
        error: isAddError ? error : '',
        fieldErrors: isAddError ? fieldErrors : {},
      })}
      <datalist id="categories">
        ${['Food', 'Transport', 'Salary', 'Allowance', 'Bonus'].map((s) => `<option value="${s}"></option>`).join('')}
      </datalist>
    </section>
  </div>`;

  return shell({
    title: 'Monee | Personal ledger',
    route: '/',
    hasAccount: true,
    flash,
    generalError,
    content,
  });
}

export function renderSettings(state, opts = {}) {
  const { error = '', fieldErrors = {}, formValues = null, flash = null } = opts;
  const { account, settings = { number_format: 'us', date_format: 'iso' }, balance } = state;
  const c = account.currency;
  const p = digits.get(c) ?? 2;
  const nf = settings.number_format;
  const df = settings.date_format;
  const todayIso = today();

  const isPrefsError = Boolean(error && formValues?.action === 'preferences');
  const isOpeningError = Boolean(error && formValues?.action === 'opening');
  const isRestoreError = Boolean(error && formValues?.action === 'restore');
  const generalError = error && !isPrefsError && !isOpeningError && !isRestoreError ? error : '';

  const numFmtVal = isPrefsError ? String(formValues?.number_format ?? nf) : nf;
  const dateFmtVal = isPrefsError ? String(formValues?.date_format ?? df) : df;
  const numFmtErr = isPrefsError ? (fieldErrors.number_format ?? '') : '';
  const dateFmtErr = isPrefsError ? (fieldErrors.date_format ?? '') : '';

  const openingVal = isOpeningError
    ? String(formValues?.amount ?? '')
    : formatSignedInputAmount(account.opening, c);
  const openingErr = isOpeningError ? (fieldErrors.amount ?? '') : '';
  const openingDescribedBy = openingErr
    ? 'settings-opening-error settings-opening-hint'
    : 'settings-opening-hint';

  const restoreFileErr = isRestoreError ? (fieldErrors.backup ?? '') : '';
  const restoreJsonErr = isRestoreError ? (fieldErrors.backup_json ?? '') : '';
  const restoreJsonVal = isRestoreError ? String(formValues?.backup_json ?? '') : '';

  const content = `<div class="receipt settings-page">
    <div class="settings-header">
      <small>03 / Preferences</small>
      <h1>Settings</h1>
      <p class="settings-summary">Current balance: <strong>${formatMoney(balance, c, nf)}</strong> &middot; Today: <time datetime="${esc(todayIso)}">${esc(formatDate(todayIso, df))}</time></p>
    </div>

    <section class="settings-section" aria-labelledby="prefs-heading">
      <h2 id="prefs-heading">Display preferences</h2>
      <p class="hint">Choose how amounts and dates are formatted across your ledger. Form inputs always accept canonical numbers and ISO calendar dates.</p>
      ${isPrefsError ? `<div class="alert" role="alert"><p>${esc(error)}</p></div>` : ''}
      <form method="post" action="/settings">
        <input type="hidden" name="action" value="preferences">
        <div class="field">
          <label for="settings-number-format">Number format</label>
          <select id="settings-number-format" name="number_format"${numFmtErr ? ' aria-invalid="true" aria-describedby="settings-number-format-error"' : ''}>
            ${Object.entries(NUMBER_FORMAT_LABELS)
              .map(
                ([value, label]) =>
                  `<option value="${value}"${value === numFmtVal ? ' selected' : ''}>${esc(label)}</option>`,
              )
              .join('')}
          </select>
          ${fieldErrorHtml('settings-number-format-error', numFmtErr)}
        </div>
        <div class="field">
          <label for="settings-date-format">Date format</label>
          <select id="settings-date-format" name="date_format"${dateFmtErr ? ' aria-invalid="true" aria-describedby="settings-date-format-error"' : ''}>
            ${Object.entries(DATE_FORMAT_LABELS)
              .map(
                ([value, label]) =>
                  `<option value="${value}"${value === dateFmtVal ? ' selected' : ''}>${esc(label)}</option>`,
              )
              .join('')}
          </select>
          ${fieldErrorHtml('settings-date-format-error', dateFmtErr)}
        </div>
        <button type="submit">Save preferences</button>
      </form>
    </section>

    <section class="settings-section" aria-labelledby="opening-heading">
      <h2 id="opening-heading">Starting balance</h2>
      <p class="hint">Changing your starting balance adjusts your overall current balance without altering any transactions or monthly income and expense totals.</p>
      ${isOpeningError ? `<div class="alert" role="alert"><p>${esc(error)}</p></div>` : ''}
      <form method="post" action="/settings">
        <input type="hidden" name="action" value="opening">
        <div class="field field-full">
          <label for="settings-opening">Starting balance (${esc(c)})</label>
          <input id="settings-opening" type="text" name="amount" inputmode="${p > 0 ? 'decimal' : 'numeric'}" autocomplete="off" value="${esc(openingVal)}"${openingErr ? ' aria-invalid="true"' : ''} aria-describedby="${openingDescribedBy}" required>
          ${fieldErrorHtml('settings-opening-error', openingErr)}
          <p class="hint" id="settings-opening-hint">Current starting balance: ${formatMoney(account.opening, c, nf)}. Enter a negative, zero, or positive amount in ${esc(c)}${p > 0 ? ' using a dot for decimals (no commas)' : ' (whole numbers only, no commas)'}.</p>
        </div>
        <button type="submit">Update starting balance</button>
      </form>
    </section>

    <section class="settings-section" aria-labelledby="currency-heading">
      <h2 id="currency-heading">Ledger currency</h2>
      <div class="locked-currency">
        <strong>${esc(c)}</strong>
        <span class="kind-badge">Locked</span>
      </div>
      <p class="hint">Currency is a fixed property of this ledger and cannot be switched in place. Relabeling existing amounts in a different currency would misrepresent past money.</p>
    </section>

    <section class="settings-section" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Data &amp; backup</h2>
      <p class="hint">Download a complete JSON backup of your account, settings, active transactions, and recurring rules, or export your transactions as a spreadsheet-safe CSV.</p>
      <div class="backup-actions">
        <a class="btn" href="/backup.json">Download full backup (JSON)</a>
        <a class="btn btn-secondary" href="/export.csv">Export transactions (CSV)</a>
      </div>

      <h3 class="subsection-heading">Restore from backup</h3>
      <p class="restore-warning"><strong>Warning:</strong> Restoring a backup replaces your entire current ledger, including currency, starting balance, display preferences, transactions, and recurring rules. Download a backup first if you want to keep your current data.</p>
      ${isRestoreError ? `<div class="alert" role="alert"><p>${esc(error)}</p></div>` : ''}

      <form class="restore-form" method="post" action="/settings" enctype="multipart/form-data">
        <input type="hidden" name="action" value="restore">
        <div class="field field-full">
          <label for="restore-file">Upload backup file (.json, max 1 MiB)</label>
          <input id="restore-file" type="file" name="backup" accept=".json,application/json"${restoreFileErr ? ' aria-invalid="true" aria-describedby="restore-file-error"' : ''}>
          ${fieldErrorHtml('restore-file-error', restoreFileErr)}
        </div>
        <button type="submit" class="btn-danger">Restore from file</button>
      </form>

      <form class="restore-form" method="post" action="/settings">
        <input type="hidden" name="action" value="restore">
        <div class="field field-full">
          <label for="restore-json">Or paste backup JSON</label>
          <textarea id="restore-json" name="backup_json" rows="6" spellcheck="false" placeholder="{&quot;format&quot;:&quot;monee-backup&quot;,&quot;version&quot;:1,...}"${restoreJsonErr ? ' aria-invalid="true" aria-describedby="restore-json-error"' : ''}>${esc(restoreJsonVal)}</textarea>
          ${fieldErrorHtml('restore-json-error', restoreJsonErr)}
        </div>
        <button type="submit" class="btn-danger">Restore pasted JSON</button>
      </form>
    </section>
  </div>`;

  return shell({
    title: 'Monee | Settings',
    route: '/settings',
    hasAccount: true,
    flash,
    generalError,
    content,
  });
}

export function renderPlaceholder({ route, heading, sectionLabel, description, state = null }) {
  const summaryHtml =
    state?.account
      ? `<p class="settings-summary">Current balance: <strong>${formatMoney(state.balance, state.account.currency, state.settings?.number_format ?? 'us')}</strong> &middot; Today: <time datetime="${esc(today())}">${esc(formatDate(today(), state.settings?.date_format ?? 'iso'))}</time></p>`
      : '';

  const content = `<section class="receipt page-card" aria-labelledby="page-heading">
    <small>${esc(sectionLabel)}</small>
    <h1 id="page-heading">${esc(heading)}</h1>
    ${summaryHtml}
    <p class="lead">${esc(description)}</p>
    <a class="btn" href="/">Back to ledger</a>
  </section>`;

  return shell({
    title: `Monee | ${heading}`,
    route,
    hasAccount: true,
    content,
  });
}
