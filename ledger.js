import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const digits = new Map([['USD',2],['EUR',2],['GBP',2],['IDR',0],['JPY',0]]);
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export class InputError extends Error {}
function invalid(message) { throw new InputError(message); }
function minor(text, currency) {
  const p = digits.get(currency);
  if (p === undefined) invalid('Choose a supported currency.');
  const match = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text ?? '');
  if (!match || (match[3]?.length ?? 0) > p) invalid('Enter a valid amount in the selected currency.');
  return Number(match[1] + match[2] + (match[3] ?? '').padEnd(p,'0'));
}
export function openLedger(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  const db = new DatabaseSync(join(dir,'ledger.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS account(id INTEGER PRIMARY KEY CHECK(id=1), currency TEXT NOT NULL, opening INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL)`);
  const account = () => db.prepare('SELECT * FROM account WHERE id=1').get();
  return {
    close: () => db.close(),
    state: () => ({account: account(), rows: db.prepare('SELECT * FROM entries ORDER BY day DESC,id DESC').all()}),
    save(form) {
      const f = Object.fromEntries(form), a = account();
      if (!a && f.action === 'setup') {
        db.prepare('INSERT INTO account VALUES(1,?,?)').run(f.currency,minor(f.amount,f.currency)); return;
      }
      if (!a || f.action !== 'entry') invalid('Refresh your ledger and try again.');
      let n = minor(f.amount,a.currency);
      if (n <= 0 || !['expense','income'].includes(f.kind)) invalid('Enter a positive transaction amount.');
      const stamp = new Date(`${f.day}T12:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.day) || isNaN(stamp) || stamp.toISOString().slice(0,10)!==f.day || f.day>today()) invalid('Choose a valid date no later than today.');
      const cat = f.category?.trim();
      if (!cat || cat.length>60) invalid('Enter a category of up to 60 characters.');
      if (f.kind==='expense') n=-n;
      if (!f.id) db.prepare('INSERT INTO entries(day,category,amount) VALUES(?,?,?)').run(f.day,cat,n);
      else if (!db.prepare('UPDATE entries SET day=?,category=?,amount=? WHERE id=?').run(f.day,cat,n,f.id).changes) invalid('Transaction not found.');
    }
  };
}
