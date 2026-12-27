# Changelog

What is different in each version of CostWire. Before 1.0, a new version may change how things work. When it does, this page says so.

## 0.1.12 (December 27, 2026)

**Try a new subscription price before you charge it.** The redesigned CostWire dashboard brings sales, costs and contribution together for each project.

- Follow the money from sales to fees and expenses. Choose a layout, switch projects and pause animation in Money flow.
- Open [Simulator](docs/financial-tools.md#scenarios) and preview a price change for one tier. Compare the first month, year one and break-even with saved scenarios. Applying a preview changes only the model.
- Review possible savings, allocate monthly costs to customers and compare scheduled payments with accrued expenses. Generate reports for closed periods and opt in to local desktop alerts.
- Compare statements from CSV, JSON or reviewed PDF text. Give a local MCP client read-only access to selected projects and tools.
- Projects with expenses and no recorded revenue now show their costs while sales and contribution remain unknown. A fully refunded sale still counts as zero sales.

**Upgrading from 0.1.110?** This is the next release. Choose **v0.1.12** explicitly because numerical version sorting places it below 0.1.110. The database format is unchanged. [Make a backup](docs/backup.md) before switching versions.

## 0.1.110 (December 24, 2026)

**Find out why your bill changed.** This release includes all changes since the last public version, 0.1.107.

- Open an unusual spending alert to see when the increase began, what a typical day costs and which accounts, keys or models contributed.
- Compare two periods in **Spend → What changed** or run `costwire why --demo` with sample data. When the provider reports quantities, CostWire separates usage changes from unit price changes. Missing information stays visible. [How it works](docs/accounting.md#more-used-or-a-higher-price)
- Twilio now counts recorded minutes. Comparing two projects works even when a charge and refund cancel out.
- Older Resend data imported from 0.1.0 now marks days outside the available 30-day history as unknown. Imported charge files can count for those days. Recorded emails and costs are unchanged.

**Before upgrading**, keep a backup. On first start CostWire backs up and converts your database. Earlier versions need the pre-upgrade backup to open your data. [Update and rollback instructions](docs/installation.md#update)

## 0.1.109 (December 24, 2026)

- **Twilio's recorded minutes** are counted now. Twilio calls them something else than its documentation says, so they were left out.
- **What changed** no longer fails when a charge and its refund for the same thing cancel out in two projects.

## 0.1.108 (December 24, 2026)

- **An alert about unusual spend says what went up.** Open one, and you see which account, key and model it came from, what each of them usually costs, when it began, whether it goes on, and how sure all of that is. The parts add up to the whole increase, and what could not be read is shown as unknown. [How it is worked out](docs/accounting.md#what-went-up)
- **More used, or a higher price?** For the providers that say how much was used, CostWire now keeps that next to the amount and tells the two apart. [How it is worked out](docs/accounting.md#more-used-or-a-higher-price)
- **Compare any two periods.** Click **What changed** on the page **Spend**: which project, model or key a difference came from, and why.
- **`costwire why`** says all of this in the terminal. [How to use it](docs/commands.md#why)
- **The API** has it as [`GET /alerts/:id/investigation`](docs/api.md#get-alertsidinvestigation) and [`GET /spend/changes`](docs/api.md#get-spendchanges).
- **Your data is converted** the first time you start this version, after a backup. An older version cannot open it any more. [Going back](docs/installation.md#go-back-to-an-older-version)
- **The [roadmap](ROADMAP.md)** begins with the twelve main features that come next.

## 0.1.107 (December 23, 2026)

This first public release brings 25 provider integrations, CSV imports and a local dashboard for tracking costs by project. You can try it with sample data before you connect an account.

CostWire now labels the seven integrations tested with live accounts — OpenAI, Claude, Twilio, OpenRouter, DeepSeek, ElevenLabs and Resend. Live testing does not guarantee that every invoice will match.

## 0.1.106 (December 23, 2026)

- **Your own start page can show the dashboard** inside it, when you name that page in `COSTWIRE_FRAME_SITES`. [How](docs/configuration.md#inside-a-page-of-your-own)
- **The README has a prompt** that lets your coding agent set CostWire up.

## 0.1.105 (December 23, 2026)

The accounting, the storage and the dashboard are new. Data from 0.1.0 comes along by itself. The numbers between 0.1.0 and this one were never released.

Seven providers were read with real accounts of the maker, and for five of them the costs matched what the maker had compared with the real ones. If you connect one, please [tell us whether a finished month matches](CONTRIBUTING.md#a-number-is-wrong).

### New

**Costs**

- **25 providers** instead of 10. New are Google Cloud with Gemini, AWS, Cloudflare, DigitalOcean, Vercel, Railway, Supabase, MongoDB Atlas, GitHub, Stripe, fal.ai, Replicate, Runpod, xAI, Together AI and Deepgram. [What each one can show](docs/providers.md).
- **Any other bill as a CSV file.** You see how CostWire understands the file before it counts anything. It recognizes charges it already has, and you can take a file out again. [Importing](docs/importing.md).
- **Several accounts of one provider**, each with its own key, balance and history. Replacing a key keeps the history. You can pause, disconnect or erase an account.
- **Fixed costs** such as domains, plans and seats, with trials, price changes and pauses.
- **Revenue**, if you want it, from Stripe or entered by hand, next to what each project costs.
- **One currency for everything**, if you want it, at the European Central Bank's rate of each day.

**Understanding them**

- **Projects you can shape.** Assign costs one by one or many at once, split one between projects by percentage, merge projects, and undo all of it. You see which past amounts move before they do. [Projects](docs/projects.md).
- **Every amount can be opened**, down to the lines behind it, with how it is known, when it was read and what changed since.
- **Budgets** for everything, a provider, an account or a project, each with a forecast.
- **Alerts** for low balances, budgets, unusual days, forgotten servers, renewals, corrected bills and more. They are worked out on your computer and stay in the dashboard.
- **Reports** you can print, or export as CSV or JSON.
- **The logo of every provider** next to its name.

**Running it**

- **A demo** with invented data that you can click through and change. It never touches your data, your keys or a provider.
- **Keys in the credential store of your system**: encrypted for your Windows account, in the macOS keychain, or in the keyring on Linux. They can stay in the environment too.
- **Backups** every week and before anything that removes data. You can go back to each of them, even when the data is damaged. `costwire doctor` checks the data. [Backup and restore](docs/backup.md).
- **A command line** that covers all of this, and [a local API](docs/api.md) for your own scripts.
- **More ways to run it:** a download that includes Node, a package file for npm, the source code or Docker. It can start when you sign in. CostWire is not in the npm registry yet. [Installation](docs/installation.md).

### Changed

- **Node 22.16 or newer** is needed, for the database that comes with it. The downloads include Node.
- **Data** is kept in an SQLite database, `costwire.db`, instead of JSON files.
- **The data folder:** an installed CostWire keeps its data in [your own data folder](docs/configuration.md#the-data-folder). A source checkout that has a `data` folder goes on using it.
- **`costwire sync`** ends with exit code 1 when an account could not be read. Before, it was always 0. Its option `--days` no longer does anything, because CostWire knows how far back each provider can be read.
- **`report` and `sources`** print a new layout. `report --csv` without the name of a report still prints the table of 0.1.0: dollars before credits, without fixed costs. `report projects --csv` and the other reports have the exact amounts.
- **`npm run demo`** opens the demo instead of writing files into a folder.
- **`COSTWIRE_PORT`** sets the port. `PORT` still works.
- **The API:** `/api/connections` and `/api/settings` are gone. [The new API](docs/api.md) takes their place. `/api/overview`, `/api/data` and `/api/sync` answer as before.
- **Inception** is no longer a provider. It closes its API on December 28, 2026, and never had a way to ask for costs.

### Corrected

These gave wrong numbers in 0.1.0:

- **A new key could look like spend.** Replacing the key of an account with $100 by the key of one with $20 counted $80 as spent. Balances of two accounts are never compared any more.
- **A credit from one provider paid for another.** An unused Claude credit lowered the forecast for OpenAI. A credit now only covers its own provider, account or project.
- **Different names became one project.** 東京 and 大阪, `A+B` and `AB`, Café and Caf, or C++, C# and C were counted together. Each has its own project now.
- **A day with a top-up looked complete.** A balance that went from $17 to $10 to $14 was shown as $7 spent, and the time it would last was based on that. It is at least $7, so the day is now marked as a minimum and left out of the average.
- **A gap became daily facts.** $90 less after nine days without a reading was shown as $10 on each day, without saying that this was a guess.
- **Days that could not be read counted as zero** in averages and forecasts. They are unknown now, and the page says which ones.
- **A change of currency between two readings** hid what was spent.
- **Forecasts could disagree.** The dashboard, the project cards and the command line each had their own. There is one now. [How it works](docs/accounting.md).
- **Not every key was read-only**, although the documentation said so. Each provider page now says what its key can do, and how to make one that can do as little as possible.

### Known problems

These are not fixed yet.

Amounts:

- **Joining two accounts** can replace a day that was read in full by one that the other account only read in part. The day is marked as incomplete, a backup is made before, and the next reading usually brings it back.
- **Two readings of one prepaid account at the same moment** can count spend that never happened, if the answers arrive in the wrong order.
- **What a credit will be used for** is always worked out from the last seven full days, also when you chose "This month so far" for forecasts.
- **A bank export** counts payments with a minus as money you got back. The preview shows it before anything is counted.

Keys, alerts and files:

- **A key pasted on the page of the wrong provider** is sent to that provider in most cases. If that happens, replace the key.
- **Alerts about an erased account** stay in the list, with its name and amounts.
- **A CSV file with semicolons or tabs** is refused when its first line is a title without any. Delete that line.
- **A port that does not exist** and a full disk give a message that does not help. Ports go from 1 to 65535.
- **AWS says "Not read lately"** for most of the day, because it is read only about once a day.

Using the page:

- **With a keyboard or a screen reader**, the focus is lost when you open an amount on the Spend page, when you sort a table, and after some buttons that remove themselves. Going backwards with Shift+Tab, the focus can be hidden behind the bar at the top. Adding a file is not announced.
- **On a phone**, the chosen tab can be out of sight.
- **In high-contrast mode**, you cannot see the color of a project while choosing it.

### Upgrading from 0.1.0

1. Start the new version where the old one ran. It reads `costs.json`, `settings.json`, `keys.json` and `projects.json` once and compares the totals.
2. If you installed CostWire somewhere else, bring the old data folder in yourself:

   ```sh
   costwire import path/to/costwire/data
   ```

The old files stay as they are, so you can still start 0.1.0 with them. [The installation guide](docs/installation.md#from-version-010) has more.

## 0.1.0

The first version, which was not published: a local dashboard and command line for ten providers.
