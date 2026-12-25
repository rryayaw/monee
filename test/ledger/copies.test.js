import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempLedger } from '../helpers.js';

function setUp() {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '100', openingDay: '2026-01-01' });
  t.folder = join(t.dir, 'backups');
  t.log = (title, amount = '1') => t.ledger.entries.create({ kind: 'purchase', title, amount, day: '2026-01-02' });
  return t;
}

test('nothing is saved before setup', () => {
  const { dir, ledger, cleanup } = tempLedger();
  try {
    assert.equal(ledger.copies.save('2026-02-01'), true);
    assert.equal(existsSync(join(dir, 'backups')), false);
    assert.deepEqual(ledger.copies.status(), { days: [], failed: false });
  } finally {
    cleanup();
  }
});

test('one copy a day, the seven latest, readable by its owner only', () => {
  const { ledger, folder, log, cleanup } = setUp();
  try {
    mkdirSync(folder);
    writeFileSync(join(folder, 'my-own-file.json'), '{}');
    for (let d = 1; d <= 9; d++) {
      log(`Day ${d}`);
      assert.equal(ledger.copies.save(`2026-02-0${d}`), true);
      log(`Later on day ${d}`);
      ledger.copies.save(`2026-02-0${d}`); // the day's copy isn't replaced
    }
    const { days } = ledger.copies.status();
    assert.deepEqual([days.length, days[0], days.at(-1)], [7, '2026-02-09', '2026-02-03']);
    assert.ok(readdirSync(folder).includes('my-own-file.json'), 'other files are left alone');
    assert.equal(readdirSync(folder).length, 8, 'no half-written files');
    if (process.platform !== 'win32') assert.equal(statSync(join(folder, 'monee-backup-2026-02-09.json')).mode & 0o777, 0o600);
  } finally {
    cleanup();
  }
});

test('a quiet day moves the last copy on instead of pushing out an older one', () => {
  const { ledger, log, cleanup } = setUp();
  try {
    ledger.copies.save('2026-02-01');
    log('Coffee');
    ledger.copies.save('2026-02-02');
    ledger.copies.save('2026-02-03');
    ledger.copies.save('2026-02-04');
    assert.deepEqual(ledger.copies.status().days, ['2026-02-04', '2026-02-01']);
  } finally {
    cleanup();
  }
});

test('a copy can be restored, and a missing or damaged one changes nothing', () => {
  const { ledger, folder, log, cleanup } = setUp();
  try {
    log('Coffee', '4');
    ledger.copies.save('2026-02-01');
    log('Mistake', '50');
    assert.equal(ledger.summary.get().balance, 4600);

    for (const day of ['2026-02-02', '../ledger', undefined]) {
      assert.throws(() => ledger.copies.restore(day), (err) => /no longer exists/.test(err.fields.backup));
    }
    writeFileSync(join(folder, 'monee-backup-2026-01-31.json'), '{"format":');
    assert.throws(() => ledger.copies.restore('2026-01-31'), (err) => Boolean(err.fields.backup));
    assert.equal(ledger.summary.get().balance, 4600);

    assert.equal(ledger.copies.restore('2026-02-01').entries, 1);
    assert.equal(ledger.summary.get().balance, 9600);
  } finally {
    cleanup();
  }
});

test('a copy that can’t be saved is reported, not thrown, and clear removes them all', () => {
  const { ledger, folder, cleanup } = setUp();
  try {
    writeFileSync(folder, 'a file where the folder should be');
    assert.equal(ledger.copies.save('2026-02-01'), false);
    assert.equal(ledger.copies.status().failed, true);
  } finally {
    cleanup();
  }
  const t = setUp();
  try {
    t.ledger.copies.save('2026-02-01');
    t.ledger.copies.clear();
    assert.deepEqual(readdirSync(t.folder), []);
    assert.deepEqual(t.ledger.copies.status(), { days: [], failed: false });
  } finally {
    t.cleanup();
  }
});
