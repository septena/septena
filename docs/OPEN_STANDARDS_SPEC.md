# Open standards: CalDAV, JSCalendar, open formats and an MCP profile — spec

**Status:** proposal (2026-12-05). Defaults marked *(default)* stand unless mz overrules.
**Decision:** [ADR 0081](adr/0081-open-standards-first.md).
**Builds on:** [ADR 0011](adr/0011-self-hostable-backend.md), [ADR 0015](adr/0015-shared-registries-for-cross-platform-clients.md), [ADR 0021](adr/0021-one-import-engine-with-source-adapters.md), [ADR 0050](adr/0050-septena-publishes-its-agent-contract.md), [DATA_EXPORT_SPEC.md](DATA_EXPORT_SPEC.md), [TASK_TIMES_AND_ICAL_SPEC.md](TASK_TIMES_AND_ICAL_SPEC.md), `registry/entities.json`, `registry/import-sources.json`.

## 1. Goal

A person who uses an open-source task app keeps it and uses Septena on the
same tasks. A person who leaves Septena takes every task in a standard format.
An agent written for one task app works with Septena, and the reverse.

## 2. Phases

Each phase ships on its own. Later phases read the registry of phase 1. The order of work across these phases and the coexistence work (Microsoft To Do, Apple Reminders, Google Tasks) is ADR 0081 §8.

| Phase | What | Issue |
|---|---|---|
| OS1 | Interop registry: field mapping Septena ↔ JSCalendar ↔ VTODO ↔ todo.txt, with round-trip fixtures | #1343 |
| OS2 | Export in JSCalendar, `.ics` (VTODO) and todo.txt, next to JSON, Markdown and CSV (#130) | #1344 |
| OS3 | CalDAV task server on the backend (replaces the IC2 scope, #255) | #255 |
| OS4 | Importers: `.ics` / VTODO files, Tasks.org backup, todo.txt (ADR 0021 adapters, bundle v2) | #1345 |
| OS5 | Open MCP profile for task apps, and Septena's conformance | #1346 |
| OS6 | CalDAV client: two-way sync with a server the user already runs (Nextcloud, Radicale, Fastmail) | #1347 (allowed by ADR 0082) |

## 3. OS1: the interop registry

`registry/interop.json` holds one row per Septena task field, with its
JSCalendar property, its VTODO property and its todo.txt form. Generated
readers for Swift, Kotlin, TypeScript and Rust come from
`scripts/gen-registries.mjs`, as for every registry. Round-trip rules that
touch more than one field (recurrence, subtasks, status) live in
`core/crates/septena-core` with vectors in `registry/conformance/interop/`.

First mapping *(default)*:

| Septena | JSCalendar `Task` | VTODO | todo.txt |
|---|---|---|---|
| `id` | `uid` (`<id>@septena.app`) | `UID` | `id:<id>` |
| `title` | `title` | `SUMMARY` | text |
| `notes` | `description` | `DESCRIPTION` | none |
| `status` open / done / cancelled | `progress` needs-action / completed / cancelled | `STATUS` NEEDS-ACTION / COMPLETED / CANCELLED | `x ` prefix for done |
| `completedAt` | `progressUpdated` | `COMPLETED` | completion date |
| `scheduled` (+ `startTime`, `timeZone`) | `start` (+ `timeZone`) | `DTSTART` | `t:` |
| `deadline` | `due` | `DUE` | `due:` |
| `durationMinutes` | `estimatedDuration` | `DURATION` | none |
| `tags` | `keywords` | `CATEGORIES` | `@tag` |
| `starred` | `priority` 1 | `PRIORITY:1` | `(A)` |
| `project` / `area` | `septena:project`, `septena:area`; the CalDAV collection is the project | the collection; `X-SEPTENA-AREA` | `+project` |
| `heading` | `septena:heading` | `X-SEPTENA-HEADING` | none |
| `position` | `septena:position` | `X-APPLE-SORT-ORDER` (read and written) | none |
| recurrence fields | `recurrenceRules` | `RRULE` | `rec:` |
| `reminderAt` | `alerts` | `VALARM` (`TRIGGER;VALUE=DATE-TIME`) | none |
| checklist items | `septena:checklist` | `X-SEPTENA-CHECKLIST` (JSON, base64) | none |
| parent of a checklist item made in another app | `relatedTo` parent | `RELATED-TO;RELTYPE=PARENT` | none |
| `waitingOn` | `septena:waitingOn` | `X-SEPTENA-WAITING-ON` | none |
| `createdAt` / `touchedAt` | `created` / `updated` | `CREATED` / `LAST-MODIFIED` | creation date |

Rules:

1. **Keep what you do not understand.** Every property and parameter that is
   not in the mapping is stored as written, per task, and written back on the
   next output. This includes other apps' `X-` properties.
2. **Subtasks.** A VTODO with `RELATED-TO;RELTYPE=PARENT` that points at a
   Septena task becomes a checklist item of that task *(default)*. If it has
   its own dates, tags or children, it stays a task with
   `septena:parent` *(default)*, and Septena shows it under the parent.
3. **Recurrence.** An `RRULE` that Septena's model can hold maps to the
   recurrence fields. One it cannot hold is kept as written; the task shows as
   repeating, and Septena does not rewrite the rule.
4. **Time zones.** A floating `DTSTART` (no `TZID`) is a floating Septena time,
   as `timeZone` null already means.
5. **Deleted.** A task in the trash is not served. A purge removes it.

## 4. OS2: export formats

Added to the export picker of DATA_EXPORT_SPEC §1, free on every level and with
no account:

- **JSCalendar**: one JSON file, an array of `Group` objects, one per list
  (project; a task with no project goes in its area's list; a task with
  neither goes in a last list), each holding `Task` objects, all `septena:`
  extensions present.
- **`.ics`**: one `VCALENDAR` per list with VTODO components and
  `X-WR-CALNAME` set to the list name. One list is one `.ics` file. More than
  one list is one `.zip` with one `.ics` per list. *Why:* Tasks.org and
  Thunderbird import one `.ics` into one list or calendar. One calendar for
  everything would put every task in one list and lose the projects. The list
  rule is the same as for CalDAV (`lists-are-collections`).
- **todo.txt**: one file, open tasks first, then done (a cancelled task is
  done with `status:cancelled`). One line per task, written by the core
  function `taskToTodotxt`. The project is `+Project`, a tag is `@tag`
  (spaces and colons become `_`). `t:` is the start day, `due:` the deadline,
  `rec:` the repeat (`+` marks a repeat that does not follow completion), a
  starred task has priority `(A)` (`pri:A` once done). The area travels as
  `list:`, and the extensions `heading:`, `position:`, `duration:`,
  `waiting-on:` and `checklist:` (encoded as in VTODO) use the names of
  `registry/interop.json`. `id:` ends the line. Notes and the reminder have no
  todo.txt home and no extension, so the line does not hold them.

Web ships these first (#1344). The converters run in the core (the WASM
package, cargo feature `interop`); the web app shows the three buttons when the
pinned core has them. The other platforms follow in OS2b (#1354) after web is
approved.

The lossless Septena JSON stays the restore format.

## 5. OS3: the CalDAV task server

- **Address:** `https://api.septena.app/dav/` with `/.well-known/caldav`
  redirect. Self-hosted backends serve the same paths.
- **Collections:** one VTODO-only calendar collection per project, one for
  each area's tasks without a project, and one for tasks with no area
  (it is a CalDAV collection only; Septena shows those tasks where it does today). `supported-calendar-component-set` is VTODO.
- **Methods:** `OPTIONS`, `PROPFIND`, `REPORT` (`calendar-query`,
  `calendar-multiget`, `sync-collection` per RFC 6578), `GET`, `PUT` with
  `If-Match`, `DELETE`, `MKCALENDAR` (creates a project) *(default)*.
- **Auth:** HTTP Basic with an app password. Settings ▸ Connections creates
  one per device, shows it once, and revokes it. The password reaches only
  `/dav/`.
- **Writes go through the store.** A `PUT` is one store change, with the same
  rules as an MCP or app write: the human-only stop, the claim rules, Review
  (ADR 0044). A `PUT` that completes an agent-held task is refused the same way
  a tool call is.
- **`DELETE`** moves the task to the trash. It never purges.
- **ETags** are the row `rev`. The `CTag` and sync token come from the store's
  change sequence.
- **Plan:** needs an account. Each CalDAV client counts as a device under the
  plan's device count (ADR 0077) *(default)*.
- **Clients to test against:** Tasks.org, DAVx5 with jtx Board and OpenTasks,
  Thunderbird, Apple Reminders (CalDAV account), GNOME Evolution. Their real
  `PUT` bodies are conformance fixtures.

The IC1 read-only `.ics` feed stays for calendar apps. A VEVENT calendar for
drag-to-reschedule (old IC2) is not built *(default)*.

## 6. OS4: importers

Adapters under ADR 0021, producing bundle v2 (JSCalendar tasks plus Septena
lists). Each one is a row in `registry/import-sources.json`:

- `ics`: a `.ics` file with VTODO components (any CalDAV app's export).
- `tasks-org`: a Tasks.org backup (`.json`).
- `todo-txt`: a todo.txt file.

## 7. OS5: the open MCP profile

- **Repository:** `septena/tasks-mcp-profile`, a new public repo in the
  `septena` GitHub org (mz, 2026-12-05), under an open license (CC BY 4.0
  for the text, MIT for the vectors and runner) *(default)*. The tool names
  carry no Septena branding, so other apps can adopt them.
- **Content:** derived from `docs/agent-spec/spec.src.md` with the
  Septena-specific parts removed:
  - core tools: `tasks_search`, `tasks_get`, `tasks_create`, `tasks_update`,
    `tasks_complete`, `tasks_list_lists`, with JSCalendar `Task` in and out;
  - the error envelope and idempotency keys of ADR 0050;
  - optional modules: source references (`refs`, `tasks_find_by_ref`), the
    agent loop (claim, release, hand-off to the person), conversations.
- **Septena:** already uses these names for most tools. It adds the missing
  ones as aliases and passes the profile's vectors in backend CI.
- **Outreach:** an issue or discussion on the projects of other open task
  apps (Tasks.org, Vikunja, Super Productivity) and their MCP servers, after
  the first version is published.

## 8. Decided

1. OS6 CalDAV client: allowed. ADR 0082 supersedes ADR 0038 (mz,
   2026-12-05: "connectors are fine"). Build after OS3.
2. The MCP profile lives in the `septena` GitHub org (mz, 2026-12-05).
