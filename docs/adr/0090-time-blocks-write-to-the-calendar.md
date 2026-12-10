# 0090. Timed tasks can write a block to the person's calendar

- Status: accepted
- Date: 2026-12-10
- Deciders: mz
- Amends: docs/AGENDA_SCHEDULING_SPEC.md §6 (step 3 was "not now")
- Amended: 2026-12-10, after review (see "Amendment")

## Context

Septena reads the calendar and never writes to it. The Agenda now merges
events and timed tasks (#1627), and dropping a task on a time is next (#1628).
People who time-block want that block in the calendar they share with others,
so colleagues see the time as busy. mz on 2026-12-10: productivity covers the
whole life, and people time-block all the time; if the UX is good, Septena
writes.

The risk is overwhelm: a second place that holds the same task, a sync to
manage, a settings page to learn.

## Decision

1. **Opt-in, one switch.** Off by default. Nothing about writing shows until
   the person turns it on (where the switch first shows: see Amendment).
2. **Septena owns only what it wrote.** It writes one event per timed task, to
   the chosen calendar only, and stores the event id on the task. It never
   edits, moves or deletes an event it did not create.
3. **The task is the truth; the calendar may move it.** Change the time in
   Septena and the block moves. Move the block in the calendar app and Septena
   reads the new start and duration back into the task. Delete the block in the
   calendar app and the task keeps its time but stops writing. Complete,
   cancel or delete the task and the block goes.
4. **One copy in the calendar.** A task with a written block leaves the `.ics`
   feed (docs/TASK_TIMES_AND_ICAL_SPEC.md), so no calendar shows it twice. In
   the Agenda the task row shows, and its own block is hidden.
5. **Every platform.** Apple through EventKit, Android through
   `CalendarContract` (`WRITE_CALENDAR`, asked when the switch turns on). Web,
   Windows and Linux write through the server's calendar connection when they
   have one (#1537, #1538), never a local-only promise.

## Consequences

- The privacy copy changes from "Septena does not change your calendar" to
  "Septena adds only the blocks you ask for". Help, site and store text change
  when this ships, not before.
- A two-way link to a calendar event is new state to keep correct: the event
  id per task per device calendar, and a read-back on each calendar refresh.
- Overwhelm rule for this and later power features: the feature appears when
  the person does the act that needs it (gives a task a time, drops it on the
  Agenda), and one switch turns the rest on. No new screen, no new tab.

## Amendment (2026-12-10)

A review the same day found two flaws, and mz agreed to the fixes:

1. **One writer per block.** Device calendars give each device its own event
   ids, so iPhone, iPad and Mac writing through their own calendar access
   would each make a copy. A block has exactly one writer: the device that
   first wrote it, stored on the task, or the server when it has a calendar
   connection. Other devices read the block and never write it.
2. **The choice shows on the act, not in Settings first.** The first time
   the person drops a task on a time (step 2, #1628), one line asks to block
   it in their calendar too, with the calendar picker. That answer is the
   switch; Settings keeps it for later changes. This follows the house rule
   in `AGENTS.md`: a power feature appears on the act that needs it.

Order: this step builds after launch. Before it, the person's agent plans the
day with start times in Septena only (docs/AGENDA_SCHEDULING_SPEC.md §7).

## Links
- docs/AGENDA_SCHEDULING_SPEC.md, #1625 (decision), #1627, #1628
- ADR 0081 (open standards: CalDAV stays the route for calendar apps that
  want to edit tasks directly)
