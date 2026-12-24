<h1><img src="docs/images/banner.png" alt="CostWire. Know what your apps cost."></h1>

**CostWire shows what each of your apps costs.** It reads the bills of the services you use, such as OpenAI, Claude, AWS, Vercel and Twilio, and adds them up per app. You see what you spent, what the month will come to, and when prepaid credit runs out.

**What made the bill jump?** Open an unusual spending alert or compare two periods in **Spend → What changed**. Trace the difference to a project, account, model or key. When a provider reports quantities, CostWire can separate changes in usage from changes in unit price. [Try it in the terminal](docs/commands.md#why) with `costwire why --demo`.

It is free and open source, and it runs on your own computer. There is no account to create, and you don't have to change the code of your apps.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img src="docs/images/overview-light.png" alt="The overview: $477.46 spent this month, about $1,006 expected, a chart of the month, the cost of each project and service, what needs a look, and what is left on each balance.">
</picture>

*All pictures show the built-in demo. Its names and amounts are invented.*

**[Try the browser demo](https://extrahigheffort-labs.github.io/costwire/demo/) · [Download](#1-download-and-start) · [Let your agent set it up](#let-your-coding-agent-set-it-up) · [Getting started](docs/getting-started.md) · [How to use each page](docs/using-costwire.md) · [All guides](docs/README.md)**

## Quick start

**Updating from an earlier version?** CostWire backs up and converts the database on first start. Keep that backup to [return to an older version](docs/installation.md#go-back-to-an-older-version).

### Let your coding agent set it up

Do you use Claude Code, Codex, Cursor or another coding agent on your computer? Paste this into it:

```text
Set up CostWire on this computer. It is a local dashboard that shows what my API and cloud services cost per app.
Repository: https://github.com/ExtraHighEffort-Labs/costwire (branch prod)

If CostWire is already installed, stop and ask before upgrading. Explain the database conversion and verify a backup first.

1. Check that I have Git and Node.js 22.16 or newer. If something is missing, tell me and ask before you install it.
2. Ask me which folder to use. Clone the repository there, then read README.md and docs/installation.md. There is nothing to build and no package to install.
3. Start it in the background from that folder: node bin/costwire.mjs start --background
   If the port is taken, find out by what. Do not stop another program without asking me. Use --port with another number instead.
4. Run node bin/costwire.mjs doctor and fix what it reports. Then give me the address of the dashboard.
5. Ask me which services I pay for. For each one, read its page in docs/providers/ and tell me which key to make, where, and what that key can do. Prefer keys that can only read.
6. I paste the keys into the dashboard myself, under Accounts > Connect. Never ask me for a key in this chat, and do not search my files or environment for keys.
7. When I say that an account is connected, run node bin/costwire.mjs accounts and tell me whether it was read. If it was not, use docs/troubleshooting.md.
8. Ask me whether CostWire should start when I sign in. Only if I say yes, run node bin/costwire.mjs autostart on

Do not change the code, and do not make the dashboard reachable from other computers. At the end, tell me how to open, stop and update it.
```

Or do it yourself in a few minutes:

### 1. Download and start

The newest version is **0.1.110**. You don't need to install anything else.

| Your computer | Download | Start it |
|---|---|---|
| Windows | [Windows, 64-bit](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-windows-x64.zip) · [Windows on ARM](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-windows-arm64.zip) | Right-click the file, choose **Extract All**, then double-click `CostWire.cmd` in the new folder |
| Mac | [Apple silicon](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-macos-arm64.tar.gz) · [Intel](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-macos-x64.tar.gz) | In a terminal: `cd ~/Downloads`, `tar -xf costwire-*.tar*`, then `./costwire/costwire` |
| Linux | [64-bit](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-linux-x64.tar.gz) · [ARM](https://github.com/ExtraHighEffort-Labs/costwire/releases/download/v0.1.110/costwire-0.1.110-linux-arm64.tar.gz) | The same as on a Mac |

The dashboard opens. If it doesn't, go to http://localhost:4321. The Windows app is unsigned. [Verify your download](docs/installation.md#check-the-download) before opening it. [Steps for each system](docs/installation.md#without-node)

You have [Node.js](https://nodejs.org) 22.16 or newer and prefer the source code? That needs no installation either:

```sh
git clone https://github.com/ExtraHighEffort-Labs/costwire.git
cd costwire
node bin/costwire.mjs
```

[Installation](docs/installation.md) also covers Docker, updates, and starting CostWire with your computer.

### 2. Look around

On the first page, choose **Open the demo**. It is the whole app, filled with invented data. Click and change anything you like. It never touches your own data.

### 3. Connect your first account

1. Go to **Accounts** and choose **Connect an account**.
2. Pick a service. CostWire shows you which key to make, where to make it, and what that key is able to do.
3. Paste the key. CostWire reads what you were charged, for most services up to a year back.

No key you want to use? [Import the bill as a CSV file](docs/importing.md), or enter it as a fixed cost.

### 4. See what each app costs

In CostWire, an app is a **project**. Costs that carry the same name at different services go into the same project automatically. You decide about the rest on the **Projects** page. [How projects work](docs/projects.md)

[Getting started](docs/getting-started.md) takes you through all of this step by step.

## What you can do with it

| You want to know | Where to look |
|---|---|
| What did I spend this month, and what will it come to? | **Overview** |
| What changed between two periods? | **Spend → What changed** |
| Why was that day so expensive? | **Spend**. Click the day in the chart |
| What does this app cost? | **Projects** |
| When does my prepaid credit run out? | **Overview** and **Accounts** |
| Will I stay within my budget? | **Budgets** |
| What do my servers, domains and subscriptions cost? | **Fixed costs** |
| Does this app earn more than it costs? | **Revenue** |
| Did something unusual happen? | **Alerts** |
| What do I send to my accountant? | **Reports**, to print or as a CSV file |

In this example, a Tuesday cost $81. Three clicks show why: images, made for one app.

<img src="docs/images/demo.gif" alt="In the demo, a click on the tall bar of December 15 shows what the $81.35 was: 71% is image generation at OpenAI. The Projects tab shows whose it was: Clayframe, $65.47. A click on Clayframe shows $63.20 at OpenAI, sixteen times as much as the day before.">

There is also a command line. `costwire report` prints the numbers in the terminal, and `costwire doctor` checks that everything is in order. [All commands](docs/commands.md)

## What it can read

| | |
|---|---|
| **AI** | OpenAI, Claude, xAI, DeepSeek, OpenRouter, Together AI, ElevenLabs, Deepgram, MiniMax, fal.ai, Replicate |
| **Cloud and hosting** | Google Cloud with Gemini, AWS, Cloudflare, DigitalOcean, Vercel, Railway, Supabase, MongoDB Atlas, Vast.ai, Runpod |
| **Messages, payments, code** | Twilio, Resend, Stripe, GitHub |
| **Everything else** | [A CSV file](docs/importing.md), or a fixed cost |

Not every service tells you the same. OpenAI reports every dollar, but Replicate only reports how long something ran. [The list of providers](docs/providers.md) says what you get from each one.

## Can you trust the numbers?

Click any amount to see where it comes from. CostWire tells you which amounts a service **reported** and which it **estimated**. A day it could not read is shown as unknown, never as $0. [How the numbers are worked out](docs/accounting.md)

We use CostWire on Windows 11. Our release workflow tests the downloads on Windows, macOS and Linux, on both x64 and ARM64. It also checks the Docker image.

## Are your keys safe?

- **They stay on your computer**, in the place where your system keeps its own secrets: encrypted for your Windows account, in the macOS keychain, or in the Linux keyring. If your system has none, CostWire asks before it saves a key as plain text.
- **Each key is sent only to its own service.** There is no telemetry and no check for updates.
- **CostWire only reads.** But some services have no key that can only read. CostWire warns you before you paste one of those.
- **Only your computer can open the dashboard**, unless you [allow others](docs/configuration.md#from-another-computer).

[Privacy and security](docs/privacy.md) has the details.

## Help

| | |
|---|---|
| Something does not work | [Troubleshooting](docs/troubleshooting.md) |
| Updating, moving or removing CostWire | [Installation](docs/installation.md), [Backup and restore](docs/backup.md) |
| Another tool may suit you better | [Comparison](docs/comparison.md) |
| What is new | [Changelog](CHANGELOG.md) |
| A question, an idea or a wrong number | [Contributing](CONTRIBUTING.md) |
| A security problem | [Report it privately](SECURITY.md) |

## License

[Apache License 2.0](LICENSE). Parts made by others are listed in [Third-party notices](THIRD-PARTY-NOTICES.md). CostWire is not affiliated with any of the services it reads. Their names and logos belong to their owners.
