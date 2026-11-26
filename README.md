# Monee

A local-first personal ledger that runs on your computer. No accounts, bank connections, cloud service, runtime dependencies, or frontend build step — just a single loop: **open it, see what you have, and log what changed**.

## Start

Requires Node.js `22.13+` with built-in `node:sqlite`. From the cloned repository:

```sh
npm start
```

No `npm install` is needed. To install the launcher globally from this checkout, run `npm install --global .`, then launch `monee` from any directory. For terminal-only startup without opening a browser, run:

```sh
node cli.js --no-browser
```

Open the printed `http://127.0.0.1:<port>` URL if your browser does not open automatically. Press `Ctrl+C` to stop.

## Features

- **Onboarding & Ledger (`/`)**: Pick a currency (`USD`, `EUR`, `GBP`, `IDR`, or `JPY`) and a starting balance. Starting balance sets your opening position without being counted in monthly income or expense totals. Log income and expenses on the Daily Tape, edit entries inline with **Save changes** or **Cancel**, and soft-delete entries with one-click **Undo**.
- **Upcoming Recurring Income & Subscriptions (`/upcoming`)**: Track expected income and subscriptions (`Weekly`, `Biweekly`, `Monthly`, or `Yearly`, including month-end and leap-year date clamping). Upcoming rules stay strictly separate from your actual balance and monthly totals until you confirm them (**Confirm received** / **Confirm paid**), which atomically logs a real transaction and advances the next due date. You can also **Skip**, **Edit**, **Pause** / **Resume**, or **Delete** rules. The primary nav displays a due-count badge for active items due today or overdue.
- **Personal Settings (`/settings`)**: Customize display formatting for numbers (`US 1,234.56` or `EU 1.234,56`) and dates (`ISO`, `DD/MM/YYYY`, `MM/DD/YYYY`, or `Short`), safely adjust your starting balance without changing transactions or monthly totals, and inspect your locked ledger currency.
- **Data, Backup & Export (`/settings`, `/backup.json`, `/export.csv`)**: Download a full versioned JSON backup (account, settings, active transactions, and recurring rules), restore atomically via `.json` file upload or pasted JSON, or export active transactions as RFC 4180 CSV with spreadsheet formula-injection neutralization.
- **Accessible & Local-Only**: Built for WCAG 2.1 AA with zero client-side JavaScript, a strict Content Security Policy (`default-src 'none'`), `127.0.0.1` Host and Origin enforcement, skip link and semantic landmarks, high-contrast Receipt Club styling, `>= 44px` touch targets, `320px` responsive reflow, and accessible inline validation (`role="alert"`, `aria-invalid`, `aria-describedby`) and status announcements (`role="status"`).

## Storage

The CLI prints the exact SQLite database path on startup:

- **Windows**: `%LOCALAPPDATA%\Monee\ledger.db`
- **macOS**: `~/Library/Application Support/Monee/ledger.db`
- **Linux**: `$XDG_DATA_HOME/Monee/ledger.db` (defaults to `~/.local/share/Monee/ledger.db`)

Set `MONEE_DATA_DIR` to point Monee at a separate directory. You can back up from **Settings → Download full backup (JSON)** at any time, or stop Monee before copying `ledger.db` directly. The database file is stored locally and is not encrypted; protect it like any other private file.

## Testing

Run the full unit and end-to-end test suite (uses isolated temporary ledgers):

```sh
npm test
```

## Scope

Monee focuses on manual daily tracking, recurring reminders with explicit confirmation, personal formatting, and portable local backups. Bank sync, multi-currency conversion, category budgets, investments, and charts are intentionally out of scope.
