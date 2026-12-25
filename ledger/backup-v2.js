import { failFields, isPlainObject } from './errors.js';
import { digits, formatMajorDecimal } from './money.js';
import { CADENCES, isValidDay, today } from './dates.js';
import { NUMBER_FORMATS, DATE_FORMATS, BIG_NUMBERS, HOME_LAYOUTS, parseHomeMetrics } from './settings.js';
import { DEFAULT_CATEGORIES, linkRecurringEntries, seedCategories } from './schema.js';
import { currency } from './currencies.js';
import { normalizeRate } from './rates.js';
import { csvSafeTextCell, validateBackupPayload } from './backup.js';

export const BACKUP_VERSION = 2;
const MAX_ENTRIES = 200000;
const MAX_RECURRING = 1000;
const MAX_CATEGORIES = 200;
const MAX_RATES = 20;

const isSafe = (n) => typeof n === 'number' && Number.isSafeInteger(n);
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const optString = (v, max) => v === null || v === undefined || (typeof v === 'string' && v.length <= max);
const optBoolean = (v) => v === null || v === undefined || typeof v === 'boolean';

// Turns a validated v1 backup into the v2 shape: default categories, and each
// entry's text kept as its title under Other.
function upgradeV1(v1) {
  const categories = [];
  let id = 1;
  for (const [kind, names] of Object.entries(DEFAULT_CATEGORIES)) {
    names.forEach((name, i) => categories.push({ id: id++, kind, name, position: i + 1, is_other: false }));
    categories.push({ id: id++, kind, name: 'Other', position: names.length + 1, is_other: true });
  }
  const other = (kind) => categories.find((c) => c.kind === kind && c.is_other).id;
  return {
    account: { ...v1.account, opening_day: null },
    settings: {
      ...v1.settings,
      big_number: 'balance',
      allowance: null,
      allowance_start_day: 1,
      allowance_rollover: false,
      start_expanded: false,
      hide_balance: true,
    },
    categories,
    entries: v1.entries.map((e) => ({
      id: e.id,
      day: e.day,
      time: null,
      amount: e.amount,
      title: e.category,
      category_id: other(e.amount > 0 ? 'income' : 'purchase'),
      note: null,
      created_at: null,
    })),
    recurring: v1.recurring.map((r) => ({
      ...r,
      category_id: other(r.kind === 'income' ? 'income' : 'purchase'),
      note: null,
    })),
    rates: { updated_at: null, show_converted: null, list: [] },
  };
}

function validateV2(p) {
  const fail = (message) => failFields({ backup: message });
  const list = (value, name, max) => {
    if (!Array.isArray(value)) fail(`Backup ${name} must be a list.`);
    if (value.length > max) fail(`Backup has more than ${max} ${name}.`);
    return value;
  };
  const uniqueIds = (items, name) => {
    const ids = new Set();
    items.forEach((item, i) => {
      if (!isPlainObject(item)) fail(`${name} #${i + 1} must be an object.`);
      if (!isSafe(item.id) || item.id <= 0 || ids.has(item.id)) fail(`${name} #${i + 1} has a bad or repeated id.`);
      ids.add(item.id);
    });
  };

  const a = p.account;
  if (!isPlainObject(a)) fail('Backup is missing the account.');
  if (!digits.has(a.currency)) fail('Backup has an unsupported currency.');
  if (!isSafe(a.opening)) fail('Backup starting balance is not a whole number of minor units.');
  if (a.opening_day !== null && !isValidDay(a.opening_day)) fail('Backup starting date is not a valid date.');

  const s = p.settings;
  if (!isPlainObject(s)) fail('Backup is missing the settings.');
  if (!NUMBER_FORMATS.has(s.number_format)) fail('Backup has an unknown number format.');
  if (!DATE_FORMATS.has(s.date_format)) fail('Backup has an unknown date format.');
  if (!BIG_NUMBERS.has(s.big_number)) fail('Backup has an unknown big number choice.');
  // Home layout settings came later; backups without them get the defaults.
  if (s.home_metrics != null && parseHomeMetrics(s.home_metrics).error) fail('Backup has an unknown list of Home numbers.');
  if (s.home_layout != null && !HOME_LAYOUTS.has(s.home_layout)) fail('Backup has an unknown Home layout.');
  if (s.home_focus != null && !BIG_NUMBERS.has(s.home_focus)) fail('Backup has an unknown Home swipe position.');
  if (s.allowance !== null && (!isSafe(s.allowance) || s.allowance <= 0)) fail('Backup allowance is invalid.');
  if (!Number.isInteger(s.allowance_start_day) || s.allowance_start_day < 1 || s.allowance_start_day > 28) {
    fail('Backup allowance start day must be 1 to 28.');
  }
  if (typeof s.allowance_rollover !== 'boolean' || typeof s.start_expanded !== 'boolean') {
    fail('Backup on/off settings must be true or false.');
  }
  // Hiding Home's numbers came later; backups without it hide them, like a new ledger.
  if (s.hide_balance != null && typeof s.hide_balance !== 'boolean') fail('Backup on/off settings must be true or false.');

  const categories = list(p.categories, 'categories', MAX_CATEGORIES);
  uniqueIds(categories, 'Category');
  const kinds = new Map();
  for (const [i, c] of categories.entries()) {
    if (c.kind !== 'purchase' && c.kind !== 'income') fail(`Category #${i + 1} has an unknown kind.`);
    if (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 30) fail(`Category #${i + 1} needs a name of up to 30 characters.`);
    if (!Number.isInteger(c.position)) fail(`Category #${i + 1} has a bad position.`);
    if (typeof c.is_other !== 'boolean') fail(`Category #${i + 1} is_other must be true or false.`);
    kinds.set(c.id, c.kind);
  }
  for (const kind of ['purchase', 'income']) {
    if (categories.filter((c) => c.kind === kind && c.is_other).length !== 1) {
      fail(`Backup needs exactly one Other category for ${kind}.`);
    }
  }

  const entries = list(p.entries, 'entries', MAX_ENTRIES);
  uniqueIds(entries, 'Entry');
  let total = a.opening;
  for (const [i, e] of entries.entries()) {
    const n = `Entry #${i + 1}`;
    if (!isValidDay(e.day)) fail(`${n} has an invalid date.`);
    if (e.time !== null && !isTime(e.time)) fail(`${n} has an invalid time.`);
    if (!isSafe(e.amount) || e.amount === 0) fail(`${n} amount must be a non-zero whole number.`);
    if (typeof e.title !== 'string' || !e.title.trim() || e.title.length > 60) fail(`${n} needs a title of up to 60 characters.`);
    const kind = e.amount > 0 ? 'income' : 'purchase';
    if (kinds.get(e.category_id) !== kind) fail(`${n} points at a missing or wrong-kind category.`);
    if (!optString(e.note, 200)) fail(`${n} note is too long.`);
    if (!optString(e.created_at, 40)) fail(`${n} has a bad created_at.`);
    if (!optBoolean(e.outside_allowance)) fail(`${n} outside_allowance must be true or false.`);
    total += e.amount;
    if (!Number.isSafeInteger(total)) fail('Backup totals are out of range.');
  }

  const recurring = list(p.recurring, 'recurring items', MAX_RECURRING);
  uniqueIds(recurring, 'Recurring item');
  for (const [i, r] of recurring.entries()) {
    const n = `Recurring item #${i + 1}`;
    if (typeof r.title !== 'string' || !r.title.trim() || r.title.length > 60) fail(`${n} needs a title of up to 60 characters.`);
    if (r.kind !== 'income' && r.kind !== 'expense') fail(`${n} has an unknown kind.`);
    if (!isSafe(r.amount) || r.amount <= 0) fail(`${n} amount must be above zero.`);
    if (!CADENCES.has(r.cadence)) fail(`${n} has an unknown cadence.`);
    if (!Number.isInteger(r.anchor_day) || r.anchor_day < 1 || r.anchor_day > 31) fail(`${n} has a bad anchor day.`);
    if (!isValidDay(r.next_day)) fail(`${n} has an invalid due date.`);
    if (typeof r.active !== 'boolean') fail(`${n} active must be true or false.`);
    const kind = r.kind === 'income' ? 'income' : 'purchase';
    if (kinds.get(r.category_id) !== kind) fail(`${n} points at a missing or wrong-kind category.`);
    if (!optString(r.note, 200)) fail(`${n} note is too long.`);
    if (!optBoolean(r.outside_allowance)) fail(`${n} outside_allowance must be true or false.`);
  }

  // Links to recurring items came later; restore() works them out for backups without them.
  const items = new Set(recurring.map((r) => r.id));
  for (const [i, e] of entries.entries()) {
    const n = `Entry #${i + 1}`;
    if (e.due_day != null && !isValidDay(e.due_day)) fail(`${n} has an invalid due date.`);
    if (e.recurring_id == null) continue;
    if (e.due_day == null) fail(`${n} has a recurring item but no due date.`);
    if (!items.has(e.recurring_id)) fail(`${n} points at a missing recurring item.`);
  }

  const rates = p.rates;
  if (!isPlainObject(rates)) fail('Backup is missing the rates.');
  if (rates.updated_at !== null && !isValidDay(rates.updated_at)) fail('Backup rates date is invalid.');
  const rateList = list(rates.list, 'rates', MAX_RATES);
  const codes = new Set();
  for (const [i, r] of rateList.entries()) {
    if (!isPlainObject(r) || !currency(r.code) || r.code === a.currency || codes.has(r.code)) {
      fail(`Rate #${i + 1} has a bad or repeated currency.`);
    }
    if (normalizeRate(r.per_unit) !== r.per_unit) fail(`Rate #${i + 1} is not a valid rate.`);
    codes.add(r.code);
  }
  if (rates.show_converted !== null && !codes.has(rates.show_converted)) {
    fail('Backup shows a converted currency it has no rate for.');
  }

  return { account: a, settings: s, categories, entries, recurring, rates };
}

export function makeBackup(db, { history }) {
  const bool = (v) => v === 1;

  return {
    // The whole ledger as a v2 backup object (deleted entries are left out).
    export() {
      const a = db.prepare('SELECT currency, opening, opening_day FROM account WHERE id = 1').get();
      if (!a) return null;
      const s = db.prepare('SELECT * FROM settings WHERE id = 1').get();
      return {
        format: 'monee-backup',
        version: BACKUP_VERSION,
        exported_at: new Date().toISOString(),
        account: { currency: a.currency, opening: a.opening, opening_day: a.opening_day ?? null },
        settings: {
          number_format: s.number_format,
          date_format: s.date_format,
          big_number: s.big_number,
          allowance: s.allowance ?? null,
          allowance_start_day: s.allowance_start_day,
          allowance_rollover: bool(s.allowance_rollover),
          start_expanded: bool(s.start_expanded),
          home_metrics: s.home_metrics ? s.home_metrics.split(',') : null,
          home_layout: s.home_layout ?? 'single',
          home_focus: s.home_focus ?? null,
          hide_balance: bool(s.hide_balance),
        },
        categories: db
          .prepare('SELECT id, kind, name, position, is_other FROM categories ORDER BY id')
          .all()
          .map((c) => ({ ...c, is_other: bool(c.is_other) })),
        entries: db
          .prepare(
            `SELECT id, day, time, amount, title, category_id, note, created_at, recurring_id, due_day, outside_allowance
               FROM entries WHERE deleted_at IS NULL ORDER BY id`,
          )
          .all()
          .map((e) => ({ ...e, outside_allowance: bool(e.outside_allowance) })),
        recurring: db
          .prepare(
            `SELECT id, title, kind, amount, cadence, anchor_day, next_day, active, category_id, note, outside_allowance
               FROM recurring ORDER BY id`,
          )
          .all()
          .map((r) => ({ ...r, active: bool(r.active), outside_allowance: bool(r.outside_allowance) })),
        rates: {
          updated_at: s.rates_updated_at ?? null,
          show_converted: s.show_converted ?? null,
          list: db
            .prepare('SELECT code, per_unit FROM rates ORDER BY position')
            .all()
            .map((r) => ({ ...r })),
        },
      };
    },

    // Deletes everything, as if monee had just been installed. Categories go
    // back to the defaults. This can't be undone.
    wipe() {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const t of ['entries', 'recurring', 'rates', 'categories', 'settings', 'account']) {
          db.exec(`DELETE FROM ${t}`);
        }
        db.exec('DELETE FROM logos; DELETE FROM logo_access');
        seedCategories(db);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // Every entry as CSV for spreadsheets, oldest first. Text cells are
    // escaped so a title like "=SUM(A1)" can't run as a formula.
    // Every entry, or only those matching History's dates and filters.
    exportCsv(filters) {
      const a = db.prepare('SELECT currency FROM account WHERE id = 1').get();
      if (!a) return null;
      const rows = history.rows(filters);
      const lines = ['date,time,type,title,category,amount,currency,note'];
      for (const r of rows) {
        lines.push(
          [
            r.day,
            r.time ?? '',
            r.amount > 0 ? 'income' : 'purchase',
            csvSafeTextCell(r.title),
            csvSafeTextCell(r.category ?? ''),
            formatMajorDecimal(r.amount, a.currency),
            a.currency,
            csvSafeTextCell(r.note ?? ''),
          ].join(','),
        );
      }
      return `${lines.join('\r\n')}\r\n`;
    },

    // Replaces the whole ledger with a v1 or v2 backup, all or nothing.
    restore(rawJson) {
      if (typeof rawJson !== 'string' || !rawJson.trim()) failFields({ backup: 'Choose a backup file.' });
      let parsed;
      try {
        parsed = JSON.parse(rawJson.replace(/^﻿/, ''));
      } catch {
        failFields({ backup: 'That file isn’t a monee backup (it isn’t valid JSON).' });
      }
      if (!isPlainObject(parsed) || parsed.format !== 'monee-backup') {
        failFields({ backup: 'That file isn’t a monee backup.' });
      }
      let data;
      if (parsed.version === 1) data = upgradeV1(validateBackupPayload(rawJson, 'backup'));
      else if (parsed.version === BACKUP_VERSION) data = validateV2(parsed);
      else failFields({ backup: 'This backup is from a newer monee. Update monee to restore it.' });

      db.exec('BEGIN IMMEDIATE');
      try {
        for (const t of ['entries', 'recurring', 'rates', 'categories', 'settings', 'account']) {
          db.exec(`DELETE FROM ${t}`);
        }
        const { account: a, settings: s } = data;
        db.prepare('INSERT INTO account (id, currency, opening, opening_day) VALUES (1, ?, ?, ?)').run(
          a.currency,
          a.opening,
          a.opening_day ?? null,
        );
        db.prepare(
          `INSERT INTO settings (id, number_format, date_format, big_number, allowance, allowance_start_day,
                                 allowance_rollover, start_expanded, rates_updated_at, show_converted,
                                 home_metrics, home_layout, home_focus, hide_balance)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          s.number_format,
          s.date_format,
          s.big_number,
          s.allowance,
          s.allowance_start_day,
          s.allowance_rollover ? 1 : 0,
          s.start_expanded ? 1 : 0,
          data.rates.updated_at,
          data.rates.show_converted,
          s.home_metrics ? parseHomeMetrics(s.home_metrics).value : null,
          s.home_layout ?? 'single',
          s.home_focus ?? null,
          s.hide_balance === false ? 0 : 1,
        );
        const insCat = db.prepare('INSERT INTO categories (id, kind, name, position, is_other) VALUES (?, ?, ?, ?, ?)');
        for (const c of data.categories) insCat.run(c.id, c.kind, c.name.trim(), c.position, c.is_other ? 1 : 0);
        const insEntry = db.prepare(
          `INSERT INTO entries (id, day, time, amount, title, category, category_id, note, created_at, recurring_id, due_day, outside_allowance)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const e of data.entries) {
          insEntry.run(e.id, e.day, e.time, e.amount, e.title, e.title, e.category_id, e.note ?? null, e.created_at ?? null, e.recurring_id ?? null, e.due_day ?? null, e.outside_allowance ? 1 : 0);
        }
        const insRec = db.prepare(
          `INSERT INTO recurring (id, title, kind, amount, cadence, anchor_day, next_day, active, category_id, note, outside_allowance)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const r of data.recurring) {
          insRec.run(r.id, r.title, r.kind, r.amount, r.cadence, r.anchor_day, r.next_day, r.active ? 1 : 0, r.category_id, r.note ?? null, r.outside_allowance ? 1 : 0);
        }
        if (!data.entries.some((e) => 'due_day' in e)) linkRecurringEntries(db);
        const insRate = db.prepare('INSERT INTO rates (code, per_unit, position) VALUES (?, ?, ?)');
        data.rates.list.forEach((r, i) => insRate.run(r.code, r.per_unit, i + 1));
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return {
        version: parsed.version,
        entries: data.entries.length,
        recurring: data.recurring.length,
        restoredAt: today(),
      };
    },
  };
}
