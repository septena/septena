---
verified: 2026-12-08
owns:
  - registry/destinations.json
  - registry/entities.json
  - core/crates/septena-core/src/sort.rs
  - registry/conformance/list-sort.json
  - registry/settings.json
---

# List Sort — Spec

> **Status:** building (#779). Decided by mz on 2026-11-27: sort is a view
> setting per list, not a one-time rewrite of the manual order.

A list with a manual order can take a **Sort By** choice. Today has none
(mz, 2026-11-30): it always shows the manual order. Sorting changes only
how the list shows its tasks. It never writes a task position, so Manual
shows the user's own order again.

## 1. Where it applies

| List | Sort By |
|---|---|
| Today (`today`), its Inbox band included | no: manual order only |
| Anytime (`anytime`) | yes |
| Every project page | yes |
| Every area page | yes |
| Upcoming, Repeating, Logbook, Review, Starred, Faded, Recently Deleted | no: they have a fixed order |

The smart lists that take a sort are the destinations with
`supportsSort: true` in `registry/destinations.json`. Read that flag;
never list them by hand.

## 2. Choices

The `listSort` enum in `registry/entities.json`:

| Value | Label | Order | Tasks without the field |
|---|---|---|---|
| `manual` | Manual | the stored manual order (default) | — |
| `when` | When | earliest When date first | at the bottom |
| `deadline` | Deadline | earliest deadline first | at the bottom |
| `title` | Title | A to Z, ignoring case and accents (case folding covers Latin letters) | an empty title at the bottom |
| `created` | Created | newest first (`createdAt`, else the `created` day) | at the bottom |
| `touched` | Last touched | newest touch first (`touchedAt`), so the task nobody touched for longest is at the bottom (#908) | read as touched at creation (`createdAt`, else the `created` day); with neither, at the bottom |

## 3. The rule (shared core)

`sort_tasks(tasks, sort) -> [id]` in `core/crates/septena-core/src/sort.rs`.
Hosts call it through the JSON entry point:
`invoke_json("sortTasks", {"tasks": [TaskSnapshot…], "sort": "<value>"})`
returns a JSON array of task ids. It has no typed FFI export: that would put
the native slices over their size budget. Vectors:
`registry/conformance/list-sort.json`.

- The host passes the tasks of **one group**, already in manual order.
- Each snapshot carries `touchedAt` for Last touched, as fade reads it.
- The sort is stable: manual order breaks every tie.
- An invalid stored day reads as no date.
- Never re-implement the comparison in Swift, Kotlin or TypeScript.
  `manual` returns the input, so a host can call the core for every sort.

## 4. Groups

A list that shows groups sorts inside each group. Groups keep their order.

- Anytime: inside each area or project group.
- A project page: inside each heading, and inside the tasks above the first
  heading. Headings keep their manual order.
- An area page: inside each group the page shows.
- Completed tasks shown at the end of a list keep their place.

## 5. Storage

One synced record setting, `listSort` in `registry/settings.json`:

- Key: the list key. A smart list uses its destination id
  (`anytime`). A stored `today` key from an older client is ignored. A project uses `project:<id>`, an area `area:<id>`.
- Value: a `listSort` value other than `manual`. Manual is the absence of a
  key: picking Manual removes it.
- At most 256 entries. On write, a client drops keys for projects and areas
  that no longer exist.
- Synced, like the sidebar order: every device shows the same sort.
- **A write changes only the lists it names (#827).** A client pushes
  `fields: { value, patch }`. `patch` holds the keys that changed: a list's
  new sort, or null when the list went back to Manual or its project or area
  is gone. The backend applies the patch to the stored record and ignores
  `value`, so two devices that sort different lists both keep their choice,
  in either order. `value` is the client's own full record: it stays the
  local row, so a pull does not overwrite the write while it waits. Two
  queued writes on one device merge their patches.
- **Same list, two devices:** the write the backend applies last wins.
- **Older clients** send `value` alone. It replaces the whole record, as
  before #827. A patch sets the newest key last; over 256 entries the backend
  drops the oldest keys the patch does not name.
- `ui: false`: the choice lives in the list's own menu, not in Settings.

## 6. Interaction

- **Menu.** Each list that takes a sort has a Sort By menu with every
  choice of §2 and a check on the current one. An option with a `featureId`
  in `registry/settings.json` shows only where that capability ships or is
  partial (Last touched: web first, the other platforms in #908 phase 2).
  Web also leaves out a choice its pinned core cannot sort by yet (the core
  refuses it), and shows a stored choice of that kind as Manual. It sits where the list keeps its
  other list-level commands: the list's toolbar or header menu on iPhone,
  iPad, Android and web, and a Sort By submenu in the Mac View menu for the
  list in focus.
- **Indicator.** When the sort is not Manual, the list header shows one line,
  "Sorted by <label>", so the user knows why the list does not follow their
  drag order.
- **Drag.** In a sorted list, drag-to-reorder between rows is off. Dragging a
  task to the sidebar, to Today or to another project still works. Headings
  still reorder in a sorted project.
- **New and edited tasks.** A task lands in its sorted place. A row in inline
  edit (a new draft or a rename) keeps the place where it appeared until the
  edit ends, then moves. A row never jumps away under the user's cursor.
- **Undo.** Changing the sort is a view change and is not on the undo stack.

## 7. Not in scope

- A sort for Upcoming, Logbook or Review.
- Sort direction (ascending or descending): each choice has one direction.
- A priority sort: Septena has no priority field.
- An MCP or REST parameter. Agents read the manual order.

## 7. Bands (ADR 0069)

Before any sort shows, a list splits each group into three bands: tasks on
Today, the rest, faded tasks. The manual order or the Sort By choice applies
inside each band.

- Lists: area pages, project pages, Anytime, Starred.
- Rule: `band_tasks` in `sort.rs`, through
  `invoke_json("bandTasks", {"tasks": [{"id", "onToday", "faded"}…]})`, which
  returns the ids in band order. Vectors: `list-sort.json` `bands`.
- Pipeline per group: manual order, then `sortTasks`, then `bandTasks`.
- A faded task is in the Faded band, also when it is on Today.
- Drag reorders only inside a band. A drop across a band boundary lands at
  the nearest edge of the task's own band. It never changes Today or fade.
- No header, line or gap marks a band.
