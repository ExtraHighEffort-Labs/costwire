# Roadmap

This page tells you what is planned for CostWire, roughly in this order, and what is not. There are no dates. The [changelog](CHANGELOG.md) lists what is done.

## In CostWire 0.1.12

[Financial tools](docs/financial-tools.md) describes the current implementation. The [audit and phased plan](docs/financial-plan.md) lists the accounting boundaries and checks.

1. **Profitability** — model a year of subscriptions, calculate break-even, compare scenarios, allocate customer costs and review potential savings. Next, extend quantity coverage and validate more workloads.
2. **Visibility** — separate payment dates from accruals, prepare period reports and add optional desktop alerts.
3. **Accuracy and agents** — reconcile invoices locally and give authorized tools a read-only project view.

The redesigned [workspace](docs/using-costwire.md#overview) brings these tools together. Follow sales through costs and fees in Money flow, then open [Price explorer](docs/financial-tools.md#scenarios) to compare a proposed price with the current model.

## Product direction

These describe the full goals. Some have partial implementations in this release.

1. **Find out why spending went up.** For an unusual day or a higher level, CostWire says which project, account, key and model it came from, when it began, whether it goes on, what it would come to in a month, and how sure all of that is. It is arithmetic, not a guess.
   - *Done:* [the alert shows all of this](docs/using-costwire.md#see-what-went-up), [any two periods can be compared](docs/using-costwire.md#compare-two-periods), and [the command line](docs/commands.md#why) has both. It also tells more use from a higher price, for the providers that say how much was used.
   - *Can still get better:* some providers, such as Claude, only say how much was used in another report. CostWire could read that as well.
2. **A page for savings.** Servers nobody uses, subscriptions that overlap, plans that are too big, cheaper models. Each idea comes with its reason, what it would save in a month and in a year, how sure that is, and how to do it. You can put it aside. Afterwards CostWire checks what it really saved. What is certainly wasted and what only needs a look are kept apart.
3. **What a customer costs and brings in.** Costs and revenue per paying customer, per active user and per document or request, by plan, and for people who pay nothing. How margins change over time, how fast revenue and costs grow, how long it takes to earn back what a new customer cost, and the lowest price that still pays off. The numbers CostWire cannot read come from you or from a file.
4. **What if.** Change the number of customers, the price, the model, the use per customer, the hosting plan, the fees or the exchange rate, and see next to today what would be left. It counts what a plan includes for free, and says from what size on you would need the next plan. It starts from what you really used, and every assumption can be seen and changed.
5. **Compare with your invoices.** Add an invoice, and CostWire puts it next to what it counted: what matches, what is tax, a credit, a refund or an exchange rate, what is missing, and what is there twice, also when the invoice is not about a calendar month. First from CSV and other structured files, then from PDF files, read on your computer. A month that matches can be closed, earlier comparisons stay, and every provider shows whether it was checked.
6. **A place on your desktop.** An icon in the tray on Windows and Linux and in the menu bar on a Mac, with today, this month, balances and what needs a look, or whatever else you choose. It starts with your computer, keeps reading your accounts in the background, and has a keyboard shortcut. If you like, a small window with the numbers stays on top. The downloads get an installer, a signature and an easy way to update.
7. **Notifications.** On your computer first, then by Telegram, Discord, Slack, email, a webhook, ntfy or Gotify. You choose what is worth one, and how urgent it has to be: a day above an amount, a balance that lasts less than some days, a budget, a margin, an account that cannot be read, a renewal, or a summary every week. With quiet hours, no message twice, and one when it is over. All of it is off until you switch it on, and you decide which amounts and names a message may have.
8. **A calendar of what is due.** Subscriptions, renewals, domains and trials that end, and how much money you need in the next 7, 30 and 90 days. What leaves your bank account and what a month costs are two different numbers, and both are shown. CostWire also reminds you while you can still cancel, and says when a price changed or when you may be paying for the same thing twice.
9. **What another model would have cost.** The tokens you really used, at the prices of other models, with cached, batched and reasoning tokens, long inputs, images, audio and faster or cheaper tiers, and with the prices of each day. It needs to know how much was used, which not every provider says. It is always marked as an estimate, is in no total, and says when two models cannot be compared one to one.
10. **Ask from your coding agent.** A local MCP server that Claude Code, Codex, Cursor and others can ask what something costs and why. It can only read, never sees a key, and only gets the projects and amounts you allow.
11. **More providers, and an easier way to add one.** A kit for writing and testing an adapter, and a list that says for each provider what it can show, how fresh its figures are, and whether it was compared with a real bill. Moonshot (Kimi), Azure and Datadog have an official interface for costs. Next to be looked at:
    - AI: Gemini on its own, Mistral, Groq, Cerebras, Fireworks, Perplexity, Cohere
    - Tools for developers: Cursor, Windsurf, GitHub Copilot, Replit
    - Hosting: Hetzner, Vultr, Linode, Render, Fly.io, Netlify
    - Databases: Neon, PlanetScale, Upstash, Firebase
    - Everything else: Sentry, PostHog, Clerk, Auth0, Mapbox, Google Maps, SendGrid, Mailgun, Paddle, Lemon Squeezy, Polar, Namecheap, GoDaddy, Porkbun

    One that has no official way to ask for costs can only come in as a file.
12. **Several businesses and clients.** Each has its own accounts, projects, budgets, revenue, currency, alerts and reports, and one page adds them up. For agencies: reports with your logo, a markup, and a list of what a client has to pay back.

## Before version 1.0

This goes on next to the main features.

1. **Checks against real bills.** All 25 providers were built from official documentation, and only five have been compared with real costs. This matters most. [You can help](CONTRIBUTING.md#a-number-is-wrong).
2. **More computers.** CostWire was built on Windows. For macOS, Linux and Docker there are automatic checks, but nobody has used it there every day yet.
3. **Fixes from the first months.** Alerts that come too often, forecasts that are off, words that are hard to understand.

Version 1.0 means two things: the numbers of the most used providers are confirmed, and data and commands will not change without a good reason.

## Next

- **npm, winget, Homebrew and Scoop**, so that one command installs and updates CostWire. It is on none of them yet.
- **OpenAI costs by API key**, next to project and model.
- **A file for bug reports** with what a provider answered, after everything private is taken out.

## Maybe later

- Reading files from well-known services without any questions
- Other languages

## Not planned

- **A hosted version, an account or telemetry.** Your costs stay with you.
- **Anything that needs an AI to work.** CostWire does arithmetic, and you can check it.
- **Guessing costs from a price list** where a provider says what it charged. Prices change, and a guess looks like a fact. What another model would have cost is a question of its own: its answer is marked as an estimate and is in no total.
- **Scraping websites or using private interfaces.** They break without notice, and most terms of use forbid it.
- **Changing anything at a provider.** CostWire only reads.

Is something missing? [Tell us what you are trying to find out](https://github.com/ExtraHighEffort-Labs/costwire/issues/new/choose).
