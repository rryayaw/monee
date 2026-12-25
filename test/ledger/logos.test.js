import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger, today } from '../../ledger.js';
import { companyFor } from '../../ledger/companies.js';
import { tempDir, tempLedger } from '../helpers.js';

const PNG = { type: 'image/png', bytes: Buffer.from('made-up image') };
const DAY = 86400000;

function setUp(titles = ['Netflix Premium', 'Rent', 'Spotify']) {
  const t = tempLedger();
  t.ledger.account.setup({ currency: 'USD', opening: '100' });
  for (const title of titles) {
    t.ledger.recurring.create({ kind: 'purchase', title, amount: '10', cadence: 'monthly', nextDay: today() });
  }
  return t;
}

test('company names are found in titles, and everyday words are left alone', () => {
  assert.equal(companyFor('Netflix'), 'netflix.com');
  assert.equal(companyFor('  NETFLIX premium (family) '), 'netflix.com');
  assert.equal(companyFor('Disney+'), 'disneyplus.com');
  assert.equal(companyFor('AT&T'), 'att.com');
  assert.equal(companyFor('Apple'), 'apple.com');
  assert.equal(companyFor('Apple Music'), 'apple.com');
  for (const title of ['Rent', 'Piano lesson', 'Apple pie class', 'Netflixish', 'Max’s school', 'Salary', '', null]) {
    assert.equal(companyFor(title), null, String(title));
  }
});

test('logos are off until turned on, and only known companies are wanted', () => {
  const { ledger, cleanup } = setUp();
  try {
    assert.equal(ledger.logos.isOn(), false);
    assert.deepEqual(ledger.logos.wanted(), []);
    assert.equal(ledger.logos.save('netflix.com', PNG), false, 'nothing is kept while off');
    assert.equal(ledger.logos.setOn(true), true);
    assert.deepEqual(ledger.logos.wanted().sort(), ['netflix.com', 'spotify.com']);
    for (const bad of ['yes', 1, null, undefined]) assert.throws(() => ledger.logos.setOn(bad), /on or off/);
  } finally {
    cleanup();
  }
});

test('saved logos reach the calendar, and a site without one is asked again after a week', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.logos.setOn(true);
    assert.equal(ledger.logos.save('netflix.com', PNG), true);
    assert.equal(ledger.logos.save('spotify.com', null), false);
    const logos = Object.fromEntries(ledger.calendar.recurring().items.map((i) => [i.title, i.logo]));
    assert.deepEqual(logos, { 'Netflix Premium': 'netflix.com', Rent: null, Spotify: null });
    assert.deepEqual(ledger.logos.get('netflix.com'), PNG);
    assert.equal(ledger.logos.get('spotify.com'), null);
    assert.deepEqual(ledger.logos.wanted(), []);
    assert.deepEqual(ledger.logos.wanted(Date.now() + 8 * DAY), ['spotify.com']);

    const item = ledger.recurring.list().find((r) => r.title === 'Netflix Premium');
    ledger.recurring.confirm(item.id);
    ledger.recurring.remove(item.id);
    const paid = ledger.calendar.recurring().items.find((i) => i.title === 'Netflix Premium');
    assert.deepEqual([paid.status, paid.logo], ['confirmed', 'netflix.com']);
  } finally {
    cleanup();
  }
});

test('only real images from known companies are saved', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.logos.setOn(true);
    assert.throws(() => ledger.logos.save('example.com', PNG), /Unknown company/);
    assert.throws(() => ledger.logos.save('constructor', PNG), /Unknown company/);
    assert.throws(() => ledger.logos.save('netflix.com', { type: 'image/svg+xml', bytes: PNG.bytes }), /image/);
    assert.throws(() => ledger.logos.save('netflix.com', { type: 'image/png', bytes: Buffer.alloc(0) }), /image/);
    assert.throws(() => ledger.logos.save('netflix.com', { type: 'image/png', bytes: Buffer.alloc(400000) }), /image/);
  } finally {
    cleanup();
  }
});

test('turning logos off or deleting everything removes them; backups never carry them', () => {
  const { ledger, cleanup } = setUp();
  try {
    ledger.logos.setOn(true);
    ledger.logos.save('netflix.com', PNG);
    const backup = JSON.stringify(ledger.backup.export());
    assert.ok(!backup.includes('logo'));
    ledger.backup.restore(backup);
    assert.equal(ledger.logos.isOn(), true, 'restoring keeps this computer’s choice');

    ledger.logos.setOn(false);
    assert.equal(ledger.logos.get('netflix.com'), null);
    ledger.backup.restore(backup);
    assert.equal(ledger.logos.isOn(), false, 'restoring never turns it on');

    ledger.logos.setOn(true);
    ledger.logos.save('netflix.com', PNG);
    ledger.backup.wipe();
    assert.equal(ledger.logos.isOn(), false);
    assert.equal(ledger.logos.get('netflix.com'), null);
    assert.throws(() => ledger.logos.setOn(true), /Set up your ledger/);
  } finally {
    cleanup();
  }
});

test('an older ledger gains logos, turned off', () => {
  const { dir, cleanup } = tempDir();
  try {
    const first = openLedger(dir);
    first.account.setup({ currency: 'USD', opening: '0' });
    first.close();
    const db = new DatabaseSync(join(dir, 'ledger.db'));
    db.exec('DROP TABLE logos; DROP TABLE logo_access; ALTER TABLE entries DROP COLUMN outside_allowance; ALTER TABLE recurring DROP COLUMN outside_allowance; PRAGMA user_version = 14');
    db.close();
    const ledger = openLedger(dir);
    assert.equal(ledger.logos.isOn(), false);
    assert.equal(ledger.logos.setOn(true), true);
    ledger.close();
  } finally {
    cleanup();
  }
});
