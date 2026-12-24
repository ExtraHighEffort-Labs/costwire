# Google Cloud

This page helps you see what Google Cloud costs per day and project, the Gemini API and Vertex AI included. Google has no way to ask for your costs directly. It can copy every charge to a table in BigQuery, its database service, and CostWire reads that table.

Setting this up takes several steps in Google Cloud, and Google needs a few hours before the first costs appear.

| | |
|---|---|
| Shows | Spend, discounts, credits, taxes and corrections per day |
| Spend | Reported by Google in its billing export, in your billing currency |
| Split by | Project, then service. The Gemini API and Vertex AI also by model |
| Quantities | For the Gemini API and Vertex AI, in Google's units, while the export is at most half as large as a sync may read (5 GB unless you change that). None for other services, credits and taxes, and when two products have the same name |
| History | From the start of the month before you turn on the export |
| Key | Service account key with two BigQuery roles |
| Reading costs | Free for most accounts |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Turn on the export

You need the role Billing Account Costs Manager or Billing Account Administrator, and BigQuery User on the project with the dataset.

1. In [BigQuery](https://console.cloud.google.com/bigquery), create a dataset (a folder for tables). Choose the location **US** or **EU** (multi-region) and leave **Enable table expiration** off.
2. Open [Billing export](https://console.cloud.google.com/billing/export). On the **BigQuery export** tab, choose **Enable standard usage cost export**, then your project and the dataset.
3. Wait for a table called `gcp_billing_export_v1_…`. The first rows take a few hours, all of them up to five days.

In a US or EU dataset, Google adds this month and the one before. In other locations the export starts on the day you turn it on.

## Make the key

A service account is a login for a program instead of a person.

1. In the project with the dataset, create a [service account](https://console.cloud.google.com/iam-admin/serviceaccounts).
2. Give it the role **BigQuery Job User** on that project and nothing else. It lets CostWire run a query.
3. In BigQuery, open the export table and choose **Share → Manage permissions**. Add the service account with the role **BigQuery Data Viewer**. It can then read this one table.
4. On the service account, choose **Keys → Add key → Create new key → JSON**. Google downloads a file.

**If Google does not let you create the key:** organizations created on or after May 3, 2024 do not allow such keys at first. An administrator can make an exception for the project (`iam.disableServiceAccountKeyCreation`).

**For the smallest possible key**, use a custom role with only the permission `bigquery.jobs.create` in place of BigQuery Job User, which can also create Dataform folders and list your project.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **Google Cloud**.
2. Open the JSON file, copy all of it, from `{` to `}`, and paste it in **Service account key (JSON)**.
3. Enter the name of the table in **Billing export table**, written like `my-project.billing.gcp_billing_export_v1_010101_F0FFF0_61C528` (project, dataset, table).
4. Click **Connect Google Cloud**. CostWire tries the key once. When it works, you see **Google Cloud is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `GOOGLE_BILLING_KEY` and `GOOGLE_BILLING_TABLE`. In a `.env` file, put the content of the key file on one line, between single quotes.

## What you will see

- **Spend per day**, split by project and then by service. Lines of the Gemini API and Vertex AI carry Google's name for what was bought, which names the model.
- **Discounts** as lines of their own. These keep coming, like the free tier or committed use.
- **Credits** as lines of their own. These run out, like a free trial or a grant. The full price stays visible, so you see what an app costs once a credit is gone.
- **Tax, corrections and rounding** apart. Tax and adjustments arrive when Google issues the invoice, after the month ends, so this month has none yet.

Days run from midnight to midnight Pacific time, as on Google's own reports. Costs usually arrive within a day, but Google does not promise it. Days after the newest row are unknown, not zero. CostWire reads at least the last 65 days again each time.

A month can differ from its invoice. Google puts late usage and corrections on the next invoice, and CostWire counts them on the day of use.

To tell your apps apart, give each app its own Google Cloud project.

### What reading costs

BigQuery charges for the data a query reads. The first 1 TiB each month is free, then it is about $6.25 per TiB. A reading of a small account takes well under 1 GB.

CostWire allows 10 GB (about 6 cents) for one reading. If a query would read more, BigQuery refuses it and charges nothing. To change the limit, open **More settings** in the connect form, or **⋯ → Edit…** on the account page, and fill in **Most a sync may read, in GB**. The variable is `GOOGLE_BILLING_MAX_GB`.

CostWire takes up to 200,000 lines from one query, the newest days first. If your export has more, the next readings get the older days.

## What it cannot see

- **Costs from before the export**, except the month before in a US or EU dataset.
- **Days when the export was turned off.** Google does not add them later, and nothing in the table says so. They look free.
- **Gemini costs per API key.** They are split by project and model only.
- **Prepaid Gemini credit.** What you use from it shows as normal spend. Google AI Studio has a [Spend page](https://aistudio.google.com/spend) with limits per project, which no program can read.
- **Corrections to use older than about three months.**

The detailed export works too, with a table called `gcp_billing_export_resource_v1_…`. It has the same costs in more rows. The newer FOCUS export has another layout and does not work.

## What this key can do

**Anyone who has it can read your billing export and run BigQuery queries that your project pays for.** With these two roles it cannot see your other data or touch your apps.

To limit the damage, set the quota **Query usage per day per user** on the [Quotas page](https://console.cloud.google.com/iam-admin/quotas). To cut the key off, delete it under **Keys** on the service account.

CostWire only reads, from two addresses:

| Address | For |
|---|---|
| `https://oauth2.googleapis.com/token` | A pass that lasts an hour. Your private key signs the request and is never sent |
| `https://bigquery.googleapis.com` | The details of the table, the query and its result |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. The name of the table contains the ID of your billing account, so your history carries on. The table of another billing account starts as an account of its own.

## If something goes wrong

| What CostWire says | What to do |
|---|---|
| This is not the key file of a service account | Paste the whole JSON file. A Gemini API key does not work |
| The table must be written like … | Enter project, dataset and table with dots in between, as BigQuery shows it |
| There is no such table | Check its name, and that the export has written its first rows |
| The export has no rows yet | Wait a few hours |
| The export has no newer rows | A new export can need five days to catch up. Otherwise, check that it is still turned on |
| The service account may not run queries | Give it BigQuery Job User on the project |
| The service account may not read the export table | Give it BigQuery Data Viewer on that table |
| The export is larger than a sync may read | Nothing was charged. Raise the limit, see [What reading costs](#what-reading-costs) |
| Google no longer accepts this key | It was deleted or disabled. Make a new one |
| Google refused the sign-in because the clock on this computer is wrong | Set the clock right |

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[Set up the export](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-setup) ·
[Columns of the table](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-tables/standard-usage) ·
[Google's example queries](https://docs.cloud.google.com/billing/docs/how-to/bq-examples) ·
[Cloud Billing reports](https://docs.cloud.google.com/billing/docs/how-to/reports) ·
[BigQuery prices](https://cloud.google.com/bigquery/pricing) ·
[Query limits](https://docs.cloud.google.com/bigquery/docs/custom-quotas) ·
[Access to one table](https://docs.cloud.google.com/bigquery/docs/control-access-to-resources-iam) ·
[Service account keys](https://docs.cloud.google.com/iam/docs/keys-create-delete) ·
[Sign-in with a service account](https://developers.google.com/identity/protocols/oauth2/service-account) ·
[Gemini API billing](https://aistudio.google.com/docs/billing).
Read on December 22, 2026.
