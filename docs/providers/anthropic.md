# Claude

This page helps you connect Claude, so you see what its API costs per day, API key and model. You need an Admin key. On Claude Enterprise you need another kind, an Analytics API key.

| | |
|---|---|
| Shows | Spend and discounts per day |
| Spend | Reported by Claude, in US dollars, before credits |
| Split by | API key, then model and token type. On Claude Enterprise: product, then model |
| Quantities | None. The cost report has no token counts |
| History | One year, but nothing before January 1, 2026 |
| Key | Admin key, or a read-only Analytics API key on Claude Enterprise |
| Tested | With a live account, and with made-up answers in the documented format |

## Make the key

### In the Claude Console

You need the admin role. With an individual account, first set up an organization in the [Organization settings](https://platform.claude.com/settings/organization).

An Admin key can do more than read. See [what this key can do](#what-this-key-can-do) first.

1. Open [platform.claude.com/keys/admin-keys](https://platform.claude.com/keys/admin-keys) and click **Create admin key**.
2. Name the key CostWire, choose when it expires and click **Add**.
3. Copy the key. It starts with `sk-ant-admin01-` and is shown only once.

### On Claude Enterprise

Only the primary owner can create this key.

1. Sign in to claude.ai as the **primary owner** and open [Organization settings → API](https://claude.ai/admin-settings/api-access).
2. Turn on the **Analytics API**.
3. Click **Create key**, name it CostWire and select only `read:analytics`.
4. Copy the key. It starts with `sk-ant-api01-` and is shown only once.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Claude**.
2. Choose the kind of key you made: **Admin key** or **Analytics API key (Claude Enterprise)**.
3. Paste the key in the field **Admin key** or **Analytics API key**.
4. Click **Connect Claude**. CostWire tries the key once. When it works, you see **Claude is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `ANTHROPIC_ADMIN_KEY`, or `ANTHROPIC_ANALYTICS_KEY` for Claude Enterprise.

## What you will see

- **Spend per UTC day**, split by API key, then by model and type of token.
- **Discounts** as lines of their own. The list price and the discount together are what Claude charges.
- **Usage without an API key** under its workspace. That is the Console playground, Claude Code when you signed in without a key, programs that sign in with Workload Identity Federation, and some sessions of Claude Managed Agents.
- **On Claude Enterprise**, spend by product, such as Claude Code, and model. There are no API keys or workspaces in that report.

Costs usually arrive within 4 hours and can take a day. Days that Claude has not published yet are shown as unknown, not as free. Claude mostly stops correcting a month about a week after it ends, but gives no fixed date. CostWire reads at least the last 40 days again each time, and the last 92 once a week.

To tell your apps apart, give each app its own API key and name it after the app.

A very large organization is read in rounds: the newest days first, older days at the next readings.

## What it cannot see

| Missing | What to do |
|---|---|
| Credits. Spend is shown before them | Credits you bought are your own money, so nothing to do. Add free credits and the monthly credits of a Max, Ultra or Team plan as a [credit](../accounting.md#credits). What is left is only on Claude's [Billing page](https://platform.claude.com/spending/billing) |
| The fee for a Priority Tier commitment. Usage it pays for shows as nothing | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| Claude plans such as Pro and Max | Add each one as a [fixed cost](../accounting.md#fixed-costs) |
| Seats on Claude Enterprise. If you pay per seat, the report has only your usage credits | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| Claude through Amazon, Google Cloud or Microsoft | It is on their bill |

Claude does not offer this report to organizations that have HIPAA readiness turned on.

## What this key can do

**An Admin key cannot run Claude, but it can do much more than read.** Anyone who has it can invite people who can run Claude, remove members and switch off your API keys. They can also see who your members are and what each of them uses. Claude offers no smaller permission for it. Give it an expiration date and do not use it anywhere else. To cut it off, delete it on the Admin keys page.

**An Analytics API key with only `read:analytics` cannot change anything.** Anyone who has it can see what your organization spends, and how much each of your people uses Claude. It does not expire. To cut it off, delete it in the API settings on claude.ai.

CostWire only reads. It sends these requests, all to `https://api.anthropic.com/v1/organizations`:

| Request | For |
|---|---|
| `GET /analytics/cost` | Cost per day, API key, workspace and model. On Claude Enterprise per product and model |
| `GET /me` | The name and id of your organization |
| `GET /api_keys` and `GET /workspaces` | Their names |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Claude says which organization a key belongs to, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This key is for calling Claude | Costs need an Admin key, which starts with `sk-ant-admin01-` |
| This looks like an Analytics API key from claude.ai | Choose **Analytics API key (Claude Enterprise)** first, then paste it |
| This is an Admin key from the Claude Console | Choose **Admin key** first, then paste it |
| Claude did not accept this key | It may be mistyped, expired or deleted. Make a new one |
| This key may not read costs | Use an Admin key made by an admin. On Claude Enterprise, use a key with `read:analytics` |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api) ·
[Cost by dimension](https://platform.claude.com/docs/en/api/beta/organization/analytics/cost/list) ·
[Admin API keys](https://platform.claude.com/docs/en/manage-claude/admin-api-keys) ·
[Scopes of an Enterprise key](https://platform.claude.com/docs/en/manage-claude/enterprise-admin-api-key-scopes) ·
[Analytics APIs](https://platform.claude.com/docs/en/manage-claude/analytics-api) ·
[Admin API](https://platform.claude.com/docs/en/manage-claude/admin-api) ·
[Current organization](https://platform.claude.com/docs/en/api/organization/retrieve) ·
[API credits for Max, Ultra and Team plans](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).
Read on December 23, 2026.
