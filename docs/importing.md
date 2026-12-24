# Costs from a file

This page helps you add the bill of a service that CostWire cannot read by itself, or the months before you connected an account. You download the charges as a CSV file from the service, and CostWire reads it.

- [Read a file in the dashboard](#in-the-dashboard)
- [Read a file on the command line](#on-the-command-line)
- [What the file has to look like](#what-the-file-has-to-look-like)
- [What CostWire asks](#what-costwire-asks)
- [Which lines count](#what-counts)
- [The days a file is about](#the-days-a-file-is-about)
- [Two files about the same days](#the-same-days-twice)
- [Take a file out again](#taking-a-file-out-again)
- [Limits](#limits)
- [If it is not a list of charges](#not-a-list-of-charges)

## In the dashboard

1. On the billing page of the service, download your charges as CSV. The button is often called "Export".
2. In CostWire, open **Accounts** and choose **Read a file**.
3. Choose **Choose a file**, or drop the file on the page. You can also copy rows from a spreadsheet and paste them there.
4. Under **Say which service it is from**, type the name. A new name becomes an account of its own. If that service is connected already, CostWire asks whether the file is about the same account.
5. Answer the questions, if there are any. See [What CostWire asks](#what-costwire-asks).
6. Compare the total with your invoice. You see the first lines, and below them what was left out and why.
7. If something looks wrong, open **How it was read**. It shows which column was taken for the date, the amount and so on. You can change each one.
8. Choose the button that starts with **Add**. It names the amount and the service, for example "Add €0.60 to Hostline".

Nothing is saved before step 8. Afterward, choose **Say what it is for** to [assign the costs to a project](projects.md#assigning-costs-yourself). If the file has a column for the app, CostWire has already made a project from each clear name. You can change that there.

CostWire reads the next file with the same columns the same way.

**To fill gaps in an account you have connected:** open the account, choose **⋯ → Fill gaps from a file…**, and continue with step 3.

## On the command line

1. Look at what would happen. This saves nothing:

   ```sh
   costwire import november.csv --as Hostline --check
   ```

2. Compare the total it prints with your invoice.
3. Run it again without `--check`. CostWire shows the same and asks before it counts anything. Type `y`. In a script, add `--yes` instead.

| Option | What it says |
|---|---|
| `--as NAME` | The service or account the file is from |
| `--currency CODE` | Its currency, when the file does not say |
| `--day-first`, `--month-first` | How to read 03/04: April 3 or March 4 |
| `--decimal point`, `--decimal comma` | How to read 1.234: a little more than one, or over a thousand |
| `--from DATE`, `--to DATE` | The first and last day the file is about |
| `--add` | Count it next to an earlier file about the same days |
| `--apart` | Keep it apart from a connected account with that name |

You can only choose the columns yourself in the dashboard.

## What the file has to look like

A CSV file with one charge in every line. Each line needs a day and an amount. Everything else is optional:

```csv
Date,Description,Project,Amount (EUR)
2026-11-03,Small server,Harbor,0.1632
2026-11-03,Large server,Atlas,0.2712
2026-11-04,Small server,Harbor,0.1632
```

- The names and the order of the columns do not matter.
- Commas, semicolons and tabs all work between the columns.
- There may be title lines above the table. But if the file uses semicolons or tabs and its first line has none, delete that line first. Otherwise CostWire says "No line of this file has both a day and an amount."
- Excel files and PDFs do not work. Save the sheet as CSV first.
- If a column says which app a charge was for, CostWire splits the bill by it, like [the sources of a provider](projects.md#what-a-bill-is-split-by). In the example, that is the column "Project".

## What CostWire asks

CostWire works out the columns, the currency, and how dates and amounts are written. If the file can be read in two ways, it asks:

| In the file | The question |
|---|---|
| `03/04/2026`, and no date with a day above 12 | March 4 or April 3? |
| `1.234`, and no other amount that settles it | A little more than one, or over a thousand? |
| No currency anywhere | Which one is it? |
| `$` | None on the command line: it is taken for US dollars. In the dashboard you can choose another dollar. On the command line, use `--currency` |

Dates with dots, such as `03.04.2026`, are always read as day first.

A line without a readable date or amount is listed with its number and the reason. It does not count, and it is never taken for zero.

## What counts

| Line | What happens |
|---|---|
| A charge | Counts |
| A negative amount | Counts as a refund, a discount, a credit or tax, depending on its description |
| Credit you bought, in a file that also lists what it was used for | Does not count, because the use does |
| Credit you bought, in a file with nothing else | Counts on the day you bought it |
| A payment of a bill, written as a negative amount | Does not count. The charges it paid for do |
| A total without a date, an amount of zero, a day still to come | Does not count |

Check two things in the total:

- **Payments written as positive amounts count as charges.** If your file has such lines, delete them first.
- **Bought credit.** In the dashboard you can change what happens to it, with **Count the purchases** or **Leave them out**.

If a time has a time zone, the charge counts on the day it was in UTC (universal time), like everything else in CostWire.

Amounts from a file are marked as [manual](accounting.md#how-sure-an-amount-is), because CostWire cannot check them.

## The days a file is about

A file covers the days from its first line to its last.

- **Days in between without a line** cost nothing.
- **Days outside** are unknown. CostWire says so and does not show zero.

> A file for November has lines from November 3 to November 28. The page asks: "Is this all of November?" If you choose **Yes**, the whole month counts as known, and the days without a line cost nothing. Otherwise November 1, 2, 29 and 30 stay unknown.

On the command line, use `--from` and `--to` for this.

An account that is only known from files has no forecast, because CostWire cannot know what comes after the file. For two months after its last day, CostWire says that newer days are not in a file yet.

## The same days twice

CostWire does not count a day twice:

| Situation | What counts |
|---|---|
| The connected account has reported a day itself | The provider's answer. The file only fills the other days |
| CostWire worked a day out from a [falling balance](accounting.md#spend-from-a-falling-balance) | The file, for days that were over when you read it |
| A later file is about the same days as an earlier one | The later file, for the days they share |
| The two files are about different things | Both, if you choose **Count both** or add `--add` |
| You read the same file again | Nothing changes. If you change how it is read, the new reading takes the place of the old one |

## Taking a file out again

1. Open the page of the account, or **Settings → Data and keys** for a list of all files.
2. Click the arrow next to the file. Its label is **Take it out**.

The file leaves every total, and an earlier file that it replaced counts again. **Put it back** undoes this. If it was the only file of an account without a connection, the account moves to the archive until you put a file back.

CostWire keeps the lines, not the file itself. Keep the original if you may need it.

## Limits

| | |
|---|---|
| Size | 15 MB in the dashboard, 64 MB on the command line |
| Lines | 200,000 in one file |
| Columns | 2,000 |
| Days | Ten years |

The file is read on your computer and sent nowhere.

## Not a list of charges?

- **A cost that comes back**, such as a domain or a subscription: enter it under **Fixed costs**. CostWire then knows when it is due again.
- **A project map** from another CostWire is a `.json` file. See [Projects](projects.md#taking-the-map-with-you).
- **Data from version 0.1.0:** see [Installation](installation.md#from-version-010).
