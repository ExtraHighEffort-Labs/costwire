# Railway

This page helps you connect Railway, so you see about what each project costs per day. Railway reports usage, not cost, so CostWire multiplies the usage by Railway's published prices.

| | |
|---|---|
| Shows | Estimated spend per day and project, included usage, usage limits |
| Spend | Estimated: measured usage times Railway's published prices |
| Split by | Project and environment, then CPU, memory, storage, backups and network |
| Quantities | All of it: vCPU minutes, GB minutes of memory, storage and backups, and GB of network. The price only changes when CostWire's price list does |
| History | 90 days, which is all Railway keeps |
| Key | Workspace token |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

This token can do everything in your workspace. Read [what this key can do](#what-this-key-can-do) first.

1. Open [railway.com/account/tokens](https://railway.com/account/tokens).
2. Give the token a name and pick your workspace in the list. With **No workspace** you get an account token, which opens every workspace you are in.
3. Create the token and copy it.

A project token does not work, because it cannot see usage.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Railway**.
2. Paste the token in **Workspace token**.
3. Click **Connect Railway**. CostWire tries the key once. When it works, you see **Railway is connected**, and CostWire reads your history. That can take a minute.

**If you use an account token and are in several workspaces**, open **More settings** and enter the name or id of the one you want in **Workspace**. To see more than one, connect Railway once for each.

To connect without the form, set this in the [environment](../configuration.md#keys): `RAILWAY_BILLING_TOKEN` and, if needed, `RAILWAY_BILLING_WORKSPACE`.

### Add your plan fee

Your plan fee is not in these amounts, but it covers part of the usage. To see what you really pay:

1. Add the plan fee as a monthly [fixed cost](../accounting.md#fixed-costs).
2. Add a monthly [credit](../accounting.md#credits) for this account with the amount the fee covers: $5 on Hobby, $20 on Pro.

With committed spend, use the amount of your tier for both. The Free plan costs nothing and covers $5 a month, so add only the credit.

## What you will see

- **Estimated spend per UTC day**, split by project, then by CPU, memory, storage, backups and network.
- **Staging apart from production**, when an environment is called `staging`, `development`, `dev`, `production` or `prod`. Every other one, such as a pull request environment, counts with its project.
- **How much of the included usage is used**, and your usage limit if you set one.
- **The Railway Agent**, if you used it this period: next to its limit, or as a note if there is none. It is not in the spend.

These are the [prices](https://docs.railway.com/pricing/plans) CostWire uses. Railway's own command `railway usage` does the same sum.

| Usage | Price |
|---|---|
| CPU | $20 per vCPU per month |
| Memory | $10 per GB per month |
| Volumes and their backups | $0.15 per GB per month |
| Network egress (data sent out) | $0.05 per GB |

A month is 30 days, and usage is counted per minute.

**On a trial** you get $5 once, for 30 days. When it is used up or over, Railway stops your services until you choose a plan.

## What it cannot see

- **Missing:** storage buckets, the Railway Agent, domain names bought through Railway, support plans, tax and credits.
- **Too low, or missing:** sandboxes and cloud agents. They cost twice as much per minute, and Railway does not say whether they are part of this usage.
- **Too high:** if you have agreed lower prices with Railway.
- **What is left if you pay for Hobby in advance.** Railway stops everything when that money runs out. It does not say in which unit it gives the rest, so CostWire cannot warn you.

## What this key can do

**Railway has no read-only token that you can create and paste. Anyone who has this one can read your secrets, deploy code, delete projects and run up a bill in the whole workspace.** Choose a workspace token over an account token, so that it opens only one workspace.

A **Hard limit** on the workspace's usage page helps against accidents, not against a thief. This token can probably raise or remove it, and it does not cover the Railway Agent.

If the token leaks, delete it on the tokens page at once. That works immediately.

CostWire only reads. It sends its questions to `https://backboard.railway.com/graphql/v2`: which workspace the token opens, usage per day, project and environment names, the plan, and the usage limits.

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Railway says which workspace a token opens, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Railway did not accept this token | Use a workspace token or an account token. A project token does not work |
| This token can see several workspaces | Enter the one you want in **Workspace** |
| This token cannot see a workspace called … | Check the name. The message lists those it can see |
| Several workspaces are called … | Enter the id instead of the name |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Public API](https://docs.railway.com/integrations/api) ·
[Pricing plans](https://docs.railway.com/pricing/plans) ·
[Understanding your bill](https://docs.railway.com/pricing/understanding-your-bill) ·
[Cost control](https://docs.railway.com/pricing/cost-control) ·
[Free plan and trial](https://docs.railway.com/pricing/free-plan) ·
[Committed spend](https://docs.railway.com/pricing/committed-spend) ·
[Domains](https://docs.railway.com/networking/domains/railway-domains) ·
[What a workspace token can do](https://docs.railway.com/enterprise/access-groups) ·
[railway usage](https://docs.railway.com/cli/usage) and
[its source](https://github.com/railwayapp/cli/blob/master/src/commands/usage.rs) ·
[Environments](https://docs.railway.com/environments).
Read on December 23, 2026.
