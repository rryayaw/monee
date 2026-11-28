# Monee — Handoff Document

> **Important status note — Direction is ambiguous**
>
> The owner is **not satisfied** with the current build. Everything currently committed on `main` is pushed as a working snapshot/checkpoint, **not** as an approved final direction.
>
> **Do not treat the current UI, stack, or feature plan in `WORKFLOWS.md` as settled.** Before building further, talk through what feels wrong, revisit the product/design direction with the owner, and decide what to keep, rework, or scrap.

---

## 1. What This App Is For

**Monee** is a personal money ledger meant to answer two immediate questions whenever you open it:

1. **What do I actually have right now?**
2. **What just changed (money in / money out)?**

It is aimed at everyday personal tracking without the overhead of traditional finance tools—no mandatory sign-up, no bank-account linking, no cloud sync, and no noisy dashboards getting in the way of logging a quick expense or income.

---

## 2. Intention & Core Principles

These were the guiding intentions behind the prototype:

- **Single fast loop**: Open -> see current balance -> log what changed -> close.
- **Local-first & private**: Data stays on the user's machine in a plain SQLite database (`ledger.db`). No external servers, telemetry, or accounts.
- **Honest accounting boundaries**:
  - **Starting balance** represents money you already have today—it sets your current balance without distorting this month's income or expense totals.
  - **Actual vs. expected money**: Recurring income and subscriptions live separately from the main ledger and **never** change the real balance until explicitly confirmed as received or paid.
  - **Currency integrity**: Currency is treated as a property of the ledger, not a cosmetic toggle, so switching currencies never silently relabels past amounts.
- **Low-friction recovery**: Inline editing with cancel, soft-delete with one-step undo, and portable backups (full JSON backup/restore + CSV export).
- **Accessible & resilient**: Keyboard-friendly, clear text/signifiers beyond color alone, readable contrast, and strict local-only security boundaries (`127.0.0.1`, Host/Origin validation, CSP).

*Note: While these intentions shaped the first pass, any of them—especially technical constraints like zero-JS server rendering—are open to challenge if they hurt the actual feel of the app.*

---

## 3. Current Visual Style ("Receipt Club")

The current prototype uses a tactile **Receipt Club** visual direction:

- **Palette**:
  - Desk background: `#f7f7ef` with subtle dot grid (`#deded3`)
  - Receipt paper surface: `#fffefa` with `#cecec3` hairline rules and a serrated/perforated bottom edge
  - Primary ink: `#222220` (darker `#161614` on accent surfaces for contrast)
  - Muted ink: `#56564d`
  - Accent / Brand mark: Receipt Club orange-red `#ef5138` (also applied to the dollar-sign icon at `assets/logo.png`)
  - Focus / alert red: `#ad3020`
- **Typography**:
  - Monospace (`Consolas`, `'Courier New'`, monospace) for amounts, dates, and receipt body
  - Condensed bold sans (`'Arial Narrow'`, `'Franklin Gothic Medium'`, sans-serif) for section headers and titles
- **Other exploratory concepts (outside this git repo)**:
  - Earlier visual directions exist in the parent workspace folder `../brand-concepts/`: `1-pocket.png`, `2-receipt-club.png`, `3-clearspace.png`, and `4-monthmap.png`.

**Open question on style**: The Receipt Club concept was chosen early, but its current execution may feel too plain, rigid, utilitarian, or mismatched with what the owner actually wants to use daily. Confirm whether to refine this aesthetic, pick another direction, or rethink the visual identity completely.

---

## 4. What Currently Exists (Technical Snapshot)

- **Stack**: Node.js `>= 22.13.0` ES modules, built-in `node:sqlite`, `node:http`, **zero runtime npm dependencies**, **zero frontend build step**, **zero client-side JS** (server-rendered HTML + Post/Redirect/Get forms).
- **Entry & Files**:
  - `cli.js` — Local HTTP server (`127.0.0.1` ephemeral port), security headers, flash messages, multipart/form parsing, auto-opens browser (`npm start` / `node cli.js --no-browser`).
  - `ledger.js` — SQLite schema (`account`, `settings`, `entries` with `deleted_at`, `recurring`), additive migrations, validation, cadence date clamping, JSON backup/atomic restore, CSV export.
  - `view.js` — Server-rendered HTML templates for Onboarding, Home / Daily Tape (`/`), Upcoming (`/upcoming`), and Settings (`/settings`).
  - `style.css` — Single responsive Receipt Club stylesheet.
  - `assets/logo.png` — Transparent 512×512 `#EF5138` logo used in header and favicon.
  - `ledger.test.js` — 8 automated unit + end-to-end HTTP tests (`npm test`, all passing at handoff).
  - `WORKFLOWS.md` — Detailed spec written for this v1 build (treat as historical record of v1, not a binding spec going forward).
  - `README.md` — Usage and feature documentation for the v1 build.
- **Storage**: Default local SQLite path is `%LOCALAPPDATA%\Monee\ledger.db` (Windows), `~/Library/Application Support/Monee/ledger.db` (macOS), or `$XDG_DATA_HOME/Monee/ledger.db` (Linux), overridable via `MONEE_DATA_DIR`.

---

## 5. Why Direction Is Ambiguous — Questions for the Next Session

Because the owner is unsatisfied with the current result and the direction is still fluid, the next agent/contributor should start by clarifying:

1. **What specifically didn't click?**
   - Is it the **look and feel** (layout, typography, styling, visual polish)?
   - Is it the **interaction model** (full-page form reloads, zero-JS server-rendered constraints feeling clunky vs. a reactive UI)?
   - Is it the **product scope / workflow** (too barebones, wrong layout hierarchy, missing core features like search/filtering/budgets/categories/charts/multiple wallets)?
   - Is it **how you run it** (CLI spinning up a random localhost port vs. desktop app, fixed port, web/mobile experience)?
2. **Keep, evolve, or restart?**
   - Keep `ledger.js` (SQLite schema, minor-unit integer math, backup/restore, tests) and rebuild the UI/UX on top of it?
   - Re-skin and elevate the existing Receipt Club UI?
   - Pivot to a different tech stack, platform, or product concept altogether?
3. **What makes it feel worth opening every day?**
   - Establish concrete reference examples, mood, or must-have interactions before writing new code.
