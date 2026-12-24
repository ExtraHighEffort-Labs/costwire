# Together AI

This page helps you connect Together AI, so you see what each of its projects costs per day. You need an organization key, not the key your apps use.

| | |
|---|---|
| Shows | Spend per day, up to yesterday |
| Spend | Reported by Together, in US dollars |
| Split by | Project, then product and model |
| Quantities | Units of each product, such as tokens or GPU hours. Together does not name the unit. None for reservations and other fixed charges |
| History | Up to a year |
| Key | Organization API key. It cannot run models |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

Only an organization admin can do this, and only after the organization has bought credits once.

1. Open [Organization API Keys](https://api.together.ai/settings/organization/~current/api-keys).
2. Click **Create key** and name it CostWire.
3. Copy the key. It starts with `tgo_v1_` and is shown only once.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Together AI**.
2. Paste the key in **Organization API key**.
3. Click **Connect Together AI**. CostWire tries the key once. When it works, you see **Together AI is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `TOGETHER_ORG_API_KEY`. The key your apps use (`TOGETHER_API_KEY`) is a project key and does not work here.

## What you will see

- **Spend per UTC day, up to yesterday**, split by project, then by product and model. The current month can be an hour behind, earlier months up to a day.
- **Free credit** that paid for a charge, as a credit next to it. Credit you bought is your own money, so what you spend from it counts in full.
- **Reservations and other fixed charges**, spread over the days they cover. Together does the dividing, and the shares add up to the full charge.
- **Charges without a project**, such as reservations, provisioned throughput and model storage. They are shown for the whole account.

To tell your apps apart, give each app its own project at Together.

## What it cannot see

- **Today.** Together's daily figures end yesterday (UTC).
- **Your credit balance.** It is only on Together's website, so CostWire cannot warn you. Unless you have a contract, Together refuses requests once the balance reaches $0.
- **The split by API key.** Together gives the id of a key but not its name.

## What this key can do

It cannot run models or reach what is in your projects. **Anyone who has it can read your whole bill.** Together says these keys are for managing the organization and does not list what else they can do, so treat it as more than read-only.

To cut it off, open the menu on its row on the Organization API Keys page and revoke it.

CostWire only reads. It sends these requests, all to `https://api.together.ai`:

| Request | For |
|---|---|
| `GET /v3/whoami` | The name and id of your organization |
| `GET /v1/org/billing/usage` | The bill per day, one month at a time |
| `GET /v1/projects` | Project names |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Together says which organization a key belongs to, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is a project key | Make an organization key. It starts with `tgo_v1_` |
| Together did not accept this key | It may be revoked, expired or not copied in full. Make a new one |
| This key may not read the bill | Use an organization key |
| Together does not list your projects for this key | Nothing is missing from your spend. Projects show as ids |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Get organization billing usage](https://docs.together.ai/reference/org-billing-usage) ·
[Identify the caller](https://docs.together.ai/reference/whoami) ·
[List projects](https://docs.together.ai/reference/projects-list) ·
[API keys](https://docs.together.ai/docs/administration/api-keys) ·
[Track costs](https://docs.together.ai/docs/administration/cost-tracking) ·
[Credits](https://docs.together.ai/docs/administration/credits).
Read on December 22, 2026.
