# Configuration

CostWire works without any configuration. This page helps you change a setting, find or move your data, keep keys in the environment, and open the dashboard from another computer.

- [Settings in the dashboard](#settings-in-the-dashboard)
- [The data folder](#the-data-folder)
- [The environment](#the-environment): [how CostWire runs](#how-costwire-runs), [keys](#keys)
- [From another computer](#from-another-computer)
- [A copy that only shows](#a-copy-that-only-shows)

## Settings in the dashboard

1. Open **Settings**.
2. Choose a tab: **General**, **Counting**, **Currency** or **Alerts**.
3. Change the setting. It is saved at once, and you see **Saved**.

| Tab | Setting | At first | What else there is |
|---|---|---|---|
| General | Appearance | Like the system | Light or Dark. Only for this browser |
| General | Read accounts | Every hour | Every 15 minutes to once a day, or only when you ask |
| General | Create projects automatically | On | CostWire makes a project when a provider names one. The same name at two providers becomes one project. Switched off, costs wait under Unassigned |
| General | Show revenue | When there is some | Always or Never |
| Counting | How the rest of the month is estimated | Last 7 full days | This month so far |
| Counting | When fixed costs count | On the day they are charged | Evened out over the time they pay for |
| Currency | Show everything in | Every currency by itself | One currency for everything, with the rates of the European Central Bank or your own |
| Alerts | How much to mention | Normal | Little, or A lot |
| Alerts | What to look for | Everything | You can switch off each kind |

Three kinds of alert have a limit you can change:

| Alert | At first |
|---|---|
| Prepaid balances running low | Less than 7 days left |
| Allowances almost used up | From 80% used |
| Renewals and ending trials | Up to 14 days ahead |

A prepaid balance is money you paid in before you use it. An allowance is an amount your plan includes. A single account can have its own limit for its balance, on the page of the account. Alerts are only shown in the dashboard and in `costwire report`. CostWire sends nothing to anyone.

There are two more tabs. **Data and keys** shows your data folder, where your keys are kept, the files you imported and your [backups](backup.md). **About** shows the version.

## The data folder

Everything CostWire knows is in one folder:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\CostWire` |
| macOS | `~/Library/Application Support/CostWire` |
| Linux | `$XDG_DATA_HOME/costwire`, usually `~/.local/share/costwire` |
| Docker | `/data` in the container, kept in the volume `data` |

To see which folder is in use, open **Settings > Data and keys** or run `costwire doctor`. A folder with the source code that already has data in its own `data` folder uses that one.

### Use another folder

- **For one command:** add `--data FOLDER`, for example `costwire start --data /path/to/folder`.
- **Always:** set the [variable](#the-environment) `COSTWIRE_DATA_DIR` to the folder.

Write the whole path. A shorter one such as `my-costs` counts from the folder you are in. With the source code, a short path in `COSTWIRE_DATA_DIR` counts from the folder of the code.

> [!WARNING]
> Choose a folder that only you can open, such as one inside your user folder. Whoever can write to it can change your numbers and your settings. On Windows, every account on the computer can usually write to a folder directly on a drive, such as `C:\costs`. `costwire doctor` warns you about this.

### What is in it

| File | What it holds |
|---|---|
| `costwire.db` | Accounts, charges, projects, budgets and settings, as an SQLite database. While CostWire runs, two more files belong to it, ending in `-wal` and `-shm` |
| `secrets.dat` | Windows only: your keys, encrypted for your Windows account |
| `credentials.json` | Your keys as plain text. Only there if you chose to keep them that way |
| `backups/` | Copies of the database, without keys. CostWire makes one every week, and you can [make more](backup.md) |
| `costwire-damaged-….db` | Only there if your data was [damaged](backup.md#when-the-data-is-damaged) and you went back to a backup. You can delete it when nothing is missing |
| `running.json` | Only while CostWire runs. `costwire stop` needs it |
| `costwire.log` | Messages, when CostWire runs in the background |
| `.env` | Your settings and keys, if you made this file |

On macOS your keys are in the keychain, and on Linux in the keyring of your desktop, not in this folder. See [Privacy and security](privacy.md).

## The environment

You can set how CostWire runs, and give it keys, with environment variables. These are named values that a program reads when it starts. The easiest way is a file called `.env`:

1. Run `costwire doctor` to see your data folder.
2. Make a text file called `.env` in that folder. In Notepad, choose **All files** as the type when you save it, or it becomes `.env.txt`.
3. Write one setting on each line, for example `COSTWIRE_PORT=4400`. The file [`.env.example`](../.env.example) has all of them to copy from.
4. Stop CostWire and start it again.
5. Run `costwire doctor`. The line **Settings files** shows your file.

If you use the source code, you can also put the `.env` next to the code. With Docker, it has to be there, next to `compose.yaml`.

When a name is set in more than one place, the first of these wins:

1. An environment variable of your system or terminal
2. The `.env` next to the source code
3. The `.env` in the data folder

CostWire does not read a `.env` in the folder you happen to be in. That one belongs to another project.

### How CostWire runs

| Variable | At first | What it does |
|---|---|---|
| `COSTWIRE_PORT` | `4321` | The port of the dashboard: the number after `localhost:`. `PORT` works too, but other programs also set it |
| `COSTWIRE_DATA_DIR` | [see above](#the-data-folder) | The data folder. Set it as an environment variable, or in the `.env` next to the source code |
| `SYNC_INTERVAL_MINUTES` | `60` | Read accounts every N minutes. `0` reads only when you ask. The setting in the dashboard is then locked |
| `STALE_AFTER_HOURS` | `6` | An account that was not read for this many hours is shown as **Not read lately**, and as `old` on the command line. AWS is read about once a day, so it shows that most of the time |
| `COSTWIRE_ACCESS_TOKEN` | not set | A text that everyone has to enter before they see anything. At least 16 characters that nobody can guess |
| `DASHBOARD_HOSTS` | not set | The names a [reverse proxy](#behind-a-reverse-proxy) answers on, separated by commas |
| `COSTWIRE_FRAME_SITES` | not set | The sites that may [show the dashboard inside their own page](#inside-a-page-of-your-own), separated by commas |
| `COSTWIRE_READONLY` | not set | `1` refuses every change and every reading. See [A copy that only shows](#a-copy-that-only-shows) |
| `COSTWIRE_ENV_FILE` | not set | Read this one file and no other `.env`. Only works as an environment variable |
| `COSTWIRE_CONTAINER` | not set | The Docker image sets it. Do not set it yourself: CostWire then answers other computers too |

The older names `WHATSMYCOST_DATA_DIR` and `WHATSMYCOST_READONLY` still work.

### Keys

You normally connect an account in the dashboard, and CostWire keeps the key encrypted where your system can do that. Use a variable if you want to keep the key yourself, for example on a server or with Docker.

1. Find the name of the variable in the table below.
2. Follow the link to the provider to see how to make a key that can do as little as possible.
3. Write the key into your [`.env` file](#the-environment), for example `DEEPSEEK_API_KEY=your-key`.
4. Start CostWire again. The account is there under **Accounts**.

CostWire reads the key from there each time and never copies it. The `.env` file is plain text, so everyone who can read it can use your keys.

| Provider | Key | Options |
|---|---|---|
| [OpenAI](providers/openai.md) | `OPENAI_ADMIN_KEY` | |
| [Claude](providers/anthropic.md) | `ANTHROPIC_ADMIN_KEY`, or `ANTHROPIC_ANALYTICS_KEY` for Claude Enterprise | |
| [xAI](providers/xai.md) | `XAI_MANAGEMENT_KEY` | |
| [DeepSeek](providers/deepseek.md) | `DEEPSEEK_API_KEY` | |
| [OpenRouter](providers/openrouter.md) | `OPENROUTER_MANAGEMENT_KEY` | |
| [Together AI](providers/together.md) | `TOGETHER_ORG_API_KEY` | |
| [ElevenLabs](providers/elevenlabs.md) | `ELEVENLABS_BILLING_KEY`. The name from 0.1.0, `ELEVENLABS_API_KEY`, still works | |
| [Deepgram](providers/deepgram.md) | `DEEPGRAM_BILLING_KEY` | `DEEPGRAM_OVERAGE=1`: Deepgram bills what goes beyond the credit |
| [MiniMax](providers/minimax.md) | `MINIMAX_API_KEY` | `MINIMAX_REGION`: `global` or `cn` |
| [fal.ai](providers/fal.md) | `FAL_BILLING_KEY` | `FAL_INVOICED=1`: fal sends you an invoice |
| [Replicate](providers/replicate.md) | `REPLICATE_BILLING_TOKEN` | |
| [AWS](providers/aws.md) | `AWS_COST_ACCESS_KEY_ID` and `AWS_COST_SECRET_ACCESS_KEY` | `AWS_COST_TAG`: split by this cost allocation tag |
| [Google Cloud](providers/google.md) | `GOOGLE_BILLING_KEY`: the whole JSON key file, on one line | `GOOGLE_BILLING_TABLE`: the billing export. `GOOGLE_BILLING_MAX_GB`: the most a reading may scan |
| [Cloudflare](providers/cloudflare.md) | `CLOUDFLARE_BILLING_TOKEN` | `CLOUDFLARE_ACCOUNT_ID`: when the token can see several accounts |
| [DigitalOcean](providers/digitalocean.md) | `DIGITALOCEAN_BILLING_TOKEN` | |
| [Vercel](providers/vercel.md) | `VERCEL_BILLING_TOKEN` | `VERCEL_BILLING_TEAM`: only for a token of the whole account |
| [Railway](providers/railway.md) | `RAILWAY_BILLING_TOKEN` | `RAILWAY_BILLING_WORKSPACE`: when the token can see several workspaces |
| [Supabase](providers/supabase.md) | `SUPABASE_BILLING_TOKEN` | `SUPABASE_BILLING_ORG`: when the token can see several organizations |
| [MongoDB Atlas](providers/mongodb.md) | `MONGODB_BILLING_CLIENT_ID` and `MONGODB_BILLING_CLIENT_SECRET` | `MONGODB_MARKETPLACE=1`: Atlas is on the bill of another cloud |
| [Vast.ai](providers/vast.md) | `VAST_BILLING_KEY`. The name from 0.1.0, `VAST_API_KEY`, still works | |
| [Runpod](providers/runpod.md) | `RUNPOD_BILLING_KEY` | |
| [Twilio](providers/twilio.md) | `TWILIO_ACCOUNT_SID` with `TWILIO_API_KEY` and `TWILIO_API_SECRET`, or with `TWILIO_AUTH_TOKEN` | `TWILIO_MAIN_ONLY=1`: leave subaccounts out. `TWILIO_INVOICED=1`: Twilio sends you an invoice |
| [Resend](providers/resend.md) | `RESEND_API_KEY` | |
| [Stripe](providers/stripe.md) | `STRIPE_READ_KEY` | |
| [GitHub](providers/github.md) | `GITHUB_BILLING_TOKEN` | `GITHUB_BILLING_ORG`: read the bill of an organization |

**Options.** An option in the environment only counts when the key of that account is in the environment too. It wins over the setting in the dashboard. To turn a switch on, write `1`, `yes`, `on` or `true`.

**A second account of the same provider.** Add two underscores and a name to every variable of that account, options included. For example, `OPENAI_ADMIN_KEY__STUDIO` is a second OpenAI account. A second Twilio account has `TWILIO_ACCOUNT_SID__SHOP`, `TWILIO_API_KEY__SHOP` and `TWILIO_API_SECRET__SHOP`. The name can have letters, digits and underscores.

**The same account twice.** If a provider is already connected in the dashboard, CostWire does not use the variable without a name. If two keys open the same account, CostWire does not read the second one and asks you to join the two, so that nothing is counted twice. A few providers do not say which account a key belongs to. For those, CostWire warns you when two balances move in exactly the same way.

## From another computer

Only the computer that CostWire runs on can open the dashboard. This is also true with [Docker](installation.md#with-docker), as `compose.yaml` sets it up. To see it from another device, use one of these ways.

| You have | Use |
|---|---|
| A server you reach with SSH | [SSH](#with-ssh). Nothing to set up |
| Your own devices in a Tailscale network | [Tailscale](#with-tailscale) |
| A reverse proxy with a name of its own | [Your proxy, with an access token](#behind-a-reverse-proxy) |

The dashboard shows what you spend, and whoever opens it can change what it records. Keep it out of the public internet.

### With SSH

1. On your own computer, run this with the name of your server:

   ```sh
   ssh -L 4321:localhost:4321 you@your-server
   ```

2. Leave it open and go to http://localhost:4321.

### With Tailscale

1. If other people are in your Tailscale network, set `COSTWIRE_ACCESS_TOKEN` in your [`.env` file](#the-environment) and start CostWire again. Without it, they can see and change everything.
2. On the computer that runs CostWire, run:

   ```sh
   tailscale serve --bg --https=8448 http://127.0.0.1:4321
   ```

3. On the other device, open `https://<computer>.<your-tailnet>.ts.net:8448`.

CostWire recognizes the Tailscale name of its own computer, so you do not have to set it. Do not use `tailscale funnel`. It puts the dashboard on the public internet.

### Behind a reverse proxy

A reverse proxy is a web server that passes requests on to CostWire.

1. Write both of these into your [`.env` file](#the-environment), with your own name and your own token. CostWire refuses the token shown here. `openssl rand -hex 24` prints a good one.

   ```sh
   DASHBOARD_HOSTS=costs.example.com
   COSTWIRE_ACCESS_TOKEN=a-long-random-text
   ```

2. Let the proxy use HTTPS, pass requests on to `http://127.0.0.1:4321`, and send the header `X-Forwarded-Proto: https`.
3. Start CostWire again.
4. Open your address, enter the token under **Access token** and choose **Open**.

CostWire refuses every name that is not in `DASHBOARD_HOSTS`. If you leave out the token, CostWire starts, but warns you that whoever can open the address can see and change everything.

### Inside a page of your own

No other site can show the dashboard in a frame. If you have a start page or a control panel of your own that should, name it in your [`.env` file](#the-environment) and start CostWire again:

```sh
COSTWIRE_FRAME_SITES=https://home.example.com
```

Write the whole address with `https://` and without a path. The other page can show the dashboard, but it cannot read anything from it.

### How the access token works

- A browser stays signed in for 30 days, also when CostWire starts again in between.
- To sign out one browser, choose **Settings > General > Sign out**. To sign out all of them, set a new token and start CostWire again.
- After ten wrong tokens, CostWire checks only one every three seconds. Browsers that are signed in do not notice.
- Browsers keep a sign-in per name, not per port. If you run two dashboards with different tokens on the same name, signing in to one signs you out of the other.

## A copy that only shows

You can let someone look at your numbers without letting them change anything. Make a copy of your data and start a second CostWire on it.

1. Save a backup of your data:

   ```sh
   costwire backup costwire-copy.db
   ```

2. Put it into a new, empty folder:

   ```sh
   costwire restore costwire-copy.db --data /path/to/copy
   ```

3. Make a file called `.env` in that folder, with these lines. Write a token of your own:

   ```sh
   COSTWIRE_READONLY=1
   COSTWIRE_ACCESS_TOKEN=a-long-random-text
   ```

4. Start it on another port:

   ```sh
   costwire start --data /path/to/copy --port 4330
   ```

5. Give the other person [a way to open it](#from-another-computer), with port 4330, and the token.

The copy does not follow your own data. To bring it up to date, stop it, take the first line out of its `.env`, restore a newer backup, and put the line back.

Stop the copy with Ctrl+C. `costwire stop` does not find a read-only CostWire.

**What it refuses:** every change, every reading of a provider, and backups into its own folder. `costwire backup FILE` still saves one where you say. After a restart, everyone has to enter the token again.

**What it leaves out:** whose an account is and its id at the provider, how it is read, the last characters of its key, what a provider answered when a reading failed, and where your data is kept.

> [!WARNING]
> Everything else can be seen, and that is more than amounts: the names of your accounts, projects, keys and users, your notes, and the names of files you imported. Look through the copy yourself before you share it.

To show CostWire without your own numbers, use the [demo](installation.md#look-around-first).
