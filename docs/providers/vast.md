# Vast.ai

This page helps you connect Vast.ai, so you see what every rented machine costs per day, how much credit is left and what is running. You need a key with read permissions.

| | |
|---|---|
| Shows | Spend per day, credit and how long it lasts, running and stopped instances |
| Spend | Reported by Vast.ai, in US dollars |
| Split by | Instance, volume or serverless endpoint, then GPU, storage, download and upload |
| Quantities | Hours for the GPU of an instance, when Vast.ai names them for that day and rounding is at most half a percent of the amount. None for serverless endpoints, whose workers have different prices, for rentals divided by time, or for the rest |
| History | 92 days |
| Key | API key with one to three read permissions |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

1. Open [cloud.vast.ai/manage-keys](https://cloud.vast.ai/manage-keys/), click **+New** in the **API Keys** section and give the key a name.
2. A new key may do everything unless you change it. Set these to **Read** and everything else to **No Access**.

   | On the website | Permission | What CostWire uses it for |
   |---|---|---|
   | Billing/Earning | `billing_read` | What every instance and volume cost, and your top-ups |
   | User (optional) | `user_read` | Your credit, and which account the key belongs to |
   | Instances (optional) | `instance_read` | Which instances run right now and what they cost per hour |

   The two optional ones open more than CostWire uses. Read [what this key can do](#what-this-key-can-do) before you turn them on.
3. Click **Create** and copy the key. Vast.ai shows it only once.

**If the website offers no choice of permissions**, Vast.ai's command-line tool can make the same key. Save this as `perms.json`:

```json
{ "api": { "billing_read": {}, "user_read": {}, "instance_read": {} } }
```

Then run `vastai create api-key --name CostWire --permission_file perms.json`.

**For a Vast.ai team**, switch to the team on the website first and create the key there. A team has its own credit and is connected as an account of its own.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Vast.ai**.
2. Paste the key in **API key**.
3. Click **Connect Vast.ai**. CostWire tries the key once. When it works, you see **Vast.ai is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `VAST_BILLING_KEY`. `VAST_API_KEY`, the name from CostWire 0.1.0, still works. Vast.ai's own tools use that name for a key that can rent machines on your credit, so a separate key is safer.

## What you will see

- **Spend per UTC day**, split by instance, volume or serverless endpoint, then by GPU, storage, download and upload.
- **Your credit** and how long it lasts. A negative amount is what you owe.
- **Instances that cost money right now**, with their price per hour. A stopped instance still costs money for its storage until you destroy it.
- **Your top-ups.**

**When your credit is used up, Vast.ai stops your instances.** It then charges your saved card. Without a card it deletes the instances and their data.

To tell your apps apart, put the name of the app in the label of the instance. Vast.ai gives every rental a new number, so renting again starts a new line.

The first reading can take two minutes, because Vast.ai allows about one request a second. What does not fit follows at the next readings. Yesterday can still change.

## What it cannot see

- **Names of serverless endpoints.** They show by number, because a key that can read their names can also delete them.
- **The upfront payment for a reserved instance.** CostWire counts what the instance costs from day to day, not the money you lock in. The instance is paid from that money, so your credit lasts longer than CostWire says. If you end it early, the fee may be missing.
- **Refunds, transfers to other accounts, and what you earn as a host.**
- **Very small amounts.** Vast.ai rounds to a tenth of a cent. Each instance or volume can be off by up to $0.0005 a day, and one that costs less than that may not show.

## What this key can do

**With these permissions it cannot rent machines or spend credit, but it can read more than your bill.** Anyone who has it can read your charges and top-ups. They can also read:

| With | What they can read |
|---|---|
| `user_read` | Your email address, your SSH keys, and the names of the environment variables saved in your account, perhaps with their values. Vast.ai's documentation contradicts itself on whether the answer also has an API key of your account. CostWire drops it |
| `instance_read` | The logs and environment variables of your instances, which often hold other keys, and the tokens to log in to them |

Do not use a key with full access. That kind can rent machines on your credit.

To cut a key off, delete it on the Keys page. It stops working at once.

CostWire only reads. It sends these requests, all to `https://console.vast.ai/api`:

| Request | For |
|---|---|
| `GET /v0/charges` | What every instance and volume cost. A rental of more than a day takes one more request per day |
| `GET /v0/users/current` | Your credit and the id of your account. CostWire keeps nothing else from the answer |
| `GET /v1/invoices` | Your newest top-ups, up to a hundred |
| `GET /v1/instances` | The label, state, price and discount of your instances |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. With `user_read`, Vast.ai says which account a key belongs to, and your history carries on. Without it, CostWire asks whether it is the same account.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| Your Vast.ai account uses two-factor login | The key is fine, and a new one does not help. Vast.ai may refuse every key until a code was entered |
| Vast.ai does not know this key | It was deleted or reset. Make a new one |
| Vast.ai refused | The key is wrong, or `billing_read` is missing |
| This key has no user_read permission | Spend arrives, but not your credit. Set User to **Read** if you want it |
| What Vast.ai reports for single days does not add up to its total | CostWire uses the total and divides longer rentals by time |
| You have more … than CostWire reads in one go | One day or period has more than 10,000 charges, so some are missing |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Show charges](https://docs.vast.ai/api-reference/billing/show-charges) ·
[Show invoices](https://docs.vast.ai/api-reference/billing/show-invoices) ·
[Show user](https://docs.vast.ai/api-reference/accounts/show-user) ·
[Show subaccounts](https://docs.vast.ai/api-reference/accounts/show-subaccounts) ·
[Show instances](https://docs.vast.ai/api-reference/instances/show-instances) ·
[Instance states](https://docs.vast.ai/cli/reference/show-instances-v1) ·
[Permissions](https://docs.vast.ai/api-reference/permissions) ·
[Rate limits and errors](https://docs.vast.ai/api-reference/rate-limits-and-errors) ·
[Manage API keys](https://docs.vast.ai/guides/reference/api-keys) ·
[Billing](https://docs.vast.ai/guides/reference/billing) ·
[Reserved instances](https://docs.vast.ai/guides/instances/choosing/reserved-instances) ·
[Two-factor login](https://docs.vast.ai/cli/two-factor-authentication) ·
[Permissions of a key](https://docs.vast.ai/cli/permissions) ·
[Teams](https://docs.vast.ai/guides/teams/teams-overview) ·
[Vast.ai's own command-line tool](https://github.com/vast-ai/vast-cli).
Read on December 22, 2026.
