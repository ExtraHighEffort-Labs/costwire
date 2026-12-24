# DeepSeek

This page helps you connect DeepSeek, so you see how much of your balance is left and about how much you spend per day. A normal API key is enough.

| | |
|---|---|
| Shows | Balance, how long it lasts, estimated daily spend |
| Spend | Estimated from balance changes |
| Split by | Nothing: DeepSeek reports one balance per account |
| History | Starts with your first reading |
| Key | Any API key |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

DeepSeek has no read-only keys. A spending limit keeps the damage small if the key leaks, so make the key in a project of its own.

1. Open [platform.deepseek.com/projects](https://platform.deepseek.com/projects), create a project and give it a monthly spending limit.
2. Open [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) and create an API key in that project.
3. Copy the key.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **DeepSeek**.
2. Paste the key in **API key**.
3. Click **Connect DeepSeek**. CostWire tries the key once. When it works, you see **DeepSeek is connected**, and CostWire reads your balance.

To connect without the form, set this in the [environment](../configuration.md#keys): `DEEPSEEK_API_KEY`.

## What you will see

You see your balance at once. Spend starts with the second reading, because DeepSeek does not report what you used. CostWire compares the balance with the one before and counts a drop as spend. [More about this](../accounting.md#spend-from-a-falling-balance).

DeepSeek reports paid and granted (free) money separately, and CostWire compares each on its own. A top-up does not hide what you used from a grant. Spend from a grant counts as covered by credit.

**Tell CostWire about these, or your spend will be wrong:**

| What happened | What CostWire shows until you enter it |
|---|---|
| You added money between two readings | The day is marked as incomplete, with the part CostWire is sure of |
| A grant expired | It looks like spend |
| DeepSeek paid back your balance | It looks like spend |

1. Open the page of the account.
2. Under **Money added**, click **Add one**.
3. Under **What happened**, choose **I added money**, **Credit expired** or **Money was paid back to me**.
4. Enter the amount and the day, and click **Add**. CostWire works out the spend again.

## What it cannot see

- **Days before your first reading.** They are unknown, not zero.
- **What the money was spent on.** DeepSeek gives no split by model, key or project.

## What this key can do

**This is a normal key. Anyone who has it can run models and spend your balance**, up to the spending limit of the project. To cut it off, delete it on the API keys page.

CostWire sends one request: `GET https://api.deepseek.com/user/balance`.

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. DeepSeek does not say which account a key belongs to, so CostWire asks whether it is the same account. Until you answer, the two histories stay apart.

## If something goes wrong

| What you see | What to do |
|---|---|
| HTTP 401 | DeepSeek did not accept the key. Check that you copied all of it, or make a new one |
| No spend yet | Wait for the second reading, or click **Read now** on the account page |
| "No rise in the balance fits this" next to a top-up | Check the day and the amount. If both are right, click **Count it anyway** |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Get user balance](https://api-docs.deepseek.com/api/get-user-balance/) ·
[Pricing and deduction rules](https://api-docs.deepseek.com/quick_start/pricing/) ·
[Questions about billing](https://static.deepseek.com/faq/index.html?lang=en).
Read on December 22, 2026.
