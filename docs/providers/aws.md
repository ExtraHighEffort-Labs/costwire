# AWS

This page helps you connect AWS, so you see what each account and service costs per day. You need the access key of a user that may only read costs. **AWS charges about $0.60 a month for reading them.**

| | |
|---|---|
| Shows | Spend, fees, taxes, credits and refunds per day |
| Spend | Reported by AWS Cost Explorer, in US dollars |
| Split by | Account or cost allocation tag, then service |
| Quantities | None. For a whole service, AWS adds up hours, GB and requests in one number |
| History | Up to 13 months |
| Key | Access key of an IAM user with one permission |
| Reading costs | $0.01 per request, about $0.60 a month |
| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |

## Make the key

If you have an AWS organization, do this in the management account. Only that one sees the costs of all accounts.

1. Open Cost Explorer once in the [Billing and Cost Management console](https://console.aws.amazon.com/costmanagement/). The first time, AWS needs about a day to prepare this month and a few more for older ones. Wait for that, or months may be missing.
2. In [IAM](https://console.aws.amazon.com/iam/), choose **Users → Create user**. Call it `costwire` and leave access to the console off.
3. Open the user, choose **Add permissions → Create inline policy → JSON**, and paste this:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{ "Effect": "Allow", "Action": "ce:GetCostAndUsage", "Resource": "*" }]
   }
   ```

4. On the **Security credentials** tab, choose **Create access key → Other**.
5. Copy both values. AWS shows the secret access key only once.

Never use a key of the root user or an administrator here.

## Connect it

1. In CostWire, open **Accounts**, click **Connect** (**Connect an account** if you have none yet) and choose **AWS**.
2. Paste the two values in **Access key ID** and **Secret access key**.
3. Click **Connect AWS**. CostWire tries the key once. When it works, you see **AWS is connected**, and CostWire reads your history. That can take a minute.

To connect without the form, set this in the [environment](../configuration.md#keys): `AWS_COST_ACCESS_KEY_ID` and `AWS_COST_SECRET_ACCESS_KEY`. CostWire ignores the usual `AWS_ACCESS_KEY_ID`, because that key can often do far more.

### If several apps share an account

1. In AWS, give the resources of each app the same tag, for example `app` = `harbor`.
2. In the billing console, open **Cost allocation tags**, select `app` and choose **Activate**. A new tag can take a day to show up there and another to reach the costs.
3. In CostWire, enter `app` in **Split by tag**. It is under **More settings** when you connect, and under **⋯ → Edit…** on the page of the account. The variable is `AWS_COST_TAG`.

Costs are then split by the values of the tag and not by account. Capital letters count.

| The tag is on | Write |
|---|---|
| A resource | `app` |
| An account | `accountTag/app` |
| A user attribute | `userAttribute/app` |
| An IAM user or role | `iamPrincipal/app` |

Costs without the tag stay without an app, for example those from before a resource had it. The newest costs can miss the tag for about a day. When you set or change the tag later, the next reading gets all days again, which can take as many paid requests as the first one.

## What you will see

- **Usage per UTC day**, split by account or tag, then by service. CostWire copies the unblended cost, which counts charges the way your bill does. A Savings Plan shows its usage at the full price first, and the discount as a line of its own.
- **Fees**: support plans, reservations and Savings Plans. An upfront payment counts in full on the day you made it, and the forecast does not expect it again.
- **Credits, refunds, discounts and tax** as lines of their own. These and the fees are shown per account, not per service.

Figures are about a day behind. AWS treats them as estimates until it closes the month. CostWire reads at least the last 45 days again each time.

Services have the names Cost Explorer uses. EC2 is one line on your invoice and two here. Amazon Bedrock can appear under several names, some of them for a single model. Add them up to see all of it.

### What reading costs

AWS charges $0.01 for each page of costs. CostWire reads about once a day and normally needs two pages.

- **Read now** on the account page costs about another $0.02.
- The first reading and large organizations can need more. CostWire stops at 40 pages ($0.40), with the newest days read. The next readings get the older ones.
- If AWS fails to answer, CostWire does not ask again at once, because that would cost again. It tries the next day, or when you click **Read now**.
- Checking a key is free.

## What it cannot see

- **Tax, in some cases.** AWS says its own charts show tax by month only, and CostWire reads costs by day. So tax may be missing.
- **Parts of a service.** What AWS lists as one service is not split further.
- **Days from before an account joined or left an organization.** AWS then hides the older costs from that account, and the last weeks can drop to zero here.

**Connect the management account or its member accounts, not both.** Otherwise their costs count twice.

## What this key can do

It can read your costs. It cannot see your data, and it cannot start, change or buy anything. **But every request adds $0.01 to your bill**, so anyone who has the key can run up a charge by asking often.

To cut it off, open the user in IAM and delete the key under **Security credentials**.

CostWire sends two kinds of requests. Your secret key signs them and is never sent.

| Request | For |
|---|---|
| `GetCallerIdentity` at `https://sts.us-east-1.amazonaws.com` | Which account this is. Free |
| `GetCostAndUsage` at `https://ce.us-east-1.amazonaws.com` | Your costs, at $0.01 per page |

## When you change the key

Open the page of the account and choose **⋯ → Replace the key…**. AWS says which account a key belongs to, so your history carries on.

## If something goes wrong

CostWire checks for free that AWS accepts the key, but not that it may read costs. The first reading finds that out, so look at the account page a minute after you connect.

| What CostWire says | What to do |
|---|---|
| This is not an access key ID | The access key ID starts with `AKIA` and goes in the first field |
| This is a temporary key | It starts with `ASIA` and stops working after some hours. Make a key for an IAM user |
| AWS does not accept this key | Check that both values belong to the same key, that the key is active, and that the clock of this computer is right |
| AWS accepts this key but does not let it read costs | Check the policy from step 3, and that Cost Explorer was opened once in this account. For a member account, see below |
| AWS has no cost data ready for this account | Cost Explorer is still preparing. Wait a few days |
| AWS is getting too many requests | Try again in a few minutes |
| This key belongs to the root user | Delete it at AWS and make the key of an IAM user |
| No cost has the tag … | Check its spelling, and that it is active under Cost allocation tags. A new tag can take a day or two |

For a member account, **Linked account access** must be on in the Cost Management preferences of the management account. That account can also hide credits, refunds and discounts.

For anything else, see [An account cannot be read](../troubleshooting.md#an-account-cannot-be-read) and [A number looks wrong](../troubleshooting.md#a-number-looks-wrong).

## Sources

[GetCostAndUsage](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_GetCostAndUsage.html) ·
[Prices of Cost Explorer](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/) ·
[Turning on Cost Explorer](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-enable.html) ·
[How recent and how far back](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-api-best-practices.html) ·
[Days in UTC](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-modify.html) ·
[Types of charges](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-filtering.html) ·
[Bill and Cost Explorer compared](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/getting-viewing-bill.html#bills-page-compare-cost-explorer) ·
[Activating tags](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html) ·
[Access for member accounts](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-access.html) ·
[Access keys](https://docs.aws.amazon.com/IAM/latest/UserGuide/access-keys-admin-managed.html) ·
[GetCallerIdentity](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html) ·
[What IAM and STS cost](https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction.html).
Read on December 22, 2026.
