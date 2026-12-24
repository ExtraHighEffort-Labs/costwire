# fal.ai

This page helps you connect fal.ai, so you see what each API key and model costs per day and how many credits are left. You need a key with three read-only permissions.

| | |
|---|---|
| Shows | Spend per day, credits left and how long they last |
| Spend | Reported by fal |
| Split by | API key, then model. Your own Serverless apps by app |
| Quantities | Seconds for Serverless apps, per type of machine. None for models, because one model can have several prices, and none for discounts |
| History | 400 days |
| Key | API key with three read-only permissions. It cannot run models |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

If you use a team, select it at the top right first. Only its Admins can create keys. A team and your personal account are connected separately.

1. Open [fal.ai/dashboard/keys](https://fal.ai/dashboard/keys), create a key and choose a custom list of permissions instead of a preset.
2. Select these three and nothing else.

   | Permission | What CostWire uses it for |
   |---|---|
   | `billing:usage:read` | What you used, what it cost and the credits that are left |
   | `auth:keys:read` | fal asks for it to split spend by API key |
   | `account:users:read` | fal asks for it in the same report, which can name a team member |

3. Copy the whole key. It has two parts with a colon in between.

The preset **BILLING** works too. It can also read your invoices, contracts and billing settings, and fal can change later what a preset includes.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **fal.ai**.
2. Paste the key in **API key**.
3. If fal bills you by invoice, open **More settings** and turn on **fal bills this account by invoice**. Credits can then be zero without anything stopping, so there is no alarm.
4. Click **Connect fal.ai**. CostWire tries the key once. When it works, you see **fal.ai is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `FAL_BILLING_KEY`, and `FAL_INVOICED=1` for the switch. The key your apps use (`FAL_KEY`) does not work here.

## What you will see

- **Spend per UTC day**, split by API key and then by model, with discounts as lines of their own.
- **Your Serverless apps**, listed by app and not by key. fal bills them by the second for the machine they run on.
- **What you run on the fal website**, under your user name, or for the whole account if fal does not give one.
- **Credits left** and how long they last.

fal calls these figures an estimate until they are on an invoice. CostWire reads at least the last 35 days again each time.

**Calls can stop before your credits reach zero.** fal locks an account when its credits fall below a threshold that its API does not give.

To tell your apps apart, give each app its own API key and name it after the app.

## What it cannot see

| Missing | What to do |
|---|---|
| Taxes | They are only on the invoice |
| Dedicated GPU instances (fal Compute) | Add what you paid as a [fixed cost](../accounting.md#fixed-costs) |
| Which credits paid for a call. fal has one balance for bought and free credits | Free credits count as spend |
| When credits expire: 365 days after you buy them, free ones often sooner | Look at [fal's billing page](https://fal.ai/dashboard/billing) |

**Do not add a fal Agent credit plan as a fixed cost.** What you use from its monthly credits already counts as spend here.

## What this key can do

**Made this way, it can only read.** It cannot run models, spend credits or change anything. Anyone who has it can see what you spend, your credits, the names of your API keys and who is in your team.

To cut it off, revoke it on the keys page. When you create the key, you can also choose a period after which it expires by itself.

CostWire sends these requests, all to `https://api.fal.ai/v1`:

| Request | For |
|---|---|
| `GET /models/usage` | Spend per day, key and model |
| `GET /serverless/usage` | Spend per day, app and machine |
| `GET /account/billing` | Your account name and the credits that are left |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. fal gives the name of the account with every key, so your history carries on. fal does not say whether that name can change. If yours does, CostWire treats it as another account.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is only half of a fal key | Copy both parts, with the colon in between |
| fal.ai does not show your spend to this key | Make a key with the three permissions above |
| fal.ai does not accept this key | It expired, was deleted or was not copied in full. Make a new one |
| fal.ai has locked this account | Your credits probably ran out. The key is fine. Add credits at fal |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Model usage](https://fal.ai/docs/platform-apis/v1/models/usage) ·
[Serverless usage](https://fal.ai/docs/platform-apis/v1/serverless/usage) ·
[Account billing](https://fal.ai/docs/platform-apis/v1/account/billing) ·
[Billing reports](https://fal.ai/docs/platform-apis/v1/account/focus) ·
[Keys and permissions](https://fal.ai/docs/documentation/model-apis/authentication/key-based) ·
[FAQ](https://fal.ai/docs/documentation/model-apis/faq).
Read on December 22, 2026.
