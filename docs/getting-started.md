# Getting started

This page takes you from starting CostWire to seeing what each of your apps costs. Plan about 15 minutes, plus the time your provider takes to give you a key.

1. [Start CostWire](#1-start-costwire)
2. [Look at the demo](#2-look-at-the-demo)
3. [Connect your first account](#3-connect-your-first-account)
4. [Check that the numbers are right](#4-check-that-the-numbers-are-right)
5. [Put costs into projects](#5-put-costs-into-projects)
6. [Set a budget](#6-set-a-budget)
7. [Look at it once a week](#7-look-at-it-once-a-week)

A few words you will meet:

| Word | Meaning |
|---|---|
| Provider, or service | A company that charges you, such as OpenAI or AWS |
| Account | One login at a provider that CostWire reads |
| Project | One of your apps, or anything else you want a separate total for |
| Key | A secret text from the provider that lets a program read your account |
| Forecast | What the month is expected to cost by its last day |
| Prepaid balance | Money you paid in advance and use up over time |

## 1. Start CostWire

1. Get CostWire. [Installation](installation.md) shows every way. The simplest is a download with everything in it.
2. Start it:

   | You use | Do this |
   |---|---|
   | The download on Windows | Double-click `CostWire.cmd` in the folder `CostWire` |
   | The download on a Mac or Linux | Type `./costwire` in the folder `costwire` |
   | The package for npm | Type `costwire` |
   | The source code | Type `node bin/costwire.mjs` in its folder |

   This guide writes `costwire` for all of them. [What to type instead](installation.md#what-to-type-in-the-other-guides)
3. The dashboard opens at http://localhost:4321. If it does not, open that address yourself. You see a page called **Welcome**.

There is no account to create. Your data stays in a folder on this computer, and the **Welcome** page shows which one.

Leave CostWire running while you use it. To stop it, press Ctrl+C in its terminal. With the Windows download, close the black window.

## 2. Look at the demo

The demo is the whole program with invented data. It is separate from your own data, contacts no provider and saves nothing.

1. On the **Welcome** page, click **Open the demo**. You see the **Overview** of an invented developer. The large number is what this month cost so far. **Expected by** is the forecast.
2. Above the chart, click **Per day**. You see one bar for each day.
3. Click a bar. You see what was charged on that day.
4. In the menu on the left, click **Projects**, then **Inkwren**. You see what that app costs, and under **What it uses**, which services it pays for.
5. At the top, click **Leave the demo**. You are back in your own CostWire.

One account in the demo, AWS, cannot be read. That is on purpose, so you can see how CostWire shows missing days.

You can also start the demo by itself with `costwire demo`. It opens at http://localhost:4322.

## 3. Connect your first account

Begin with the service that costs you most. Its page in the [list of providers](providers.md) explains how to make the key and what the key can do.

1. Click **Connect an account**. Later you find the same page under **Accounts → Connect**.
2. Under **Choose a provider**, click your service. You see three numbered steps.
3. Follow **Make a key for CostWire**. The button **Open** with the name of the provider takes you to the right page there. The key your app already uses often does not work, because many providers show costs only to a special key.
4. Read **Know what it can do** ([what the warning means](#what-the-key-warning-means)). It also says when a provider charges for being read. AWS does: usually about $0.60 a month.
5. Under **Paste it here**, paste the key.
6. Click **Connect** with the name of the provider. CostWire tries the key once. If it works, you see that the account is connected. If it does not, you see why, and nothing is saved.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/connect-dark.png">
  <img src="images/connect-light.png" alt="The page Connect an account in the demo: providers grouped by kind, each with what CostWire can read from it.">
</picture>

*The page in the demo, where nothing can be connected. In your own CostWire, a field to paste a key is at the top.*

If your key is already in a `.env` file, you can paste the key or its line at the top of the **Connect an account** page. CostWire finds out which provider it belongs to. Click **Continue** to go on.

Your service is not in the list? [Read a file from its billing page](importing.md), or [add it as a fixed cost](using-costwire.md#add-a-fixed-cost).

### What the key warning means

CostWire only reads. The warning tells you what someone else could do with this key if they got hold of it.

| You see | Meaning |
|---|---|
| **Can only read** | The key can show data but change nothing |
| **Can do a little more than read** | The key has a few other rights. The text next to it names them |
| **Can do much more than read** | The key could, for example, spend money or change your account. Some providers offer no weaker key |

If a key can do more than you are comfortable with, do not connect it. [Read the bill as a file](importing.md) instead.

On the right, **Where it is kept** says where your key is stored. If this computer cannot encrypt keys, CostWire asks you before it stores one as plain text. A key goes to its own provider and to nobody else. [Privacy and security](privacy.md) has the details.

### While it reads

CostWire starts to read the history right away. This can take a minute, and you do not have to wait on the page. Leave CostWire running. The bottom of the menu shows **Reading** with the name of the account, and later when it was last read.

How far back the history goes depends on the provider. For most it is several months to a year. For some, such as DeepSeek, it starts today, because they only say how much money is left. The [list of providers](providers.md) says how far each one looks back.

After that, CostWire reads your accounts every hour while it runs. It reads a few less often, for example AWS about once a day.

## 4. Check that the numbers are right

Do this once for each account. Then you know that you can rely on it.

1. Open the billing page of the provider and find the last finished month.
2. In CostWire, click **Accounts**, then the account.
3. At the top right, click the arrow to the left of **This month**. You see the month before.
4. Compare the total with the bill. If you see **Before credits** as well, compare that with the amount before credits on the bill.

If the two differ, look for the reason here:

| Possible reason | What to do |
|---|---|
| Days are missing. You see that the account **is not complete** or **was added later** | Click those words to see which days. [Fill them from a file](importing.md) if you need them |
| The provider gave you a credit that it does not report | [Add the credit](using-costwire.md#add-a-credit) |
| The bill has tax, a minimum charge or another item the provider does not report | See **What it cannot tell** on the page of the account |
| The month has only just ended | Wait a few days. Some providers report late |
| Your bill does not run from the first to the last day of a month | Compare the same days. Click **This month** and enter them under **From** and **To** |
| You compare with a payment into a prepaid balance | Adding money is not a cost in CostWire. Using it is |

If none of this explains it, please [report the number](../CONTRIBUTING.md#a-number-is-wrong). It also helps to hear that a month was right.

## 5. Put costs into projects

CostWire does part of this for you. If a provider splits its bill by project, API key or something similar, CostWire makes a project from each clear name. The same name at two providers becomes one project.

1. Click **Projects**. You see the projects CostWire made. **Unassigned** is what belongs to no project yet.
2. If one of your apps is missing, click **Add** (**Add a project** when the list is empty). Type its name and click **Add project**. Then go back to **Projects**.
3. Click the tab **Assign costs**, then **Not assigned**. You see every key, workspace and account that has no project.
4. In a row, click **No project** and choose the project. The cost moves there, for the past as well.
5. Repeat this until the list is empty, or until only costs are left that belong to no app.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/assign-dark.png">
  <img src="images/assign-light.png" alt="The Assign costs tab: a list of keys, workspaces and accounts, each with the project it belongs to and its cost in the last 30 days.">
</picture>

If CostWire asks whether two things belong together, click **Assign** or **No**.

This only decides where a cost is counted. It never changes what the provider billed, and you can undo every change under **Projects → Changes**. To share one cost between several apps, see [Projects](projects.md).

A server, a domain or a subscription that no provider reports? [Add it as a fixed cost](using-costwire.md#add-a-fixed-cost), so that it is in the total.

## 6. Set a budget

A budget warns you when you spend too much, or are on course to. It does not stop any service.

1. Click **Budgets**, then **Add a budget** (**Add** when there is one already).
2. Leave **What it is for** at **Everything**.
3. Under **May cost**, enter the most you want to spend. Leave **Counted** at **Every month**. If CostWire knows them, it shows last month's cost and this month's forecast for comparison.
4. Click **Add budget**. You see how much is used and what is expected by the end of the month.

CostWire warns you at 80% and 100%, and when the forecast is higher than the budget. In the first three days of a month it only does that when the forecast is far over. The warning appears under **Alerts** and on the **Overview**. CostWire sends no email and no message, so you have to look.

## 7. Look at it once a week

Two minutes are enough:

| Look at | Ask yourself |
|---|---|
| **Overview → Needs a look** | Is anything wrong? Click an entry to see what to do |
| **Overview → Expected by** | Will the month cost what you planned? |
| **Overview → What is left** | Does a prepaid balance run out soon? |
| **Projects → Unassigned** | Is there something new without a project? |
| The bottom of the menu | Does it say that an account cannot be read? Click it to see why |

CostWire only reads while it runs. When you start it again, it asks for the days in between. Most providers still have them. Providers that only show a balance do not, so for them it is better to let CostWire run all the time:

```sh
costwire autostart on
```

This starts it whenever you sign in to your computer. `costwire autostart off` ends that.

## Next

- [Using CostWire](using-costwire.md) explains every page.
- [Projects](projects.md) explains how costs find their app.
- [How the numbers are worked out](accounting.md) has every rule, with examples.
- [Troubleshooting](troubleshooting.md) helps when something does not work.
