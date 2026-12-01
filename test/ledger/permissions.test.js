import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLedger } from '../../ledger.js';
import { tempDir } from '../helpers.js';

const mode = (file) => statSync(file).mode & 0o777;
const unix = process.platform !== 'win32';

test('a new ledger file is readable by its owner only', { skip: !unix }, () => {
  const { dir, cleanup } = tempDir();
  try {
    const ledger = openLedger(dir);
    ledger.close();
    assert.equal(mode(join(dir, 'ledger.db')), 0o600);
  } finally {
    cleanup();
  }
});

test('an existing ledger in a shared folder is made private, but the folder is left alone', { skip: !unix }, () => {
  const { dir, cleanup } = tempDir();
  try {
    chmodSync(dir, 0o755);
    openLedger(dir).close();
    const file = join(dir, 'ledger.db');
    chmodSync(file, 0o644);
    writeFileSync(`${file}-wal`, '');
    chmodSync(`${file}-wal`, 0o644);

    openLedger(dir).close();
    assert.equal(mode(file), 0o600);
    assert.equal(mode(dir), 0o755);
  } finally {
    cleanup();
  }
});
