# 0074. The backend scales by sharding its global objects

- Status: accepted (2026-12-02)
- Date: 2026-12-02
- Deciders: Claude (engineering lead), for mz to overrule

## Context

The task backend is one `TaskStore` Durable Object (SQLite) per user, one
`ProjectStore` per shared project, and R2 for files (ADR 0002, 0004). Load
from users does not meet in one place. A review on 2026-12-02 found four
places where it does:

- `AccountStore` is one object named `global`. It holds the identity table
  (`provider:subject` to `userId`), email sign-in codes, agent-signup limits,
  avatars, the admin account index, Plus links, beta codes and metric days.
  Every sign-in and every signup goes through it. One Durable Object runs
  one request at a time.
- `SupportStore` is one object for all support conversations.
- IP rate limits (`noteIpRateEvent`) read a KV key, add one and write it
  back. Two parallel requests read the same count. The limit leaks under a
  burst.
- No limit exists per account or per token. A runaway client or agent can
  drive one user's object without a cap.

Two more limits are not about the request path. The hourly sweep reads at most
400 account summaries an hour, so it covers 9,600 accounts a day against a
20-hour refresh target. The repo has no load test and no stated capacity
target.

## Decision

1. **Shard the identity path.** A new `IdentityStore` class holds identities,
   email codes and agent-signup limits. There are 64 shards. The shard is the
   first 6 bits of SHA-256 over the lookup key: `provider:subject`, or the
   normalized email. 64 is fixed. Changing it needs a new ADR, because every
   key moves.
2. **Reverse lookups move to the user.** `listIdentitiesForUser`,
   `unlinkIdentity` and `deleteIdentitiesForUser` need the keys of one user.
   The user's `TaskStore` records those keys. The shards stay a pure
   key-to-user map.
3. **Avatars leave the global object.** An avatar is per-user data. It moves
   into the user's `TaskStore` (the photo bytes stay in R2).
4. **`AccountStore` keeps the admin and beta data only**: account index, Plus
   links, beta codes, metric days. These are low-traffic and read by the admin
   page. It stays one object.
5. **Migration is dual-read, then backfill, then cut.** The new class gets its
   own migration tag. Reads try the shard first and fall back to
   `AccountStore`. A backfill copies rows. A later deploy removes the
   fallback. No sign-in fails during the move.
6. **Limits use Durable Object counters, not KV.** IP limits and a new
   per-account request budget count in an object, so the count is exact. A
   self-hosted backend (ADR 0011) needs no extra Cloudflare product. The
   per-account budget starts as log-only, like `ENTITLEMENT_ENFORCE`
   (`limit_would_block`), and refuses after we read the numbers.
7. **State a capacity target and test it.** The design target is 100,000
   accounts, a burst of 100 sign-ins a second, and 10 sync pushes a second on
   one account. The numbers are a starting point for mz to overrule. A load
   script and `docs/BACKEND_CAPACITY.md` record what the backend does against
   them.
8. **The sweep scales with the account count.** Its batch size follows the
   number of accounts, and it stops listing KV after the first seed.

`SupportStore` stays one object until its queue shows load. Traffic there is
a few messages a day.

## Consequences

- Sign-in burst load spreads over 64 objects.
- One sign-in touches one shard plus the user's `TaskStore`. It no longer
  waits behind admin, beta and avatar work.
- Account deletion and identity unlinking touch the user's `TaskStore` and
  each shard that holds one of the user's keys.
- A second migration tag, a backfill script and a fallback path exist for a
  while. The fallback is removed in the last step.
- The 64-shard count is hard to change. At 100,000 accounts a shard holds
  about 1,600 identities, so the count has room.
- The per-account budget can refuse real traffic. It stays log-only until the
  numbers are read.

## Progress

- 2026-12-04, S6 (#1175): `head_sampling_rate` stays 1. `logEvent` samples
  routine info events at `LOG_INFO_SAMPLE_RATE` (now "1"); errors,
  `*_would_block`, `*_blocked`, `*_conflict`, 5xx and `account_sweep` always
  log. `account_sweep` now carries `durationMs`, `finishedAt` and
  `saturated`. Alert rules are in `backend/README.md` "Observability".
  Open: mz sets the alerts and the notification target in the Cloudflare
  dashboard; set the rate to "0.1" at volume.
- 2026-12-04, S3 (#1172): IP limits count in 64 `RateLimitStore` shards
  (migration tag `v7-rate-limit-store`), shard = first 6 bits of SHA-256 over
  the IP, so the count is exact. The per-account request budget counts in the
  account's `TaskStore` on `/v1` and `/mcp`: 1,200 requests per 60 seconds,
  log-only (`limit_would_block`) until `REQUEST_BUDGET_ENFORCE` is "true".
  Open: read the would-block events, then decide on enforcement.
- 2026-12-04, S1 phase 1 (#1170): `IdentityStore` (64 shards, migration tag
  `v6-identity-store`), writes to the shard, dual-read with fallback to
  `AccountStore`, delete across both stores, key lists in `TaskStore`, the
  backfill route and script. New identity rows are also copied to
  `AccountStore` until the fallback goes, so a rollback finds every account.
  Open: run the backfill in production, then remove the fallback and the copy.
- 2026-12-03, S2 (#1171): avatars in `TaskStore`.
- 2026-12-03, S4 (#1173): the account index sweep scales with the account count.

## Links

ADR 0002, 0004, 0010, 0011, 0016, 0058; `backend/src/store/AccountStore.ts`,
`backend/src/admin/accounts.ts`, `backend/src/shadow/oauth.ts`
