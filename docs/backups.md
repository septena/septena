# Backups

Status: accepted (#1197, 2026-12-03). Rules: michellzappa/factory
`standards/operations.md` §3. Code: `backend/src/backups/`. Commands:
`backend/scripts/backup.mjs`.

## What runs

- The hourly backend cron (minute 17, `src/scheduled.ts`) runs it. From 03:00 UTC each tick
  backs up the day's objects that are not in the bucket yet (at most 300 per
  tick) and records them in `backups/<day>/progress.json`.
- When every object is in, the tick writes the KV dumps, copies the
  attachment bytes and then writes `backups/<day>/manifest.json`. A day is
  complete only when its manifest exists. The manifest holds the objects and
  rows per store, the keys per KV namespace, and per object its row count per
  table and the SHA-256 of its file.
- Each Durable Object writes its own backup (`backupTo`): every table in
  `sqlite_master` as JSON, so a table that a later migration adds is in the
  backup without a code change.
- A shared project is backed up before the member's TaskStore. A member counts
  as done only when its projects are done.
- Bucket: `septena-backups` (location hint ENAM; the production bucket
  `septena-attachments` is WEUR). Lifecycle rule `expire-30d` deletes objects
  under `backups/` after 30 days.
- Failure kinds (log line `{"evt":"failure","kind":...}` in Workers
  Observability):
  - `backup`: an object or the KV/manifest step failed in a tick, the bucket is
    not bound, or no manifest completed in the last 36 hours.
  - `restore_test`: a restore test found a difference.

### Layout of one day

| Key | What |
| --- | --- |
| `backups/<day>/tasks/<userId>.json` | One TaskStore |
| `backups/<day>/projects/<shareId>.json` | One ProjectStore (shared project) |
| `backups/<day>/accounts/global.json` | The AccountStore |
| `backups/<day>/support/global.json` | The SupportStore |
| `backups/<day>/kv/TOKENS.json`, `kv/CLIENTS.json` | KV keys and values |
| `backups/<day>/attachments/<key>` | A copy of each attachment object |
| `backups/<day>/progress.json` | Objects saved so far |
| `backups/<day>/manifest.json` | Written last: counts per store |

## Inventory

Every store in `backend/wrangler.toml`.

### Recoverable (in the daily backup)

| Store | What it holds |
| --- | --- |
| DO `TaskStore` (one per user) | Tasks, areas, projects, conversations, settings, sessions, entitlements, the change log |
| DO `ProjectStore` (one per shared project) | The shared rows and the members |
| DO `AccountStore` (one) | Identities (provider to userId), the account index, Plus links, beta invites, avatars, metric days |
| DO `SupportStore` (one) | Support conversations and the queue to Starlings |
| KV `TOKENS`, prefixes `trial-used:`, `ent-aat:`, `ical:` | Trial markers, App Store purchase token to userId, calendar feed token hash to userId |
| KV `CLIENTS` | OAuth client registrations of the MCP connector |
| R2 `septena-attachments` | Attachment bytes (copied whole each day) |

### Made again (not in the backup)

| Store | Why |
| --- | --- |
| KV `TOKENS`, every other prefix (`api-refresh:`, `v2:access:`, `v2:refresh:`, `v2:family:`) | Session and OAuth tokens. A lost token means a new sign-in. They are secrets, so they stay out of the bucket. |
| KV `STATE` | Rate-limit counters, OAuth and OIDC state, web socket tickets, caches. Each expires within hours. |
| DO `PairingStore` | One object per pending pairing code, live for minutes. |

### Not recoverable

| Store | What a person loses |
| --- | --- |
| D1 `SIGNUPS` (`septena-signups`, owned by `septena/site`) | Website signups. D1 Time Travel covers 30 days in this account, but not the loss of the account. No export to R2 yet. |

Outside `backend/`: the community worker's D1 `septena-community` and its KV
namespaces have Time Travel only.

## Restore

- One object into a throwaway object (checks it and wipes it, touches no
  production data):
  `node scripts/backup.mjs restore <day> TaskStore <userId>`
- One object over the live one (overwrites it; the route asks for the id
  twice): `node scripts/backup.mjs restore <day> TaskStore <userId> --live`.
  An app that synced after the backup pulls the old state; its later edits
  push again.
- KV: read `backups/<day>/kv/<NAME>.json` and write its `entries` with
  `wrangler kv bulk put --namespace-id <id> --remote`.
- Attachments: copy `backups/<day>/attachments/<key>` back to `<key>` in
  `septena-attachments` with `wrangler r2 object get` / `put`.

## Restore test

`node scripts/backup.mjs restore-test [--day YYYY-MM-DD] [--limit N]` restores
the newest manifest's global objects and the first N (default 25) TaskStores
and ProjectStores into throwaway objects (`restore-test:<uuid>`), compares the
row counts per table and the row checksums with the manifest, and wipes each
throwaway object. It also checks each KV dump's SHA-256 and key count and the
number of attachment copies. Run it every quarter, after a major upgrade and
before an account move.

| Date | Day restored | Result |
| --- | --- | --- |
| 2026-12-03 | 2026-12-03 (first run, started with `backup.mjs run` after the deploy) | Passed. 7 objects restored into throwaway objects, every row count and row checksum equal: TaskStore 4 objects / 36,702 rows, ProjectStore 1 / 225, AccountStore 1 / 40, SupportStore 1 / 2. KV TOKENS 13 keys and CLIENTS 92 keys, checksums equal. Attachments 2 of 2. |

## Gaps

- The backup is not encrypted (the standard asks for `age` with two key
  holders). The bucket is private to the Septena account.
- The bucket is in the same Cloudflare account as production. A lost account
  loses both. The location hint only puts it in another region.
