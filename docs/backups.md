---
verified: 2026-12-05
owns:
  - backend/src/backups
  - backend/scripts/backup.mjs
  - backend/src/backups/crypto.ts
  - backend/wrangler.toml
  - backend/src/backups/remote.ts
---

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
- Every file except `progress.json`, `manifest.json` and `remote.json` is
  encrypted to mz's public key before it is written (see Encryption).
- After the manifest, the tick copies the day to the off-site bucket in a
  second Cloudflare account (see Second account). A copy that failed, or a day
  whose credentials came later, is copied on the next tick.
- Failure kinds (log line `{"evt":"failure","kind":...}` in Workers
  Observability):
  - `backup`: an object or the KV/manifest step failed in a tick, the bucket is
    not bound, `BACKUP_PUBLIC_KEY` is not set (no plain backup is written),
    the off-site copy failed, or no manifest completed in the last 36 hours.
  - `backup_remote_skipped`: the day is complete, but the three
    `BACKUP_REMOTE_*` secrets are not set, so no off-site copy was made.
  - `restore_test`: a restore test found a difference.

### Layout of one day

| Key | What |
| --- | --- |
| `backups/<day>/tasks/<userId>.json` | One TaskStore |
| `backups/<day>/projects/<shareId>.json` | One ProjectStore (shared project) |
| `backups/<day>/accounts/global.json` | The AccountStore |
| `backups/<day>/support/global.json` | The SupportStore |
| `backups/<day>/identities/shard-NN.json` | One of the 64 IdentityStore shards (`shard-00` to `shard-63`, ADR 0074) |
| `backups/<day>/kv/TOKENS.json`, `kv/CLIENTS.json` | KV keys and values |
| `backups/<day>/attachments/<key>` | A copy of each attachment object |
| `backups/<day>/progress.json` | Objects saved so far (plain) |
| `backups/<day>/manifest.json` | Written last: counts per store, ids, checksums (plain) |
| `backups/<day>/remote.json` | The day is in the off-site bucket (plain) |

## Encryption

Format `sbk1`, in `backend/src/backups/crypto.ts`. Web Crypto only, no
dependency. `age` was not used: it needs ChaCha20-Poly1305, which Web Crypto
does not have.

- File: `"SBK1"` (4 bytes) | ephemeral X25519 public key (32) | IV (12) |
  AES-256-GCM ciphertext with its 16-byte tag.
- Each file gets a new ephemeral X25519 key pair. The AES key is
  HKDF-SHA256 over the X25519 shared secret, with salt = ephemeral public key
  | recipient public key and info = `septena-backup-v1`. The GCM additional
  data is the first 36 bytes.
- The manifest's SHA-256 values are over the stored (encrypted) bytes.
- Keys: `sbk1-public:<x>` and `sbk1-secret:<d>:<x>`, with `x` and `d` the
  base64url fields of the X25519 JWK.
- The public key is the Worker var `BACKUP_PUBLIC_KEY` in
  `backend/wrangler.toml`. The secret key is in mz's login Keychain, service
  `septena-backup-key`, account `mz` (made 2026-12-03). It is never on
  Cloudflare. Read it with
  `security find-generic-password -s septena-backup-key -a mz -w`.
- `scripts/backup.mjs restore` and `restore-test` read the secret key from
  the Keychain and send it in the request body. The Worker uses it for that
  request only and never stores or logs it.
- `node scripts/backup.mjs decrypt <in> <out>` decrypts one file on the Mac
  (a KV dump, an attachment copy, a file from the off-site bucket).
- Lose the secret key and every encrypted backup is lost. Keep a printed copy
  in a safe place.
- The files of 2026-12-03 were first written in plain text and then
  rewritten encrypted (`backup.mjs run --fresh`). The restore path still reads
  a plain file. The first `--fresh` run, seconds after the deploy, wrote two
  objects in plain text: those Durable Objects still ran the code before
  encryption. A second run wrote all of them encrypted. The restore test now
  fails a plain file in an encrypted day ("stored in plain text").

## Second account

`backend/src/backups/remote.ts` copies each complete day to the R2 bucket
`septena-backups-offsite` in a second Cloudflare account (mz's own account,
michellzappa@gmail.com), through the S3-compatible R2 API with AWS SigV4
signing. The files are already encrypted. Until the three secrets below are
set, each complete day logs `backup_remote_skipped`.

Steps for mz in the new account:

1. R2 > Create bucket: name `septena-backups-offsite`. Optional: a lifecycle
   rule that deletes objects after 30 days.
2. R2 > Manage R2 API Tokens > Create API token: permission "Object Read &
   Write", "Apply to specific buckets only": `septena-backups-offsite`. Keep
   the Access Key ID and Secret Access Key. The account id is on the R2
   overview page.
3. On the laptop, in `backend/` of a Septena checkout, set the three secrets
   on the production Worker (the account move doc explains the account id
   export):

   `export CLOUDFLARE_ACCOUNT_ID=1d2ed1f57832a528b7f197b5a9d68d39 && for s in BACKUP_REMOTE_ACCOUNT_ID BACKUP_REMOTE_ACCESS_KEY_ID BACKUP_REMOTE_SECRET_ACCESS_KEY; do npx wrangler secret put $s; done`

   Wrangler asks for each value in turn. The next hourly tick copies today.
   Check: `node scripts/backup.mjs run` answers `"remote": "copied"` once.

## Inventory

Every store in `backend/wrangler.toml`.

### Recoverable (in the daily backup)

| Store | What it holds |
| --- | --- |
| DO `TaskStore` (one per user) | Tasks, areas, projects, conversations, settings, sessions, entitlements, the change log |
| DO `ProjectStore` (one per shared project) | The shared rows and the members |
| DO `AccountStore` (one) | Identities written before the shards and a copy of each newer one (provider to userId), the account index, Plus links, beta invites, avatars, metric days |
| DO `IdentityStore` (64 shards) | Identities (provider to userId), email sign-in codes, agent-signup limits (ADR 0074, #1170) |
| DO `SupportStore` (one) | Support conversations and the queue to Starlings |
| KV `TOKENS`, prefixes `trial-used:`, `ent-aat:`, `ical:` | Trial markers from before ADR 0091 §4 (the admin account index reads them), App Store purchase token to userId, calendar feed token hash to userId |
| KV `CLIENTS` | OAuth client registrations of the MCP connector |
| R2 `septena-attachments` | Attachment bytes (copied whole each day) |

### Made again (not in the backup)

| Store | Why |
| --- | --- |
| KV `TOKENS`, every other prefix (`api-refresh:`, `v2:access:`, `v2:refresh:`, `v2:family:`) | Session and OAuth tokens. A lost token means a new sign-in. They are secrets, so they stay out of the bucket. |
| KV `STATE` | Rate-limit counters, OAuth and OIDC state, web socket tickets, caches. Each expires within hours. |
| DO `PairingStore` | One object per pending pairing code, live for minutes. |
| DO `RateLimitStore` (64 shards) | IP rate-limit counters (ADR 0074 §6, #1172). Each counter ends with its window, at most a day. |

### Not recoverable

| Store | What a person loses |
| --- | --- |
| D1 `SIGNUPS` (`septena-signups`, owned by `septena/site`) | Website signups. D1 Time Travel covers 30 days in this account, but not the loss of the account. No export to R2 yet. |

Retired stores. The community worker (`septena-community`) retired on
2026-12-06 (#1208). Before the delete, its D1 `septena-community` was exported
with `wrangler d1 export --remote`, encrypted to the `sbk1` public key and
stored at `retired/community-worker/2026-12-06.sql.sbk1` in `septena-backups`
(outside `backups/`, so the 30-day rule does not delete it). Rows: 2 feature
requests, 2 feature votes, 1 testimonial, 1 identity, 1 profile, 10 migration
rows. Its KV namespaces (`ATTEST`, `CHALLENGES`, `RL`) held only challenges,
attestation keys and rate-limit counters and were not exported. Read the file
with `node scripts/backup.mjs decrypt <in> <out>`.

## Restore

- One object into a throwaway object (checks it and wipes it, touches no
  production data):
  `node scripts/backup.mjs restore <day> TaskStore <userId>`
- One object over the live one (overwrites it; the route asks for the id
  twice): `node scripts/backup.mjs restore <day> TaskStore <userId> --live`.
  An app that synced after the backup pulls the old state; its later edits
  push again.
- KV: get `backups/<day>/kv/<NAME>.json` with `wrangler r2 object get`,
  decrypt it with `node scripts/backup.mjs decrypt`, and write its `entries`
  with `wrangler kv bulk put --namespace-id <id> --remote`.
- Attachments: get `backups/<day>/attachments/<key>`, decrypt it, and put it
  back at `<key>` in `septena-attachments` with the content type from its
  `content-type` custom metadata.
- From the off-site bucket: the same files at the same keys. Copy a day back
  into `septena-backups` (or a new bucket bound as `BACKUPS`), then restore as
  above.

## Restore test

`node scripts/backup.mjs restore-test [--day YYYY-MM-DD] [--limit N]` restores
the newest manifest's global objects, every IdentityStore shard that holds
rows, and the first N (default 25) TaskStores and ProjectStores into throwaway
objects (`restore-test:<uuid>`), compares the
row counts per table and the row checksums with the manifest, and wipes each
throwaway object. It also checks each KV dump's SHA-256 and key count and the
number of attachment copies. Run it every quarter, after a major upgrade and
before an account move.

| Date | Day restored | Result |
| --- | --- | --- |
| 2026-12-03 | 2026-12-03, encrypted (`backup.mjs run --fresh` after the encryption deploy, #1205) | Passed. Decrypted with the Keychain key. 7 objects restored into throwaway objects, every row count and row checksum equal: TaskStore 4 objects / 36,746 rows, ProjectStore 1 / 227, AccountStore 1 / 40, SupportStore 1 / 2. KV TOKENS 13 keys and CLIENTS 92 keys, checksums equal. Attachments 2 of 2. |
| 2026-12-03 | 2026-12-03 (first run, started with `backup.mjs run` after the deploy) | Passed. 7 objects restored into throwaway objects, every row count and row checksum equal: TaskStore 4 objects / 36,702 rows, ProjectStore 1 / 225, AccountStore 1 / 40, SupportStore 1 / 2. KV TOKENS 13 keys and CLIENTS 92 keys, checksums equal. Attachments 2 of 2. |

## Gaps

- One key holder (mz). The standard asks for two. The format is not `age`.
- The off-site copy waits for mz's second account (see Second account). Until
  then the backup is in the same Cloudflare account as production.
