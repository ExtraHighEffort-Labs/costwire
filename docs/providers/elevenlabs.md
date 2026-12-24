# ElevenLabs

This page helps you connect ElevenLabs, so you see how many credits you use per day and how much of your plan is left. Most plans are reported in credits, not in money.

| | |
|---|---|
| Shows | Credits per day, and how much of your plan is used |
| Spend | Reported by ElevenLabs in credits, or in money for workspaces billed by cost |
| Split by | API key, then product (or model, when billed by cost) |
| History | 400 days |
| Key | A restricted API key that can read your account and workspace |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

In a workspace with several members, an admin should do this.

1. Open [elevenlabs.io/app/developers/api-keys](https://elevenlabs.io/app/developers/api-keys), create a key and keep it restricted.
2. Allow reading for **User** and for **Workspace**, including workspace analytics if it is listed. Leave everything else off.
3. Set a low credit limit, in case the key leaks.
4. Leave **Expire After** on **Never**, or the key stops working one day.
5. Copy the key. ElevenLabs shows it only once.

ElevenLabs calls these permissions `user_read`, `workspace_read` and `workspace_analytics_full_read`. It does not document which one the usage report needs.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **ElevenLabs**.
2. Paste the key in **API key**.
3. Click **Connect ElevenLabs**. CostWire tries the key once. When it works, you see **ElevenLabs is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `ELEVENLABS_BILLING_KEY`. `ELEVENLABS_API_KEY`, the name from CostWire 0.1.0, still works. ElevenLabs' own libraries use that name for the key that makes audio, so a separate key is safer.

## What you will see

- **How much of your plan is used**, and when it starts again.
- **Credits per UTC day**, split by API key and then by product.
- **Credits you use on the website**, counted but not split, because they belong to no key.
- **The cost of extra usage as a note.** When you go over your plan, ElevenLabs gives one amount for the whole billing period and no days. CostWire tells you the amount but does not add it to your spend.
- **Money instead of credits**, if your workspace is billed by cost. It is in the currency of the workspace, without surcharges for extra usage. What you used before the workspace moved to that stays in credits. A few days around the move can stay empty, because ElevenLabs does not say on which day it was.

ElevenLabs does not say how late usage can show up. CostWire reads at least the last 35 days again each time.

If your key belongs to a member who is not an admin, compare the total with [Usage analytics](https://elevenlabs.io/app/developers/analytics/usage) once. ElevenLabs does not say whether such a key sees the whole workspace or only that member's usage.

## What it cannot see

| Missing | What to do |
|---|---|
| The price of your plan | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| A pay-as-you-go balance and what you paid for it. It pays once the credits of your plan are gone | Add each top-up as a [fixed cost](../accounting.md#fixed-costs) with **How often** set to **Once** |
| Workspaces with their data in the EU, India or Singapore. They have an address of their own | CostWire does not read them yet. [Add the bill from a file](../importing.md) |

If ElevenLabs bills several workspaces together (consolidated billing), connect only the billing workspace. Its figures include the others, so connecting both counts them twice.

## What this key can do

Anyone who has this key can see your plan, your usage and the name and email address of your account. **Every permission you add lets them do more.** A key without restrictions can make audio on your credits.

To cut a key off, delete it on the API keys page.

CostWire only reads. It sends these requests, all to `https://api.elevenlabs.io/v1`:

| Request | For |
|---|---|
| `GET /user` | Your workspace and plan. The answer has your name and email address, which CostWire does not keep |
| `POST /workspace/analytics/query/usage-by-product-over-time` | Credits per day, a hundred days at a time |
| `POST /workspace/analytics/usage` | Costs, only when your workspace is billed by cost |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. ElevenLabs says which workspace a key belongs to, so your history carries on.

The keys of your apps are different. An app that gets a new key shows up as a new line, and you choose its project again. Renaming a key changes nothing.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This key can read your plan, but not your usage per day | Add the permission named in the message |
| This key is missing a permission | Allow reading for User and for Workspace, including workspace analytics |
| ElevenLabs does not accept this key | It was deleted or has expired. Make a new one |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Get workspace usage](https://elevenlabs.io/docs/api-reference/analytics/workspace/usage) ·
[Get workspace cost usage](https://elevenlabs.io/docs/api-reference/analytics/workspace/cost-usage) ·
[Get user](https://elevenlabs.io/docs/api-reference/user/get) ·
[API keys](https://elevenlabs.io/docs/overview/administration/workspaces/api-keys) ·
[Usage analytics](https://elevenlabs.io/docs/overview/administration/usage-analytics) ·
[Pay as you go](https://elevenlabs.io/docs/overview/administration/pay-as-you-go) ·
[Consolidated billing](https://elevenlabs.io/docs/overview/administration/consolidated-billing) ·
[Errors](https://elevenlabs.io/docs/eleven-api/resources/errors).
Read on December 22, 2026.
