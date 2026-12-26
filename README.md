# Monexa

A personal finance app for one person: spending, credit cards, installments, budgets and accounts, in Turkish and English. It installs on a phone like an app, has planning screens for a computer or tablet, opens offline and syncs through its own small Cloudflare backend.

Built with **React 19, TypeScript, Vite, Tailwind CSS v4, Cloudflare Workers and D1 (SQLite)**.

> There is no public demo, because every copy holds one owner's data. You can run it on your computer with [sample data](#run-it-locally).

## Screenshots

All data shown is made up (`npm run demo:local`).

### On a computer

![Home page with the money you can use, card debt, a 90-day cash forecast, spending by category and the payments of the next 30 days](docs/screenshots/home.jpg)

| Planning | Table |
| :---: | :---: |
| ![Cash forecast with its lowest point and a summary for each month](docs/screenshots/plan.jpg) | ![Table of all entries with search, filters and check boxes](docs/screenshots/table.jpg) |

### On a phone

| Transactions | Statistics | Budget | Accounts |
| :---: | :---: | :---: | :---: |
| ![Daily list of transactions](docs/screenshots/transactions.jpg) | ![Spending by category as a pie chart](docs/screenshots/stats.jpg) | ![Monthly budgets with progress bars](docs/screenshots/budget.jpg) | ![Accounts with assets, liabilities and total](docs/screenshots/accounts.jpg) |

## Features

- **Transactions:** daily, calendar, monthly and summary views, with search, filters, bookmarks and recurring entries.
- **Credit cards and installments:** separates the billed balance from what is still to come, and splits a purchase into monthly installments that add up to the exact cent.
- **Statistics and budgets:** spending by category with drill-down, trends, and monthly budgets with a marker for today, suggestions from past months and an optional carry-over.
- **Several currencies:** each entry keeps the exchange rate it was saved with. Central bank rates and the price of gold can update once a day.
- **Planning, on a computer or tablet:** a home page, a cash forecast for 30 to 365 days, regular payments found in past entries, "Can I buy it?" with installments, and savings goals.
- **Table, on a computer or tablet:** filter, sort and change many entries at once with the keyboard, and compare an account with the bank's Excel or CSV file.
- **Balance check:** set an account to what the bank shows today, or record a card payment.
- **Receipt scan:** a photo is read by Workers AI and turned into one expense per category after you check the lines. The photo is not stored.
- **Import and export:** JSON backups, and `.xlsx` / `.csv` files, including exports of the Money Manager app.
- **Claude connection:** the backend is also an MCP server, so Claude can look things up or add entries. The owner sets how much it may do, from view only to full access, or turns it off.

## How it works

```mermaid
flowchart LR
  APP["React app<br/>local copy, opens offline"] -->|"changes since the last sync"| WORKER["Cloudflare Worker"]
  CLAUDE["Claude (MCP)"] -->|"OAuth 2.1 + PKCE"| WORKER
  WORKER --> D1[("D1 database")]
  WORKER -->|"receipt photo, not stored"| AI["Workers AI"]
  WORKER -->|"once a day"| RATES["Exchange rates<br/>frankfurter.dev"]
```

- **Sync:** the app sends only what changed, together with the revision it is based on. If another device was faster, the Worker refuses the change, and the app loads and merges. When the same entry was changed on both devices, it asks which version to keep.
- **Sign-in:** there is one owner and one password, kept as a salted PBKDF2 hash. Sessions use an `HttpOnly`, `SameSite=Strict` cookie. Wrong passwords are limited per network and in total.
- **Money logic:** balances, installments and currency conversion are pure functions in `src/utils/`, covered by unit tests. Forecasts and regular payments are worked out on the device and never saved.

## Run it locally

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
npm ci
cp wrangler.example.jsonc wrangler.jsonc
npm run migrate:local
npm run password:local     # choose a password for the local database
npm run demo:local         # optional: replaces the local data with sample data
npm run build
npm run dev:worker         # http://127.0.0.1:8787
```

Your data stays on your computer. The Worker only downloads exchange rates, and that can be turned off under More (it is off in the sample data). Only the receipt scan runs on Cloudflare and needs `npx wrangler login`; without an account, remove the `ai` line from `wrangler.jsonc`.

To work on the interface, keep the Worker running and start `npm run dev` in a second terminal.

## Tests

```bash
npm run lint     # type check
npm test
npm run build
```

The tests cover accounting, planning, money formats, sync, backups and imports. Sign-in, saving and Claude's access run against the real migrations in an in-memory SQLite, and the service worker against a fake cache. The interface has no automated tests yet.

## Deploy your own

```bash
npx wrangler d1 create monexa-db                      # put the id into wrangler.jsonc
npx wrangler d1 migrations apply monexa-db --remote
npm run build
npx wrangler deploy
npm run password                                      # choose a long password that you use nowhere else
```

The optional 4-digit PIN only hides the screen; the local copy in the browser is not encrypted.

## How it was built

I decided what the app should do and how it should behave, and built it with AI coding tools. The rules they follow are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
