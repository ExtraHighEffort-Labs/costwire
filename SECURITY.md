# Security

This page tells you how to report a security problem in CostWire. CostWire holds keys to accounts that cost money, so please tell us privately before you tell anyone else.

## Report a problem

1. Open **[Report a vulnerability](https://github.com/ExtraHighEffort-Labs/costwire/security/advisories/new)** on GitHub. Only the maintainers can see what you write there.
2. Say what someone could do with the problem, and how you did it.
3. Add the output of `costwire doctor`. It has the version and your system, and names the providers you use. It leaves out account names, amounts, keys and your user name.

> [!WARNING]
> Do not open a public issue for it, and do not send real keys or real billing data.

This is a small project without a security team. We try to answer within a week. When a fix is ready, we publish it together with a description. We name you if you want that.

## Which versions get fixes

Only the latest release. An update does not remove your data. [How to update](docs/installation.md#update).

## What we want to know about

- A key that ends up where it should not: in the database, a backup, an export, a log, an error message, a page, or at a server that is not its provider's.
- A website or another computer that can read or change something in the dashboard.
- A way around the access token or the read-only mode.
- A name, a file or an answer from a provider that runs as code, in the page or in an exported spreadsheet.
- A file that makes CostWire write outside its data folder.
- A release that was not built from this repository.

## Known limits

You do not need to report these. They come with a program that runs on your own computer:

- Programs that run as you can read what you can read, including your keys.
- Everyone with an account on the same computer can open the dashboard while it runs, unless you set `COSTWIRE_ACCESS_TOKEN`.
- The database is not encrypted.
- A key you keep as plain text or in the environment is not encrypted. CostWire says so.

[Privacy and security](docs/privacy.md) explains these limits and what you can do about them.
