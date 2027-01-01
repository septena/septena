import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  CALENDAR_EVENT_FIELDS,
  CALENDAR_REFRESH_MIN_MS,
  agendaDropNeighbors,
  agendaDropStart,
  agendaDropStarts,
  agendaMinuteForDay,
  agendaMinuteForToday,
  calendarWindowBounds,
  eventDaysInRange,
  eventDisplayTitle,
  eventHasEnded,
  eventsForToday,
  formatEventStartTime,
  formatMinuteHHMM,
  groupUpcomingEventsByDay,
  isAgendaDroppableTask,
  localStartOfDayMs,
  mergeAgendaEntries,
  parseTimeMinutes,
  shouldRefreshCalendar,
  type AgendaDropRow,
  type AgendaEntry,
  type CalendarEvent,
} from "../src/lib/calendar.ts";
import type { TaskRow } from "../src/lib/types.ts";

function localIso(ymd: string, hh: number, mm: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y!, m! - 1, d!, hh, mm, 0, 0).toISOString();
}

function makeEvent(partial: Partial<CalendarEvent> & Pick<CalendarEvent, "id" | "start" | "end">): CalendarEvent {
  return {
    title: "Standup",
    allDay: false,
    calendarTitle: "Work",
    color: "#007AFF",
    ...partial,
  };
}

function makeTask(partial: Partial<TaskRow> & { id: string }): TaskRow {
  return {
    title: "Task",
    status: "open",
    ...partial,
  };
}

test("CALENDAR_EVENT_FIELDS matches canonical wire shape", () => {
  assert.deepEqual([...CALENDAR_EVENT_FIELDS], [
    "id",
    "title",
    "start",
    "end",
    "allDay",
    "calendarTitle",
    "color",
  ]);
});

test("parseTimeMinutes and formatMinuteHHMM round-trip valid times", () => {
  assert.equal(parseTimeMinutes("00:00"), 0);
  assert.equal(parseTimeMinutes("09:30"), 570);
  assert.equal(parseTimeMinutes("23:59"), 1439);
  assert.equal(parseTimeMinutes("24:00"), null);
  assert.equal(parseTimeMinutes("9:30"), null);
  assert.equal(parseTimeMinutes(null), null);

  assert.equal(formatMinuteHHMM(0), "00:00");
  assert.equal(formatMinuteHHMM(570), "09:30");
  assert.equal(formatMinuteHHMM(1435), "23:55");
  assert.equal(formatMinuteHHMM(9999), "23:59");
});

test("eventDisplayTitle trims and falls back when blank", () => {
  assert.equal(eventDisplayTitle({ title: "  Design review  " }), "Design review");
  assert.equal(eventDisplayTitle({ title: "   " }), "Event");
  assert.equal(eventDisplayTitle({ title: "" }, "Busy"), "Busy");
});

test("eventHasEnded and formatEventStartTime handle timed and all-day events", () => {
  const day = "2027-01-10";
  const timed = makeEvent({
    id: "e1",
    start: localIso(day, 9, 15),
    end: localIso(day, 10, 0),
    allDay: false,
  });
  const allDay = makeEvent({
    id: "e2",
    start: day,
    end: "2027-01-11",
    allDay: true,
  });

  assert.equal(formatEventStartTime(timed), "09:15");
  assert.equal(formatEventStartTime(allDay), null);

  const beforeEnd = Date.parse(localIso(day, 9, 59));
  const atEnd = Date.parse(localIso(day, 10, 0));
  assert.equal(eventHasEnded(timed, beforeEnd), false);
  assert.equal(eventHasEnded(timed, atEnd), true);
  assert.equal(eventHasEnded(allDay, atEnd), false);
});

test("eventDaysInRange handles multi-day all-day and timed midnight boundaries", () => {
  const multiAllDay = makeEvent({
    id: "ad",
    allDay: true,
    start: "2027-01-10",
    end: "2027-01-13", // exclusive -> 10, 11, 12
  });
  assert.deepEqual(eventDaysInRange(multiAllDay, "2027-01-09", "2027-01-15"), [
    "2027-01-10",
    "2027-01-11",
    "2027-01-12",
  ]);
  assert.deepEqual(eventDaysInRange(multiAllDay, "2027-01-11", "2027-01-11"), ["2027-01-11"]);

  // Timed event ending cleanly at local midnight stays on start day
  const endsAtMidnight = makeEvent({
    id: "mid",
    allDay: false,
    start: localIso("2027-01-10", 22, 0),
    end: localIso("2027-01-11", 0, 0),
  });
  assert.deepEqual(eventDaysInRange(endsAtMidnight, "2027-01-10", "2027-01-12"), ["2027-01-10"]);

  // Timed event crossing past midnight covers both days
  const crossesMidnight = makeEvent({
    id: "cross",
    allDay: false,
    start: localIso("2027-01-10", 23, 0),
    end: localIso("2027-01-11", 1, 0),
  });
  assert.deepEqual(eventDaysInRange(crossesMidnight, "2027-01-10", "2027-01-12"), [
    "2027-01-10",
    "2027-01-11",
  ]);
});

test("eventsForToday filters hidden calendars and orders all-day before timed", () => {
  const today = "2027-01-10";
  const nowMs = Date.parse(localIso(today, 11, 0));
  const events: CalendarEvent[] = [
    makeEvent({ id: "later", title: "Lunch", start: localIso(today, 12, 0), end: localIso(today, 13, 0) }),
    makeEvent({ id: "hidden", title: "Secret", calendarTitle: "Private", start: localIso(today, 10, 0), end: localIso(today, 10, 30) }),
    makeEvent({ id: "ended", title: "Morning", start: localIso(today, 9, 0), end: localIso(today, 9, 30) }),
    makeEvent({ id: "allday", title: "Offsite", allDay: true, start: today, end: "2027-01-11" }),
    makeEvent({ id: "tomorrow", title: "Tomorrow", start: localIso("2027-01-11", 9, 0), end: localIso("2027-01-11", 10, 0) }),
  ];

  const allToday = eventsForToday(events, today, nowMs, { hiddenTitles: new Set(["Private"]) });
  assert.deepEqual(allToday.map((e) => e.id), ["allday", "ended", "later"]);

  const notEnded = eventsForToday(events, today, nowMs, {
    hiddenTitles: new Set(["Private"]),
    includeEnded: false,
  });
  assert.deepEqual(notEnded.map((e) => e.id), ["allday", "later"]);
});

test("groupUpcomingEventsByDay buckets next 30 days excluding today and hidden calendars", () => {
  const today = "2027-01-10";
  const events: CalendarEvent[] = [
    makeEvent({ id: "today-only", start: localIso(today, 9, 0), end: localIso(today, 10, 0) }),
    makeEvent({ id: "trip", title: "Trip", allDay: true, start: "2027-01-10", end: "2027-01-13" }),
    makeEvent({ id: "demo", title: "Demo", start: localIso("2027-01-12", 14, 0), end: localIso("2027-01-12", 15, 0) }),
    makeEvent({ id: "hidden", calendarTitle: "Muted", start: localIso("2027-01-12", 10, 0), end: localIso("2027-01-12", 11, 0) }),
  ];

  const byDay = groupUpcomingEventsByDay(events, today, { hiddenTitles: new Set(["Muted"]) });
  assert.deepEqual([...byDay.keys()].sort(), ["2027-01-11", "2027-01-12"]);
  assert.deepEqual(byDay.get("2027-01-11")?.map((e) => e.id), ["trip"]);
  assert.deepEqual(byDay.get("2027-01-12")?.map((e) => e.id), ["trip", "demo"]);
});

test("mergeAgendaEntries orders all-day first, then events and timed tasks by start minute (event first on tie)", () => {
  const day = "2027-01-10";
  const dayStart = localStartOfDayMs(day);
  const events: CalendarEvent[] = [
    makeEvent({ id: "ev-10", title: "Sync", start: localIso(day, 10, 0), end: localIso(day, 10, 30) }),
    makeEvent({ id: "ev-all", title: "Holiday", allDay: true, start: day, end: "2027-01-11" }),
    makeEvent({ id: "ev-14", title: "Review", start: localIso(day, 14, 0), end: localIso(day, 15, 0) }),
  ];
  const tasks = [
    { task: makeTask({ id: "t-10", title: "Prep", startTime: "10:00" }), minute: 600 },
    { task: makeTask({ id: "t-09", title: "Write", startTime: "09:00" }), minute: 540 },
    { task: makeTask({ id: "t-15", title: "Ship", startTime: "15:00" }), minute: 900 },
  ];

  const merged = mergeAgendaEntries(events, tasks, dayStart);
  assert.deepEqual(
    merged.map((e) => (e.kind === "event" ? `e:${e.event.id}` : `t:${e.task.id}`)),
    ["e:ev-all", "t:t-09", "e:ev-10", "t:t-10", "e:ev-14", "t:t-15"],
  );
});

test("agendaMinuteForToday skips tasks carried over from an earlier day", () => {
  const today = "2027-01-10";
  assert.equal(agendaMinuteForToday({ startTime: "09:30", scheduled: today }, today), 570);
  assert.equal(agendaMinuteForToday({ startTime: "09:30", scheduled: null }, today), 570);
  assert.equal(agendaMinuteForToday({ startTime: "09:30", scheduled: "2027-01-09" }, today), null);
  assert.equal(agendaMinuteForDay({ startTime: "14:00", scheduled: "2027-01-12" }, "2027-01-12"), 840);
  assert.equal(agendaMinuteForDay({ startTime: "14:00", scheduled: "2027-01-11" }, "2027-01-12"), null);
});

test("agendaDropStart and agendaDropStarts pass every golden vector in registry/shell-conformance/agenda-drop.json", () => {
  const fixturePath = path.resolve(process.cwd(), "../registry/shell-conformance/agenda-drop.json");
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    cases: Array<{
      name: string;
      above: { kind: string; start?: string; end?: string; durationMinutes?: number | null } | null;
      below: { kind: string; start?: string; end?: string; durationMinutes?: number | null } | null;
      expected: string;
      expectedMinute: number;
    }>;
    sequences: Array<{
      name: string;
      above: { kind: string; start?: string; end?: string; durationMinutes?: number | null } | null;
      below: { kind: string; start?: string; end?: string; durationMinutes?: number | null } | null;
      durations: Array<number | null>;
      expected: string[];
    }>;
  };

  const toRow = (
    raw: { kind: string; start?: string; end?: string; durationMinutes?: number | null } | null,
  ): AgendaDropRow | null => {
    if (!raw) return null;
    if (raw.kind === "allDay") return { kind: "allDay" };
    if (raw.kind === "event") {
      return {
        kind: "event",
        startMinute: parseTimeMinutes(raw.start)!,
        endMinute: parseTimeMinutes(raw.end)!,
      };
    }
    if (raw.kind === "task") {
      return {
        kind: "task",
        startMinute: parseTimeMinutes(raw.start)!,
        durationMinutes: raw.durationMinutes ?? null,
      };
    }
    throw new Error(`Unknown fixture row kind: ${raw.kind}`);
  };

  for (const tc of fixture.cases) {
    const actualMinute = agendaDropStart(toRow(tc.above), toRow(tc.below));
    assert.equal(actualMinute, tc.expectedMinute, `case "${tc.name}" minute`);
    assert.equal(formatMinuteHHMM(actualMinute), tc.expected, `case "${tc.name}" HH:MM`);
  }

  for (const seq of fixture.sequences) {
    const starts = agendaDropStarts(toRow(seq.above), toRow(seq.below), seq.durations);
    assert.deepEqual(
      starts.map(formatMinuteHHMM),
      seq.expected,
      `sequence "${seq.name}"`,
    );
  }
});

test("agendaDropNeighbors skips all-day events and dragged tasks", () => {
  const day = "2027-01-10";
  const dayStart = localStartOfDayMs(day);
  const entries: AgendaEntry<TaskRow>[] = [
    { kind: "event", event: makeEvent({ id: "ad", allDay: true, start: day, end: "2027-01-11" }) },
    { kind: "task", task: makeTask({ id: "dragged", startTime: "09:00", durationMinutes: 30 }) },
    { kind: "event", event: makeEvent({ id: "ev", start: localIso(day, 10, 0), end: localIso(day, 10, 30) }) },
  ];

  const { above, below } = agendaDropNeighbors(entries, 2, new Set(["dragged"]), dayStart);
  assert.equal(above, null);
  assert.deepEqual(below, { kind: "event", startMinute: 600, endMinute: 630 });
  assert.equal(formatMinuteHHMM(agendaDropStart(above, below)), "09:30");
});

test("shouldRefreshCalendar throttles to 5 minutes and refreshes on day rollover", () => {
  const t0 = 1_700_000_000_000;
  assert.equal(shouldRefreshCalendar(null, null, "2027-01-10", t0), true);
  assert.equal(shouldRefreshCalendar(t0, "2027-01-10", "2027-01-10", t0 + CALENDAR_REFRESH_MIN_MS - 1), false);
  assert.equal(shouldRefreshCalendar(t0, "2027-01-10", "2027-01-10", t0 + CALENDAR_REFRESH_MIN_MS), true);
  assert.equal(shouldRefreshCalendar(t0, "2027-01-10", "2027-01-11", t0 + 1000), true);
  assert.deepEqual(calendarWindowBounds("2027-01-10", 30), { from: "2027-01-10", to: "2027-02-09" });
});

test("isAgendaDroppableTask rejects headings, done tasks, deleted tasks, and Inbox proposals", () => {
  assert.equal(isAgendaDroppableTask(makeTask({ id: "1" }), false), true);
  assert.equal(isAgendaDroppableTask(makeTask({ id: "2", kind: "heading" }), false), false);
  assert.equal(isAgendaDroppableTask(makeTask({ id: "3", status: "done" }), false), false);
  assert.equal(isAgendaDroppableTask(makeTask({ id: "4", deletedAt: "2027-01-10T00:00:00Z" }), false), false);
  assert.equal(isAgendaDroppableTask(makeTask({ id: "5" }), true), false);
});
