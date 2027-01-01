---
verified: 2027-01-01
owns:
  - SeptenaCore/Import
  - Septena/Shell/Tasks/ImportFlowView.swift
  - web/src/lib/import
  - web/src/components/ImportSourcesPanel.tsx
  - registry/import-sources.json
---

# Moving in: one import engine with source adapters

Status: **building** (I0 landed 2026-11-21, I1 2026-11-22, Todoist half of I4 2026-11-30, I5 2026-12-05, I6 golden fixtures 2026-12-31; I3 Microsoft To Do adapter written 2026-12-05; mz decided on 2026-12-15 to treat it as shipped until someone reports a problem, so the registry status is `ships` on iPhone, iPad and Mac with no real-account test)

Rests on [ADR 0021](adr/0021-one-import-engine-with-source-adapters.md).
Issues: #98 (coverage tracker), #99 (engine), #52 (Microsoft To Do), #100
(Todoist, TickTick), #101 (Superlist), #102 (Any.do, OmniFocus). Field
evidence per source: Starlings `/strategy/moving-in-data-access-research`.

## 1. Shape

```
source ──► adapter ──► ImportBundle (JSON, v1) ──► engine ──► mutators ──► store
                                                     │
                                         plan · apply · ledger · undo
```

- **Adapter:** reads one source, emits one bundle. Read-only on the source.
- **Bundle:** the internal API. Plain JSON, versioned, self-describing.
- **Engine:** the only code that looks at the user's existing data or writes.

Code: `SeptenaCore/Import/`.

| File | Job |
|---|---|
| `ImportBundle.swift` | The v1 bundle model (Codable, the wire shape). |
| `ImportSource.swift` | The adapter protocol, coverage declaration, and descriptor types. |
| `ImportSourceCatalog.swift` | The adapter catalog wired to `registry/import-sources.json`. |
| `ImportPlanner.swift` | Pure planner: bundle + existing data + options → plan + report. |
| `ImportApplier.swift` | Applies a plan through the mutators; undoes a batch. |
| `ImportLedger.swift` | One JSON file per batch: lineage, originals, outcome. |
| `ImportLegacyThingsLineage.swift` | Reads the pre-engine Things id table once into a `legacy` ledger batch (lineage only, never undone). |
| `Adapters/ThingsImportSource.swift` | Things database → bundle. |
| `Adapters/TodoistImportSource.swift` | Todoist API v1 full sync → bundle. |
| `Adapters/MicrosoftToDoImportSource.swift` | Microsoft To Do (Graph v1.0) → bundle: the adapter, the Graph client (paging, 429 `Retry-After`), the sign-in config. |
| `Adapters/MicrosoftToDoMapping.swift` | Graph JSON → bundle. Pure. It needs `Models.swift`, so `SeptenaCoreTests` cannot compile it; the app build compiles it. |
| `Adapters/MicrosoftToDoTime.swift` | Graph `dateTimeTimeZone` and `patternedRecurrence` → Septena times and repeats, plus retry and HTML helpers. Foundation only, tested in `SeptenaCoreTests` against doc-derived fixtures. |
| `Adapters/TodoistRepeatParser.swift` | Todoist's typed repeat text (`due.string`) → a Septena repeat. Foundation only, tested in `SeptenaCoreTests`. |

UI: `Septena/Shell/Tasks/ImportFlowView.swift` (source picker, preview,
apply, past imports with Undo), reached from Settings ▸ Privacy & Data ▸
Import and from the first-run "From Things" choice. An `account` source shows
a token field instead of a file picker.

## 2. The bundle (v1)

Top level:

| Field | Type | Rule |
|---|---|---|
| `format` | `"septena.import"` | Fixed. |
| `version` | `1` | The engine refuses versions it does not know. |
| `source` | object | `app` (catalog id, e.g. `things`), `adapter` (`name@version`), `account` (optional, a label the user can recognise, never a secret), `exportedAt` (ISO time). |
| `areas`, `projects`, `headings`, `tasks` | arrays | See below. Every item has `sourceId`. |
| `unsupported` | array | Adapter-declared losses: `{ entity, field, count, note }` for data the adapter saw but cannot put into the bundle (for example To Do's My Day, which Graph does not expose). |

Every item carries:

- `sourceId`: the source's own stable id. Unique per entity in the bundle.
- `original`: optional, the source record as JSON, kept in the ledger for
  recovery. Capped at 16 KB per item; larger originals are cut and flagged.

Entities:

| Entity | Fields |
|---|---|
| area | `title`, `notes`, `emoji`, `position` |
| project | `title`, `area` (area `sourceId`), `notes`, `status` (`active`/`done`/`cancelled`), `completedAt`, `position` |
| heading | `title`, `project` (project `sourceId`), `position` |
| task | `title`, `notes`, `area`, `project`, `heading` (source ids), `status` (`open`/`done`/`cancelled`), `trashed`, `today`, `scheduled` and `deadline` (`YYYY-MM-DD`), `completedAt`, `createdAt`, `position`, `reminder` (`fireAt`, `mode`), `recurrence` (`unit`, `interval`, `afterCompletion`, `weekdays`, `monthDay`, `ordinalWeekday`), `checklist` (`[{ title, done }]`), `tags` (`[String]`), `starred`, `sourceURL` |

Dates: `scheduled` is the day the user plans to work on the task. `deadline`
is the day it is owed. `reminder.fireAt` is the alert time. An adapter never
puts one into another.

`position` is the source's own order inside the item's list. Only the order
matters; the engine renumbers.

## 3. Adapters

An adapter conforms to `ImportSource`:

- `id`: the source's id in `registry/import-sources.json`, which holds its
  name, status and input kind (`file`, `localLibrary`, `account`).
- **coverage**: for every bundle field, `mapped`,
  `preserved` (kept in originals only) or `unsupported`.
- `read(...) async throws -> ImportBundle`.

The catalog is `registry/import-sources.json`: every known source with its
status (`ships`, `planned`, `assisted`), in the order people see. The app reads
it through `ImportSourceCatalog`, the site through `lib/moving-in.ts`. No copy
names importers by hand. Apple Reminders ships through its own Inbox screen,
not the engine.

Rules:

- Read-only on the source. An adapter never deletes or marks source data.
- No title matching, no dedup, no knowledge of Septena rows. That is the
  engine's job.
- Cloud sources sign in with the provider's OAuth (PKCE, read-only scope) in
  the app. The token stays on the device and is dropped after the read.
- Exception, Todoist (2026-11-30): the user pastes their personal API token
  (Todoist ▸ Settings ▸ Integrations ▸ Developer). It needs no app
  registration and no Septena server. The token lives only in the import
  screen's state and is cleared after the read. A personal token is not
  scoped, so it can write; the adapter only calls the read-only full sync.
  OAuth sign-in (Todoist supports PKCE public clients through a Client ID
  Metadata Document, `data:read`) replaces the paste later.

## 4. The engine

### 4.1 Plan (dry run)

`ImportPlanner.plan(bundle:existing:options:)` is pure. It reads a snapshot
of the user's areas, projects and prior import lineage, and returns:

- the creates, in order (areas → projects → headings → tasks), each with the
  Septena id it will get;
- the merges: a source area or project whose title matches a live Septena one
  (case- and space-insensitive) maps onto it *(default: merge on)*;
- the skips: items already imported in an earlier batch (lineage match), and
  trashed, completed or cancelled items the options leave out;
- the **report**: per entity, counts of create / merge / skip; per field, the
  disposition (`mapped`, `transformed`, `preserved`, `unsupported`) with a
  count; dangling references (a task whose project is not in the bundle goes
  to its area or the Inbox, and the report says so).

Options *(defaults)*: include completed `false`, include cancelled `false`,
include trashed `false`, merge matching titles `true`, checklist into notes
`false`, tags into notes `false`, re-import deleted `false`.

### 4.2 Field dispositions

| Field | Today | When the feature ships |
|---|---|---|
| checklist | `mapped` (#76) | |
| tags | `mapped` (#96) | |
| starred | `mapped` (#127) | |
| reminder, recurrence, headings, dates, notes, status, order | `mapped` | |
| refs | `mapped` (#387; `TaskRefCore.isAvailable` is true) | |
| sourceURL | Converted to a `from` reference when `TaskRefCore.parse` accepts it, else `transformed`: appended to notes as a link line | |
| completedAt | `transformed` on completed tasks: "Completed tasks show the import day in the Logbook." | |

A `preserved` field is never lost: the batch ledger keeps the item's original
and the bundle values. When the feature ships, a re-run of the batch fills
the field in (I5: the "Fill in" button on a past batch; it sets a field only
where the task has none, and the batch record lists what it filled).

### 4.3 Apply

`ImportApplier.apply(plan:)` runs on the main actor through `TaskMutator`,
`AreasMutator` and `ProjectsMutator`. Each created row carries
`source = "import:<app>"`. The applier:

1. writes the ledger file first with state `applying`;
2. creates in dependency order and records each created id in the ledger as
   it goes;
3. sets the ledger state to `applied` with the reconciled counts (planned vs
   created vs failed);
4. on a thrown error, stops, marks the ledger `partial`, and reports what was
   created. Running the same bundle again resumes: lineage makes the created
   items skips.

### 4.4 Ledger

One JSON file per batch at `Application Support/Septena/Imports/<batchId>.json`:
batch id, source, options, applied time, state, the report, and one entry per
item: entity, source id, Septena id, `created` or `merged`, and the original.
Lineage for later plans is the union of all ledgers not in state `undone`
(`applying` counts too: an app that quit mid-import still owns the rows it
recorded).

### 4.5 Undo a batch

`ImportApplier.undo(batchId:)` deletes (to Recently Deleted, never purge)
every row the batch **created** that the user has not changed since. A row
counts as changed when its `updatedAt` is later than the batch's applied
time. Changed rows stay and the result lists them. Merged areas and projects
are never deleted. An imported project or area stays when it still holds a
task the batch did not create. The ledger state becomes `undone`.

## 5. Sources and phases

| Phase | Work | Issue |
|---|---|---|
| **I0** | Bundle v1, adapter protocol, catalog, planner, applier, ledger, undo. Things adapter produces a bundle. No UI change. | #99 |
| I1 | Moving-in UI on the engine: source picker, preview with dispositions, apply with progress, batch list with undo. The Things screen moves onto it; the old Things mapper, apply loop and `ThingsImportMapping` go (their id table is read once into a ledger so earlier imports keep their lineage). | #99 |
| I2 | Reminders adapter (EventKit): lists, sections, notes, dates, alarms, flags, subtasks, recurrence. Source stays untouched. | #99 |
| I3 | Microsoft To Do adapter (Graph v1.0, `Tasks.Read`, personal accounts): lists, tasks, steps, notes, due and reminder times, importance, recurrence, linked resources. **Shipped 2026-12-15 on the Apple apps (§8), with doc-derived fixtures and no real-account test: mz treats it as done until a report says otherwise. Web, Android, Windows and Linux wait for the engine ports (#1757, #1758, #1759).** Attachments, My Day, list groups, manual order and collaborators are `unsupported` and declared. Then the step-by-step section on `septena.app/moving-in/microsoft-to-do`. | #52 |
| I4 | Todoist (API v1 full sync, personal token: **landed 2026-11-30**, §7) and TickTick (Open API v1) adapters. | #100 |
| I5 | Re-run a batch to fill fields that became `mapped` (checklists, tags, star). Landed 2026-12-05. | #99 |
| I6 | Registry fixtures: bundle JSON Schema (`registry/conformance/import-bundle.schema.json`), planner/fill golden cases (`import-planner.json`), and Todoist adapter/repeat golden cases (`import-todoist.json`), verified against the Apple engine in `SeptenaCoreTests/ImportConformanceTests.swift` for the TypeScript and Kotlin ports (#1539). | #99, #21, #1539 |
| later | Superlist (CSV), OmniFocus (CSV/TaskPaper), Any.do (assisted paste). | #101, #102 |

## 6. Open questions

| Question | Default |
|---|---|
| Where does the engine run? | In the app (ADR 0021). |
| Do cloud-source tokens touch our server? | No. In-app OAuth, dropped after the read. |
| Merge areas and projects with matching titles? | Yes, shown in the preview, per-item override in I1. |
| Checklists before #76 ships | Preserved, not written into notes, unless the user turns that on. |
| Undo across devices | No. The ledger is per device. |
| Import into a paid-only feature (attachments sync) | Attachments import as local attachments; sync follows the plan rules. |

## 7. Todoist mapping (I4)

One `POST https://api.todoist.com/api/v1/sync` with `sync_token=*` and
`resource_types=["user","projects","sections","items","notes","reminders"]`.
Deleted and archived rows are left out.

| Todoist | Septena |
|---|---|
| Inbox project | Not created. Its tasks go to the Inbox. Its sections are left out (declared). |
| Top-level project with sub-projects | An area. When it also holds tasks or sections, a project with the same name in that area takes them. |
| Other project | A project. A sub-project deeper than one level keeps its path in the title (`Clients / Acme`). |
| Section | A section (heading). |
| Sub-task | A task right after its parent, in the same project and section. |
| `content`, `description` | Title, notes. |
| Comments (`notes`) and their file links | Appended to the notes, oldest first. |
| `due.date` | Scheduled day. A due time becomes a reminder: floating, or fixed when the date ends in `Z`. |
| Absolute reminder | The reminder when the due date has no time. Relative and location reminders are declared. |
| `deadline.date` | Deadline. |
| `due.is_recurring` + `due.string` | A repeat, through `TodoistRepeatParser` (English forms; `every!` counts from completion). Other rules import once and are declared. |
| `labels` | Tags. |
| `priority` 4 (shown as P1) | Starred. The value stays in the original. |
| `child_order`, `section_order` | Order. |
| Completed tasks | Not read (the full sync returns open tasks only). |
| `duration`, assignees | Not imported. |

The web client ships the TypeScript import engine and Todoist adapter (`web/src/lib/import/`, `web/src/components/ImportSourcesPanel.tsx`, #1540), verified against all three I6 conformance fixtures. The Android Kotlin port follows in #1541.

## 8. Microsoft To Do mapping (I3)

Status: shipped on 2026-12-15 (mz: treat it as done until someone
complains). It is written from Microsoft's published Graph v1.0 reference, and
no real account has been read. The registry has `microsoft-todo` at `ships`, so
the row shows its detail line and no Beta label. A report from a real account
becomes a fix, and its output replaces the doc-derived fixtures in
`SeptenaCoreTests/MicrosoftToDoFixtures.swift`. The ports to the other clients
are #1757 (web), #1758 (Android) and #1759 (Windows and Linux).

Sign-in: OAuth 2.0 authorization code with PKCE, a public client, the
`consumers` authority (personal accounts), scope `Tasks.Read` only, through
`ASWebAuthenticationSession`. No `offline_access`: the access token lasts for
one read and is dropped. Septena's server is not involved. The client id comes
from the build setting `MICROSOFT_IMPORT_CLIENT_ID` (Info.plist key
`SeptenaMicrosoftImportClientID`). It is not a secret. Empty means "not set
up": the screen says so and release builds hide the row. The app registration
needs the redirect URI `septena-msimport://auth` (public client) and the
delegated `Tasks.Read` permission. That registration is "Septena import" in the
Centaur Labs Entra tenant; its client id is committed in `Config/Base.xcconfig`. The server's web sign-in registration
(`MICROSOFT_CLIENT_ID` on the Worker) is a confidential web client with an
https redirect, so it cannot serve this flow unless that URI is added to it.

Reads: `GET /me/todo/lists`, then per list `GET .../tasks?$expand=checklistItems,linkedResources`
(falls back to one call per task for steps and links when Graph does not
expand), all followed through `@odata.nextLink` on `graph.microsoft.com` only.
`429`, `502`, `503` and `504` wait for `Retry-After` and retry. At most four
requests run at once, the per-mailbox limit.

| Graph | Septena |
|---|---|
| Default list (`wellknownListName` `defaultList`) | Not created. Its tasks go to the Inbox. |
| Other list, shared and "Flagged email" included | A project. |
| `title`, `body` | Title, notes. HTML bodies become plain text. |
| `dueDateTime` | Deadline (the day it is owed). |
| `startDateTime` | Scheduled day. |
| `reminderDateTime` with `isReminderOn` | Reminder. A zone Foundation knows gives a fixed moment. An unknown zone keeps the clock time, floating, and is declared. |
| `recurrence` daily, weekly, `absoluteMonthly`, `relativeMonthly` (one weekday) | A repeat, counted from the due date (Graph has no "after completion"). |
| `recurrence` `absoluteYearly` | A yearly repeat when its month and day are the due date's. |
| Other recurrence, and any recurrence on a completed task | Imports once, declared. |
| Recurrence range with an end | The repeat imports without an end, declared. |
| `importance` high | Starred. |
| `categories` | Tags. |
| `status`, `completedDateTime` | Done with the completion time. Waiting on others and deferred import as open, declared. |
| `checklistItems` | Checklist, in creation order. |
| `linkedResources` with a web address | A reference (`about`). The rest stays in the original. |
| `createdDateTime` | Created time. |
| Attachments | Not imported, counted (`hasAttachments`). |
| List groups, My Day, manual order | Not exposed by Graph. Declared. Tasks keep the order Graph returns. |
| Shared-list members, assignees | Not exposed. Declared. |
