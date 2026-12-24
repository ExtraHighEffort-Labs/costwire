# DigitalOcean

This page helps you connect DigitalOcean, so you see what each of its projects costs per day. You need a personal access token that can only read.

| | |
|---|---|
| Shows | Spend per day and project, tax, prepaid balance, spend alerts |
| Spend | Reported by DigitalOcean, in US dollars |
| Split by | Project |
| Quantities | None. The cost report has only amounts and a number of resources |
| History | Back to December 1, 2025, where DigitalOcean's cost data starts |
| Key | Personal access token with three read scopes |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

An owner of the team can grant everything below. A biller or billing viewer can read costs, but may not see projects.

1. Open [the API page of the control panel](https://cloud.digitalocean.com/account/api/tokens) and click **Generate New Token**.
2. Choose when the token expires. After that day CostWire stops reading until you paste a new one.
3. Under **Scopes**, choose **Custom Scopes**, pick these three and leave the rest off.

   | Scope | What CostWire uses it for |
   |---|---|
   | `billing:read` | Daily costs, tax, prepaid balances and spend alerts |
   | `account:read` (optional) | Which team the token belongs to |
   | `project:read` (optional) | The id and environment of each project |

4. Generate the token and copy it. DigitalOcean shows it only once.

**To read all teams of an organization at once**, create the token on the **API** tab of the organization instead. The organization gets the bill for its teams. DigitalOcean does not say which organization such a token belongs to, so CostWire cannot check it for you.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **DigitalOcean**.
2. Paste the token in **Personal access token**.
3. Click **Connect DigitalOcean**. CostWire tries the key once. When it works, you see **DigitalOcean is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `DIGITALOCEAN_BILLING_TOKEN`.

## What you will see

- **Spend per UTC day and project.** The cost, the discount and the credit are separate lines. Costs that belong to no project stay without one.
- **Tax**, without a project, on the day of the invoice.
- **Your balance**, if CostWire has seen money in it. It adds up your general prepaid balance, your Inference and Agents balance, and promotional credit.
- **Spend alerts on your whole account**, next to this month's cost. They only send email. DigitalOcean keeps charging after one is reached.

New costs show up the day after. Until the invoice on the 1st, a month is an estimate. CostWire reads at least the last 45 days again each time.

To tell your apps apart, give each app its own project at DigitalOcean.

### When the balance runs out

| You have | What happens at zero |
|---|---|
| Never paid into the Inference and Agents balance | DigitalOcean bills most products as usual. CostWire gives no alarm |
| Paid into the Inference and Agents balance | DigitalOcean stops Serverless Inference and Managed Agents when all balances and credits are empty. CostWire warns you before that |

While there is money in the Inference and Agents balance, CostWire does not say how long your balance lasts, because only inference and agents are paid from it.

## What it cannot see

- **Which products a project spent on.** DigitalOcean splits a day by project or by product, not both, and CostWire reads projects.
- **Refunds and corrections** in your billing history.
- **Old names of projects.** The report gives names, not ids. A project that was renamed or deleted before you connected shows up under its old name as a project of its own. One you rename later stays one project.
- **How much promotional credit ends when.** CostWire shows the first date only.
- **Prepaid use as a cost, in some cases.** DigitalOcean shows money used from the Inference and Agents balance as credit on the invoice, and the daily costs may do the same. That use can then look free.
- **Spend alerts of an organization**, because one for a single team looks the same as one for all of them.
- **Alerts on a single product or model access key.** One on a model access key can stop that key.

## What this key can do

**With these scopes it can only read. It cannot change, start or buy anything.** Anyone who has it can see what you spend, your invoices with your name, email and billing address, the brand, last four digits and expiry date of your card or your PayPal address, and the names of your projects.

Do not use a **Full Access** token. That kind can delete your servers and databases.

To cut a token off, delete it on the API page of the control panel.

CostWire sends these requests, all to `https://api.digitalocean.com/v2`:

| Request | For |
|---|---|
| `/billing/my/costs` | Cost per day and project |
| `/projects` and `/account` | Ids, names and environments |
| `/customers/my/billing_history`, and the summary of every invoice from the days it reads | Tax |
| `/billing/my/wallets` and its deposits | Balances and top-ups |
| `/billing/my/spend_alerts` | Your spend alerts |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. With `account:read`, DigitalOcean says which team a token belongs to, and your history carries on. Without it, or with the token of an organization, CostWire asks whether it is the same account.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| DigitalOcean did not accept this token | It expired or was not copied in full. Make a new one |
| This token may not read costs | It needs `billing:read`, and whoever made it has to be an owner, biller or billing viewer of the team |
| This token has no account:read scope | Costs arrive. Add the scope if you do not want to be asked when you change the token |
| This token belongs to no single team | It is the token of an organization. Costs arrive |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Billing API](https://docs.digitalocean.com/reference/api/reference/billing/) ·
[Projects API](https://docs.digitalocean.com/reference/api/reference/projects/) ·
[Create a token](https://docs.digitalocean.com/reference/api/create-personal-access-token/) ·
[Token scopes](https://docs.digitalocean.com/reference/api/scopes/) ·
[Billing Insights](https://docs.digitalocean.com/platform/billing/insights/) ·
[Paying your bill](https://docs.digitalocean.com/platform/billing/pay-bills/) ·
[Spend alerts](https://docs.digitalocean.com/platform/billing/spend-alerts/) ·
[Spend alerts through the API](https://docs.digitalocean.com/platform/billing/manage-spend-alerts-api/) ·
[Prepaying for inference](https://docs.digitalocean.com/products/inference/how-to/manage-serverless-inference-prepayment/) ·
[Signup credit](https://docs.digitalocean.com/platform/billing/signup-credit/) ·
[Organization billing](https://docs.digitalocean.com/platform/organizations/how-to/manage-billing/).
Read on December 22, 2026.
