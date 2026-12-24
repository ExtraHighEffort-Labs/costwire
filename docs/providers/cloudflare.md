# Cloudflare

This page helps you connect Cloudflare, so you see what usage and plans cost and how close you are to your spending limits. You need an API token that can only read billing.

| | |
|---|---|
| Shows | Usage charges per day, the price of your plans, credit left, and spending limits |
| Spend | Reported by Cloudflare |
| Split by | Domain or product family, then product |
| Quantities | None. Cloudflare does not say if its quantities include what is free |
| History | Up to a year of usage. Plans from their current period on |
| Key | API token with Billing: Read |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

1. Open the [API tokens page](https://dash.cloudflare.com/?to=/:account/settings/profile/api-tokens) in the Cloudflare dashboard and choose **Create token**.
2. Name it `CostWire`. Under **Policies**, choose **Start from scratch**, then **Start with an Account policy**, and pick the account you want to see.
3. Set **Billing** to **Read**. Leave everything else off.
4. Choose **Continue to summary**, then **Create token**, and copy it. Cloudflare shows it only once.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Cloudflare**.
2. Paste the token in **API token**.
3. Click **Connect Cloudflare**. CostWire tries the key once. When it works, you see **Cloudflare is connected**, and CostWire reads your history. That can take a minute.

**If CostWire asks for an account ID**, search the Cloudflare dashboard for `Copy account ID`. Open **More settings** and paste it in **Account ID**. This is only needed when the token can see several accounts, or none.

To connect without the form, set this in the [environment](../configuration.md#keys): `CLOUDFLARE_BILLING_TOKEN` and, if needed, `CLOUDFLARE_ACCOUNT_ID`. CostWire ignores the `CLOUDFLARE_API_TOKEN` you may use to deploy.

## What you will see

- **Usage per UTC day**: what Workers, R2, Argo and other products cost after the free allowance, split by domain where Cloudflare names one. Cloudflare works this out once a day, so yesterday shows up today.
- **Plans**, such as Workers Paid, Pro or Load Balancing. The price counts on the day the current period began, which is when Cloudflare bills it. A plan you canceled counts, because Cloudflare bills the whole period in which you cancel. Trials and failed payments do not count.
- **Credit left**, if Cloudflare gave you any. Costs count in full, because Cloudflare does not say which charges the credit paid. When it is gone, Cloudflare bills what you use.
- **Your spending limits.** If you set one for Workers or Durable Objects, Cloudflare blocks that product when it is reached, until the next billing period. CostWire warns you before that.
- **Your email alerts.** They show too, but stop nothing.

Usage history starts with the first billing cycle that has any. Cloudflare does not say how long it keeps older usage. It also still names its usage report an alpha version, so it may change.

## What it cannot see

- **Plan fees from before you connected.** The list of plans has only the price of the current period. The days on which a plan was billed before are marked as incomplete. From then on, CostWire keeps every fee it has seen, also after you end the plan.
- **What a plan really cost when you change it halfway.** Cloudflare bills part of the price. CostWire shows the full price of the plan you have now.
- **Plans in a state that Cloudflare does not explain**, such as Provisioned. CostWire leaves them out and tells you.
- **Which Worker, bucket or database a cost was for.**
- **Sales tax, domain names, and credit you buy for AI Gateway.**
- **Usage on an Enterprise contract.** Only plan prices are shown.

## What this key can do

**It cannot change, buy or cancel anything.** But anyone who has it can read your invoices, name, address, phone number and payment details, as far as Cloudflare shows them. CostWire never asks for those.

When you create the token, you can give it an end date or let it work only from your own IP address. To cut it off, choose **Roll** in the menu next to it on the API tokens page. The old token stops working.

CostWire only reads. It sends these requests, all to `https://api.cloudflare.com/client/v4`:

| Request | For |
|---|---|
| `/accounts` | Name and id of the account |
| `/accounts/{id}/billable-usage/info` | When your billing cycle begins |
| `/accounts/{id}/billable-usage` | Usage charges per day |
| `/accounts/{id}/subscriptions` | Your plans, their price and billing dates |
| `/accounts/{id}/billing/credits` | How much credit you have left |
| `/accounts/{id}/billing/spend-policies` | Spending limits and email alerts, and how much of each is used |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Cloudflare says which account a token belongs to, so your history carries on. A token for another account starts a history of its own.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is your Global API Key | It can do everything in your account. Make an API token instead |
| This token can see several accounts | Enter the ID of the one you want in **Account ID** |
| Cloudflare does not say which account this token belongs to | Check that you copied all of it, or enter your account ID |
| That is not an account ID | It has 32 characters: 0 to 9 and a to f |
| Cloudflare did not accept this token | It expired, was deleted or was not copied in full. Make a new one |
| This token may not read billing for this account | Set **Billing** to **Read** |
| Cloudflare has no usage report for this account | It makes one only for pay-as-you-go accounts. Plan prices still show |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Billable usage API](https://developers.cloudflare.com/api/billing/usage/) ·
[Subscriptions API](https://developers.cloudflare.com/api/accounts/subscriptions/) ·
[Billing history API](https://developers.cloudflare.com/api/accounts/billing/history/methods/list/) ·
[Credits API](https://developers.cloudflare.com/api/accounts/billing/methods/get-credits/) ·
[Spend policies API](https://developers.cloudflare.com/api/billing/spend-policies/methods/list/) ·
[Spending limits and alerts](https://developers.cloudflare.com/billing/manage/spend-management/) ·
[Monitor billable usage](https://developers.cloudflare.com/billing/manage/billable-usage/) ·
[How Cloudflare billing works](https://developers.cloudflare.com/billing/understand/how-billing-works/) ·
[Billing permissions](https://developers.cloudflare.com/billing/understand/billing-permissions/) ·
[Cancel a subscription](https://developers.cloudflare.com/billing/manage/cancel-subscription/) ·
[Create an API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) ·
[Rate limits](https://developers.cloudflare.com/fundamentals/api/reference/limits/).
Read on December 22, 2026.
