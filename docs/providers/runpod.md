# Runpod

This page helps you connect Runpod, so you see what every Pod, endpoint, volume and cluster costs per day and how much balance is left. You need a key with read scopes (permissions).

| | |
|---|---|
| Shows | Spend per day, balance and how long it lasts, running Pods, spending limit per hour |
| Spend | Reported by Runpod, in US dollars |
| Split by | Pod, Serverless endpoint, network volume or cluster, then GPU, CPU and disk |
| Quantities | Hours for the GPU or CPU of a Pod, but not on a day both cost something: Runpod gives one time for the two. GB hours for a network volume, only when its size is known to be the same all day. None for Serverless, where GPUs with different prices share a line, and none for the rest |
| History | Up to a year |
| Key | API key with read scopes |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

In a team or an organization, an admin or a billing member has to make the key. Anyone else's key is refused, or shows only their own usage.

1. Open the [Credentials page](https://console.runpod.io/user/credentials) in the Runpod console, choose **API Keys** and click **Create API Key**.
2. Name it `CostWire`. If you can choose between **All**, **Restricted** and **Read Only**, choose **Restricted**.
3. For the REST API, allow these two scopes and leave everything else off.

   | Scope | What CostWire uses it for |
   |---|---|
   | `billing:read` | Daily cost and your balance |
   | `account:read` (optional) | Which account the key belongs to, and your spending limit per hour |

4. Click **Create**, then click the new key to copy it.

**To see names instead of ids** like `7h9k2m4n6p`, and which Pods are running, also allow `pods:read`, `serverless:read`, `volumes:read` and `clusters:read`.

**Think before you do.** With `pods:read` and `serverless:read`, anyone who gets the key can read the logs and environment variables of your Pods and endpoints. `clusters:read` shows the environment variables of your clusters. If you keep other keys there, move them to Runpod's Secrets first, or leave these scopes out.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Runpod**.
2. Paste the key in **API key**.
3. Click **Connect Runpod**. CostWire tries the key once. When it works, you see **Runpod is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `RUNPOD_BILLING_KEY`.

## What you will see

- **Spend per UTC day**, split by Pod, Serverless endpoint, network volume or cluster, then by GPU, CPU and disk. Today runs up to an hour behind.
- **"Not listed by resource"**: what Runpod charged the whole account beyond everything it lists by resource. Global volumes have no report of their own and may end up here.
- **Public endpoints** as one line. Runpod does not say which model a cost was for.
- **Your balance** and how long it lasts. An account that pays by invoice shows none.
- **Your spending limit per hour.** Runpod checks it whenever a Pod or Serverless worker starts, and refuses the start if you would go above it. CostWire warns you when you come close.
- **Running Pods and their price per hour**, if the key may read them.

**When your balance reaches $0, Runpod stops your Pods and deletes the ones without a network volume, with their data.** A stopped Pod still costs money for its volume disk.

## What it cannot see

| Missing | What to do |
|---|---|
| The part of a usage tier you do not use. It expires each month | Add only that part as a [fixed cost](../accounting.md#fixed-costs). Runpod's API does not say whether the balance includes the monthly credit |
| When you added money | Nothing. Spend does not depend on it |
| Sales tax. Runpod adds it when you buy credit | It is not in CostWire. Add it as a [fixed cost](../accounting.md#fixed-costs) if you want it there |
| The limit on how many GPUs run at once | Check it at Runpod. CostWire cannot warn you |
| Names of Pods and volumes you deleted before CostWire first saw them | They show as ids |

## What this key can do

**With read scopes only, it cannot start, stop or change anything, and it cannot spend money.** Anyone who has it can see what you spend and how much is left. With the scopes for names, they can also read logs and environment variables.

To cut it off, click the trash icon next to it on the Credentials page, then **Revoke Key**.

CostWire sends these requests, all to `https://api.runpod.io/v2`:

| Request | For |
|---|---|
| `/billing` | Cost per day of the whole account |
| `/billing/pods`, `/billing/serverless`, `/billing/network-volumes`, `/billing/clusters`, `/billing/endpoints` | The same per resource |
| `/billing/balance` | What is left |
| `/account` | Id and email address of the account |
| `/account/limits` | What you spend per hour right now, and how much Runpod allows |
| `/pods`, `/serverless`, `/network-volumes`, `/clusters` | Names, if the key may read them. The answers have much more, such as environment variables. CostWire keeps the name, and for a Pod whether it runs and its price per hour |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. With `account:read`, Runpod says which account a key belongs to, and your history carries on. A key made inside a team counts as the team owner's account.

In an organization, every member's key looks like a different account, so connect the organization only once.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Runpod did not accept this key | It may be deleted, switched off or not copied in full. Make a new one |
| This key may not read billing | Allow `billing:read`. In a team or an organization, an admin or billing member has to make the key |
| This key has no account:read | Spend arrives. Allow `account:read`, or a new key later starts a new history |
| They are shown by id, because this key has no … | Allow the scope it names, if you want names |
| What Runpod lists per resource adds up to more than its total | Some of it may be counted twice. Compare that day with Runpod |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Aggregated billing history](https://docs.runpod.io/api-reference-v2/billing/get-aggregated-billing-history) ·
[Pod billing history](https://docs.runpod.io/api-reference-v2/billing/get-pod-billing-history) ·
[Serverless billing history](https://docs.runpod.io/api-reference-v2/billing/get-serverless-billing-history) ·
[Network volume billing history](https://docs.runpod.io/api-reference-v2/billing/get-network-volume-billing-history) ·
[Account balance](https://docs.runpod.io/api-reference-v2/billing/get-the-account-balance) ·
[Your account](https://docs.runpod.io/api-reference-v2/account/get-your-account) ·
[Account limits](https://docs.runpod.io/api-reference-v2/account/get-account-limits) ·
[Rate limits](https://docs.runpod.io/api-reference-v2/rate-limits) ·
[Billing overview](https://docs.runpod.io/accounts-billing/billing) ·
[Usage tiers](https://docs.runpod.io/accounts-billing/usage-tiers) ·
[Billing in an organization](https://docs.runpod.io/organizations/orgs-billing) ·
[Roles in a team](https://docs.runpod.io/teams/roles-and-permissions) ·
[Cost centers](https://docs.runpod.io/accounts-billing/cost-centers) ·
[Network volumes](https://docs.runpod.io/storage/network-volumes) ·
[Sales tax](https://docs.runpod.io/accounts-billing/sales-tax) ·
[Credentials](https://docs.runpod.io/get-started/credentials).
Read on December 22, 2026.
