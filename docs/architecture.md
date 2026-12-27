# How CostWire is built

This page helps you find your way in the code, so you can read it, check it or change it. Each source file also begins with a comment that says what it is for.

- [The parts](#the-parts)
- [Reading an account](#reading-an-account)
- [Showing a number](#showing-a-number)
- [Money, days and what is not known](#money-days-and-what-is-not-known)
- [The database](#the-database)
- [The server and the page](#the-server-and-the-page)
- [The demo](#the-demo)
- [Tests](#tests)
- [Why it is like this](#why-it-is-like-this)

CostWire is one Node.js program without dependencies. It keeps its data in SQLite, a database that comes with Node, and serves a page to your browser from your own computer. There is no build step: the files in the repository are the files that run.

## The parts

```mermaid
flowchart LR
  P[Providers] -->|HTTPS| A[src/providers<br>one adapter each]
  A --> S[src/sync]
  F[CSV files] --> U
  S --> D[(SQLite<br>src/store)]
  D --> B[The book<br>src/store/book.mjs]
  E[src/engine<br>arithmetic only] --- B
  B --> U[src/app<br>everything you can ask or do]
  U --> D
  U --> W[src/server] --> V[public<br>the page]
  U --> C[src/cli]
```

An adapter is the file that knows how to talk to one provider.

| Folder | What it does | What it never does |
|---|---|---|
| `src/engine` | Money, days, balances, credits, forecasts. Plain functions | Read a file, use the network, know a provider |
| `src/store` | The database: format, upgrades, backups, saving what was read, and the book | Decide what a number means |
| `src/providers` | One file per provider: which key it needs, what it asks, how the answer becomes charges | Send a request on its own. It gets an HTTP client that only knows its hosts |
| `src/sync` | That HTTP client, and reading the accounts | |
| `src/secrets` | The credential stores of Windows, macOS and Linux | Put a key anywhere else |
| `src/app` | One function for everything you can ask or do | Format text for a screen |
| `src/server` | Who may talk to CostWire, the API, the files of the page, and the schedule | Work out a number |
| `src/cli` | The same functions, as commands | Work out a number |
| `src/demo` | Invented data | Touch real data, keys or the network |
| `public` | The page. It formats what the API says | Work out a number |

## Reading an account

1. `src/sync/run.mjs` decides which days to ask for. The first time, that is as much history as the adapter reads. Later it is this month and the days that may still change, and about three months once a week. All providers are read side by side, up to three accounts of each, so a slow one does not hold up the others.
2. The adapter asks its provider. It returns charges, balances and limits, **and which days it really covers**. The newest days come first. An account has three minutes. What does not fit, or fails, is tried again with the next reading.
3. `src/store/ledger.mjs` saves everything in one transaction. The new charges replace what was stored for the covered days. So reading a day twice changes nothing, and a charge the provider took back disappears. If the total of a finished day changed, the old total is kept as a revision.
4. For accounts that only show a balance, spend is worked out from the readings, by the rules in `src/engine/balance.mjs`.

What happens when something fails:

| What fails | What CostWire does |
|---|---|
| The key is refused, or nothing about the last days can be read | Saves nothing |
| An old month or a list of names | Saves the rest. The account says what is missing and why |
| An answer is known to be incomplete | Never replaces a day that was read in full |
| A day was never read | It stays unknown. It is never written down as zero |

## Showing a number

Everything starts with **the book** (`src/store/book.mjs`). It holds all charges of a period as a list of cells, one for each day, source, unit, kind and certainty. A source is what a bill is split by, such as a project or a key at the provider. The book is made in a fixed order:

1. Read the ledger, which is where the charges are stored.
2. Give each cell to its project or projects.
3. Add what is still to be expected.
4. Apply credits.
5. Add fixed costs.
6. Convert currencies, if you chose one.

A total is a sum over cells. A breakdown is the same cells, grouped in another way. That is why the parts add up to the total on every page, in the terminal and in every export. Filters are applied last, so what a credit pays for does not depend on what you are looking at.

[How the numbers are worked out](accounting.md) explains the rules.

## Money, days and what is not known

**Money** is a `BigInt` of billionths of a unit, from the text a provider sends to the text the page shows. `Number` is only used to draw charts. `split()` divides an amount so that the parts add up to it exactly.

**Days** are UTC, written `2026-12-05` and compared as text. No time zone or daylight saving can shift one.

**Not known** is a state of its own. Every account has a record of which days were read and how completely (`src/engine/coverage.mjs`). A total that touches a missing day says so. An adapter that finds no amount has to throw an error or report a gap, never return zero.

**What can be worked out is not stored.** The database keeps what was read and what you entered. Forecasts, totals and what a credit paid for are calculated each time. There are two exceptions: spend worked out from balances, and charges from files. Both are stored as charges, and always made again as a whole from the readings and lines they come from.

**Charges stay in memory** between questions, a month at a time and up to a limit. Any change to the data drops what was kept. So there are no stored totals that could disagree with the charges. [How fast it is](performance.md) has measurements.

## The database

`src/store/schema.mjs` has the format as a list of migrations, which are steps from one version of the format to the next. An older database is copied and then upgraded. One from a newer version is refused.

| Tables | What is in them |
|---|---|
| `accounts`, `credentials`, `account_sync`, `syncs` | Accounts, **where** their keys are, and what each reading did. Never a key |
| `loose_keys` | Where a key is that no account needs any more, until it is really deleted |
| `sources`, `source_names`, `entries`, `coverage`, `revisions` | The ledger: what was charged, for what, how much was used if the provider said it, which days are known, and what changed later |
| `readings`, `balance_events` | Balances and top-ups |
| `projects`, `assignments`, `project_rules`, `changes` | Which project a cost belongs to, since when, and how to undo it |
| `credits`, `budgets`, `expenses`, `revenue`, and the tables that belong to them | What you entered |
| `alerts`, `alert_history` | What was found, and what you did about it |
| `imports`, `import_lines` | Files, line by line |
| `fx_rates`, `settings`, `meta`, `locks` | Exchange rates, settings and internal notes |

SQLite runs in WAL mode, which lets one program read while another writes. Two copies of CostWire can use one database: each account is saved in one transaction, and a lock keeps them from reading the same account at once.

Amounts are 64-bit integers, which is more than a JavaScript number can hold. CostWire reads them in two halves (`partsSql` and `fromParts`). Never use `SELECT *` on a table with amounts.

## The server and the page

The server listens on `127.0.0.1` and `::1`, so only your own computer reaches it. In a container it listens on every address the container has, and needs an access token. `src/server/guard.mjs` checks each request first: the host name, where it came from, and its content type. [Who can open the dashboard](privacy.md#who-can-open-the-dashboard) has the reasons. With an access token, `src/server/sessions.mjs` knows which browsers are signed in.

The overview and project dashboard share `src/app/dashboard.mjs`. It reuses the ledger, revenue cells and contribution calculation. Running and individual points carry their own coverage markers. Both sides of the money flow must balance in whole billionths. A loss adds a shortfall on the funding side, leaving sales unchanged. Chart coordinates use floating point only after the amounts are computed. The price explorer recalculates a copy of the selected tier with `previewPrice` and the shared simulation engine. Project and date scope travel in the address. The browser keeps presentation preferences in local storage.

`src/server/api.mjs` is a table of routes. Each names the function of `src/app` that answers it. [The API](api.md) describes them all. Three addresses from version 0.1.0 (`/api/overview`, `/api/data` and `/api/sync`) are frozen, because other programs use them.

The page is written in plain JavaScript modules with [Preact](https://preactjs.com) and [HTM](https://github.com/developit/htm). Both are part of the repository. The page formats money with the same `src/engine` files the server uses. The CSS layers cover the base, controls, charts, pages, financial tools and print layouts. The scenario editor uses the same pure engine as the CLI. Versioned financial records share SQLite transactions and backups with the existing settings table.

Rules for how the page looks and behaves:

- **Color means something, or it is not there.** Projects and states have colors. Other charts are drawn in ink. Money coming in is blue.
- **Services have their own logo**, in the colors of its owner and always next to the name. A service without one, such as one known only from files, has two letters.
- **Every chart can be read with the keyboard and as a table.**
- **One axis, always from zero.** Two things with different scales get two charts.
- **Opening the page never starts a reading.** You do, or the schedule does.

## The demo

`src/demo` answers in place of the providers. The same code that saves real answers saves these, into a database in memory. So the demo shows what CostWire does with such data. Its clock stands still, so the same moment always gives the same demo: `costwire demo --now 2026-12-18T15:30:00Z`.

## Tests

`npm test` runs all tests with Node's own test runner, in less than a minute and without contacting a provider.

| Folder | What is tested |
|---|---|
| `test/engine`, `test/store`, `test/app` | The numbers. Expected amounts are written by hand |
| `test/providers`, `test/sync` | Every adapter, against made-up answers in the documented format, and how accounts are read |
| `test/secrets` | The credential stores, and that a planted key turns up nowhere else |
| `test/server`, `test/cli` | Requests from the wrong place, real processes, what commands print |
| `test/ui` | The real page with a real server, in a small stand-in for a browser |
| `test/demo` | That the demo has something of everything and touches nothing real |
| `test/docs` | That the documentation fits the code: commands, options, variables, routes, examples, links |
| `test/scripts` | The scripts that make a release |

The tests do not check how things look. Before a release, a person goes through the demo at several widths, in both themes and with the keyboard.

| Script | What it does |
|---|---|
| `scripts/package.mjs` | Makes the files of a release |
| `scripts/check-package.mjs` | Unpacks or installs one of them in an empty folder and uses it |
| `scripts/bench.mjs` | Measures speed with a lot of made-up data |

## Why it is like this

**SQLite instead of JSON files.** Version 0.1.0 kept a JSON file. Two programs writing at once could lose data, and a crash could cut the file off. SQLite prevents both, and Node includes it.

**No framework to install, no build step.** Anyone can read what runs, and a security review ends at the repository. Preact and HTM together are 17 KB.

**Not Electron.** It would give CostWire a window of its own, but also a second browser to download and keep up to date. Chrome and Edge can open the page as an app, and the downloads only include Node.

**The Node in the downloads is not changed.** It could be combined with CostWire into one file. That file would lose the signature of the people who made Node.

**In a container there is no start without a token.** A program there has to answer requests from outside the container, so "only this computer" does not protect it.

**Local alerts.** The optional desktop helper receives event categories. It receives monthly figures only when a tray or floating overview is enabled. The scheduler also prepares financial reviews when enabled. There is no email transport.

**Agent access.** The stdio entry point opens a separate read-only database connection, skips normal account startup and checks project and tool grants. Its output is limited to financial projections and summaries. The dashboard and CLI share planning, calendar, report and invoice calculations in `src/app`.
