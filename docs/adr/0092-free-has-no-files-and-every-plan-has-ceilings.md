# 0092. The free account adds no files; every plan has hard ceilings; limits turn on at 1.0

- Status: accepted (2026-12-13)
- Date: 2026-12-13
- Deciders: mz (product), agent (numbers and mechanism)
- Amends: [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md)
  §1 ("Files stay on the device") and §7 (enforcement),
  [ADR 0077](0077-start-without-an-account.md) (what local mode keeps),
  [ADR 0075](0075-plans-sell-memory-not-agents.md) (the promise "no caps on
  any plan")
- Spec: [SYNC_SUBSCRIPTION_SPEC.md](../SYNC_SUBSCRIPTION_SPEC.md) §6.3, §6.4
- Issues: [#267](https://github.com/septena/septena/issues/267) (turn on
  enforcement), [#1692](https://github.com/septena/septena/issues/1692) (the
  apps)

## Context

Septena goes to the App Store and Google Play in February or March 2027.
On 2026-12-13 mz reviewed ADR 0091 and said: "free gets no
files/attachments, and some high but hard limit on number of tasks, size of
task title/notes so we cant get a user breaking our infra. and the rest
seems sensible."

Before this ADR:

- Synced files were the one server cost that grows with use (R2), but a free
  account could upload them while `ENTITLEMENT_ENFORCE` was false. An agent
  could upload through `tasks_attachment_add` and `PUT /v1/agent/upload`, and
  any app could push attachment rows.
- Nothing limited how many tasks, projects, areas, tags, conversation turns
  or files on a task one account holds. A task title could hold 2,000
  characters.
- Every plan limit except sharing waited for `ENTITLEMENT_ENFORCE`, which
  was false, with no date to turn it on.

## Decision

### 1. The free account adds no files

- A free account (plan limit `attachmentsGB` 0) adds no file on any
  surface: the apps, the web, the share extension, an agent
  (`tasks_attachment_add`, `PUT /v1/agent/upload`) and sync (a new
  attachment row). The server refuses with the plan-limit shape (402
  `attachments_not_in_plan`, upsell `file_sync`) and, on a sync push, with a
  rejected op of the same reason.
- This rule is **always on**, like sharing (spec §6.3). It does not wait for
  `ENTITLEMENT_ENFORCE`. Files cost money; the rule protects the server now.
- Files the account added while it had a paid plan or a trial stay readable
  and downloadable. It adds no new ones.
- The apps show the `file_sync` upsell ("Files need Plus") where the
  add-file control was. A rejected attachment op keeps the file on the device
  and raises no alert.
- **No account (local mode, ADR 0077) keeps device-only files.** They cost no
  server. When that person signs in to a free account, the files stay on
  that device and do not sync.
- ADR 0091 §1 said the free account keeps files on the device. This ADR
  replaces that line: a free account adds no files at all.

### 2. Ceilings on every plan, always on

The server enforces each ceiling on every plan, always. None waits for
`ENTITLEMENT_ENFORCE`. A ceiling is a cap on abuse, not a plan feature: the
pricing page does not show it. The agent spec and the refusal do.

| What | Free | Plus and Pro | Source |
|---|---|---|---|
| Tasks in an account (deleted not counted, finished counted) | 10,000 | 100,000 | `registry/plans.json` `limits.tasks` |
| Characters in a task, project, area or checklist title | 1,000 | 1,000 | `registry/entities.json` `limits.titleMax` |
| Characters in notes (task, project, area) | 100,000 | 100,000 | `limits.notesMax` (unchanged) |
| Projects in an account | 5,000 | 5,000 | `limits.maxProjectsPerAccount` |
| Areas in an account | 1,000 | 1,000 | `limits.maxAreasPerAccount` |
| Tags in an account | 1,000 | 1,000 | `limits.maxTagsPerAccount` |
| Conversation turns on a task | 1,000 | 1,000 | `limits.maxTurnsPerTask` |
| Files on a task | 100 | 100 | `limits.maxAttachmentsPerTask` |
| Checklist items on a task | 200 | 200 | `limits.maxChecklistItemsPerTask` (unchanged) |
| Tags on a task | 20 | 20 | `limits.maxTagsPerTask` (unchanged) |
| Size of one turn's note, question | 100,000, 10,000 | same | `limits.turnNoteMax`, `turnQuestionMax` (unchanged) |
| Files per account | none | 10 GB Plus, 50 GB Pro; 50 GB hard | `limits.attachmentsGB`, `maxUserAttachmentBytes` (unchanged) |

- The values live once: per-plan values in `registry/plans.json` `limits`,
  the rest in `registry/entities.json` `limits`. The generator writes them
  into the backend, the Rust core constants, Swift, Kotlin and TypeScript.
  No second copy.
- The Rust core does not validate titles or notes, so no core release is
  needed. The size rule lives in the wire schema (backend) and at each app's
  write boundary.
- **Where:** the TaskStore counts live rows once per push and refuses a new
  row past a ceiling (`task_limit_exceeded`, `project_limit_exceeded`,
  `area_limit_exceeded`, `account_tag_limit_exceeded`,
  `turn_limit_exceeded`, `attachment_limit_exceeded`). Sync, the REST API,
  the MCP tools, imports and agent uploads all write through it. A refused
  op carries `reason`, `limit` (the number) and `rule` (one sentence). An
  edit of a row that exists always goes through, so a lapsed account over a
  ceiling keeps working on what it has.
- **Titles and notes:** the wire schema refuses a longer value. The apps
  clamp a title to `titleMax` and notes to `notesMax` at the write boundary
  before they queue the op, so a person never meets the refusal.
- **Words:** the apps show the registry prompt `taskLimit` ("Your list is
  full", with the number from the refused op) for the task ceiling, and
  `ceilingReached` for the others. Agents get the refusal's message with the
  number. Copy went through the humanizer.

### 3. Plan limits turn on at 1.0

- `ENTITLEMENT_ENFORCE` turns `true` with the 1.0 release (mz, 2026-12-13),
  not before. mz names 1.0 with `scripts/cut-release.sh --version 1.0.0`;
  the same change sets the variable in `backend/wrangler.toml`.
- Before that day, #267's other items hold: the apps handle every 402 body,
  grants exist for testers and press, and a week of
  `entitlement_would_block` logs is read.
- ADR 0091 §4 drops the reverse trial, the device limit and the memory window
  (#1684). Until that change lands, enforcement applies the table as it
  stands. The upsell moments of #267 for a second device, the trial end and
  the history edge follow ADR 0091 (#1685), not this ADR.

## Defaults the agent chose (mz may overrule)

- The free no-files rule is always on, not behind `ENTITLEMENT_ENFORCE`. An
  open-beta account past its 14-day trial loses new uploads now.
- The task ceiling counts finished tasks. A free account with years of
  history near 10,000 tasks deletes old ones or moves to Plus.
- Projects 5,000, areas 1,000, account tags 1,000, turns per task 1,000,
  files per task 100. Each is far above what a person makes by hand.
- The apps clamp an over-long title and notes, and do not refuse them.
- A sign-in from local mode keeps that device's files on the device.
- Free sharing stays always on as before.

## Consequences

- No free account can grow R2 storage. The only growth paths left are paid
  plans, inside their quotas.
- One account cannot fill a Durable Object with millions of rows through an
  agent loop or a scripted import.
- A lapsed Plus account with more than 10,000 tasks keeps all of them but
  adds no new task until it is below the ceiling.
- The plan table, the agent spec and the registry carry new keys; the apps
  read `limits.tasks` from `GET /v1/entitlement`.
- The "no caps on any plan" promise changes to "the same on every plan, with
  high caps that keep the server safe".

## Rollout

The work lands in two backend changes, because the plan registry and the
entitlement code are paths that mz merges (factory risk rule):

1. The ceilings that do not depend on the plan: title and notes length,
   projects, areas and tags per account, turns and files per task.
2. The parts that read the plan: the free account adds no files, and the
   task ceiling per plan (`registry/plans.json` `limits.tasks`).

The apps follow in [#1692](https://github.com/septena/septena/issues/1692).

## Links

- `registry/plans.json`, `registry/entities.json`, `registry/surfaces.json`
  (prompts `taskLimit`, `ceilingReached`)
- `backend/src/limits/ceilings.ts`, `backend/src/store/TaskStore.ts`
  (`ceilingRefusal`), `backend/src/api/attachments.ts`
- `docs/agent-spec/spec.src.md` (Ceilings)
- [ADR 0010](0010-free-server-tier-with-limits.md) ·
  [ADR 0075](0075-plans-sell-memory-not-agents.md) ·
  [ADR 0077](0077-start-without-an-account.md) ·
  [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md)
