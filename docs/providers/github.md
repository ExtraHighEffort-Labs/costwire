# GitHub

This page helps you connect GitHub, so you see what Actions, Copilot, storage and other products cost per day and repository. You need a personal access token that can only read.

| | |
|---|---|
| Shows | Spend and discounts per day |
| Spend | Reported by GitHub, in US dollars |
| Split by | Repository, then product |
| Quantities | What was used, in GitHub's units, such as minutes. None for discounts, licenses and seats, and when GitHub rounded the number so that it does not fit the amount |
| History | 400 days |
| Key | Fine-grained personal access token with one read-only permission |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

### For your own account

1. Open [a new token](https://github.com/settings/personal-access-tokens/new?name=CostWire&plan=read) on GitHub. This link fills in the one permission it needs: the account permission **Plan**, read-only.
2. Leave **Repository access** as it is.
3. Choose when the token expires. GitHub suggests 30 days. After that day CostWire stops reading until you paste a new one.
4. Click **Generate token** and copy it.

### For an organization

You have to be an owner. GitHub's tutorial also names billing managers, but someone who is only that may not be able to choose the organization in step 1.

1. Open [a new token](https://github.com/settings/personal-access-tokens/new) on GitHub and choose the organization under **Resource owner**.
2. Under **Permissions**, add the organization permission **Administration** and leave it on read-only. GitHub has no smaller permission for the bill of an organization.
3. Choose when the token expires.
4. Click **Generate token** and copy it. An owner may have to approve the token before it works.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **GitHub**.
2. Paste the token in **Personal access token**.
3. For an organization, open **More settings** and enter its name in **Organization**, as in `github.com/name`. Leave it empty for your own account.
4. Click **Connect GitHub**. CostWire tries the key once. When it works, you see **GitHub is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `GITHUB_BILLING_TOKEN` and, for an organization, `GITHUB_BILLING_ORG`.

## What you will see

- **The full price per UTC day**, split by repository and then by product, and the **discount** next to it. Together they are what GitHub charges you.
- **Free usage as a discount.** The Actions and storage that come with your plan are taken off this way, and so are free runs in public repositories. An app that costs you nothing can still show usage, with a discount of the same size.
- **Licenses and Copilot seats**, for the whole account. A forecast expects them once a month, not every day.

Recent days can still change. GitHub says how late usage arrives only for some products, such as 6 to 12 hours for storage of Actions artifacts. CostWire reads at least the last 35 days again each time.

GitHub's answer has no currency. CostWire uses US dollars, in which GitHub publishes its prices.

## What it cannot see

| Missing | What to do |
|---|---|
| Fixed plan prices, such as GitHub Pro, the seats of a Team plan and Copilot Pro | Add each one as a [fixed cost](../accounting.md#fixed-costs) |
| Marketplace apps and taxes. They are not on GitHub's list of metered products | Add what you paid as a [fixed cost](../accounting.md#fixed-costs) |
| How much of your included usage is left | Look at GitHub's billing pages |
| Copilot that an employer or organization pays for | It is on their bill |
| A whole enterprise at once | Connect each organization on its own |

A repository you rename shows up as a new one, because GitHub reports it by name only. You then choose its project again.

## What this key can do

**It can only read. Neither permission can change or buy anything.** Anyone who has the token can see your bill and the names of the repositories on it. With an organization token they can also read the organization's settings: installed apps, Actions and security settings, budgets and who has a Copilot seat.

To cut it off, delete it on [github.com/settings/personal-access-tokens](https://github.com/settings/personal-access-tokens).

CostWire sends these requests, all to `https://api.github.com`:

| Request | For |
|---|---|
| `GET /user` or `GET /orgs/NAME` | The name and id of the account |
| `GET /users/NAME/settings/billing/usage` or `GET /organizations/NAME/settings/billing/usage` | The bill, one month at a time |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. GitHub says which account a token belongs to, with a number that stays the same when the account is renamed. Your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This token was made for an app or a workflow | Make a personal access token |
| GitHub does not accept this token | It expired or was deleted. Make a new one |
| GitHub does not show the bill to this token | Check the permission: **Plan** for your own account, **Administration** for an organization that you own. If it is right, see below |
| GitHub has no organization with this name | Use the name from its address: `github.com/name` |
| GitHub is getting too many requests from this account | Try again in an hour |
| This is a classic token | It works, but it can reach far more than your bill. A fine-grained token is safer |

### If GitHub refuses a token with the right permission

GitHub's own pages disagree. Its API reference says that both permissions above can read the bill. Its tutorial on usage reports says that only classic tokens can. So a [classic token](https://github.com/settings/tokens) is worth a try. GitHub does not say which scopes it needs, and a classic token can do far more than read a bill. Use one only if you have to.

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Billing usage](https://docs.github.com/en/rest/billing/usage) ·
[Billing reports](https://docs.github.com/en/billing/reference/billing-reports) ·
[Permissions of fine-grained tokens](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens) ·
[Automating usage reports](https://docs.github.com/en/billing/tutorials/automate-usage-reporting) ·
[Included usage](https://docs.github.com/en/billing/reference/product-usage-included) ·
[Product names](https://docs.github.com/en/billing/reference/product-and-sku-names) ·
[Billing of Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) ·
[Usage data limited to 24 months](https://github.blog/changelog/2026-12-02-billing-usage-report-api-limited-to-the-past-24-months/).
Read on December 23, 2026.
