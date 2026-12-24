# xAI

This page helps you connect xAI, so you see what Grok's API costs per day, API key and model, and how much credit is left. You need a management key. The key your app uses to run models cannot read costs.

xAI's own pages now also call the company SpaceXSI.

| | |
|---|---|
| Shows | Spend per day, prepaid credit left and how long it lasts, top-ups |
| Spend | Reported by xAI, in US dollars |
| Split by | API key, then model |
| Quantities | None. Per model, xAI adds up input, output and other units that have different prices |
| History | Up to a year |
| Key | Management key |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

1. Open [Settings → Management Keys](https://console.x.ai/team/default/management-keys) in the xAI console. If you cannot see the page, ask a team admin for the **Management Keys** permission.
2. Click **Create management key** and name it `CostWire`.
3. Choose only the permissions that read billing (usage, prepaid balance and invoice preview) and list API keys. Leave out everything that creates or changes keys, buys credit or sets limits.
4. Copy the key.

xAI does not list the names of its permissions, so read each one before you pick it.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **xAI**.
2. Paste the key in **Management key**.
3. Click **Connect xAI**. CostWire tries the key once. When it works, you see **xAI is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `XAI_MANAGEMENT_KEY`.

## What you will see

- **Spend per UTC day**, split by API key and then by model. These are the figures of the Usage Explorer in xAI's console.
- **Credit left**, how long it lasts at your usual pace, and your top-ups. Only teams that have bought credit have this.
- **An alert before the credit runs out**, because xAI then refuses requests. If your team also pays by invoice, there is no such alert.

**The credit can be shown too low or too high, so compare it with the xAI console once.** xAI does not say whether this month's use is already taken off its total. CostWire works out both and shows the lower one. If your key may not read the invoice preview, only xAI's total is left, and it can be too high by what you used this month. The page of the account says so.

xAI does not say how late costs arrive, so yesterday can still go up a little.

To tell your apps apart, give each app its own API key at xAI.

## What it cannot see

- **Tax and free credits.** Costs are what your use is worth. Tax and free credits are only on xAI's own invoices.
- **How close you are to an invoice limit.** A team that pays by invoice is cut off at the limit it has set. xAI does not say which of its figures counts toward it, so CostWire cannot warn you.
- **Names of deleted keys.** Their spend stays, under the id of the key. If you are not a team admin, xAI lists only your own keys, and the others show as ids too.
- **Grok plans**, which have a bill and a credit of their own.
- **Grok through Microsoft or Google Cloud.** It is on their bill.

## What this key can do

**Protect a management key like a password to your team's money.** What it can do depends on the permissions you picked. With all of them, anyone who has it can create API keys and run models on your credit, buy more credit with your saved card, and raise your spending limit.

To cut a key off, delete it on the Management Keys page.

CostWire only reads. It sends these requests, all to `https://management-api.x.ai`:

| Request | For |
|---|---|
| `/auth/management-keys/validation` | Which team the key belongs to |
| `/v1/billing/teams/{team}/usage` | Cost per day, API key and model |
| `/auth/teams/{team}/api-keys` | Names of your API keys. xAI sends a shortened form of each key, which cannot be used |
| `/v1/billing/teams/{team}/prepaid/balance` | Credit left and top-ups |
| `/v1/billing/teams/{team}/postpaid/invoice/preview` | How much credit this month has used. Only asked for when the team has bought credit |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. xAI says which team a key belongs to, so your history carries on.

One key reads one team. Connect each team with its own key.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| xAI did not accept this key | Check that it is a management key and that you copied all of it |
| This management key may not read billing | Make one that can, or ask a team admin |
| This management key may not read it | The key lacks one permission. The account page names what is missing. Spend still arrives |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Billing management API](https://docs.grok.com/developers/rest-api-reference/management/billing) ·
[Accounts and authorization API](https://docs.grok.com/developers/rest-api-reference/management/auth) ·
[Using the management API](https://docs.grok.com/developers/management-api-guide) ·
[Manage billing](https://docs.grok.com/console/billing) ·
[Usage Explorer](https://docs.grok.com/console/usage) ·
[Billing definitions](https://github.com/xai-org/xai-proto/blob/main/proto/xai/management_api/v1/billing.proto).
Read on December 22, 2026.
