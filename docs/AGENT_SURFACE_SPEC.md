---
verified: 2026-12-01
owns:
  - registry/capabilities.json
  - registry/plans.json
  - backend/src/shadow
  - backend/skill.md
  - backend/src/errors.ts
---

# Agent surface spec

Status: accepted (2026-11-26). Rests on [ADR 0050](adr/0050-septena-publishes-its-agent-contract.md),
ADR 0008 (agent loop) and ADR 0038 (agents are the integrations).

## Why

Agents read septena.app to learn what Septena is, and call `api.septena.app`
to do the work. On 2026-11-26 mz compared this surface with Starlings
(starlingshq.com) and Bipe (bipe.chat). Septena leads on help pages and
comparison pages. It is behind on the items below. This spec puts them in
order. Positioning and copy for the marketing pages are out of scope here:
they live in the Starlings workspace (`AGENTS.md`, "This repo is PUBLIC").

## Where the work lands

| Repo | Owns |
|---|---|
| `septena/septena` (this repo) | The contract: spec source, schema, conformance vectors, error envelope, idempotency, OpenAPI, skills source, the `agent` field in `registry/capabilities.json` |
| `septena/site` | Rendering: Markdown twins, content negotiation, JSON-LD, the pages, the waitlist endpoint |

The site never holds a second copy of a contract. It reads this repo's files
at build time, as it does for the changelog (`tools/changelog.mjs --json`).

## Phases

Each phase is one issue. Phases in one group can run in parallel.

### Group 1: readable site (site repo)

- **AS1 (septena-site#25) Markdown twins everywhere.** Every page in the sitemap answers
  `<path>.md` (home: `/index.md`) and `Accept: text/markdown` (the Worker
  already runs first, `worker/index.js`). The twin is built from the page's
  own content source. `llms.txt` lists a `.md` link next to each entry. A
  build check fails when a sitemap page has no twin.
- **AS2 (septena-site#26) JSON-LD.** `SoftwareApplication` on the home page and the app pages
  (platform, price, offers from `registry/plans.json`), `FAQPage` on Quick
  answers, `BreadcrumbList` on help pages. Built from the same data as the page.

### Group 2: the contract (this repo, then the site)

- **AS3 (#624) Error envelope and idempotency** (ADR 0050 §3, §4). Backend change
  in `backend/src/shadow/`. Both MCP eras. Update `backend/skill.md`,
  `TasksSkill.swift` and the site's `agents.md` in the same change.
  *Shipped.* The code table is `backend/src/errors.ts`; the keys are in
  `backend/src/idempotency.ts` and the TaskStore table `idempotency_keys`.
  MCP: a refusal is `isError` with the old message as the first text and
  the envelope as the second text and `structuredContent`; bad arguments
  are a tool error (`invalid_arguments`), not a JSON-RPC error. `/v1`:
  every app client decodes `error` as a string, so the envelope replaces
  it only when the request sends `X-Septena-Errors: envelope`. The
  default flips when no client in `registry/conformance` reads the string.
- **AS4 (#625) OpenAPI for `/v1`** (ADR 0050 §5). Generated from the Zod
  validators. Served at `api.septena.app/openapi.json`, linked from
  `llms.txt`. CI fails when the generated file is stale. Prepares #90.
  *Shipped.* `backend/src/api/openapi.ts` lists the routes with their own
  validators; `backend/scripts/gen-contract.ts` writes
  `backend/src/generated/openapi.json`. A test fails when a /v1 route is
  neither documented nor listed in `INTERNAL_ROUTES`.
- **AS5 (#626) The agent spec** (ADR 0050 §2). `docs/agent-spec/` holds the spec
  source. The schema is generated from `registry/entities.json`. The site
  publishes `/spec.md`, `/spec/schema.json`, `/spec/conformance/*.json` and
  `/spec/conformance/run.mjs`.
  *Shipped.* Source `docs/agent-spec/spec.src.md`; the same generator
  writes `spec.md` (tables from `registry/entities.json`,
  `registry/rules.json` and `REFUSALS`) and `schema.json`. The runner is
  `docs/agent-spec/conformance/run.mjs`. The site copies them at build time.
- **AS6 (#627) Skills** (ADR 0050 §6). Source in `skills/<name>/SKILL.md` in this
  repo. First set *(default)*: `connect-septena`, `work-a-task`,
  `add-a-task-once` (search, refs, `existing` and `dismissed`),
  `ask-the-person`. The site serves them, and `llms.txt` and `agents.md`
  link them. Feeds #88.
  *Shipped.* `scripts/gen-registries.mjs --check` checks each skill: the
  frontmatter `name` is the folder, a `description` is there, every tool it
  names is registered, and `backend/skill.md` links it. The site copies
  `skills/` at build time (`scripts/sync-registry.mjs`).
- **AS7 (#628) Agent door per capability.** Each entry in
  `registry/capabilities.json` gets an `agent` field: the MCP tools that
  reach it, or `none`. It stays in the ledger; `features.json` has no agent column.
  The site's parity page and `llms-full.txt` show it as a column.
  *Shipped.* `scripts/lib/mcp-tools.mjs` reads the tool names from the
  backend source; `backend/test/agentErrors.test.ts` checks that list against
  the live `tools/list`. An entry without `agent`, or with a tool the backend
  does not register, fails `gen-registries.mjs --check`.

### Group 3: pages that explain (site repo)

- **AS8 (septena-site#27) Agent waitlist sign-up.** The Web, Android and Windows waitlists get
  `/waitlist.md`, a JSON Schema and `POST /api/waitlist/agent` (existing D1
  `SIGNUPS`, existing rate limit). The person confirms from an email
  before the row counts. (Full agent account creation lives on `api.septena.app`
  per [ADR 0056](adr/0056-agents-create-accounts-with-email-confirmation.md).)
- **AS9 (septena-site#28) Code map.** `llms.txt` gets a "Code map" section that links each
  claim to the source that keeps it: Stop and Pause (`TaskStore`), the claim
  lease, the MCP server, the shared core, the sync engine. The paths come from
  one list in this repo, and the site build checks that each one exists.
  *Shipped.* The list is `registry/code-map.json`; `gen-registries --check`
  checks each path here, and the site build checks it against `main`.
- **AS10 (septena-site#29) How Septena works.** Pages for people and agents:
  architecture (apps, the Worker, the Durable Object store, the core),
  domains (`septena.app`, `api.septena.app`, what each serves) and the
  calls that need no sign-in (`/onboard.md`, `/skill.md`, help, OAuth
  discovery).
- **AS11 (septena-site#30) Security and terms.** A security page: where data is stored, what
  the server keeps, how agents sign in (OAuth with PKCE, device code
  confirmed in the app), Stop and Pause on the server, what is logged.
  Terms of use. Provider-neutral wording about sign-in (sign-in beyond Apple
  is coming). Terms need mz.
- **AS12 (septena-site#31) One page per agent client.** `/integrations` redirects to the
  home page today. It becomes an index, with one page per client that the
  agent guide covers (Claude, Claude Code, any MCP client, and more as the
  guide adds them). Built from one list (`content/agent-logos.json` or a new
  registry entry), never typed by hand. Each page has the setup steps for that
  client and links to the use cases.
- **AS13 (septena-site#32) Use cases.** `help/ask-your-agent` lists sentences. Turn the
  strongest of them into worked use cases: the sentence, what the agent
  reads, what it writes, what lands in Review, what the person does. Plan
  the day, sort the Inbox, a meeting into tasks, take a task, the weekly review.
- **AS14 (septena-site#33) Audience pages and proof.** Audience pages (copy first in the
  Starlings workspace), the maker's own story as the first customer story
  (`docs/MAKER_IDENTITY.md` rules, the journal post), a FAQ page built from
  `content/help-questions.json`, and an agent question in the list-keeper
  quiz rather than a second quiz *(default)*.

All human-facing copy goes through the humanizer skill. No em dashes.

## WebMCP on the web app

Status: proposed ([ADR 0085](adr/0085-webmcp-on-the-web-app.md)). Facts read
2026-12-06 from the W3C Web Machine Learning CG draft of 4 December 2026 and
Chrome's WebMCP pages. Chrome only, origin trial, API still changing.

A browser agent in the open tab calls tools that `web.septena.app` registers
with `document.modelContext.registerTool`. The tools add page context (open
task, current view, selection) and need no connector setup. They use the
signed-in session and the normal `/v1` calls, so Review, `human_accepts`,
proposal expiry and plan limits apply as for the connector.

- **WM0 (#1177) This ADR and section.**
- **WM1 (#1178) Generate browser tool definitions.** A generator reads the
  connector tool schemas (`backend/src/tools/taskTools.ts`, `writeTasks.ts`)
  and `registry/capabilities.json` and writes the browser definitions. A check
  fails when the file is stale or names an unregistered tool. Read-only tools
  set `readOnlyHint`; tools that return task text set `untrustedContentHint`.
  The generator leaves out complete and delete (ADR 0085: no confirmation in
  the spec).
- **WM2 (#1180) Register page tools.** One wrapper file in `web/src/lib/`
  registers the generated tools plus `current_view`, `open_task` and
  `selected_tasks`, with one `AbortController`. It does nothing when
  `document.modelContext` is missing. Complete and delete are not registered
  in v1.
- **WM3 (#1179, mz) Origin trial token** for `web.septena.app`.

Order: WM0, then WM1 and WM3 in parallel, then WM2. No site, store or help
copy names WebMCP until it ships outside an origin trial.

## Outcomes: what agents learn from the answers

Status: proposed ([ADR 0099](adr/0099-one-record-of-agent-outcomes.md)). LO1
is built (#1847, `backend/src/store/agentOutcomes.ts`), and so is LO2 (#1848,
`backend/src/shadow/proposalSource.ts` and `mcp.ts`). The skill text of LO3 (#1849) is
in this repo; the agents guide on the site is not written yet.
One record serves proposals, questions (`AGENT_QUESTIONS_SPEC.md` §8)
and level offers (ADR 0098, #1826).

### Record

Three TaskStore tables. None of them syncs.

| Table | Columns | Holds |
|---|---|---|
| `agent_outcomes` | `holder`, `day`, `scope`, `key`, `outcome`, `count`; all but `count` are the primary key | The counts. `day` is a UTC day. `holder` is the connection's `familyId`, or empty for the account. |
| `agent_runs` | `holder`, `scope`, `key`, `run`, `at` | The current run: answers in a row that match. `at` is the last answer. |
| `proposal_sources` | `taskId`, `source`, `groupHash`, `at`, `outcome`, `outcomeDay`, `retitled` | `at` is when the agent proposed it. Links a proposal to its group, so its answer, a title change or a restore finds the right row. Working state, not part of the record. |

Two columns on tables that exist hold a question kind: `changes.askKind`, and
`turns.askKinds` (one per question, so the answer finds its kind). The store
strips both from every read, so neither syncs.

| Scope | Holder | Key | Outcomes |
|---|---|---|---|
| `work` | connection | empty | `changed`, `undone`, `accepted`, `sent_back`, `held_applied`, `held_dismissed` |
| `question` | connection | the question's `kind` | `asked`, `recommended`, `other_option`, `other_typed`, `undone` |
| `proposal` | account | `<source>`, and `<source>:<groupHash>` when a group is given | `accepted`, `dismissed`, `retitled` |

The store counts in the same transaction as the write it counts, in a
savepoint of its own. When a count fails, the store takes back that count,
logs the failure with no detail, and keeps the person's write. "A person" is
the account's own person, never another member of a shared project. `work` and
`question` count only for a connection that still exists, so a late answer to
an agent that was disconnected, or that paired again since, counts nothing.

- **`changed`:** an agent write that Activity can undo (task, area, project,
  step, reference). A conversation turn, a hand-off and a write that changes
  no value do not count.
- **`undone`:** an Undo from Activity (`undoAgentChange`), for the connection
  that made the change.
- **`accepted`, `sent_back`:** a person takes work out of Finished work. The
  count goes to the connection whose write last set `needs_verify`. Without
  one, nothing is counted. A person who takes an answer back also sets
  `needs_verify`; that is no hand-off, so the store looks past it.
- **`held_*`:** the answer to a held change (`settlePending`). An expired one
  is not counted.
- **Questions:** only a question with a `kind`. Each question in a set counts
  on its own. An answer with `otherText` is `other_typed`. `recommended` means
  that the person chose exactly the recommended option. Only the first answer
  counts. A run grows on `recommended`; any other answer, or an undo of a
  change with that `ask_kind`, sets it to 0.
- **Proposals:** only a task created with `origin: agent_suggestion` and a
  `proposal_source`. `accepted` is the first person's write that sets
  `acknowledgedAt`: the app has no separate Accept event. `dismissed` is the
  turn-down that also writes `dismissed_refs`; it counts for a proposal with
  no `from` reference too. `retitled` is a person's first title change, at
  most 7 UTC days after the accept (the table keeps the day, not the time).
  A title that an Undo from Activity puts back is not one. A proposal that
  expires (ADR 0039) is not counted, nor is one that the weekly sweep then
  lets go (`dropReason: faded`). A run grows on `dismissed` and an accept sets it
  to 0.
- **Taken back:** when the person undoes a dismissal, an accept or a send-back
  in the app, the store subtracts it from its day and sets the run to 0.
  `work` has no run: ADR 0098 reads its day counts. A `retitled` stays.

**Group.** The agent names it, because a reference key does not hold it:

| `source` | `group` |
|---|---|
| `email` | the sender's domain, never an address |
| `meetings` | the id of the meeting series |
| `chat` | the id of the channel |
| `issues` | `owner/repo` |

The Worker trims and lowercases the group (1 to 200 characters) and refuses an
`email` group with `@`. It stores HMAC-SHA-256 over the user id, the source and
the group, cut to 128 bits, with a key derived from `SESSION_SIGNING_KEY`. The
plain value goes into no table, log or result. The store takes the hash as 32
lowercase hex digits. When it gets anything else, it creates the task and
keeps no source.

The connector hashes the group before the store, and before the hash of the
body that an idempotency key keeps: a plain hash of a domain can be guessed. A
refusal names the field and never repeats the value. When the signing key is
missing or malformed, a call with a group runs without its `proposal_source`:
the task is created, nothing is counted, and there is no `outcomes`.

**Retention.** The daily housekeeping deletes `agent_outcomes` rows by `day`,
`agent_runs` rows by `at` and `proposal_sources` rows by `at` after 90 days. It
also deletes the rows of a connection that expired.
Pairing again moves a connection's rows to the new `familyId`, next to
`inheritAccess`. A level offer (ADR 0098) leaves the moved counts out: its
record starts with the pairing. A disconnect deletes them. Deleting the account deletes all.
The encrypted backup and the operator's account move copy the whole store, so
they carry these tables too; neither reads them.

**Old data.** The first start after LO1 fills `changed`, `undone` and `held_*`
from the logs, for the connections that exist: the 20 used last, and at most
10,000 changes for each. `accepted` and `sent_back` start at zero. A failed
fill is skipped, and the store opens.

### Shapes

`tasks_create` and `tasks_find_by_ref` take an optional `proposal_source`:

```json
{ "source": "email", "group": "example.com" }
```

`tasks_find_by_ref` then also returns `outcomes`. `group` is absent when the
call names none:

```json
{
  "outcomes": {
    "windowDays": 90,
    "source": { "accepted": 14, "dismissed": 9, "retitled": 3 },
    "group": { "accepted": 0, "dismissed": 3, "retitled": 0, "dismissedInARow": 3 }
  }
}
```

A connection that cannot see "Inbox and tasks with no area" (ADR 0096) gets no
`outcomes`: that is where proposals land.

`questions[].kind` is optional: at most 40 characters, `[a-z0-9-]`. The
connector takes it off the question and gives it to the store next to the turn
(`askKinds`). It is not in the stored `questions`, `tasks_thread_get`, sync or
`/v1`, and a sync push with a `kind` is still refused.
`tasks_orientation` and `tasks_claim` return the kinds whose run is 5 or more
for this connection, and no counts. With no such kind, the field is absent:

```json
{ "askStreaks": ["file-meeting-task"] }
```

A write tool takes an optional `ask_kind`: the streak the agent acts on. The
store keeps it on the change (`changes.askKind`), so an Undo resets that kind.
Five write tools do not take it: `tasks_claim`, `tasks_release` and
`tasks_thread_append` carry out no decision, and `tasks_delete` and
`tasks_checklist_delete` always ask *(default)*.

### Skill rule

- Send `proposal_source` on `tasks_find_by_ref` and on `tasks_create`. Leave
  `group` out for a shared mail provider: its domain covers many people.
- **`group.dismissedInARow` is 3 or more: propose nothing from that group.**
  Say in the report how many items you skipped. An explicit request from the
  person wins.
- Never skip a whole source on its totals. When it has more `dismissed` than
  `accepted`, propose only items with a date or a person who waits.
- A kind in `askStreaks`: do the recommended thing, send `ask_kind`, and write
  one turn that says so. Outward actions, money and deletion always ask.
- A `kind` names a type of decision. Never put a person, a company or a task
  in it.

### Phases

- **LO1 Store counters.** Tables, counting, retention, pair and disconnect.
  Store inputs for LO2: `captureTask` takes `proposalSource` (with no
  `from` reference too), `push` and `captureTask` take `askKind`, and an
  `appendTurn` op takes `askKinds`. #1826 can start after it and reads
  `workOutcomes`.
- **LO2 MCP fields.** `proposal_source`, `outcomes`, `kind`, `askStreaks`,
  `ask_kind`, and the agent spec.
- **LO3 Skill text.** The skills, `backend/skill.md` and `TasksSkill.swift`.

## Order

AS1 first: the other site pages get their twin for free. AS3 before AS5,
because the spec lists the envelope. AS4 and AS6 can run any time. AS7
before AS12 (the client pages show what an agent reaches). Group 3 after AS1.

## Open questions

| Question | Default |
|---|---|
| Idempotency window | 24 hours per account *(default)* |
| Spec version before 1.0 | `v0`, marked unstable *(default)* |
| When the old error fields go away | When no client in `registry/conformance` reads them *(default)* |
| First skills | The four in AS6 *(default)* |
| Quiz | Extend the list-keeper quiz, no second quiz *(default)* |
| Terms of use text | Needs mz (legal) |
| Outcomes: where agents read them | Fields on tools they already call, no new tool *(default)* |
| Outcomes: window | 90 days *(default)* |
| Outcomes: who shares proposal counts | All agents of the account; work and questions stay per connection *(default)* |
| Outcomes: sender domain and series | Personal text: a keyed hash, never the plain value *(default)* |
| Outcomes: when a group is muted | 3 dismissals in a row *(default)* |
| Outcomes: question streak | 5 recommended answers in a row (`AGENT_QUESTIONS_SPEC.md` §8) *(default)* |
| Outcomes: old data | LO1 fills `changed`, `undone` and `held_*` once from the change log and the held changes; everything else starts at zero *(default)* |
| Outcomes: a screen to see or clear the record | None: it expires, and a disconnect clears an agent's part *(default)* |
| Audience pages | Which audiences: decided in the Starlings workspace first |
