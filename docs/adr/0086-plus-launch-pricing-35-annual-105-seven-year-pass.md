# 0086. Set Plus launch pricing to €35 a year and €105 for the 7-Year Pass

- Status: accepted (2026-12-06); one-time pass amended by [ADR 0088](0088-plus-pay-once-99.md) (2026-12-07: €105 7-Year Pass replaced with €99 Pay once for Plus Non-Consumable); amended by [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md) (2026-12-13)
- Date: 2026-12-06
- Deciders: mz
- Amends: [ADR 0060](0060-revenuecat-subscriptions-and-pinned-currencies.md) (Plus EUR/USD baseline), [ADR 0061](0061-seven-year-plus-pass.md) (7-Year Plus Pass price), [ADR 0075](0075-plans-sell-memory-not-agents.md) (Plus price row)

## Context

After [ADR 0075](0075-plans-sell-memory-not-agents.md) and [ADR 0077](0077-start-without-an-account.md) expanded the free account to two synced devices, every connected agent, and 30 days of memory, Septena Plus shifted from a mandatory second-device gate to an upgrade for all devices, one year of memory, 10 GB of synced files, and sharing with one person. Setting Plus at €35/year (€105 for the 7-Year Pass, i.e., €15/year) keeps the €7 monthly anchor intact, keeps every Septena price a clean multiple of 7, matches App Store Connect's price grid (`3500` and `10499` minor units), and preserves strong margins over hosted Cloudflare Workers, Durable Objects, and R2 storage costs while keeping Pro at €14/month · €140/year for full memory, 10-person sharing, and 50 GB of files.

## Decision

Set Septena Plus launch pricing to **€7/month, €35/year, or €105 once for 7 years** with 1:1 USD parity (**$7/month, $35/year, $105 once**), while keeping Septena Pro at **€14/month or €140/year** (**$14/month or $140/year**). App Store Connect minor units are `700 / 3500 / 10499` for Plus and `1400 / 13999` for Pro, with display labels rendered in whole euros (`€35 a year`, `€105 once`, `€140 a year`). Outside EUR and USD, configure localized purchasing-power-parity (PPP) tiers where stores support them and auto-equalize remaining storefronts from EUR. No public annual signup-price guarantee is published at launch (#108); future price increases apply to new cohorts as decided when scheduled.

| Plan | Monthly | Annual | 7-Year Pass | Store minor units (EUR) |
|---|---|---|---|---|
| **Free** | €0 / $0 | €0 / $0 | — | — |
| **Plus** | €7 / $7 | €35 / $35 | €105 / $105 (€15/yr) | `700` / `3500` / `10499` |
| **Pro** | €14 / $14 | €140 / $140 | — | `1400` / `13999` |

## Consequences

- `registry/plans.json`, `Config/Septena.storekit`, generated platform bindings (`SeptenaCore`, `android`, `web`, `backend`), `docs/SYNC_SUBSCRIPTION_SPEC.md`, and `septena.app` (via registry sync) reflect the new Plus prices immediately.
- Before flipping `checkout.open` to `true` (#727), App Store Connect (`com.septena.tasks.sync.annual` and `com.septena.tasks.sync.plus.7year`), Google Play Console, RevenueCat offerings, and Stripe Checkout must be updated to match.

## Links

- [ADR 0060](0060-revenuecat-subscriptions-and-pinned-currencies.md)
- [ADR 0061](0061-seven-year-plus-pass.md)
- [ADR 0075](0075-plans-sell-memory-not-agents.md)
- `registry/plans.json`
- `docs/SYNC_SUBSCRIPTION_SPEC.md`
