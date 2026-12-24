# Vercel

This page helps you connect Vercel, so you see what each project and product costs per day. Your team has to be on Pro or Enterprise. Hobby teams have no usage charges to read.

| | |
|---|---|
| Shows | Spend per day, project and product, AI Gateway budgets |
| Spend | Reported by Vercel, in US dollars |
| Split by | Project, then product (such as Edge Requests or Fluid Active CPU) |
| Quantities | None. Regions with different prices share a line, and Vercel does not say if its quantities include what is free |
| History | One year |
| Key | Access token for one team |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

A Vercel token can do whatever its owner can. So first decide whose token it will be.

| Your plan | Safest owner of the token |
|---|---|
| Pro | A team member with the **Billing** role. It is free, sees every project and cannot change them. A Pro team can have one such member |
| Enterprise | A member with the **Enterprise Viewer** role. It can read charges and change nothing |

1. Sign in to Vercel as that person.
2. Open the [Account Tokens page](https://vercel.com/account/tokens) and enter a name.
3. Under **Scope**, choose your team, then **All Projects**. A token for a single project cannot read billing.
4. Choose an expiration, click **Create** and copy the token. Vercel shows it only once.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Vercel**.
2. Paste the token in **Access token**.
3. Click **Connect Vercel**. CostWire tries the key once. When it works, you see **Vercel is connected**, and CostWire reads your history. That can take a minute.

**If your token is for the Full Account**, it opens every team you are in, and Vercel answers for your default team. To read another one, open **More settings** and enter its id (`team_…`) or the name from its address in **Team**.

To connect without the form, set this in the [environment](../configuration.md#keys): `VERCEL_BILLING_TOKEN` and, if needed, `VERCEL_BILLING_TEAM`.

## What you will see

- **Spend per day**, split by project and then by product. If credits paid for part of a charge, that part is a line of its own, below zero. Together the lines are the amount Vercel invoices.
- **A prepaid commitment** (Enterprise) looks like a credit. To see what your apps used, look at the amount before credits.
- **AI Gateway budgets.** The request that crosses a budget still completes. Later ones are refused until the budget resets. A budget for an app only counts, unless your team has switched on its enforcement.
- **Allocated amounts**, for a team in an organization with Enterprise teams. Vercel divides the organization's bill by usage and does not split your team's share by project.

Days start at midnight in Los Angeles, because that is how Vercel bills. That is 08:00 UTC in winter and 07:00 UTC in summer.

The last two days are not final. Vercel does not say how late charges arrive, so CostWire reads at least the last 35 days again each time. A very large team is read in rounds, the newest months first.

If your team goes back to Hobby, the charges you already have in CostWire stay.

## What it cannot see

Vercel does not say whether its report includes these: the monthly plan fee, tax, the credit that comes with Pro, Token Pass, domains, Marketplace products, and AI Gateway use paid from credits you bought.

**To find out, compare one full billing cycle with the invoice.**

1. Look up the dates of the cycle at Vercel under **Settings → Billing**. It is not a calendar month.
2. Compare that cycle in CostWire with the invoice. An invoice has the usage of the last cycle and the seats for the next one.
3. If the plan fee is missing, add it as a [fixed cost](../accounting.md#fixed-costs).

These are never shown:

- Invoices, the budget you set under Spend Management, and how much of the Pro credit is left. They are not in Vercel's public API.
- The balance of AI Gateway credits. It needs an AI Gateway key.
- Default budgets on the AI Gateway, although they stop requests too.
- What you buy on Hobby, such as Token Pass or AI Gateway credits.
- What no single team in an organization used. It is only in the organization's own report.

## What this key can do

**Vercel has no read-only tokens. Anyone who has this one can do what its owner can.**

| Owner of the token | What someone else could do with it |
|---|---|
| Owner or member | Deploy code, read environment variables, delete projects and buy credits |
| Billing role | Buy credits on your card, change payment details and set a budget that pauses your sites. They cannot touch your code |

To cut the token off, delete it on the Account Tokens page.

CostWire only reads. It sends these requests, all to `https://api.vercel.com`:

| Request | For |
|---|---|
| `/v1/billing/charges` | Every charge, per day |
| `/ai-gateway/budgets/list` | The budgets you set on the AI Gateway |
| `/v2/teams` | The name and id of your team |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Every charge names the team it belongs to, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Vercel did not accept this token | It expired or was not copied in full. Make a new one |
| This token may not read billing | It has to cover the whole team. Its owner needs the role Billing, Owner, Member, Developer, Security or Enterprise Viewer |
| Vercel found no billing data for this team | Check that it is the right team, and that it is not on Hobby |
| This token opens … teams, and CostWire reads … | To read another one, enter it in **Team** |
| Vercel sent none, and CostWire cannot tell for which team | Enter your team in **Team** |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[List FOCUS billing charges](https://vercel.com/docs/rest-api/billing/list-focus-billing-charges) ·
[Access tokens](https://vercel.com/docs/accounts/access-tokens) ·
[Team roles](https://vercel.com/docs/rbac/access-roles/team-level-roles) ·
[List AI Gateway budgets](https://vercel.com/docs/rest-api/sdk/ai-gateway/list-ai-gateway-budgets) ·
[AI Gateway budgets](https://vercel.com/docs/ai-gateway/observability-and-spend/budgets) ·
[Billing on Pro](https://vercel.com/docs/plans/pro-plan/billing) ·
[Spend Management](https://vercel.com/docs/spend-management) ·
[Buying credits](https://vercel.com/docs/rest-api/billing/purchase-credits) ·
[Token Pass](https://vercel.com/docs/ai-gateway/token-pass/billing) ·
[Flexible Commitment](https://vercel.com/docs/pricing/flex-commit).
Read on December 23, 2026.
