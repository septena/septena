# Agent index — spec

**Status:** proposal (2026-12-31). Defaults marked *(default)* stand until mz overrules them in §8.
**Decisions:** [ADR 0091](adr/0091-free-for-individuals-paid-for-files-and-teams.md) §6 (opt-in, content-free agent index), [ADR 0063](adr/0063-user-stats-are-content-free-daily-counts.md) (content-free daily counts), [ADR 0043](adr/0043-plus-links-and-a-counts-only-admin-page.md) (counts-only admin console).
**Builds on:** `docs/USER_STATS_SPEC.md`, `registry/stats.json`, `registry/settings.json`, `registry/icons.json` (`agentLogos`), `docs/ADMIN_CONSOLE_SPEC.md`.

## 1. Scope

This spec defines the opt-in, content-free counter table for agent work per agent client, the per-account switch that gates writes, the metric IDs in `registry/stats.json`, the exact backend write points, the privacy gate, and the read-only admin view.

- **Off by default.** Collection runs only for accounts that turn on the switch in Settings ▸ Privacy & Data.
- **Content-free by schema.** Rows store only `(day, metric, agent_client, count)`. No row joins to an account, user, task, or device.
- **Publication is out of scope.** Nothing reads the table outside the admin page (`https://api.septena.app/admin/product`) until mz decides who publishes it (§6, §8).

## 2. Opt-in switch (Settings ▸ Privacy & Data)

The switch lives in **Settings ▸ Privacy & Data** on every platform that has Settings: **iPhone, iPad, Mac, Android, web, and desktop (Windows / Linux)**. Apple Watch has no Settings screen.

- **Default:** `false` (off). No upsell, no nag, no prompt during onboarding.
- **Storage:** Per-account synced boolean setting in `TaskStore`'s `settings` table (`backend/src/store/columns.ts` `SETTING_VALUES.agentIndexOptIn: z.boolean()`), synced through `/v1/sync/push` and `/v1/sync/pull` so every signed-in device shows and updates the same value.
- **Visibility:** `signedIn` only (offline no-account devices do not connect agents and do not write to the backend).
- **Turning it off:** Stops future D1 increments immediately on the next write. Existing rows in D1 hold no account identifier and cannot be retroactively subtracted.

### 2.1 Registry entries (`registry/settings.json`)

Key definition under `keys`:

```json
"agentIndexOptIn": {
  "scope": "synced",
  "type": "bool",
  "default": false,
  "platforms": ["ios", "ipados", "macos", "web", "android", "windows", "linux"],
  "featureId": "agents.connector"
}
```

Settings item under `pages[id="privacy"].sections`, placed in a new section `agent_index` after `reflection_stats` and before `transfer`:

```json
{
  "id": "agent_index",
  "header": "Agent index",
  "items": [
    {
      "kind": "setting",
      "key": "agentIndexOptIn",
      "label": "Add my counts to the agent index",
      "detail": "Share daily, content-free counts of agent work (assignments, claims, hand-offs, answers, and response time). No task text, names, or account IDs are ever included.",
      "visibility": "signedIn"
    }
  ]
}
```

Copy is owned by `registry/settings.json` (localized via `registry/l10n/`). No platform hardcodes the label or detail string.

## 3. Metrics (`registry/stats.json`)

Agent index metric IDs live in `registry/stats.json` under a top-level `agentIndex` object beside the ADR 0063 personal `stat_days` `metrics` array, so `core/crates/septena-core`'s personal `stat_days` validator stays unchanged while one registry owns all content-free counter IDs. `scripts/registries/stats.mjs` validates `agentIndex` and generates constants for the backend (`backend/src/generated/registries.ts`).

### 3.1 Event metrics

| Metric ID | Fired when | Notes |
|---|---|---|
| `agent_assigned` | Task assigned to an agent (`convos.assignee` transitions to `"claude"`) | Effective transition only (`before.assignee !== "claude"`). Uses sentinel `agent_client = "any"` (§4.3). |
| `agent_claimed` | Agent takes a fresh claim on a task (`TaskStore.claim` succeeds with `renewed === false`) | Lease renewals (`renewed === true`) and refused claims do not count. |
| `agent_handed_off` | Agent hands a task to Review (`convos.endState` transitions into `"needs_verify"` by an `mcp:*` actor) | Revising note/artifact while already in `"needs_verify"` does not increment again. |
| `agent_accepted` | Person accepts a hand-off out of Review (`before === "needs_verify"` to `"agent_assisted_done"` or `"human_done"`, or task marked `"done"` via `endReview`) | Own-person writes only (`isOwnPerson(actor)`). |
| `agent_sent_back` | Person sends a hand-off back from Review (`before === "needs_verify"` to `"open"`) | Own-person writes only (`isOwnPerson(actor)`). |

### 3.2 Time from hand-off to answer (bucketed)

To measure response time without ever storing a single event's timestamp or raw duration, elapsed time `answeredAt - handedOffAt` is mapped to one of **five fixed duration-bucket counter metrics** *(default)* stored in the same `(day, metric, agent_client, count)` table:

| Metric ID | Elapsed range (`answeredAt - handedOffAt`) | Bounds in seconds |
|---|---|---|
| `agent_answer_under_5m` | Under 5 minutes | `[0, 300)` |
| `agent_answer_5m_to_1h` | 5 minutes to under 1 hour | `[300, 3600)` |
| `agent_answer_1h_to_24h` | 1 hour to under 24 hours | `[3600, 86400)` |
| `agent_answer_1d_to_7d` | 1 day to under 7 days | `[86400, 604800)` |
| `agent_answer_over_7d` | 7 days or more | `[604800, ∞)` |

- **Source timestamps:** `handedOffAt` is the pre-write `convos.endStateAt` stamped server-side when the task entered `"needs_verify"` (`TaskStore.apply`, lines 1714–1722); `answeredAt` is `now` when the person accepts or sends back.
- **Missing or negative delta:** If `handedOffAt` is null or `answeredAt < handedOffAt`, no bucket metric is incremented (`agent_accepted` / `agent_sent_back` still increments).
- **No individual events:** A row holds only the daily count of answers falling in that coarse bucket for that `(day, agent_client)`. Neither exact durations nor timestamps enter D1.
- **Monotonic counts:** Because rows hold no task or account link, undoing a Review decision does not attempt to locate or decrement a previous D1 row.

## 4. Data model & backend write path

### 4.1 D1 database & schema

A dedicated Cloudflare D1 database `septena-agent-index` (separate from `septena-signups`, which `septena/site` owns), bound in `backend/wrangler.toml` as `AGENT_INDEX` (`AGENT_INDEX?: D1Database` in `backend/src/env.ts`).

Migration `backend/migrations/agent-index/0001_init.sql`:

```sql
CREATE TABLE agent_index_days (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  agent_client TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (day, metric, agent_client)
);

CREATE INDEX agent_index_days_client_day
  ON agent_index_days (agent_client, day);
```

| Column | Type | Meaning |
|---|---|---|
| `day` | `TEXT` (`YYYY-MM-DD`) | UTC date of the event (`now.slice(0, 10)`). UTC avoids leaking an account's `homeTimezone`. |
| `metric` | `TEXT` | Registered ID from `registry/stats.json` `agentIndex.metrics`. |
| `agent_client` | `TEXT` | Normalised agent client slug (§4.3), or `"any"` for `agent_assigned`. |
| `count` | `INTEGER` | Non-negative counter, incremented via `ON CONFLICT DO UPDATE`. |

No `user_id`, `account_id`, `task_id`, `device_id`, `family_id`, `country`, `ip`, or timestamp column exists on this table.

### 4.2 Exact backend write points

Every increment goes through one helper in `backend/src/store/agentIndex.ts` that runs inside `this.ctx.waitUntil(...)` **after** the `TaskStore` SQLite transaction commits. A D1 error logs `agent_index_write_failed` (error code only, no account or task fields) and never fails or delays the user or agent write.

**Write gate (all four must hold):**
1. `this.env.AGENT_INDEX` is bound.
2. `this.env.AGENT_INDEX_COLLECT === "true"` (Worker var in `backend/wrangler.toml`, `"false"` until the privacy policy line in §5 is live).
3. `this.readSetting("agentIndexOptIn") === true` in the acting `TaskStore`.
4. The acting account is not in the admin exclusion set (`ADMIN_EXCLUDED_ACCOUNTS`, `REVIEWER_ACCOUNT_ID`, `u_store-reviewer-demo-account` — same set as `splitAccounts` in `backend/src/admin/accounts.ts`).

**Write statement:**

```sql
INSERT INTO agent_index_days (day, metric, agent_client, count)
VALUES (?, ?, ?, 1)
ON CONFLICT (day, metric, agent_client)
DO UPDATE SET count = count + excluded.count
```

**Verified write points in `backend/src/store/TaskStore.ts`:**

| Event | Metric(s) | Exact write point in `backend/src/` | How `agent_client` is resolved |
|---|---|---|---|
| Task assigned to an agent | `agent_assigned` | `TaskStore.apply` (where `op.entity === "convo"` and `op.fields.assignee === "claude"`, beside `this.setAgentWork(op.id, now)`), only when `before?.assignee !== "claude"` | Fixed sentinel `"any"` (`convos.assignee` is `"claude"`, not a specific connection) |
| Fresh agent claim | `agent_claimed` | `TaskStore.claim` (lines 3156–3202), after the transaction returns `result.ok && !result.renewed` | Calling connection `agent` (`familyId` passed by `backend/src/shadow/scopedStore.ts`) → `connections` row; fallback `actor` |
| Hand-off to Review | `agent_handed_off` | `TaskStore.apply` (lines 1714–1722, 1823–1842), when `op.entity === "convo"`, `isAgentActor(actor)`, `before?.endState !== "needs_verify"`, and `op.fields.endState === "needs_verify"` | `this.agentFamily` → `connections` row; fallback `actor` |
| Accepted (convo edit) | `agent_accepted` + answer bucket | `TaskStore.apply` → `TaskStore.tallyReview` (lines 709–727, 1782–1784), when `isOwnPerson(actor)`, `before === "needs_verify"`, and `reviewOutcome(after) === "accepted"` (`"agent_assisted_done"` or `"human_done"`). Read `row.endStateAt` before `endStateAt` is overwritten with `now`. | `this.handoffFamily(taskId, Number.MAX_SAFE_INTEGER)` (line 731) → `connections` row; fallback `changes.actor` on that `needs_verify` change row |
| Accepted (task completed) | `agent_accepted` + answer bucket | `TaskStore.apply` → `TaskStore.endReview` (lines 1848–1850, 2453–2464), when a human marks a `"needs_verify"` task `"done"`. Read `convos.endStateAt` alongside `endState` before `writeConvoServerFields` updates it. | Same as above (`handoffFamily`) |
| Sent back from Review | `agent_sent_back` + answer bucket | `TaskStore.apply` → `TaskStore.tallyReview` (lines 709–727, 1782–1784), when `isOwnPerson(actor)`, `before === "needs_verify"`, and `reviewOutcome(after) === "sent_back"` (`"open"`). Read `row.endStateAt` before overwrite. | Same as above (`handoffFamily`) |

Shared projects: `TaskStore.tallyReview` already checks `isOwnPerson(actor)` (`member:*` and `system:*` writes are ignored). Each member's own store counts only its own writes when that member has opted in.

### 4.3 Agent-client normalisation

How agent names are stored in `TaskStore.connections` today:
- **OAuth MCP connections** (`noteConnection` in `backend/src/shadow/tokens.ts` lines 250–261): `connections.clientName` holds the OAuth Dynamic Client Registration client name (trimmed, max 60 chars, defaulting to `"Claude"`); `connections.label` holds the user's optional custom rename.
- **Agent API keys** (`createAgentKey` in `backend/src/shadow/tokens.ts` lines 113–126 and `TaskStore.createAgentKey` lines 4169–4181): `connections.clientId` is `AGENT_KEY_CLIENT` (`"septena-agent-key"`), `connections.clientName` is constant `"Agent key"`, and `connections.label` holds the key name supplied when creating the key.

Normalisation rules (`normalizeAgentClient` in `backend/src/store/agentIndex.ts`):
1. **Pick raw source string:**
   - If `clientId !== AGENT_KEY_CLIENT`: read `connections.clientName`. **Never** read `connections.label` on an OAuth connection (free user text).
   - If `clientId === AGENT_KEY_CLIENT`: read `connections.label` (the API key's agent name).
   - If the `connections` row was disconnected before the person answered in Review: extract the name via `agentNameFromActor(actor)` (`backend/src/shadow/writes.ts`) from the `changes` row that set `needs_verify`, treated with the same guard as an API key name.
2. **Canonical match:** Lowercase, trim, strip ASCII control characters, and match against `registry/icons.json` `agentLogos.logos` in order (first `match` substring wins → returns `logo.id`, e.g., `claude-code`, `claude`, `codex`, `openai`, `gemini`, `cursor`, `github-copilot`, `windsurf`, `perplexity`, `mistral`, `grok`).
3. **Unmatched fallback:**
   - **OAuth MCP connection:** Slugify `clientName` (`[^a-z0-9]+` → `-`, strip leading/trailing `-`, max 40 chars; if empty, `"unknown"`). Because DCR `clientName` is published by the MCP client rather than typed per user, new MCP clients appear without a code deploy.
   - **Agent API key (or disconnected fallback):** Collapse any unmatched name to `"agent-key"` *(default)*. This ensures a user-chosen API key name (a person's name, laptop hostname, or company name) can never enter D1.
4. **Generic assignment:** `agent_assigned` always writes `agent_client = "any"` *(default)* because `convos.assignee = "claude"` does not identify a specific connection until an agent claims the task.

### 4.4 Minimum-count threshold for small clients

- **Threshold *(default)*:** **`100` total events** across the queried window (e.g., trailing 30 days or calendar month) per `agent_client` (stored as `agentIndex.rules.minClientCount` in `registry/stats.json`).
- **Applied on read, not on write:** Raw D1 rows keep their normalised `agent_client` slug so a new client crosses the threshold cleanly without losing earlier days. Every reader (the admin view in AI3 and any future export) rolls any non-sentinel `agent_client` whose total count in the window is `< minClientCount` into `"other"` before rendering.

## 5. Never collected & privacy gate

### 5.1 Never collected (ADR 0091 §6)

The following never enter `agent_index_days` or any log line written by the agent index path:
- Task titles
- Task notes
- Conversation text (turns, questions, answers, hand-off notes, artifacts)
- Area and project names
- Tags
- Attachments
- Task references (`refs`)
- Account IDs or email addresses
- Device IDs, connection `familyId`s, IP addresses, or user-chosen OAuth connection labels
- Single-event timestamps or exact per-event durations

The rows join to no person. Same rule as [ADR 0063](adr/0063-user-stats-are-content-free-daily-counts.md) and [ADR 0043](adr/0043-plus-links-and-a-counts-only-admin-page.md).

### 5.2 Schema test rule

`backend/test/agentIndex.test.ts` (AI0) MUST execute `backend/migrations/agent-index/0001_init.sql` (and every subsequent migration in `backend/migrations/agent-index/` in order) against an in-memory SQLite database, inspect `PRAGMA table_info(agent_index_days)`, and **fail the test suite** if the table has any column outside the exact allowed set:

```ts
const ALLOWED_COLUMNS = new Set(["day", "metric", "agent_client", "count"]);
```

Adding any column outside `ALLOWED_COLUMNS` fails CI.

### 5.3 Privacy policy gate

- The privacy policy on `septena.app/privacy` (`septena/site`, `app/privacy/page.tsx` and its `/privacy.md` twin) **must be live before the first production write** (AI2, `septena/site#537`).
- Collection ships behind `AGENT_INDEX_COLLECT = "false"` in `backend/wrangler.toml`. Flipping `AGENT_INDEX_COLLECT` to `"true"` happens only after AI2 is deployed to `septena.app`.
- The privacy policy line states: the switch is off by default in Settings ▸ Privacy & Data, lists the counted metrics, confirms no content or account/device identifiers are stored, and notes that turning the switch off stops future counts while already-aggregated rows cannot be linked back to an account.

## 6. Publication & admin view

- **Publication is out of scope** for this spec. No public API endpoint, JSON feed, or website page reads `agent_index_days` until mz decides who publishes the index (§8).
- **Admin console only (AI3):** `https://api.septena.app/admin/product` adds a read-only "Agent index" card (behind Cloudflare Access, `ADMIN_EMAILS`, script-free HTML per `docs/ADMIN_CONSOLE_SPEC.md` §3). It reads `AGENT_INDEX` for the trailing 30 days, applies the `minClientCount` roll-up into `"other"`, and shows total `agent_assigned` (`agent_client = "any"`) plus per-client claims, hand-offs, accepted, sent back, acceptance ratio, and answer-time bucket distribution. When `AGENT_INDEX` is unbound or `AGENT_INDEX_COLLECT` is off, it renders an explicit empty state.

## 7. Phases

**Milestone:** `Later` (`septena/septena`) · **Track:** `track:fade`. Each phase is one GitHub issue.

| Phase | Issue | Repo | Scope (What → Where → Done when) | Depends on |
|---|---|---|---|---|
| **AI0 — Registry, D1 table & write path** | [#1927](https://github.com/septena/septena/issues/1927) | `septena/septena` | **What:** Add `agentIndex` metrics/rules to `registry/stats.json` + `scripts/registries/stats.mjs`, synced setting `agentIndexOptIn` in `registry/settings.json` + `backend/src/store/columns.ts`, D1 migration `backend/migrations/agent-index/0001_init.sql` (`AGENT_INDEX` binding, `AGENT_INDEX_COLLECT = "false"`), `backend/src/store/agentIndex.ts`, `TaskStore.ts` hooks, and `backend/test/agentIndex.test.ts` (with the column-allowlist schema guard). (`model:deep`, migration.) **Done when:** `scripts/verify --only lint`, `scripts/verify --only backend`, and all schema/normalisation/gate tests pass with `AGENT_INDEX_COLLECT = "false"`. | none |
| **AI1 — Settings switch on every platform** | [#1929](https://github.com/septena/septena/issues/1929) | `septena/septena` | **What:** Expose `"Add my counts to the agent index"` in `registry/settings.json` under Settings ▸ Privacy & Data (`visibility: "signedIn"`) and wire `agentIndexOptIn` across iPhone, iPad, Mac, Android, web, and desktop (watchOS has no Settings). **Done when:** All six platforms render the toggle from the registry, sync changes across devices, and pass `scripts/verify --only lint` and platform builds. | #1927 (AI0), `septena/site#537` (AI2) |
| **AI2 — Privacy policy line** | [septena/site#537](https://github.com/septena/site/issues/537) | `septena/site` | **What:** Add the opt-in agent index disclosure to `app/privacy/page.tsx` and `/privacy.md` on `septena.app`. **Done when:** Live on `septena.app/privacy` before `AGENT_INDEX_COLLECT` is turned on. | none |
| **AI3 — Admin counts view** | [#1928](https://github.com/septena/septena/issues/1928) | `septena/septena` | **What:** Add `backend/src/admin/agentIndex.ts` and the read-only "Agent index" card on `/admin/product` (`backend/src/admin/routes.ts`, `page.ts`) applying `minClientCount` roll-up into `"other"`, plus definitions in `docs/ADMIN_CONSOLE_SPEC.md`. **Done when:** Admin card renders cleanly with empty-state and threshold tests passing and `scripts/verify --only backend` green. | #1927 (AI0) |

## 8. Open questions for mz

Defaults marked *(default)* stand unless mz overrules them.

| Question | Default | Notes |
|---|---|---|
| Who publishes the agent index | **Nobody — counts collect only** *(default)* | Read only on `/admin/product` (AI3). No public endpoint or page ships until mz decides who publishes it. |
| Minimum count threshold for small clients | **`100` events per queried window** *(default)* | Applied on read; clients below `100` total events in the window roll into `"other"`. |
| Time-from-hand-off-to-answer representation | **5 fixed duration-bucket counters** (`<5m`, `5m–1h`, `1h–24h`, `1d–7d`, `>=7d`) *(default)* | Alternative: two counters (`agent_answer_seconds_sum` + `agent_answer_count`). Buckets fit the 4-column count table cleanly and preserve distribution shape without outlier distortion. |
| Unmatched API key names | **Collapse to `"agent-key"`** *(default)* | Prevents free-text API key names (personal/host/company names) from entering D1 while still recognising keys named after known clients in `registry/icons.json` `agentLogos`. |
| `agent_client` for `agent_assigned` | **`"any"` sentinel** *(default)* | `convos.assignee = "claude"` does not select a specific connected client until claim time. |
| Collection rollout gate | **`AGENT_INDEX_COLLECT = "false"` in `wrangler.toml`** *(default)* | Lets AI0 deploy safely ahead of AI2; flip to `"true"` only after `septena.app/privacy` is live. |
