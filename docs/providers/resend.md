# Resend

This page helps you connect Resend, so you see how many emails each domain sends and how much of your allowance is used. Resend does not report money, so you add the price of your plan yourself.

| | |
|---|---|
| Shows | How much of your email allowance is used, and emails sent per day |
| Spend | None in money: Resend only reports emails |
| Split by | Sending domain |
| History | 30 days, which is all Resend keeps on most plans |
| Key | An API key with Full access |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

Only a key with Full access can read usage. It can do everything in your account, so read [what this key can do](#what-this-key-can-do) first.

1. Open [resend.com/api-keys](https://resend.com/api-keys) and click **Create API Key**.
2. Give it a name of its own, such as CostWire, so you can delete it later without breaking an app.
3. Under the permission, choose **Full access**.
4. Copy the key. Resend shows it only once.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Resend**.
2. Paste the key in **API key**.
3. Click **Connect Resend**. CostWire tries the key once. When it works, you see **Resend is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `RESEND_API_KEY`. Many apps use that name for the key that sends email, so check that yours has Full access.

## What you will see

- **How much of your monthly allowance is used**, and when it starts again. On a free account also the daily limit, which starts over at midnight UTC.
- **Emails sent per UTC day**, split by domain.

Figures can be 15 minutes old.

**The two numbers do not match, and that is normal.** The allowance also counts every extra recipient and the emails you receive. Broadcasts are in the emails per domain but not in the allowance.

Resend forgets after 30 days on its Free, Pro and Scale plans. CostWire keeps what it has read, so your history grows from the day you connect. An Enterprise plan may keep fewer days.

## What it cannot see

| Missing | What to do |
|---|---|
| The price of your plan | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| Automation runs, extra inboxes, extra domains and marketing plans, which can cost extra | Add what you paid as a [fixed cost](../accounting.md#fixed-costs) |
| The cost of emails beyond your allowance, and whether going over is turned on | Look at your Usage page at Resend. If your plan allows it, Resend bills the extra emails up to the limit there, by default five times the allowance. Then sending stops |

## What this key can do

**Anyone who has a Full access key can send email from your domains, read the emails you sent and received, delete your domains and contacts, and create more keys.** Resend's only other kind of key can send email and nothing else.

To cut it off, delete it on the API keys page. If it leaked, also delete any key you do not know.

CostWire only reads. It sends these requests, all to `https://api.resend.com`:

| Request | For |
|---|---|
| `GET /usage` | Your allowance |
| `GET /emails/metrics` | The number of emails per day and domain |

It never asks for the emails themselves.

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Resend does not say which team a key belongs to, so CostWire asks whether it is the same account. Until you answer, the new figures stay apart.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is a Sending access key | Make a key with **Full access** |
| Resend does not know this key | Check that you copied all of it and that it was not deleted |
| Resend has switched this key off | Look it up on the API keys page, or make a new one |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Retrieve usage](https://resend.com/docs/api-reference/usage/retrieve-usage) ·
[Retrieve metrics](https://resend.com/docs/api-reference/emails/get-metrics) ·
[Quotas and limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits) ·
[API key permissions](https://resend.com/docs/dashboard/api-keys/permissions) ·
[Errors](https://resend.com/docs/api-reference/errors).
Read on December 22, 2026.
