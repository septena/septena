# Scheduling in the Agenda — spec

**Status:** proposal (2026-12-10). Step 3 waits on a decision by mz. Defaults chosen by the author are marked *(default)*.
**Builds on:** [TASK_TIMES_AND_ICAL_SPEC.md](TASK_TIMES_AND_ICAL_SPEC.md) (#128: `startTime`, `durationMinutes`, the `.ics` feed), `SeptenaCore/CalendarBridge.swift`, `Septena/Shell/Tasks/CalendarEventRow.swift`, `Septena/App/SeptenaKitTaskList.swift` (`agenda()`), `android/ui/src/commonMain/kotlin/app/septena/ui/TaskHomeContent.kt`.
**Issues:** [#1625](https://github.com/septena/septena/issues/1625) (create events, invitations), [#1627](https://github.com/septena/septena/issues/1627) (step 1), [#1628](https://github.com/septena/septena/issues/1628) (step 2).
**Owner of decisions:** mz.

## 1. Question

mz asked on 2026-12-10: what would it take to put scheduling in the Agenda,
and is it madness? "Scheduling" here means giving a task a time of day next to
the day's calendar events, so the Agenda reads as the plan for the day.

## 2. What exists

- A task can have a start time and a duration (When ▸ Add time,
  `startTime` / `durationMinutes`, #128). A timed task shows its slot on the
  row (`taskRow.time`).
- The private `.ics` feed puts dated and timed tasks into any calendar app
  (#128 §3). That covers "see my tasks in my calendar" on every platform.
- The Agenda on Today and each Upcoming day reads the device calendar on
  Apple platforms and Android. It never writes. Since #1624 and #1626 its rows
  have a task row's height, font and dividers, an ended event is struck
  through, and a tap opens the event in the calendar app.
- Web and Windows have no Agenda yet (#1538, #1537).

## 3. The ladder

Each step is useful on its own. Each step costs more than the step before.

| Step | What the user does | Writes | Verdict |
|---|---|---|---|
| 1. Timed tasks in the Agenda | Sees today's timed tasks between the events, in time order | Nothing new | Do it |
| 2. Drop a task on a time | Drags a task between two events to give it a start time | Septena only (`setTimeSlot`) | Do it after step 1 |
| 3. Write blocks to the calendar | A timed task becomes a real calendar event | The device calendar | Not now (§6) |
| 4. Auto-scheduling | Septena fills free time by itself | The device calendar | Out of scope (§7) |

Septena stays a task app (ADR 0007). Steps 1 and 2 make the Agenda a view of
the day. They do not make Septena a calendar.

## 4. Step 1: timed tasks in the Agenda

### 4.1 Behavior

- On Today, a task with a `startTime` today **moves** into the Agenda card.
  It leaves its list group (Inbox band, area, project) for the day *(default)*.
  One task shows in one place. A mirror in both places reads as two tasks.
- The Agenda orders its rows: all-day events first, then events and timed
  tasks by start time. At the same start time an event goes first.
- A timed task in the Agenda is a full task row: checkbox, selection, context
  menu, swipe actions, inline edit, the `taskRow.time` slot. Completing it
  strikes it through like any task. An ended event strikes through as before.
- Timed tasks do not drag-reorder inside the Agenda: their time sets their
  order. Step 1 has no drag into or out of the Agenda. Clearing the time in
  the When picker sends the task back to its group.
- The Agenda header shows when the day has events or timed tasks. Its count
  counts both.
- Upcoming does the same per day: a day's timed tasks join that day's
  events. Today ships first; Upcoming stays open on #1627.
- The setting "Show calendar events" turned off: timed tasks still show in
  the Agenda. The Agenda is the day's timed plan, with or without a calendar.

### 4.2 Where the rule lives

The rule "a timed task for this day belongs to the Agenda, ordered by start
time with the events" is list shaping. Each shell shapes Today itself
(`TaskListOrder.byList` on Apple, `groupByAreaAndProject` on Android), so the
rule sits next to those, once per stack: `AgendaOrder` in
`SeptenaCore/CalendarBridge.swift` (iOS, iPadOS, Mac) and `AgendaOrder.kt` in
`android/ui` (Android). It moves to `core/crates/septena-core`, with a golden
fixture in `registry/conformance/`, when Today's grouping moves there.

### 4.3 Surfaces

- iOS and iPadOS: `TaskListView.todayCalendarRow` draws one `List` row per
  Agenda line, so a task row keeps its own selection and swipe. Card
  positions run across events and tasks. The other Today groups and the
  keyboard order skip the Agenda's tasks (`todayAgendaTaskIDs`).
- Mac: `SeptenaKitTaskListController.agenda(_:)` merges `.event` and task rows
  by time and returns the ids it took. The table still accepts a drop in the
  Agenda; the task goes back to its group on the next reload.
- Android: `TaskHomeViewModel` moves the timed tasks into
  `TaskHomeUiState.agendaTasks`; `TaskHomeContent` merges them with
  `calendarEvents` into one card.
- Web and Windows: ship with their Agenda (#1538, #1537).

## 5. Step 2: drop a task on a time

- Dropping a task on the gap between two Agenda rows sets its start time to
  the end of the row above (an event's end, or a timed task's start plus its
  duration), rounded up to 5 minutes. A drop above the first row uses the
  first row's start minus 30 minutes *(default)*.
- Duration stays as it was, or 30 minutes when the task had none *(default)*.
- The drop also schedules the task for that day.
- Undo restores the old time slot (the shared undo stack, recorded at the
  gesture).
- Drag uses each platform's own drag and drop (the Today reorder drop on
  Apple, the Android reorder drag). No new gesture.

## 6. Step 3: write blocks to the calendar (not now)

Reasons, in order:

1. It reverses "Septena does not change your calendar" (help copy, privacy
   story) and needs mz's decision in #1625.
2. Each timed task would show twice in a calendar app: once from the feed and
   once as the written event. Fixing that means turning one of them off.
3. A block moved in the calendar app does not flow back unless Septena reads
   its own events back and settles conflicts: two-way sync with the user's
   calendar.
4. Android needs `WRITE_CALENDAR`. The web has no calendar to write to.

The open-standards route (ADR 0081, CalDAV) is the better way to give a
calendar app write access to tasks, if mz ever wants it.

## 7. Step 4: auto-scheduling (out of scope)

Filling free time by itself is a different product (planning engines). It
needs durations on most tasks, working hours, priorities and rescheduling
rules. Nothing in Septena asks for it.

## 8. Open questions for mz

1. Step 1 moves a timed task out of its group into the Agenda *(default)*.
   The other choice is to leave it in its group and show nothing extra in
   the Agenda.
2. Step 3 (calendar write) stays parked until #1625 is decided.
