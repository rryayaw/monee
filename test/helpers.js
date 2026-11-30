import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../ledger.js';

// Opens a ledger in a fresh temp folder. Call cleanup() when done.
export function tempLedger(prefix = 'monee-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const ledger = openLedger(dir);
  return {
    dir,
    ledger,
    cleanup() {
      ledger.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function tempDir(prefix = 'monee-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
