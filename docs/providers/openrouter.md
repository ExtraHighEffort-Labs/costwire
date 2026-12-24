# OpenRouter

This page helps you connect OpenRouter, so you see what each API key spends per day and model, and how much credit is left. You need a management key, which can be made read-only.

| | |
|---|---|
| Shows | Spend per day, credit balance and how long it lasts |
| Spend | Reported by OpenRouter, in US dollars |
| Split by | API key, then model |
| Quantities | None. One amount can be for several kinds of tokens, web search and BYOK fees |
| History | One year |
| Key | Management key with three read-only permissions |
| Tested | With a live account, and with made-up answers in the documented format |

## Make the key

OpenRouter's Free plan has no management keys. In an organization, an Organization Admin has to do this.

1. Open [openrouter.ai/settings/management-keys](https://openrouter.ai/settings/management-keys) and click **New key**.
2. Under **Access level**, choose **Custom**.
3. Set these to **Read Only** and leave the rest on **None**.

   | Permission | What CostWire uses it for |
   |---|---|
   | Analytics | Daily spend per key and model |
   | API keys | OpenRouter requires it to split spend by key |
   | Billing (optional) | Your credit balance, and which account the key belongs to |

4. Create the key and copy it. OpenRouter shows it only once.

A key that belongs to one workspace is refused. It sees only the spend of that workspace, which would look like the spend of the whole account.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **OpenRouter**.
2. Paste the key in **Management key**.
3. Click **Connect OpenRouter**. CostWire tries the key once. When it works, you see **OpenRouter is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `OPENROUTER_MANAGEMENT_KEY`.

## What you will see

- **Spend per UTC day**, split by API key and then by model.
- **Chatroom**: what you spent chatting on the OpenRouter website, without a key.
- **Your balance**: credits bought minus credits used. If you have a grant, what is left of it is included and shown apart. Some grants expire or work only with certain models.
- **Your own provider keys (BYOK)**: what they spend is shown as a note and not added to your total, because that provider sends you its own bill. The fee OpenRouter takes for these requests is part of your spend.

Batch jobs can show up days after you sent them. CostWire reads at least the last seven days again each time.

A very large account may not fit in one reading. The newest days come first, and older ones follow at the next readings.

To tell your apps apart, give each API key a name of its own, such as the name of the app. OpenRouter reports spend by key name. Keys with the same name show as one. A key you rename starts a new line, and you choose its project again.

## What it cannot see

- **The fee for buying credits.** It is in no report, so your real cost is a little higher.
- **Which spend a grant paid for.** All of it counts as spend.

## What this key can do

**Made this way, it can only read.** It cannot run models, spend credits or change anything. Anyone who has it can see your spend, your balance and the names of your keys.

Do not use a **Read/write** management key. That kind can create API keys that spend your balance.

To cut a key off, delete it on the management keys page.

CostWire sends these requests, all to `https://openrouter.ai/api/v1`:

| Request | For |
|---|---|
| `POST /analytics/query` | Spend per day, key and model. It only reads. The first reading asks for the past year a month at a time |
| `GET /credits` | Credits bought and used |
| `GET /key` | The id of your account |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. OpenRouter says which account a key belongs to, so your history carries on. This needs the Billing permission.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is a normal OpenRouter key | Make a management key |
| This key belongs to one workspace | Make a key for the organization or your personal account |
| This key is missing a permission | Set Analytics and API keys to **Read Only** |
| This key has no Billing permission | Spend arrives, but no balance. Set Billing to **Read Only** to see it |
| This key has expired | Make a new one |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Query analytics data](https://openrouter.ai/docs/api/api-reference/analytics/query-analytics-data) ·
[Get remaining credits](https://openrouter.ai/docs/api/api-reference/credits/get-remaining-credits) ·
[Get current API key](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key) ·
[Fine-grained management keys](https://openrouter.ai/docs/guides/overview/auth/fine-grained-management-keys) ·
[Bring your own key](https://openrouter.ai/docs/guides/overview/auth/byok) ·
[OpenRouter's analytics skills](https://github.com/OpenRouterTeam/skills).
Read on December 22, 2026.
