# Is CostWire what you need?

This page helps you decide between CostWire and other tools that answer questions about cost. It is based on what each project said about itself on December 22, 2026.

## When CostWire fits

CostWire is for you if:

- you run a few apps, alone or in a small team, and each one uses several paid services
- you want to know what each app costs, what the month will come to, and what you forgot to switch off
- you do not want to give your billing keys to another company

What you get:

- **Costs per app, across providers.** CostWire uses what your providers already know: projects, API keys, subaccounts, repositories. You add nothing to your code, and your requests do not pass through CostWire.
- **Numbers you can check.** Open any amount to see the lines behind it, and whether the provider reported it or CostWire worked it out.
- **No false zeros.** A day that could not be read is shown as unknown, not as a day without costs.
- **Free and open source, on your own computer.** There is no account and no server behind it.

## What CostWire does not do

- **It does not send remote alerts.** Local desktop notifications are optional.
- **It does not intercept requests or prompts.** Customer economics use monthly allocations you enter or import.
- **It has no users and roles.** Everyone who can open the dashboard sees the same.
- **It does not replace your invoices.** It explains them.

## When another tool fits better

| You want to know | Look at |
|---|---|
| How much of your Claude Code, Codex or Cursor plan is left | [CodexBar](https://github.com/steipete/CodexBar), [OpenUsage.sh](https://github.com/janekbaraniewski/openusage) or [OpenUsage](https://github.com/robinebers/openusage). They show limits and resets in your menu bar or terminal |
| What one request, one prompt or one of your customers costs | [Langfuse](https://langfuse.com) or [LiteLLM](https://www.litellm.ai). Your app reports to them or sends its requests through them. You can host both yourself |
| What a change to your infrastructure will cost, before you make it | [Infracost](https://www.infracost.io), which reads Terraform code |
| What each part of a Kubernetes cluster costs | [OpenCost](https://www.opencost.io) |
| What a whole company spends, with teams, roles and approvals | [Vantage](https://www.vantage.sh), [CloudZero](https://www.cloudzero.com) or [Finout](https://www.finout.io). They are hosted services. Vantage is free up to $2,500 of tracked costs a month |
| Which subscriptions you pay for, and nothing else | [Wallos](https://github.com/ellite/Wallos), which is open source and runs on your own server |

## The two closest to CostWire

**[CostGoat](https://costgoat.com)** is a desktop app that also keeps your keys and figures on your computer. Compared with CostWire:

- It reads more than 115 services. CostWire reads [25 providers](providers.md), and [files](importing.md) from others.
- It can notify you on the desktop, by email or through a webhook. CostWire offers local desktop alerts.
- It is not open source. It costs $9 a month, billed yearly, or $199 once.

**[LLMeter](https://github.com/amedinat/LLMeter)** is open source and reads the bills of AI providers. Compared with CostWire:

- It is made as a hosted service. You can also run it yourself.
- It can split costs by your customers, if your app reports to it. CostWire cannot.

Is something here wrong or out of date? [Please tell us](https://github.com/ExtraHighEffort-Labs/costwire/issues/new/choose).
