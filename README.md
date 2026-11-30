# monee.

A private money ledger that runs on your own computer. No account, no bank linking, no cloud. Open it, see what you have, log what changed, close it.

## Start

Needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`). There are no packages to install.

```sh
npm start
```

Monee opens in your browser at a local `http://127.0.0.1:<port>` address. Press `Ctrl+C` in the terminal to stop it.

- `node cli.js --no-browser` starts it without opening the browser.
- `MONEE_PORT=4517 npm start` uses a fixed port instead of a random one.
- `MONEE_DATA_DIR=/some/folder npm start` keeps the ledger somewhere else.

## What's in it

The app is a binder with four tabs. Each has a compact layout and a full-page layout, switched with the button at the top right.

- **Home**: one big number (Balance by default, or allowance left, spent, earned or net), quick actions, what's coming up, a daily spending chart against your allowance, and recent entries.
- **Log**: log a purchase or income with a category, date, time and note. Confirm recurring items when they're paid, and edit or undo anything you logged today.
- **History**: any month's totals, spending or income by category, and every entry grouped by day, with search and filters.
- **Settings**: currency and conversion rates, starting balance, the big number, monthly allowance, categories, backups, and Delete all.

### How the money works

- **Your starting balance isn't income.** It sets your balance without touching monthly totals.
- **Recurring items don't count until you confirm them.** Rent and pay show as coming up and only change your balance once you tap Confirm.
- **Categories are yours.** Defaults are included. Add, rename, reorder or remove them; removed ones move their entries to Other.
- **The ledger has one currency.** Changing it converts every amount at a rate you confirm first. Conversion rates for other currencies are typed in by you and dated when saved. They're never fetched.
- **Deleting is undoable**, and you can download a full backup (`.json`) or export every entry as CSV at any time. Restoring accepts backups from Monee v1 too.

## Where your data lives

One SQLite file, `ledger.db`:

- Windows: `%LOCALAPPDATA%\Monee\ledger.db`
- macOS: `~/Library/Application Support/Monee/ledger.db`
- Linux: `$XDG_DATA_HOME/Monee/ledger.db` (usually `~/.local/share/Monee/ledger.db`)

It isn't encrypted, so treat it like any private file. The server only listens on `127.0.0.1`, refuses requests for any other host name, and only accepts changes from its own page.

## Code

| Folder | What's there |
| --- | --- |
| `cli.js` | Opens the ledger, starts the server, opens the browser. |
| `ledger/` | The ledger itself, one file per area (entries, recurring, categories, settings, rates, summary, history, backup), plus schema migrations. |
| `server/` | The JSON API under `/api` and the static file server for `public/`. |
| `public/` | The app: plain ES modules and CSS, no build step. Styles follow the Figma "Minimal" design tokens. |
| `test/` | `node --test` suites for the ledger, the API and the client's formatting. |

```sh
npm test
```

The v1 spec is kept in `docs/v1-workflows.md` for reference.
