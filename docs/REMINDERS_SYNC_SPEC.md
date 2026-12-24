---
verified: 2026-12-23
owns:
  - SeptenaCore/RemindersSync.swift
  - SeptenaCore/RemindersSyncPlan.swift
  - SeptenaCoreTests/Fixtures/apple-reminders-sync.json
---

# Two-way sync with Apple Reminders lists

Status: building (#1352). Rests on ADR 0081 (open standards, order) and
ADR 0082 (connectors allowed). Field mapping: `registry/interop.json`, the
VTODO column (EventKit is VTODO underneath).

## 1. What it does

Settings ▸ Connections ▸ Reminders ▸ Sync lists shows every Reminders list
with a toggle. A list turned on pairs with one Septena place:

- a new project with the list's name *(default)*;
- the Inbox, when the list is the Inbox source list of the one-way import
  (the "no project" pairing);
- another project, picked in the Project picker. One project syncs with one
  list, and only one list syncs with the Inbox.

A project pairing sends the project's open tasks to Reminders, new ones too.
The Inbox pairing is a capture path: reminders come in and stay linked, but a
task typed into the Septena Inbox is not sent to Reminders *(default)*.

Turning a list off ends the links. It deletes nothing on either side.

The one-way import (the Inbox band, "Remove from Reminders after import")
is separate. It also stores the reminder's date as `scheduled` (§4). When the
source list is also synced, the band leaves it alone
(`RemindersBridge.sourceList()` returns nil): the sync brings its reminders
in. A reminder that the one-way import already took, or that the person
ignored, is never imported again by the sync.

## 2. Where it runs

Apple devices only: Reminders has no API outside EventKit (AGENTS.md "Same
behavior on every platform", platform API exception; the comment sits at the
top of `RemindersSync.swift`). The equivalent for other platforms is the
Google Tasks connector, filed separately.

Each device runs its own sync. Pairings and links are per device
(UserDefaults), because an EventKit list identifier is per device. Turn the
list on once on each device.

## 3. Identity

A linked task carries a `from` reference with the key
`reminders:<calendarItemExternalIdentifier>` (TASK_REFERENCES_SPEC §3,
unknown kinds are kept). A new reminder whose key is on a task links to that
task instead of making a second one (ADR 0031 duplicate check). This is how a
second device joins without duplicates.

The task id comes from the reminder too (`RemindersSyncPlanner.taskID`, a hash
of the key). Two devices that import one reminder before either has the other's
task write the same row (#1856). The one-way Inbox import uses the same id and
goes through the same call (`TaskMutator.importReminder`). A signed-in device
syncs before an automatic Inbox import, so an import never writes the
reminder's first text over an edit made on another device. When it cannot
sync, the reminders wait.

A task with a `reminders:` key and no link on this device is never sent to
Reminders again: another device has its reminder, or had one.

## 4. Fields

| Septena | Reminders | Rule |
|---|---|---|
| title | title | |
| notes | notes | Blank notes read as none. |
| `scheduled`, `startTime` | due date and time | Read in this device's time zone. |
| done, cancelled, closed | completed | |
| starred | priority 1 to 4 (high) | Starring writes 1. Unstarring clears a high priority and keeps medium or low. |
| repeat | recurrence rules | Below. |
| first `about` reference with a web address | URL | The reference key is compared. |

Not synced: tags, checklists and subtasks, headings and sections, alarms
(`reminderAt`), duration, area. EventKit has no API for subtasks or sections.

**Repeats.** A rule Septena can hold (daily, weekly on days, monthly on a
day or an nth weekday, yearly) maps both ways. A rule Septena cannot hold (an
end, several rules, several month days, set positions) is kept as written in
Reminders (interop rule `recurrence-kept`); the task repeats on the nearest
rule (same unit and interval). The sync writes the rule back only after the
person changes the repeat in Septena. A Septena "after completion" repeat
goes to Reminders as a fixed rule and stays "after completion" in Septena.

## 5. Conflicts

Last writer wins, per field (`RemindersFieldMerge`). Each link keeps the
values both sides held after the last pass. A field changed on one side goes
to the other. A field changed on both sides takes the newer side: the
reminder's `lastModifiedDate` against the task's `touchedAt` or server
`updatedAt`, whichever is later. A tie goes to Septena. Vectors (Apple-only, so they live with the Swift tests, not in the core's
`registry/conformance/`): `SeptenaCoreTests/Fixtures/apple-reminders-sync.json`.

## 6. Moves and deletes

- Deleted in Reminders: an open task goes to the trash (interop rule
  `delete-is-trash`). The `reminders:` key comes off first, so a restore
  sends the task back as a new reminder. A done task stays in the Logbook
  *(default)*: clearing completed reminders must not empty it.
- Deleted in Septena (in the trash): the reminder is removed.
- Moved in Septena to a project that does not sync, or out of the Inbox
  pairing into a project: the reminder is removed; the task stays.
- Moved in Septena between synced projects: the reminder moves list.
- Moved in Reminders between synced lists: the task moves project.
- Moved in Reminders to a list that does not sync: the link ends; both stay.
- A completed repeating task hands its link to the next open task of its
  series: the reminder moves to the next date and stays open.

## 7. Safety

Every rule biases toward keeping data.

- A fetch that times out, or a store read that fails, ends the pass.
- A linked reminder counts as deleted only when EventKit finds no item with
  its id or its external id.
- A missing task row is never read as a delete (a sign-out empties the
  store). The link waits.
- A list that is gone or read-only, or a project that is gone, pauses its
  pairing. Settings shows "Paused". Nothing is deleted.
- Completed reminders with no task are not imported.
- Sync writes go through `TaskMutator` and never record undo.
- Passes run at launch after the first pull, on `.EKEventStoreChanged` and on
  `.septenaTasksChanged`, debounced 1.5 s. Six writing passes in a row stop
  the sync until the next launch.

## 8. Open questions

| Question | Default |
|---|---|
| Completing a repeating reminder in the Reminders app moves it to the next date; Septena reads that as a reschedule, not a completion, so the Logbook gets no entry. | Accept. |
| Two devices that pair the same list before the Septena sync reaches the second one each import the same reminder. | Solved: both write the same task id (§3). |
| Pairings are per device. | Accept; list ids are per device. |
