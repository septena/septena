# 0093. One paid plan: Plus at €49 a year, with Pro's limits

- Status: accepted (2026-12-14); yearly price amended from €39 to €49 by mz the same day
- Date: 2026-12-14
- Deciders: mz (product), agent (mechanism and defaults)
- Supersedes: [ADR 0088](0088-plus-pay-once-99.md) (Pay once for Plus)
- Amends: [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md)
  §2 and §3 (what Plus and Pro sell, the prices),
  [ADR 0092](0092-free-has-no-files-and-every-plan-has-ceilings.md) (the Plus
  ceilings), [ADR 0059](0059-pro-sells-like-plus.md) (Pro is no longer on
  sale), [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md)
  (the yearly price)

## Context

- The goal is profit and reach (mz, 2026-12-14). Reach comes from the free
  account: all devices, every agent, all history (ADR 0091 §1). Profit comes
  from how many free accounts buy.
- Pro added 50 GB instead of 10 and sharing with 10 people instead of 1, at
  four times the yearly price. mz: Pro does not warrant a jump from Plus.
  Agent control (ADR 0091 §3) has not shipped, so Pro sold limits only.
- Two paid plans make the reader compare before buying. RevenueCat reports
  that one offer usually converts best; about half of top-grossing apps sell
  one tier (playbooks `growth/paywall-conversion.md` §4 and §11).
- Pay once (€99, ADR 0088) caps a buyer at under three years of the yearly
  price and competes with the subscription button on the sheet.
- The App Store has no €140 price point (above €100 the points end in .99,
  plus 139, 149 and 150), so Pro's label never matched its charge (#1726).
- Checkout is closed (`plans.json` `checkout.open` is false). Nobody has paid,
  so a change now moves no customer.

## Decision

**Septena has one paid plan, Plus. Plus has every limit Pro had and costs
€49 a year or €7 a month. Pro and Pay once leave sale.**

| | No account | Free account | Plus |
|---|---|---|---|
| People you share with | No | 1 | 10 |
| Synced files | On the device | None (ADR 0092) | 50 GB |
| Agent changes a day | | 5,000 | 20,000 |
| Price | €0 | €0 | €49 a year (first week free), €7 a month |

1. **Plus takes Pro's limits.** `limits.plus` becomes what `limits.pro` was:
   50 GB of files, share with 10 people, 20,000 agent changes a day. Every
   other ceiling stays (ADR 0092).
2. **€49 a year, €7 a month.** The yearly price moves from €35 to €49
   (7 × 7). Plus now carries what Pro would have sold for €140, so €49 is
   still low for it, and it keeps the multiples of 7 (ADR 0060). A year
   costs seven months of the monthly price: five months free. €39, the
   store's typical yearly price (Adapty 2026: $39.99), was the first choice
   the same day; mz moved it to €49 for revenue per subscriber. The monthly price
   stays, as the option for people who will not commit to a year. The yearly
   plan keeps the free week (ADR 0091 §4) and is the plan the sheet selects.
3. **Pro leaves sale, its code stays.** The `pro` level, its id on the wire
   and its limits stay in the registry, the server and the apps, so a Pro
   grant and an old client keep working. Its limits equal Plus's. No surface
   sells it: no plan card, no plan picker, no price, no upsell names Pro. The
   `share_people_full` moment offers Plus. A later team plan with seats (ADR
   0091 §3) decides what Pro becomes.
4. **Pay once leaves sale.** No surface offers `plus_once`. A pass bought
   before this change would keep Plus; none was sold.
5. **The store products.** `com.septena.tasks.sync.pro.monthly`,
   `com.septena.tasks.sync.pro.annual` and `com.septena.tasks.sync.plus.once`
   are never submitted for review and are removed from sale where the store
   allows it. `com.septena.tasks.sync.annual` moves to 49 in App Store
   Connect, Google Play and Web Billing.
6. **The sheet sells one plan.** No plan picker. The purchase buttons carry
   the price, the billed amount is more prominent than the free week (App
   Review 3.1.2(c)), and a whole price shows no cents.

## Consequences

- Every surface that drew Pro next to Plus (the plan sheet, Settings, the
  site's pricing page and plan cards, Android, web, desktop) shows Free and
  Plus only.
- The help and the site describe one paid plan. The registry keeps Pro's and
  Pay once's words (the dormant level still renders for a Pro grant), so
  neither goes into `registry/retired-terms.json`; `plans.json` marks what is
  on sale and every surface reads that.
- A Pro grant shows as Plus in the apps (same limits). The admin page keeps
  the Pro grant so a later team plan can use it.
- Reversible: Pro's products and code stay, so putting Pro back on sale is a
  registry change and a store submission.
