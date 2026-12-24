# Backup and restore

This page shows how to save a copy of your data, how to go back to one, and how to move to another computer.

A backup is one file with every charge, project, budget, fixed cost and setting. **Your keys are not in it.** It does hold names and amounts, so treat it like a bank statement.

- [Make a backup](#make-a-backup)
- [Go back to a backup](#go-back-to-a-backup)
- [Move to another computer](#move-to-another-computer)
- [What CostWire saves by itself](#what-costwire-saves-by-itself)
- [When the data is damaged](#when-the-data-is-damaged)
- [Get your data out another way](#get-your-data-out-another-way)

## Make a backup

**In the dashboard**

1. Open **Settings → Data and keys** and scroll to **Backups**.
2. Choose **Make one now**. The new backup appears at the top of the list.
3. Choose the download button (**Save a copy**) next to it, and keep that file on another disk.

**On the command line**

| Command | What it does |
|---|---|
| `costwire backup` | Adds a backup to the list |
| `costwire backup /path/to/costwire-copy.db` | Writes one to a file you choose. The file must not exist yet. CostWire never deletes it |
| `costwire backup --list` | Shows the backups you have |

You can do this while CostWire is running. Every backup is checked before it appears in the list.

## Go back to a backup

Everything becomes what it was on that day: charges, projects, budgets, fixed costs and settings. CostWire first makes a backup of what you have now, so you can undo this.

**In the dashboard**

1. Open **Settings → Data and keys** and scroll to **Backups**.
2. Choose **Go back to it** next to the backup.
3. Choose **Go back**. The overview opens with the data of that day.

The dashboard only offers the backups in its own list. For a file you saved somewhere else, use the command line.

**On the command line**

1. Run `costwire restore` to see the list.
2. Run one of these:

   ```sh
   costwire restore latest
   costwire restore costwire-2026-12-01-08-00-00-weekly.db
   costwire restore /path/to/costwire-copy.db
   ```

3. CostWire says how many accounts and charges the backup holds. Type `y` to go back to it. To skip this question, add `--yes`.

This works while the dashboard is open.

**What to expect afterwards**

- The next reading fills in the days since the backup, as far as your providers still report them.
- Keys stay where they are. Connect an account again if you added it, or replaced its key, after the backup was made.
- If a key belongs to no account any more, the first page tells you and offers to delete it. Keep it if you may want to undo the restore.
- If a provider was being read at that moment, that answer is not saved. The next reading asks again.

**What does not work**

- A backup from a newer version of CostWire does not open in an older one. Update CostWire first. Backups from older versions work.
- CostWire refuses a file that was changed with another program, for example one with an extra table.

## Move to another computer

1. On the old computer, run `costwire stop`. If CostWire starts by itself there, also run `costwire autostart off`.
2. Run `costwire backup /path/to/costwire-copy.db`.
3. Copy that file to the new computer.
4. On the new computer, [install CostWire](installation.md), then run `costwire restore /path/to/costwire-copy.db`.
5. Run `costwire`. The dashboard opens with your history.
6. Open each account under **Accounts** and choose **⋯ → Replace the key…**. The keys stayed on the old computer. If yours are in environment variables or a `.env` file, set them on the new computer instead.

Use CostWire on one of the two from then on. If both keep running, each one builds its own history.

## What CostWire saves by itself

| When | Details |
|---|---|
| Every week | While the dashboard runs, if there is no backup from the last seven days |
| Before an update | Only when the new version stores data in another way |
| Before you erase an account | Always |
| Before you join two accounts | Always |
| Before you go back to a backup | Always, unless the data is damaged. Then the damaged data is kept [as a separate file](#when-the-data-is-damaged) |

These files are in the folder `backups` inside your [data folder](configuration.md#the-data-folder). CostWire keeps the last four weekly ones and the last twenty others, including those you made yourself. It deletes older ones.

> [!IMPORTANT]
> These backups are on the same disk as your data. They help after a mistake, not after a broken disk. Save a copy somewhere else from time to time, or include the data folder in the backup of your computer.

Your providers cannot give you everything back. What you entered yourself, how costs are split between projects, and spend that CostWire worked out from a balance exist only in your data.

## When the data is damaged

A power cut or a failing disk can damage the data file. This is rare. CostWire may still start and show most pages, and says so when it meets the damaged part.

**In the dashboard**

1. The first page says **The data file is damaged**. Choose **Show the backups**.
2. Choose **Go back to it** next to the latest backup, then **Go back**.

**On the command line**, also when CostWire does not start any more:

1. Run `costwire doctor`. It checks the data and says what is wrong.
2. Run `costwire restore latest`. If it says that CostWire is running on this data, run `costwire stop` and try again.

The damaged data is not deleted. It stays in the data folder as `costwire-damaged-<date>.db`. You can delete that file when nothing is missing.

**If the data file is empty,** CostWire does not start while there are backups, and says why. **If the file is gone,** CostWire starts, and the first page says "There is nothing here, but there are backups". In both cases, `costwire restore latest` brings your data back.

## Get your data out another way

**As a spreadsheet:** open **Reports → Every line**, choose the period, then **Save or print**. You can save CSV or JSON. On the command line:

```sh
costwire report records --from 2020-01-01 --out charges.csv
```

**With a database tool:** the data file `costwire.db` is an ordinary SQLite database. Do not copy it by hand while CostWire is running, because the latest changes may still be in the files next to it. Run `costwire stop` first, or use `costwire backup`.
