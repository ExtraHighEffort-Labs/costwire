# Troubleshooting

Find what you see on this page, and what to do about it. Start with this command. It checks your data, keys and settings, and says how to fix what it finds:

```sh
costwire doctor
```

- [The five most likely problems](#the-five-most-likely-problems)
- [It does not start](#it-does-not-start)
- [The page does not open](#the-page-does-not-open)
- [An account cannot be read](#an-account-cannot-be-read)
- [A number looks wrong](#a-number-looks-wrong)
- [A key cannot be saved](#a-key-cannot-be-saved)
- [The data is missing or cannot be saved](#the-data-is-missing-or-cannot-be-saved)
- [Still stuck?](#still-stuck)

## The five most likely problems

### 1. The command `costwire` is not found

- **With the downloaded folder or the source code,** you type something else instead of `costwire`. [The installation page](installation.md) says what.
- **After installing with npm,** open a new terminal. If that does not help, the folder where npm puts programs is not in your `PATH`. `npm prefix --global` prints it. On macOS and Linux, the programs are in its `bin` folder.
- **If npm cannot find the package:** CostWire is not on npm yet. [Install it another way](installation.md).

### 2. The port is used by another program

Start CostWire on another port:

```sh
costwire start --port 4330
```

Then open http://localhost:4330. To keep that port, set `COSTWIRE_PORT=4330` in [your settings](configuration.md#how-costwire-runs).

### 3. A provider refuses the key

The key was deleted, it expired, a character is missing, or it lacks a permission.

1. Look at [the page of the provider](providers.md) for the kind of key and the permissions it needs.
2. Make a new key there.
3. In CostWire, open the account and choose **⋯ → Replace the key**. The history stays.

### 4. The amount is lower than on the provider's page

- **Today and yesterday may not be complete yet.** Compare a month that is over.
- **The provider may show amounts before credits or with tax.** A credit is money the provider takes off your bill. Compare with **Before credits** in CostWire.
- **Subscriptions are often not part of the API bill.** ChatGPT Plus and Claude Pro are examples. Add them as a fixed cost.
- **Some costs are not in what the provider reports.** Its page in [the list of providers](providers.md) says which.

### 5. A project shows less than it should

Some of its costs belong to no project yet. Open **Projects → Assign costs**, choose them there and [assign them to the project](projects.md#assigning-costs-yourself). You can do that for the whole history.

## It does not start

| What you see | What to do |
|---|---|
| CostWire needs Node 22.16 or newer | Update Node, or use [the download that includes it](installation.md) |
| Windows or macOS warns about the downloaded program | CostWire itself is not signed. [How to start it](installation.md) |
| CostWire is already running at … | Open that address. `costwire stop` ends it |
| Another CostWire is running at … | It uses other data and has this port. Add another port, such as `--port 4330` |
| … is damaged or is not a CostWire database | [Go back to a backup](backup.md#when-the-data-is-damaged) |
| … is empty, although there are backups of it | [Go back to a backup](backup.md#when-the-data-is-damaged) |
| … belongs to another program | A file of another program is where CostWire keeps its data. Move it somewhere else, or [choose another data folder](configuration.md#the-data-folder) |
| This data was written by a newer version of CostWire | Update CostWire. To stay on the older version, go back to the backup from before the update. [How](installation.md#go-back-to-an-older-version) |
| COSTWIRE_ACCESS_TOKEN is too short, or is easy to guess | Use 16 characters or more, and not the example from these pages |
| The data from CostWire 0.1.0 could not be brought over | CostWire starts without it and tries again next time. Do not connect an account before that is solved. [What to do](installation.md#if-the-old-files-cannot-be-read) |

If CostWire runs in the background or starts with your computer, its messages are in `costwire.log` in the [data folder](configuration.md#the-data-folder). On Linux with systemd, `journalctl --user -u costwire` shows them.

## The page does not open

**No browser opened.** Open http://localhost:4321 yourself. In a terminal without a screen, such as SSH, CostWire does not open one.

**The page says that CostWire does not answer.** CostWire has stopped, for example because you closed its terminal. Start it again with `costwire`. The page then comes back by itself.

**"This dashboard only answers on localhost and this computer's Tailscale address."** You used another name or an IP address, and CostWire refuses those to protect your data. Use http://localhost:4321, or see [From another computer](configuration.md#from-another-computer).

**It asks for an access token.** Someone set `COSTWIRE_ACCESS_TOKEN` for this CostWire. Enter the same text.

**"There were too many wrong access tokens."** Wait a few seconds and try again. If you did not enter a wrong one, another person or program is trying. [CostWire's messages](#it-does-not-start) say when.

**"This CostWire is read-only."** `COSTWIRE_READONLY` is set, so nothing can be changed. Remove it and start CostWire again.

**The page stays empty.** Your browser may be too old. Use one from 2024 or later.

## An account cannot be read

Open the account. It shows what went wrong. What was read before stays. Days that could not be read are shown as unknown, never as zero.

| What it says | What to do |
|---|---|
| The key is refused, expired or lacks a permission | [Replace the key](#3-a-provider-refuses-the-key). Your role in that organization may also be too low |
| Too many requests | Nothing. CostWire waits and tries again |
| No answer, or the server could not be reached | Check your internet connection. CostWire tries again at the next reading |
| The key is gone from the keychain or keyring | Connect the account again |
| The key stayed on the computer this data came from | Connect the account again. Keys do not move with your data |
| The environment has no such variable any more | Set the variable again and restart CostWire, or connect the account in the dashboard |
| CostWire could not read the answer | The provider changed something, or CostWire has a mistake. [Please report it](../CONTRIBUTING.md#a-number-is-wrong) |
| This key opens the same account as another one | Choose **⋯ → Join with another account**, or disconnect one of the two |
| The data was changed while this account was being read | Nothing. The next reading gets what is missing |

**The list of accounts says "Not read lately".** The account was last read more than six hours ago. Usually CostWire was not running or the computer was asleep. Open the account and choose **Read now**. For AWS this is normal: CostWire reads it only about once a day, because each reading costs about $0.02. Cloudflare, Google Cloud, MongoDB Atlas, Replicate and Supabase are read every six hours, so they can show it for a short time.

## A number looks wrong

Open the amount first. You see the lines it is made of, where each one came from, when it was read and how sure it is. Then compare it with the provider's own page.

**It is lower than on the provider's page.** See [number 4 above](#4-the-amount-is-lower-than-on-the-providers-page).

**It is higher.**

- **Something is counted twice.** This can be a fixed cost that is also on a connected bill, or one account that you connected twice. An alert tells you about accounts when CostWire can recognize this. For two accounts that are the same, choose **⋯ → Join with another account**.
- **Twilio:** a main account includes its subaccounts. [What to do](providers/twilio.md#if-you-have-subaccounts).
- It may be one of the [known problems](../CHANGELOG.md#known-problems) of this version.

**There is a dash instead of an amount.** CostWire does not know the amount. A dash is not zero.

**A charge is on another day.** Providers usually count days in UTC. What you used in the evening in New York is then on the next day.

**Yesterday changed.** Providers often correct a day after it is over. The account's page lists such days under **Reading**, with the amount before and after.

**DeepSeek or another balance has no history.** Some providers only say how much of your prepaid balance (money you paid in advance) is left. CostWire works out the spend by comparing two readings, so it starts with the second one. [How that works](accounting.md#spend-from-a-falling-balance).

**The forecast jumped.** The forecast is what CostWire expects the month to cost. Unless you changed that, it uses the average of the last seven full days, so one expensive day moves it for a week.

**"The clock of this computer is wrong"** Set the clock right. Until then, "today" and "this month" can be the wrong ones. Charges are still on the right day, because they have the provider's time.

## A key cannot be saved

**"This computer has no keyring CostWire can use."** This happens on Linux. On a desktop, install `libsecret-tools` (Debian, Ubuntu) or `libsecret` (Fedora, Arch), then start CostWire again from your desktop session. On a server, put the key in [an environment variable or a `.env` file](configuration.md#keys), or choose the plain text file.

**"The keyring did not accept the key. It may be locked."** Unlock it, for example by signing in to the desktop again.

**"Windows could not open its data protection."** CostWire uses Windows PowerShell to encrypt keys, and some companies block it. Put the key in [an environment variable or a `.env` file](configuration.md#keys) instead.

## The data is missing or cannot be saved

**My numbers are gone.** You probably started a CostWire that uses another folder. `costwire doctor` shows which one is in use. A copy of the source code that has data in its own `data` folder uses that folder. Every other CostWire uses the [data folder](configuration.md#the-data-folder) of your user account.

**"There is nothing here, but there are backups"** The data file is gone, or CostWire looks in the wrong folder. If the folder is right, `costwire restore latest` [brings the data back](backup.md#when-the-data-is-damaged).

**"The data file is damaged"** [Go back to a backup](backup.md#when-the-data-is-damaged).

**"Another CostWire is busy writing."** Two are using the same folder. That is allowed. Try again in a moment.

**"The disk is full."** Nothing was saved. Make space, then try again.

**"The data folder cannot be written to."** Check the permissions of the folder, then try again.

## Still stuck?

[Open an issue](https://github.com/ExtraHighEffort-Labs/costwire/issues) and add the output of `costwire doctor`. It names the providers you use, but has no account names, amounts or keys in it. If a screenshot helps, take it in the demo (`costwire demo`) if you can, so that you do not share what you spend.

Do not report a security problem there. [Report it privately](../SECURITY.md).
