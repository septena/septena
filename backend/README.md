# septena-mcp-gateway

Cloudflare Worker for the Septena task backend, at `api.septena.app`:

- `/v1/*` — the task backend API the apps sync with (docs/SEPTENA_BACKEND.md
  in the app repo).
- `/mcp` — the Septena tasks MCP connector (`src/shadow/`). Claude reads and
  writes the user's tasks in their `TaskStore` Durable Object. The user pairs
  it from the Septena app or signs in by email on `/oauth/authorize`
  (`/oauth/*`, `/.well-known/*`). An agent that cannot run browser OAuth
  uses an agent key (`sk1.`, #86, `POST /v1/access/keys`) or creates/connects
  an account with human email confirmation (`POST /v1/agent/signup/start`,
  `/agent/confirm/:token`, `POST /v1/agent/signup/poll`, ADR 0056).
- `/skill.md` — the agent brief for the task tools.
- `/health` — returns `200` JSON `{ ok: true, commit }` (`Cache-Control: no-store`). `.github/workflows/backend.yml` stamps the deployed git commit SHA into `src/buildInfo.ts` via `scripts/stamp-build-info.mjs` before `wrangler deploy` so post-deploy checks can verify the live revision; local dev defaults to `"dev"`.

**2026-11-20: the CloudKit connector on `mcp.septena.app` is decommissioned.**
Its code (CloudKit client, Apple web-auth token flow, life-data tools) was
deleted; the history keeps it. Any request that still reaches the Worker under
that host gets `410 Gone`. LEARNINGS.md is mostly about that connector.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Routes. |
| `src/api/` | `/v1` API, Sign in with Apple, app sessions. |
| `src/admin/` | The admin page at `/admin` (ADR 0043): counts only, behind Cloudflare Access. `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.toml` turn it on. |
| `src/store/` | `TaskStore` Durable Object (SQLite), columns, ops. `ProjectStore`: one per shared project. |
| `src/shadow/` | The MCP connector: handler, pairing OAuth, tokens, writes, agent loop. |
| `src/tools/` | Task tool definitions (`taskTools.ts`), view rules (`taskShared.ts`), pure write logic (`writeTasks.ts`). |
| `src/rpc.ts`, `src/protocol.ts` | JSON-RPC envelope, dual-era MCP protocol. |
| `src/limits/` | IP rate limits (`ipLimits.ts`, counted in `RateLimitStore`) and the per-account request budget (`requestBudget.ts`). |
| `src/backups/` | The daily backup of every Durable Object, the kept KV keys and the attachments to R2 `septena-backups`, and the restore (app repo `docs/backups.md`, `scripts/backup.mjs`). |

## Production deploy

`wrangler.toml` has no `[env.production]` block: its top-level config IS
production (custom domain `api.septena.app`, the KV namespaces, the
`TaskStore`, `PairingStore`, `AccountStore`, `ProjectStore`, `SupportStore`, `IdentityStore` and `RateLimitStore` Durable Objects). Deploy with:

```sh
pnpm run deploy
```

`--env production` would deploy a separate, unconfigured Worker. Secrets are
set without `--env` (`wrangler secret put SESSION_SIGNING_KEY`).
To change `SESSION_SIGNING_KEY` without signing anyone out, put the old value
in `SESSION_SIGNING_KEY_PREVIOUS` first, then set the new key. Remove the old
one after 180 days. After a leak, set the new key only: every session ends.
Widget pushes (docs/WIDGETS_V2_SPEC.md §5.3): after a committed change the
store sends a data-free "content changed" push to every `kind = widget` token,
at most once per 30 seconds. Apple goes through the APNs key above. Android
goes through FCM and needs the secret `FCM_SERVICE_ACCOUNT` (the Firebase
service account JSON): `wrangler secret put FCM_SERVICE_ACCOUNT`. Without it
the Worker sends no Android push and logs one `fcm_skipped` event; Apple
widget pushes and everything else keep working.

Columns added to `src/store/columns.ts` migrate themselves on the next object
start (`addMissingColumnsSQL`); a new Durable Object class needs a
`[[migrations]]` entry.

## Lifecycle mails

ADR 0076 decision 6 and #1232. `src/api/lifecycleMails.ts` sends the welcome
from `notify@septena.app`; the text is `registry/mails.json`.

- Day 0, the welcome: once, when an account is created through any sign-in
  (`resolveOrCreateEmailAccount`, and `noteProviderSignIn` from
  `resolveProviderLogin` for Apple, Google and Microsoft).
- ADR 0091 §4 removed the reverse trial and its day-11 and day-14 mails.
  The welcome stamps `mail.welcomeSentAt` in the account's `TaskStore`
  `meta` before it sends, so it goes at most once.
- Every account with a verified address gets mail: its email sign-in, else
  the email of its last Apple, Google or Microsoft ID token, kept in the
  `TaskStore` table `mail_address` only when the token marks it verified
  (Apple's always counts, relay addresses included). An older account keeps
  it at its next provider sign-in. It is used only for these mails and goes
  with the account (ADR 0043 amendment, 2026-12-09). Beta-code members get no welcome.
- `/mail/unsubscribe/:token` (a signed `lm1.` token, one year) sets
  `mail.optOutAt`. It stays for the links in trial mails sent before ADR 0091
  §4; no mail reads the opt-out now.
- /admin, Plans: sent per mail per day, without the excluded accounts.
- Kill switch: `LIFECYCLE_MAILS` in `wrangler.toml`. Any value but `"true"`
  sends none.

Two more mails warn before a deletion (#734): `lapseWarning` and
`inactiveWarning`, sent by `sendRetentionWarning(env, userId, kind, deleteOn)`.
They are service mails: an unsubscribe and beta membership do not stop them.
The result is `sent`, `no_address` or `failed` (also with the kill switch off).
The retention sweep (#263, `src/api/retention.ts`) calls it once a day at
04:00 UTC: 30 days before the synced files of a plan that ended 12 months ago
go, or before an account with no activity for 24 months goes. It stamps the
account only on `sent`, and deletes only after a stamped warning. Switch:
`RETENTION` in `wrangler.toml` (`"dry"` logs `retention_step` events and
changes nothing; `"on"` acts). Apple relay addresses accept
mail only from a sender registered under Sign in with Apple for Email
Communication (`septena.app`, `notify@septena.app`).

## Sign-ups by source

ADR 0076 decision 7 and #1234. The site appends `ref=<page>:<placement>` to
every web app create link. The web app keeps it in sessionStorage
(`web/src/lib/signupRef.ts`) and sends it as `ref` on `POST
/v1/auth/email/verify` and `POST /v1/auth/oidc/redeem`. The backend keeps it
on `account_index.ref` only when that call creates the account; the first
value wins. Format: `[a-z0-9:_/-]`, 1 to 64 characters (`zSignupRef`).

- `src/store/funnel.ts` decides five steps from the account summary: account
  created, first agent connected, second device synced, trial ended, active
  on day 7 (seen on day 7 or later). The summary sweep (`saveSummaries`)
  counts each step once per account (`account_index.funnel` bits) into
  `funnel_days (day, ref, step, n)`, on the UTC day the step happened.
- Rows from before the funnel (NULL bits) and rows first swept more than two
  days after creation get their bits without a count. Excluded accounts
  (`ADMIN_EXCLUDED_ACCOUNTS`, the reviewer) are never counted.
- /admin, Website: "Sign-ups by source", the last 14 days per ref and per
  day. No ref reads "direct / app". Counts only, never per person.

## Identity shards

ADR 0074 §1, §2, §5 and #1170. Identities (`provider:subject` to `userId`),
email sign-in codes and agent-signup limits move from the one global
`AccountStore` to 64 `IdentityStore` objects (`shard-00` to `shard-63`). The
shard is the first 6 bits of SHA-256 over the stored identity key
(`email:<normalized>`, `apple:h_<hash>`), or over the normalized address for
codes and limits. Each user's `TaskStore` keeps the user's identity keys
(`identity_keys`), so listing, unlinking and account delete find every shard.
All callers go through `identityDirectoryFor` (`src/store/identityDirectory.ts`).

Phase 1 (now):

- Reads try the shard first, then `AccountStore`.
- A new identity goes to the shard, then the user's `TaskStore`, then a copy
  in `AccountStore`. The copy keeps a rollback safe and the admin account
  index whole.
- Codes and limits live in the shard. The first time a shard sees an address
  it imports that address's rows from `AccountStore`.
- Unlink and account delete remove the rows from both stores.
- Without the `IDENTITY_STORE` binding, every call goes to `AccountStore`.

The backfill copies the rows written before the shards. Run it once after the
deploy that adds `IdentityStore` (`v6-identity-store`), from `backend/`:

```sh
node scripts/identity-backfill.mjs
```

It calls `POST /v1/admin/identity-shards/backfill` (the `ADMIN_TOKEN` gate)
one page at a time. A shard row that exists wins, so a second run is safe. A
stopped run prints the flag to resume with. `conflicts` greater than 0 means a
shard holds a key for another user than `AccountStore` does: read the
`identity_backfill_conflict` log events before the next phase.

Later phases: remove the fallback reads and the `AccountStore` copy, then
drop the identity tables from `AccountStore`. Do not remove the fallback
before the backfill reports 0 conflicts.

## Rate limits and the request budget

ADR 0074 §6 and #1172.

- **IP limits** (device sign-in, connector reviewer, email sign-in, OIDC
  start, agent signup, support intake) count in 64 `RateLimitStore` objects
  (`v7-rate-limit-store`). The shard is the first 6 bits of SHA-256 over the
  IP. One call reads and writes a counter, so the count is exact under
  parallel requests. The limits and the answers did not change. Without the
  `RATE_LIMIT_STORE` binding the counters stay in KV `STATE`, as before. The
  counters end with their window, so the objects are not in the backup.
- **Request budget**: 1,200 requests per account per 60-second window, on
  `/v1` (every route behind a bearer token) and `/mcp`. The count lives in
  memory in the account's `TaskStore` and rides on the session check each
  request already makes. Agent keys and KV tokens count with one extra call,
  after the response while the budget is log-only.
- `REQUEST_BUDGET_ENFORCE = "false"` (now): an account over budget logs one
  `limit_would_block` event per window (`userId`, `route`, `count`) and
  nothing is refused. `"true"`: over budget answers 429
  `too_many_requests` with `Retry-After` (seconds to the window end) and logs
  `limit_blocked`. Read the would-block events before you flip it.

Capacity targets, the load script (`scripts/load-test.mjs`) and the run
results are in `docs/BACKEND_CAPACITY.md` (ADR 0074 §7). The script refuses
every `*.septena.app` host.

## Observability

ADR 0074 §7 and #1175.

- `head_sampling_rate` stays 1 in `wrangler.toml`. Cloudflare head sampling
  drops whole invocations at random and cannot keep errors.
- The app samples routine logs in `logEvent` (`src/util.ts`).
  `LOG_INFO_SAMPLE_RATE` (0 to 1, "1" now) is the share of routine info
  events kept. These events always log, at any rate: level `error` or `warn`,
  `account_sweep`, names ending `_would_block`, `_blocked` or `_conflict`, any event with
  `ok: false`, an `error` field or `status` 500 or more.
- Rate to set: keep "1" below about 50 requests per second sustained. Above
  that, set "0.1" in `wrangler.toml` `[vars]` and deploy. Read the
  `limit_would_block` numbers and the log bill after the change. This
  threshold is a starting point, not a measured value.
- Sweep lag: each 10-minute sweep logs `account_sweep` with `accounts`,
  `total`, `limit`, `durationMs`, `finishedAt` and `saturated` (the batch is
  full at `SWEEP_MAX_BATCH`, so the sweep may fall behind).

### Alert rules

These live in the Cloudflare dashboard (Observability > Monitors); the wrangler
login cannot create them. "Internal fault" exists since 2026-12-22 (monitor
"Septena backend: internal fault", mail to mz). The others do not exist yet
(#1175). In a monitor's SQL a log field is `attributes['code']`.

Settings, tested 2026-12-22 on a twin monitor with real refused calls: the SQL
holds its own range (`timestamp >= NOW() - INTERVAL '10' MINUTE`), it runs every
minute, the threshold is above 0 and "Average over" is 1 minute. The automatic
range covers only the last minute, so it can miss a log line that arrives late.
The mail came 7 minutes after the last event. The monitor's "Test" button sends
sample data: it proves the mail address, not the query.

| Name | Signal | Threshold | Window | Why | Where |
| --- | --- | --- | --- | --- | --- |
| 5xx rate | Worker invocations with response status 500 or more, divided by all invocations | above 2% | 10 minutes | Users see failures | Workers Observability alert (query on response status), or Notifications "Workers" error rate |
| Internal fault | Any event with `code` equal to `internal` | 1 or more | 10 minutes | A bug on our side refuses writes. The connector answers 200, so the 5xx rate stays flat (the 2026-12-19 outage) | Workers Observability alert |
| Durable Object overload | Logs with an exception message containing `Durable Object is overloaded` | 5 or more | 5 minutes | A shard takes more load than one object can serve (ADR 0074 §7) | Workers Observability alert (query on exception message) |
| Request budget pressure | Event `limit_would_block` or `limit_blocked` | 20 or more | 10 minutes | An account hits the per-account budget | Workers Observability alert |
| Sweep stopped | No event `account_sweep` | 0 events | 30 minutes | The 10-minute cron does not run | Workers Observability alert (alert on zero) |
| Sweep saturated | Event `account_sweep` with `saturated` true | 3 or more | 60 minutes | The sweep cannot keep up with the account count | Workers Observability alert |
| Sweep slow | Event `account_sweep` with `durationMs` above 120000 | 1 or more | 30 minutes | The sweep nears the Worker time limit | Workers Observability alert |

The notification target (email, Slack or PagerDuty) is set in the same
dashboard step. `account_sweep` always logs, so these alerts work at any
`LOG_INFO_SAMPLE_RATE`.

### Deploy smoke check

After "Health check" the deploy job runs `scripts/smoke-mcp.mjs` (#1926). It
calls `tasks_create`, `tasks_get`, `tasks_update` and `tasks_delete` on the
public `/mcp` endpoint, and reads `isError` in each result. A network error or
a 5xx gets at most 3 tries; `code: internal` fails at once. There is no
automatic rollback.

When the health check or the smoke check fails, `scripts/alert-mail.mjs` sends
a mail with the failed step, the commit and the run URL. It calls Cloudflare
Email Service from CI, so it works when the Worker does not.

Secrets in the GitHub environment `cloudflare-deploy`. A missing one gives a
warning and skips its step.

| Name | Value |
| --- | --- |
| `SMOKE_AGENT_KEY` | Agent key (`sk1.`) of the smoke account. It acts only as that account |
| `ALERT_MAIL_TO` | Address that gets the alert mail |
| `CLOUDFLARE_API_TOKEN` | The deploy token. The mail needs the permission "Email Sending: Edit" too |

To set up the smoke account, once:

1. Use a new address that you can read, not the reviewer demo account or a
   real account. Send `POST /v1/agent/signup/start` with
   `{"email": "<address>", "agentName": "CI smoke", "access": "write"}`.
2. Confirm in the mail, then send `POST /v1/agent/signup/poll` with
   `requestId` and `pollSecret`. The reply holds the key.
3. Sign in to the app with that address. In the settings of the agent
   "CI smoke", allow Delete. It is off by default and the script needs it.
4. Add the account id to `ADMIN_EXCLUDED_ACCOUNTS` (comma-separated, keep the
   ids that are there), so /admin does not count it. The id is the second
   dot-separated part of the key, base64url decoded.
5. Save the key as `SMOKE_AGENT_KEY`.

To test the mail, set the environment variable `SMOKE_FORCE_FAIL` to `true`,
run the deploy job again, then delete the variable.

## Protocol revisions

The gateway is **dual-era** (`src/protocol.ts`), serving both shapes of MCP on
the one `/mcp` endpoint:

- **Modern — `2026-07-28`.** Stateless. No handshake: every request declares
  its protocol version, client identity, and capabilities in `params._meta`,
  mirrored into `MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` headers that
  the server validates against the body (mismatch ⇒ `400` + `-32020`). Results
  carry `resultType: "complete"` and `_meta` `serverInfo`; `tools/list` carries
  `ttlMs` + `cacheScope`. `server/discover` is implemented, as the spec
  requires.
- **Legacy — `2025-11-25` and earlier.** The `initialize` /
  `notifications/initialized` handshake, answered as before.

**Do not delete the legacy path.** Claude's connector has not shipped modern
support, so a modern-only gateway would take the live connector offline the day
it deploys. The era is decided per request from how the client opens, which is
what the spec prescribes for a dual-era server.

We never implemented sessions (`Mcp-Session-Id`), the GET stream, SSE
resumability, roots, sampling, or logging — so the removals and deprecations in
`2026-07-28` cost this gateway nothing.

`tools/list` is served `cacheScope: "private"`.

## Agent loop

The task connector serves five agent-loop tools (`src/shadow/agent.ts`, app repo ADR 0008):

| Tool | Does |
|---|---|
| `tasks_claim(id, agent, ttlMinutes?, why?)` | Takes or renews a lease (30 min default, 240 max). Refusals name the rule: `paused`, `stopped`, `your_turn`, `held`, `budget`, `terminal`, `closed`. |
| `tasks_release(id, agent, why)` | Ends the agent's own claim; `why` goes to the log. |
| `tasks_agent_events(since?, limit?)` | Pointer events with a cursor: `assigned`, `user_turn`, `stopped`, `resumed`, `paused`, `unpaused`, `do_started`, `do_ended`. |
| `tasks_activity(id?, limit?)` | The change log in words, with reasons. |
| `tasks_history(id, limit?)` | One task's changes, newest first: who (you or Claude), the op, and each field's before and after. |

The rules are enforced in `TaskStore`, so they hold for every caller:

- A question from the agent (a provider turn with `questions`, or the legacy
  `options`) releases its claim. The store checks `questions` and `answers`
  (ADR 0071, `src/store/turnQuestions.ts`) and writes the legacy fields from
  them.
- `convo.stoppedAt` and the `agentsPaused` setting are written by app actors
  only. While a task is stopped, every `mcp:` write to it is refused.
- A human turn from the app sets `runsSinceUser` to 0. The 6th fresh claim
  without one is refused (`budget`).
