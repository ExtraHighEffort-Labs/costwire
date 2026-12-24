# Supabase

This page helps you connect Supabase, so you see your invoices, how much of your plan you used and what each database costs per hour. Supabase reports no cost per day or project, so you see one amount per invoice.

| | |
|---|---|
| Shows | Your invoices, included usage, each database's price per hour |
| Spend | Reported by Supabase, one amount per invoice, in US dollars |
| Split by | Nothing: an invoice covers the whole organization |
| Quantities | None. An invoice is one amount for many things |
| History | 400 days |
| Key | Scoped access token with three read permissions |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

1. Open your [access tokens](https://supabase.com/dashboard/account/tokens) and generate a new token.
2. Scope it to the organization whose invoices you want to see.
3. Set these permissions to **Read only** and leave the rest off.

   | Permission | What CostWire uses it for |
   |---|---|
   | Organizations | Which organization the token belongs to |
   | Organization Billing And Invoices | Invoices, your plan, its prices and what you used of it |
   | Organization projects (optional) | The size of each database, for its price per hour |

4. Create the token and copy it. It should start with `sbp_fc`. Any other token has full access to your account.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Supabase**.
2. Paste the token in **Access token**.
3. Click **Connect Supabase**. CostWire tries the key once. When it works, you see **Supabase is connected**, and CostWire reads your history. That can take a minute.

**If the token can see several organizations**, open **More settings** and enter the name or slug (the short name in the address) of the one you want in **Organization**. To see more than one, connect Supabase once for each. Each gets its own bill.

To connect without the form, set this in the [environment](../configuration.md#keys): `SUPABASE_BILLING_TOKEN` and, if needed, `SUPABASE_BILLING_ORG`.

## What you will see

- **One amount per invoice**, on the day it was issued, tax included. Supabase bills once a month, when your billing cycle starts again. The invoice has the plan fee for the new month and the usage of the month before. A month can be $60 on one day and nothing on the others.
- **What you were charged.** Prepaid credits and the balance of your organization are off the amount already. Buying credits makes an invoice of its own, which counts on that day.
- **Refunds**, on the day of the invoice they belong to, because Supabase does not say when they were made.
- **Every database and its price per hour**, so you see what each project adds. On a paid plan the first $10 of this a month is free, for the organization as a whole. Read replicas are always charged.
- **Included usage** that the whole organization shares, such as egress (data sent out), active users and Edge Function calls.

A forecast expects the next invoice to be as high as the last one. Invoices that do not come every month are not expected again.

**If AWS or Vercel bills you for Supabase**, the invoices are shown but not added to your spend, because the same cost is on the other bill. Invoices you paid to Supabase by card still count.

## What it cannot see

- **Cost per day or per project.** Supabase's API has neither.
- **What you used since the last invoice.** It is on the next one. The billing page at Supabase shows an estimate.
- **Your credit balance and the upcoming invoice.**
- **Included storage.** Supabase counts it in GB-hours and does not say whether the included amount is in the same unit.
- **Included usage in a billing cycle of more than 60 days.** Supabase adds up no more than that at once.

Supabase marks the billing and usage parts of its API as alpha, so they can change without notice.

## What this key can do

**With these permissions it can only read. It cannot change or buy anything.** Anyone who has it can see your invoices, the brand and last four digits of your card, and the names of your projects.

Do not use a token with full access, which Supabase marks as **Legacy**. That kind can delete your databases.

To cut a token off, delete it on the access tokens page.

CostWire sends these requests, all to `https://api.supabase.com`:

| Request | For |
|---|---|
| `/v1/organizations` | The name and slug of your organization |
| `/v2/organizations/<slug>/billing/invoices` | What you were billed |
| `/v2/organizations/<slug>/billing/subscription` and `/usage/meters/<meter>` | What your plan includes, and how much of it is used |
| `/v2/organizations/<slug>/projects` | Your projects and the size of their databases |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Supabase says which organization a token belongs to, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Supabase did not accept this token | It expired or was not copied in full. Make a new one |
| This token may not read invoices | Set Organizations and Organization Billing And Invoices to **Read only**, for your organization |
| This token has full access to your Supabase account | It works, but make a scoped one that starts with `sbp_fc` |
| This token can see several organizations | Enter the one you want in **Organization** |
| Supabase says that nothing was due, but a card paid them | CostWire counts the total of these invoices without credits. Compare it with the invoices |
| They are paid and nothing was due | The balance of your organization may have covered these invoices. CostWire does not count them |
| CostWire could not read your plan | If AWS or Vercel bills you for Supabase and you connected that account too, the cost may count twice until the next reading |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[List invoices](https://supabase.com/docs/reference/api/v2-list-organization-invoices) ·
[Subscription](https://supabase.com/docs/reference/api/v2-get-organization-billing-subscription) ·
[Usage meters](https://supabase.com/docs/reference/api/v2-get-organization-usage-meter) ·
[List projects](https://supabase.com/docs/reference/api/v2-list-organization-projects) ·
[Personal access tokens](https://supabase.com/docs/guides/platform/personal-access-tokens) ·
[Your monthly invoice](https://supabase.com/docs/guides/platform/your-monthly-invoice) ·
[Credits](https://supabase.com/docs/guides/platform/credits) ·
[Compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute).
Read on December 22, 2026.
