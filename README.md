<div align="center">
  <img src="./public/favicon.svg" alt="monee logo" width="72" height="72">

# monee.

**Your money, on your computer, and nowhere else.**

<p align="center">
  <a href="https://www.npmjs.com/package/@rryayaw/monee"><img src="https://img.shields.io/npm/v/@rryayaw/monee?label=npm&color=2563eb" alt="npm version"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@rryayaw/monee?color=111111" alt="Node.js version"></a>
  <a href="./package.json"><img src="https://img.shields.io/badge/dependencies-0-2563eb" alt="Zero dependencies"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111" alt="License: MIT"></a>
</p>
</div>

monee is a calm, private money ledger that runs on your own computer. There's no sign-up, no bank linking, no cloud, no ads and no tracking. Everything is kept in one file on your disk. Open it, see what you have, log what changed, close it.

```bash
npm install -g @rryayaw/monee
monee
```

Needs [Node.js](https://nodejs.org) 22.13 or newer. More in [Quick start](#quick-start). New to the terminal? Follow the [step-by-step setup](#never-used-a-terminal).

<div align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#your-data-your-responsibility">Your data</a> ·
  <a href="#for-developers">For developers</a> ·
  <a href="https://www.npmjs.com/package/@rryayaw/monee">npm</a>
</div>

> [!IMPORTANT]
> monee has **no encryption or cloud backup**, and its optional app password only locks the screen. Anyone who can read the files on your computer can read your ledger. Read [Your data, your responsibility](#your-data-your-responsibility) before you start.

---

## What is monee

<div align="center">
  <img src="./assets/home.png" alt="monee Home on a phone: balance, allowance left, coming up and a spending chart" width="260">
  <img src="./assets/history.png" alt="monee History on a phone: a wall calendar with each day shaded by what was spent, and the latest entries below" width="260">
  <img src="./assets/phone.png" alt="Turning on phone access: a QR code to scan with your phone's camera" width="260">
</div>

<p align="center"><sub>Home, History and phone access, on a phone. All amounts are made up.</sub></p>

monee is for anyone who wants to keep an eye on their money without handing their financial life to an app company: students on an allowance, freelancers with uneven income, or anyone who just likes knowing where it all went.

<a id="features"></a>**What you get:**

- **Private by design** - your ledger is one file on your machine. monee only uses the internet if you turn on company logos, which are off to start with.
- **On your phone too** - open it on your phone over [Tailscale](#use-it-on-your-phone), a private network between your own devices, and add it to your Home Screen like an app.
- **Optional app password** - lock monee with a password, no account needed. It locks again after it sits idle.
- **Nothing extra to install** - one command, no packages, no build step. If you have Node.js, you're ready.
- **Fast to use** - log a coffee in a couple of taps, confirm rent when it's paid, done.
- **Your dashboard, your way** - one big number, a few side by side, or a stack you swipe through.
- **Honest numbers** - your starting balance isn't counted as income, and recurring bills don't touch your balance until you say they're paid.
- **Any currency** - pick your currency and number format, from `$1,234.56` to `Rp 1.234,56`.
- **Your data stays yours** - download a full backup or export every entry as CSV whenever you like.

## Quick start

You need **Node.js 22.13 or newer** ([download it here](https://nodejs.org)).

```bash
npm install -g @rryayaw/monee
monee
```

monee opens in your browser at a local `http://127.0.0.1:<port>` address. Press `Ctrl+C` in the terminal when you're done.

**What this gives you:**

- A `monee` command you can run any time.
- A new, empty ledger, with a short setup for your currency, starting balance, monthly allowance and an optional app password.
- The app in your browser, served only to your own computer.

### Never used a terminal?

No problem. This takes about five minutes, and you only do it once.

<div align="center">
  <img src="./assets/setup.gif" alt="Step-by-step setup on a Mac: download the Node.js installer from nodejs.org and click through it, open Terminal with Command and Space, type npx @rryayaw/monee and press Return twice, then answer monee's four setup questions. All amounts are made up." width="800">
</div>

1. **Get Node.js**, the free program monee runs on. It also gives you `npx`, the command in step 3, so you can't skip it. Go to [nodejs.org/en/download](https://nodejs.org/en/download), scroll past the code and click **macOS Installer (.pkg)** (on Windows, **Windows Installer (.msi)**). Open the file and click **Continue** (on Windows, **Next**) until it's done. Your Mac may ask for its password.
2. **Open Terminal.** On a Mac, press **⌘ Command** and **Space** together, type `Terminal` and press **Return**. On Windows, press the **Start** key, type `cmd` and press **Enter**.
3. **Start monee.** Type `npx @rryayaw/monee` and press **Return**. The first time, it asks `Ok to proceed? (y)`: press **Return** again. monee opens in your browser.
4. **Answer four questions:** your currency, how much money you have now, a monthly allowance and an app password. The last two are optional, and you can change any of them later in Settings.

Next time, open Terminal and type the same command. Keep the Terminal window open while you use monee, and close it when you're done. Everything you've logged stays saved.

### Try it without installing

```bash
npx @rryayaw/monee
```

`npx` downloads monee into a temporary cache and runs it, without adding a `monee` command. It's handy when you just want to try it, can't install global packages (on a work or school computer, for example), or would rather not keep anything installed. Your ledger is saved in the same place either way, so you can start with `npx` and install later without losing anything.

## How it works

1. **`monee` starts a small server** on `127.0.0.1`, your own computer only.
2. **It opens the app in your browser.** The page talks only to that server.
3. **Everything you log is saved straight away** to `ledger.db`, a single SQLite file in your data folder.
4. **When you close the terminal**, the server stops. Your ledger stays where it is until you next run `monee`. (With [phone access](#use-it-on-your-phone) on, monee keeps running in the background instead.)

Nothing in that loop leaves your machine. There are no accounts, update checks, analytics or exchange-rate lookups.

## The four tabs

monee is a binder with four tabs. On a computer, each has a compact layout and a full-page layout, switched with the button at the top right. Phones always use the compact one.

| Tab | What it's for |
| :--- | :--- |
| **Home** | Your numbers up front, quick Purchase and Income buttons, what's coming up, a daily spending chart against your allowance, and your latest entries. |
| **Log** | Type an amount and tap Log; the category, date, time and note are optional. Things you've logged before are suggested as you type, and **Log it again** repeats one. Or switch to **Recurring** to add rent, pay or a subscription. Confirm recurring items when they're paid, with another amount or date if this one was different, and edit or undo anything you logged today. |
| **History** | Two calendars. **History** shades each day by what you spent, leaving recurring bills out, and marks income. **Recurring** shows bills and pay: confirmed, overdue and still to come, up to two years ahead, with company logos if you [turn them on](#company-logos). **More detail** has everything for any month or date range, with totals, how this month compares with the last one, categories you can tap to see their entries, search, filters, and a CSV export of just what you're looking at. |
| **Settings** | Four sections: **Money** (currency and rates, starting balance, monthly allowance, categories), **Display** (hide balance, Home numbers), **Security** (app password, lock timer, phone access) and **Data** (CSV export, backup, daily copies, restore, delete all). |

### Make Home yours

Tap the label above Home's big number (or go to Settings → Display → Home numbers). Tick any of six numbers (balance, allowance left, spent, earned, net this month and net since you started), pick the main one, and choose a layout:

| Layout | What it looks like |
| :--- | :--- |
| **Single** | One big number. Clean and simple. |
| **Spotlight** | Your main number big, the others small underneath. |
| **Tiles** | Every number the same size, two to a row. |
| **Swipe** | One big number at a time. Swipe, drag or use the arrow keys to flip through them. monee opens where you left off. |

Your choice is saved in your ledger, so it's the same every time you open monee.

Home's numbers start hidden, so nobody glancing at your screen sees them. Tap the eye next to the label to show them; they hide again the next time you open monee. To always show them, turn off Settings → Display → Hide balance on Home.

### Company logos

Recurring items show as tiles with two letters. To see logos for companies like Netflix or Spotify instead, turn on **Settings → Display → Company logos in Recurring**. It's off to start with, because it's the only thing monee uses the internet for.

- monee gets each logo from that company's own website, once, and saves it in your ledger file. After that it works offline.
- Only companies on [monee's built-in list](./ledger/companies.js) are ever looked up. Any other name, like your landlord's, is never sent anywhere and keeps its letters.
- No amounts, names or account details are sent, but a website can see that your computer visited it, like when you open it in a browser.
- Turning it off removes the saved logos. The setting isn't part of backups.

### How the money works

- **Your starting balance isn't income** - it sets your balance without inflating your monthly totals.
- **Recurring items wait for you** - rent and pay show as coming up and only change your balance once you tap Confirm, on Home or in Log.
- **Categories are yours** - sensible defaults are included. Add, rename, reorder or remove them; removed ones move their entries to Other.
- **Rent doesn't have to eat your allowance** - switch on **Keep out of allowance** for a bill, and it still counts as spent but not against your monthly allowance or the daily chart.
- **One currency per ledger** - changing it converts every amount at a rate you confirm first. Rates are typed in by you and dated when saved.
- **Mistakes are fixable** - deleting can be undone, monee keeps a copy from each of the last seven days something changed, and a backup can be restored at any time.

## How monee compares

| | monee | Cloud budgeting app | Spreadsheet |
| :--- | :---: | :---: | :---: |
| Account or sign-up | No | Yes | Depends |
| Data leaves your computer | Never | Always | If you sync it |
| Works offline | Yes | Usually not | Yes |
| Use it on your phone | Yes, privately over Tailscale | Yes | If you sync it |
| Bank linking | No, by design | Often | No |
| Ready-made dashboard and charts | Yes | Yes | Build your own |
| Recurring bills and allowance | Built in | Built in | Build your own |
| Cost | Free, MIT licensed | Often a subscription | Varies |

## Commands and options

| Command | What it does |
| :--- | :--- |
| `monee` | Starts monee and opens it in your browser. |
| `monee --no-browser` | Starts without opening the browser. |
| `monee phone` | Sets up [using monee on your phone](#use-it-on-your-phone), like Settings → Security → Phone access. `monee phone off` undoes it. |
| `MONEE_PORT=4517 monee` | Uses a fixed port instead of a random one, so you can bookmark it. |
| `MONEE_DATA_DIR=/some/folder monee` | Keeps your ledger in a folder you choose. |
| `MONEE_ALLOWED_ORIGIN=https://my-mac.tail1234.ts.net monee` | Also accepts that address, if you set up phone access yourself instead of with `monee phone`. Comma-separate several. |
| `monee --reset-password` | Turns off the app password if you've forgotten it, then exits. Your ledger isn't touched. |

### Use it on your phone

monee still runs on your computer, and your ledger stays there. Your phone opens it over [Tailscale](https://tailscale.com), a free private network between your own devices. Nothing is reachable from the internet.

1. Install Tailscale on your computer ([download](https://tailscale.com/download)) and on your phone (App Store or Google Play). Sign in on both with the same account.
2. In monee, open **Settings → Security → Phone access** and press **Turn on**. (Or run `monee phone` in a terminal.)

   It needs an app password, starts monee in the background (on a Mac it also starts when you log in), shares it with your Tailscale devices only, and shows a QR code. The first time, Tailscale may ask you to turn on HTTPS for your devices; follow its link, then press Turn on again.
3. Scan the QR code with your phone's camera, then add the page to your Home Screen (Safari: Share → Add to Home Screen; Chrome: menu → Install app).

Your computer has to be awake for the phone to reach it. The app reloads your numbers whenever you switch back to it, so entries made on one device show up on the other. Turn it off in the same place, or with `monee phone off`. While it's on, the app password can't be turned off; `monee --reset-password` turns phone access off too.

### Update or remove

```bash
npm install -g @rryayaw/monee@latest   # update to the newest version
npm uninstall -g @rryayaw/monee        # remove the app
```

Your ledger updates itself the first time a new version opens it. After that, older versions of monee won't open it, so update on every computer you use it on. Uninstalling removes the app, not your ledger: your data stays in its folder until you delete it.

## Your data, your responsibility

monee has **very little security of its own**. That's the trade-off for being fully local: there's no company holding your data, but there's also no account, encryption or backup service protecting it. **Keeping it safe is up to you.**

Your ledger is one **unencrypted** SQLite file, `ledger.db`:

| System | Location |
| :--- | :--- |
| macOS | `~/Library/Application Support/Monee/ledger.db` |
| Windows | `%LOCALAPPDATA%\Monee\ledger.db` |
| Linux | `$XDG_DATA_HOME/Monee/ledger.db` (usually `~/.local/share/Monee/ledger.db`) |

- **Anyone who can use your computer, or read that file, can see your finances.** The optional app password (below) only locks the app's screen; it doesn't encrypt the file.
- **Daily copies stay on the same disk.** monee keeps up to seven in a `backups` folder beside your ledger, so you can go back after a mistake (Settings → Data → Daily copies). They're unencrypted too, and they hold entries you've deleted since. If your disk fails or your computer is lost, they're gone with it unless you've saved a backup somewhere else.
- **monee stays off the network.** It connects to the internet only for [company logos](#company-logos), and only if you turn them on. The server only listens on `127.0.0.1`, refuses requests addressed to any other host name (unless you allow one with `monee phone` or `MONEE_ALLOWED_ORIGIN`), and only accepts changes from its own page. Never forward its port or put it on the public internet. To use it from your phone, use Tailscale as described in [Use it on your phone](#use-it-on-your-phone).

**A few simple habits go a long way:**

1. **Lock your computer** with a password, and turn on full-disk encryption (FileVault on macOS, BitLocker on Windows, LUKS on Linux).
2. **Download a backup regularly** from Settings and keep a copy somewhere safe, such as an encrypted drive.
3. **Treat backups and CSV exports like bank statements.** They contain everything, in plain text.
4. **Keep Node.js up to date** so the runtime monee depends on gets security fixes.

### App password (optional)

You can set an app password on the last step of first launch, or any time in **Settings → Security**. monee then shows a lock screen whenever it opens, after it has sat idle for the time you choose (1, 5, 15 or 60 minutes), and when you press **Lock now**. There's no account: the password lives only on this computer.

- Only a salted **scrypt** hash is stored, never the password itself, and it's never put in backups. Restoring a backup keeps your current password.
- Use at least 8 characters. Long passphrases, spaces and any characters are welcome; very common passwords are refused.
- After 5 wrong tries, each further try has to wait longer, up to 15 minutes.
- Changing or turning off the password needs the current one, and signs out every other browser.
- Downloading a backup or CSV, restoring a backup and deleting all data ask for the password again, unless you entered it in the last few minutes.
- **Forgot it?** Stop monee and run `monee --reset-password`. Anyone who can run that already has your ledger file, which is why the password is a screen lock, not encryption.

monee is provided as is, with no warranty (see [License](#license)).

## For developers

Plain JavaScript ES modules and CSS. No framework, no dependencies, no build step.

```bash
git clone https://github.com/rryayaw/monee.git
cd monee
npm start   # run the app
npm test    # run the tests
```

### Repository structure

```
monee/
├── cli.js        # the monee command: picks the data folder, starts the server, opens the browser
├── cli/          # monee phone: Tailscale setup, the background service and a built-in QR code
├── ledger.js     # opens the ledger and wires its parts together
├── ledger/       # entries, recurring, categories, settings, rates, summary, history, calendars, company logos, backup, daily copies, app password, migrations
├── server/       # JSON API under /api, static files, host and origin checks, lock sessions
├── public/       # the app: views, UI helpers and styles
└── test/         # node --test suites for the ledger, the API, the CLI and the client
```

**Good places to start:**

- [`ledger/schema.js`](./ledger/schema.js) - the database schema and its migrations.
- [`server/routes/`](./server/routes) - every API endpoint, one file per area.
- [`public/views/`](./public/views) - the four tabs and their sheets.
- [`public/styles/tokens.css`](./public/styles/tokens.css) - colours, type and spacing.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/rryayaw/monee/issues). Please don't include real amounts or anything from your own ledger.

## License

[MIT](./LICENSE). Use it, change it, share it; just keep the copyright notice.
