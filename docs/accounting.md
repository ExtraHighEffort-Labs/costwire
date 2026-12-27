# How the numbers are worked out

This page explains what is in the totals you see, how sure they are, and how CostWire works out what is still to come. Read the first section to get started, and look up the rest when a number surprises you.

## In one minute

- **What counts.** Costs count on the day you use something or are charged for it. Adding money to a prepaid balance (credit you buy before you use it) is not a cost. Using it is.
- **Reported, estimated, unknown.** *Reported* means the provider said so in its billing data. *Estimated* means CostWire worked it out, for example from a falling balance. *Unknown* means nobody could read that day. CostWire says so and never shows it as zero.
- **At least this much.** If some days are missing, the total is a minimum, and CostWire names the days.
- **Credits.** The large numbers are after credits: what you actually owe. The amount before credits is shown next to them where the two differ.
- **Forecast.** The amount marked ≈ is what the period will probably come to: what was spent so far, plus your usual day for the time that is left, plus plans and fixed costs that are still due.
- **Your invoice can differ.** Seven providers were read with real accounts of the maker, and for five of them the costs matched what the maker had compared with the real ones. The others were tested with made-up answers only, so compare your first month with your invoice.

To see where a total comes from, click the words under the big number, such as **100% reported**. You see how much is reported, estimated and so on. Choose one to see its lines, and click a line to see how it was worked out.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/line-dark.png">
  <img src="images/line-light.png" alt="One line opened in the demo: $2.00 at DeepSeek on December 17, marked as estimated, with the balance readings it was worked out from and the project it belongs to.">
</picture>

The dashboard, the command line, the reports and the exports all use the same calculation.

**Look up:**

- [What counts](#what-counts)
- [Where a day comes from](#where-a-day-comes-from)
- [How sure an amount is](#how-sure-an-amount-is)
- [Spend from a falling balance](#spend-from-a-falling-balance)
- [Credits](#credits)
- [Fixed costs](#fixed-costs)
- [What the rest of the month will cost](#what-the-rest-of-the-month-will-cost)
- [How long a balance lasts](#how-long-a-balance-lasts)
- [Comparing with the time before](#comparing-with-the-time-before)
- [Budgets](#budgets)
- [Alerts](#alerts)
- [Currencies](#currencies)
- [Revenue](#revenue)
- [Rounding](#rounding)
- [What CostWire cannot know](#what-costwire-cannot-know)

## What counts

Every charge has a day, an amount, a unit and a kind:

| Kind | Counts as |
|---|---|
| Usage, fees, one-time purchases, tax, fixed costs | A cost |
| Discounts, refunds, adjustments | Part of the cost, usually negative |
| Credits | Taken off afterwards. See [Credits](#credits) |
| For information | Shown, never added up. For example, usage that another provider bills |

- **Before credits** is what was charged: costs less discounts and refunds.
- **After credits** is what you owe.

**Top-ups.** Putting $50 on an account costs nothing. It becomes a cost when you use it.

**Units are never mixed.** Dollars, euros, ElevenLabs credits and emails each have their own total. For money, you can [choose one currency](#currencies).

**Days are UTC days** (universal time), because nearly every provider bills that way. Today is always "so far". If the clock of your computer is off by more than five minutes, CostWire warns you and records the time of the provider instead.

## Where a day comes from

The same day of an account can be known from more than one place. Only one of them counts, in this order:

1. **What the provider reports.**
2. **A file you imported**, for days the provider did not report.
3. **A falling balance**, for days nothing else is known about.

**Corrections.** A provider can correct a day after it is over. CostWire reads the last days or weeks again each time and replaces what it had. If finished days change by at least $1 and 10%, you get an alert. The line keeps a list of its earlier values.

**Partial answers.** If a provider answers only in part, CostWire saves the days it got. The others keep what was known before, and the account says which ones are missing. The next reading asks for them again.

## How sure an amount is

Every amount says how it came to be known:

| | Meaning |
|---|---|
| **Reported** | Stated by the provider in its billing data |
| **Allocated** | A stated total, divided by usage records. Vercel, for example, bills the whole team. CostWire divides that over your projects by what each of them used |
| **Estimated** | Worked out from something else, such as a falling balance or a published price |
| **Incomplete** | A minimum. Part of it could not be read |
| **Manual** | Entered by you, or read from a file you chose |

Every day of an account also has a state:

| | Meaning |
|---|---|
| Complete | The day is over, and it was read after the provider had time to finish it |
| Settling | The day is over, and the provider may still add to it |
| Open | Today |
| Known in part | The amount is a minimum |
| Not read | The amount is unknown. It is never shown as zero |
| Before the first reading | CostWire was not watching yet |
| Not in a file | The account is only known from files, and none of them has this day |

If a day in a period is missing, the total is marked as a minimum and says which days are missing. If nothing at all is known of a period, its total is "Unknown".

## Spend from a falling balance

Some providers, such as DeepSeek, only say how much is left. CostWire compares one reading of the balance with the next. These amounts are always **Estimated**.

| What happened | What CostWire does |
|---|---|
| The balance fell | That much was spent. It is divided over the hours in between, so that each day gets its part |
| The balance rose | Money was added. What was spent in the meantime is unknown, so these days are a minimum until you enter the top-up |
| You entered the top-up | Spend is the fall plus the top-up, and the days are complete again |

> On Monday at 08:00 the balance is $40, on Tuesday at 08:00 it is $34. That is $6 in 24 hours. 16 of them were on Monday, so Monday gets $4 and Tuesday $2.
>
> On Wednesday at 08:00 the balance is $50. Something was added. Enter the top-up of $20, and the spend is $34 + $20 − $50 = $4.

**To enter a top-up:**

1. Open the account.
2. Under **Money added**, choose **Add one**.
3. Enter the amount and the day, and choose **Add**. The day on your calendar is enough. You do not need the time.

**How a top-up finds its day.** CostWire looks for a rise in the balance on that day, and then for one that fits closely up to four days before or after, because bank statements are often late. When the balance shows no such rise, the top-up is not counted, because it would become spend that never happened. The page of the account tells you. If the day was wrong, remove the entry and add it again. If it was right, choose **Count it anyway**.

If you usually use up that much within hours, a top-up may never show as a rise. CostWire then assigns it to the fall that was smaller than usual.

**If you replace a key,** CostWire compares the new balance with the old one only if both keys belong to the same account. If the provider does not say, CostWire asks you, and counts nothing in between until you answer.

This method only sees what leaves the balance. If the provider bills something in another way, it is not included.

## Credits

A credit is money you do not have to pay, such as a grant or a monthly allowance. There are two sorts:

- **Credits on the provider's bill.** CostWire reads them and takes them off first. You do not need to do anything.
- **Credits you enter.** Use these when you have a credit that the bill does not show. If you enter one that is on the bill already, it counts twice.

**To enter a credit:**

1. Open **Accounts** and choose the **Credits** tab.
2. Choose **Add a credit**, or **Add** if there are some already.
3. Under **Taken off from**, choose an account, all accounts of a provider, or a project.
4. Enter the amount and how often you get it. Then choose **Add credit**.

A credit you enter covers the first charges in its period, and only in what you chose. A credit for Claude never pays for OpenAI.

```
covered = the smaller of the credit and what was charged so far, never below zero
```

> With a credit of $200 a month, $150 of usage costs you nothing and leaves $50. At $260 you pay $60. If $30 of that is refunded, you pay $30: the refund is not taken off twice.

More rules:

- **What is left at the end of a period is gone**, unless you entered the credit as a one-time amount.
- **When a period starts.** A monthly credit starts again on the 1st. If you give it a first day, it starts again on that day of each month.
- **A new amount** counts from the first period that begins on or after the day you give it.
- **Fixed costs** are never paid by a credit. It only pays for what providers charge.
- **Refunds** count in the period they arrive in. They give nothing back to the credit of an earlier period.
- **Several projects under one credit** share what it pays on a day, in proportion to their charges of that day.
- **Several credits that fit** are used in this order: for a project, for a source (one key, for example), for an account, for a provider. Among equals, the one that ends soonest goes first, then the one you entered first.
- **The forecast** uses what is left of the credit after everything that was charged so far.

## Fixed costs

A fixed cost is one you enter yourself, such as a domain, a server or a subscription.

A domain for $120 a year is two facts: $120 leaves your account once, and the domain costs about $10 a month. Choose which of them counts, under **Settings → Counting**:

- **On the day they are charged.** The month of the renewal has $120, the other months nothing. This is the default.
- **Evened out.** The $120 is divided over the days it pays for: from its day until it would be due again, even if you end it before that.

Every page, report and budget uses the same choice, so an amount never counts in both ways.

- **Free trials** cost nothing until the day they end. That day is the first one you pay for.
- **A paused cost** is not due.
- **A price change** counts from the day you give it.
- **Do not enter what a connected provider bills already.** It would count twice. CostWire reminds you when the name of a new cost contains the name of such a provider.

## What the rest of the month will cost

The forecast uses one formula everywhere:

```
forecast = what was spent so far
         + usual day × time that is left
         + plans and fixed costs that are still due
```

> It is noon on December 18. $170 was spent so far, and the last seven full days cost $10 each. Half of today and 13 days are left, which is $135. A plan for $20 comes round on December 28. The forecast is $170 + $135 + $20 = $325.

It is an average, not a prediction. A launch or a weekend moves it. One very expensive day, or a one-time discount, moves it for a week.

**When there is no forecast**

| Situation | What you see |
|---|---|
| Fewer than three full days are known | A forecast, and CostWire says that it rests on few days |
| No full day is known | No forecast for that account |
| You leave estimates out of a report | No forecast, because what is still to come is always an estimate. Fixed costs on their own still have one |
| You disconnected or archived the account | Nothing more is expected of it |

**The usual day**

- It is the average of the last seven full days. Under **Settings → Counting** you can choose **This month so far** instead: every full day of this month, once there are at least seven.
- Days that are not fully known are left out of the average. They do not pull it down.
- It is worked out for each key or other source on its own. So the forecasts of your projects add up to the total, and a key that moves to another project takes its forecast along.
- If an account could not be read for a while, CostWire uses its last known days. Usage from more than five weeks before the last known day does not count, and plans from more than ten weeks before it do not either.

**The time that is left** is the rest of today, every day after it, and what is missing from earlier days: those that could not be read, and those the provider has not finished.

**Plans, seats and invoices** are not averaged. A charge that came on the 28th is expected again on the 28th:

- It may come up to five days early or late. It is not expected a second time then.
- If its day is over, fully known, and the charge did not come, CostWire takes it as ended.
- A charge on the last day of a short month follows the one before it. After January 31 and February 28, the next one is due on March 31. If there is no earlier one, it is expected on the last day of the month.
- If there are several such charges, CostWire matches each new one to an old one: first by name, then by day and amount.
- If a discount or refund came on the same day, the charges of that day count as one.
- A charge that came on more than half of the last seven full days counts as a daily price, like usage.

**Other parts**

- One-time purchases, refunds and tax are not repeated.
- Credits you entered are taken off, as far as they reach.
- Credits on a provider's own bill are not expected to go on, because CostWire cannot know when they run out. The days to come count at their full price.
- An account is never expected to cost less than nothing. A single key or project can be, when its discounts are listed separately.

## How long a balance lasts

```
days left = balance ÷ usual day
```

The usual day is the one from the forecast. If nothing was used in the last seven full days, the account shows "not used lately" instead of a number of days. If no full day is known yet, it shows "too new to say how long".

What happens at zero depends on the provider. Some stop your requests, others bill you for the rest. The warning says which.

## Comparing with the time before

"10% more than Nov 1 to 17" compares full days with the same full days. On December 18 that is December 1 to 17 against November 1 to 17. Today is left out, because it is not over.

- **A month, quarter or year that is over** is compared with the whole one before it, whatever its length.
- **Any other period**, such as the last 30 days, is compared with the same number of days before it.
- **If the month before is too short,** both sides end with it. On March 30 and 31, March 1 to 28 is compared with all of February.

Some accounts are left out of both sides, and CostWire names them:

- An account that was not fully read on both sides. Otherwise a new account would look like a jump in cost, and a failed one like a saving.
- An account you disconnected, if it cost something on these days.
- An account or fixed cost with an amount that has no exchange rate.

If a quarter of the money or more would be left out, there is no comparison.

**Providers that report late.** AWS, Google Cloud, Cloudflare, DigitalOcean, MongoDB Atlas and MiniMax can be a day or more behind. The last days of such an account are left out on both sides, and the account is named.

## Budgets

A budget covers what you choose: everything, one provider, one account or one project. It can run per day, week, month, quarter or year, after or before credits, with or without fixed costs. It uses the same amounts and the same forecast as every other page.

| Term | Meaning |
|---|---|
| **Over budget** | More was spent than the budget allows |
| **On course to go over** | The forecast is higher than the budget |
| **What a day may cost** | What is left of the budget, less plans and fixed costs still due, less what was probably spent but not reported yet, divided by the time that is left. On the last day, it is what the rest of that day may cost |

The real amount can be higher than shown if:

- some days could not be read, or lie before your first account was read. The budget says how many. A period with such days is never called kept. If nothing was found on the other days, what was spent is "unknown";
- an amount has no exchange rate. It cannot be counted, so it is named next to the budget.

## Alerts

Alerts are worked out on your computer from the same amounts, and each one shows what it is based on. CostWire sends them nowhere: you see them in the dashboard.

These look for unusual costs. The numbers are for the normal setting:

| Alert | When you get it |
|---|---|
| **An unusual day** | A project cost far more on one day than usual. *Usual* is the median (the middle value) of the four weeks before. The day must be above it by more than five times what days normally differ, by at least half of a usual day, by $3, and by 4% of everything you spent in the last five weeks |
| **A higher level** | The last seven full days of a project cost at least 1.75 times as much per day as the four weeks before, even without the most expensive of the seven |
| **Costs again** | A project that cost nothing for four weeks costs money on at least two days, $3 or more in total. A forgotten job begins like this, and so does a stolen key |
| **Went quiet** | An account that was used almost every day has had nothing new for three days |

If a project is only used now and then, an unusual day is compared with the other days it was used on.

These alerts look at what was used, before credits. So you are warned about a stolen key even while a credit pays for it.

### What went up

An alert about unusual costs also says which part went up. It uses the same two numbers as the alert: what the project costs now, and what it usually costs.

What it usually costs is one number for the whole project. To compare each account, key and model, it has to be divided:

- **For an unusual day**, CostWire takes the days whose total was closest to the usual one: the half that came closest, and any others that came just as close. It divides the usual day the way those days were divided. An odd day two weeks ago is not among them, so it does not make an unusual cost look usual.
- **For a higher level**, it divides both averages the way their own days were divided.

An example: a project costs $4 on a usual day, $3 for texts and $1 for images. One day costs $26, $3 for texts and $23 for images. That is $22 more, and all of it came from images.

When every account was read, the parts add up to the whole increase. If something else went down on that day, one part can go up by more than the whole increase, and the alert says so.

**If an account could not be read on that day**, or is not read any more, what it cost is unknown, not zero, and it is never shown as having gone down. If something was read, that is a minimum. The parts that are known can then come to more than the whole increase.

**Whether an unusual day goes on** depends on the days since then. If one account is enough to explain the day and the others were as usual, only that account counts. It is over once the last full day is back below the level of the alert. It goes on when a later day is above it, even if that day is not final yet. If full days in between were normal, the alert says that it came back. Otherwise nobody can say, and the alert says that. A higher level goes on as long as the last full day cost more than a day did before. If it did not, the alert says what that day came to, and leaves open whether it is over.

**"More in 30 days"** is what one day costs too much, times 30. It answers "what if every day were like this", is no forecast, and is in no total. It is left out when the days since look calmer, for a project that is only used now and then or costs money again, and for an alert about several projects.

### More used, or a higher price

Some providers say how much was used next to what it cost, such as 1,930,000 tokens for $57.80. The [page of each provider](providers.md) says so under **Quantities**. Then CostWire can tell the two apart:

```
price       = amount ÷ quantity
using more  = (quantity now − quantity before) × price before
price       = quantity now × (price now − price before)
```

An example: 2 million tokens at $2 a million cost $4. Then 5 million at $4 a million cost $20, which is $16 more. Using 3 million more added $6, and the higher price added $10.

Each model of each key is looked at by itself. If you use a dearer model more, that is more use and not a higher price. The rest of a change is named as well:

| What it is called | What it means |
|---|---|
| **What is new**, or not there on a usual day | Something had no charge before. A new model that replaces an old one is this |
| **What is no longer there** | Something has no charge now |
| **Discounts, plans and other charges** | Discounts, plans, seats, tax, refunds and fixed costs. Nothing there is counted in units |
| **Not everything could be read** | Less was found than usual, on a day that is not known in full. That says nothing about the use |
| **Nobody says how much was used** | The provider only gives the amount, or did not give the quantity on all of these days |

All of them together are the whole change. Some things to know:

- **A price here is an average**: the amount divided by what was used. It also moves when a part of it is free, or when the price depends on how much you use. A discount that the provider lists on its own is not part of it. A price that moved by less than half a percent is called the same, for each thing by itself. If several keys pay different prices for the same thing, no price is given for all of them.
- **What was read before version 0.1.108 has no quantities.** The next readings add them to the days they cover. That is this month and up to two months more, depending on the provider, and about three months once a week.
- **Files** have no quantities, and neither has a day on which all of it was free. So a free day looks like less use. When two periods differ in how many days had a charge, the page says so.

### Comparing two periods

**Spend → What changed** compares any two periods in the same way. Without a choice of your own, it compares a period with [the time before](#comparing-with-the-time-before), so both numbers are the same as on every other page before credits.

- Only days that are over count.
- An account that could not be read on every one of these days, or has an amount without an exchange rate, is left out of both sides and named, in the first sentence as well. The same goes for one whose place was taken by an account that could not be read yet.
- Some providers need a day or two until a day is final. Such days are left out for them. The same goes for the last days of an account that was disconnected before they were final. If both periods are equally long, as many are left out of the other one.
- If one period is longer than the other, the amounts are compared as they are, and the page says so.
- A row opens the page with its charges. If some of its accounts are compared without their last days and others are not, that page shows those days as well.

### Other alerts

You also get alerts for:

- a balance that lasts less than 7 days, or is below its warning level
- an allowance that is 80% used
- budgets
- yearly and quarterly fixed costs that renew, and trials that end, within 14 days
- credits that end within 14 days
- stopped servers that still cost money
- development that costs more than production
- accounts that cannot be read, and bills that were corrected
- accounts that are counted twice, and keys that may belong to another account

Under **Settings → Alerts** you can switch off each kind, change the 7 days, the 80% and the 14 days for renewals and trials, and choose **Little**, **Normal** or **A lot** under **How much to mention**.

## Currencies

Every currency keeps its own total until you choose one:

1. Open **Settings → Currency**.
2. Under **Show everything in**, choose a currency.

Every charge is then converted at the rate of its own day. The original amount stays visible in the line.

**Where the rates come from.** By default, CostWire downloads the daily reference rates of the European Central Bank. Nothing is downloaded before you choose a currency. You can also choose **Your own rates** and add them there. A rate of your own counts from its day until the next one you add.

- **Weekends and holidays** have no bank rate. Those days use the last one before, up to seven days old.
- **Two currencies other than the euro** are converted through the euro, with two bank rates of the same day.
- **A charge without a rate** is listed in its own currency and left out of the converted total. CostWire never guesses a rate.
- **Charges in the future** use today's rate. If there is none, they are named and not in the forecast.

## Revenue

Revenue is what your apps earn. It is optional, and stays hidden until there is some. It comes from Stripe or from what you enter.

If you have never recorded revenue and have no provider revenue days, CostWire can show what you spent. It cannot tell whether you made a loss. The revenue API leaves sales and contribution unknown, including in project totals and monthly history.

```
sales         = income − refunds − discounts − what you pass on (sellers, sales tax)
net revenue   = sales − payment fees
contribution  = net revenue − tracked costs after credits
margin        = contribution ÷ sales
break-even    = tracked costs ÷ (1 − payment fees ÷ sales)
```

**Contribution** is what is left after the costs CostWire knows. It is not your profit: salaries, income tax and everything you did not connect or enter are missing from it.

**Break-even** is the sales you need to cover those costs.

- While a period is running, break-even uses the costs that are expected by its end.
- As long as there are no sales, break-even is the costs plus the fees that were paid.
- If the cost of a project is unknown, its contribution and margin are unknown too.
- Revenue and costs without an exchange rate are named, and are in none of these amounts.

## Financial planning and reconciliation

The [financial tools](financial-tools.md) keep all hypothetical amounts outside the books. A monthly allocation divides a specified total between active customers without changing project totals. Calendar timing and accrual are different views. The invoice check compares independent statement lines against charges after credits, using stored service-day rates. It never adds a missing charge automatically.

In the invented Solo example, ten subscribers at $10 bring in $100. Ten payments cost $15 in fees. Hosting and overhead cost $21. Paying users consume 20 units and four free users consume four. At $1 per unit this leaves $40, or 40%. With no growth or churn the twelve months leave $480. One additional subscriber contributes $6.50 before the next capacity step, so four cover the $25 of fixed and free-user costs.

## Rounding

You can skip this section unless you check numbers to the last digit or use the exports.

- **Amounts are exact.** They are kept as whole billionths of a unit. A price of $0.00000015 per token stays exact, and so does the sum of a million lines.
- **Divided amounts add up again.** When an amount is divided over days, projects or keys, the parts always add up to the whole. A single line can be a billionth off, because the charges of a key on one day are divided and converted together.
- **Converted amounts** are rounded to a billionth. A rate that is worked out from another one is rounded to twelve decimals.
- **On screen** amounts are rounded. Exports have every digit.
- **Percentages.** How much of a budget or an allowance is used, and how long a balance lasts, are cut off, so 99.9% never reads as 100%. Shares, margins and changes are rounded.
- **Percentages of a total.** In a report, a percentage is a part of the total. On the spend page it is a part of everything above zero, so that a refund does not push the others past 100%.

There is one exception, for scripts written for version 0.1.0. `costwire report --csv` without the name of a report prints the old table: in dollars with four decimals, before credits and without fixed costs. For exact amounts, use `costwire report projects --csv`.

## What CostWire cannot know

- **Your invoice can differ.** Tax, credits, negotiated prices and minimum charges are not in every provider's data. The page of each provider lists [what its figures leave out](providers.md).
- **Figures arrive late.** Some providers finish a day within an hour, others need up to three days. Until then the day is settling, and it does not count for the usual day.
- **There is no history** for providers that only show a balance. CostWire starts with its first reading.
- **Most providers were not tried with a live account yet.** Seven providers were read with real accounts of the maker, and for five of them the costs matched what the maker had compared with the real ones. Every integration was built from the official documentation and tested with made-up answers in the format it describes. If a figure does not match your bill, [please report it](../CONTRIBUTING.md#a-number-is-wrong).
