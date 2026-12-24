# Adding a provider

This page helps you teach CostWire to read a service it does not know yet. You need some JavaScript, the provider's official API documentation, and a [copy of the source code](../CONTRIBUTING.md#set-it-up).

- [Steps](#steps)
- [Rules](#rules)
- [Reading in parts](#reading-in-parts)
- [What to return](#what-to-return)
- [Testing](#testing)

## Steps

The code that knows one provider is called an adapter. `<id>` stands for a short name in lower-case letters and digits, such as `openai`.

1. Copy an adapter that is similar to yours: `src/providers/deepseek.mjs` reads only a balance, `src/providers/openai.mjs` reads a cost report. Name the copy `src/providers/<id>.mjs`.
2. Fill it in. `src/providers/contract.mjs` explains every field at the top.
3. In `src/providers/index.mjs`, add one import and one entry in the list.
4. Write `test/providers/<id>.test.mjs`, with made-up answers in the documented format and the exact amounts they must give.
5. Write `docs/providers/<id>.md`, the guide a user reads before pasting a key. Keep the facts table and the headings of the other guides.
6. Add the provider to these files:

   | File | What goes in |
   |---|---|
   | `docs/providers.md` | A row in the table, and the new number of providers |
   | `docs/configuration.md` | Its variables |
   | `.env.example` | Its variables |
   | `.github/ISSUE_TEMPLATE/number.yml` | Its name in the list |
   | `public/app/ui/logos.js` | Its logo |

7. Run `npm test`. It names most things that are missing.

**The logo.** Make it from the file its owner publishes today, in the owner's colors, as a few flat shapes and in less than 2.5 KB. Collections of logos are often out of date, so compare. If the owner does not want it used, leave it out and say so in your pull request: CostWire then shows two letters. The test for logos in `test/ui/lib.test.mjs` expects one for every provider and needs an exception then.

## Rules

**Use official interfaces only.** The address must be in the provider's public documentation or published API description. Do not use private dashboard addresses, do not scrape pages, and do not guess what a field means. List the pages you used in `docs`, and the day you read them in `checkedOn`.

**Ask for as little access as possible.** Name the smallest permission that works. Say plainly what else the key could do if someone stole it, because many billing keys can do far more than read a bill. If there is a second way in that shows more but can do more damage, describe it as `credential.alternative`, with its own steps, power and warning. `twilio.mjs` is an example. CostWire recommends the first way.

**Never invent a number.**

- Pass on amounts exactly as the provider sends them, as text if they are text. Do not write `Number(x) || 0`. A missing amount has to fail, not turn into zero.
- Check the unit in the documentation. Read cents with `parseAmount(value, { shift: -2 })`.
- To divide an amount, use `split(total, weights)` from `src/engine/money.mjs`. The parts always add up to the total. Mark the result `class: 'allocated'` and explain it in `basis`.
- `covered` lists the days you really read. If pages were cut off or a report was refused, leave those days out or mark them `partial`.
- If something could not be read, say so in `gaps`. An empty list means that everything was read. Mark a gap as `minor` when no charge is missing, only a name or a limit.

**Fail clearly.** Let an error through when nothing useful can be said without the answer: a refused key, or no costs for the last days. For everything else, use [the helpers](#reading-in-parts), which turn a failure into a gap that people can read.

**Stay on your hosts.** The HTTP client refuses every host that is not in `hosts`.

## Reading in parts

An account has three minutes, and often only a part of the reading fails: one old month, a list of names, a limit. The rest must not be lost. The helpers for this are in `src/sync/parts.mjs`. An adapter that reads costs looks like this:

```js
async sync(ctx) {
  const gaps = [];
  // 1. Whose account it is.
  const identity = await whoIs(gaps, () => organization(ctx));
  // 2. The charges, the newest days first.
  const { parts, gaps: missing, unread } = await readParts(ctx, {
    split: byDays(60),
    read: ({ from, to }) => readCosts(ctx, from, to),
  });
  // 3. What is nice to have.
  const extra = extras(gaps, () => 'This key may not list them, so their ids are shown.');
  const names = await extra('project names', () => projectNames(ctx));
  return { identity, sources: …, entries: …, covered: parts, gaps: [...missing, ...gaps], unread };
}
```

Keep this order. Then a slow provider costs you names and not charges, and charges are never saved for the wrong account.

| Helper | What it does |
|---|---|
| `whoIs` | Gives `null` when the key may not say whose it is. After an error of the provider it gives `{ unread: true }`: the charges then only count if this is the key that was read before |
| `readParts` | Reads the days in parts, as described below |
| `extras` | Gives a function that returns the answer, or `null` and a minor gap. If charges are missing without the answer, pass `{ minor: false }` |
| `optional` (in `src/sync/http.mjs`) | Turns a refusal into `null` and lets other errors through. Use it in `check()`, where an error has to be seen |

How `readParts` works:

- `split` cuts the days: `byDays(60)` into stretches of days, `byPeriod()` into calendar months.
- The newest part has to work. An older one that fails becomes a gap, and `unread` hands its days to the next sync, which gives them back as `ctx.older`. A part that is refused is a gap and is not asked for again.
- When an answer is too large, the part is cut in halves. `cut` and `tooMuch` change how and when. With `cut: singleDays, tooMuch: isTooMuch`, a month that the provider cannot put together is read day by day.
- For days that `read` did not get to, call its second argument, `later(days)`.

Three rules keep saved charges right:

- **`covered` replaces.** The sync replaces whatever was saved for those days. An empty answer for a covered day means that it cost nothing. Cover a day only when the provider answered for it, not because you asked for it.
- **`keeps`** names kinds of charges that the answer may not have all of, such as `['fee']` when a provider only lists the plans that are active today. A saved charge of these kinds stays, unless the answer has one of the same source on that day. A charge of 0 says that there is none.
- **`byName: true`** marks a source whose id could not be read this time, so that `id` is only its name. CostWire then looks for the source with that name instead of making a second one.

The HTTP client tries again by itself after a timeout, a lost connection, a rate limit or a 5xx error. It waits as long as the provider asks, up to a minute. To stop that, use `retry: false` or a function of the error, for a question that is better asked for fewer days. `again` is for providers that answer with status 200 and say in the text that something went wrong.

## What to return

```js
{
  identity: { id: 'org_123', label: 'Acme' },          // the provider's own account id, or null
  sources: [{ kind: 'project', id: 'proj_1', name: 'Support bot' }],
  entries: [{
    day: '2026-12-05',
    source: { kind: 'project', id: 'proj_1' },         // null when the provider does not say
    item: 'gpt-5.6-luna, output',
    amount: '1.2345',
    unit: 'USD',
  }],
  covered: [{ from: '2026-11-01', to: '2026-12-22' }],
  gaps: [],
}
```

Other things a provider may tell you:

| Field | What goes in |
|---|---|
| `readings` | Balances |
| `quotas` | Allowances and limits |
| `resources` | Machines that cost money while they exist |
| `events` | Top-ups the provider lists |
| `revenue` | Money that came in |

**Sources.** A new `kind` of source needs a word in `src/app/names.mjs`.

**How much was used.** If the provider says it for exactly this charge, add `quantity: '1930000'` and `measure: 'tokens'` to the entry, and list the measures in `can.counts`. CostWire then tells more use from a higher price. A wrong quantity makes up a price change, so leave it out when the amount is for several things, when the number includes something free that the amount does not say, or when you are not sure. `measure` has to be the same word every day.

**Units that are not money.** Use what the provider counts as the unit, such as `emails` or `credits`, and name it in `can.usage`. CostWire shows it on the account and never adds it to a money total.

**The end of a balance or a limit.** Say what happens then in `after`, because alerts depend on it:

| `after` | Meaning |
|---|---|
| `stops` | Requests are refused |
| `billed` | The rest is charged |
| `notice` | Somebody only gets a message. For limits |

If it is about part of the account, say so: `pays: 'inference only'` for a balance, `covers: 'the AI Gateway'` for a limit. CostWire then does not compare it with what the whole account spends.

**The kind of a charge.** It decides what a forecast expects. Discounts, credits and refunds are negative.

| `kind` | Use it for | In a forecast |
|---|---|---|
| `usage` | Everything that is nothing else. The default | Averaged into a daily amount |
| `discount` | A discount that continues, such as committed-use pricing | Averaged into a daily amount |
| `fee` | Once a period, such as a plan, a seat or an invoice | Expected again a month later |
| `purchase` | Once and not again | Not expected |
| `tax`, `refund`, `adjustment` | What the name says | Not expected |
| `credit` | Promotional credit that may run out | Not expected |
| `memo` | A cost that another provider bills. Shown, but never added to spend | Not expected |

## Testing

Tests never touch the network. `test/helpers/provider.mjs` gives you a stand-in that fails on any request you did not list.

```js
import { reply, syncWith } from '../helpers/provider.mjs';

test('adds up both pages of the cost report', async () => {
  const r = await syncWith(openai, [
    ['GET https://api.openai.com/v1/organization/costs', ({ url }) => pages[url.searchParams.get('page') ?? 'first']],
  ]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.item, e.amount]), [
    ['2026-12-01', 'gpt-5.6-luna, output', '1.2345'],
  ]);
});
```

Write the expected amounts by hand. Cover at least:

- a normal answer, checked to the last digit
- more than one page
- a missing or malformed amount
- a refused key (401) and a key without the right permission (403)
- an optional report that is refused, and one that fails with a 500. `reply(500, {})` makes such an answer
- an old part that fails: the newer days are saved, and the old ones come back in `unread`
- refunds, credits or negative lines, if the provider has them
- an account with no spend at all

To run only your tests, use `node --test test/providers/<id>.test.mjs`.

Copy the shape of real answers from the documentation. Do not use real keys, ids, names or amounts.
