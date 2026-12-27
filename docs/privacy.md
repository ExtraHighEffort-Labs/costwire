# Privacy and security

This page tells you what leaves your computer, where your keys are kept, and who can open the dashboard.

In short: CostWire runs on your computer and keeps everything there. It has no account, no server of ours, no usage tracking and no check for updates.

- [What leaves your computer](#what-leaves-your-computer)
- [Your keys](#your-keys)
- [What CostWire keeps](#what-costwire-keeps)
- [Who can open the dashboard](#who-can-open-the-dashboard)
- [Backups, exports and logs](#backups-exports-and-logs)
- [Planning, invoices and authorized clients](#planning-invoices-and-authorized-clients)
- [What CostWire cannot protect you from](#what-costwire-cannot-protect-you-from)

## Planning, invoices and authorized clients

Saved scenarios, customer aliases, evidence, calendar entries, reports and invoice comparisons are included in backups and are readable to dashboard users. Use aliases. Removing a provider does not erase independent snapshots. Hide names or amounts before sharing exports. Desktop notification messages contain categories only. The optional tray and floating window can display figures to people near your screen. [MCP](financial-tools.md#authorized-coding-agents) is a separate, explicitly granted channel. The client decides where its answers go.

## What leaves your computer

| Goes to | What | When |
|---|---|---|
| A provider you connected | The key you gave for it, and which days or pages CostWire asks for | When you connect the account, and each time CostWire reads it |
| The European Central Bank | The codes of your currencies, and from which day on | Only if you show everything in one currency with its exchange rates |

That is the whole list. The page of each provider names the exact requests, for example [the one for OpenAI](providers/openai.md). The dashboard itself loads nothing from the internet, not even a font.

A file you [import](importing.md) is read on your computer and sent nowhere.

## Your keys

### Choose a key that can do little

Make a key just for CostWire, with as few permissions as the provider's page describes. Do not use the key your app runs with. You can then delete it at any time without breaking your app.

**Not every key can only read.** Some providers offer no key for billing alone. CostWire shows what a key can do before you paste it, and the [list of providers](providers.md) shows it for all of them:

| CostWire says | What that means |
|---|---|
| **Can only read** | The key can see your bill, and sometimes more. It cannot change anything |
| **Can do a little more than read** | The provider's page says what |
| **Can do much more than read** | Whoever has this key can spend your money or change your account. If you do not want such a key on this computer, [import the bill as a file](importing.md) |

CostWire only asks for billing and usage. It never creates, changes or deletes anything at a provider.

### Where keys are kept

| System | Place | Encrypted |
|---|---|---|
| Windows | `secrets.dat` in the data folder, encrypted by Windows for your Windows account | Yes |
| macOS | Your login keychain | Yes |
| Linux with a desktop | GNOME Keyring or KWallet, through the program `secret-tool` | Yes |
| Any, if you choose it | `credentials.json` in the data folder | **No.** Plain text |
| Any, if you set it up | An environment variable or a `.env` file. CostWire reads the key there and does not copy it | **No** |

If your computer has no encrypted place, CostWire says so and asks before it saves a key as plain text.

### Where keys go

A key is sent over HTTPS to the provider you connect it to, and nowhere else. If a server redirects to a host that does not belong to the provider, CostWire stops.

> [!WARNING]
> Check that you are on the page of the right provider before you paste a key. CostWire refuses some keys that belong to another service, but not all. If you sent a key to the wrong provider, delete it where it came from and make a new one.

A key is never in the database, a backup, a report, an export, a log or the dashboard. To tell keys apart, the database has the last four characters of each key and a fingerprint of it. The key cannot be read from either. If a provider repeats your key in an answer or an error message, CostWire replaces it with `[hidden]`.

### Remove a key

1. Open the account under **Accounts** and choose **⋯**.
2. Choose one of these:

   | Choice | What it does |
   |---|---|
   | **Disconnect** | Deletes the key from this computer. The history stays |
   | **Erase with its history** | Deletes the key and everything recorded for the account. You type the account's name to confirm |

3. Delete the key at the provider too. Until you do, it still works for anyone who has it. The provider's page says where.

Good to know:

- **A key in an environment variable or a `.env` file** stays there until you remove it yourself. Remove it before you erase the account, or the account comes back with the next reading.
- **Alerts about an erased account** stay in the list and in the data file, with its name and amounts.
- **Backups still hold the erased history:** the one made just before, and older ones. If the history should be gone, delete those files in the folder `backups` as well.
- **If a key cannot be deleted right away,** for example because the keyring is locked, CostWire says so and tries again by itself.

## What CostWire keeps

Everything is in one [data folder](configuration.md#the-data-folder):

- What you were charged per day, with the names your providers give: projects, API keys, models, repositories, domains and so on. Also balances and limits.
- The name, email address or ID a provider gives for your account. CostWire uses it to recognize the account when you change the key.
- What you enter: projects, budgets, fixed costs, revenue.
- The lines of files you import.

CostWire does not keep prompts, answers, messages or files from a provider. [Replicate](providers/replicate.md) sends inputs and outputs along with its list of runs, and CostWire leaves them out. From Stripe it keeps totals per day, not single payments.

**The database is not encrypted.** On macOS and Linux, only your own user can open the folder CostWire makes. On Windows it is in your user profile. A folder you choose yourself has the permissions you give it. To protect your data if the computer is lost, turn on disk encryption: BitLocker, FileVault or LUKS.

## Who can open the dashboard

| Who | Can they open it? |
|---|---|
| Other computers | No. The dashboard only answers on the computer it runs on. [You can open it to your other devices safely](configuration.md#from-another-computer). In [Docker](installation.md#with-docker), CostWire does not start without an access token |
| Other websites in your browser | No. CostWire checks where each request comes from and refuses theirs |
| Other people with an account on the same computer | **Yes, while CostWire runs**, unless you set an access token |

An access token is a password for the dashboard. To set one:

1. Open the file `.env` in your [data folder](configuration.md#the-data-folder), or create it.
2. Add this line, with your own text of 16 characters or more. CostWire does not accept this example.

   ```sh
   COSTWIRE_ACCESS_TOKEN=a-long-random-text
   ```

3. Stop CostWire and start it again. It now asks for the token in each browser. A browser stays signed in for 30 days.

## Backups, exports and logs

None of these files has a key in it, but they do hold private information:

| File | What it holds |
|---|---|
| Backups, reports, CSV files | Names and amounts. Treat them like a bank statement |
| The project map you can save | Names, and the IDs of your accounts |
| `costwire.log` and messages in the terminal | They can name an account |

For a bug report, send the output of `costwire doctor` instead of the log. It names the providers you use, but leaves out account names, amounts, keys and your user name.

If text from a provider starts like a spreadsheet formula, CostWire writes it to CSV files so that your spreadsheet does not run it.

## What CostWire cannot protect you from

- **Programs that run as you.** They can read your files and ask the system for your keys, just as CostWire does.
- **Someone who uses your computer while you are signed in.**
- **A key that can do more than read**, once somebody else has it.

Found a weakness? [Report it privately](../SECURITY.md).
