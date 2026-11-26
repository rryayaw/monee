# Monee

A personal ledger that runs on your computer. No accounts, bank connection, cloud service, or frontend build. Choose a currency and opening balance, log income and expenses, and correct entries from Activity. The balance includes all entries; the monthly totals exclude the opening balance.

## Start

Requires Node.js 22.13+ with built-in SQLite. From the cloned repository:

```sh
npm start
```

No `npm install` is needed. To install the launcher from this checkout, run `npm install --global .`, then run `monee` from any directory. For terminal-only launch use `node cli.js --no-browser`. Open the printed localhost URL if the browser does not open automatically. Press Ctrl+C to stop.

## Try the first milestone

Start with USD 10.00, add a 100.00 allowance as income and a 7.35 lunch as an expense. The balance should be 102.65. Stop Monee, start it again, and both transactions should still be there. Run `npm test` to exercise this flow using a separate temporary ledger.

## Data and backups

The CLI prints the exact SQLite database path. On Windows the default is `%LOCALAPPDATA%\Monee\ledger.db`, on macOS `~/Library/Application Support/Monee/ledger.db`, and on Linux `$XDG_DATA_HOME/Monee/ledger.db` (default `~/.local/share/Monee/ledger.db`). Override the directory with `MONEE_DATA_DIR` for a separate ledger. Stop Monee before copying the database for a backup. The file is local, not encrypted; protect it like any other private file.

## Scope

This first version records actual transactions. Scheduled income, subscriptions, category budgets, investments, and charts are not yet implemented.
