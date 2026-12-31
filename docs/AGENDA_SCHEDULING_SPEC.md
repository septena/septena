# Scheduling in the Agenda — spec

**Status:** steps 1, 2 shipped (#1629, #1637, #1628); step 4 (your agent plans the day) shipping; step 3 to build. Defaults chosen by the author are marked *(default)*.
**Builds on:** [TASK_TIMES_AND_ICAL_SPEC.md](TASK_TIMES_AND_ICAL_SPEC.md) (#128: `startTime`, `durationMinutes`, the `.ics` feed), `SeptenaCore/AgendaDrop.swift`, `SeptenaCore/CalendarBridge.swift`, `Septena/Shell/Tasks/CalendarEventRow.swift`, `Septena/App/SeptenaKitTaskList.swift` (`agenda()`), `android/ui/src/commonMain/kotlin/app/septena/ui/AgendaOrder.kt`, `android/ui/src/commonMain/kotlin/app/septena/ui/TaskHomeContent.kt`.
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
| 3. Write blocks to the calendar | A timed task becomes a real calendar event | The calendar, one writer | After launch (§6, ADR 0090) |
| 4. Your agent plans the day | Asks their agent to plan the day; agrees to the plan in chat | Septena only (start times, through MCP) | Do it (§7) |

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
  events. A day's timed task is one scheduled for that day; the
  day's agenda card comes first, then its other tasks.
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
  by time and returns the ids it took. Step 2 routes drops in the Agenda to
  the time-drop handler before the reorder path.
- Android: `TaskHomeViewModel` moves the timed tasks into
  `TaskHomeUiState.agendaTasks`; `TaskHomeContent` merges them with
  `calendarEvents` into one card.
- Web and Windows: ship with their Agenda (#1538, #1537).

## 5. Step 2: drop a task on a time

- Dropping a task on the gap between two Agenda rows sets its start time to
  the end of the row above (an event's end minute, or a timed task's start
  plus its duration, using 30 minutes when it has none), rounded up to the
  next multiple of 5 minutes.
- Dropping above the first timed row uses the first timed row's start minus
  30 minutes, floored at `00:00` *(default)*.
- All-day events count as no row *(default)*: a drop below only all-day
  events uses the first timed row's start minus 30 minutes, or `09:00` when
  the Agenda card has no timed row.
- Computed start times are clamped to `23:55`.
- Duration stays as it was, or 30 minutes when the task had none *(default)*.
- Dropping several tasks at once places them one after another, each starting
  at the end of the previous task (rounded up to 5 minutes and clamped to
  `23:55`) *(default)*.
- On an Upcoming day, the drop also schedules the task for that day before
  setting its time slot. On Today, a task carried over from an earlier day
  moves to Today so it joins Today's Agenda.
- Dragging an Agenda task onto another Agenda gap updates its start time the
  same way. Headings, completed tasks, and Inbox proposals are not valid
  Agenda drops (no insertion mark, no write).
- Undo restores the old time slot and day in one step ("Set Time" on Apple,
  single `TaskUndoHistory` entry on Android).
- Drag uses each platform's own drag and drop (`TaskReorderDrop` /
  `TaskMoveDrop` on iOS/iPadOS, `NSTableView` drop validation on Mac,
  `taskReorderRowDrop` on Android). No new gesture.
- Rule and vectors: `AgendaOrder.dropStart(above:below:)` lives in
  `SeptenaCore/AgendaDrop.swift` (Apple) and `android/ui/.../AgendaOrder.kt`
  (Android), verified on both stacks against
  `registry/shell-conformance/agenda-drop.json`. Web and Windows/Linux carry
  this drop when their Agenda ships (#1538, #1537).

## 6. Step 3: write blocks to the calendar

Decided in [ADR 0090](adr/0090-time-blocks-write-to-the-calendar.md)
(2026-12-10), amended the same day: one writer per block, so devices never
write the same block twice; the choice shows the first time a task is dropped
on a time, not as a setting first; built after launch. A block moved in the
calendar app moves the task, and a written task leaves the `.ics` feed.

## 7. Step 4: your agent plans the day

mz on 2026-12-10, after the review of this ladder: Septena does not build a
planning engine. The person's own agent plans the day, the same way agents
propose tasks from mail and meetings (ADR 0082).

- **Septena gives the agent what it needs, and nothing new is stored.** The
  MCP tools already read Today (`tasks_list`) and write `start_time` and
  `duration_minutes` (`tasks_update`). The Agenda (step 1) shows the result on
  every device at once.
- **The procedure** is the skill `skills/plan-my-day/SKILL.md`, served at
  septena.app/skills/plan-my-day/SKILL.md and as the MCP prompt
  `plan_my_day`. The agent reads the calendar with its own access (Septena
  never sends the person's calendar to its server), fits the tasks into about
  two thirds of the free time, shows the plan in chat and writes it only
  after a yes.
- **Why this beats a built-in scheduler.** The agent knows what the person
  told it today, reads mail and meetings, and changes the plan in a sentence.
  A rules engine knows none of that. It also fits the house rule in
  `AGENTS.md`: the feature appears when the person asks for it, with no
  screen or setting.
- **Later, when people use it:** undo a whole plan in one step, and a
  `plannedBy` mark on the Agenda rows an agent timed. Both wait for real use.

## 8. Open questions for mz

1. Step 1 moves a timed task out of its group into the Agenda *(default,
   shipped)*. The other choice is to leave it in its group.
