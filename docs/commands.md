# Commands

This page lists every command of CostWire, with its options and an example. You can do almost everything in the dashboard. Commands help when you want numbers in a terminal, in a script or on a server.

The commands are written the way you type them after an installation with npm. If you use the download, the source code or Docker, see [what to type instead](installation.md#what-to-type-in-the-other-guides).

| Command | What it does |
|---|---|
| [start](#start) | Opens the dashboard. `costwire` alone does the same |
| [stop](#stop) | Stops the one that is running |
| [demo](#demo) | Opens a dashboard with invented data |
| [autostart](#autostart) | Starts CostWire when you sign in to your computer |
| [report](#report) | Shows what you spent, in the terminal or as a file |
| [why](#why) | Explains unusual days, or what changed between two periods |
| [accounts](#accounts) | Shows when each account was read, and what went wrong |
| [sources](#sources) | Shows what each bill is split by, and the project it counts toward |
| [sync](#sync) | Reads your accounts now |
| [import](#import) | Counts the charges in a CSV file |
| [backup](#backup) | Saves a copy of your data |
| [restore](#restore) | Goes back to a backup |
| [doctor](#doctor) | Checks whether everything is in order |
| [help and version](#help-and-version) | Lists the commands and options, or shows the version |

All names and amounts in the examples are invented.

## For every command

**Options** start with two dashes. An option in capitals needs a value: `--port N` becomes `--port 4400`. A value with spaces needs quotes: `--project "Recipe box"`. A date looks like `2026-12-31`.

**Your data.** Every command except `demo` has the option `--data FOLDER`. It uses the data in that folder instead of [your normal data folder](configuration.md#the-data-folder).

**While the dashboard is open,** you can use all of these commands too.

**In a script,** the exit code tells you how a command ended:

| Exit code | What it means |
|---|---|
| 0 | It worked, or there was nothing to do. A file that is counted already is the exception: `import` ends with 1 |
| 1 | It did not work, or `sync` could not read an account, or `doctor` found a problem |
| 2 | The command or an option was typed wrong |

A script cannot answer questions. For `import` and `restore`, add `--yes`.

## start

Opens the dashboard at http://localhost:4321. If CostWire already runs on your data, it opens that one.

| Option | What it does |
|---|---|
| `--port N` | Uses another port: the number after `localhost:` |
| `--no-open` | Does not open a browser |
| `--window` | Opens a window without tabs and address bar. Needs Chrome, Edge, Brave or Chromium |
| `--background` | Runs without the terminal. Stop it with `costwire stop` |
| `--log FILE` | Writes messages to this file |
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire start --background
```

```text
CostWire runs in the background at http://localhost:4321
Stop it with "costwire stop".
```

Without `--background`, CostWire runs until you press Ctrl+C or close the terminal. In the background, it writes its messages to `costwire.log` in the data folder.

## stop

Stops the CostWire that runs on your data, wherever you started it. If you started it with `--data`, use the same `--data` here.

| Option | What it does |
|---|---|
| `--data FOLDER` | Stops the one that uses the data in this folder |

```sh
costwire stop
```

```text
CostWire has stopped.
```

This does not find the demo or a [read-only copy](configuration.md#a-copy-that-only-shows). Stop those with Ctrl+C.

## demo

Opens a dashboard with invented data at http://localhost:4322. It keeps everything in memory and does not touch your own data, keys or accounts.

| Option | What it does |
|---|---|
| `--port N` | Uses another port |
| `--no-open` | Does not open a browser |
| `--window` | Opens a window without tabs and address bar |
| `--now TIME` | Shows the demo at this moment, like `2026-12-18T15:30:00Z` |

```sh
costwire demo
```

```text
CostWire dashboard: http://localhost:4322
Everything in it is invented and kept in memory. Your own data, keys and accounts are not touched.
Press Ctrl+C to leave. Nothing stays behind.
```

## autostart

Starts CostWire each time you sign in to your computer. Write `on`, `off` or `status` after it. Without one of them, it shows the status.

| Option | What it does |
|---|---|
| `--port N` | Starts it on another port |
| `--data FOLDER` | Starts it with the data in this folder |

```sh
costwire autostart status
```

```text
CostWire does not start by itself. "costwire autostart on" changes that.
```

- On Windows, `on` counts from the next time you sign in. On macOS and Linux, it also starts CostWire right away. Linux needs systemd for this.
- A CostWire that starts by itself does not know keys that you only set in a terminal. Put them in the [`.env` file](configuration.md#the-environment) in the data folder, or connect the accounts in the dashboard.
- Run `costwire autostart on` again after you move CostWire to another folder. `costwire doctor` tells you when that is needed.

## finance

`costwire finance planning --demo` prints planning data with decimal amounts. `costwire finance simulate --input scenario.json` works before your first connection. See [Financial tools](financial-tools.md).

`costwire finance calendar --month 2026-12 --demo` lists due dates and cash windows. `costwire finance brief --cycle quarter --demo` returns the last closed quarter. The other cycles are `week`, `month` and `year`.

`costwire finance invoices` shows comparison history. `costwire finance reconcile --input invoice.json` checks the same statement as the [API](api.md) without saving. Include `account`, `name`, `from`, `to`, `currency`, `total` and `text` containing the CSV or JSON lines.

## mcp

`costwire mcp --data FOLDER --permissions FILE` serves [project-scoped read-only tools](financial-tools.md#authorized-coding-agents) over standard input and output. Both parameters are required.

## report

Without a name, `costwire report` shows where things stand: what you spent, what is left on each account, the cost of each project, and alerts.

```sh
costwire report --demo
```

The beginning of what it prints:

```text
CostWire — Dec 18, 2026, 15:30 UTC (demo: every name and amount is invented)

                  Today    7 days   This month   Per day     Month-end
--------------   ------   -------   ----------   -------   -----------
After credits    $14.37   $203.50      $477.46             ≈ $1,006.64
Before credits   $17.37   $237.07      $567.76    $35.46   ≈ $1,106.64
                  €6.90    €10.39       €10.39         —      ≈ €40.39
```

**Month-end** is a forecast: what the month will come to if you go on like this. The demo moves with the date, so you will see other amounts.

### Reports by name

Write a name after `report` to get one of these:

| Name | What it shows |
|---|---|
| `summary` | What a period cost, by project and by provider, and how sure the amounts are |
| `projects` | What each project cost, and through which providers |
| `providers` | What each provider and account charged, down to models and services |
| `credits` | What credits, discounts and refunds took off the bill |
| `expenses` | Fixed costs: what was charged, and the same costs evened out |
| `revenue` | What came in, what it cost, and what is left |
| `budgets` | Every budget against what was spent |
| `unassigned` | Spend that belongs to no project yet |
| `records` | Each charge, with where it came from |

### Choose what counts

Without a period, you get this month so far.

| Option | What it does |
|---|---|
| `--month 2026-12` | One month |
| `--from DATE` | From this day on |
| `--to DATE` | Up to and including this day |
| `--days N` | The last N days |
| `--period NAME` | `today`, `yesterday`, `7d`, `30d`, `90d`, `month`, `last_month`, `quarter`, `year`, `last_year` or `12m` |
| `--project NAME` | Only this project. You can repeat it |
| `--provider NAME` | Only this provider. You can repeat it |
| `--account NAME` | Only this account. You can repeat it |
| `--currency CODE` | Converts amounts to this currency, like `EUR`. `none` keeps each its own |
| `--gross` | Amounts before credits |
| `--no-estimates` | Leaves out estimated amounts |
| `--no-incomplete` | Leaves out amounts that are only a minimum |
| `--demo` | Uses the invented data of the demo |
| `--now TIME` | Only with `--demo`: the moment it shows, like `2026-12-18T15:30:00Z` |
| `--data FOLDER` | Uses the data in this folder |

For example, what one project cost last month:

```sh
costwire report projects --project Kitebook --period last_month --demo
```

The beginning of what it prints:

```text
Projects, November 2026
What each project cost, and through which providers.
Only: project Kitebook

Charged         $147.86   $6.00 of it fixed costs
Credits           $0.00
After credits   $147.86
```

### Save it as a file

| Option | What it does |
|---|---|
| `--csv` | Prints one table as CSV, for a spreadsheet |
| `--json` | Prints the whole report as JSON, for a program |
| `--table ID` | Chooses the table. Without it, CSV has the first one. A wrong ID lists the right ones |
| `--out FILE` | Writes to this file. A name that ends in `.json` gives JSON, any other CSV |
| `--force` | Replaces that file if it exists |

```sh
costwire report projects --month 2026-12 --out december.csv
```

```text
Saved the report “Projects” to /home/you/december.csv
```

Name a report when you save one. Without a name, `--csv` gives the table of version 0.1.0: dollars before credits, without fixed costs. `--json` without a name gives where things stand now, and takes no period or filter.

## why

Says why spending changed.

```sh
costwire why --demo
```

The beginning of what it prints:

```text
Clayframe used at least $65.47 on Dec 15, 2026  alert 8
A usual day is $7.07, before credits. That is $58.40 more, mostly from OpenAI Studio.

Clayframe at OpenAI Studio went up by $59.24.
Using more added $59.24 and for $0.88 less not everything could be read. Prices were about the same.
What went up most is gpt-image-2, output_tokens: $57.80, up from $3.34.
It used 1.93 million tokens, up from 111,249. 1 million tokens cost $30.00, about the same.
```

- **Without a period**, it explains every open alert about an unusual day or a higher level. Add the number of an alert to see only that one: `costwire why 8`.
- **With a period**, it compares two periods. Only days that are over count. Without `--against`, it is the period before.

```sh
costwire why --month 2026-11 --against 2026-10 --demo
costwire why --period 7d --project Kitebook --demo
```

| Option | What it does |
|---|---|
| `--month`, `--from`, `--to`, `--days`, `--period` | The period, as for [report](#choose-what-counts) |
| `--against DAYS` | What to compare it with: a month (`2026-11`), a year (`2025`), a day, or two days with two dots between them (`2026-10-01..2026-10-15`) |
| `--project`, `--provider`, `--account` | Only this one. You can repeat them |
| `--currency CODE` | Converts amounts to this currency. `none` keeps each its own |
| `--json` | Prints it as JSON |
| `--demo`, `--now TIME`, `--data FOLDER` | As for [report](#choose-what-counts) |

[How it is worked out](accounting.md#what-went-up)

## accounts

Shows every account: how its key is kept, when it was last read, and what went wrong.

| Option | What it does |
|---|---|
| `--json` | Prints it as JSON |
| `--demo` | Uses the invented data of the demo |
| `--now TIME` | Only with `--demo`: the moment it shows |
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire accounts
```

```text
Provider   Account   Key           State     Last read (UTC)    Last try (UTC)     Detail
--------   -------   -----------   -------   ----------------   ----------------   -----------------------------------------------------------------------------------------
DeepSeek             environment   ok        2026-12-24 02:02   2026-12-24 02:02
OpenAI               environment   failing   —                  2026-12-24 02:02   OpenAI did not accept this key. Check that you copied all of it, and that it is an Admin…
```

## sources

A source is what a provider splits its bill by, such as a project, an API key or a domain. This command shows your accounts, then every source and the project it counts toward. You can change that on the [Projects](projects.md) page of the dashboard.

| Option | What it does |
|---|---|
| `--json` | Prints it as JSON |
| `--demo` | Uses the invented data of the demo |
| `--now TIME` | Only with `--demo`: the moment it shows |
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire sources --demo
```

A part of what it prints:

```text
Provider       Account           Type         Name                 ID                    Counts toward
------------   ---------------   ----------   ------------------   -------------------   ----------------------------------------------------
OpenAI         OpenAI Studio     Project      Inkwren              proj_demo_inkwren     Inkwren (production)
OpenAI         OpenAI Studio     Project      Default project      proj_demo_default     Unassigned
DigitalOcean                     Project      Shared services      do_demo_shared        Kitebook 70% (production), Mossgrid 30% (production)
```

## sync

Reads your accounts now. To read only some, write the names of accounts or providers after it. A name with spaces needs quotes.

| Option | What it does |
|---|---|
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire sync
```

```text
OpenAI     failed            OpenAI did not accept this key. Check that you copied all of it, and that it is an Admin key (sk-admin-…).
DeepSeek   read, with gaps
1 account could not be read. What was read before is still there.
```

`costwire sync deepseek` reads only DeepSeek. Paused accounts are read only when you name them. While the dashboard runs, it reads your accounts by itself, [once an hour](configuration.md#settings-in-the-dashboard) unless you change that.

## import

Counts the charges in a CSV file: the bill or usage export of any service. It shows how it understands the file first, and asks before it counts anything. [Importing a file](importing.md) explains it step by step.

```sh
costwire import hostline.csv --as Hostline --check
```

```text
Columns: date “date”, amount “amount”, what for “service”, split by “project”

Date         What for       Split by   Amount
----------   ------------   --------   ------
2026-12-01   Small server   Harbor      €4.15
2026-12-01   Small server   Atlas       €8.30
2026-12-02   Backup         Harbor      €0.83

Hostline, 2026-12-01 to 2026-12-02: €13.28 in 3 charges. Compare that with your invoice.
Split by: Harbor, Atlas
Nothing was saved, because of --check.
```

| Option | What it does |
|---|---|
| `--as NAME` | The service or account the file is from |
| `--currency CODE` | Its currency, when the file does not say |
| `--day-first` | 03/04 is April 3 |
| `--month-first` | 03/04 is March 4 |
| `--decimal MARK` | What stands before the cents: `point` or `comma` |
| `--from DATE` | The first day the file is about |
| `--to DATE` | The last day the file is about |
| `--add` | Counts it next to an earlier file about the same days. Without it, the new file takes the place of the earlier one |
| `--apart` | Keeps it apart from a connected account with that name |
| `--check` | Only shows what would happen |
| `--yes` | Does not ask first |
| `--data FOLDER` | Uses the data in this folder |

A file can be up to 64 MB. This command also takes the data folder of [CostWire 0.1.0](installation.md#from-version-010), and a `.json` file with a project map saved from the [Projects](projects.md) page.

## backup

Saves everything CostWire knows in one file. Your keys are not in it. Names and amounts are, so keep it private.

| Option | What it does |
|---|---|
| `--list` | Lists the backups in the data folder. Makes no new one |
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire backup
```

```text
Saved /home/you/.local/share/costwire/backups/costwire-2026-12-24-02-00-21-manual.db (264 KB). Your keys are not in it.
```

To save it somewhere else, write a file name after it: `costwire backup costwire-copy.db`. A file that is already there is not replaced.

## restore

Goes back to a backup. Without a name, it lists the backups there are.

| Option | What it does |
|---|---|
| `--yes` | Does not ask first |
| `--data FOLDER` | Uses the data in this folder |

```sh
costwire restore
```

```text
Backup                                   Made (UTC)         Why             Size
--------------------------------------   ----------------   -----------   ------
costwire-2026-12-24-02-00-21-manual.db   2026-12-24 02:00   Made by you   264 KB

Go back to one with "costwire restore NAME", or to the latest with "costwire restore latest".
```

A name can also be the path of a file you saved. CostWire asks before it replaces your data, and makes a backup of what is there now. Your keys stay where they are. [Backup and restore](backup.md) has the details.

## doctor

Checks your data, your keys and your setup, and says what to do when something is wrong. It contacts no provider.

| Option | What it does |
|---|---|
| `--json` | Prints it as JSON |
| `--data FOLDER` | Checks the data in this folder |

```sh
costwire doctor
```

```text
ok       CostWire          0.1.12 on Node 24.16.0, win32 10.0.26300 (x64)
ok       Settings files    none
ok       Dashboard         not running
ok       Keys are kept in  Windows data protection (encrypted)
ok       Data              ~\AppData\Local\CostWire\costwire.db, 264 KB, format 3, 0 charges
ok       Data check        SQLite found nothing wrong
note     Backups           none yet. "costwire backup" makes one.
ok       Accounts          2 connected: DeepSeek and OpenAI
ok       Reading keys      every account has its key
problem  Failing           OpenAI: auth. "costwire accounts" says why.
ok       Reads by itself   every 60 minutes while the dashboard runs
```

You can paste this into a bug report. It has no account names, amounts, keys or user name in it.

## help and version

`costwire help` lists all commands. Add the name of a command to see its options:

```sh
costwire help stop
```

```text
Usage: costwire stop [options]

Stop the one that is running.

Options:
  --data FOLDER         Use the data in this folder
```

To see which version you have:

```text
$ costwire version
0.1.12
```
