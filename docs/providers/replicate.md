# Replicate

This page helps you connect Replicate, so you see how long your models ran per day. Replicate does not give costs through its API, so you add what you paid yourself.

| | |
|---|---|
| Shows | Run time per day, deployments that are always on |
| Spend | None. Replicate does not give costs through its API |
| Split by | Deployment, or else model |
| History | 400 days, at most 12,000 runs |
| Key | Any API token |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

Replicate has no read-only tokens, so read [what this key can do](#what-this-key-can-do) first.

1. Open [replicate.com/account/api-tokens](https://replicate.com/account/api-tokens).
2. Create a token and name it CostWire. You can then disable it later without breaking your apps.
3. Copy the token.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Replicate**.
2. Paste the token in **API token**.
3. Click **Connect Replicate**. CostWire tries the key once. When it works, you see **Replicate is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `REPLICATE_BILLING_TOKEN`.

### Add the money

1. Open [replicate.com/account/billing](https://replicate.com/account/billing) and look up what you spent.
2. In CostWire, open **Fixed costs** and click **Add** (**Add a cost** if there are none yet).
3. Fill in **What it is** and the amount. Set **How often** to **Once** and choose the day under **Paid on**.
4. Click **Add cost**.

## What you will see

- **Seconds of run time per UTC day**, split by deployment or model. A run counts on the day it was created.
- **Failed runs** apart, marked as "failed". With public models they are normally free.
- **Deployments that keep at least one machine running**, without a price. They cost money around the clock.

Run time is a hint at what a model costs, not a measure of it. Some models are billed by image, by second of video or by token. For those, run time does not matter. [Replicate's prices](https://replicate.com/pricing).

## What it cannot see

- **Costs, prices and your credit.** CostWire does not guess them.
- **Time that deployments and private models spend starting up and waiting.** Most of them are billed for all the time they are online, but the list of runs has only the time they were working.
- **Which API token started a run.**
- **Very old runs of a busy account.** With more than 12,000 runs, CostWire reads the newest and leaves out the days before. The day where it stops is shown as incomplete.

## What this key can do

**This is a normal token. Anyone who has it can run models and spend your credit, see your runs, and change or delete your models and deployments.** To cut it off, disable it on the API tokens page.

CostWire only reads. It sends these requests, all to `https://api.replicate.com/v1`:

| Request | For |
|---|---|
| `GET /account` | Your account name |
| `GET /predictions` and `GET /trainings` | Your runs, newest first |
| `GET /deployments` | Which deployments keep a machine running |

The list of runs also has what went into a run and what came out, until Replicate removes it. For runs through the API that is after an hour. CostWire does not save any of it.

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Replicate gives the name of the account with every token, so your history carries on. If you rename your Replicate account, CostWire treats it as another one.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Replicate does not accept this token | It may be disabled. Replicate does that by itself when a token turns up in public. Make a new one |
| Replicate is slowing down requests from your account | Your credit is low, or no payment method is saved. Try again in a few minutes |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[HTTP API](https://replicate.com/docs/reference/http) ·
[API description](https://api.replicate.com/openapi.json) ·
[Billing](https://replicate.com/docs/topics/billing) ·
[Prepaid credit](https://replicate.com/docs/topics/billing/prepaid-credit) ·
[API tokens](https://replicate.com/docs/topics/security/api-tokens) ·
[Rate limits](https://replicate.com/docs/topics/predictions/rate-limits) ·
[Pricing](https://replicate.com/pricing).
Read on December 22, 2026.
