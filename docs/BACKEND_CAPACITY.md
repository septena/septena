---
verified: 2026-12-04
owns:
  - backend/scripts/load-test.mjs
---

# Backend capacity

Status: current. Source: [ADR 0074](adr/0074-backend-scales-by-sharding-global-objects.md) section 7 (#1174).

This doc states what the backend must carry, how a person measures it, and
what each run found. The numbers in the targets table are a starting point
for mz to overrule.

## Targets

| Target | Value | Objects it loads |
|---|---|---|
| Accounts | 100,000 | One `TaskStore` per account. 64 `IdentityStore` shards hold about 1,600 identities each. |
| Sign-in burst | 100 sign-ins a second | 64 `IdentityStore` shards, 64 `RateLimitStore` shards, then the account's `TaskStore`. |
| Sync push on one account | 10 pushes a second | That account's `TaskStore`. One object takes all of them. |

## Method

The load script is `backend/scripts/load-test.mjs`. It uses plain Node and
needs no install.

Never run it against production. The script refuses `api.septena.app` and
every `*.septena.app` host. There is no override. The target has no default:
pass `--target` or set `LOAD_TARGET`. Run it only against `wrangler dev` or
against a separate Cloudflare account with its own copy of the Worker, its
own KV namespaces and its own secrets. A person creates and deploys that
account. The script does not touch any Cloudflare account.

Phases:

| Phase | What it does | Needs |
|---|---|---|
| `signin` | A burst of `POST /v1/auth/email/start`, one distinct address per request. | Nothing. |
| `push` | One account: pushes (one task upsert each) and pulls (`GET /v1/sync/pull`) at the same time. | One access token. |
| `many` | `--accounts` accounts in parallel, each pushing and pulling. | One access token per account. |

Each phase prints one JSON line: requests sent, achieved rate, latency p50,
p95, p99 and max, the count per status, the first 429 (a limit refusing on
purpose) and the first failure. The first failure is the first 5xx answer or
network error. It names the route and the Durable Object that route touches.
A run reports that object as the first object that fails.

### Command

From `backend/`, in a terminal with `wrangler dev` running (`pnpm dev`):

```sh
node scripts/load-test.mjs --target http://localhost:8787 --phase signin --rate 100 --seconds 10 --spread-ips
node scripts/load-test.mjs --target http://localhost:8787 --phase push --rate 10 --pull-rate 10 --seconds 30 --tokens-file tokens.json
node scripts/load-test.mjs --target http://localhost:8787 --phase many --accounts 200 --rate 10 --pull-rate 1 --seconds 30 --tokens-file tokens.json
```

### Facts a person must know before a run

- **No local sign-in without mail.** Email sign-in mails a code and stores
  only its hash. Apple sign-in needs a real identity token. No dev path mints a
  session. The `signin` phase therefore measures the start endpoint only. It
  cannot finish a sign-in. The `push` and `many` phases need access tokens that
  a person makes on the test account (sign in once per account, or mint the
  tokens from the test account's own `SESSION_SIGNING_KEY`). An access token
  lives 1 hour. Put the tokens in a JSON array in a file that stays out of git.
- **The IP limit shapes the burst.** One IP may start 20 email codes in 10
  minutes (`src/api/emailSignIn.ts`). A burst from one machine reaches 429 after
  20 requests. `--spread-ips` sends a distinct `CF-Connecting-IP` per request
  so the burst looks like many clients. Only `wrangler dev` honours it: the
  Cloudflare edge overwrites that header. On a Cloudflare test account the 429
  is the correct result, and the first refusal row records it.
- **The send binding sends mail.** On a Cloudflare test account every start
  request that passes the limits calls `env.EMAIL.send` for an
  `example.test` address. Check the account's email sending limits first.
- **The request budget.** One account may make 1,200 requests in 60 seconds
  (20 a second), log-only (`REQUEST_BUDGET_ENFORCE = "false"`). The `push` phase
  at 10 pushes and 10 pulls a second reaches that number. Read the
  `limit_would_block` events after the run. They are expected here.
- **Local runs are not production.** Miniflare runs every object in one
  process on one machine. Its numbers show that the code works under
  parallel requests. They show nothing about Cloudflare's limits.

## Cloudflare limits that apply

Read from Cloudflare docs, verify. Date: 2026-12-04. The author could not
browse. These values come from memory of the Cloudflare docs. A person must
check each one against the live docs and the account's plan, then fill the last
column. Do not use a row as a fact before then.

| Limit | Value as remembered | Applies to | Verified by, date |
|---|---|---|---|
| Durable Object requests per object | About 1,000 a second soft limit for one object | `TaskStore` at 10 pushes and pulls a second per account has room. A shard sees its share of the sign-in burst. | TODO |
| Durable Object requests per account | No fixed cap. Overload shows as errors on single objects | All stores | TODO |
| SQLite-backed Durable Object storage | 10 GB per object | `TaskStore`, `IdentityStore`, `RateLimitStore` | TODO |
| Durable Object CPU per request | 30 seconds default | Push of many ops | TODO |
| KV writes to the same key | 1 a second | `STATE`, `TOKENS`, `CLIENTS` namespaces: any key that two requests write in one second | TODO |
| KV writes per namespace | No fixed cap on distinct keys | Same | TODO |
| Worker subrequests per request | 1,000 on a paid plan, 50 on the free plan | Each Durable Object call and each KV call counts as one | TODO |
| Simultaneous open connections per Worker request | 6 | Fan-out in one request, for example the account delete across shards | TODO |
| Email sending | Plan limits apply | `EMAIL` binding for sign-in codes | TODO |

## Results

No run is recorded yet. The numbers below must come from a run a person did
with the script above. Do not copy numbers from another source.

Run attempt, 2026-12-04, local `wrangler dev --local` (Miniflare): not
started. `wrangler dev` failed at the build step: esbuild could not resolve
`qrcode-generator` (the module is not in the worktree's `node_modules`, and
`tsc --noEmit` reports the same missing module on main). The run needs
`pnpm install` in `backend/`, which the author did not do. No number was
measured.

Local rows use the label "local wrangler dev (Miniflare), not representative of
production limits".

| Date | Where | Phase | Rate | Seconds | p50 / p95 / p99 ms | Statuses | First refusal (429) | First object that fails |
|---|---|---|---|---|---|---|---|---|
| not yet run | local wrangler dev | signin | 100 a second | 10 | | | | |
| not yet run | local wrangler dev | push | 10 pushes, 10 pulls a second, one account | 30 | | | | |
| not yet run | local wrangler dev | many | 200 accounts, 10 pushes and 1 pull a second each | 30 | | | | |
| not yet run | Cloudflare test account | signin | 100 a second | 10 | | | | |
| not yet run | Cloudflare test account | push | 10 pushes, 10 pulls a second, one account | 30 | | | | |
| not yet run | Cloudflare test account | many | 200 accounts, 10 pushes and 1 pull a second each | 30 | | | | |

The 100,000-account target is not a request rate. Test it by seeding the
test account with that many identities and `TaskStore` objects, then run the
`signin` and `many` phases against it. The script does not seed accounts yet.

## What a person runs

1. In `backend/`, run `pnpm install` so `qrcode-generator` resolves. Put a
   throwaway `SESSION_SIGNING_KEY` (32 bytes, base64) in `.dev.vars`. That file
   is not in git.
2. Start `pnpm dev`.
3. Make access tokens for the accounts the `push` and `many` phases need.
4. Run the three commands in "Command". Add one row per run to the table, with
   the date and the label for a local run.
5. For the Cloudflare test account: deploy a copy of the Worker there, check
   each row in the limits table, then run the same commands with its URL.
