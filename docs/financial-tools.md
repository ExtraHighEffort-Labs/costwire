# Financial tools

Open Simulator without connecting an account. The starting example is invented. Choose a project, month and native currency to see a reference amount. Using it as fixed cost clears usage and other operating costs to avoid charging twice. Check the payment processor separately. When coverage has gaps, you can explicitly model the recorded portion. The total remains unknown and the simulation carries a partial-cost label. This month is partial. The selected currency never converts assumptions.

## Scenarios

The tier editor keeps price, paying customers and included units together. Collapse a section when you have finished with it. On a narrow screen, use **Assumptions** and **Results** to switch sides. The bottom bar keeps the projected year visible. Each scenario is hypothetical and stays out of the ledger.

In **Price explorer**, pick a tier and move the slider. For example, a 25% increase takes the example Starter tier from $12 to $15 a month. Customer counts stay fixed for this comparison. Switch between **First month** and **Year one** to see the change in contribution and compare margin with your target. Each preview starts from the price in the tier editor. Choose **Apply price** to put the new price in the model or **Discard preview** to go back. Neither action changes a subscription or posts a charge.

Saved scenarios appear as tabs. Opening one preserves your working model until you switch back. Saving creates a new snapshot. Project views only show scenarios saved for that project. The recorded comparison uses the selected month, and appears only when the model uses the same currency. The projection marks the first month that covers costs and identifies the first hosting upgrade.

The first month starts with your paying counts. Each month rounds each tier's count after growth minus churn to the nearest whole customer, ties to even. Free users stay constant. Each subscriber makes one payment a month. Hosting upgrades are cumulative above each threshold of paying plus free users. Supply up to 11 additional increases, for example `"steps":[{"limit":500,"upgrade":"29"}]`. A unit is whatever the rate purchases. Use a blended rate only if you understand the mix. No live model pricing is assumed.

The first tier varies for the price, break-even count and included units. Price rounds up to a payable minor unit. The other limits target nonnegative contribution. Acquisition cost is twelve months of contribution per paying customer weighted by survival after churn. A negative result cannot fund acquisition. Saved scenarios do not change recorded finances.

Run `costwire finance planning --demo` or `costwire finance simulate --input scenario.json`. The latter takes the same JSON as the simulate API.

```json
{"currency":"USD","tiers":[{"name":"Solo","customers":10,"price":"10","usage":2}],"growth":"0","churn":"0","free":4,"freeUsage":1,"rate":"1","provider":"Orbit","model":"Small","hosting":"20","overhead":"1","fee":"10","perPayment":"0.5","limit":100,"upgrade":"10","target":"40"}
```

## Savings Center and customers

The center flags duplicate names at the same vendor and price changes among active recurring costs. Supply evidence and a replacement quote for capacity, unused plans, annual commitments or model switches. The observed change compares monthly recorded rates after implementation. It cannot prove causation. A deleted record is unknown. Cancel the cost with an end date to preserve history.

For stopped resources with a reported hourly cost, the estimate assumes 730 hours. Last month's measured token, image and character rates can supply lower-cost comparisons. CostWire separates currencies, measures and common input/output, cache, batch and reasoning labels. It cannot establish whether two models will do the same work. Treat these as low-confidence estimates before credits. Use Follow up to record actual monthly costs and supporting evidence. An increase appears as negative savings.

Customers accepts CSV with `customer,tier,units,revenue,cac,weight`. Include every active user once. Enter net revenue after fees, 0 for free users, and leave unknown CAC blank. A blank weight uses usage. Costs split by largest remainders and sum exactly to the monthly snapshot. Per paying user includes the cost of free users. Payback divides acquisition cost by positive monthly contribution. Changes to the ledger do not rewrite saved allocations. Remove and reimport if the month changes.

Use aliases. These records live in your local database and its backups. Everyone with dashboard access can see the data. No scenario, quote or allocation posts a charge.

## Calendar

Switch between **Month** and **Agenda**. Filter for payments, income or reminders to see only those events. Cash requirements above the calendar always include every scheduled movement in their window.

Choose a day to see scheduled charges, expected receipts and reminders. Dates are UTC. Each window includes today and ends after 7, 30 or 90 calendar days. No entries means no schedule on file. It says nothing about unconnected bills. One-time calendar entries do not post to expenses. Avoid duplicating scheduled revenue and fixed costs. A renewal is a due date, not confirmation from a bank.

## Financial review

Open **Reports → Financial review**. Pick the last completed Monday–Sunday week, month, calendar quarter or year. Compare native currency totals with the preceding period. Payment fees come out of sales before tracked costs. A gap prevents a complete expense or contribution figure. Budget rows cover whole budget periods. Activity includes retained alerts first seen in the selected period. Opportunities and upcoming cash are a snapshot as of the report date.

Automatic preparation is opt-in under Desktop & alerts. While the regular local service runs, it prepares the latest closed period of each kind on the first check of a new UTC day and keeps 12 snapshots of each kind. If it was offline for several periods only the latest is made. Stored snapshots can still contain old names and amounts after ledger changes. Recalculate for corrected figures.

Export names are masked by default. You can hide amounts too or share results only. Review the dates, categories and ratios before sharing. The compact PDF uses standard Latin fonts with replacement marks for non-ASCII and short labels. CSV retains full Unicode text. SVG is a visual table. The existing detailed reports support browser print as well.

## Desktop

Start the regular local dashboard and open **Settings → Desktop & alerts** or **Alerts → Notifications**. All desktop options start off. Choose categories, currency, notification quiet hours and whether to show amounts in the tray or floating panel. Quiet hours follow the service computer's local clock and can cross midnight. Notification bodies contain event categories only. The existing sync interval controls provider readings independently. CostWire never changes provider settings.

Windows uses Windows PowerShell and Forms. macOS uses the system JavaScript automation host and AppKit. Linux uses the system Zenity notification area when available and notify-send for alerts. Desktop shells and OS permissions can block these features. The floating panel is available on Windows and macOS. A demo or read-only session never launches a helper. Native delivery and scheduled snapshots are inactive in a container.

## Invoices

Check the statement, then use **Exceptions only** to concentrate on lines that need review. Saving a comparison is separate from checking it.

Choose one account or fixed costs, its inclusive billing dates (up to 366 days), currency and independent statement total. Supply CSV or a JSON array with the same keys and amounts as strings. Use aliases and avoid including unrelated customer data.

```csv
day,item,kind,amount,currency
2026-11-17,Compute,usage,12.50,USD
2026-11-17,Tax,tax,1.25,USD
2026-11-18,Promotion,credit,-2,USD
```

This example totals 11.75. Other kinds are `fee`, `fixed`, `purchase`, `adjustment`, `discount` and `refund`. Individual rows match on UTC day, item name, kind and signed amount. Charges use the payment date and project shares are recombined. Credits already applied to a charge reduce the recorded line. A separately itemized credit can therefore require review. Stored exchange rates convert recorded charges using the existing rates setting. Missing rates or coverage keep the recorded balance unknown.

PDF extraction runs inside the local process for plain and Flate-compressed text streams, up to 4 MB. It provides editable text, with no OCR, layout recovery or automatic verification. Supply the fields above after checking the original. Password-protected PDFs, scans, custom encodings and unsupported streams require CSV or manual entry. Only comparison results are stored when you save. A new check preserves the old one. History reflects the check date. Do not add rechecks together.

## Authorized coding agents

Use a separate client configuration per agent. Give the MCP process the absolute path to an existing CostWire data directory and a local JSON grants file that you control. Find the project ID in its dashboard URL. Only grant the tools it needs.

```json
{"prj_example":["expenses","revenue","profitability","investigate","compare","savings","simulate","report"]}
```

Set the client command to `node` with arguments `["/absolute/path/to/bin/costwire.mjs","mcp","--data","/absolute/path/to/data","--permissions","/absolute/path/to/grants.json"]`. Use the equivalent Windows paths with forward slashes. Start CostWire normally first if the database needs an upgrade. Restart the MCP process after editing grants. No server is registered automatically.

The [stdio transport](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) exposes read-only tools. No network port is opened. The process skips provider configuration, account setup, scheduling and synchronization. It returns selected aggregates and standard labels. It has no tools for file access, credentials, invoices, raw records, customer aliases or mutations. A client with separate operating-system file access can still read files allowed by its OS permissions. Keep the grants, data directory and environment outside the client's direct access. Check the client's own policy before sharing any figures with an external agent.

| Tool | Additional permissions | Parameters beyond `project` |
|---|---|---|
| expenses, revenue | None | `from` and `to` in UTC |
| profitability | expenses and revenue | `from` and `to` |
| investigate | expenses | `from`, `to`, `priorFrom` and `priorTo` |
| compare | profitability, expenses and revenue | Same two periods |
| savings | expenses | None. Only exclusive fixed costs with no cross-project comparison |
| simulate | None | `input` as in the scenario example |
| report | profitability, expenses and revenue | `from` and `to` for an in-memory project report |

Periods are limited to 366 days. A merged-away project ID loses access. An empty result means there are no usable rows in that scope.
