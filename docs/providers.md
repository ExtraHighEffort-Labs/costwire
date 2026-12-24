# Providers

CostWire can read 25 services by itself. This page helps you find yours, see what you get, and connect it.

Is your service [not on the list](#not-on-the-list)? You can still count it. Read its bill from a [CSV file](importing.md), or enter what it costs as a [fixed cost](accounting.md#fixed-costs).

## Find your service

Click a name to see how to make the key, step by step, and what the figures leave out.

### AI models

| Provider | Costs | Split by | Also shows | Goes back | The key |
|---|---|---|---|---|---|
| [OpenAI](providers/openai.md) | Reported | Project, model and token type | Your monthly spend limit | 1 year | Can only read |
| [Claude](providers/anthropic.md) | Reported | API key, model and token type | | 1 year, from January 2026 | Admin key: can do much more. Analytics key, on Claude Enterprise: can only read |
| [xAI](providers/xai.md) | Reported | API key, model | Balance, top-ups | 1 year | Can do much more than read |
| [DeepSeek](providers/deepseek.md) | Estimated from the balance | | Balance | Starts today | Can do much more than read |
| [OpenRouter](providers/openrouter.md) | Reported | API key, model | Balance | 1 year | Can only read |
| [Together AI](providers/together.md) | Reported | Project, product and model | | 1 year | Can do a little more than read |
| [ElevenLabs](providers/elevenlabs.md) | Reported, in credits | API key, product | How much of your plan is used | 400 days | Can do a little more than read |
| [Deepgram](providers/deepgram.md) | Reported | API key, product | Balance, purchases | 1 year | Can do much more than read |
| [MiniMax](providers/minimax.md) | Reported, or estimated from the balance. It depends on the key | API key, model | Balance, or how much of a plan is used | 10 months, or starts today | Can do much more than read |
| [fal.ai](providers/fal.md) | Reported | API key, model or app | Balance | 400 days | Can only read |
| [Replicate](providers/replicate.md) | None: only run time in seconds | Deployment or model | Deployments that are always on | 400 days | Can do much more than read |

### Cloud and hosting

| Provider | Costs | Split by | Also shows | Goes back | The key |
|---|---|---|---|---|---|
| [Google Cloud](providers/google.md), with Gemini | Reported | Project, service, model | Credits, tax | From the month before the export was turned on | Can do a little more than read |
| [AWS](providers/aws.md) | Reported | Account or tag, service | Credits, tax | 13 months | Can do a little more than read |
| [Cloudflare](providers/cloudflare.md) | Reported | Domain, product | Plans, credit, limits | 1 year | Can only read |
| [DigitalOcean](providers/digitalocean.md) | Reported | Project | Balance, tax, spend alerts | From December 2025 | Can only read |
| [Vercel](providers/vercel.md) | Reported | Project, product | AI Gateway budgets | 1 year | Can do much more than read |
| [Railway](providers/railway.md) | Estimated from usage and list prices | Project, environment, resource | Included usage, limits | 90 days | Can do much more than read |
| [Supabase](providers/supabase.md) | Reported, once per invoice | | Included usage, price of each database | 400 days | Can only read |
| [MongoDB Atlas](providers/mongodb.md) | Reported | Project, cluster, service | Credits, tax | 1 year | Can only read |
| [Vast.ai](providers/vast.md) | Reported | Instance, resource | Balance, stopped machines that cost money | 92 days | Can do a little more than read |
| [Runpod](providers/runpod.md) | Reported | Pod, endpoint, volume or cluster | Balance, running Pods | 1 year | Can only read |

### Messages, payments and code

| Provider | Costs | Split by | Also shows | Goes back | The key |
|---|---|---|---|---|---|
| [Twilio](providers/twilio.md) | Reported | Subaccount, category | Balance, with the Auth Token | 400 days | Restricted key: can only read. Auth Token: can do much more |
| [Resend](providers/resend.md) | None: only emails | Domain | How much of your allowance is used | 30 days | Can do much more than read |
| [Stripe](providers/stripe.md) | None: it shows income, refunds and fees | | Your revenue | 400 days | Can only read |
| [GitHub](providers/github.md) | Reported | Repository, product | Discounts | 400 days | Can only read |

What the columns say:

| Column | What it tells you |
|---|---|
| Costs | **Reported** amounts come from the provider's own billing data. **Estimated** ones are worked out by CostWire. **None** means the provider does not give costs. [How sure an amount is](accounting.md#how-sure-an-amount-is) |
| Split by | What you can tell apart. If you give each app its own project or API key at the provider, CostWire can show what each app costs |
| Also shows | A **balance** is money or credit you paid in advance. A **plan** or **allowance** is what your subscription includes |
| Goes back | How far the first reading reaches. After that, CostWire keeps what it has read, even when the provider no longer does |
| The key | What someone could do with the key if they got it. Many providers have no key that can only read. CostWire itself only reads. [How your keys are kept](privacy.md#your-keys) |

## Connect a provider

1. Click your provider in the list above and make the key as its page says.
2. In CostWire, open **Accounts** and click **Connect**. If you have no accounts yet, the button is **Connect an account**.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="images/connect-dark.png">
     <img src="images/connect-light.png" alt="The page Connect an account in the demo: a list of providers by category, each with what it can show, and a field to find one.">
   </picture>

3. Choose your provider. You see how to make the key, what it can do, and where to paste it.
4. Paste the key. Some providers need one more setting. Settings you may not need are under **More settings**.
5. Click the button at the end, such as **Connect OpenAI**. CostWire tries the key once before it keeps it.
6. You see that the account is connected, and CostWire reads its history. That can take a minute. Click **Open it** to see the account.
7. Next, [say which project each cost belongs to](projects.md).

**If you already have the key**, paste it at the top of the page **Connect an account**, under **Paste a key, or the lines of a .env file**. CostWire recognizes many keys by their shape. The demo does not have this field, because nothing can be connected there.

**If you do not want to enter the key in the dashboard**, set it in the [environment](configuration.md#keys). That page has the names of all variables.

**If you have two accounts at one provider**, connect it a second time with the other key and give the account a name.

### After you connect

| To do this | On the page of the account, choose |
|---|---|
| Read it right away | **Read now** |
| Use a new key | **⋯ → Replace the key…** Some providers do not say whose key it is. CostWire then asks whether it is the same account |
| Change a setting, such as an organization or a switch | **⋯ → Edit…** |
| Stop reading it | **⋯ → Disconnect…** What was read stays. The key still works until you delete it at the provider |

Keys and settings that come from the environment are changed there.

## What has been tried

| | |
|---|---|
| Built from the provider's official documentation, tested with made-up answers in the documented format | All 25 |
| Read with a real account | OpenAI, Claude, Twilio, OpenRouter, DeepSeek, ElevenLabs, Resend |
| The costs matched | OpenAI, Claude, Twilio, DeepSeek, and OpenRouter since December 2026. ElevenLabs and Resend report credits and emails, not costs |

So check the numbers once. Compare a finished month with your invoice, and [tell us either way](../CONTRIBUTING.md#a-number-is-wrong).

Each page says when its sources were read. Providers change their websites and APIs, so a button may have another name by now. When CostWire does not understand an answer, it shows an error, never zero.

## Not on the list

As of December 2026. For all of these, use a [CSV file](importing.md) or a [fixed cost](accounting.md#fixed-costs).

| Service | Why not |
|---|---|
| Moonshot (Kimi), Azure, Datadog | They have an interface for costs. CostWire does not read it yet |
| SiliconFlow, Upstash | Their documentation gives amounts without saying in which currency |
| Mistral | Its Admin API is for Enterprise plans only |
| Groq | Usage only, without amounts, and for Enterprise customers only |
| Neon | Usage only, without amounts |
| Hetzner | A list of prices, but no bill |
| Cohere, Fly.io, Lambda, Netlify, Perplexity, Render | We found no documented way to ask what was charged |
| Inception | Closes its API on December 28, 2026 |

If yours is missing, or one of these has changed, you can [add a provider](adding-a-provider.md). It takes one file, its tests and a page.
