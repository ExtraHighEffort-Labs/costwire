# Contributing

This page tells you how to report a wrong number, ask for something, or change the code. The most useful thing you can send is not code: it is whether CostWire's numbers match your invoice.

- [A number is wrong](#a-number-is-wrong)
- [Something else is wrong, or missing](#something-else-is-wrong-or-missing)
- [Set it up](#set-it-up)
- [What the code has to keep to](#what-the-code-has-to-keep-to)
- [Send a change](#send-a-change)

## A number is wrong

All providers were built from their official documentation. Seven providers were read with real accounts of the maker, and for five of them the costs matched what the maker had compared with the real ones. So tell us when a month matches, too.

1. Choose a month or a day that is over, and compare it with your invoice.
2. Run `costwire doctor` and copy what it prints. It has no names, amounts or keys in it.
3. [Open an issue](https://github.com/ExtraHighEffort-Labs/costwire/issues/new/choose) with:
   - the provider, and what sort of key you use
   - the month or the day
   - what CostWire shows, and what the invoice says. If you would rather not share the amounts, say how far apart they are
   - what is on the invoice that CostWire does not have, or the other way round: tax, a plan, a credit, one model
   - the output of `costwire doctor`

**Never post a key.** Before you add a screenshot or a file, take out names, addresses, account numbers and everything about your customers. If CostWire says that it could not read an answer, copy that message. It has no key in it either.

## Something else is wrong, or missing

[Open an issue](https://github.com/ExtraHighEffort-Labs/costwire/issues/new/choose).

- **For a bug:** what you did, what you expected, and what happened.
- **For an idea:** what you are trying to find out about your costs. That helps more than a finished design. The [roadmap](ROADMAP.md) lists what is planned and what is not.
- **For a security problem:** do not open an issue. [Report it privately](SECURITY.md).

## Set it up

You need Git and Node.js 22.16 or newer. There is nothing to install and nothing to build.

1. Get the code:

   ```sh
   git clone https://github.com/ExtraHighEffort-Labs/costwire.git
   cd costwire
   ```

2. Start the demo. It has invented data, so you can click anything.

   ```sh
   node bin/costwire.mjs demo
   ```

3. Run the tests. They take less than a minute and never contact a provider.

   ```sh
   npm test
   ```

**To work on the page,** use `npm run dev` instead of the demo. It is the same demo, but it reads the files in `public/` again each time you load the page. After a change in `src/`, stop it and start it again.

**To try a change with data of your own,** use a separate folder, so your real data stays as it is: `node bin/costwire.mjs start --data "$HOME/costwire-try"`.

[How CostWire is built](docs/architecture.md) shows where things are in the code. To add a provider, read [Adding a provider](docs/adding-a-provider.md).

## What the code has to keep to

- **A number is never invented.** What is not known is shown as unknown. A missing amount has to fail or be reported as a gap. It never becomes zero, and it is never filled in with a guess that is not marked as one.
- **Money is exact.** Amounts are whole billionths in a `BigInt`. Never use `Number` for them. `src/engine/money.mjs` has what you need.
- **Every number has one source.** The dashboard, the command line and the reports ask the same functions in `src/app`. If you need a total, use the function that exists.
- **Nothing leaves the computer,** except requests to the providers someone connected and for exchange rates they asked for. No telemetry, no update check, no fonts or scripts from other servers. The notifications on the [roadmap](ROADMAP.md) will be an exception, and only for someone who switches them on.
- **No dependencies.** Node has enough built in. The few small things the page uses are part of the repository, and so are [their licenses](THIRD-PARTY-NOTICES.md).
- **No real data in the repository.** Tests, examples and screenshots use invented names and amounts.
- **Plain words.** Write "The key was refused", not "Authentication failure (401)". Say what someone can do about it.

## Send a change

Keep it small and about one thing. For anything larger, open an issue first, so that you do not work for nothing.

1. Start your branch from the right place. `prod` is the default branch and always holds the newest release. The next version is made on a branch of its own, `release/X.Y.Z`, which starts from `prod`. Start from that branch. If there is none yet, start from `prod`.
2. Add a test that fails without your change. Write the expected amounts by hand. Do not calculate them with the code you are testing.
3. If people will notice the change, add a line to `CHANGELOG.md` and correct the page in `docs` that describes it. The tests compare the documentation with the code in many places and tell you what no longer fits.
4. Run `npm test`. It has to pass on Windows, macOS and Linux, with Node 22.16, 24 and 26. GitHub checks that for you.
5. Open a pull request to the branch you started from. If that was `prod`, we move it to the next version before it is merged.

When a version is released, `prod` moves on to the end of its release branch, and that commit gets the tag, such as `v0.1.110`.

You may use any tool to write the change, AI included. You are the one who sends it, so run it, read it and be able to explain it.

By sending a change you agree that it is published under the [Apache License 2.0](LICENSE), like the rest of CostWire. There is nothing to sign.

Please be kind to each other. The [code of conduct](CODE_OF_CONDUCT.md) is short.
