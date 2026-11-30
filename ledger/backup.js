import { failFields, isPlainObject } from './errors.js';
import { digits } from './money.js';
import { CADENCES, isValidDay } from './dates.js';
import { NUMBER_FORMATS, DATE_FORMATS } from './settings.js';

const MAX_BACKUP_ENTRIES = 50000;
const MAX_BACKUP_RECURRING = 1000;
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvSafeTextCell(value) {
  let text = String(value ?? '');
  if (CSV_FORMULA_PREFIX.test(text) || CSV_FORMULA_PREFIX.test(text.trimStart())) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function validateBackupPayload(rawJson, fieldKey = 'backup') {
  const fail = (message) => failFields({ [fieldKey]: message });

  if (typeof rawJson !== 'string') {
    fail('Provide a JSON backup to restore.');
  }
  const cleaned = rawJson.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    fail('Provide a JSON backup to restore.');
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    fail('Backup must be valid JSON.');
  }

  if (!isPlainObject(parsed)) {
    fail('Backup root must be a JSON object.');
  }
  if (parsed.format !== 'monee-backup') {
    fail('Unsupported backup format. Expected "monee-backup".');
  }
  if (parsed.version !== 1) {
    fail('Unsupported backup version. Only version 1 is supported.');
  }

  if (!isPlainObject(parsed.account)) {
    fail('Backup is missing a valid account object.');
  }
  const { currency, opening } = parsed.account;
  if (typeof currency !== 'string' || !digits.has(currency)) {
    fail('Backup contains an unsupported currency.');
  }
  if (typeof opening !== 'number' || !Number.isSafeInteger(opening)) {
    fail('Backup opening balance must be a safe integer.');
  }

  if (!isPlainObject(parsed.settings)) {
    fail('Backup is missing a valid settings object.');
  }
  const { number_format, date_format } = parsed.settings;
  if (typeof number_format !== 'string' || !NUMBER_FORMATS.has(number_format)) {
    fail('Backup contains an invalid number_format setting.');
  }
  if (typeof date_format !== 'string' || !DATE_FORMATS.has(date_format)) {
    fail('Backup contains an invalid date_format setting.');
  }

  if (!Array.isArray(parsed.entries)) {
    fail('Backup entries must be an array.');
  }
  if (parsed.entries.length > MAX_BACKUP_ENTRIES) {
    fail(`Backup exceeds the maximum of ${MAX_BACKUP_ENTRIES} transactions.`);
  }

  const usedEntryIds = new Set();
  let maxEntryId = 0;
  for (let i = 0; i < parsed.entries.length; i++) {
    const item = parsed.entries[i];
    if (!isPlainObject(item)) {
      fail(`Entry #${i + 1} must be an object.`);
    }
    if (item.id !== undefined) {
      if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0) {
        fail(`Entry #${i + 1} has an invalid id.`);
      }
      if (usedEntryIds.has(item.id)) {
        fail(`Entry #${i + 1} has a duplicate id (${item.id}).`);
      }
      usedEntryIds.add(item.id);
      if (item.id > maxEntryId) maxEntryId = item.id;
    }
  }

  let nextEntryId = maxEntryId + 1;
  let runningBalance = opening;
  let totalIncome = 0;
  let totalExpense = 0;
  const validatedEntries = [];

  for (let i = 0; i < parsed.entries.length; i++) {
    const item = parsed.entries[i];
    if (!isValidDay(item.day)) {
      fail(`Entry #${i + 1} has an invalid calendar date.`);
    }
    if (typeof item.category !== 'string') {
      fail(`Entry #${i + 1} has an invalid category.`);
    }
    const category = item.category.trim();
    if (category.length < 1 || category.length > 60) {
      fail(`Entry #${i + 1} category must be between 1 and 60 characters.`);
    }
    if (typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount === 0) {
      fail(`Entry #${i + 1} amount must be a non-zero safe integer.`);
    }

    runningBalance += item.amount;
    if (item.amount > 0) totalIncome += item.amount;
    else totalExpense -= item.amount;
    if (
      !Number.isSafeInteger(runningBalance) ||
      !Number.isSafeInteger(totalIncome) ||
      !Number.isSafeInteger(totalExpense)
    ) {
      fail('Backup totals exceed safe integer range.');
    }

    const id = item.id !== undefined ? item.id : nextEntryId++;
    if (!Number.isSafeInteger(id) || id <= 0) {
      fail(`Entry #${i + 1} id is out of range.`);
    }
    validatedEntries.push({ id, day: item.day, category, amount: item.amount });
  }

  if (!Array.isArray(parsed.recurring)) {
    fail('Backup recurring rules must be an array.');
  }
  if (parsed.recurring.length > MAX_BACKUP_RECURRING) {
    fail(`Backup exceeds the maximum of ${MAX_BACKUP_RECURRING} recurring rules.`);
  }

  const usedRecurringIds = new Set();
  let maxRecurringId = 0;
  for (let i = 0; i < parsed.recurring.length; i++) {
    const item = parsed.recurring[i];
    if (!isPlainObject(item)) {
      fail(`Recurring rule #${i + 1} must be an object.`);
    }
    if (item.id !== undefined) {
      if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0) {
        fail(`Recurring rule #${i + 1} has an invalid id.`);
      }
      if (usedRecurringIds.has(item.id)) {
        fail(`Recurring rule #${i + 1} has a duplicate id (${item.id}).`);
      }
      usedRecurringIds.add(item.id);
      if (item.id > maxRecurringId) maxRecurringId = item.id;
    }
  }

  let nextRecurringId = maxRecurringId + 1;
  const validatedRecurring = [];
  for (let i = 0; i < parsed.recurring.length; i++) {
    const item = parsed.recurring[i];
    if (typeof item.title !== 'string') {
      fail(`Recurring rule #${i + 1} has an invalid title.`);
    }
    const title = item.title.trim();
    if (title.length < 1 || title.length > 60) {
      fail(`Recurring rule #${i + 1} title must be between 1 and 60 characters.`);
    }
    if (item.kind !== 'income' && item.kind !== 'expense') {
      fail(`Recurring rule #${i + 1} kind must be "income" or "expense".`);
    }
    if (typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount <= 0) {
      fail(`Recurring rule #${i + 1} amount must be a positive safe integer.`);
    }
    if (typeof item.cadence !== 'string' || !CADENCES.has(item.cadence)) {
      fail(`Recurring rule #${i + 1} has an invalid cadence.`);
    }
    if (
      typeof item.anchor_day !== 'number' ||
      !Number.isInteger(item.anchor_day) ||
      item.anchor_day < 1 ||
      item.anchor_day > 31
    ) {
      fail(`Recurring rule #${i + 1} anchor_day must be an integer from 1 to 31.`);
    }
    if (!isValidDay(item.next_day)) {
      fail(`Recurring rule #${i + 1} has an invalid next_day calendar date.`);
    }
    if (typeof item.active !== 'boolean') {
      fail(`Recurring rule #${i + 1} active must be a boolean.`);
    }
    const id = item.id !== undefined ? item.id : nextRecurringId++;
    if (!Number.isSafeInteger(id) || id <= 0) {
      fail(`Recurring rule #${i + 1} id is out of range.`);
    }
    validatedRecurring.push({
      id,
      title,
      kind: item.kind,
      amount: item.amount,
      cadence: item.cadence,
      anchor_day: item.anchor_day,
      next_day: item.next_day,
      active: item.active,
    });
  }

  return {
    account: { currency, opening },
    settings: { number_format, date_format },
    entries: validatedEntries,
    recurring: validatedRecurring,
  };
}
