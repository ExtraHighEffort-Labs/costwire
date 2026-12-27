# CostWire financial tools • implementation plan

This plan describes the work from 0.1.110 to 0.1.12. See [Financial tools](financial-tools.md) for the current features.

## What exists

- The 25 adapters feed the SQLite ledger via sync. Coverage, settlement lag, price corrections, balance estimates, imported charges, credits and project shares affect what a bill means. A balance drop cannot establish invoice line identity. Some providers supply quantity and measure, few identify a downstream customer.
- The book selects native or converted currencies, applies shares and credits, and builds forecasts. The query, spend and revenue modules calculate historical figures, scheduled sales and contribution. A missing revenue stream, a partial period and an explicit zero need separate treatment. The existing spend investigation explains changes in price and volume.
- Fixed costs have price histories, pauses, anchors, trials and charged/spread views. The existing 60-day list misses cancellation deadlines and upcoming income. Budget alerts and comparisons exist. The scheduler, autostart and browser app mode already handle unattended reading and startup.
- The Preact dashboard includes overview, spend and changes, projects and assignments, accounts and imports, costs, revenue, budgets, alerts, reports and settings. Routes, keyboard palette, mobile drawer and shared header provide entry points. Keep the visual language, sticky navigation, dark palette and alternate chart tables. The current report export is CSV/JSON with print styles.
- The loopback API has a guarded write path and three frozen legacy routes. CLI and reports call app functions. Backups include SQLite settings. Store new versioned, namespaced records there to preserve the old database format. No model prices, invoices or customer records should alter ledger totals.
- The roadmap already describes most of the requested work. Remaining trust gaps include cross-platform desktop behavior, reconciliation against real invoices, and providers without item quantities. Synthetic tests cannot close those gaps.

## Sequence and acceptance

1. Build the scenario model first, including fee rounding, capacity jumps, year totals and inverse bounds. Add editable baselines, saved comparisons, evidence-backed opportunities and monthly customer allocations. Check exact conservation, unknowns, round trips and dashboard actions.
2. Reuse schedules for calendar cash and accruals. Build closed-period briefs from the same data with private exports and optional local desktop delivery. Check date boundaries, masking, notification preferences and unattended generation.
3. Match independently supplied invoice lines against the booked period. Keep dated results and exceptions. Expose limited aggregate answers through a separate read-only stdio entry point. Test mixed currency, missing coverage, duplicates, unsupported documents and authorization independently.

For each stage run failing fixtures before the code, then focused checks and the offline suite. Review rendering and performance with invented data. Keep unsupported environments and manual checks visible in the handoff.
