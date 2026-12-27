# The API

CostWire has a local API, so your own scripts can read the same numbers the dashboard shows. This page starts with an example that works, then lists every address.

- [Try it](#try-it)
- [Basics](#basics)
- [Who may ask](#who-may-ask)
- [When something is wrong](#when-something-is-wrong)
- [Asking about spend](#asking-about-spend)
- [Addresses](#addresses)
- [What the answers look like](#what-the-answers-look-like)
- [The addresses of version 0.1.0](#the-addresses-of-version-010)

## Try it

1. [Install CostWire](installation.md), and start the demo. It has invented data, so you cannot break anything.

   ```sh
   costwire demo
   ```

2. In a second terminal, ask for the overview.

   With curl:

   ```sh
   curl "http://localhost:4322/api/v1/overview"
   ```

   With PowerShell:

   ```powershell
   $overview = Invoke-RestMethod "http://localhost:4322/api/v1/overview"
   $overview.headline.month | ForEach-Object { "$($_.unit) $($_.total.net), expected $($_.forecast.net)" }
   ```

   curl prints the whole answer as JSON. The PowerShell lines print this month so far and the forecast, one line per currency or unit:

   ```text
   USD 477.455262, expected 1006.636658747
   EUR 10.39, expected 40.39
   credits 69837, expected 120186.023809524
   emails 16490, expected 29029.797619048
   ```

   Your amounts differ, because the demo moves with the date. For exactly these, and for the examples further down, start it with `costwire demo --now 2026-12-18T15:30:00Z`.

3. For your own data, start `costwire` and use port 4321 instead of 4322.

### A small script

This prints what each project cost last month. Save it as `costs.mjs` and run `node costs.mjs`:

```js
const url = 'http://localhost:4321/api/v1/spend?period=last_month&group=project';
const { rows } = await (await fetch(url)).json();
for (const { name, units } of rows) {
  for (const { unit, total } of units) console.log(name, total.net ?? 'unknown', unit);
}
```

### Changing something

A request that changes something needs the header `Content-Type: application/json`. This adds a fixed cost of $12 a year:

```sh
curl -X POST "http://localhost:4322/api/v1/expenses" \
  -H "Content-Type: application/json" \
  -d '{"name": "Domain", "amount": "12", "currency": "USD", "period": "year", "startsOn": "2026-12-01"}'
```

```powershell
$cost = @{ name = "Domain"; amount = "12"; currency = "USD"; period = "year"; startsOn = "2026-12-01" }
Invoke-RestMethod "http://localhost:4322/api/v1/expenses" -Method Post -ContentType "application/json" -Body ($cost | ConvertTo-Json)
```

The answer has the id of the new entry, such as `{"expense":"exp_demo000040"}`.

## Basics

| What | How it looks |
|---|---|
| Format | JSON, except for the addresses that give you a file. A request that changes something needs `Content-Type: application/json`, even without a body |
| Amounts | Text with up to nine decimals, such as `"12.345678901"`, because a JSON number cannot hold them exactly. Only `used` and `limit` in `quotas` are numbers |
| Units | Each amount has one: a currency code such as `USD`, or what the provider counts, such as `credits` or `emails`. Two units are never added up. Currencies are only converted when you ask with `currency` or chose one in the settings |
| Days | `2026-12-31`. They are UTC days |
| Moments | `2026-12-31T15:30:00.000Z` |
| Ids | Text that stays the same: `acc_…` for an account, `prj_…` for a project. Lines, sources and top-ups have numbers. A source is what a bill is split by, such as a project, a key or a domain at the provider |
| `null` | Unknown, or "does not apply". Never zero |
| Shares | In an answer, millionths: `333334` is 33.3334%. In a request, a percentage |

**The API can still change.** Until CostWire 1.0, an address under `/api/v1` may work differently in a new version. The [changelog](../CHANGELOG.md) says when one does. The [three addresses of version 0.1.0](#the-addresses-of-version-010) stay as they are.

### Who may ask

CostWire answers on your own computer only (`127.0.0.1` and `::1`). It refuses requests from other websites and requests for a host name it does not know. To reach it from another computer, see [Configuration](configuration.md). [Privacy and security](privacy.md#who-can-open-the-dashboard) explains the checks.

Programs on the same computer need no password, unless you set `COSTWIRE_ACCESS_TOKEN`. Then send the token with each request:

```sh
curl -H "Authorization: Bearer $COSTWIRE_ACCESS_TOKEN" "http://localhost:4321/api/v1/state"
```

```powershell
Invoke-RestMethod "http://localhost:4321/api/v1/state" -Headers @{ Authorization = "Bearer $env:COSTWIRE_ACCESS_TOKEN" }
```

No answer ever contains a key.

### When something is wrong

The status is 400 or higher. The answer has a sentence for people and usually a code for programs:

```json
{ "error": "Choose a currency, like USD.", "code": "invalid", "field": "currency" }
```

`field` names the value that was wrong. `ask` is there when CostWire needs a decision first: repeat the request with your `answer`.

| Code | Status | Meaning |
|---|---|---|
| `invalid` | 400 | Something in the request cannot be read |
| `open` | 400 | A file cannot be read before you say more. `field` says what about |
| `already` | 400 | A file with nothing new in it |
| `confirm` | 400 | Erasing an account needs its name, spelled out |
| `unknown_provider` | 400 | CostWire cannot connect to this provider |
| `wrong_key` | 400 | Another kind of key is needed |
| `same_name` | 400 | There is a project with this name already |
| `in_use` | 400 | A project that something still refers to cannot be deleted |
| `memory` | 400 | The demo keeps nothing, so there is nothing to copy |
| `token` | 401 | The access token is missing or wrong |
| `host`, `origin` | 403 | The request came from somewhere else |
| `demo` | 403 | The demo never contacts a provider |
| none | 403 | A read-only copy refuses every change |
| none | 415 | The header `Content-Type: application/json` is missing |
| `storage` | 403 or 503 | The database cannot be written or opened |
| `not_found` | 404 | There is no such thing, or no such address |
| `method` | 405 | The address exists, but not for this method |
| `question` | 409 | A decision is needed. See `ask` |
| `choose_store` | 409 | There is no encrypted place for a key. Choose one yourself |
| `conflict` | 409 | It would clash with something that is there, or is over already |
| `twin` | 409 | A file is about the same days as another account of the same provider |
| `keys` | 409 | The place where keys are kept cannot be opened |
| `too_large` | 413 | The body is too large. The limit is 16 MB for a CSV file, 8 MB for a file with projects, 128 KB for keys and 64 KB for the rest |
| `wait` | 429 | There were too many wrong access tokens. `Retry-After` says for how many seconds none is looked at |
| `refused`, `check_failed` | 422 | The provider refused the key, or did not answer |
| `internal` | 500 | A mistake in CostWire. The window it runs in says more |

### Asking about spend

These parameters go behind the `?` of an address and mean the same everywhere. The lists of addresses name them by group: period, filters, view.

**Period**: one of these. A request with two of them is an error.

| Parameter | Value |
|---|---|
| `period` | `today`, `yesterday`, `7d`, `30d`, `90d`, `month` (when nothing is given), `last_month`, `quarter`, `year`, `last_year`, `12m` |
| `month` | A calendar month, such as `2026-11` |
| `from`, `to` | The first and the last day, both included. Without `to` it goes up to today. `to` alone is that one day |

**Filters**: any of these. Each may be repeated.

| Parameter | Value |
|---|---|
| `project` | A project's id, or `none` for what belongs to no project. The id of a merged project finds the project it went into |
| `account` | An account's id, or `fixed` for fixed costs |
| `provider` | A provider's id, such as `openai`, or `fixed` |
| `source` | The number of a project, key, workspace or domain at a provider, or `fixed` |
| `expense` | The id of a fixed cost |
| `environment` | `production`, `staging`, `development` or `none` |
| `class` | `reported`, `allocated`, `estimated`, `incomplete`, `manual`. [What they mean](accounting.md#how-sure-an-amount-is) |
| `kind` | `usage`, `fee`, `purchase`, `tax`, `discount`, `credit`, `refund`, `adjustment`, `memo`, `fixed`. Lines of the kind `memo` are for information: they are only listed when you ask for them, and in no total |
| `unit` | `USD`, `credits` and so on. Together with `currency`, a converted charge is found by the unit it was in and by the one it is in now |

An unknown id is an error (`not_found`, with the `field`), not an empty answer.

**View**: how to count. What you leave out is taken from your settings.

| Parameter | Value |
|---|---|
| `method` | What a forecast is based on: `recent` (the last seven full days) or `month` (this month so far, seven full days at least) |
| `expenses` | Fixed costs on the day they are `charged`, or `spread` evenly over the time they pay for |
| `currency` | A currency code to convert everything to, or `none` to keep each currency apart |

A parameter CostWire does not know is an error, so a typing mistake cannot give you a wrong number.

## Addresses

All of these start with `/api/v1`. "Takes" lists the parameters of a `GET`, and the fields of the JSON body for everything else. Names in the form of `:id` stand for a value of yours.

### Where things stand

| Address | What it does | Takes |
|---|---|---|
| `GET /state` | The version, today's date, what is set up, how many alerts are open, what is being read right now | |
| `GET /overview` | What the first page shows: today, yesterday, the last seven days, this month, an average day, balances, limits, projects, providers, budgets, alerts, and how fresh it all is | |
| `GET /dashboard` | Financial summary, coverage, daily and running figures, project ranking and cost breakdown. `flow` contains balanced incoming and outgoing amounts or `null` when unavailable. `unit` selects a series without converting it. | period, `project`, `currency`, `unit` |
| `GET /choices` | The names of every period, kind, category, color and report, for building forms | |
| `GET /settings` | How amounts are counted and what alerts look for | |
| `PATCH /settings` | Changes some of them and answers with all | `view: { method, expenses, currency, rates }`, `alerts: { sensitivity, runwayDays, quotaPercent, renewalDays, off }`, `autoProjects`, `revenue`, `syncMinutes` |
| `POST /notices/:id/dismiss` | Hides a notice. The id `setup` hides the list of next steps | |

### Spend

| Address | What it does | Takes |
|---|---|---|
| `GET /spend` | Totals, a forecast, the comparison with the time before, rows by `group`, and a series for a chart | period, filters, view, `group` (`project`, `provider`, `account`, `source`, `environment`, `class`, `kind`, `category`, `expense`, `item`), `interval` (`day`, `week`, `month`), `stack` (`1` splits the series by `group`) |
| `GET /spend/changes` | What changed between two periods, and why | period, filters, view, `against` (a month such as `2026-11`, a year, a day, or `2026-10-01..2026-10-15`; without it, the time before) |
| `GET /records` | The single lines behind a total, 100 at a time | period, filters, view, `item`, `offset` |
| `GET /records/:id` | One line with where it comes from, how sure it is and why it belongs to its project | view |

### Projects

| Address | What it does | Takes |
|---|---|---|
| `GET /projects` | Every project with what it cost, and in `coverage` which accounts are not fully known | period, filters, view |
| `POST /projects` | Adds one | `name`, `description`, `color`, `icon` |
| `GET /projects/:id` | One project with all its details | period, view |
| `PATCH /projects/:id` | Changes it | `name`, `description`, `color`, `icon`, `archived` |
| `DELETE /projects/:id` | Deletes a project nothing refers to | |
| `POST /projects/merge` | Counts several projects as one | `from` (a list of ids), `into` |
| `POST /projects/:id/separate` | Takes a merged project out again | |
| `POST /projects/:id/split` | Moves some of its sources to a new project | `name`, `items`, `from`, `color`, `icon` |
| `GET /mapping` | Every source and account with the project it counts toward, and suggestions | |
| `POST /mapping` | Assigns sources or whole accounts | `items` (`source:12`, `account:acc_…`), `to` (a list of `{ project, share, environment }` with shares in percent; empty for "no project"), `from` (the first day it applies to; left out for all of the history) |
| `POST /mapping/preview` | The same question, answered with the months and amounts that would move | as above |
| `GET /mapping/changes` | Every change that was made | |
| `POST /mapping/changes/:id/undo` | Takes one back | |
| `POST /mapping/changes/:id/redo` | Makes it again | |
| `POST /mapping/suggestions/:id` | Accepts or declines a suggestion | `accept` |
| `GET /mapping/file` | A file with all projects and what belongs to them | |
| `POST /mapping/import` | Reads such a file, or a `projects.json` of version 0.1.0. Without `apply` it only says what would happen | `file`, `apply` |

### Accounts

| Address | What it does | Takes |
|---|---|---|
| `GET /providers` | Every provider CostWire can read: which key it needs, what that key could do, and what CostWire reads with it | |
| `GET /accounts` | Your accounts: what this month cost and is expected to cost, balances, limits, how the last reading went, which days are not fully known | `archived` (`1` to include them) |
| `POST /accounts` | Connects a key, or replaces the key of `account`, and starts reading it. `kept` in the answer says why the old key could not be deleted yet, as it does wherever an account gives up a key | `provider`, `values`, `options`, `name`, `environment`, `store`, `account`, `answer` |
| `POST /accounts/recognize` | Says which providers a pasted text is for, and where in the text each key stands. Never repeats a key | `text` |
| `POST /accounts/join` | Makes two entries for one account into one | `from`, `into` |
| `GET /accounts/:id` | One account with its readings, top-ups, files and corrections | |
| `PATCH /accounts/:id` | Changes it | `name`, `environment`, `lowBalance`, `paused`, `archived`, `options` |
| `POST /accounts/:id/disconnect` | Stops reading it and forgets the key. Its history stays | |
| `POST /accounts/:id/erase` | Deletes it with its history, after a backup | `confirm` (the account's name) |
| `POST /accounts/:id/identity` | Answers whether a changed key belongs to the same account | `answer` (`same`, `different`) |
| `POST /accounts/:id/events` | Records money that was added or taken back | `kind` (`top_up`, `grant`, `refund`, `expiry`, `adjustment`), `unit`, `at` (a day on your calendar, or a moment), `amount`, `note` |
| `PATCH /accounts/:id/events/:event` | Counts such an entry on its day, whatever the balance shows, or leaves that to the balance again | `sure` (`true`, `false`) |
| `DELETE /accounts/:id/events/:event` | Removes such an entry | |
| `POST /keys/delete` | Deletes keys that no account needs any more and that could not be deleted before. `kept` in the answer says why one is still there | `spare`: also those that belong to no account since a backup was put back |
| `POST /keys/protect` | Moves keys from the plain text file to the encrypted store of this computer | |

Where spend is [worked out from the balance](accounting.md#spend-from-a-falling-balance), each of the `events` of an account has a `fate`. Only `counted` changes any numbers:

- `counted`: it is part of the numbers
- `waiting`: the balance does not show it yet
- `before`: it happened before the balance was first read
- `unread`: the balance could not be read at that time
- `unmatched`: no change of the balance fits it

### Charges from files

[Importing charges](importing.md) explains what a file has to look like.

| Address | What it does | Takes |
|---|---|---|
| `GET /imports` | Every file that was read | `account` |
| `POST /imports/preview` | How a file would be read, what is unclear about it, and what it adds up to. Saves nothing | `text`, `file`, `account` or `service`, `columns: { day, amount, item, source, currency }`, `dayFirst`, `decimal`, `currency`, `purchases`, `from`, `to` |
| `POST /imports` | Reads it. Up to 16 MB | as above, and `mode` (`replace`, `add`), `environment`, `apart` |
| `POST /imports/:id/undo` | Takes a file out again | |
| `POST /imports/:id/redo` | Puts it back | |

### Reading providers

| Address | What it does | Takes |
|---|---|---|
| `GET /sync` | What is being read and when the next time is | |
| `POST /sync` | Reads now. Answers at once, or when it is done with `wait: true` | `accounts` (ids; left out for all), `wait` |
| `POST /sync/cancel` | Stops reading. What was already read stays | |

### Credits, budgets, fixed costs, revenue

To change an `amount` from a certain day on, send `from` with it: earlier periods keep the old amount. Without `from`, you correct the amount that applies now, and neither earlier nor later ones.

| Address | What it does | Takes |
|---|---|---|
| `GET /credits` | Credits you entered, with what is used and left. `listedByProvider`: the bill has credits of its own, so this may be one of them | |
| `POST /credits` | Adds one | `scope` (`account`, `provider`, `project`, `source`), `target`, `name`, `unit`, `amount`, `period`, `every`, `startsOn`, `endsOn`, `note` |
| `PATCH /credits/:id` | Changes it | as above, and `from` |
| `DELETE /credits/:id` | Deletes it | |
| `DELETE /credits/:id/amounts/:from` | Removes a change of its amount | |
| `GET /budgets` | Budgets with what was spent, what is expected and what a day may still cost | `archived` |
| `POST /budgets` | Adds one | `scope` (`all`, `project`, `account`, `provider`), `target`, `name`, `amount`, `currency`, `period`, `every`, `startsOn`, `basis` (`net`, `gross`), `includeExpenses`, `warnAt` (a list of percentages) |
| `GET /budgets/:id` | One budget, day by day, and its earlier periods | |
| `PATCH /budgets/:id` | Changes it | as above, and `archived` |
| `DELETE /budgets/:id` | Deletes it | |
| `GET /invoices` | Saved comparisons and account choices | `id` |
| `POST /invoices/check` | Preview against recorded charges | `name`, `account`, `from`, `to`, `currency`, `total`, `text` |
| `POST /invoices` | Recalculate and save a comparison | Same as check, optional `recheck` |
| `POST /invoices/pdf` | Extract an editable local text draft | `data` (base64) |
| `GET /calendar` | Calendar and next 7, 30 and 90 days | `month` |
| `POST /calendar` | Calendar reminders and planned payments | `name`, `day`, `type`, `amount`, `currency` or `remove` |
| `GET /brief` | Closed-period financial review | `cycle`, `saved` |
| `GET /brief/file` | Local financial review download | `cycle`, `saved`, `format`, `privacy`, `section` |
| `GET /desktop` | Desktop and automatic report preferences | |
| `POST /desktop` | Change local preferences | `tray`, `floating`, `categories`, `reports`, `currency`, `milestone`, `start`, `end` |
| `GET /planning` | Native currency baseline, saved scenarios, savings ideas and customer allocations | `project`, `month`, `currency` |
| `POST /planning` | Save an assumption, usage allocation, review or decision | `kind` (scenario, usage, review, action, verify, remove) and its fields |
| `POST /simulate` | Calculate a hypothetical year without saving | [Scenario fields](financial-tools.md) |
| `GET /expenses` | Fixed costs, what they `charged` this month and what is still `due`, and the charges of the next 60 days | |
| `POST /expenses` | Adds one | `name`, `amount`, `currency`, `period` (empty for once), `every`, `startsOn`, `endsOn` and `trialUntil` (only for one that comes round again), `vendor`, `category`, `environment`, `note`, `shares` (a list of `{ project, share }`) |
| `PATCH /expenses/:id` | Changes it | as above, and `from` |
| `DELETE /expenses/:id` | Deletes it with its past charges. To stop one that was real, use `cancel` | |
| `POST /expenses/:id/pause` | Charges nothing for a while | `from`, `until` |
| `POST /expenses/:id/resume` | Ends a pause. With the day it began on, there was none | `on` |
| `POST /expenses/:id/cancel` | Ends it. Past charges stay | `on` |
| `DELETE /expenses/:id/prices/:from` | Removes a price change | |
| `GET /revenue` | What came in, what it cost, and what is left | period, `project`, view |
| `POST /revenue` | Adds income, a refund, a discount, a cost you passed on or a fee | `name`, `type` (`income`, `refund`, `discount`, `passed_on`, `fee`), `currency`, `amount`, `period`, `every`, `day`, `endsOn`, `note`, `project` |
| `PATCH /revenue/:id` | Changes it | as above, and `from` |
| `DELETE /revenue/:id` | Deletes it | |

### Alerts

| Address | What it does | Takes |
|---|---|---|
| `GET /alerts` | Open, snoozed, dismissed and past alerts, each with its evidence and what to do | |
| `GET /alerts/:id/history` | When it came up and what was done with it | |
| `GET /alerts/:id/investigation` | What went up, for an open, snoozed or dismissed alert of the kind `spike` or `step` | |
| `POST /alerts/:id/dismiss` | Hides it until it gets worse or happens again | |
| `POST /alerts/:id/reopen` | Shows it again | |
| `POST /alerts/:id/snooze` | Hides it for some days | `days` (1 to 90) |

### Exchange rates

| Address | What it does | Takes |
|---|---|---|
| `GET /rates` | The rates in use, how old they are, and which are missing | |
| `POST /rates` | Adds a rate of your own | `base`, `quote`, `day`, `rate` |
| `POST /rates/refresh` | Gets the reference rates of the European Central Bank | |
| `DELETE /rates/:base/:quote/:day` | Removes a rate of your own | |

### Reports and backups

| Address | What it does | Takes |
|---|---|---|
| `GET /reports` | The kinds of reports | |
| `GET /reports/:kind` | One report: `summary`, `projects`, `providers`, `credits`, `expenses`, `revenue`, `budgets`, `unassigned` or `records` | period, view, `project`, `account`, `provider`, `environment`, `class`, `basis` (`net`, `gross`), `estimates` (`0` leaves them out), `incomplete` (`0` leaves them out), `rows` (how many of each table) |
| `GET /reports/:kind/file` | The same as a file | period, view, `project`, `account`, `provider`, `environment`, `class`, `basis`, `estimates`, `incomplete`, `format` (`csv`, `json`), `table` (which one; a CSV file holds one table) |
| `GET /backups` | The backups in the data folder | |
| `POST /backups` | Makes one now | |
| `GET /backups/:name/file` | Downloads one | |
| `POST /backups/:name/restore` | Goes back to one. What is there now is copied first: the answer has the file as `backup`, or as `aside` if the data was damaged | |

A report has a `code` made from its content: two copies with the same code say the same. With `rows`, a table says in `count` how many rows it has in full, and its `totals` are of all of them. Where `rows` leaves out lines of the report `records`, `code` is `null`: only the file has every line.

### Outside the list

| Address | What it does | Takes |
|---|---|---|
| `GET /session` | Whether this dashboard needs an access token and whether you are signed in | |
| `POST /session` | Signs a browser in for 30 days with a cookie that does not hold the token | `token` |
| `DELETE /session` | Signs it out. The cookie is worth nothing afterwards | |
| `POST /demo/reset` | Puts the demo back to how it was. Only in the demo | |

The demo inside a running CostWire has the same addresses under `/demo/api/v1`. CostWire uses `/api/v1/running` itself, to recognize and stop a copy that is already running. It needs a secret from the data folder.

## What the answers look like

The examples are from the demo, started with `costwire demo --now 2026-12-18T15:30:00Z`. Some are shortened: `…` stands for more of the same.

### Totals

Every answer about spend has a list with one entry per unit:

```json
{
  "unit": "USD", "money": true,
  "total": { "gross": "567.760602", "credits": "-90.30534", "net": "477.455262", "classes": { "reported": "540.052602", "estimated": "27.708" } },
  "forecast": { "gross": "1106.636658747", "credits": "-100", "net": "1006.636658747", "classes": { "…": "…" } },
  "compare": { "now": "449.027707", "before": "374.961364", "from": "2026-11-01", "to": "2026-11-17", "since": "2026-12-01", "until": "2026-12-17", "without": ["AWS"], "late": ["DigitalOcean"] }
}
```

- `gross` is what was charged, `credits` what credits took off, and `net` what is left to pay. `gross` + `credits` = `net`.
- `classes` splits `gross` by [how sure it is](accounting.md#how-sure-an-amount-is).
- In `total`, the three amounts are `null` when nothing is recorded but something was expected, on days that could not be read or that the provider has not reported yet. What was spent on them is unknown, not zero.

`forecast` is the expected total at the end of the period, including what was spent so far. It is `null` when:

- the period is over or has not begun
- there is not one full day to go on
- `class` leaves out `estimated`. With `class=manual` alone there is a forecast, with the fixed costs that are still due

`compare` compares the finished days of the period (`since` to `until`) with the same number of days before (`from` to `to`). A month, quarter or year that is over is compared with the whole one before it.

- `without` names what is left out on both sides: accounts with something in this unit that could not be read on every one of those days, and accounts and fixed costs with an amount that has no exchange rate on one of them.
- `late` names accounts whose provider has not finished the last day or two. Those days are left out on both sides.
- `compare` is `null` when there is nothing to compare with, or when a quarter of the money or more would be left out.

### `GET /spend`

```json
{
  "period": { "id": "month", "name": "This month", "from": "2026-12-01", "to": "2026-12-31", "through": "2026-12-18", "today": "2026-12-18", "current": true, "daysLeft": 13, "compare": { "…": "…" }, "before": { "…": "…" } },
  "view": { "method": "recent", "expenses": "charged", "currency": null, "rates": "manual" },
  "group": "project", "interval": "day", "main": "USD",
  "units": [],
  "rows": [{ "key": "prj_demo000019", "name": "Clayframe", "color": "orange", "icon": "camera", "archived": false, "units": [] }],
  "series": { "unit": "USD", "points": [{ "day": "2026-12-01", "to": "2026-12-01", "gross": "30.430364", "net": "25.040292", "expected": "0", "expectedNet": "0", "future": false, "gap": false, "early": false }] },
  "coverage": [],
  "unconverted": [], "unconvertedAhead": []
}
```

- `units` and `rows[].units` hold totals like the one above. `main` is the unit to show first. Rows of `group=item` have neither a forecast nor a comparison. Rows of `group=expense` are fixed costs only, so they do not add up to the total.
- A row's `key` is what the filter of the same name takes. `none` stands for "no project".
- In a point, `gross` and `net` are what was charged on these days, before and after credits. `expected` and `expectedNet` are what is still to come on top: in a period that is running, all points together add up to the forecast. In one that is over, they are what a day may still get because its provider has not finished it. Both are `null` in a period that has not begun.
- `gap` in a point says that something is missing on these days. A day nobody could read has the amounts `"0"` and `"gap": true`, so check `gap` before you take a 0 for a day without costs. `early` says that an account was not known yet, or only from some hour of these days on. In both cases the amount is a minimum, and [`coverage`](#coverage) says which account and why.
- With `stack=1`, `series.parts` lists the keys of the biggest groups, and every point has `parts` like `{ "key": "prj_demo000019", "net": "8.508694" }` for them. All other groups are one part there, `rest`.
- `spark` holds one number per day for small bars. In periods of more than three months, several days share a number. A day that nobody could read is 0 there, too.
- `unconverted` lists amounts without an exchange rate, after credits, as `{ "unit": "JPY", "net": "900" }`. They are in no total. `unconvertedAhead` lists what is still expected without one. That is in no forecast.

### `coverage`

Which days are not fully known, with one entry per account that has such days. An empty list means that every day was read. If an amount is still `null` then, the provider has not reported it yet. `GET /spend`, `/records`, `/projects`, `/revenue`, `/overview` and the reports are about the accounts that matter for the question: those with something in it, and those that would have it if they had been read.

```json
{
  "account": "acc_demo000012", "name": "AWS", "provider": "aws", "never": false,
  "counts": { "complete": 11, "spread": 0, "settling": 2, "open": 1, "partial": 1, "missing": 3, "untracked": 0 },
  "gaps": [
    { "from": "2026-12-14", "to": "2026-12-14", "state": "partial", "reason": "not_read_since" },
    { "from": "2026-12-15", "to": "2026-12-17", "state": "missing", "reason": "no_reading" }
  ]
}
```

- `never` is `true` for an account that was connected and could not be read once. Its `counts` are `null`.
- `counts` says how many days of the period are in which state, and `gaps` lists the days that are not fully known, with one of the last four states in the table.
- Days after an account was disconnected or archived are in no `gaps`.

| State | Meaning |
|---|---|
| `complete` | Known |
| `spread` | Known. A total for several days was divided between them |
| `settling` | The day is over, but the provider may still add to it |
| `open` | Today |
| `partial` | The amount is a minimum |
| `missing` | Nothing is known |
| `untracked` | CostWire was not reading the account yet |
| `unfiled` | The account is only known from files, and no file has this day |

In `GET /accounts`, each account has its own `coverage` for this month, without the names. Its `gaps` are something else: what the last reading could not get, in words. `rejected` counts lines of its answer that could not be read.

`quotas` lists the limits and allowances of an account, with `used` and `limit` in their `unit`. `part` is the used share of it, and `left` the rest. `resetsAt` is when it starts again, or `null` when it does not or nobody says so. `runway` says how long the rest lasts at the usual pace, and `early` is `true` when that is over before it starts again.

### `GET /records`

```json
{
  "id": 10105, "day": "2026-12-17", "item": "Storage", "unit": "USD", "amount": "0.417997", "credit": "0", "net": "0.417997",
  "kind": "usage", "class": "reported", "environment": "development", "original": null, "share": null,
  "project": { "key": "prj_demo000019", "name": "Clayframe" }, "account": { "key": "acc_demo000011", "name": "Vast.ai" }, "source": { "key": "22", "name": "training-box", "kind": "instance" }, "expense": null
}
```

This is one line of `records`, shortened. `count` says how many there are, `units` what they add up to.

An empty list does not always mean that nothing was spent. It does when all of these are true: `coverage` is empty too, nothing in `units` is `null`, and the account is still read. Otherwise `coverage` names the days that are not fully known. An amount that was expected on them, or that the provider has not reported yet, is `null` in `units`.

Lines without an exchange rate are listed in their own currency. They are in none of the `units`, and `unconverted` says what they add up to.

`share` is there when the line is one part of a charge that several projects share. `original` holds the amount before it was converted.

To ask for one model or service, use the parameter `item` with the `name` of a row of `group=item`. It may be repeated. Add the `provider` of that row, because two providers can use the same name.

### `GET /alerts/:id/investigation`

```json
{
  "alert": 8, "kind": "spike",
  "project": { "key": "prj_demo000019", "name": "Clayframe", "color": "orange", "icon": "camera", "archived": false, "budget": "bud_demo000038" },
  "labels": { "now": "Dec 15, 2026", "usual": "A usual day" },
  "changes": [{
    "unit": "USD", "now": "65.465112", "usual": "7.067317", "extra": "58.397795",
    "why": { "usage": "59.240184227", "price": "0.000102609", "added": "0", "ended": "0", "other": "0", "unread": "-0.878022371", "unknown": "0.035530535" },
    "since": "2026-12-15", "state": "unknown", "perMonth": null,
    "summary": ["Clayframe at OpenAI Studio went up by $59.24.", "…"],
    "cuts": [{ "by": "item", "name": "Models and items", "rows": [
      { "key": "openai\ngpt-image-2, output_tokens", "name": "gpt-image-2, output_tokens", "provider": "openai", "providerName": "OpenAI", "now": "57.8", "usual": "3.337456106", "extra": "54.462543894", "least": false, "isNew": false, "used": { "measure": "tokens", "now": { "amount": "57.8", "quantity": "1926667" }, "usual": { "…": "…" }, "isMixed": false }, "go": "spend?…" }
    ], "rest": null }],
    "days": [{ "day": "2026-11-13", "amount": "6.656696", "gap": false, "early": false }]
  }],
  "certainty": ["AWS could not be read in full for this day. What is missing would come on top.", "…"]
}
```

- `changes` has one entry per currency. All amounts are before credits and in the currency they were charged in. `extra` is `now` less `usual`.
- Each entry of `cuts` splits the same increase in another way: by `item`, `source`, `account` or, when the alert is about several projects, by `project`. It has the eight rows that moved most. `rest` is what all others came to, with their `count`, or `null`.
- In a row, `now` and `extra` are `null` when the account could not be read and nothing is known. With `"least": true` they are a minimum. When that minimum is less than usual, `extra` is `null` too: nobody knows whether it went down. The `usual` amounts add up to the one above, and so do the others when none of them is `null`. `isNew` says that nothing was recorded for it in the weeks before. It is always `false` when the whole project had cost nothing before. `go` is the page with its charges.
- `why` divides `extra` into seven parts that add up to it: more or less of the same thing (`usage`), another price (`price`), things without a charge before (`added`) or now (`ended`), discounts, plans, tax, refunds and fixed costs (`other`), less than usual on a day that is not known in full (`unread`), and what nobody can tell because the provider did not say how much was used (`unknown`). It is `null` when nothing can be told. [How it is worked out](accounting.md#more-used-or-a-higher-price)
- `used` in a row of `item` says how much was used and what that cost, now and before, in units of `measure`. It is `null` when that is not known for all of it. `isMixed` says that not every key paid the same price for it, so `amount` divided by `quantity` is only an average.
- `state` is `today`, `going_on`, `back` (it was normal in between), `over` or `unknown`, and `null` when it does not apply. `since` is the day it began, or `null`. `perMonth` is what it would add in 30 days if every day were like this one, or `null`.
- An alert that is over has none and answers with `conflict`.

### `GET /spend/changes`

It has the same `changes` and `certainty`, without `since`, `state`, `perMonth` and `days`. `now` is the period that was asked for, and `usual` the one it is compared with. `extra` can be below zero. `without` names the accounts and fixed costs with something in this currency that are left out on both sides.

```json
{
  "period": { "from": "2026-11-01", "to": "2026-11-30", "days": 30 },
  "against": { "from": "2026-10-01", "to": "2026-10-31", "days": 31 },
  "labels": { "now": "November 2026", "usual": "October 2026" },
  "changes": [], "certainty": []
}
```

Only finished days count. Accounts that were not read on all of these days are in neither of the two, and `certainty` names them. Amounts are before credits. Two periods that share a day, or have no finished day, are an error.

### `GET /budgets`

```json
{
  "uid": "bud_demo000037", "name": "Inkwren", "unit": "USD", "amount": "280", "basis": "net",
  "window": { "from": "2026-12-01", "to": "2026-12-31", "name": "December 2026", "daysLeft": 13 },
  "spent": "127.873858", "remaining": "152.126142", "used": 45.6,
  "forecast": "316.777811942", "expected": 113.1, "over": "36.777811942",
  "due": "46.000012", "available": "106.043804381", "pace": "10.694910427", "sustainable": "7.940877707",
  "state": "projected", "unread": 0, "unconverted": [], "unconvertedAhead": []
}
```

- `used` and `expected` are the percentages of the budget that `spent` and `forecast` come to.
- `due` is what plans and fixed costs will still charge. `available` is what everything else may still cost from now on: `remaining` less `due`, less what was probably spent and is not reported yet. That is on days nobody could read, on days a provider has not finished, and today since the last reading.
- `pace` is what a day costs now, `sustainable` what it may cost: `available` divided by the time that is left.
- `state` is `ok`, `warning` (a percentage of `warnAt` is reached), `projected` (the forecast is over the budget), `over` or `waiting` (its project was merged into another one, as `note` says).
- `unread` counts days that are not fully known. With such days `spent` is a minimum. When it is `"0"`, nobody knows what was spent.
- `unconverted` lists what the budget should count and cannot, because there is no exchange rate, as `{ "unit": "EUR", "net": "300" }`. `spent` is a minimum then, too. `unconvertedAhead` lists what is still expected without one, and that is not in `forecast`. A budget before credits has the amounts before credits here.
- The earlier periods in `GET /budgets/:id` are `over`, `kept` or, when some of their days are not fully known or an amount has no exchange rate, `unsure`.

### `GET /revenue`

When `enabled` is `false`, CostWire has no revenue entries or provider revenue days. The overall and project rows keep `cost` and `forecastCost`. Their revenue fields, contribution, margin and break-even are `null`. Monthly points keep costs and return `null` for `net` and `netAhead`. A recorded sale followed by a full refund still has zero net sales.

`units` and `projects[].units` hold one entry per currency: `income`, `refunds`, `discounts`, `passedOn`, `sales`, `fees`, `net`, `cost`, `forecastCost`, `contribution`, `margin` and `breakEven`. [How they are worked out](accounting.md#revenue). `cost`, `contribution` and `margin` are `null` when what was spent is unknown. `unconverted` lists what has no exchange rate, as `{ "unit": "JPY", "amount": "900", "cost": "0", "costAhead": "0" }`: `amount` came in, `cost` was spent, and `costAhead` is still expected.

### Reports

A report is a list of tables. In a column with `"unknown": true`, `null` means that nobody knows the amount. In every other column it means that there is nothing to say. A CSV file has an empty field for both.

## The addresses of version 0.1.0

These three answer as they did in CostWire 0.1.0, for programs that already use them. Their amounts are JSON numbers, in dollars and without fixed costs. Only the lines of `/api/data` can be in other currencies, and each of them names its own.

| Address | What it does |
|---|---|
| `GET /api/overview` | Headline, one card per provider, and alerts |
| `GET /api/data` | The daily lines the first dashboard drew |
| `POST /api/sync` | Reads every account and answers when it is done |

The numbers come from the new accounting, so some differ from what 0.1.0 would have said:

- An average day and the time a balance lasts leave out days a provider has not finished counting.
- The forecast counts the rest of today.
- Costs without a project are called "Unassigned". 0.1.0 made up a project for them, such as "DeepSeek (account)".
- `quota.sent` is gone and `extras` is always empty.
- `POST /api/sync` answers `{ "openai": { "status": "ok" } }` without the number of rows.

A day that could not be read is 0 there, and one that was only read in part is `null` until something was spent on it, as it was in 0.1.0. The `state` of the card and `headline.stale` tell you about it, and `/api/v1/spend` says which days are missing.

With several accounts at one provider, its card adds them up. The addresses 0.1.0 had for keys and settings (`/api/connections`, `/api/settings`) are gone. Use `/api/v1/accounts` and `/api/v1/settings`.
