# MongoDB Atlas

This page helps you connect MongoDB Atlas, so you see what each project and cluster costs per day. You need a service account (a login for a program) that can only read billing.

| | |
|---|---|
| Shows | Cost per day from your invoices, with tax, credit and refunds |
| Spend | Reported by MongoDB |
| Split by | Project, then service and cluster |
| Quantities | What was used, in MongoDB's units, such as server hours. None for very small amounts, discounted prices, support, tax, credit and refunds |
| History | Up to a year |
| Key | Service account with the role Organization Billing Viewer |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

You have to be an Organization Owner in Atlas.

1. Open the [Applications page](https://cloud.mongodb.com/go?l=https%3A%2F%2Fcloud.mongodb.com%2Fv2%23%2Forg%2F%3Corganization%3E%2Faccess%2FserviceAccounts) of your organization, under **Identity & Access**.
2. Choose **Add new → Service Account**. Name it `CostWire` and choose when the secret expires. 365 days is the longest. After that day CostWire stops reading until you paste a new one.
3. Under **Organization Permissions**, choose only **Organization Billing Viewer**. Then choose **Create**.
4. Copy the client ID and the client secret. Atlas shows the secret only once.
5. Choose **Add Access List Entry**, then **Use Current IP Address**, then **Save**. Atlas only answers addresses on that list.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **MongoDB Atlas**.
2. Paste the two values in **Client ID** and **Client secret**.
3. If you pay for Atlas through AWS, Google Cloud, Azure or Vercel and that bill is in CostWire too, open **More settings** and turn on **Atlas is billed through AWS, Google Cloud, Azure or Vercel**. Otherwise the cost counts twice. With the switch on, you still see every line here, but it counts only on the other bill.
4. Click **Connect MongoDB Atlas**. CostWire tries the key once. When it works, you see **MongoDB Atlas is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `MONGODB_BILLING_CLIENT_ID` and `MONGODB_BILLING_CLIENT_SECRET`, and `MONGODB_MARKETPLACE=1` for the switch.

## What you will see

- **Cost per UTC day**, split by project, then by service and cluster. Atlas adds to the invoice of the current month every day, so you do not have to wait for the end of the month.
- **Sales tax**, on the last day of the month, once the month is over.
- **Credit and refunds** as lines below zero. A prepaid contract or promotion shows up as credit too. To see what your apps used, look at the amount before credits. CostWire counts one credit as one dollar.
- **A charge for more than one day**, on the first of those days.
- **An invoice MongoDB dropped**, with its costs and the same amounts taken off again.
- **A payment that was undone because you have to pay in another way.** CostWire shows that refund but does not count it, because the cost stays.

Most charges arrive the day after, so today is empty until tomorrow. Data transfer, private endpoints and backups can take a few days longer.

## What it cannot see

- **What you really pay under a contract.** The lines show what you used. You can pay less, or more when you use less than a monthly commitment. The invoice MongoDB emails you has the amount.
- **What you paid for a prepaid contract**, and how many credits are left.
- **Whether a discount is already taken off.** MongoDB's own pages disagree. CostWire copies the amount of each line. If you have a discount, compare one month with the invoice MongoDB emails you.
- **Linked organizations.** If your organization pays for others, connect each of them with its own service account.

## What this key can do

**It can only read, but it shows more than your invoices.** Anyone who has it can also see the settings of your organization and who is in it. It does not open your clusters. Nobody can read or change your data with it, or sign in to the Atlas website.

To cut it off, delete the service account on the Applications page.

CostWire sends these requests, all to `https://cloud.mongodb.com/api`:

| Request | For |
|---|---|
| `/oauth/token` | Trades the client ID and secret for a token that works for an hour |
| `/atlas/v2/orgs` | Name and id of your organization |
| `/atlas/v2/orgs/{id}/invoices` | Your invoices and when they last changed |
| `/atlas/v2/orgs/{id}/invoices/{invoice}` | The lines, tax and refunds of one invoice |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Atlas says which organization a service account belongs to, so your history carries on.

You can make a new secret on the Applications page before the old one expires. The old one then works for up to seven more days.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is not the client ID of a service account | It starts with `mdb_sa_id_`. An Atlas API key or a database user does not work |
| Atlas does not answer this IP address | Your internet provider probably gave you a new one. Add it to the access list of the service account |
| This service account may not read billing | Give it the role Organization Billing Viewer |
| Atlas did not accept this client ID and secret | The secret expired, or one of the two was not copied in full |
| An invoice is named under "things that were not read" | Its days are marked as incomplete. CostWire asks for it again at the next reading |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Get one invoice](https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/operation/operation-getorginvoice) ·
[List invoices](https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/operation/operation-listorginvoices) ·
[Invoices](https://www.mongodb.com/docs/atlas/billing/invoices/) ·
[What each field means](https://www.mongodb.com/docs/atlas/billing/focus-report/) ·
[Contracts](https://www.mongodb.com/docs/atlas/billing/subscriptions/) ·
[When charges arrive](https://www.mongodb.com/docs/atlas/reference/faq/billing/) ·
[MongoDB's API description](https://github.com/mongodb/openapi) ·
[Service accounts](https://www.mongodb.com/docs/atlas/configure-api-access/) ·
[Changing the secret](https://www.mongodb.com/docs/atlas/tutorial/rotate-service-account-secrets/) ·
[Tokens](https://www.mongodb.com/docs/atlas/api/service-accounts/generate-oauth2-token/) ·
[Roles](https://www.mongodb.com/docs/atlas/reference/user-roles/) ·
[Error codes](https://www.mongodb.com/docs/atlas/reference/api-errors/) ·
[Rate limits](https://www.mongodb.com/docs/atlas/api/api-rate-limit/).
Read on December 22, 2026.
