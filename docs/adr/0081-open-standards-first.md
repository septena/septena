# 0081. Open standards first: Septena works with the apps people already use

- Status: accepted (2026-12-05): direction decided; work filed as issues
- Date: 2026-12-05
- Deciders: mz (direction: "go big on OSS compatibility, become the best
  option for most people, not by being opinionated but by embracing other
  platforms"), agent (standards and order)
- Amends: [ADR 0021](0021-one-import-engine-with-source-adapters.md) (import
  bundle v2 is JSCalendar-based)
- Extends: [ADR 0011](0011-self-hostable-backend.md),
  [ADR 0050](0050-septena-publishes-its-agent-contract.md),
  [TASK_TIMES_AND_ICAL_SPEC.md](../TASK_TIMES_AND_ICAL_SPEC.md) (re-scopes
  IC2, #255), [DATA_EXPORT_SPEC.md](../DATA_EXPORT_SPEC.md) (#130)
- See: [ADR 0082](0082-connectors-are-allowed.md) (connectors are allowed;
  supersedes ADR 0038).

## Context

Septena moves people in from closed apps (Things, Todoist, Microsoft To Do)
through device-side adapters (ADR 0021). It has no way to live next to another
app. A user who keeps Tasks.org on an Android phone, Thunderbird on a desktop,
or a Nextcloud server, must leave those to use Septena.

The open-source task world already agrees on one standard:

- **iCalendar VTODO** (RFC 5545) is the to-do record.
- **CalDAV** (RFC 4791) syncs it. Tasks.org, DAVx5, jtx Board, OpenTasks,
  Thunderbird, Evolution, GNOME To Do, Nextcloud Tasks, Vikunja, Super
  Productivity and Apple Reminders (CalDAV account) all speak it.
- **JSCalendar** (RFC 8984) is the JSON form of the same model, with a `Task`
  object. JMAP for Tasks builds on it.
- **todo.txt** is the plain-text format many command-line tools share.

For agents there is no standard. MCP defines how a tool is called, not what a
task is. Every task app ships its own MCP tool names and shapes, so every agent
skill works with one app only.

IC2 (#255) planned a VEVENT-only CalDAV calendar for drag-to-reschedule. That
helps calendar apps and does nothing for task apps.

## Decision

1. **Septena meets other apps on their standard, and does not ask them to meet
   ours.** When a standard exists for a thing, Septena reads and writes it. A
   Septena-only format is allowed only where no standard exists, and then
   Septena publishes it openly.
2. **Septena is a CalDAV task server.** `api.septena.app` (and every
   self-hosted backend, ADR 0011) serves each project as a VTODO collection,
   two-way, with a per-user app password. Tasks.org, DAVx5 and Thunderbird
   sync with Septena as they sync with Nextcloud. This replaces the
   VEVENT-only scope of IC2 (#255). The read-only `.ics` feed (IC1) stays.
3. **Nothing another app writes is lost.** Septena keeps every property it
   does not understand (other apps' `X-` properties, unknown parameters) and
   writes it back unchanged. Septena's own fields with no standard home
   travel as `X-SEPTENA-*` properties. A round trip through any compliant
   client leaves the task as it was.
4. **JSCalendar is Septena's exchange format.** The export (#130) writes
   JSCalendar `Task` objects with Septena extensions in a `septena:`
   namespace. Version 2 of the `septena.import` bundle (ADR 0021) carries
   JSCalendar tasks, so a VTODO, a Tasks.org backup and a todo.txt line all
   reach the engine in the same shape. The lossless Septena JSON backup stays
   for restore.
5. **Septena imports and exports the open formats.** Import: `.ics` files
   with VTODO, Tasks.org backups, todo.txt. Export: JSCalendar, `.ics`,
   todo.txt, Markdown, CSV. All of them are free on every plan level and work
   with no account (ADR 0077), except CalDAV sync, which needs the server.
6. **One mapping, in the registry.** The field mapping between
   `registry/entities.json` and VTODO, JSCalendar and todo.txt lives in
   `registry/interop.json`, with round-trip fixtures in
   `registry/conformance/`. The server, every client and the import engine
   read it (ADR 0015). Nobody writes a second mapping.
7. **Septena publishes an open MCP profile for task apps.** It grows out of
   the agent spec Septena already publishes (ADR 0050): the same error
   envelope, idempotency keys and conformance vectors, with the
   Septena-specific parts taken out. The profile is a small set of tool names
   and shapes (search, get, create, update, complete, list lists) with
   JSCalendar tasks, plus the parts Septena has that others do not: source
   references for safe repeats, and the claim, release and review loop for
   agents. It is published under an open license in its own repository in the `septena`
   GitHub org, with
   no Septena branding in the tool names. Septena's MCP server conforms first
   and keeps its richer tools next to the profile. Other task apps are invited
   to adopt it.
8. **Order (amended 2026-12-05).** Most people do not use an open-source
   task app. They use Apple Reminders, Google Tasks, Microsoft To Do, Todoist
   or Things. So the order puts what most people need first, and the open
   protocols after:
   1. The interop registry, kept small (#1343): every importer, export and
      sync below reads it.
   2. Open-format export, web first (#1344, then #1354 on every other
      platform).
   3. Moving in from Microsoft To Do (#52), which closes on 30 June 2027,
      then TickTick (#100). Todoist ships.
   4. Two-way sync with Apple Reminders lists (#1352), then a two-way Google
      Tasks connector (#1353, spec first).
   5. The CalDAV task server (#255), the open-format importers (#1345) and
      the open MCP profile (#1346).
   6. Two-way sync with a CalDAV server the person runs (#1347).

   The read-only `.ics` calendar feed (IC1, #166) already ships.
9. **Who it is for, and how we know it works.** The audience is people who
   arrive with tasks in another app, and people who keep using another app
   next to Septena. The measures: the number of people who complete a
   move-in, and the number of accounts with a live sync to another app (a
   connector, Reminders, or a CalDAV client) after 30 days. `/admin` counts
   both once the first sync ships (ADR 0043: counts only).

## Consequences

- A Tasks.org user keeps Tasks.org and gets Septena's agents, Review and the
  other clients on the same tasks. Septena competes on what it adds, not on
  what it locks in.
- Leaving Septena gets easier. That is the point of the decision.
- CalDAV clients are not uniform. Subtask relations (`RELATED-TO`), recurrence
  rules and sort order differ between clients, so the conformance fixtures
  include real files from Tasks.org, Thunderbird and Apple Reminders.
- Some Septena concepts have no VTODO form: headings, checklists, agent
  state, conversations, fading. They travel as `X-SEPTENA-*` properties.
  Other clients do not show them, and the preservation rule (decision 3)
  keeps them safe.
- A recurrence rule that a client writes and Septena cannot represent is kept
  as written. Septena shows the task as repeating with a note, and does not
  rewrite the rule.
- CalDAV needs an app password, a second credential next to the sign-in. It
  is created and revoked in Settings, one per device.
- The MCP profile is outward-facing. If no other app adopts it, it costs one
  spec and a set of aliases on our server.
- A CalDAV client of a third-party server (two-way sync with a user's own
  Nextcloud) is allowed under ADR 0082 and filed as OS6 (#1347).

## Links

- Spec: [OPEN_STANDARDS_SPEC.md](../OPEN_STANDARDS_SPEC.md)
- RFC 5545 (iCalendar), RFC 4791 (CalDAV), RFC 6578 (sync-collection),
  RFC 8984 (JSCalendar), RFC 9553 (JSContact, not used)
- Issues: #1343 (OS1), #1344 (OS2), #255 (OS3), #1345 (OS4), #1346 (OS5), #1347 (OS6); related #128, #130, #102
