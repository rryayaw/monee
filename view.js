import {readFileSync} from 'node:fs';
import {digits,today} from './ledger.js';
const css=readFileSync(new URL('./style.css',import.meta.url),'utf8');
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const logo = '/assets/logo.png';
function form(currency,row={}) {
  const p=digits.get(currency), step=p?'0.01':'1';
  return `<form method="post"><input type="hidden" name="action" value="entry">${row.id?`<input type="hidden" name="id" value="${row.id}">`:''}
    <label>Type<select name="kind"><option value="expense">Expense</option><option value="income" ${row.amount>0?'selected':''}>Income</option></select></label>
    <label>Amount (${currency})<input type="number" name="amount" inputmode="decimal" min="${step}" step="${step}" value="${row.id?(Math.abs(row.amount)/10**p).toFixed(p):''}" required></label>
    <label>Category<input name="category" maxlength="60" list="categories" placeholder="e.g. Lunch" value="${esc(row.category??'')}" required></label>
    <label>Date<input type="date" name="day" value="${row.day??today()}" max="${today()}" required></label><button>${row.id?'Save changes':'Add transaction'}</button></form>`;
}
export function render({account,rows},error='') {
  let body;
  if (!account) body=`<section class="receipt setup"><small>01 / Getting started</small><h1>Open your ledger.</h1><p>Choose your currency and enter what you have today. Zero is fine.</p><form method="post"><input type="hidden" name="action" value="setup"><label>Currency<select name="currency">${[...digits.keys()].map(c=>`<option>${c}</option>`).join('')}</select></label><label>Starting balance<input type="number" name="amount" step="any" value="0" required></label><button>Create ledger</button></form></section>`;
  else {
    const c=account.currency,p=digits.get(c), month=today().slice(0,7);
    const fmt=n=>`${n<0?'-':''}${c} ${(Math.abs(n)/10**p).toLocaleString('en-US',{minimumFractionDigits:p,maximumFractionDigits:p})}`;
    let balance=account.opening,income=0,expense=0;
    for(const r of rows){balance+=r.amount;if(r.day.startsWith(month)){if(r.amount>0)income+=r.amount;else expense-=r.amount;}}
    body=`<div class="dashboard">
    <section class="receipt tape" aria-label="Activity and balance">
      <div class="tape-head"><div><small>01 / Activity</small><h2>Daily tape</h2></div><small>${c}</small></div>
      <div class="balance"><small>Current balance</small><h1>${fmt(balance)}</h1></div>
      <div class="month"><small>${new Date().toLocaleDateString('en-US',{month:'long',year:'numeric'})}</small><div><span>Income ${fmt(income)}</span><span>Expenses ${fmt(expense)}</span></div></div>
      <div class="history">${rows.map(r=>`<article class="transaction"><div class="line"><div><time datetime="${r.day}">${r.day}</time><strong>${esc(r.category)}</strong></div><b class="amount">${r.amount>0?'+':''}${fmt(r.amount)}</b></div><details><summary>Edit transaction</summary>${form(c,r)}</details></article>`).join('') || '<p class="empty">Nothing on the tape yet. Add your first income or expense to get started.</p>'}</div>
    </section>
    <section class="entry"><small>02 / New entry</small><h2>Add a transaction</h2>${form(c)}<datalist id="categories">${['Food','Transport','Salary','Allowance','Bonus'].map(s=>`<option>${s}</option>`).join('')}</datalist></section></div>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Monee | Personal ledger</title><link rel="icon" type="image/png" href="${logo}"><style>${css}</style></head><body><main><header><strong><img src="${logo}" alt="" width="30" height="30">MONEE</strong><small>Personal ledger / local</small></header>${error?`<p role="alert">${esc(error)}</p>`:''}${body}<footer><small>Stored on this device</small></footer></main></body></html>`;
}
