# monee.

**Your money, on your computer, and nowhere else.**

monee is a calm, private money ledger. No sign-up, no bank linking, no cloud, no ads, no tracking. Open it, see what you have, log what changed, close it. That's the whole idea.

It's for anyone who wants to keep an eye on their money without handing their financial life to an app company: students on an allowance, freelancers with uneven income, or anyone who just likes knowing where it all went.

## Get started in a minute

You need **Node.js 22.13 or newer** ([download it here](https://nodejs.org)). monee uses Node's built-in SQLite, so there's nothing else to install.

### Install

```sh
npm install -g @rryayaw/monee
```

Then, whenever you want to use it:

```sh
monee
```

monee opens in your browser at a local `http://127.0.0.1:<port>` address. Press `Ctrl+C` in the terminal when you're done.

### Or try it without installing

```sh
npx @rryayaw/monee
```

`npx` downloads monee into a temporary cache and runs it, without adding a `monee` command to your computer. It's handy when:

- **You just want to try it** before deciding to keep it.
- **You can't install global packages**, for example on a work or school computer where you don't have permission.
- **You'd rather not keep anything installed**, and don't mind typing `npx @rryayaw/monee` each time.

Either way your ledger is saved in the same place (see [Your data, your responsibility](#your-data-your-responsibility)), so you can start with `npx` and install later without losing anything.

---

## Why monee

- **Private by design.** Everything lives in a single file on your own machine. Nothing is sent anywhere, ever.
- **Nothing to install.** One command, no packages, no build step. If you have Node.js, you're ready.
- **Fast to use.** Log a coffee in a couple of taps. Confirm rent when it's paid. Done.
- **Your dashboard, your way.** Put the numbers you care about up front: one big figure, a few side by side, or a stack you swipe through.
- **Honest numbers.** Your starting balance isn't counted as income, and recurring bills don't touch your balance until you say they're paid.
- **Your data, your way.** Download a full backup or export every entry as CSV whenever you like.
- **Works in your currency.** Pick any currency and number format, from `$1,234.56` to `Rp 1.234,56`.

### Update or remove

```sh
npm install -g @rryayaw/monee@latest   # update to the newest version
npm uninstall -g @rryayaw/monee        # remove the app
```

Uninstalling removes the app, not your ledger. Your data stays in its folder until you delete it.

### Options

| Command | What it does |
| --- | --- |
| `monee --no-browser` | Starts without opening the browser. |
| `MONEE_PORT=4517 monee` | Uses a fixed port instead of a random one, so you can bookmark it. |
| `MONEE_DATA_DIR=/some/folder monee` | Keeps your ledger in a folder you choose. |

## What's inside

monee is a binder with four tabs. Each has a compact layout and a full-page layout, switched with the button at the top right.

- **Home:** your numbers up front, quick Purchase and Income buttons, what's coming up, a daily spending chart against your allowance, and your latest entries.
- **Log:** add a purchase or income with a category, date, time and note, or switch to **Recurring** to add rent, pay or a subscription. Confirm recurring items when they're paid, and edit or undo anything you logged today.
- **History:** pick any month from a list, or a custom date range, to see totals, spending or income by category, and every entry grouped by day, with search and filters.
- **Settings:** currency and conversion rates, starting balance, Home numbers, monthly allowance, categories, backups, and Delete all.

### Make Home yours

Tap the label above Home's big number (or go to Settings → Home numbers) to choose what you see. Tick any of six numbers (balance, allowance left, spent, earned, net this month and net since you started), pick which one is the main one, and choose a layout:

| Layout | What it looks like |
| --- | --- |
| **Single** | One big number. Clean and simple. |
| **Spotlight** | Your main number big, the others small underneath. |
| **Tiles** | Every number the same size, two to a row. |
| **Swipe** | One big number at a time. Swipe (or drag, or use the arrow keys) to flip through them. monee remembers where you left off and opens there next time. |

Your choice is saved in your ledger, so it's the same every time you open monee.

### How the money works

- **Your starting balance isn't income.** It sets your balance without inflating your monthly totals.
- **Recurring items wait for you.** Rent and pay show as coming up and only change your balance once you tap Confirm.
- **Categories are yours.** Sensible defaults are included. Add, rename, reorder or remove them; removed ones move their entries to Other.
- **One currency per ledger.** Changing it converts every amount at a rate you confirm first. Rates for other currencies are typed in by you and dated when saved. monee never fetches them.
- **Mistakes are fixable.** Deleting is undoable, and a backup can be restored at any time.

## Your data, your responsibility

monee has **no built-in security of its own**. That's the trade-off for being fully local: there's no company holding your data, but there's also no account, password, encryption or backup service protecting it. **Keeping it safe is up to you.**

Here's exactly what that means:

- **Your ledger is one unencrypted SQLite file**, `ledger.db`:
  - macOS: `~/Library/Application Support/Monee/ledger.db`
  - Windows: `%LOCALAPPDATA%\Monee\ledger.db`
  - Linux: `$XDG_DATA_HOME/Monee/ledger.db` (usually `~/.local/share/Monee/ledger.db`)
- **Anyone who can use your computer, or read that file, can see your finances.** There's no app password or lock screen.
- **There's no automatic cloud backup.** If your disk fails or the file is deleted, the data is gone unless you've saved a backup.

What monee *does* do is stay out of reach of the network. The server only listens on `127.0.0.1` (your own machine), refuses requests addressed to any other host name, and only accepts changes from its own page. It isn't meant to be exposed to the internet or shared over your local network, so please don't put it behind a proxy or port-forward it.

**A few simple habits go a long way:**

1. **Lock your computer** with a password, and turn on full-disk encryption (FileVault on macOS, BitLocker on Windows, LUKS on Linux).
2. **Download a backup regularly** from Settings and keep a copy somewhere safe, such as an encrypted drive.
3. **Treat backups and CSV exports like bank statements.** They contain everything, in plain text.
4. **Keep Node.js up to date** so the runtime monee depends on gets security fixes.

monee is provided as is, with no warranty (see [License](#license)). You're in charge of your own data, and that's the point.

## For developers

Plain JavaScript, no framework, no dependencies.

| Path | What's there |
| --- | --- |
| `cli.js` | Opens the ledger, starts the server, opens the browser. |
| `ledger/` | The ledger itself, one file per area (entries, recurring, categories, settings, rates, summary, history, backup), plus schema migrations. |
| `server/` | The JSON API under `/api` and the static file server for `public/`. |
| `public/` | The app: plain ES modules and CSS, no build step. Styles follow the Figma "Minimal" design tokens. |
| `test/` | `node --test` suites for the ledger, the API and the client's formatting. |

To run it from source:

```sh
git clone https://github.com/rryayaw/monee.git
cd monee
npm start   # run the app
npm test    # run the tests
```

## License

[MIT](LICENSE). Use it, change it, share it; just keep the copyright notice.
