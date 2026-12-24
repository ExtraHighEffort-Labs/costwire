# Stripe

This page helps you connect Stripe, so you see your income, refunds and Stripe's fees per day next to your costs. Stripe is about money that comes in, so it does not appear in your spend.

| | |
|---|---|
| Shows | Income, refunds and Stripe's fees per day |
| Spend | None. Stripe takes its fees out of what you earn, so they are shown next to your income |
| Split by | Nothing: everything is for the whole Stripe account |
| History | 400 days |
| Key | Secret key with one read-only permission |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

Do not use the key your app takes payments with. CostWire refuses keys that start with `sk_`, because they can do anything in your account.

1. Open [dashboard.stripe.com/apikeys](https://dashboard.stripe.com/apikeys) and click **Create secret key**.
2. When Stripe asks for permissions, choose custom permissions.
3. Set **Balance** to **Read** and leave everything else on **None**.
4. Give the key a name, create it and copy it. It starts with `rk_live_`, and Stripe shows it only once.

**Optional: also set Accounts to Read.** Stripe then says which account the key belongs to, and CostWire does not have to ask when you change the key. The key can then also see your business details, and those of your sellers if you use Stripe Connect. Stripe does not say which permission this needs. **Accounts** is the closest one in its list.

A key that starts with `rk_test_` works too, but it shows the test payments of a sandbox.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Stripe**.
2. Paste the key in **Secret key**.
3. Click **Connect Stripe**. CostWire tries the key once. When it works, you see **Stripe is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `STRIPE_READ_KEY`.

## What you will see

The figures are on the **Revenue** page, sorted into four kinds.

| Kind | What it is |
|---|---|
| Income | What customers paid, by card or in any other way. For a platform, also the fees it takes from its sellers |
| Refunds | Money that went back: refunds, disputes and bank debits that failed. A dispute you win and a refund that does not arrive are taken off again on the day the money is back. So refunds can be below zero for a while |
| Passed on | What you took for someone else: transfers to your sellers with Stripe Connect, and sales tax that Stripe hands over for you with Managed Payments |
| Fees | What Stripe kept, for payments, disputes and its other products, with the tax on it. If you sell through a platform, the fee it takes from a payment is in here too |

- **A payment counts on the day it was made** (UTC), not on the day Stripe makes the money available. The Stripe Dashboard uses the time zone of your account, so a payment around midnight can be on another day there.
- **Amounts are in the currency Stripe settles in.** If a customer pays euros and your balance is in dollars, you see dollars.
- **Some fees come later.** Certain accounts are charged for many payments at once, usually within 36 hours. Those fees count on the day Stripe takes them.
- **With Stripe Connect**, take a payment of $10.00 with a platform fee of $1.23. The payment is income, the $10.00 you send on is passed on, and the fee is income again. That leaves $1.23. If you pay sellers later, it comes off on that day.

A very busy shop is read day by day, the newest first. CostWire tells you which days are missing and gets them at the next readings. It saves totals per day, not single payments.

## What it cannot see

- **Which product or payment link earned the money.**
- **How much of your income is sales tax or VAT** that you have to hand over. Stripe splits it off only when it sells for you (Managed Payments).
- **Fees Stripe takes from a bank account or card** instead of your balance.
- **Fees paid with a Stripe fee credit.** They do not come out of your balance.

Money that only moves is left out: payouts to your bank, top-ups, reserves, currency conversions, loans and their repayment, money sent between your own companies, and what you pay with Stripe cards. If something else changed your balance, such as a reward for paying by card or a contribution to Stripe Climate, CostWire does not count it and tells you.

## What this key can do

**It can only read. It cannot move money, refund anyone or change anything.** Anyone who has it can see your balance and every payment, refund, fee and payout.

To cut it off, expire it on the API keys page.

CostWire sends these requests, all to `https://api.stripe.com/v1`:

| Request | For |
|---|---|
| `GET /balance_transactions` | Everything that went into and out of your Stripe balance |
| `GET /account` | The id and name of your account, when the key may see them |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. With the optional permission **Accounts**, your history carries on by itself. Without it, CostWire asks whether the new key is for the same account.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This key can do anything in your Stripe account | You pasted a key that starts with `sk_`. Make one with only **Balance: Read** |
| This is a publishable key | It starts with `pk_` and cannot read payments. Make a secret key |
| This key is for a whole Stripe organization | Make one for a single account |
| Stripe does not accept this key | It was expired, deleted or not copied in full. Make a new one |
| Stripe does not let this key read your payments | Set **Balance** to **Read**. If the key has an access policy, it has to allow this computer |
| This key is for a sandbox | It shows test payments, not real money |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[List balance transactions](https://docs.stripe.com/api/balance_transactions/list) ·
[The balance transaction](https://docs.stripe.com/api/balance_transactions/object) ·
[Reporting categories](https://docs.stripe.com/reports/reporting-categories) ·
[Balance transaction types](https://docs.stripe.com/reports/balance-transaction-types) ·
[Currencies](https://docs.stripe.com/currencies) ·
[API keys](https://docs.stripe.com/keys) ·
[Permissions of each request](https://docs.stripe.com/keys/permissions-reference) ·
[Standalone fees](https://docs.stripe.com/standalone-fees) ·
[Fee credits](https://docs.stripe.com/stripe-fee-credits) ·
[API description](https://github.com/stripe/openapi).
Read on December 22, 2026.
