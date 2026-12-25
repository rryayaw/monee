import test from 'node:test';
import assert from 'node:assert/strict';
import { tempLedger } from '../helpers.js';

function filled() {
  const t = tempLedger();
  const { ledger } = t;
  ledger.account.setup({ currency: 'USD', opening: '1500', openingDay: '2026-11-01' });
  const pets = ledger.categories.create({ kind: 'purchase', name: 'Pets' });
  ledger.entries.create({ kind: 'purchase', amount: '12', title: 'Kibble', categoryId: pets.id, day: '2026-11-20', time: '18:05', note: 'big bag' });
  ledger.entries.create({ kind: 'income', amount: '350', title: 'Logo', day: '2026-11-21' });
  const gone = ledger.entries.create({ kind: 'purchase', amount: '1', title: 'Gone', day: '2026-11-21' });
  ledger.entries.remove(gone.id);
  ledger.recurring.create({ kind: 'purchase', title: 'Rent', amount: '900', cadence: 'quarterly', nextDay: '2026-12-01', note: 'flat' });
  ledger.settings.update({ numberFormat: 'space', allowance: '1800', allowanceStartDay: 15, allowanceRollover: true, bigNumber: 'net_month' });
  ledger.settings.update({ homeMetrics: ['net_month', 'balance'], homeLayout: 'spotlight', homeFocus: 'balance' });
  ledger.rates.save([{ code: 'EUR', perUnit: '0.92' }]);
  ledger.rates.setShowConverted('EUR');
  return t;
}

test('a v2 backup round-trips everything except deleted entries', () => {
  const a = filled();
  const b = tempLedger();
  try {
    const backup = a.ledger.backup.export();
    assert.equal(backup.version, 2);
    assert.equal(backup.entries.length, 2, 'deleted entries are not exported');

    const result = b.ledger.backup.restore(JSON.stringify(backup));
    assert.deepEqual([result.version, result.entries, result.recurring], [2, 2, 1]);

    const again = b.ledger.backup.export();
    delete backup.exported_at;
    delete again.exported_at;
    assert.deepEqual(again, backup);
    assert.equal(b.ledger.summary.get({ day: '2026-11-28' }).balance, 150000 - 1200 + 35000);
    assert.equal(b.ledger.rates.get().showConverted, 'EUR');
    assert.equal(b.ledger.categories.list('purchase').at(-2).name, 'Pets');
    const home = b.ledger.settings.get();
    assert.deepEqual([home.homeMetrics, home.homeLayout, home.homeFocus], [['net_month', 'balance'], 'spotlight', 'balance']);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('a v1 backup restores with default categories and titles under Other', () => {
  const { ledger, cleanup } = tempLedger();
  try {
    const v1 = {
      format: 'monee-backup',
      version: 1,
      account: { currency: 'EUR', opening: 10000 },
      settings: { number_format: 'eu', date_format: 'dmy' },
      entries: [{ id: 3, day: '2026-11-02', category: 'Lunch', amount: -1250 }],
      recurring: [
        { id: 1, title: 'Gym', kind: 'expense', amount: 3500, cadence: 'monthly', anchor_day: 1, next_day: '2026-12-01', active: true },
      ],
    };
    assert.equal(ledger.backup.restore(JSON.stringify(v1)).version, 1);
    const [entry] = ledger.history.list({ start: '2026-11-01', end: '2026-11-30' }).entries;
    assert.equal(entry.title, 'Lunch');
    assert.equal(entry.categoryName, 'Other');
    assert.equal(ledger.recurring.list()[0].categoryName, 'Other');
    assert.equal(ledger.settings.get().numberFormat, 'eu');
    assert.equal(ledger.settings.get().bigNumber, 'balance');
    assert.equal(ledger.account.get().currency, 'EUR');
  } finally {
    cleanup();
  }
});

test('bad backups are refused and leave the ledger untouched', () => {
  const t = filled();
  try {
    const before = t.ledger.backup.export();
    const broken = JSON.parse(JSON.stringify(before));
    broken.entries[0].category_id = 9999;
    assert.throws(() => t.ledger.backup.restore(JSON.stringify(broken)), /wrong-kind category/);
    assert.throws(() => t.ledger.backup.restore('{not json'), /valid JSON/);
    assert.throws(() => t.ledger.backup.restore('{"format":"other"}'), /isn’t a monee backup/);
    assert.throws(
      () => t.ledger.backup.restore(JSON.stringify({ ...before, version: 3 })),
      /newer monee/,
    );
    const after = t.ledger.backup.export();
    delete before.exported_at;
    delete after.exported_at;
    assert.deepEqual(after, before);
  } finally {
    t.cleanup();
  }
});

test('CSV export can cover only some dates, a type, a category or a search', () => {
  const t = filled();
  try {
    const titles = (filters) => t.ledger.backup.exportCsv(filters).trim().split('\r\n').slice(1).map((l) => l.split(',')[3]);
    const all = { start: '2026-11-01', end: '2026-11-30' };
    assert.deepEqual(titles(all), ['Kibble', 'Logo']);
    assert.deepEqual(titles({ ...all, end: '2026-11-20' }), ['Kibble']);
    assert.deepEqual(titles({ ...all, type: 'income' }), ['Logo']);
    assert.deepEqual(titles({ ...all, q: 'big bag' }), ['Kibble']);
    assert.throws(() => titles({ start: 'soon', end: '2026-11-30' }), (err) => Boolean(err.fields.start));
    assert.throws(() => titles({ ...all, type: 'gifts' }), (err) => Boolean(err.fields.type));
  } finally {
    t.cleanup();
  }
});

test('CSV export has title, category and note columns, oldest first', () => {
  const t = filled();
  try {
    t.ledger.entries.create({ kind: 'purchase', amount: '3', title: '=HYPERLINK("x")', day: '2026-11-22' });
    const csv = t.ledger.backup.exportCsv();
    assert.equal(
      csv,
      [
        'date,time,type,title,category,amount,currency,note',
        '2026-11-20,18:05,purchase,Kibble,Pets,-12.00,USD,big bag',
        '2026-11-21,,income,Logo,Other,350.00,USD,',
        `2026-11-22,,purchase,"'=HYPERLINK(""x"")",Other,-3.00,USD,`,
        '',
      ].join('\r\n'),
    );
  } finally {
    t.cleanup();
  }
});

test('a backup made before Home layouts restores with the single big number', () => {
  const a = filled();
  const b = tempLedger();
  try {
    const backup = a.ledger.backup.export();
    for (const key of ['home_metrics', 'home_layout', 'home_focus']) delete backup.settings[key];
    b.ledger.backup.restore(JSON.stringify(backup));
    const s = b.ledger.settings.get();
    assert.deepEqual([s.homeMetrics, s.homeLayout, s.homeFocus], [['net_month'], 'single', null]);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('hiding Home numbers is kept in backups; older backups hide them', () => {
  const a = filled();
  const b = tempLedger();
  try {
    a.ledger.settings.update({ hideBalance: false });
    const backup = a.ledger.backup.export();
    assert.equal(backup.settings.hide_balance, false);
    b.ledger.backup.restore(JSON.stringify(backup));
    assert.equal(b.ledger.settings.get().hideBalance, false);

    delete backup.settings.hide_balance;
    b.ledger.backup.restore(JSON.stringify(backup));
    assert.equal(b.ledger.settings.get().hideBalance, true);

    backup.settings.hide_balance = 'yes';
    assert.throws(() => b.ledger.backup.restore(JSON.stringify(backup)), /true or false/);
    assert.equal(b.ledger.settings.get().hideBalance, true, 'a refused backup changes nothing');
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('backups keep bills out of the allowance; older backups count everything', () => {
  const a = filled();
  const b = tempLedger();
  try {
    const [rent] = a.ledger.recurring.list();
    a.ledger.recurring.update(rent.id, { ...rent, amount: String(rent.amount / 100), outsideAllowance: true });
    a.ledger.recurring.confirm(rent.id);
    const backup = a.ledger.backup.export();
    const flags = (data) => [data.recurring[0].outside_allowance, data.entries.map((e) => e.outside_allowance)];
    assert.deepEqual(flags(backup), [true, [false, false, true]]);
    b.ledger.backup.restore(JSON.stringify(backup));
    assert.deepEqual(flags(b.ledger.backup.export()), flags(backup));

    const old = structuredClone(backup);
    for (const x of [...old.entries, ...old.recurring]) delete x.outside_allowance;
    b.ledger.backup.restore(JSON.stringify(old));
    assert.deepEqual(flags(b.ledger.backup.export()), [false, [false, false, false]]);

    for (const list of ['entries', 'recurring']) {
      const bad = structuredClone(backup);
      bad[list][0].outside_allowance = 'yes';
      assert.throws(() => b.ledger.backup.restore(JSON.stringify(bad)), /outside_allowance must be true or false/);
    }
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('backups keep which entries were recurring; older backups work it out', () => {
  const a = filled();
  const b = tempLedger();
  try {
    const { entry, item } = a.ledger.recurring.confirm(a.ledger.recurring.list()[0].id);
    const backup = a.ledger.backup.export();
    const saved = backup.entries.find((e) => e.id === entry.id);
    assert.deepEqual([saved.recurring_id, saved.due_day], [item.id, '2026-12-01']);
    b.ledger.backup.restore(JSON.stringify(backup));
    assert.deepEqual(b.ledger.backup.export().entries, backup.entries);

    // Made before entries kept the link: matched by name, like an older ledger.
    const old = structuredClone(backup);
    for (const e of old.entries) {
      delete e.recurring_id;
      delete e.due_day;
    }
    b.ledger.backup.restore(JSON.stringify(old));
    assert.deepEqual(
      b.ledger.backup.export().entries.map((e) => [e.title, e.recurring_id]),
      [['Kibble', null], ['Logo', null], ['Rent', item.id]],
    );

    const broken = (patch) => {
      const copy = structuredClone(backup);
      Object.assign(copy.entries.at(-1), patch);
      return () => b.ledger.backup.restore(JSON.stringify(copy));
    };
    assert.throws(broken({ due_day: '2026-02-31' }), /invalid due date/);
    assert.throws(broken({ due_day: null }), /no due date/);
    assert.throws(broken({ recurring_id: 999 }), /missing recurring item/);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});
