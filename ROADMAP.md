# Roadmap

This page tells you what is planned for CostWire, roughly in this order, and what is not. There are no dates. The [changelog](CHANGELOG.md) lists what is done.

## Before version 1.0

1. **Checks against real bills.** All 25 providers were built from official documentation, and this version has not been compared with real invoices yet. This matters most. [You can help](CONTRIBUTING.md#a-number-is-wrong).
2. **More computers.** CostWire was built on Windows. For macOS, Linux and Docker there are automatic checks, but nobody has used it there every day yet.
3. **Fixes from the first months.** Alerts that come too often, forecasts that are off, words that are hard to understand.

Version 1.0 means two things: the numbers of the most used providers are confirmed, and data and commands will not change without a good reason.

## Next

- **npm, winget, Homebrew and Scoop**, so that one command installs and updates CostWire. It is on none of them yet.
- **More providers:** Moonshot (Kimi), Azure and Datadog have an official interface for costs.
- **OpenAI costs by API key**, next to project and model.
- **A file for bug reports** with what a provider answered, after everything private is taken out.

## Maybe later

- Notifications that you switch on yourself, on your computer or to an address you choose
- An icon in the system tray
- Reading files from well-known services without any questions
- Other languages

## Not planned

- **A hosted version, an account or telemetry.** Your costs stay with you.
- **Anything that needs an AI to work.** CostWire does arithmetic, and you can check it.
- **Guessing costs from a price list** where a provider says what it charged. Prices change, and a guess looks like a fact.
- **Scraping websites or using private interfaces.** They break without notice, and most terms of use forbid it.
- **Changing anything at a provider.** CostWire only reads.

Is something missing? [Tell us what you are trying to find out](https://github.com/ExtraHighEffort-Labs/costwire/issues/new/choose).
