import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../../ledger.js';
import { checkNewPassword, verifyHash } from '../../ledger/lock.js';
import { InputError } from '../../ledger/errors.js';
import { tempLedger, tempDir } from '../helpers.js';

test('a new ledger has no app password', () => {
  const t = tempLedger();
  try {
    assert.deepEqual(t.ledger.lock.status(), { enabled: false, idleMinutes: 15 });
  } finally {
    t.cleanup();
  }
});

test('the password is stored as a salted scrypt hash and checked', async () => {
  const t = tempLedger();
  try {
    await t.ledger.lock.setPassword('correct horse battery', { idleMinutes: 5 });
    assert.deepEqual(t.ledger.lock.status(), { enabled: true, idleMinutes: 5 });
    assert.equal(await t.ledger.lock.verify('correct horse battery'), true);
    assert.equal(await t.ledger.lock.verify('correct horse batter'), false);
    assert.equal(await t.ledger.lock.verify(''), false);
    assert.equal(await t.ledger.lock.verify(42), false);

    const db = new DatabaseSync(join(t.dir, 'ledger.db'), { readOnly: true });
    const { password_hash: stored } = db.prepare('SELECT password_hash FROM app_lock').get();
    db.close();
    assert.match(stored, /^scrypt\$65536\$8\$2\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}$/);
    assert.ok(!stored.includes('correct horse'));

    // the same password twice gets a different salt
    await t.ledger.lock.setPassword('correct horse battery');
    assert.equal(t.ledger.lock.status().idleMinutes, 5, 'idle time kept');
    const db2 = new DatabaseSync(join(t.dir, 'ledger.db'), { readOnly: true });
    assert.notEqual(db2.prepare('SELECT password_hash FROM app_lock').get().password_hash, stored);
    db2.close();
  } finally {
    t.cleanup();
  }
});

test('passwords are compared after Unicode normalisation', async () => {
  const t = tempLedger();
  try {
    await t.ledger.lock.setPassword('café au lait'); // é as one character
    assert.equal(await t.ledger.lock.verify('café au lait'), true); // e + combining accent
  } finally {
    t.cleanup();
  }
});

test('weak or malformed new passwords are refused', () => {
  const bad = ['', 'short', 'password', 'PASSWORD123', '12345678', 'aaaaaaaaaa', 'x'.repeat(129), null, 12345678];
  for (const p of bad) {
    assert.throws(() => checkNewPassword(p), InputError, String(p));
  }
  assert.equal(checkNewPassword('four words with spaces'), 'four words with spaces');
  assert.equal(checkNewPassword('🔒🔒🔒🔒🔒🔒🔒🙂'), '🔒🔒🔒🔒🔒🔒🔒🙂');
});

test('bad idle times and hashes are refused', async () => {
  const t = tempLedger();
  try {
    assert.throws(() => t.ledger.lock.setIdleMinutes(5), InputError, 'no password yet');
    await t.ledger.lock.setPassword('a long enough phrase');
    for (const m of [0, 2, 30, '5', null]) assert.throws(() => t.ledger.lock.setIdleMinutes(m), InputError);
    assert.equal(t.ledger.lock.setIdleMinutes(60).idleMinutes, 60);
    assert.equal(await verifyHash('anything at all', 'plain-text'), false);
    assert.equal(await verifyHash('anything at all', 'scrypt$x$8$2$AAAA$AAAA'), false);
  } finally {
    t.cleanup();
  }
});

test('the password survives backup, restore and delete-all, and can be removed', async () => {
  const t = tempLedger();
  try {
    t.ledger.account.setup({ currency: 'USD', opening: '10' });
    await t.ledger.lock.setPassword('kept through restore');
    const backup = t.ledger.backup.export();
    const json = typeof backup === 'string' ? backup : JSON.stringify(backup);
    assert.ok(!json.includes('scrypt'), 'backups never carry the hash');
    t.ledger.backup.restore(json);
    assert.equal(await t.ledger.lock.verify('kept through restore'), true);
    t.ledger.backup.wipe();
    assert.equal(t.ledger.lock.status().enabled, true);
    assert.equal(t.ledger.lock.remove().enabled, false);
    assert.equal(await t.ledger.lock.verify('kept through restore'), false);
  } finally {
    t.cleanup();
  }
});

test('an older ledger gains the app_lock table without a password', () => {
  const { dir, cleanup } = tempDir();
  try {
    openLedger(dir).close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec('ALTER TABLE entries DROP COLUMN recurring_id; ALTER TABLE entries DROP COLUMN due_day; DROP TABLE app_lock; ALTER TABLE settings DROP COLUMN hide_balance; ALTER TABLE entries DROP COLUMN outside_allowance; ALTER TABLE recurring DROP COLUMN outside_allowance; PRAGMA user_version = 11');
    db.close();
    const ledger = openLedger(dir);
    assert.equal(ledger.lock.status().enabled, false);
    ledger.close();
  } finally {
    cleanup();
  }
});
