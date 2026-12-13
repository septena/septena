# Sync subscription — spec

**Status:** built (proposed 2026-11-19; updated 2026-12-04, ADR 0077). §10 says what
ships. The server still runs its plan limits in log-only mode
(`ENTITLEMENT_ENFORCE=false`) until the 1.0 release (ADR 0092). Sharing, the
free account's files and the ceilings (§6.3) are always on. Defaults marked *(default)* stand until mz
overrules them in §11.
**Decisions:** [ADR 0007](adr/0007-septena-is-the-task-app.md),
[ADR 0002](adr/0002-own-backend-replaces-icloud.md),
[ADR 0010](adr/0010-free-server-tier-with-limits.md) (free account with
limits; changes §1, §3, §6, §7 on 2026-11-20),
[ADR 0023](adr/0023-sync-across-devices-is-plus.md) (free account syncs one
device; changes §1, §3, §3.2, §4 on 2026-11-22),
[ADR 0059](adr/0059-pro-sells-like-plus.md) (Pro sells like Plus on 2026-11-26),
[ADR 0060](adr/0060-revenuecat-subscriptions-and-pinned-currencies.md) (RevenueCat across stores and pinned EUR/USD/GBP currencies on 2026-11-26),
[ADR 0075](adr/0075-plans-sell-memory-not-agents.md) (memory and people instead of agents, Pro trial; changes §1, §3, §3.1, §3.2, §6, §7.1 on 2026-12-02),
[ADR 0061](adr/0061-seven-year-plus-pass.md) (superseded by ADR 0088),
[ADR 0086](adr/0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) (€35/yr Plus wedge on 2026-12-06),
[ADR 0088](adr/0088-plus-pay-once-99.md) (€99 Pay once for Plus on 2026-12-07),
[ADR 0077](adr/0077-start-without-an-account.md) (start without an account; a free account syncs two devices; changes §1, §3, §3.2, §3.3, §7, §7.1 on 2026-12-04),
[ADR 0091](adr/0091-free-for-individuals-paid-for-files-and-teams.md) (free for individuals; Plus sells files, Pro sells sharing and agent control, on 2026-12-13; its work is #1684 and #1685; §4: no reverse trial, the stores run a 7-day free trial on the yearly plans, changes §3, §3.2, §3.3, §4, §6, §7.1, §11),
[ADR 0092](adr/0092-free-has-no-files-and-every-plan-has-ceilings.md) (the free account adds no files, ceilings on every plan, enforcement at 1.0; changes §6, §6.3, §6.4 on 2026-12-13).
**Builds on:** the backend (`docs/SEPTENA_BACKEND.md`, auth in §7), the
existing tip jar (`Septena/Shell/Settings/SupportStore.swift`,
`SeptenaPlus.swift`, `Config/Septena.storekit`).
**Prices:** set in App Store Connect. The reasoning lives in the private site
repo (`septena-site/docs/PRODUCT_DIRECTION.md`), not here.

## 1. Goal

Septena (the task app) is free and complete on one device, with no
account (ADR 0077). A free account adds the server: sync on two devices,
every agent, backup and 30 days of memory (ADR 0075, ADR 0077). One
subscription lifts the limits: sync on every device, a year of memory,
synced files and sharing (ADR 0010). No plan limits agents (ADR 0075). The
rule in one line: **the device is free, the server is free with limits,
paid lifts the limits.** Each step has one reason to take it: no account
for the app alone, a free account for sync and agents, Plus for more of
the server.

## 2. What exists and what is missing

**Exists:**

- `SupportStore`: StoreKit 2 store for a tip jar. Products
  `com.septena.cloud.support.{annual,monthly,lifetime}`, local config
  `Config/Septena.storekit`. The App Store Connect products were never
  created, so the ids are still free to drop.
- `SeptenaPlus`: tip-jar copy, tiers and a cosmetic "Supporter" finish. Its
  header rule says no feature may sit behind `plusUnlocked`. ADR 0007 ends
  that rule for the server features in §3.
- Backend auth: Sign in with Apple once per install; the Worker issues a
  refresh token and an access token; one Durable Object per user
  (`docs/SEPTENA_BACKEND.md` §4, §7).
- The in-app MCP server on macOS (`SeptenaCore/MCP/`), which runs on the
  device and needs no server.

**Missing:**

| Gap | Section |
|---|---|
| A rule for what is free and what is paid | §3 |
| Subscription products on the task app's record | §4 |
| A link between a purchase and a backend user | §5 |
| A server-side entitlement that every paid path checks | §6 |
| App behavior with and without the entitlement | §7 |
| A plan for the tip jar | §8 |
| Purchases outside the App Store | §9 |

## 3. Free and paid

Three plans, Free, Plus and Pro, and a start with no account (ADR 0010,
ADR 0023, ADR 0036, ADR 0045, ADR 0052, ADR 0059, ADR 0075, ADR 0077). Plans differ in devices, memory and people;
every plan connects any number of agents (ADR 0075). Pro sells like Plus, one level above it in the same
subscription group (ADR 0059). An account
adds the server on two devices; Plus adds the rest. The earlier rule "the server is paid" is
replaced. The public rule: **free on two devices, Plus on all of them.** The
paid plan is named **Septena Plus** on every surface.

| No account (local mode) | Free account | Septena Plus (€7 / €35 / €99 once) |
|---|---|---|
| Every task feature: lists, projects, areas, Today, Next, recurrence, fade, the composer, quick entry, widgets | Everything in the left column | Everything in the left column |
| One device, offline. Nothing leaves the device. Watch app paired to the phone (syncs through the phone) | Server sync for 2 devices (backup; moving a slot to a new device is free, the device used least recently stops syncing) | Server sync on all devices, including the watch through the server |
| No sync, no backup on the server | Live sync of those devices | Live sync on every device |
| Import and export (plain JSON). No memory window: the device shows all it holds | Memory: 30 days | Memory: 1 year (Pro: everything), account restore *(pending a Cloudflare check)* |
| Attachments on the device that added them | Recently Deleted: 30 days | Recently Deleted: 30 days (90 when #446 ships) |
| | Attachments stay on the device that added them (no R2) | Attachments synced, 10 GB |
| No agents (an agent reaches the list through the server) | Agents: no limit | Agents: no limit |
| No sharing | Join shared projects | Share with 1 person (Pro: 10) |

A web app session is a device like any other and takes one of the free
account's 2 slots. The watch and the orb are companion devices and take
none (ADR 0077 §5).

GitHub is in no plan (ADR 0033). `linkedProjects` stays in the plan
table unused and is not a promise.

Exact numbers ("a few", allowances) are set in the plan table (§6) and can
change without a new ADR. Moving a free thing to paid still needs one. The
plan table's values and all plan copy live in `registry/plans.json`: the
backend reads `PLAN_LIMITS`, the app's Septena Plus page and the site's
/pricing page render the copy, and the generator fails when a stated number
differs from its limit.

Rules:

- A free user never needs an account. The welcome offers "Start without an
  account" next to Create account and Sign in (ADR 0077). The account starts
  when the user wants sync, a backup, an agent or a shared project. A third
  device needs Plus.
- Signing in moves the local tasks into the account. The device in local
  mode stores no account id and queues every change in its outbox, so the
  first sign-in keeps the rows and sends them (ADR 0077 §2). Nothing is lost.
- Nothing free today becomes paid later without a new ADR.
- No plan limit touches the core task app. Tasks, lists, projects and areas
  work the same on every level. High ceilings on every level (ADR 0092,
  §6.3) keep one account from wearing out the server; they are not plan
  features.
- A limit hides; it never deletes user rows. Export is free on every level.
  Upgrading shows everything again.
- There is no reverse trial (ADR 0091 §4). A new account is a free account.
  The stores run a 7-day free trial on the yearly plans for new subscribers
  (§4).

### 3.1 Memory and history windows

Memory (ADR 0075, `memoryDays`: 30, 365, everything) is how far back the
list goes for the person and their agents. It hides; it never deletes. The
server applies it to every agent read when enforcing; the apps apply the
same window to what they show.

| History | Free account | Plus | Pro | How the limit works |
|---|---|---|---|---|
| Change log (`changes`, who changed what) | 30 days | 365 days | 365 days | Memory hides older rows. The daily alarm deletes rows past 365 days on every plan (`changeLogTtlDays`). A device offline past the window gets a full resync (exists). |
| Logbook (completed tasks and projects) | 30 days | 365 days | All | Memory hides older ones by `completedAt`. Never deleted. |
| Conversation turns, note revisions | 30 days | 365 days | All | Memory hides older ones. Never deleted. |
| Recently Deleted | 30 days | 30 days; 90 when #446 ships | User-facing restore window only. 90 matches the tombstone window (decided 2026-11-22). |
| Deleted rows for sync (tombstones) | 90 days | 90 days | Same on every level: it protects sync, not a feature. |

Pruning of the change log after a subscription lapses waits for the lapse
period in §7 (12 months). It never runs on the day the subscription ends.

### 3.2 Upsell moments

An upsell appears only when the user meets a limit: once, with one tap, and
it names what the user gets. All copy goes through the humanizer skill.

| Moment | What the user sees |
|---|---|
| No account: the person connects an agent | One line: agents need a free account, and the tasks on the device move into it (`noAccount.upsells.local_agent`). It opens the account step, not the paywall. |
| No account: the person adds another device or opens the web app | A free account syncs two devices (`local_device`). |
| No account: the person shares a project | Sharing starts with a free account; Plus shares your own (`local_share`). |
| Third device signs in on a free account | The device works locally; one line says Plus syncs every device. Moving a slot to this device is offered too (`second_device`). |
| The Logbook, history or a conversation reaches the memory edge | A count of older items, with one tap to the next plan. Free and Plus only. |
| A task with a file opens on another device | On a plan without file sync: "This file is on another device." Plus syncs files to all devices. On Plus or Pro, while the file is on its way: "Files are still syncing between your devices.", with no upsell. |
| A free member shares a project | Joining is free; sharing is the upsell. |
| A Plus owner invites a second person | Pro shares with up to 10 (`share_people`). |
| Agent writes over the daily count (500 / 5,000 / 20,000) | The tool returns one neutral line with the number and the reset (00:00 UTC). No sell: the count protects the server, it is not a plan feature (ADR 0075). |

Banned: timed nags, badges on paid features, blocked export, modals on
launch.

### 3.3 The funnel

There is no sales team. The funnel is the product and the paywall (§7.1).
Each step has one job:

| Step | What happens | What moves the user on |
|---|---|---|
| 1. Site | /pricing and the home page say "Free on two devices. Plus on all of them." The main button is the download, not checkout. | The download. |
| 2. Install | The welcome offers Create account, Sign in and "Start without an account". Without an account: the full app on one device, no card. | Real use. Nothing asks for money. |
| 3. Account | The app asks for an account only when the user wants an account feature: sync, a backup, an agent, a shared project, or a second device (§3.2). Signing in moves the local tasks into the account. A new account is a free account. | One quiet entry point per feature (§7). |
| 4. Limit | At each limit, the moment's upsell (§3.2), once per account. | "See Plus" opens the paywall. |
| 5. Purchase | The paywall (§7.1), in the store of the platform the user is on (ADR 0026). On a yearly plan the store gives a new subscriber the first week free (§4). | |
| 6. Lapse | Free limits, data kept, two devices sync (§7). | "Subscribe again" in Settings ▸ Septena Plus. |

**Measure the funnel on our own server, with counts only.** The backend
already knows each step: account created, devices per account,
entitlement source and product, expiry. A weekly count per step
(accounts, accounts past a Free limit (devices or memory),
annual vs monthly, renewals, lapses) needs no client analytics and no third
party. No per-user tracking, no SDKs.

## 4. Products

- New subscription group on the `com.septena.tasks` record, two levels
  (ADR 0059):
  - Pro, the higher level: `com.septena.tasks.sync.pro.monthly`,
    `com.septena.tasks.sync.pro.annual`
  - Plus: `com.septena.tasks.sync.monthly`, `com.septena.tasks.sync.annual`
- **A 7-day free trial on the yearly plans only** (ADR 0091 §4, mz
  2026-12-13): an introductory offer the stores run, for new subscribers.
  The store decides who is eligible. App Store Connect: `FREE_TRIAL`,
  `ONE_WEEK`, one period, every territory, on
  `com.septena.tasks.sync.annual` and `com.septena.tasks.sync.pro.annual`.
  Google Play: offer `free-week` on the `annual` base plan of both, one free
  phase of `P1W`, new subscribers only. Monthly and pay-once have no trial.
  RevenueCat Web Billing has no trial yet (it needs the RevenueCat
  dashboard), so web checkout shows none and web copy promises none.
- One one-time purchase for Plus only (ADR 0088, superseding ADR 0061):
  - `com.septena.tasks.sync.plus.once` — Apple **Non-Consumable**, Google Play one-time product, Stripe / RevenueCat Web Billing one-time Non-Consumable. Grants non-expiring Plus (`expiresAt = null`, revoked only on refund/support cancellation). No one-time Pro option.
- No "lifetime" marketing copy ("Pay once for Plus" covers hosted sync while Septena operates, paired with free JSON export and MIT open-source self-hosting per ADR 0011).
- *(default)* Family Sharing off at launch (it needs per-member backend
  accounts; revisit after sharing ships).
- One subscription covers Septena Life too, when Septena Life moves to the
  backend.

## 5. Purchase and account link

1. The user taps a paid feature or "Turn on sync". The app asks for Sign in
   with Apple first if the install has no backend account.
2. The app buys with `Product.purchase(options: [.appAccountToken(token)])`.
   This ties the transaction to the account, not to the device. The backend
   user id (`u_…`) is not a UUID, so `token` is a UUIDv5 of the user id in
   the fixed namespace `b85c7060-77c8-4ea3-b8b4-fdee891cc9ef`, lowercase.
   The app reads it from `GET /v1/entitlement` (`appAccountToken`) or
   computes the same value. *(default, P0: mz can overrule before P1 ships;
   after the first real purchase the namespace can never change.)*
3. The app sends the signed transaction (JWS) to `POST /v1/entitlement/apple`.
4. The Worker verifies the JWS with Apple's root certificates (App Store
   Server Library or an equal check in the Worker), checks that
   `appAccountToken` equals the caller's user id, and stores the result.
5. "Restore purchases" repeats step 3 for every item in
   `Transaction.currentEntitlements`.

## 6. Server entitlement

- The user's Durable Object stores one row: `source` (`apple` / `stripe` /
  `grant`), `productId`, `expiresAt`, `originalTransactionId`, `status`.
- App Store Server Notifications V2 go to `POST /v1/webhooks/apple`. The
  Worker verifies each signed payload and updates the row (renewal, expiry,
  refund, grace period, billing retry).
- Every server path checks the user's **plan** in one place: a Hono
  middleware on `/v1` routes, and the same check in the gateway before it
  reaches the DO. The plan is `plus` when any entitlement row is active,
  else `free`. A legacy `trial` row (the reverse trial, removed by ADR 0091
  §4) resolves to `pro` until it lapses or a paid or granted row is active,
  and an active `pro` row to `pro` (a Pro grant, ADR 0045, or a Pro store product,
  ADR 0059).
- **Plan table (ADR 0010).** One table in `backend/` maps each plan to its
  limits: device count, sync mode (live / poll), memory window, Recently
  Deleted window, R2 attachments on/off and quota, agent writes per day
  (server guard), people to share with, linked-project count. There is no hosted AI (decided 2026-11-22: users bring their own). The alarm's pruning, every history read and every
  gate read this table. Apps fetch their limits from the server and never
  hardcode them.
- **Gates read limits, never the plan name.** No code checks `plan == "paid"`.
  Pro (ADR 0045, ADR 0059) is such a row. A later tier (Supporter, Family; see the
  Starlings doc *Free and paid plans*) is then a new row in the plan table and a new product in the same
  subscription group, with no code change at the gates.
- **Fail closed** on a missing or invalid row, with one exception: grace
  period and billing retry count as active (Apple's own rule).
- A `grant` row (no expiry or a set expiry) covers mz, testers, and press.

### 6.1 Implementation (P0, `backend/`)

**Data.** Table `entitlements` in the user's `TaskStore` Durable Object, one
row per source of access: `id` (`apple:<originalTransactionId>` or
`grant:<name>`), `source`, `productId`, `expiresAt` (ms; null = no expiry),
`originalTransactionId`, `status` (`active` / `grace` / `billing_retry` /
`expired` / `revoked`), `environment`, `note`, `signedAt`, `updatedAt`. The
user is on Pro when any active row has `plan` = `pro` (a Pro grant, ADR 0045,
or an App Store row for a Pro product, ADR 0059),
else on Plus when any row is active. An older Apple payload (`signedDate`)
never overwrites a newer one. KV `TOKENS` maps `ent-otx:<originalTransactionId>`
and `ent-aat:<appAccountToken>` to the user, so a webhook finds its user.
Account deletion removes the rows with the rest of the Durable Object.

**Active.** `active` until `expiresAt` + 24 h (a late renewal notification
does not cut sync); `grace` until the grace period end + 24 h;
`billing_retry` until `expiresAt` + 60 days or Apple's `EXPIRED`;
`expired` and `revoked` never. A grant is active until its `expiresAt`.
*(default: the 24 h leeway; mz can overrule.)*

**Routes** (api.septena.app only; mcp.septena.app answers 404 as before):

| Route | Auth | Does |
|---|---|---|
| `GET /v1/entitlement` | bearer | `userId`, `appAccountToken`, `active`, `enforced`, the rows, and (P1.5, §6.3) `plan`, `limits`, `usage`, `device` |
| `POST /v1/entitlement/device` | bearer | moves the sync slot to the calling device (P1.5, §6.3) |
| `POST /v1/entitlement/apple` | bearer | body `{signedTransaction, signedRenewalInfo?}`; verifies, checks `appAccountToken`, bundle, environment, product; writes the row |
| `POST /v1/webhooks/apple` | Apple JWS | App Store Server Notifications V2 `{signedPayload}`; 200 for any verified payload |
| `POST /v1/admin/grants` | `X-Admin-Token` | body `{userId, name, plan?, note?, expiresAt?}`; writes `grant:<name>` |
| `DELETE /v1/admin/grants/:userId/:name` | `X-Admin-Token` | removes a grant |

The admin page `https://api.septena.app/admin` gives plans (ADR 0043, ADR
0045). A link's claim writes a `grant:link-…` row; Give on an account writes
`grant:admin`. The
`X-Admin-Token` routes stay for scripts.

The admin routes answer 404 while the `ADMIN_TOKEN` secret is unset.

**Verification.** No library: `backend/src/entitlement/appleJws.ts` does
the App Store Server Library's check with WebCrypto. ES256 header, `x5c` of
three certificates; the intermediate must be signed by Apple Root CA - G3,
which is pinned in the code (SHA-256
`63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179`), never
the chain's own root; the leaf must be signed by the intermediate; the leaf
must carry OID 1.2.840.113635.100.6.11.1 and the intermediate
1.2.840.113635.100.6.2.1; every certificate must be valid at the payload's
`signedDate`; the leaf key verifies the JWS. Xcode StoreKit-testing
transactions are signed locally and fail this check by design.

**Counts as a purchase:** bundle id in `APPLE_IAP_BUNDLE_IDS`
(`com.septena.tasks`), environment in `APPLE_IAP_ENVIRONMENTS`
(`Production,Sandbox`), product id starting `com.septena.tasks.sync.`.
*(default: Sandbox counts until public launch, so TestFlight and P1 testing
work; remove it from the var at launch.)* A row from a sandbox transaction
(Apple `Sandbox`, RevenueCat `SANDBOX`) ends 7 days after its purchase at
most (`SANDBOX_MAX_MS`, `capSandboxExpiry`), also for the one-time Plus
purchase: a TestFlight or App Review purchase never gives a permanent plan.
The row's `environment` marks it. Production rows do not change.

**Status mapping (webhook).** `data.status` decides (1 active, 2 expired,
3 billing retry, 4 grace, 5 revoked). Without it: `REFUND` / `REVOKE` →
revoked, `EXPIRED` → expired, `DID_FAIL_TO_RENEW` → grace (subtype
`GRACE_PERIOD`) or billing retry, `GRACE_PERIOD_EXPIRED` → billing retry,
anything else → by `expiresDate`. A transaction with `revocationDate` is
revoked. A transaction the app posts never moves a `grace` or
`billing_retry` row to `expired`; only Apple's notifications do.

**Enforcement.** P1.5 replaced the yes/no check with the plan table; see
§6.3. Worker var `ENTITLEMENT_ENFORCE`:

- `"false"` (the default in `wrangler.toml`): every gate runs and logs
  `entitlement_would_block` with the user id, the plan and the limit.
  Nothing is refused, and reads show everything. A failed plan check lets
  the call through with no limits.
- `"true"`: a call past a limit is refused (§6.3). A failed plan check
  logs `plan_check_failed`: sync paths fail open so a store hiccup never
  stops sync, while writes that cost money (attachments, connector writes
  and agent claims) fail closed (503 `plan_check_failed` on `/v1`, a tool
  error on the connector).

The live connector on mcp.septena.app (CloudKit) is not gated.

**App Store Connect (mz, P1).** Set the Production and Sandbox server
notification URLs to `https://api.septena.app/v1/webhooks/apple`, version 2.

### 6.2 Grant yourself (mz, one time)

Run from `~/Dev/septena/septena/backend` after this code is deployed.

1. Make an admin token and store it as a Worker secret. Keep the value in
   your password manager.

   ```
   openssl rand -base64 32 | tee /dev/tty | ./node_modules/.bin/wrangler secret put ADMIN_TOKEN
   ```

2. Find your user id. Start the tail, then open Septena on a device that
   syncs. Copy `userId` from the first `entitlement_free_account` line.

   ```
   ./node_modules/.bin/wrangler tail septena-mcp-gateway --search entitlement_free_account
   ```

3. Write the grant (put your token and user id in):

   ```
   curl -sS -X POST https://api.septena.app/v1/admin/grants -H "X-Admin-Token: TOKEN" -H "Content-Type: application/json" -d '{"userId":"u_YOURID","name":"mz","note":"owner"}'
   ```

   The answer shows `"active": true`. The `entitlement_free_account` lines
   for your user id stop.

4. Only then set `ENTITLEMENT_ENFORCE = "true"` in `backend/wrangler.toml`
   and deploy. A tester gets the same grant with their own `name`; give an
   `expiresAt` (ISO 8601) for a time-limited grant. Remove one with
   `curl -X DELETE https://api.septena.app/v1/admin/grants/u_ID/NAME -H "X-Admin-Token: TOKEN"`.

### 6.3 Plan table and free-account limits (P1.5, `backend/`)

**Plan table.** `PLAN_TABLE` in `backend/src/entitlement/entitlement.ts`
maps `free` → `PLAN_LIMITS.account`, `plus` → `PLAN_LIMITS.plus` and `pro` →
`PLAN_LIMITS.pro`
(generated from `registry/plans.json` `limits`; null = no cap).
`resolvePlan` gives `plus` when any entitlement row is active, else `free`.
`planFor` reads the rows and the usage counters a gate needs in one call to
the user's Durable Object. Every gate reads a limit through `decide`, never
the plan name. Refusals quote the registry's upsell copy (`PLAN_UPSELLS`,
generated from `plans.json` `upsells`), so the words match the app.

**Device.** A device is a session: one sign-in on one install. The access
token carries the session id (`sid`), which survives refresh-token rotation.
Table `devices` in the DO records each session that called a sync route and
its `slotAt`. The slot holders are the `devices` count of live sessions with
the newest `slotAt` within the last 14 days.

- A device that may sync refreshes its `slotAt`. On Plus (no cap) every
  device does, so after a lapse the device used last keeps the slot (§7).
- A device takes a free slot by itself on its first sync. A slot holder
  that has not synced for 14 days loses its slot to the next device that
  syncs, with no prompt (reinstall, restored or new phone; §6.4 finding 1).
  It never pushes out an active holder: the second device stays local and
  gets the `second_device` upsell. *(default 2026-11-22: §3.2's "the device
  works locally; moving the slot is offered" wins over ADR 0023's "the new
  device takes the slot". mz can overrule; then sign-in would call the
  claim.)*
- `POST /v1/entitlement/device` moves the slot to the calling device; the
  old device stops syncing and keeps its local data. Free on every plan,
  limited to one manual move per 24 hours on a capped plan (§6.4 finding 2).
  A second manual move within 24 hours returns 402
  `device_move_rate_limited` with the `second_device` upsell words. Taking
  an open or 14-day-expired slot automatically does not count as a move.
- Signing out (`/v1/auth/signout`) or an expired session frees its slot.
- A device past the count gets 402 `device_not_syncing` on `/v1/sync/*`,
  `/v1/attachments/*` and `/v1/changes`. A token from before session ids
  (at most one hour after deploy) names no device and is let through.

**No reverse trial (ADR 0091 §4).** A sign-in writes no `trial` row.
Rows written before keep giving Pro until they lapse, 14 days after they
started; `GET /v1/entitlement` still reports their end in `trialEndsAt`
for older app versions. The old `trial-used:<userId>` KV markers stay; the
admin account index reads them to find account ids.

**Plan read failure.** Any failure reading the user's plan is logged as
`plan_check_failed`. Sync paths (`/v1/sync/*`, `/v1/changes`, `/v1/tasks*`)
and `POST /v1/entitlement/device` fail open so a Durable Object hiccup
never stops sync for paying users (§6.4 finding 6). Writes that cost money
(`/v1/attachments/*`, MCP connector writes and `tasks_claim`) stay fail
closed in enforce mode (503 `plan_check_failed` on `/v1`, a tool error on
the connector).

**Other limits.**

| Limit | Where | Over the limit (enforce mode) |
|---|---|---|
| `liveSync` | `GET /v1/sync/ws` | 402 `live_sync_not_in_plan`; the app polls `/v1/sync/pull` |
| `memoryDays` | `GET /v1/changes`, `GET /v1/tasks?view=completed`, `tasks_history`, `tasks_activity`, `tasks_list`, `tasks_search`, `tasks_get`, `tasks_thread_get`, `tasks_list_projects`, `tasks_notes_history` (`backend/src/entitlement/memory.ts`) | Older finished items are not shown; open tasks always are. A read that hid something adds `hiddenOlder`, `memoryDays` and the `history_edge` line; a get of a hidden task is `memory_window`. `tasks_find_by_ref` stays whole so an agent never makes a duplicate. Log-only mode logs `entitlement_would_block` and hides nothing |
| `attachmentsGB` | `PUT /v1/attachments/:id`, `tasks_attachment_add`, `PUT /v1/agent/upload`, a new attachment row on `/v1/sync/push` | **Always on at 0** (ADR 0092): the free account adds no file, 402 `attachments_not_in_plan` (`file_sync`), and a pushed attachment row is rejected with the same reason. Downloads of bytes already stored still work. A full quota on a paid plan (Plus: 10 GB of live uploaded bytes) is 402 `attachment_quota` in enforce mode |
| `tasks` | every task insert in the TaskStore (sync, REST, MCP, imports) | **Always on** (ADR 0092), a ceiling, not a plan feature: Free 10,000, Plus and Pro 100,000 tasks that are not deleted. The op is rejected with `task_limit_exceeded`, `limit` and `rule`. Edits of tasks that exist go through |
| `connectorWritesPerDay` | connector write tools and notes writes | Tool error with the `connector_cap` words, the number and the reset (00:00 UTC). Reads always work. 500 / 5,000 / 20,000, a server guard that the agent spec publishes and the pricing page does not |
| `sharePeople` | `POST /v1/shares`, `POST /v1/shares/:id/invites` | **Always on.** 0: 402 `shares_not_in_plan` (`share_create`). Else an invite past the count is 402 `share_people_full` (`share_people` below Pro). The count is different people across the owner's projects plus open invites. Members who stay after a downgrade keep their place |
| `recentlyDeletedDays`, `linkedProjects` | Apps (read from `GET /v1/entitlement`) | The server has no Recently Deleted or linked-project surface yet |

No plan limits agents (ADR 0075). `GET /v1/access` still returns
`agents: {count, limit}` with `limit: null` for older apps.

Every 402 body is `{error, limit, upsell, message}`: `upsell` is the
moment id from `plans.json` (null for live sync), `message` its words.

**Ceilings (ADR 0092).** On every plan, always, the TaskStore refuses a new
project, area, account tag, conversation turn or file on a task past the
numbers in `registry/entities.json` `limits` (`maxProjectsPerAccount`,
`maxAreasPerAccount`, `maxTagsPerAccount`, `maxTurnsPerTask`,
`maxAttachmentsPerTask`), and the wire schema refuses a title over
`titleMax` or notes over `notesMax`. A rejected op carries `reason`, `limit`
and `rule`. The apps clamp titles and notes before they send, and show the
registry prompt `taskLimit` or `ceilingReached` for a refused op
(`docs/agent-spec/spec.md`, Ceilings).

**Counters.** Table `usage` in the DO: `cw:YYYY-MM-DD` (connector writes,
UTC day) and `ar:YYYY-MM` (agent runs, UTC month). A call counts after it
ran. The daily alarm drops counters older than 62 days and `devices` rows
whose session is gone.

**`GET /v1/entitlement` adds:** `plan` (`free` / `plus`), `limits` (the
plan table row), `usage` (`connectorWritesToday`, `agentRunsThisMonth`),
`device` (`syncing` for the caller, `syncingDevices`, `knownDevices`).

**Not built in P1.5:**

- The reverse trial (§3). It needs an account start date that the server
  does not record for existing accounts; existing testers would all get a
  trial from deploy day. Next step: record the first sign-in, resolve
  `trial` for 14 days, give it the Plus limits.
- Per-plan pruning of the change log. The alarm still prunes every account
  at 365 days; the free window only hides. This follows "a limit hides" and
  the 12-month lapse rule; the cost is a few MB per free account.
- App work: the second-device upsell and the "sync this device" button,
  poll-only sync on free, the 402 bodies. The app reads all of it from
  `GET /v1/entitlement` and the 402 body.

### 6.4 Limit logic review (2026-11-22)

A review of §6.3 before `ENTITLEMENT_ENFORCE` turns on. Each finding has
a default; mz can overrule it. Nothing here is built yet unless it says so.

**1. A reinstall looks like a second device.** A device is a session. A
reinstall, a restored phone or a new phone signs in as a new session while
the old session still holds the slot until it expires. The user then sees
the `second_device` upsell on the phone they always used, which breaks
"replacing a phone never needs Plus" (ADR 0023).
*Default:* a slot holder that has not synced for 14 days loses the slot to
the next device that syncs, with no prompt. The move button stays for the
case inside 14 days.

**2. The free move can stand in for Plus.** `POST /v1/entitlement/device`
is free and instant, so a free user with a phone and a Mac can move the
slot back and forth and get two-device sync by hand.
*Default:* one move per 24 hours. A second move inside that window returns
402 with the `second_device` words. Finding 1's automatic take does not
count as a move.

**3. "Delete lapsed data after 12 months" contradicts the free account.**
§7 says the server keeps a lapsed user's data 12 months, then deletes it.
But a lapsed account is a free account, and a free account keeps one
device syncing to the server. Deleting its data would delete a free
account's backup.
*Default:* lapsing never deletes tasks. After 12 months lapsed, the server
deletes only what the free plan does not hold: the synced file bytes in R2
(ADR 0091: change history stays on every plan), after a warning mail. An
account with no activity for 24 months (no device, agent or change) is
deleted after a warning mail. *(default, 2026-12-13)* An account with an
active paid plan is never deleted for inactivity, and a trial alone is not a
lapsed plan.
*Built (#734, #263):* `sendRetentionWarning` in
`backend/src/api/lifecycleMails.ts` sends both warnings (`lapseWarning`,
`inactiveWarning` in `registry/mails.json`) from `notify@septena.app`. An
unsubscribe does not stop them. The daily sweep `sweepRetention`
(`backend/src/api/retention.ts`, rules in `src/store/retentionRules.ts`)
warns 30 days ahead and deletes only after a warning that went out. The
`RETENTION` switch in `wrangler.toml` is `"dry"`: the sweep logs each step
and changes nothing until mz sets it to `"on"`.

**4. The trial can repeat.** Closed by ADR 0091 §4: the server grants no
trial. The stores' free week is once per store account, by the store's own
eligibility rule.

**5. Old app builds meet 402.** Builds from before P1 do not know the 402
bodies. Once enforcement is on, a free account on such a build sees a sync
error instead of the upsell.
*Default:* enforcement turns on only after a build that handles every 402
body is the only build on TestFlight and the App Store, and after a week of
`entitlement_would_block` logs shows what would block.

**6. A plan check failure blocks paying users too.** In enforce mode a
failed plan read returns 503 on sync for everyone. That is fail closed, as
§6 says, but a Durable Object hiccup then stops sync for Plus accounts.
*Default:* keep fail closed for writes that cost money (attachments,
agent claims), and let sync through on a failed plan read, logged as
`plan_check_failed`. Sync of two devices is free anyway; the device check
needs the plan only to block a third device.

**7. A purchase on the wrong account is silent.** An Apple ID that bought
Plus while signed in to Septena account A, then used with account B, gets
403 `account_mismatch`; the app finishes the transaction and shows
"failed".
*Default:* the Plus sheet says "This Apple ID's Plus belongs to another
Septena account" when `Transaction.currentEntitlements` holds a Plus
transaction whose `appAccountToken` is not this account's.

**8. Live sync on one device.** With one syncing device, `liveSync: false`
mostly delays agent and connector edits reaching the app, which is the
moment the free account should feel agents work.
*Decided 2026-11-24 (ADR 0036):* live sync on every account.

**9. What already holds.** The trial and a lapse leave the device used
last syncing (newest `slotAt`). Grace and billing retry stay active. A
refund revokes at once. History past the free window hides and comes back
on upgrade. Downloads of stored files keep working on free. Counters use
UTC days and months, and a renewal of a claim is not a new agent run.

**Issues:** #262 (findings 1, 2, 4, 6 — built in `backend/`), #263 (finding 3), #264 (402
bodies, findings 5 and 8), #265 (finding 7), #267 (turn enforcement on).

**Order to turn enforcement on:** findings 1, 2, 4 and 6 in the backend
(built, #262); the app handles every 402 body (the upsell moments, issue list
in §10; #264, #681, #682, #1692); grants for testers (§6.2: the admin page,
plan links and the beta code's year of Pro); a week of
`entitlement_would_block` logs; then `ENTITLEMENT_ENFORCE=true` with the 1.0
release (mz, 2026-12-13, ADR 0092).

## 7. App behavior

- **Active:** sync runs, the connector works, agents run.
- **No account (local mode, ADR 0077):** the app is the full free app on
  one device. It stores no account id, writes every change to the local
  store and queues it in the outbox, and never syncs. Server features
  (agents, another device, sharing) show one quiet entry point each, with the
  `noAccount` copy, never a modal on launch. Signing in keeps the local
  rows and sends the outbox to the account.
- **Free account:** sync runs within the free limits (§3). At a limit the app
  shows the upsell for that moment (§3.2) and nothing else.
- **Lapsed:** the account falls back to the free limits. The two most recently
  used devices keep syncing; the others keep their local data and stop
  syncing (ADR 0023). Local data stays on every device and stays fully editable. Lapsing never deletes tasks: after 12 months the server
  deletes only attachment bytes and change-log rows past the free window,
  after a warning mail (§6.4, finding 3). Re-subscribing resumes sync with the server
  copy as the base and pushes local edits on top (the normal op queue).
- The app never deletes local data because a subscription ended.
- Agents and links stop at expiry. Open agent claims return to the user.

### 7.1 The paywall

One sheet, **the plan sheet** (`SeptenaPlusSheet`), is the only place that
sells Plus and Pro in the app (ADR 0059). It opens only from a tap, never on
launch and never on a timer.

**Where it opens from:**

- "See Plus" or "See Pro" on an upsell moment (§3.2), including the memory
  edge (`history_edge`) and the sharing limit (`share_people`).
- Settings ▸ Septena Plus (`SeptenaPlusPane`): "See Plus" before a plan,
  "See Pro" on Plus, "Manage Subscription" on Pro or a store subscription
  with nothing above it.

**Each upsell moment shows once per account.** The "shown" mark syncs with
the account's other settings, so a second device does not repeat it. After
that the moment stays as a quiet line where the limit is (the device row,
the memory edge, the file row, the people row), never as a new prompt.

**How it sells (in the order a reader decides):**

1. **Why it opened.** The moment's title and detail come first. With no
   moment, the plan name and the ladder headline.
2. **Which plan.** A Plus / Pro picker. The sheet opens on the plan that
   answers the moment (`upsells[].plan` in `plans.json`). An account on
   Plus sees only Pro, as an upgrade.
3. **What changes.** The plan's card line, then its card rows (devices,
   memory, people, files). A value that differs from the account's plan
   today is bold in the accent; one that stays the same is quiet.
4. **The price.** StoreKit lists the picked plan's two products, annual
   first. When the store says the person is eligible for the yearly plan's
   free week, the purchase button says so, and three lines under the plan
   give the timeline: today free, the first charge day and the yearly price,
   and "cancel before that day and you pay nothing" (`plans.json`
   `introOffer`). A person who is not eligible sees the normal price. Under it: cancel at any time, the no-hostage promise, Restore,
   Terms, Privacy.

```text
┌───────────────────────────────────────┐
│ Not Now                Septena Plus   │
│                                       │
│  You already share with one person    │  ← the moment: title
│  Plus shares your projects with one … │    and detail
│                                       │
│  [   Plus   |▐  Pro  ▌]               │  ← opens on the moment's plan
│                                       │
│  ◉ With Pro                           │
│    For teams, with memory that keeps… │
│  Devices        All your devices      │  ← quiet: same as today
│  Agents                 No limit      │  ← bold accent: what changes
│  Files              50 GB synced      │
│  History                365 days      │
│                                       │
│  ┌─────────────────────────────────┐  │
│  │ ● €120 a year                   │  │  ← StoreKit, the picked plan
│  │ ○ €14 a month                   │  │
│  └─────────────────────────────────┘  │
│  [            Subscribe            ]  │
│  Cancel at any time in Settings.      │
│  We never hold your data back         │
│  Restore Purchases · Terms · Privacy  │
└───────────────────────────────────────┘
```

**How it is built (standard StoreKit, no custom store UI):**

- `SubscriptionStoreView(productIDs:)` for the picked plan, with the pitch
  as its marketing header, rebuilt when the plan changes. Plus and Pro are
  two levels of one subscription group (Pro level 1, Plus level 2), so the
  App Store handles upgrade, downgrade and proration.
- `.subscriptionStoreControlStyle(.picker)`. Every purchase carries
  `appAccountToken` (§5). Every word comes from `registry/plans.json`
  (`paywall`, `upsells`, `cards`, `cardRows`), so the site and every app
  say the same words. Copy goes through the humanizer skill.
- The Mac App Store build sells with the same sheet and the same products:
  the Mac is a platform of the iOS record, one subscription group (mz,
  2026-12-09, `docs/MAC_APP_STORE_SPEC.md`). The Mac download build
  (Developer ID, Sparkle) has no App Store receipt: it never shows the
  store, and opens web checkout in the browser once checkout opens
  (`PlusStore.isDirectDownload`, #683).
- The sheet reads `PlanStatus` and the entitlement source. It never decides
  the plan itself.

**The sheet by plan state:**

| State | Main action | Notes |
|---|---|---|
| No account | "Create a free account" (Sign in) | The pitch and the picked plan's prices show as information. Signing in moves the local tasks into the account. |
| Free account | Subscribe | The standard sheet. On the yearly option, the store's free week when the person is eligible. |
| Lapsed (was Plus) | Subscribe | The title reads "Welcome back". |
| Plus through Apple or a grant | Subscribe to Pro | Only Pro. Through Apple, one line says Pro starts at once and the App Store refunds the unused Plus. |
| Plus through Google Play or the web | None | The owned line, and "change your plan in the store where you bought Plus" (ADR 0026: never two purchases). |
| Pro | Manage Subscription | No prices. |

**After the purchase:**

1. `.success` with a verified transaction: the app posts the JWS to
   `POST /v1/entitlement/apple`, refreshes `PlanStatus`, then finishes the
   transaction. The sheet shows "Plus is on. Your other devices start
   syncing." and a Done button.
2. `.pending` (Ask to Buy, Strong Customer Authentication): "Waiting for
   approval." The `Transaction.updates` listener completes it later.
3. `.userCancelled`: the sheet stays as it was, with no message.
4. The server cannot be reached: the transaction stays unfinished, and the
   sheet says "Purchase received. Plus turns on when Septena reaches the
   server." The `Transaction.updates` listener that starts at launch retries
   until the server accepts it. The user never pays twice.

**Other platforms** render the same registry copy. Android: the same sheet
in Compose, buying through Play Billing. Web and Windows: the Plus page on
septena.app for the signed-in account, which opens Stripe Checkout and
returns to a thank-you page. The Windows app opens that page in the browser
(ADR 0026).

## 8. The tip jar

*(default)* Remove the tip jar from the task app. One way to pay, not two.
Keep the cosmetic supporter finish only if a subscriber gets it. The
`com.septena.cloud.support.*` products were never created in App Store
Connect, so nothing breaks. Septena Life may keep the tip jar until it moves
to the backend.

## 9. Other platforms, RevenueCat and currencies

Decided in ADR 0026 (2026-11-22) and amended in ADR 0060 (2026-11-26). One
account, one subscription (Plus or Pro, ADR 0059), bought on any store, valid
on every device.

- **Subscription backend (ADR 0060):** Standardize on **RevenueCat** (free up
  to $2,500 USD MTR, 1% above) across Apple App Store, Google Play and
  Web/Windows (Stripe / RevenueCat Web Billing). Every purchase maps to the
  Septena backend user id (`u_…`) as `app_user_id`. RevenueCat webhooks sync
  entitlement rows into the user's Durable Object `entitlements` table so the
  plan table and every server gate stay unchanged; the P0 direct Apple JWS
  verifier (`backend/src/entitlement/appleJws.ts`) is superseded once
  RevenueCat integration ships. Task data and sync traffic never touch
  RevenueCat.
- **Currencies (ADR 0060, amended 2026-12-06 in ADR 0086 & 2026-12-07 in ADR 0088):** EUR is the canonical baseline
  and **USD uses exact 1:1 numeric parity** (`€7 / €35 / €99 once` and
  `$7 / $35 / $99 once` Plus; `€14 / €140` and `$14 / $140` Pro; Pay once for Plus
  decided in ADR 0088). EU prices include VAT while US prices exclude local
  sales tax; App Store Connect and Google Play auto-equalize or PPP-adjust other
  storefronts from the EUR base.
  - **Web & Windows:** EUR and 1:1 USD via RevenueCat / Stripe; Stripe Tax
    calculates VAT and Centaur Labs OÜ files EU VAT through the One Stop
    Shop.
  - **Web checkout rail (#43, built 2026-12-05):** web, Windows and the
    Developer ID Mac download (#683) buy through one hosted RevenueCat Web
    Purchase Link, so no client links a billing SDK. The client calls
    `POST /v1/entitlement/web-checkout` with a registry price id; the server
    answers the link (`REVENUECAT_WEB_PURCHASE_URL` + `/<user id>?package_id=`
    with the price's `webPackage` from `registry/plans.json`) and refuses while
    `checkout.open` is false, when the link is not set, and when a store
    subscription (`owned_elsewhere`) or a web subscription (`owned_web`) is
    active. The pass sells on top of a subscription (ADR 0061). The RevenueCat
    webhook writes the `stripe` row. `GET /v1/entitlement/manage` answers the
    customer portal link for a web purchase (RevenueCat
    `subscriber.management_url`), or null. The Worker var holds only the
    production link: the sandbox link would let anyone buy with a test card.
  - **Android (#176, built 2026-12-05):** a copy that Google Play installed
    buys through Play Billing with the RevenueCat Android SDK (the one billing
    dependency), keyed by the account id; a move between Plus and Pro
    replaces the Play subscription with a prorated charge. The public
    `goog_` key comes from the Gradle property `septenaRevenueCatGoogleKey`
    (empty = no Play Billing). A sideloaded copy buys through web checkout.
    A copy from Play never links out of the store.
  - **Pricing page (`/pricing` and home plan cards):** Minimal inline currency
    dropdown above the plan cards showing only `EUR`, `USD`, plus the visitor's
    own local currency auto-detected via `/api/geo` (`CF-IPCountry` + daily
    edge-cached EUR FX rates) whenever outside EUR/USD. `EUR` displays
    VAT-inclusive numbers, `USD` displays exact 1:1 pre-tax numbers, and other
    local currencies show an approximate live-FX conversion from EUR.
  - **Annual price lock:** Locked in purchase currency within the same store;
    protects Septena's subscription price tier, excluding statutory tax changes.
- **No double payment:** an account on Plus or Pro from any source sees no buy
  button for the same tier anywhere, only where to manage it.
- **No checkout link out of a store app** at launch, on iOS or Android.

## 10. Phases

| Phase | Work | Exit |
|---|---|---|
| P0 | Entitlement row, Apple JWS verify, webhook, `grant` rows, middleware on `/v1` and the gateway. mz has a `grant`. | A user without a row gets 402 on sync; mz syncs. |
| P1 | Products in App Store Connect, StoreKit purchase + restore in the task app, account link, the Plus sheet (§7.1) with its registry `paywall` copy, the reverse trial, lapsed state. Remove the tip jar from the task app. | A sandbox purchase turns on sync; a sandbox expiry stops it, and local data stays. |
| P1.5 | Server side built 2026-11-22 (§6.3), except the reverse trial. Plan table and free-account limits (ADR 0010): device count, poll-only sync, history windows, local-only attachments, connector and agent caps, reverse trial, upsell moments (§3.2). | A free account syncs 2 devices (ADR 0077); a third device stays local and shows the upsell; a paid account lifts every limit. |
| P2 | Free-mode audit: every free feature works with no account and no network. | Fresh install, airplane mode, every free feature works. |
| P3 | Stripe for the web client and Windows (ADR 0026): Checkout, customer portal, webhooks, Stripe Tax. | A web purchase turns on sync on iPhone. |
| P4 | Google Play Billing with the Android app (ADR 0026): `google` source, Play Developer API, real-time developer notifications. | A Play purchase turns on sync on Mac. |

**P1 status (2026-11-22).** Built in code: the reverse trial on the server
(a `trial` entitlement row written once at the first sign-in, `trialEndsAt`
on `GET /v1/entitlement`), `PlusStore` (purchase with `appAccountToken`,
the `Transaction.updates` listener from launch, Restore Purchases, finish
only after the server answered), the Plus sheet (`Septena/App/SeptenaPlusSheet.swift`)
with its registry `paywall` copy, the plan states in `PlanStatus` (trial,
lapsed, source), and a local StoreKit file (`Config/Septena.storekit`) on
the `Septena` and `SeptenaMac` schemes. Upsell moments built in the app
(2026-11-22): `second_device` and `trial_end` as Today notices (at most one
at a time, trial_end first), `history_edge` as a quiet last line under a
task's history (`/v1/changes` sends `upsell: "history_edge"` only on the
free plan with hidden rows). The sheet adds "Sync This Device" for
`second_device` (`POST /v1/entitlement/device`), and Settings ▸ Septena
Plus keeps that line after the notice is gone. "Once per account" is the
synced setting `upsellsSeen`. `file_elsewhere` shows in a task's
attachments on a plan without file sync; on Plus or Pro the same row shows a
neutral syncing line. `share_create` is the 402 line when a free account
creates a shared project. `connector_cap` is the MCP tool's neutral line at
the abuse cap. The connected-agent count only logs on the server for now (#445).
The App Store Connect products do
not exist yet; `checkout.open` stays false until they do. The Mac sells
through the Mac App Store build (`SeptenaMacStore`, ADR 0026).

P0 can start after roadmap M1 phase 0 (backend auth exists). P1 must ship
before any public release that uses the backend.

## 11. Open questions for mz

| Question | Default |
|---|---|
| Monthly and annual price | Decided 2026-11-19: €5 / €40. Raised 2026-11-22 to €7 / €60. Pro added 2026-11-26 (ADR 0059). Updated 2026-11-27 to thematic multiples of 7 with 1:1 EUR=USD parity: Plus €7/€70 ($7/$70), Pro €14/€140 ($14/$140) (ADR 0060). Amended 2026-12-06 (ADR 0086): Plus €7/€35 ($7/$35) with €7 monthly anchor, Pro €14/€140 ($14/$140), with PPP tiers outside EUR/USD |
| Web payment provider & subscription backend | Decided 2026-11-22: Stripe, not a merchant of record (ADR 0026). Amended 2026-11-26/27: standardize on RevenueCat across Apple, Google Play and Web/Stripe, EUR baseline + 1:1 USD parity (ADR 0060) |
| Terms of Use | Septena's own terms at https://septena.app/terms (`registry/plans.json` `legal.terms`), linked from every plan screen on every platform (#1592). Updated 2026-12-13 (#1569): this row said Apple's standard EULA |
| Trial | Decided 2026-12-13 (ADR 0091 §4): no reverse trial; the stores run a 7-day free trial on the yearly plans for new subscribers. Was 14 days of reverse trial (2026-11-19). |
| Does the watch need the subscription? | No, it syncs through the paired phone |
| Is the hosted Claude connector paid? | Yes, it runs on our server |
| Lifetime / one-time product | Pay once for Plus at €99 / $99 (Plus only; Apple/Play/Web Non-Consumable `com.septena.tasks.sync.plus.once`, `expiresAt = null`), framed honestly as hosted sync while Septena operates and paired with free export + Cloudflare self-hosting (ADR 0011, ADR 0088, superseding ADR 0061) |
| Family Sharing | Off at launch |
| How long the server keeps a lapsed user's data | Tasks: always (it is a free account). Attachment bytes and old history: 12 months, with a warning mail first (§6.4) |
| Tip jar in the task app | Removed |
| Early TestFlight access as a subscriber perk | Yes |
| Does the code stay open source? | Yes; the paid product is the hosted service |
| Free server tier | Decided 2026-11-20: yes, a free account with limits (ADR 0010) |
| Attachments on the free account | Decided 2026-11-20: none on the server; files stay on the device that added them |
| Recently Deleted on Plus vs the 90-day tombstone window (§3.1) | Decided 2026-11-22: Plus keeps Recently Deleted 90 days |
| A free account's third device (second before ADR 0077): take a slot at sign-in (ADR 0023) or stay local and offer the move (§3.2) | Default 2026-11-22: stay local, offer the move (§6.3) |
| Does a web app session count as one of the free account's 2 devices? | Default 2026-12-04 (ADR 0077): yes, like any device. The watch and the orb do not count. |
| Is the device limit enforced? | Default 2026-12-04 (ADR 0077): it keeps the state of every other limit (log only today). Switching enforcement on is mz's call. |
| Limit values ("a few" connector writes, agent runs, hosted-AI allowance) | Decided 2026-11-24 (ADR 0036): 1 connected agent on a free account, 3 on Plus, and a 500-writes-a-day abuse cap on a free account. No hosted AI (decided 2026-11-22: users bring their own Claude). The values live in `registry/plans.json` `limits` (generated to `PLAN_LIMITS` for the backend) |
