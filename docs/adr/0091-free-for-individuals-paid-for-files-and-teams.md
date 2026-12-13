# 0091. Septena is free for individuals; Plus sells synced files, Pro sells teamwork: sharing and agent control

- Status: accepted (2026-12-13); §3 amended 2026-12-13 (the plan keeps the name Pro; "Team" is its value proposition); §4 amended 2026-12-13 (no reverse trial; the stores run a 7-day free trial on the yearly plans); §1 "Files stay on the device" and §7 enforcement amended by [ADR 0092](0092-free-has-no-files-and-every-plan-has-ceilings.md) (2026-12-13): a free account adds no files, and enforcement turns on at 1.0
- Date: 2026-12-13
- Deciders: mz (product), agent (mechanism and defaults)
- Supersedes: [ADR 0075](0075-plans-sell-memory-not-agents.md) (the plan
  table, memory windows, the reverse trial),
  [ADR 0023](0023-sync-across-devices-is-plus.md) (sync across devices as the
  paid line)
- Amends: [ADR 0077](0077-start-without-an-account.md) §3 and §4 (the free
  account's device count and its upsell moments; local mode stands),
  [ADR 0010](0010-free-server-tier-with-limits.md) (the reverse trial),
  [ADR 0045](0045-pro-is-a-real-plan-that-is-only-given.md),
  [ADR 0052](0052-the-site-shows-pro-as-a-real-plan.md) and
  [ADR 0059](0059-pro-sells-like-plus.md) (Pro sells sharing and agent control),
  [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) and
  [ADR 0088](0088-plus-pay-once-99.md) (what Plus contains; the prices stay)
- Extends: [ADR 0063](0063-user-stats-are-content-free-daily-counts.md)
  (content-free counts) with an opt-in agent index

## Context

- The person pays the AI provider for every agent (ADR 0075). Septena pays
  only for its server.
- Text costs little to host. ADR 0010 estimates about $0.015 a month for a
  user who is active every day, from the client's sync rhythm and Cloudflare's
  prices. That is an estimate from code, not measured traffic. Synced files
  are the one cost that grows with use (R2 storage).
- ADR 0075 sells memory: a free account and its agents see 30 days of
  finished work. Septena's promise is the list your agents work in. A window
  that hides history from agents makes the agents worse, which works against
  that promise.
- The people Septena is for (AI-native operators) compare it with tools that
  cost nothing: a markdown file, GitHub issues, Linear's free tier.
- The backend is MIT and self-hostable (ADR 0011). A paid plan that gates
  hosting of text sells convenience only.
- Checkout is not open (`registry/plans.json` `checkout.open` is false). No
  person pays today, so a change now breaks no purchase.
- Two things cost money or carry value that one person alone does not need:
  file storage, and control over many people and their agents. Companies pay
  for the second.

## Decision

**Everything one person needs is free. Plus sells synced files. Pro sells
sharing beyond one person and control over agents.**

| | No account | Free account | Plus | Pro |
|---|---|---|---|---|
| Where | This device, offline | All devices | All devices | All devices |
| Sync and backup | No | Yes | Yes | Yes |
| Agents | No | No limit | No limit | No limit |
| Memory | Everything on the device | Everything | Everything | Everything |
| People you share with | No | 1 | 1 | 10 |
| Synced files | On the device | On the device | 10 GB | 50 GB |
| Agent control (audit trail, approval rules, admin, single sign-on) | No | No | No | Yes, as each ships |
| Price | €0 | €0 | €35 a year, €7 a month, €99 once | €140 a year, €14 a month |

### 1. Free account

- **All devices.** `limits.account.devices` has no limit. The device limit and
  its upsells (`second_device`, `devices_full`, `local_device` past the
  account step) go.
- **Memory is everything on every plan.** The memory window (`memoryDays`)
  goes from the server reads and from the apps. The store keeps change history
  for 365 days on every plan (`changeLogTtlDays`), as before. Recently Deleted
  keeps its own 30 days.
- **Share with one person.** `sharePeople` is 1 on the free account. Two
  people (a partner, an assistant) bring a new user in. Joining stays free on
  every plan.
- **Files stay on the device.** Attachments work on the device that holds
  them. Sync of files is Plus.

### 2. Plus: synced files

- Plus is one thing: attachments on every device, 10 GB.
- Prices and store products do not change (ADR 0086, ADR 0088):
  `com.septena.tasks.sync.monthly`, `com.septena.tasks.sync.annual`,
  `com.septena.tasks.sync.plus.once`. No new App Store, Play or RevenueCat
  setup.
- The upsell moment is the first attachment on a free account
  (`file_sync`): the file stays on the device and the line offers Plus once.

### 3. Pro: sharing and agent control

- **The plan keeps its name, Pro** (mz, 2026-12-13, amending the first
  version of this ADR, which renamed it Team). "Team" is Pro's value
  proposition: sharing and agent control. Store products, code ids (`pro`) and
  the registry `proName` ("Pro") do not change. Copy sells Pro as the plan
  for working with other people and their agents.
- At launch Pro is bought by one person, as today: share with up to
  10 people, 50 GB of files.
- Agent control ships into Pro as each part ships: an audit trail of every
  agent action (the change history plus agent events), approval rules on the
  Review list, admin, single sign-on. Each is its own issue.
- **Seat billing comes with the organisation.** Per-person billing needs an
  organisation that owns seats and members. That is a later ADR, written when
  admin ships. Until then Pro is one price for one buyer.
- The upsell moment is inviting a second person (`share_people_full`).

### 4. No reverse trial; a free week on the yearly plans

- **No reverse trial.** The 14-day reverse trial goes. A free account
  already has everything one person needs, so there is nothing to try and
  then lose. A new account is a free account. Trial rows written before this
  change keep their plan until they lapse, 14 days after they started. The
  trial mails (day 11 and day 14) go. The beta (ADR 0078) and its grants do
  not change.
- **A 7-day free trial on the yearly plans** (mz, 2026-12-13): Plus yearly
  and Pro yearly only. The stores run it as an introductory offer for new
  subscribers, and the store decides who is eligible. Monthly plans and the
  one-time purchase have no trial.
  - App Store Connect: introductory offer `FREE_TRIAL`, `ONE_WEEK`, one
    period, every territory, on `com.septena.tasks.sync.annual` and
    `com.septena.tasks.sync.pro.annual`.
  - Google Play (set through RevenueCat): offer `free-week` on the `annual`
    base plan of the same two products, one free phase of `P1W`, new
    subscribers only (the acquisition rule: any subscription in the app).
  - **Web Billing (RevenueCat with Stripe) has no trial yet.** It needs the
    RevenueCat dashboard. Until it is set, web checkout shows no trial and
    no web copy promises one.
- **The paywall shows it only to an eligible person.** On the yearly
  option, when the store says the person is eligible (StoreKit
  `isEligibleForIntroOffer`; the Play offer is present in the product
  details), the purchase button names the free week and a short timeline
  shows: today free, the first charge day, the yearly price after it. A
  person who is not eligible sees the normal price. The copy is
  `registry/plans.json` `introOffer`.

### 5. Agent caps stay, to protect the server

- Daily caps on agent changes stay, raised for the free account: Free 5,000,
  Plus 5,000, Pro 20,000 *(working values; measure, then set)*. As in
  ADR 0075, the pricing page does not show them; refusals, the agent spec and
  the help guide do.

### 6. The agent index: opt-in, content-free

Septena sees how agent work turns out: work handed to an agent, which agent
did it, and whether the person accepted it or sent it back. A monthly index of
those counts across all users is research nobody else can publish, and it
gets better with every free user.

- **Off by default.** A switch in Settings ▸ Privacy, "Add my counts to the
  agent index". The person turns it on. No upsell, no nag.
- **Counts only, per day, per agent client:** tasks assigned to an agent,
  claims, hand-offs to Review (`needs_verify`), accepted, sent back, and the
  time from hand-off to the person's answer. The agent client is the MCP
  client name or the API key's agent name, as Septena already records it.
- **Never collected:** task titles, notes, conversation text, area and
  project names, tags, attachments, refs, account ids or emails in the index
  rows. The rows join to no person. The same rule as ADR 0063 and ADR 0043.
- **Where it lives:** a separate counter table keyed by day, metric and agent
  client, with no user column, written only for accounts with the switch on.
  Metric ids live in `registry/stats.json` beside the ADR 0063 metrics.
- **Who publishes it is open.** mz decides whether Envisioning publishes the
  index as a research product or septena.app publishes it. Until then the
  counts collect and nothing is published. A spec fixes the fields before any
  code.

### 7. Defaults the agent chose (mz may overrule)

- Free sharing is one person, not none and not unlimited.
- Pro keeps its price and 10 people.
- The agent index is off by default.
- Plus keeps its name.
- Enforcement stays log-only (`ENTITLEMENT_ENFORCE` false). Switching it on
  stays mz's call.

## Consequences

- The paid line moves from "more of your own list" to "files" and "a team".
  One person never meets a paywall for tasks, devices, agents or history.
- Revenue per free user falls to near zero. Revenue depends on files, on
  teams, and on the index as research. Free users grow the index and bring
  teams in.
- Code goes away: the memory window in server reads and in every app, the
  device limit, the reverse trial, and their upsells.
- The free week lives in the stores, not on the server: the server sees a
  purchase only when the store starts it, as for any subscription.
- Work on every surface: `registry/plans.json` (plan table, names, upsells,
  headline), `docs/SYNC_SUBSCRIPTION_SPEC.md`, `docs/PROJECT_SHARING_SPEC.md`,
  the backend entitlement table, the paywall and Settings on every platform,
  the site pricing page and help, the store descriptions and subscription
  display names. Each is filed as an issue.
- ADR 0075's "memory" upsell copy and the Logbook memory edge go. The Logbook
  shows everything again.
- An agent index needs a privacy-policy line before collection starts.

## Links

- Work: plans and backend [#1684](https://github.com/septena/septena/issues/1684), apps [#1685](https://github.com/septena/septena/issues/1685), site and stores [#1686](https://github.com/septena/septena/issues/1686), agent index [#1687](https://github.com/septena/septena/issues/1687), Team agent control [#1688](https://github.com/septena/septena/issues/1688)
- `registry/plans.json`, `registry/stats.json`
- `docs/SYNC_SUBSCRIPTION_SPEC.md`, `docs/PROJECT_SHARING_SPEC.md`,
  `docs/USER_STATS_SPEC.md`
- [ADR 0010](0010-free-server-tier-with-limits.md) ·
  [ADR 0011](0011-self-hostable-backend.md) ·
  [ADR 0023](0023-sync-across-devices-is-plus.md) ·
  [ADR 0063](0063-user-stats-are-content-free-daily-counts.md) ·
  [ADR 0075](0075-plans-sell-memory-not-agents.md) ·
  [ADR 0077](0077-start-without-an-account.md) ·
  [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) ·
  [ADR 0088](0088-plus-pay-once-99.md)
