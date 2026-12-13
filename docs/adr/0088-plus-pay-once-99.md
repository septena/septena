# 0088. Replace the €105 7-Year Pass with €99 Pay once for Plus

- Status: accepted (2026-12-07); amended by [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md) (2026-12-13)
- Date: 2026-12-07
- Deciders: mz
- Supersedes: [ADR 0061](0061-seven-year-plus-pass.md)
- Amends: [ADR 0060](0060-revenuecat-subscriptions-and-pinned-currencies.md) (one-time Plus SKU and EUR/USD baseline), [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) (one-time Plus option)

## Context

[ADR 0061](0061-seven-year-plus-pass.md) and [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) offered a one-time Plus option as a 7-Year Pass (`com.septena.tasks.sync.plus.7year`) at €105 / $105 (`10499` minor units on App Store Connect). Crossing €100 places the offer in triple-digit pricing, while a fixed 7-year expiry prompts questions about what happens after year seven without removing subscription-fatigue objections as cleanly as a single non-expiring purchase.

## Decision

Replace the `€105 7-Year Pass` with **Pay once for Plus** at **€99 / $99** (`com.septena.tasks.sync.plus.once`, `amountMinor: 9900`, `years: null`), while keeping recurring Plus (**€7/month · €35/year**) and Pro (**€14/month · €140/year**) unchanged:

1. **Product type and stores:**
   - **Apple App Store & Google Play:** **Non-Consumable** (`com.septena.tasks.sync.plus.once`) at `€99.00` (NLD) and `$99.00` (USA), auto-equalized or PPP-adjusted across remaining storefronts.
   - **RevenueCat Web Billing:** One-time **Non-Consumable** (`com.septena.tasks.sync.plus.once`, package `plus_once`) at `€99 / $99`.
2. **Entitlement semantics (`expiresAt = null`):**
   - Purchasing `com.septena.tasks.sync.plus.once` grants a non-expiring active Plus row (`expiresAt: null`) across every platform (hosted sync for as long as Septena operates, paired with free JSON export and MIT open-source self-hosting per [ADR 0011](0011-self-hostable-backend.md)).
   - Refunds or customer-support revocations set the row to `revoked`.
   - Pro remains subscription-only; a one-time Plus holder who subscribes to Pro receives Pro while active (without refunding the one-time Plus purchase) and returns to Plus if Pro is cancelled.
3. **Copy boundary:** Present it plainly as **"Pay once for Plus"** (`€99 once`), never marketed as "lifetime".

## Consequences

- `registry/plans.json` updates `pass` to `id: "plus_once"`, `productId: "com.septena.tasks.sync.plus.once"`, `webPackage: "plus_once"`, `years: null`, and `amountMinor: 9900`.
- `scripts/registries/plans.mjs` makes `RegistryPlanPass.years` nullable (`Int?`), and `backend/src/entitlement/apple.ts` and `backend/src/entitlement/revenuecat.ts` issue non-expiring `expiresAt: null` rows for non-expiring passes (`years === null`).
- `Config/Septena.storekit`, App Store Connect, RevenueCat (`plus` entitlement and `default` offering package `plus_once`), Google Play Console, and `septena.app` swap `com.septena.tasks.sync.plus.7year` for `com.septena.tasks.sync.plus.once`.

## Links

- [ADR 0011](0011-self-hostable-backend.md)
- [ADR 0060](0060-revenuecat-subscriptions-and-pinned-currencies.md)
- [ADR 0061](0061-seven-year-plus-pass.md)
- [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md)
- `registry/plans.json`
- `docs/SYNC_SUBSCRIPTION_SPEC.md`
