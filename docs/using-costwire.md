# Using CostWire

This page explains the usual tasks in CostWire. If you have not connected anything yet, begin with [Getting started](getting-started.md).

| I want to… | Go to |
|---|---|
| Know what this month costs, and what it will come to | [Overview](#overview) |
| Find out why a day or a month was expensive | [Spend](#find-out-what-made-a-day-expensive) |
| See what one app costs | [Projects](#projects) |
| Move a cost to another app, or share it | [Projects](#move-a-cost-to-another-project) |
| Connect a service, or replace a key | [Accounts](#accounts) |
| Know when a prepaid balance runs out | [Accounts](#accounts) |
| Tell CostWire that I added money to a balance | [Accounts](#add-money-you-paid-in) |
| Take a credit off my costs | [Accounts](#add-a-credit) |
| Count a server, a domain or a subscription | [Fixed costs](#fixed-costs) |
| See whether an app earns what it costs | [Revenue](#revenue) |
| Be warned before I spend too much | [Budgets](#budgets) and [Alerts](#alerts) |
| Price a subscription, test usage limits or find break-even | [Simulator](financial-tools.md#scenarios) |
| See how much a customer costs or compare alternatives | [Customers and Savings Center](financial-tools.md#savings-center-and-customers) |
| Plan for renewals and expected receipts | [Calendar](financial-tools.md#calendar) |
| Compare a provider invoice with recorded charges | [Invoices](financial-tools.md#invoices) |
| Check the last quarter or download a private PDF | [Financial review](financial-tools.md#financial-review) |
| Choose desktop warnings and scheduled reports | [Desktop & alerts](financial-tools.md#desktop) |
| Print the costs, or open them in a spreadsheet | [Reports](#reports) |
| See everything in one currency | [Settings](#show-everything-in-one-currency) |
| Make a backup | [Settings](#make-a-backup) |

You can try almost all of this in the demo, without risk: `costwire demo`. Only connecting and reading accounts, and making backups, need your own CostWire. Every name and amount in it is invented, also in the pictures on this page.

## How to read the numbers

### Marks for estimated, unknown and incomplete amounts

| You see | Meaning |
|---|---|
| **≈** before an amount | Worked out ahead of time, such as a forecast or a usual day |
| **unknown** | Nobody knows the amount, because it could not be read. It does not mean zero |
| **is not complete**, with a warning sign | Some days of an account could not be read in full. The total is at least what you see. Click the words to see the days |
| **was added later** | CostWire knows nothing from before the first reading. The total for a longer time can be too low |
| **waits for a file** | The account is only known from files, and there is none for these days yet |
| An orange line under a day in a chart | Not everything could be read on that day |
| A gray line under a day in a chart | Not every account was read yet on that day |
| **\*** after a change in percent | An account, or its last days, is left out of this comparison. Point at the number to see which |
| **no exchange rate** | An amount in another currency is not in this total. [Add a rate](#show-everything-in-one-currency) |

Below most large numbers you see words like **95% reported and 5% estimated**. They say where the amounts come from:

| Word | Meaning |
|---|---|
| **Reported** | The provider stated the amount |
| **Allocated** | The provider stated a total, and CostWire divided it by usage |
| **Estimated** | CostWire worked it out, for example from a falling balance or a published price |
| **Manual** | You entered it, or it comes from a file you chose |
| **Incomplete** | A minimum. Part of it could not be read |

Click the words, then one of the entries, to see the charges behind it.

### Words that appear on many pages

| Word | Meaning |
|---|---|
| **After credits** | What is left to pay after credits are taken off. The large numbers are after credits |
| **Before credits** | What was charged before that |
| **Expected by …** | The forecast: what was spent so far, plus a usual day for each day that is left, plus plans and fixed costs that are still due |
| **A usual day** | The average of the last 7 full days |
| **20% more than Nov 1 to 17** | A comparison with the same number of full days before. Today is left out. Click the dates to see both amounts |
| **Also this month** | Amounts in other currencies or units. They are never added to the total |

A day is a day in UTC, because most providers bill that way. It can begin at another hour than your own day. [How the numbers are worked out](accounting.md) has every rule.

### Finding your way

- **Search** at the top of the menu, or Ctrl+K (⌘K on a Mac), finds any page, project or account by name. On a phone, tap the magnifying glass.
- On **Overview**, **Spend**, **Projects**, **Revenue**, **Reports** and the page of one project or account, the button **This month** changes the days. The arrows next to it go one month back or forward.
- The demo starts in dark mode. Use the sun or moon in the demo banner to change it. A regular installation follows your system until you choose a theme in **Settings → Appearance**.
- Click a row in a table to see what is behind it.
- The small table button next to a chart shows the same numbers as a table.
- The bottom of the menu says when your accounts were read. The round arrows next to it read them all now.

## Overview

The **Overview** shows what each project costs and earns, where money is going and what needs attention. Use **Automatic** for a financial summary when revenue is available. Choose **Developer** to lead with expenses, **Founder** for the pricing and margin view or **Portfolio** to put the project ranking first. The display choice and collapsed navigation groups stay in this browser.

Use the project selector above Search to open a project. Pick **All projects** to return to the whole business. Project links carry your selected scope and period through Spend, Revenue and Reports. Monthly tools take the month of a date range's end, or this month where a shorter preset has no explicit end. Global pages identify themselves as workspace-wide when you arrive from a project.

The currency selector chooses a series. It never adds currencies. Choose a reporting currency in Settings to convert charges with your configured rates. Revenue is sales after refunds, discounts and pass-through amounts. Contribution deducts processing fees and tracked expenses. Incomplete figures describe the portion on record. A missing input stays unknown. Percent changes use comparable completed days and are omitted when coverage is incomplete.

**Money flow** follows sales from projects to expenses, payment fees and the contribution left over. A shortfall shows how much more you needed to cover the bills. Hover or focus a label for its share, then open it to explore the figures. Choose **Figures** for a compact summary. You can pause the animation. It stays off when your system requests reduced motion. If the amounts cannot be balanced, CostWire shows the summary alone.

Choose cumulative or daily figures in **Revenue & costs**. Longer histories group by month. Use the legend to isolate a series, the arrow keys on the chart to inspect dates or the table button to read exact amounts. The service ring shows the share of positive recorded costs. Credits can make its denominator different from total expenses.

For the current month, scroll down to the spending details.

| Part | What it shows |
|---|---|
| Monthly spending | This month so far, after credits |
| **Expected by** | The forecast for the whole month |
| **Month so far** | The line grows day by day. The dotted part is the forecast, the thin gray line is last month, the dashed line is your budget for everything |
| **Projects** and **Services** | What costs most. Click a row to open it |
| **Needs a look** | The most urgent [alerts](#alerts) |
| **What is left** | Prepaid balances and allowances, with how long they last. What runs out first is on top. An allowance is an amount of use that your plan includes. It is listed once half of it is used, or when it will run out early. **Accounts** has all of them |
| **Budgets** | How much of each budget is used. The striped part is what is still expected |
| **Due next** | The next fixed costs |

Click **Per day** above the chart to see each day as a bar. Click a bar to see what was charged on that day.

In the first days you also see **Next steps**. Click **Hide** if you do not need the list.

## Spend

**Spend** splits your costs in any way you like. Use it to find out what an amount is made of.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/spend-dark.png">
  <img src="images/spend-light.png" alt="The Spend page for one expensive day: the total, the tabs to split it, and a table with the cost of each project on that day.">
</picture>

The tabs decide how costs are split:

| Tab | Splits by |
|---|---|
| **Projects** | Your apps |
| **Services** | The companies that charge you |
| **Accounts** | Each connected account |
| **Keys and workspaces** | What the provider splits its bill by |
| **Models and items** | What was charged, such as a model or a phone number |
| **Environments** | Production, staging or development |
| **Kinds** | Usage, fees, tax, discounts and so on |
| **How sure** | Reported, estimated and so on |
| **Lines** | Nothing. You see each single charge |

### Find out what made a day expensive

1. Click **Spend**.
2. Click the tall bar in the chart. You see only that day.
3. Click **Models and items** to see what it was, or **Projects** to see whose it was.
4. Click a row to go one step further down.

### Compare two periods

1. On the page **Spend**, click **What changed** at the top.
2. Choose a period, and next to it what to compare it with: the time before, a month, or any days.
3. You see how much more or less it was, which project, model or key that came from, and whether more was used or the price changed.
4. Choose **Model or item**, **Key** or **Account** above the table to split the same change in another way. Click a name to see the charges behind it.

Only days that are over count. **How sure this is** names the accounts that are left out, for example because a day could not be read. [How this is worked out](accounting.md#comparing-two-periods)

### See only part of the costs

1. Click **Filter**.
2. Tick what you want to see, for example a project or a service. Your choice appears next to the button.
3. To take a filter off, click the cross next to its name.

The address in your browser contains the days and the filters, so you can save a view as a bookmark.

### Check a single charge

1. Click the tab **Lines**.
2. Click a charge. You see where it was read, how sure it is, which project it belongs to and why, and whether it changed later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/line-dark.png">
  <img src="images/line-light.png" alt="One charge, opened: its amount, that it is estimated, the balance readings it was worked out from, and the project it belongs to.">
</picture>

If the provider says how much was used, the charge shows that, too.

The download button at the top saves the lines as a CSV file, which you can open in a spreadsheet. It is not there with some filters, such as **Kind**.

## Projects

A project is one of your apps, a client, or anything else you want a separate total for. This page has three tabs:

| Tab | What it is for |
|---|---|
| **All projects** | What each project costs, with its forecast and budget |
| **Assign costs** | Which key, workspace or account belongs to which project |
| **Changes** | The last 200 changes, each with **Undo** |

**Unassigned** at the end of the list is what belongs to no project yet.

Click a project for its **Summary**. If revenue is recorded, follow the flow through expenses and fees. Open **Pricing** to model a change or **Customers** to check who covers their costs. The project tabs keep the same project selected.

Scroll down for **What it uses**, budgets, fixed costs and assignments. The currency picker selects one series. If the detailed chart below uses a different currency, its heading names that currency.

### Add a project

1. Click **Projects**, then **Add**.
2. Type a **Name** and click **Add project**. The page of the new project opens.
3. Click **Choose what belongs to it**. You see the list of all costs, where you assign them.

CostWire also makes projects by itself from names your providers use. You can switch that off under **Settings → General → Create projects automatically**.

### Move a cost to another project

1. Click **Projects**, then the tab **Assign costs**.
2. Click **All** to see everything, or **Not assigned** to see only what has no project.
3. In the row of the key, workspace or account, click the name under **Belongs to**.
4. Choose a project. The whole history moves there, and a message offers **Undo**.

To give a whole account to one project, click **Whole account…** next to its name. That covers every key in it that has no project of its own, also new ones.

To move several at once, tick them and click **Assign to** at the bottom.

### Share a cost, or move it from a certain day on

1. Click **Projects**, then the tab **Assign costs**. In the row of the cost, click the name under **Belongs to**.
2. At the end of the list that opens, click **Several projects, or from a day on…**.
3. Choose the first project. To add another, click **Share it with another project**.
4. Enter the percentages. What you leave over stays unassigned.
5. Enter a day under **From** if earlier costs should stay where they are.
6. Check the table **What this changes**, then click **Assign**.

### Merge, split, archive or delete

Open a project and click **⋯**:

| Choice | What it does |
|---|---|
| **Merge into another…** | Counts two projects as one. You can separate them again |
| **Split…** | Moves some of its keys or accounts to a new project |
| **Archive** | Takes it out of the lists. Its costs stay in every total |
| **Delete…** | Only works when nothing belongs to it |

[Projects](projects.md) explains all of this in detail.

## Accounts

This page lists every service CostWire reads, with what this month cost and what is left on it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/accounts-dark.png">
  <img src="images/accounts-light.png" alt="The Accounts page: accounts in groups by how they are billed, with what is left, the cost of this month and when each was read.">
</picture>

Accounts are grouped by how you pay:

| Group | Meaning |
|---|---|
| **Paid in advance** | You put money on it and use it up. CostWire shows how long the balance lasts |
| **With an allowance** | Your plan includes a certain amount. CostWire shows how much of it is used |
| **Billed after use** | You get a bill later |
| **From files** | Known from files you added |

Click an account to see its costs, how it is read, its key and what the provider cannot tell.

### Connect an account

1. Click **Accounts**, then **Connect**.
2. Choose the provider and follow its three steps.

[Getting started](getting-started.md#3-connect-your-first-account) explains the page and its warnings. The [list of providers](providers.md) has the details for each one.

### Add costs from a file

1. Click **Accounts**, then **Read a file**.
2. Choose the CSV file from the billing page of the service.
3. Say which service it is from.
4. Compare the total with your invoice, then click **Add** with the total on it.

[Costs from a file](importing.md) says what the file has to look like.

### Add money you paid in

Some providers only say how much is left. CostWire works out your spend from the falling balance, so it has to know when you added money.

1. Open the account.
2. Under **Money added**, click **Add one**.
3. Choose what happened, enter the amount and the day, and click **Add**.

If CostWire finds no rise in the balance that fits, it does not count the entry and tells you so. Check the day first.

### Add a credit

A credit is money the provider gives you, such as $100 a month. Add it here only if the provider does not already take it off in the numbers CostWire reads. Otherwise it counts twice.

1. Click **Accounts**, then the tab **Credits**.
2. Click **Add a credit**, or **Add** if there are some already.
3. Under **Taken off from**, choose the account.
4. Enter the amount and how often you get it.
5. Click **Add credit**. Your totals go down by what the credit covers.

If a credit ends, open it and enter a **Last day**. If you delete it, past months become more expensive again.

### Replace a key, or stop reading

Open the account and click **⋯**:

| Choice | What it does |
|---|---|
| **Read now** | Asks the provider for new numbers |
| **Replace the key…** | Uses a new key and keeps the history |
| **Fill gaps from a file…** | Adds days the provider did not report |
| **Pause reading** | Only reads the account when you ask |
| **Join with another account…** | Makes one account out of two entries that are the same one |
| **Disconnect…** | Forgets the key and keeps the history |
| **Erase with its history…** | Deletes the account and everything it recorded, also in past totals. CostWire makes a backup first |

> [!IMPORTANT]
> Disconnecting does not end the key. It still works until you delete it at the provider. The page of the account has a link for that under **Key**.

A key that is set in the environment is not removed when you disconnect. Remove it there yourself.

## Fixed costs

A fixed cost is one you enter by hand: a server, a domain, a subscription, or something you bought once.

At the top you see what was charged this month, what is still to come, and what a month and a year cost. **Due in the next 30 days** lists the next payments.

### Add a fixed cost

1. Click **Fixed costs**, then **Add** (**Add a cost** when the list is empty).
2. Under **What it is**, type a name. Choose a **Kind**.
3. Enter the **Price** and how often you pay it.
4. Under **First charged on**, enter the day of the first payment. Later payments follow from that day. For something you bought once, this is called **Paid on**.
5. Under **For which project**, choose the app it is for. To divide it, click **Share it with another project**.
6. Click **Add cost**. It counts in your totals from its first day.

For a free trial, open **More** and enter the first day you pay for under **Free until**.

> [!NOTE]
> Do not add something that is already on the bill of a connected provider. It would count twice.

### Change or end a fixed cost

Click the cost, then:

| You want to | Do this |
|---|---|
| Enter a new price | Click **Edit**, change the price, and enter the day under **New price from**. If you leave that empty, the past changes too |
| Stop it for a while | Click **Pause…** |
| End it, because you no longer pay for it | Click **End it…** and enter the last day |
| Remove it, because it was a mistake | Click **Delete…**. It disappears from past months as well |

By default a yearly payment counts in full on the day it is charged. You can spread it over the year instead, under **Settings → Counting → When fixed costs count**.

## Revenue

**Revenue** shows what your projects bring in next to what they cost. It is optional, and the menu does not show it until there is some revenue.

### Add revenue

1. Press Ctrl+K (⌘K on a Mac), type `Add revenue` and press Enter.
2. Type what it is and enter the amount.
3. Under **How often**, choose **Once** or how often it comes in.
4. Enter the date and choose the project.
5. Click **Add**. **Revenue** is in the menu from now on.

You can also connect [Stripe](providers/stripe.md), which reports income, refunds and fees. To show or hide the page yourself, use **Settings → General → Show revenue**.

### What the numbers mean

| You see | Meaning |
|---|---|
| **left after costs** | What came in after fees, minus the costs CostWire knows |
| **short** | The costs are higher than what came in |
| **Break-even** | The sales you need to cover the costs |
| **How it adds up** | The calculation, line by line |

This is not your profit. Salaries, taxes and everything you have not connected or entered are missing.

## Budgets

A budget is the most you want to spend on something. CostWire warns you, but it cannot stop a service or lower a bill.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/budgets-dark.png">
  <img src="images/budgets-light.png" alt="The Budgets page: each budget with how much is used, what is expected, what a day may cost and what it costs now.">
</picture>

| Column | Meaning |
|---|---|
| **Used** | What was spent of the budget. The striped part of the bar is what is still expected |
| **Expected** | The forecast for the end of the period |
| **A day may cost** | What you can spend a day and still stay inside the budget |
| **It costs now** | What a usual day costs at the moment |

### Add a budget

1. Click **Budgets**, then **Add** (**Add a budget** when the list is empty).
2. Under **What it is for**, choose **Everything**, **A project**, **A service** or **An account**. For the last three, also choose which one.
3. Under **May cost**, enter the amount. Under **Counted**, choose how often it starts over.
4. Click **Add budget**.

Open **More** in the same window to change these:

| Setting | At first |
|---|---|
| **Warn at** | 80% and 100%. CostWire also warns when the forecast is higher than the budget. In the first three days it only does that when the forecast is far over |
| **A period starts on** | The first of the month, or Monday for a week |
| **Count** | What is left to pay after credits |
| **Count fixed costs too** | On |

If you see that days are **not fully known**, the real amount can be higher than the budget shows.

To change, archive or delete a budget, click it. **Archive** keeps how earlier periods ended, **Delete…** does not.

## Alerts

**Alerts** lists what may need your attention: a balance that runs out, a day that cost far more than usual, a budget that is on course to go over, an account that cannot be read, and more. The number in the menu counts the ones that need attention.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/alerts-dark.png">
  <img src="images/alerts-light.png" alt="The Alerts page: open alerts, with the ones that need attention first, and a list of what CostWire looks for.">
</picture>

> [!IMPORTANT]
> CostWire sends no email and no message. You only see alerts when you open it.

### Deal with an alert

1. Click the alert. You see **What to do** and **What this is based on**.
2. Click the main button, such as **Open the account** or **Open the budget**, to go where you can do something about it.
3. If you do not want to act now, choose one of these:

| Button | What happens |
|---|---|
| **Snooze** | It comes back after the time you choose, or sooner if it gets worse |
| **Dismiss** | It only comes back if it gets worse |
| **Do not look for these any more** | CostWire stops looking for this kind of alert |

Alerts close by themselves when the reason is gone. You find them under **Past** for half a year.

### See what went up

Alerts about an unusual day, a higher level, or a project that costs money again say what is behind them. Click the alert:

1. **What went up** says where the increase came from and, for one project, whether it goes on.
2. The table shows what each model or item cost, next to what it usually costs, and how much was used if the provider says it. Choose **Key** or **Account** above it to split the same increase in another way. The choices are only there when there is more than one of them. An alert about several projects begins with the projects.
3. Click a name to see the charges behind it.
4. **The last five weeks** shows every day. Click the table button next to it to see the numbers.
5. **How sure this is** lists what CostWire does not know, such as a day that could not be read, or a provider that does not say how much was used.

If the provider says how much was used, you also see [whether more was used or the price went up](accounting.md#more-used-or-a-higher-price).

If you expected the increase, click **Dismiss**. If the project has no budget yet, there is a link to set one.

[How this is worked out](accounting.md#what-went-up)

### Get fewer or other alerts

1. Click **What to look for** at the top right.
2. Under **How much to mention**, choose **Little**, **Normal** or **A lot**. This is about unusual spending.
3. Switch off the kinds you do not need.
4. Change the limits if you like. At first CostWire warns when a balance lasts less than 7 days, when an allowance is 80% used, and 14 days before a yearly renewal or the end of a trial.

To give one account with a balance its own limit, open the account, click **⋯ → Edit…** and fill in **Warn when less than this is left**.

## Reports

A report is a page you can print, send or open in a spreadsheet.

| Report | What it shows |
|---|---|
| **Summary** | What a period cost, by project and provider |
| **Projects** | What each project cost, and at which providers |
| **Providers** | What each provider and account charged |
| **Credits** | What credits, discounts and refunds took off |
| **Fixed costs** | What was charged, and the same costs evened out |
| **Revenue** | What came in and what is left. Only there when **Revenue** is in the menu |
| **Budgets** | Every budget and what was spent of it |
| **Unassigned** | What belongs to no project yet |
| **Every line** | Each charge, with where it came from |

### Save or print a report

1. Click **Reports** and choose a tab.
2. Choose the days at the top right. For a finished month, click the arrow to the left of **This month**.
3. Use **Filter** to see only some projects or services. Use **Options** to choose amounts before or after credits, a currency, and whether estimates count. Some reports offer fewer choices, and **Budgets** has no options.
4. Click **Save or print**:
   - **Print, or save as PDF** opens the print window of your browser.
   - The entries under **For a spreadsheet, as CSV** save one table each.
   - **The whole report** saves everything as JSON, for programs.

The page shows at most 200 rows of a table. The files have all of them.

In a terminal, `costwire report projects` prints the same report. `costwire help report` lists the options.

> [!NOTE]
> A report helps you understand your invoices. It does not replace them.

## Settings

A setting is saved as soon as you change it.

| Tab | What you find there |
|---|---|
| **General** | Light or dark, how often accounts are read (every hour at first), automatic projects, and whether **Revenue** is shown |
| **Counting** | How the forecast is worked out, and when fixed costs count |
| **Currency** | One currency for everything, and exchange rates |
| **Alerts** | What to look for, and the limits |
| **Data and keys** | Where your data is, where your keys are kept, the files that were read, and backups |
| **About** | The version, what leaves this computer, and keyboard shortcuts |

[Configuration](configuration.md#settings-in-the-dashboard) lists every setting with its first value.

### Show everything in one currency

At first, each currency has its own total.

1. Click **Settings**, then **Currency**.
2. Under **Show everything in**, choose a currency. Each amount is converted at the rate of its own day.
3. Choose where the rates come from: the **European Central Bank** or **Your own rates**. With the bank, CostWire asks it over the internet for the currencies you use.
4. If you chose your own rates, click **Add a rate** for each currency you use.

The European Central Bank does not have every currency. Amounts without a rate are left out of the total and named next to it. To include them, change to **Your own rates**. CostWire then uses only your rates, so add one for every currency.

### Make a backup

1. Click **Settings**, then **Data and keys**.
2. Under **Backups**, click **Make one now**. It appears in the list.
3. Click the download button next to it and save the copy on another disk.

CostWire also makes a backup every week while it runs, but on the same disk. Backups do not contain your keys. To return to one, click **Go back to it**. [Backup and restore](backup.md) explains the rest.
