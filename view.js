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

export function formatAbsMoney(minorUnits, currency) {
  const p = digits.get(currency) ?? 2;
  const formatted = (Math.abs(minorUnits) / 10 ** p).toLocaleString('en-US', {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  });
  return `${currency} ${formatted}`;
}

export function formatMoney(minorUnits, currency) {
  const sign = minorUnits < 0 ? '-' : '';
  return `${sign}${formatAbsMoney(minorUnits, currency)}`;
}

export function formatSignedMoney(minorUnits, currency) {
  if (minorUnits > 0) return `+${formatAbsMoney(minorUnits, currency)}`;
  if (minorUnits < 0) return `-${formatAbsMoney(minorUnits, currency)}`;
  return formatAbsMoney(0, currency);
}

function formatInputAmount(minorUnits, currency) {
  const p = digits.get(currency) ?? 2;
  return (Math.abs(minorUnits) / 10 ** p).toFixed(p);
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

export function render(state, opts = {}) {
  const { error = '', fieldErrors = {}, formValues = null, flash = null, editId = null } =
    typeof opts === 'string' ? { error: opts } : opts;
  const { account, rows, balance, monthIncome, monthExpense } = state;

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
          const rowContext = `${r.category} on ${r.day}, ${kind} ${formatAbsMoney(r.amount, c)}`;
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
                  <time datetime="${esc(r.day)}">${esc(r.day)}</time>
                  <span class="kind-badge kind-${kind}">${kindLabel}</span>
                </div>
                <strong>${esc(r.category)}</strong>
              </div>
              <b class="amount">${formatSignedMoney(r.amount, c)}</b>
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
        <h1>${formatMoney(balance, c)}</h1>
      </div>
      <div class="month">
        <small>${esc(monthLabel)}</small>
        <div>
          <span>Income ${formatMoney(monthIncome, c)}</span>
          <span>Expenses ${formatMoney(monthExpense, c)}</span>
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

export function renderPlaceholder({ route, heading, sectionLabel, description }) {
  const content = `<section class="receipt page-card" aria-labelledby="page-heading">
    <small>${esc(sectionLabel)}</small>
    <h1 id="page-heading">${esc(heading)}</h1>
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
