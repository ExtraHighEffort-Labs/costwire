# MiniMax

This page helps you connect MiniMax. What you see depends on the kind of key you have, so choose the key first.

| | |
|---|---|
| Shows | Balance and spend, or how much of an M Plan is used |
| Spend | Reported per day with an Admin key. Estimated from balance changes with an API key |
| Split by | API key, then model (Admin key only) |
| Quantities | None. One line can hold several fees with different prices |
| History | About ten months with an Admin key. Otherwise it starts with your first reading |
| Key | One of three kinds: Admin key, API key or M Plan key |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

| Your key | What you see | Where you get it |
|---|---|---|
| **Admin key** | Daily costs per API key and model, and the balance | In an invite-only beta. Ask [MiniMax sales](https://platform.minimax.io/contact-sales) to open the Admin API for your workspace. In a team, an Owner or Admin creates the key |
| **API key** (`sk-api-…`) | The balance. Spend is estimated from how it moves | [platform.minimax.io](https://platform.minimax.io/user-center/basic-information/interface-key), or on the mainland China platform [platform.minimax.cn](https://platform.minimax.cn/user-center/basic-information/interface-key) |
| **M Plan key** (`sk-cp-…`) | How much of the 5-hour and weekly limits is used. No spend | [Plan Details](https://platform.minimax.io/console/plan) |

1. Choose the kind. An Admin key shows the most. Without one, use an API key if you pay as you go, or the M Plan key if you only use an M Plan.
2. Create it, or copy it if it is there already.

If you pay as you go and also have an M Plan, connect MiniMax twice, once with each key.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **MiniMax**.
2. Paste the key in **Key**.
3. If your account is on the mainland China platform, open **More settings** and choose **Mainland China (platform.minimax.cn)** under **Platform**.
4. Click **Connect MiniMax**. CostWire tries the key once. When it works, you see **MiniMax is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `MINIMAX_API_KEY` (for any of the three), and `MINIMAX_REGION=cn` for mainland China.

## What you will see

**With an Admin key**

- **Spend per day**, split by API key and then by model. The list price, the discount and the vouchers used are separate lines. Together they are what you paid.
- **Your balance** and how long it lasts.

Costs arrive a day late, so today is never included. Days are UTC days on the global platform and China time (UTC+8) on the mainland China one. MiniMax allows five cost requests a minute, so the first reading can take a minute or two. What does not fit follows at the next readings.

**With an API key**

- **Your balance**, and spend worked out from each drop. [More about this](../accounting.md#spend-from-a-falling-balance). Cash and vouchers are compared separately, so a top-up does not hide what you used from a voucher.
- **Spend that is missing after a top-up.** When you add money between two readings, or MiniMax's Autobilling does, the spend in between is unknown. Under **Money added** on the account page, click **Add one** and enter the top-up. The exact figure then comes back.

Very small spend shows up late, because MiniMax gives the balance in whole cents.

**With an M Plan key**

- **How much of the 5-hour limit and the weekly limit is used**, in percent.

## What it cannot see

| Missing | What to do |
|---|---|
| With an API key: days before your first reading | They are unknown, not zero. [Add them from a file](../importing.md) if you have one |
| With an Admin key: plan usage, resource packs, manual corrections, and refunds that are not for usage | Check them at MiniMax |
| The price of an M Plan | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| **Credits** you buy on top of an M Plan. MiniMax uses them once a limit is reached, unless you turned that off | Enter what you paid as a [fixed cost](../accounting.md#fixed-costs) with **How often** set to **Once**. MiniMax lists them on its Plan Usage page |
| Vouchers that work only for some things | MiniMax leaves them out of the balance |

The balance is your cash and general vouchers, less what you owe. CostWire does not count an overdraft limit.

## What this key can do

MiniMax has no read-only keys.

- **API key:** anyone who has it can run models and spend your balance.
- **Admin key:** it cannot run models, but it can create API keys that do, and disable or delete yours.
- **M Plan key:** it can use up your plan and any Credits you bought.

To cut a key off, delete it on the page where you made it.

CostWire only reads. It sends its requests to `https://api.minimax.io`, or to `https://api.minimax.cn` for mainland China:

| Key | Requests |
|---|---|
| Admin key | `GET /v1/admin/balance` and `GET /v1/admin/billing/costs` |
| API key | `GET /account/query_balance`. MiniMax does not document it. Its own [command-line tool](https://github.com/MiniMax-AI/cli) uses it |
| M Plan key | `GET /backend/account/token_plan/remains_percent` |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. An Admin key says which workspace it belongs to, so your history carries on. The other kinds do not say it, so CostWire asks whether it is the same account.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| MiniMax does not accept this key | Check that you copied all of it. If it is from the mainland China platform, choose that platform |
| This is not an Admin key | The key starts with neither `sk-api-` nor `sk-cp-`, so CostWire took it for an Admin key. Copy it again, or use one of the other kinds |
| MiniMax says there is no active M Plan for this key | Check your plan at MiniMax |
| This is an API key, so spend is estimated from the balance | It works. For daily costs you need an Admin key |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Admin API overview](https://platform.minimax.io/docs/api-reference/admin/overview) ·
[Pay-as-you-go costs](https://platform.minimax.io/docs/api-reference/admin/billing/costs) ·
[Account balance](https://platform.minimax.io/docs/api-reference/admin/account/balance) ·
[Plan usage](https://platform.minimax.io/docs/m-plan/usage-rules) ·
[Plan questions](https://platform.minimax.io/docs/m-plan/faq) ·
[Admin API overview, mainland China](https://platform.minimax.cn/docs/api-reference/admin/overview) ·
[MiniMax CLI](https://github.com/MiniMax-AI/cli).
Read on December 22, 2026.
