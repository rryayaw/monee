# Monee — Workflow, Architecture & Milestone Specification

Monee is a local-first personal ledger built for a single loop: **open it -> see what you have -> log what changed**.

---

## 1. Architecture & Product Constraints

- **Runtime**: Node.js `>= 22.13.0` (ES modules, built-in `node:sqlite`), **zero npm runtime dependencies**, **zero frontend build step**.
- **Server**: Local-only `node:http` bound to `127.0.0.1` on an ephemeral port (`0`), server-rendered HTML using Post/Redirect/Get (`303 See Other`) on successful mutations and `400 Bad Request` with preserved form state on validation errors.
- **No client-side JS required**: All workflows operate via standard HTML forms, links, and server-rendered state so the strict CSP (`default-src 'none'`) stays script-free.
- **Receipt Club Aesthetic**:
  - Tokens: `--paper: #fffefa`, `--desk: #f7f7ef`, `--ink: #222220`, `--ink-on-red: #161614`, `--muted: #56564d`, `--rule: #cecec3`, `--red: #ef5138`, `--focus: #ad3020`.
  - Monospace amounts (`Consolas, 'Courier New', monospace`), condensed headlines (`'Arial Narrow', 'Franklin Gothic Medium', sans-serif`), dot-grid desk background, perforated receipt bottom edge.
- **Storage**: Single SQLite file at `<dataDir>/ledger.db` (`MONEE_DATA_DIR` override; defaults to `%LOCALAPPDATA%\Monee` on Windows, `~/Library/Application Support/Monee` on macOS, `$XDG_DATA_HOME/Monee` or `~/.local/share/Monee` on Linux).
- **Module boundaries**:
  - `cli.js`: HTTP routing, security middleware, body/multipart parsing, one-time in-memory flash messages, server lifecycle.
  - `ledger.js`: SQLite schema & additive migrations, money/date/cadence helpers, validation (`InputError` with field map), queries, mutations, JSON backup/restore, CSV export.
  - `view.js`: Shared document shell, navigation, formatting helpers (`number_format`, `date_format`), page/component HTML templates, HTML escaping.
  - `style.css`: Responsive, accessible Receipt Club stylesheet.
  - `ledger.test.js`: End-to-end HTTP + unit tests covering all milestones, invariants, and restart persistence.

---

## 2. Routes & HTTP Contract

All routes require `Host: 127.0.0.1:<port>`. Uninitialized ledgers (no `account` row) render onboarding on `GET /`, reject non-setup `POST` mutations with `400` or redirect `GET /upcoming` and `GET /settings` (`303 /`), and return `404` for `/backup.json` and `/export.csv`.

| Method & Path | Purpose | Content-Type / Limits | Responses |
|---|---|---|---|
| `GET /assets/logo.png` | Static brand icon | — | `200 image/png` |
| `GET /` | Onboarding (if no account) or Home / Daily Tape (`?edit=<id>`, `?flash=<token>`) | — | `200 text/html` |
| `POST /` | `action`: `setup`, `entry` (add/edit), `delete` (soft-delete), `undo` (restore) | `application/x-www-form-urlencoded`, max `8 KiB` | `303 /?flash=<token>` or `400 text/html` |
| `GET /upcoming` | Recurring income & subscriptions (`?edit=<id>`, `?flash=<token>`) | — | `200 text/html` (or `303 /` if not set up) |
| `POST /upcoming` | `action`: `add_recurring`, `edit_recurring`, `toggle_recurring`, `delete_recurring`, `confirm_recurring`, `skip_recurring` | `application/x-www-form-urlencoded`, max `8 KiB` | `303 /upcoming?flash=<token>` or `400 text/html` |
| `GET /settings` | Preferences, opening balance, locked currency, backup/restore, CSV export (`?flash=<token>`) | — | `200 text/html` (or `303 /` if not set up) |
| `POST /settings` | `action`: `preferences`, `opening`, `restore` | `application/x-www-form-urlencoded` (max `1 MiB` for `restore`, `8 KiB` otherwise) or `multipart/form-data` (max `1 MiB` for `restore`) | `303 /settings?flash=<token>` or `400 text/html` |
| `GET /backup.json` | Download full versioned JSON backup | — | `200 application/json`, `Content-Disposition: attachment; filename="monee-backup-YYYY-MM-DD.json"` |
| `GET /export.csv` | Download active transactions CSV | — | `200 text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="monee-transactions-YYYY-MM-DD.csv"` |

### Flash & Undo Mechanism
- Successful `POST` actions store a short-lived server-side flash record (`{ kind, message, undoId? }`) in an in-memory `Map` keyed by a random token (`crypto.randomBytes(12).toString('hex')`), bounded in size/TTL (e.g., max 64 entries, 10-minute TTL), and redirect to `303 <path>?flash=<token>`.
- `GET` consumes (or reads) the flash record and renders it inside a `<div class="notice" role="status">` banner. Unknown/expired tokens are silently ignored. User input is never read from query strings to build banner HTML.
- After `action=delete`, the flash banner displays the deleted summary, updated balance, and an inline `POST /` form (`action=undo`, `id=<deletedId>`) with an **Undo** submit button.

---

## 3. SQLite Schema & Migration Plan

Existing databases (`account`, `entries`) must upgrade automatically on `openLedger(dir)` without data loss.

```sql
-- Core single-row ledger identity & opening balance (existing)
CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  currency TEXT NOT NULL,
  opening INTEGER NOT NULL
);

-- Persisted display preferences (Milestone 3)
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  number_format TEXT NOT NULL DEFAULT 'us' CHECK (number_format IN ('us', 'eu')),
  date_format TEXT NOT NULL DEFAULT 'iso' CHECK (date_format IN ('iso', 'dmy', 'mdy', 'short'))
);

-- Actual ledger transactions (existing + additive deleted_at column for Milestone 2)
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,          -- YYYY-MM-DD
  category TEXT NOT NULL,     -- 1..60 chars trimmed
  amount INTEGER NOT NULL,    -- signed minor units (>0 income, <0 expense)
  deleted_at TEXT DEFAULT NULL -- ISO-8601 timestamp when soft-deleted; NULL = active
);

-- Recurring expected items (Milestone 5)
CREATE TABLE IF NOT EXISTS recurring (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,        -- 1..60 chars trimmed
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount INTEGER NOT NULL CHECK (amount > 0), -- positive minor units
  cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'yearly')),
  anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
  next_day TEXT NOT NULL,     -- YYYY-MM-DD
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
```

### Additive Migrations on Startup
1. Create `account`, `settings`, `entries`, and `recurring` if missing.
2. Inspect `PRAGMA table_info(entries)`: if `deleted_at` column is absent, run `ALTER TABLE entries ADD COLUMN deleted_at TEXT DEFAULT NULL`.
3. Ensure default `settings` row exists whenever `account` exists (`INSERT OR IGNORE INTO settings (id) VALUES (1)`).

### Core Data Invariants
- **Integer minor units only**: Supported currencies `USD` (2), `EUR` (2), `GBP` (2), `IDR` (0), `JPY` (0). All sums and storage use safe integers (`Number.isSafeInteger`).
- **Active entries only**: Balance (`account.opening + SUM(entries.amount)`), current-month income/expense totals, Daily Tape listing, `backup.json`, and `export.csv` strictly exclude rows where `deleted_at IS NOT NULL`.
- **Opening balance separation**: `account.opening` affects current balance only; it is **never** included in monthly income or expense totals.
- **Upcoming isolation**: Rows in `recurring` **never** affect current balance or monthly totals until explicitly confirmed via `confirm_recurring`.
- **Currency immutability**: Once `account` is created, `currency` cannot be changed in place.

---

## 4. Accessibility Baseline (WCAG 2.1 AA)

Applies across every page and milestone:

1. **Skip Link**: First focusable element in `<body>` is `<a class="skip-link" href="#main-content">Skip to main content</a>`, visually hidden until `:focus-visible`.
2. **Landmarks**:
   - Top-level `<header>` (outside `<main>`) containing brand mark and `<nav aria-label="Primary">` (once setup is complete) with `Ledger` (`/`), `Upcoming` (`/upcoming`), `Settings` (`/settings`), marking the active link with `aria-current="page"`.
   - Single `<main id="main-content" tabindex="-1">` wrapping page content.
   - Top-level `<footer>` (outside `<main>`).
3. **Headings**: Exactly one `<h1>` per page, with sequential heading levels (`h1` -> `h2` -> `h3`, no skipped levels).
4. **Contrast**:
   - Text on `--red` (`#ef5138`) uses `--ink-on-red` (`#161614`, contrast ratio `~5.09:1`, passing WCAG AA `>= 4.5:1` for small and large text).
   - Muted text (`#56564d`) on `--paper` (`#fffefa`) and `--desk` (`#f7f7ef`) exceeds `>= 4.5:1`.
   - Visible focus rings (`:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }`; high-contrast dark outline inside red regions).
5. **Touch Targets & Reflow**:
   - All buttons, nav links, form inputs, jump links, and edit/delete/undo controls have `min-height: 44px` and comfortable tap spacing.
   - Zero horizontal overflow at `320px` viewport width and `200%+` browser zoom (`overflow-wrap: anywhere`, fluid grids).
6. **Never Color Alone**:
   - Income vs expense always uses explicit signs (`+` / `-`) and explicit text labels (`Income` / `Expense`).
   - Upcoming states always use text badges (`Due today`, `Overdue`, `Scheduled`, `Paused`).
7. **Accessible Form Errors & Live Status**:
   - Validation errors preserve submitted values, render a summary alert (`role="alert"`), and bind inline field errors via `aria-invalid="true"` and `aria-describedby="<field-id>-error"`.
   - Post-action confirmations render in a polite live region (`role="status"`).
8. **Unique Control Names**:
   - Repeated row actions include transaction/rule context in their accessible name (e.g., `aria-label="Edit Lunch on 2026-11-26, expense USD 7.35"`, `aria-label="Delete Lunch on 2026-11-26, expense USD 7.35"`).

---

## 5. Security & Input Validation Invariants

- **Local-only host enforcement**: Reject requests where `req.headers.host !== 127.0.0.1:<port>` with `403`.
- **Origin check (CSRF defense)**: Reject every `POST` where `req.headers.origin !== http://127.0.0.1:<port>` with `403`.
- **Headers on all responses**:
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
  - `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`
- **Body caps & content types**: Enforce strict byte limits (`8 KiB` standard forms, `1 MiB` backup restore -> `413 Payload Too Large`) and strict `Content-Type` checks (`415 Unsupported Media Type`).
- **XSS prevention**: Escape all dynamic values (`&`, `<`, `>`, `"`, `'`) before interpolating into HTML.
- **Amount parsing**: Accept strict canonical decimal strings (`^-?\d{1,10}(?:\.\d{1,2})?$` with fraction digits `<= currencyDigits`), rejecting ambiguous group separators rather than silently mis-scaling amounts.
- **Date validation**: Require `YYYY-MM-DD` matching a real Gregorian calendar date (round-trip check). Actual transactions (`POST /` `action=entry`) must satisfy `day <= today()`.
- **CSV formula injection protection**: Any non-numeric text cell whose trimmed or raw value begins with `=`, `+`, `-`, `@`, `\t`, or `\r` is prefixed with `'` before RFC 4180 quoting (`"` wrapped, internal `"` doubled, `\r\n` row separator). Numeric amount cells are generated strictly from validated integers (`^-?\d+(?:\.\d+)?$`).
- **Atomic restore**: Validate the entire JSON payload in memory before opening `BEGIN IMMEDIATE`; replace tables and `COMMIT` only if every check passes, otherwise `ROLLBACK` and preserve existing data untouched.

---

## 6. Milestone Specifications & Acceptance Criteria

### Milestone 1: Onboarding & Accessible Core Loop (`/`)

**User Workflows**
1. **First-run setup (`!account`)**:
   - Single-screen receipt card: select `Currency` (`USD`, `EUR`, `GBP`, `IDR`, `JPY`) and enter `Starting balance` (default `0`).
   - Explicit helper copy explaining: starting balance is the money you already have today, and it is not counted in this month's income or expenses.
   - Validation errors preserve selected currency and typed starting balance, display a summary `role="alert"`, and attach field-level inline errors (`aria-invalid="true"`, `aria-describedby`).
2. **Home / Daily Tape (`account` exists)**:
   - Displays current balance on the `--red` strip (`--ink-on-red: #161614`), current month summary (`Income` and `Expenses`), and Daily Tape (newest first: `ORDER BY day DESC, id DESC`).
   - **Narrow-screen thumb reach**: On narrow screens (`<= 670px`), provide a `>= 44px` jump-to-add control (`<a class="jump-add" href="#add-entry">Add transaction</a>`) directly beneath the balance/month summary (above the tape list) so users see their balance first and reach the Add form in one tap without scrolling past a long tape.
   - **Add transaction form (`#add-entry`)**:
     - Defaults to `Type = Expense` and `Date = today()`.
     - Changing `Type` (`<select>` or radio controls within the form) never reloads the page and preserves typed Amount, Category, and Date.
     - On validation error (`400`): preserves all fields, renders summary `role="alert"` and field-level inline errors (`aria-invalid="true"`, `aria-describedby`).
     - On success: PRG `303 /?flash=<token>` rendering a `role="status"` confirmation banner stating what was recorded (type, category, amount) and the updated balance.
   - **Income vs Expense signifiers**: Each tape item shows explicit type text (`Income` or `Expense`) and explicit signed amount (`+` for income, `-` for expense).

**Verification Checklist (M1)**
- [ ] Setup page explains starting balance vs monthly income; invalid amount preserves currency + amount and sets `aria-invalid="true"` + `aria-describedby` + `role="alert"`.
- [ ] Skip-to-content link, top-level `<header>`, `<nav>` (post-setup), `<main id="main-content">`, `<footer>`, and one `<h1>` per page.
- [ ] Balance strip uses `#161614` ink on `#ef5138` (`>= 4.5:1` contrast).
- [ ] Narrow-screen (`320px`) layout has zero horizontal scroll, `>= 44px` touch targets, and immediate jump-to-add control before tape entries.
- [ ] Adding an entry defaults to Expense + today, preserves fields when switching type, preserves fields + inline errors on `400`, and redirects `303` to a `role="status"` banner with recorded details + new balance.
- [ ] Every tape entry shows explicit `+`/`-` sign and `Income`/`Expense` text.

---

### Milestone 2: Daily Tape Corrections, Cancel, Delete & Undo (`/`)

**User Workflows**
1. **Open editor**:
   - Each tape row has an Edit control with a transaction-specific accessible label (e.g., `Edit Lunch on 2026-11-26, expense USD 7.35`), linking to `/?edit=<id>#entry-<id>` (server-driven open state, zero JS).
2. **Edit & Save**:
   - Pre-populates `kind`, `amount`, `category`, and `day` with the entry's current values.
   - Offers **Save changes** (submits `POST /` `action=entry`, `id=<id>`), **Cancel** (`<a href="/#entry-<id>">Cancel</a>` closing the editor cleanly without modifying data), and **Delete**.
   - Validation errors keep that entry's editor open, preserve submitted edits, and show summary + field-level inline errors.
3. **Delete & Undo**:
   - **Delete** is a separate `POST /` form (`action=delete`, `id=<id>`) alongside the edit form (so pressing Enter in edit inputs saves rather than deletes), with a transaction-specific accessible label (e.g., `Delete Lunch on 2026-11-26, expense USD 7.35`).
   - Deleting sets `deleted_at = new Date().toISOString()` on the row in SQLite, immediately updating current balance and monthly totals.
   - Redirects `303 /?flash=<token>` to a `role="status"` banner describing the deleted entry, updated balance, and an inline `POST /` **Undo** button (`action=undo`, `id=<id>`).
   - Submitting **Undo** clears `deleted_at = NULL`, restoring the exact entry, balance, and monthly totals, and redirects `303` with a confirmation banner.

**Verification Checklist (M2)**
- [ ] Edit control and Delete control have unique, transaction-specific accessible names.
- [ ] Clicking Cancel closes the editor cleanly with zero side effects.
- [ ] Editing persists changes across restart; invalid edits preserve inputs and show inline field errors inside the open editor.
- [ ] Deleting soft-deletes the row, removes it from tape/totals/balance, and renders a `role="status"` banner with a `POST` Undo form.
- [ ] Submitting Undo restores the exact entry, balance, and monthly totals (and survives server restart before/after undo).

---

### Milestone 3: Personal Settings & Safe Opening Balance (`/settings`)

**User Workflows**
1. **Navigation**:
   - Top navigation bar inside `<header>` (`<nav aria-label="Primary">`): `Ledger` (`/`), `Upcoming` (`/upcoming`), `Settings` (`/settings`) with `aria-current="page"` on the current route.
2. **Display Preferences (`POST /settings`, `action=preferences`)**:
   - `Number format`: `us` (`1,234.56`) or `eu` (`1.234,56`). Applied consistently to all displayed currency amounts across `/`, `/upcoming`, and `/settings`.
   - `Date format`:
     - `iso`: `2026-11-26` (`YYYY-MM-DD`)
     - `dmy`: `26/11/2026` (`DD/MM/YYYY`)
     - `mdy`: `11/26/2026` (`MM/DD/YYYY`)
     - `short`: `26 Nov 2026`
     - Applied consistently to rendered `<time datetime="YYYY-MM-DD">` text (always keeping ISO `YYYY-MM-DD` in the `datetime` attribute and `<input type="date">` values).
   - Persists in SQLite `settings` table and announces save via `role="status"` banner.
3. **Safe Starting Balance Correction (`POST /settings`, `action=opening`)**:
   - Form showing current starting balance with clear helper text: changing the starting balance adjusts your overall current balance without altering any transactions or monthly income/expense totals.
   - Validates amount in ledger currency (allows negative, zero, or positive), preserves invalid input + inline error on `400`, updates `account.opening` only, and shows updated balance in `role="status"` banner.
4. **Locked Currency Display**:
   - Read-only display of `account.currency` explaining that currency is a property of the ledger and cannot be switched in place because relabeling existing amounts would misrepresent past money.

**Verification Checklist (M3)**
- [ ] Primary nav appears on all post-setup pages with `aria-current="page"` and `>= 44px` tap targets.
- [ ] Switching `number_format` and `date_format` persists across restarts and updates display on `/`, `/upcoming`, and `/settings` while `<time datetime>` stays ISO.
- [ ] Updating starting balance updates current balance on `/` without changing monthly income/expense totals.
- [ ] Currency is clearly shown as locked with explanation and no mutation endpoint can overwrite it directly (except full backup restore).

---

### Milestone 4: Data & Backup (`/settings`, `/backup.json`, `/export.csv`)

**User Workflows**
1. **Download JSON Backup (`GET /backup.json`)**:
   - Returns versioned backup envelope containing `account`, `settings`, active `entries` (`deleted_at IS NULL`), and `recurring` rules:
     ```json
     {
       "format": "monee-backup",
       "version": 1,
       "exported_at": "2026-11-26T18:34:21.000Z",
       "account": { "currency": "USD", "opening": 1000 },
       "settings": { "number_format": "us", "date_format": "iso" },
       "entries": [
         { "id": 1, "day": "2026-11-26", "category": "Allowance", "amount": 10000 }
       ],
       "recurring": [
         { "id": 1, "title": "Rent", "kind": "expense", "amount": 120000, "cadence": "monthly", "anchor_day": 1, "next_day": "2026-12-01", "active": true }
       ]
     }
     ```
2. **Restore JSON Backup (`POST /settings`, `action=restore`)**:
   - Supports both file upload (`multipart/form-data`, `<input type="file" name="backup" accept=".json,application/json">`) and JSON paste fallback (`application/x-www-form-urlencoded`, `<textarea name="backup_json">`).
   - Enforces `1 MiB` request cap (`413` if exceeded).
   - Strictly validates JSON syntax, `format === 'monee-backup'`, `version === 1`, supported currency, integer amounts, valid calendar dates, category/title lengths (`1..60`), valid cadences/anchor days, and reasonable row count caps (`<= 50,000` entries, `<= 1,000` recurring).
   - Executes replacement inside a single SQLite `BEGIN IMMEDIATE ... COMMIT` transaction (`ROLLBACK` on failure). Invalid input returns `400` with clear error messaging and leaves existing ledger data 100% intact.
3. **Export CSV (`GET /export.csv`)**:
   - Exports active transactions (`ORDER BY day DESC, id DESC`) with header `date,type,category,amount,currency`.
   - `date` in ISO `YYYY-MM-DD`; `type` as `income` or `expense`; `amount` as signed major-unit decimal using `.` (e.g. `-7.35`, `100.00`); `currency` as 3-letter code.
   - RFC 4180 quoting (`\r\n` line endings, doubled quotes) + spreadsheet formula-injection neutralization (`'` prefix on any text cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r`, including after leading whitespace).

**Verification Checklist (M4)**
- [ ] `GET /backup.json` downloads valid versioned JSON including account, settings, active entries (excluding soft-deleted rows), and recurring rules.
- [ ] `POST /settings` restores cleanly via `multipart/form-data` file upload AND via pasted JSON fallback.
- [ ] Oversized (`> 1 MiB`), malformed, wrong-version, or schema-invalid backup payloads return `413`/`400` and leave existing SQLite state unchanged.
- [ ] `GET /export.csv` outputs RFC 4180 CSV with formula-injection payloads (e.g. `=SUM(A1)`, `+cmd`, `-1+1`, `@evil`) safely neutralized.

---

### Milestone 5: Upcoming — Recurring Income & Subscriptions (`/upcoming`)

**User Workflows**
1. **Separation & Strict Invariant**:
   - Lives on `/upcoming`, separate from Daily Tape (`/`).
   - Expected/upcoming rules **never** modify current balance or monthly totals until confirmed.
   - Primary nav `Upcoming` link shows a subtle due-count badge (e.g., `Upcoming (2)` with accessible label `Upcoming, 2 items due`) when active rules have `next_day <= today()`.
2. **Manage Recurring Rules**:
   - Add form (`action=add_recurring`): `title` (category/label, `1..60` chars), `kind` (`expense` default / `income`), `amount` (positive), `cadence` (`weekly`, `biweekly`, `monthly`, `yearly`), `next_day` (`YYYY-MM-DD`). Sets `anchor_day = Number(next_day.slice(8, 10))` and `active = 1`.
   - Edit (`?edit=<id>`, `action=edit_recurring`): pre-populates fields, offers **Save changes** and **Cancel**, updates `anchor_day` when `next_day` changes.
   - Pause / Resume (`action=toggle_recurring`): toggles `active` (`1` <-> `0`). Paused items are excluded from the nav due count and visually/textually labeled `Paused`.
   - Delete (`action=delete_recurring`): removes rule without touching already-logged `entries`.
   - All validation errors return `400` with preserved values, summary `role="alert"`, and inline field errors (`aria-invalid="true"`, `aria-describedby`).
3. **Confirm & Skip**:
   - **Confirm received** (income) / **Confirm paid** (expense) (`action=confirm_recurring`):
     - Runs atomically in a SQLite transaction:
       1. Inserts a real row into `entries` with `category = rule.title`, `amount = kind === 'expense' ? -rule.amount : rule.amount`, and `day = rule.next_day <= today() ? rule.next_day : today()` (preserving the due date for due/overdue items while guaranteeing `day <= today()` when confirming an early item).
       2. Advances `rule.next_day` to the next scheduled occurrence.
     - Redirects `303 /upcoming?flash=<token>` with `role="status"` banner confirming the logged transaction, new balance, and next due date.
   - **Skip** (`action=skip_recurring`):
     - Advances `rule.next_day` without inserting into `entries` and without altering balance or monthly totals.
     - Redirects `303 /upcoming?flash=<token>` with `role="status"` banner stating the skipped item and its next due date.
4. **Cadence Date Advancement Rules**:
   - `weekly`: `next_day + 7 days`.
   - `biweekly`: `next_day + 14 days`.
   - `monthly`: add 1 calendar month, clamping day to `Math.min(anchor_day, daysInMonth(targetYear, targetMonth))` (e.g., `anchor_day = 31`: `2026-01-31` -> `2026-02-28` -> `2026-03-31`; leap year `2028-01-31` -> `2028-02-29` -> `2028-03-31`).
   - `yearly`: add 1 calendar year, clamping day to `Math.min(anchor_day, daysInMonth(targetYear, targetMonth))` (e.g., `2028-02-29` -> `2029-02-28` -> `2032-02-29`).

**Verification Checklist (M5)**
- [ ] Creating, editing, pausing/resuming, skipping, and deleting recurring rules never change current balance or monthly totals on `/`.
- [ ] Confirming an active rule atomically logs a real transaction in `entries`, updates balance/monthly totals, and advances `next_day`.
- [ ] Month-end (`Jan 31 -> Feb 28/29 -> Mar 31`) and leap-year (`Feb 29 -> Feb 28 -> Feb 29`) date advances are covered by automated tests.
- [ ] Nav link shows due count only for active rules with `next_day <= today()`.
- [ ] All per-rule action buttons (`Confirm paid`/`Confirm received`, `Skip`, `Edit`, `Pause`/`Resume`, `Delete`) have rule-specific accessible names.
- [ ] Recurring rules round-trip cleanly through `GET /backup.json` and `POST /settings` restore.
