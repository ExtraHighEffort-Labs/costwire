# OpenAI

This page helps you connect OpenAI, so you see what its API costs per day and per OpenAI project. You need an Admin key. The key your apps use does not work here.

| | |
|---|---|
| Shows | Spend and discounts per day, your monthly spend limit |
| Spend | Reported by OpenAI, in US dollars |
| Split by | Project, then line item (model and token type) |
| Quantities | What a line item counts, such as tokens, images or hours, since December 17, 2026. None for costs without a project. One line item can hold requests of several prices, such as standard and batch, and corrections, so its price per unit is an average |
| History | One year |
| Key | Admin key with two read-only permissions |
| Tested | With a live account, and with made-up answers in the documented format |

## Make the key

Only an owner of the organization can do this.

1. Open [Admin keys](https://platform.openai.com/settings/organization/admin-keys) and click **Create new admin key**.
2. Give the key read access to these two permissions. Leave out the rest.

   | Permission | What CostWire uses it for |
   |---|---|
   | Usage API | Daily cost of each project |
   | Organization Administration (optional) | Project names, your organization's id and your spend limit. Without it, projects show as ids |

3. Create the key and copy it. It starts with `sk-admin-`.

Do not use an Admin key with every permission. See [what this key can do](#what-this-key-can-do).

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **OpenAI**.
2. Paste the key in **Admin key**.
3. Click **Connect OpenAI**. CostWire tries the key once. When it works, you see **OpenAI is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `OPENAI_ADMIN_KEY`.

## What you will see

- **Spend per UTC day**, split by OpenAI project and then by line item, such as `gpt-6.3-astra, input_tokens`.
- **Discounts** as lines of their own. OpenAI gives the list price since December 17, 2026. The list price and the discount together are what OpenAI charges.
- **Costs without a project.** What OpenAI records for the whole organization, such as a Scale Tier purchase, is shown for the whole account.
- **Your monthly spend limit**, if you set a hard limit for the whole organization. OpenAI does not say how much of it is used, so CostWire shows this month's costs next to it.

The last two days are not final. OpenAI does not say how late costs arrive, so CostWire reads at least the last five weeks again each time.

To tell your apps apart, give each app its own OpenAI project. Apps that share a project show up as one, even if each has its own API key.

## What it cannot see

| Missing | What to do |
|---|---|
| Your prepaid balance and free credits, such as the monthly API credits of ChatGPT Pro and Business plans (up to $500) | Look at OpenAI's billing page. Compare one day with it, then add what they covered as a [credit](../accounting.md#credits) in CostWire |
| ChatGPT plans | Add each one as a [fixed cost](../accounting.md#fixed-costs) |
| OpenAI models you use through Amazon Bedrock or Google Cloud | They are on the bill of Amazon or Google |
| The usage limit of your tier, and limits of single projects and API keys | Check them at OpenAI. They can stop your requests before the limit CostWire shows |
| The split by API key | Use one OpenAI project per app |

## What this key can do

**Made this way, it can only read.** It cannot run models, spend money or change anything. Anyone who has it can see your costs, your projects and who is in your organization.

An Admin key with every permission can create keys that run models, add people and archive projects.

To cut a key off, delete it on the [Admin keys](https://platform.openai.com/settings/organization/admin-keys) page.

CostWire sends these requests, all to `https://api.openai.com/v1`:

| Request | For |
|---|---|
| `GET /organization/costs` | Cost per day, project and line item |
| `GET /organization` | The name and id of your organization |
| `GET /organization/projects` | Project names |
| `GET /organization/spend_limit` | Your monthly spend limit |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. OpenAI says which organization a key belongs to, so your history carries on. This needs the Organization Administration permission.

One key reads one organization. Connect each organization with its own key.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is a project key | You pasted the key of an app (`sk-proj-…` or `sk-svcacct-…`). Make an Admin key |
| OpenAI did not accept this key | Check that you copied all of it and that it starts with `sk-admin-` |
| This key may not read costs | Give it read access to the Usage API |
| This key may not read the organization | It still works. Add Organization Administration to see project names and your spend limit |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Costs](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs) ·
[Organization](https://developers.openai.com/api/reference/resources/admin/subresources/organization/methods/retrieve) ·
[Projects](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/projects/methods/list) ·
[Spend limit](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/spend_limit/methods/retrieve) ·
[Reviewing API usage and costs](https://help.openai.com/en/articles/10478918-reviewing-api-usage-and-costs) ·
[Admin keys and their permissions](https://help.openai.com/en/articles/9687866-admin-and-audit-logs-api-for-the-api-platform) ·
[API definitions](https://github.com/openai/openai-openapi).
Read on December 22, 2026.
