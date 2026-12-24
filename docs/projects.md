# Projects

A project is one of your apps, or anything else you want one total for, such as a client. This page helps you put every cost under the right project.

Assigning a cost only decides whose it is. It never changes what the provider billed, and it never changes your total.

- [Assign a cost to a project](#assigning-costs-yourself)
- [Add a project](#add-a-project)
- [Answer suggestions](#suggestions)
- [Share a cost, or change it from a day on](#share-a-cost-or-change-it-from-a-day-on)
- [Undo a change](#undo-a-change)
- [Merge, split, archive or delete a project](#merge-split-archive)
- [Get clean numbers](#getting-clean-numbers)
- [What CostWire does by itself](#what-costwire-does-by-itself)
- [What a bill is split by](#what-a-bill-is-split-by)
- [Who gets a charge](#who-gets-a-charge)
- [Save the project map, or read one](#taking-the-map-with-you)

## Assigning costs yourself

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/assign-dark.png">
  <img src="images/assign-light.png" alt="The Assign costs tab of the demo. Two suggestions are at the top. Below them is a list of keys and projects at each provider that belong to no project yet, with what each cost in the last 30 days.">
</picture>

1. Open **Projects** and choose the **Assign costs** tab. You see what belongs to no project yet. Choose **All** to see everything.
2. Find the API key, workspace or account. Under **Belongs to**, click **No project**, or the project it has now. **With its account** means that the whole account has a project and this row follows it. Click it to choose another project for this row only.
3. Choose a project from the list. It is saved at once, for all of the history, and a message offers **Undo**.

You can also assign several things in one go:

| To assign | Do this |
|---|---|
| Several keys at once | Tick them, then choose **Assign to** at the bottom |
| A whole account | Click **Whole account…** in the row of the account. Everything in it without a project of its own counts there, and so does anything new that turns up |
| What a provider links to no key or project | Assign the row called "*account name*, not split" |

Amounts on this page are of the last 30 days, after credits.

**Fixed costs** and **Revenue** have their own pages. You choose the project in the form of each entry. A fixed cost can also be shared between projects by percentage.

## Add a project

1. Open **Projects** and choose **Add**. If there are no projects yet, the button is called **Add a project**.
2. Enter a name and choose **Add project**. The page of the new project opens.
3. Choose **Choose what belongs to it** to assign keys and accounts, or **Add a fixed cost** for something like a domain.

## Suggestions

When two names are probably the same app, CostWire asks. The question is at the top of the **Projects** page. Choose **Assign** or **No**. Until you answer, nothing is combined.

| CostWire sees | It asks because |
|---|---|
| `harbor-staging`, and a project called Harbor | The name reads like the staging environment of Harbor |
| `SupportBot` and `Support Bot` | The names differ only in spacing |
| Two keys at one provider, both called Harbor | They may be two different apps |

## Share a cost, or change it from a day on

1. On **Assign costs**, click the project of the key or account.
2. Choose **Several projects, or from a day on…**. A window opens.
3. Choose the first project. If you want to, choose its environment too: production, staging or development. The page of the project then shows them apart.
4. To share the cost, choose **Share it with another project** and enter the percentages. A field you leave empty gets an equal part of what remains. If you fill in all of them and they come to less than 100%, the rest stays unassigned.
5. To change only what comes later, enter the first day under **From**. Costs before that day stay where they are. Leave it empty to change the whole history.
6. Look at **What this changes**. It shows the old and new total of each project, for this month and since your first recorded day. Check it if you already sent somebody a report.
7. Choose **Assign**.

## Undo a change

1. Open **Projects** and choose the **Changes** tab.
2. Find the change and choose **Undo**. **Do it again** puts it back.

If the same thing was changed again later, undo the later change first. CostWire keeps the last 200 changes.

## Merge, split, archive

Open the project, then the **⋯** menu at the top right. To merge several projects at once, use **Projects → ⋯ → Merge projects…**.

| Menu entry | When to use it | What happens |
|---|---|---|
| **Merge into another…** | Two projects are one app | All costs count for the project you keep, in the past as well. To take them apart again, choose **Separate** on the page of the project you kept |
| **Split…** | One project holds two apps | You name a new project and choose what moves to it, for all of the history or from a day on. The project needs at least two things assigned to it |
| **Archive** | The app is over | It leaves the lists. Its history stays in every total. **Restore** brings it back |
| **Delete…** | The project was a mistake | Works only while nothing belongs to it: no sources, fixed costs, revenue, budgets, credits or merged projects |

## Getting clean numbers

CostWire cannot separate what a provider bills as one amount. Give each app its own key or project at the provider, and use the same name everywhere. CostWire then puts them together for you.

| Provider | What to give each app |
|---|---|
| OpenAI, Google Cloud, Vercel, Railway, DigitalOcean, Together AI, MongoDB Atlas | A project |
| Claude, OpenRouter, xAI, ElevenLabs, Deepgram, fal.ai, MiniMax with an Admin key | An API key |
| Twilio | A subaccount |
| AWS | An account, or a cost allocation tag |
| Cloudflare, Resend | A domain |
| GitHub | A repository |
| Replicate | A deployment |
| Vast.ai, Runpod | A name on each instance, Pod or endpoint |
| DeepSeek | An account |

## What CostWire does by itself

When a new key, project or other part of a bill turns up, CostWire looks at its name:

- **You have a project with the same name.** It joins that project.
- **You have none.** CostWire creates one. If several providers use this name, all of them join it.

Capitals, spaces, hyphens and underscores make no difference: `Support Bot`, `support-bot` and `SUPPORT_BOT` are one name. Everything else does: C++ and C# are two names, and so are 東京 and 大阪.

CostWire leaves these under **Unassigned** until you decide:

- Names that say nothing, such as `default`, `my key`, `production` or an id.
- Two things with the same name at one provider.

It never changes what you decided yourself, and it does not repeat a match you undid.

To switch this off, open **Settings → General** and turn off **Create projects automatically**.

## What a bill is split by

Most providers divide their bill into parts: OpenAI by project, Claude and OpenRouter by API key, Twilio by subaccount, GitHub by repository, Cloudflare by domain. CostWire calls each part a **source**. [The list of providers](providers.md) says what each provider splits by.

A few providers do not split their bill. DeepSeek, for example, has one balance for the whole account. You can only assign such an account as a whole, or share it by percentage.

CostWire recognizes a source by the provider's own id. If you rename an API key, its history stays with it. A source from a [CSV file](importing.md) usually has only a name, so there the name counts.

## Who gets a charge

For each charge, CostWire looks at the day of the charge and asks in this order:

1. Does its **source** belong to a project on that day? Then that project gets it. If it is shared, each project gets its percentage.
2. Does its whole **account** belong to a project? Then that project gets it.
3. Otherwise it is **unassigned**, and shown that way.

> An API key costs $10.00 on a day. It belongs to Harbor by 70% and to Atlas by 20%. Harbor gets $7.00, Atlas $2.00, and $1.00 stays unassigned.

The parts always add up to the charge exactly.

**Environment.** A charge has the environment you chose for its source in that project. If you chose none, CostWire uses what the provider says about the source, and then what you set for the account. A source with a project of its own takes nothing over from the project of its account, the environment included.

**Credits.** [Credits](accounting.md#credits) are taken off afterwards. A credit for a whole provider pays for the first charges of its period, whichever project made them. So the cost of one project after credits also depends on what your other projects used before it. To compare two projects, use **Before credits**. A project page shows it whenever a credit was taken off.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/project-dark.png">
  <img src="images/project-light.png" alt="The page of the project Inkwren in the demo: $127.87 this month after credits, $206.48 before credits, about $316.78 expected, a chart of the month, the services it uses, its budget, and the list of what belongs to it.">
</picture>

On a project page, click **Assigned by you** or **matched by name** under the big number to see why its costs count there. **Belongs to it** lists its sources and says how much belongs to no project yet.

## Taking the map with you

The project map is a JSON file with every project and what belongs to it. It holds names and ids, but no amounts and no keys.

**To save it:** open **Projects**, then **⋯ → Save the project map**.

**To read it into another CostWire:**

1. Open **Projects**, then **⋯ → Read a project map…**.
2. Choose the file. CostWire lists what would happen.
3. Choose **Use it**.

Or use the command line, which also asks first:

```sh
costwire import FILE.json
```

A source that is not there yet is assigned when it turns up.

You can read the `projects.json` of version 0.1.0 the same way, or write one by hand:

```json
{
  "projects": {
    "Support Bot": {
      "openai": ["proj_abc123"],
      "anthropic": ["support-bot"],
      "openrouter": ["production"]
    }
  }
}
```

`Support Bot` is the name of the project. Under it, each provider has a list of sources, by id or by name. `costwire sources` prints all of yours.
