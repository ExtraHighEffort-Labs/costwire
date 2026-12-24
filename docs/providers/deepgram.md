# Deepgram

This page helps you connect Deepgram, so you see what each API key costs per day and how much credit is left. You need a key that may read billing.

| | |
|---|---|
| Shows | Spend per day, credit left and how long it lasts, credit purchases |
| Spend | Reported by Deepgram, in US dollars |
| Split by | API key, then product |
| Quantities | None. Deepgram's cost report has only amounts |
| History | Up to a year |
| Key | A key that may read billing |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

A key belongs to one Deepgram project. If you have several projects, make a key in each.

The website only makes keys that can do much more than read. First make one of those, then use it once to make a key that can only read.

1. In the [Deepgram Console](https://console.deepgram.com), choose your project, then **Settings → API Keys → Create a New API Key**.
2. Under **Permissions**, choose **Admin**. If you do not see it, open **Advanced**. A Member key may not read billing.
3. Copy the key. Deepgram shows it only once.
4. Open a terminal (Git Bash on Windows). Put your Admin key in this command and run it. The answer has your `project_id`.

   ```bash
   curl https://api.deepgram.com/v1/projects -H "Authorization: Token YOUR_ADMIN_KEY"
   ```

5. Put your Admin key and the project id in this command and run it. The answer has the new key, once, as `key`.

   ```bash
   curl -X POST https://api.deepgram.com/v1/projects/YOUR_PROJECT_ID/keys \
     -H "Authorization: Token YOUR_ADMIN_KEY" \
     -H "Content-Type: application/json" \
     -d '{"comment": "CostWire", "scopes": ["billing:read", "project:read", "keys:read"]}'
   ```

6. Copy the new key. Then delete the Admin key in the Console.

You can skip steps 4 to 6 and connect the Admin key itself. Read [what it can do](#what-this-key-can-do) first.

| Permission | What CostWire uses it for |
|---|---|
| `billing:read` | Daily cost, credit left and purchases |
| `project:read` | The name and id of your project |
| `keys:read` (optional) | The names of your API keys. Without it they show as ids |

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Deepgram**.
2. Paste the key in **API key**.
3. If you are on the Growth plan with a card on file, or have an overage agreement, open **More settings** and turn on **Deepgram bills what goes beyond the credit**. Otherwise CostWire raises an alarm when your credit runs out, although nothing stops.
4. Click **Connect Deepgram**. CostWire tries the key once. When it works, you see **Deepgram is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `DEEPGRAM_BILLING_KEY`, and `DEEPGRAM_OVERAGE=1` for the switch.

## What you will see

- **Spend per day**, split by API key and then by product.
- **Credit left**, how long it lasts, and your purchases.

Deepgram does not say in which time zone its days are, so they may not be UTC days. It also does not say how late costs arrive, so yesterday can still go up. CostWire reads at least the last five weeks again each time.

To tell your apps apart, give each app its own API key at Deepgram.

## What it cannot see

- **Which credit paid for what.** Free credit counts as spend when you use it.
- **When credit ends.** Growth credit is for a year, and start-up credit has a date too. Deepgram's own pages do not agree on the free $200: one says it does not expire, another that it ends a year after you signed up.
- **Which plan you are on.** On the Growth plan with a card on file, Deepgram bills what goes beyond your credit every week, at your rate plus 10%. Pay As You Go accounts reload by themselves unless you turned that off.
- **Names of deleted keys.** Their spend stays, under the id of the key.

## What this key can do

**An Admin key can run models on your credit, create API keys, delete the ones the same person made, and remove people from the project.** Connect one only if you accept that.

The narrower key can only read.

To cut a key off, delete it on the API Keys page in the Console.

CostWire only reads. It sends these requests, all to `https://api.deepgram.com/v1/projects`:

| Request | For |
|---|---|
| The list itself | The name and id of your project |
| `/{project}/billing/breakdown` | Cost per day, API key and product |
| `/{project}/keys` | Names of your API keys. The answer has the email address of whoever made each key, which CostWire does not keep |
| `/{project}/balances` and `/{project}/purchases` | Credit left and credit bought |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. Deepgram says which project a key belongs to, so your history carries on.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This key may not read billing | Use a key with the Admin role, or with `billing:read` |
| Deepgram did not accept this key | It may be deleted, expired or not copied in full. Make a new one |
| This key may not read that. An Admin key can. | A name or the credit is missing. Make a key with all three permissions above |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Get project billing breakdown](https://developers.deepgram.com/reference/manage/billing/breakdown/get) ·
[Get project balances](https://developers.deepgram.com/reference/manage/billing/list) ·
[List project purchases](https://developers.deepgram.com/reference/manage/billing/purchases/get) ·
[List project keys](https://developers.deepgram.com/reference/manage/keys/list) ·
[Roles and API scopes](https://developers.deepgram.com/guides/deep-dives/working-with-roles) ·
[Creating API keys](https://developers.deepgram.com/docs/create-additional-api-keys) ·
[Errors](https://developers.deepgram.com/docs/errors).
Read on December 22, 2026.
