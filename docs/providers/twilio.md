# Twilio

This page helps you connect Twilio, so you see what messages, calls and phone numbers cost per day. A restricted API key is enough. You need the Auth Token only to see your balance, or every subaccount by name.

| | |
|---|---|
| Shows | Daily charges. With the Auth Token also the balance |
| Spend | Reported by Twilio |
| Split by | Subaccount, then messages, carrier fees, calls, recordings, phone numbers and the rest |
| Quantities | Recorded minutes, on days without paid transcriptions. None for messages and calls, because kinds with different prices share a line. None for the rest |
| History | 400 days |
| Key | A restricted API key that can only read usage, or the Auth Token |
| Tested | With a live account, and with made-up answers in the documented format |

## Make the key

1. Open [API keys & auth tokens](https://1console.twilio.com/go?to=/account/__account__/settings/us1/api-keys/list) in the Twilio Console. In its menu, the page is under **Builder tools → API Key & creds**, or under **Settings → Account settings**.
2. Choose the United States region and click **Create API key**.
3. Choose **Restricted**. Under **Permissions**, turn on `/twilio/billing/usage/read` and nothing else.
4. Click **Next** and copy the SID and the secret. Twilio shows the secret only once.
5. Copy the Account SID of the same account too. It starts with `AC`.

If you want the Auth Token instead, copy the primary one of your main account from the same page, in the United States region. Read [what it can do](#what-this-key-can-do) first.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Twilio**.
2. Leave **Restricted API key** selected. (For the Auth Token, choose **Auth Token**.)
3. Fill in **Account SID**, **API key SID** (starts with `SK`) and **API key secret**. For the Auth Token, fill in **Account SID** and **Auth Token**.
4. If you use the Auth Token and Twilio bills you by invoice, open **More settings** and turn on **Twilio bills this account by invoice**. An empty balance is then no alarm.
5. Click **Connect Twilio**. CostWire tries the key once. When it works, you see **Twilio is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY` and `TWILIO_API_SECRET`. For the Auth Token, which CostWire 0.1.0 used, set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`, and `TWILIO_INVOICED=1` for the switch. When both kinds are set, the restricted key is used.

### If you have subaccounts

A key of the main account shows the whole bill, because Twilio's total includes the subaccounts. But it cannot open them, so their cost is one line: **Subaccounts, not split**. There are two ways to split it.

**One key per subaccount (safer)**

1. Create a restricted key in each subaccount.
2. Connect each one in CostWire as an account of its own.
3. Open the page of the main account, choose **⋯ → Edit…** and turn on **Leave out subaccounts**. Otherwise their cost counts twice. The variable is `TWILIO_MAIN_ONLY=1`.

The next reading of the main account gets all 400 days again, so older days lose that cost too.

**The Auth Token**

Connect your main account with the Auth Token. One connection then shows every subaccount by name, and your balance.

Twilio charges the storage of recordings to the main account, for all subaccounts together.

## What you will see

- **Charges per UTC day**, grouped into messages, carrier fees, call minutes, recordings, phone numbers, short codes, plans and a few more. A call counts on the day it started. Amounts are in the currency Twilio bills you in.
- **Other Twilio charges**: the rest of Twilio's total for the day, so a day always adds up. Verify, Lookup, WhatsApp and Studio are in here. The texts that Verify sends count as messages.
- **Monthly charges on one day.** Twilio charges a phone number or a short code for the whole month at once, and storage of recordings at the end of the month. The forecast expects each of them again a month later, even one that comes only once a quarter or a year.
- **Your balance**, with the Auth Token.

Twilio does not say how late a charge can arrive. CostWire reads at least the last 35 days again each time.

If Twilio does not answer for one subaccount, or there is no time for all of them, their cost is part of **Subaccounts, not split**. The total of the day is still right. Twilio deletes a closed subaccount after 30 days. What it cost before stays under its name.

## What it cannot see

| Missing | What to do |
|---|---|
| Which phone number, service or API key caused a charge | Use a subaccount per app |
| Tax. Where Twilio has to collect it, it adds it in the first days of the next month | The invoice has the final amounts |
| Twilio SendGrid. It has a plan and an invoice of its own | Add it as a [fixed cost](../accounting.md#fixed-costs) |
| That a free trial was free. Twilio can show a price for what you used, although you were never charged | Your first invoice shows what you really paid |

## What this key can do

**The restricted key opens usage records and nothing else.** Anyone who has it can see what Twilio charges you. They cannot send a message, make a call, buy a number or read your messages. To cut it off, delete it on the API keys page.

**The Auth Token is the opposite. Anyone who has it controls your whole account and every subaccount, and can spend your money.** Use it only if you need it.

CostWire only reads. It sends these requests, all to `https://api.twilio.com/2010-04-01`:

| Request | For |
|---|---|
| `GET /Accounts/{sid}/Usage/Records`, and its `Daily` and `Today` versions | Your charges |
| `GET /Accounts` (Auth Token only) | Names of your subaccounts. The answer has their Auth Tokens too, which CostWire does not keep |
| `GET /Accounts/{sid}/Balance` (Auth Token only) | Your balance |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. The Account SID says which account a key belongs to, so your history carries on. Another Account SID starts as an account of its own.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is the SID of an API key | The Account SID starts with `AC`. The API key SID starts with `SK` |
| This is an Account SID | You put it in **API key SID**. That one starts with `SK` |
| Twilio does not accept this key for this account | The key has to be made in the same account as the Account SID, in the United States region. An Auth Token has to be the primary one. Neither works after it was deleted or replaced, or when the account is suspended |
| Twilio does not let this key read usage | Turn on `/twilio/billing/usage/read`, and check that the key was made in the same account |
| This key shows what your subaccounts cost together, but not each one | See [If you have subaccounts](#if-you-have-subaccounts) |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Usage records](https://www.twilio.com/docs/usage/api/usage-record) ·
[Restricted API keys](https://www.twilio.com/docs/iam/api-keys/restricted-api-keys) ·
[API keys in the Console](https://www.twilio.com/docs/iam/api-keys/keys-in-console) ·
[Subaccounts](https://www.twilio.com/docs/iam/api/subaccounts) ·
[Call logs and usage records](https://www.twilio.com/docs/voice/resolve-call-log-usage-discrepancies) ·
[Usage API guide](https://www.twilio.com/docs/usage/billing/usage-api-guide) ·
[API description, for the balance](https://github.com/twilio/twilio-oai).
Read on December 22, 2026.
