// Pure calendar-event grouping, formatting, Agenda merging, and Agenda time-drop
// helpers for Web (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, docs/AGENDA_SCHEDULING_SPEC.md §4–§5).
// Mirrors Apple `CalendarBridge.swift` / `AgendaDrop.swift` and Android `AgendaOrder.kt`.

import {
  CALENDAR_EVENT_FIELDS,
  DOMAIN_RULES,
  type CalendarEvent,
} from "./generated/registries.ts";
import type { TaskRow } from "./types.ts";

export { CALENDAR_EVENT_FIELDS, type CalendarEvent };

/** Minimum interval between automatic calendar event refreshes (5 minutes, #1538). */
export const CALENDAR_REFRESH_MIN_MS = 5 * 60 * 1000;

/** Default duration (minutes) when a dropped task or preceding timed task has none. */
export const AGENDA_DEFAULT_DURATION_MINUTES = 30;

/** Fallback start minute (`09:00`) when the Agenda has no timed rows. */
export const AGENDA_FALLBACK_START_MINUTE = 9 * 60;

/** Latest start minute a drop can assign (`23:55`). */
export const AGENDA_MAX_DROP_MINUTE = 23 * 60 + 55;

export type AgendaEntry<T> =
  | { kind: "event"; event: CalendarEvent }
  | { kind: "task"; task: T };

export type AgendaDropRow =
  | { kind: "allDay" }
  | { kind: "event"; startMinute: number; endMinute: number }
  | { kind: "task"; startMinute: number; durationMinutes: number | null };

// ---- Local calendar date helpers ----

export function parseLocalYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const d = parseLocalYmd(ymd);
  if (!d) return ymd;
  d.setDate(d.getDate() + deltaDays);
  return formatLocalYmd(d);
}

export function localStartOfDayMs(ymd: string): number {
  const d = parseLocalYmd(ymd);
  if (!d) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  return d.getTime();
}

export function calendarWindowBounds(
  todayYmd: string,
  upcomingDays: number = DOMAIN_RULES.upcomingCalendarDays,
): { from: string; to: string } {
  return {
    from: todayYmd,
    to: addDaysYmd(todayYmd, upcomingDays),
  };
}

// ---- Time parsing & formatting ----

/** Parses canonical 24-hour `"HH:MM"` into minute of day `0..1439`, or `null`. */
export function parseTimeMinutes(hhmm: string | null | undefined): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Formats a minute of the day (`0..1439`) as canonical 24-hour `"HH:MM"`. */
export function formatMinuteHHMM(minute: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.trunc(minute)));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * Quiet 24-hour start time (`HH:MM`) for a timed calendar event on the device's
 * local clock, or `null` for all-day events (matching `timeSlotLabel` in `lib/timeSlot.ts`).
 */
export function formatEventStartTime(event: CalendarEvent): string | null {
  if (event.allDay) return null;
  const ms = Date.parse(event.start);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return formatMinuteHHMM(d.getHours() * 60 + d.getMinutes());
}

/** Trimmed display title, falling back to `fallback` when blank (matches `CalendarEventRow`). */
export function eventDisplayTitle(event: Pick<CalendarEvent, "title">, fallback = "Event"): string {
  const trimmed = (event.title ?? "").trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/** True when a timed event has ended at `nowMs`. All-day events never strike through on their own day. */
export function eventHasEnded(event: Pick<CalendarEvent, "allDay" | "end">, nowMs: number): boolean {
  if (event.allDay) return false;
  const endMs = Date.parse(event.end);
  return Number.isFinite(endMs) && endMs <= nowMs;
}

// ---- Day projection & filtering ----

/**
 * Local calendar days (`YYYY-MM-DD`) covered by `event`, clamped to `[fromYmd, toYmdInclusive]`.
 * Multi-day all-day events (`end` exclusive) and multi-day timed events appear on every covered day.
 */
export function eventDaysInRange(
  event: CalendarEvent,
  fromYmd: string,
  toYmdInclusive: string,
): string[] {
  if (toYmdInclusive < fromYmd) return [];

  let firstDay: string;
  let lastDay: string;

  if (event.allDay) {
    const startDate = parseLocalYmd(event.start);
    if (!startDate) return [];
    firstDay = event.start;
    const endDate = parseLocalYmd(event.end);
    if (endDate && event.end > event.start) {
      lastDay = addDaysYmd(event.end, -1);
    } else {
      lastDay = firstDay;
    }
  } else {
    const startMs = Date.parse(event.start);
    if (!Number.isFinite(startMs)) return [];
    const parsedEnd = Date.parse(event.end);
    const endMs = Number.isFinite(parsedEnd) && parsedEnd > startMs ? parsedEnd : startMs;
    firstDay = formatLocalYmd(new Date(startMs));
    // Subtract 1 ms so an event ending cleanly at local 00:00:00 stays on the previous day.
    lastDay = formatLocalYmd(new Date(endMs > startMs ? endMs - 1 : startMs));
  }

  const clampedStart = firstDay < fromYmd ? fromYmd : firstDay;
  const clampedEnd = lastDay > toYmdInclusive ? toYmdInclusive : lastDay;
  if (clampedEnd < clampedStart) return [];

  const out: string[] = [];
  let cursor = clampedStart;
  // Cap at 60 days defensively so corrupt ranges can never loop unbounded.
  for (let i = 0; i < 60 && cursor <= clampedEnd; i++) {
    out.push(cursor);
    cursor = addDaysYmd(cursor, 1);
  }
  return out;
}

function compareCalendarEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  if (a.start !== b.start) return a.start < b.start ? -1 : 1;
  if (a.end !== b.end) return a.end < b.end ? -1 : 1;
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Events visible on Today (`todayYmd`), respecting `hiddenTitles`.
 * Keeps all of today's events (ended ones render struck through, matching Apple & Android)
 * unless `includeEnded` is explicitly `false`.
 */
export function eventsForToday(
  events: readonly CalendarEvent[],
  todayYmd: string,
  nowMs: number,
  options: { hiddenTitles?: ReadonlySet<string>; includeEnded?: boolean } = {},
): CalendarEvent[] {
  const hidden = options.hiddenTitles;
  const includeEnded = options.includeEnded !== false;
  return events
    .filter((ev) => {
      if (hidden && hidden.has(ev.calendarTitle)) return false;
      if (!includeEnded && eventHasEnded(ev, nowMs)) return false;
      return eventDaysInRange(ev, todayYmd, todayYmd).length > 0;
    })
    .sort(compareCalendarEvents);
}

/**
 * Groups calendar events into future days `(todayYmd + 1) .. (todayYmd + days)` for Upcoming,
 * respecting `hiddenTitles`. Multi-day events appear on each day they cover.
 */
export function groupUpcomingEventsByDay(
  events: readonly CalendarEvent[],
  todayYmd: string,
  options: { hiddenTitles?: ReadonlySet<string>; days?: number } = {},
): Map<string, CalendarEvent[]> {
  const hidden = options.hiddenTitles;
  const days = options.days ?? DOMAIN_RULES.upcomingCalendarDays;
  const fromYmd = addDaysYmd(todayYmd, 1);
  const toYmd = addDaysYmd(todayYmd, days);
  const byDay = new Map<string, CalendarEvent[]>();

  for (const ev of events) {
    if (hidden && hidden.has(ev.calendarTitle)) continue;
    for (const day of eventDaysInRange(ev, fromYmd, toYmd)) {
      const bucket = byDay.get(day);
      if (bucket) bucket.push(ev);
      else byDay.set(day, [ev]);
    }
  }

  for (const bucket of byDay.values()) {
    bucket.sort(compareCalendarEvents);
  }
  return byDay;
}

// ---- Agenda ordering & drop-time rule (docs/AGENDA_SCHEDULING_SPEC.md §4–§5) ----

/**
 * A Today task's minute of the day when it joins Today's Agenda: it has a start time,
 * and no scheduled date or the date `todayYmd`. A task carried over from an earlier
 * day keeps its list group.
 */
export function agendaMinuteForToday(
  task: Pick<TaskRow, "startTime" | "scheduled">,
  todayYmd: string,
): number | null {
  if (task.scheduled != null && task.scheduled !== todayYmd) return null;
  return parseTimeMinutes(task.startTime);
}

/** An Upcoming task's minute of the day when it joins `dayYmd`'s Agenda. */
export function agendaMinuteForDay(
  task: Pick<TaskRow, "startTime" | "scheduled">,
  dayYmd: string,
): number | null {
  if (task.scheduled !== dayYmd) return null;
  return parseTimeMinutes(task.startTime);
}

/**
 * All-day events first, then events and timed tasks by start minute.
 * At the same minute an event goes first. Ties keep their input order.
 */
export function mergeAgendaEntries<T>(
  events: readonly CalendarEvent[],
  tasks: readonly { task: T; minute: number }[],
  dayStartMs: number,
): AgendaEntry<T>[] {
  type Keyed = {
    allDayRank: number;
    minute: number;
    kindRank: number;
    index: number;
    entry: AgendaEntry<T>;
  };
  const keyed: Keyed[] = [];
  events.forEach((event, index) => {
    let minute = 0;
    if (!event.allDay) {
      const startMs = Date.parse(event.start);
      minute = Number.isFinite(startMs) ? Math.max(0, Math.floor((startMs - dayStartMs) / 60_000)) : 0;
    }
    keyed.push({
      allDayRank: event.allDay ? 0 : 1,
      minute,
      kindRank: 0,
      index,
      entry: { kind: "event", event },
    });
  });
  tasks.forEach(({ task, minute }, index) => {
    keyed.push({
      allDayRank: 1,
      minute,
      kindRank: 1,
      index,
      entry: { kind: "task", task },
    });
  });
  keyed.sort(
    (a, b) =>
      a.allDayRank - b.allDayRank ||
      a.minute - b.minute ||
      a.kindRank - b.kindRank ||
      a.index - b.index,
  );
  return keyed.map((k) => k.entry);
}

/** Projects one Agenda entry onto `AgendaDropRow` for `agendaDropStart`. */
export function agendaDropRow<T extends Pick<TaskRow, "startTime" | "durationMinutes">>(
  entry: AgendaEntry<T>,
  dayStartMs: number,
): AgendaDropRow | null {
  if (entry.kind === "event") {
    if (entry.event.allDay) return { kind: "allDay" };
    const startMs = Date.parse(entry.event.start);
    const endMs = Date.parse(entry.event.end);
    if (!Number.isFinite(startMs)) return null;
    const startMinute = Math.max(0, Math.floor((startMs - dayStartMs) / 60_000));
    const endMinute = Number.isFinite(endMs)
      ? Math.max(startMinute, Math.ceil((endMs - dayStartMs) / 60_000))
      : startMinute;
    return { kind: "event", startMinute, endMinute };
  }
  const startMinute = parseTimeMinutes(entry.task.startTime);
  if (startMinute === null) return null;
  return {
    kind: "task",
    startMinute,
    durationMinutes: entry.task.durationMinutes ?? null,
  };
}

/**
 * Nearest non-all-day Agenda rows above and below `gap` (`0..entries.length`),
 * skipping any task currently being dragged.
 */
export function agendaDropNeighbors<T extends Pick<TaskRow, "id" | "startTime" | "durationMinutes">>(
  entries: readonly AgendaEntry<T>[],
  gap: number,
  excludedTaskIds: ReadonlySet<string>,
  dayStartMs: number,
): { above: AgendaDropRow | null; below: AgendaDropRow | null } {
  const clamped = Math.max(0, Math.min(gap, entries.length));
  const timedRow = (entry: AgendaEntry<T>): AgendaDropRow | null => {
    if (entry.kind === "task" && excludedTaskIds.has(entry.task.id)) return null;
    const row = agendaDropRow(entry, dayStartMs);
    if (!row || row.kind === "allDay") return null;
    return row;
  };

  let above: AgendaDropRow | null = null;
  for (let i = clamped - 1; i >= 0; i--) {
    const r = timedRow(entries[i]!);
    if (r) {
      above = r;
      break;
    }
  }
  let below: AgendaDropRow | null = null;
  for (let i = clamped; i < entries.length; i++) {
    const r = timedRow(entries[i]!);
    if (r) {
      below = r;
      break;
    }
  }
  return { above, below };
}

/**
 * Start minute of the day for a task dropped in the gap between `above` and `below`
 * (either may be null). Verified against `registry/shell-conformance/agenda-drop.json`.
 */
export function agendaDropStart(above: AgendaDropRow | null, below: AgendaDropRow | null): number {
  const timedAbove = above && above.kind !== "allDay" ? above : null;
  const timedBelow = below && below.kind !== "allDay" ? below : null;

  let raw: number;
  if (timedAbove) {
    if (timedAbove.kind === "event") {
      raw = timedAbove.endMinute;
    } else {
      const dur =
        timedAbove.durationMinutes != null && timedAbove.durationMinutes > 0
          ? timedAbove.durationMinutes
          : AGENDA_DEFAULT_DURATION_MINUTES;
      raw = timedAbove.startMinute + dur;
    }
  } else if (timedBelow) {
    raw = Math.max(0, timedBelow.startMinute - AGENDA_DEFAULT_DURATION_MINUTES);
  } else {
    return AGENDA_FALLBACK_START_MINUTE;
  }

  const nonNegative = Math.max(0, raw);
  const rounded = Math.floor((nonNegative + 4) / 5) * 5;
  return Math.min(rounded, AGENDA_MAX_DROP_MINUTE);
}

/**
 * Sequential start minutes for a batch of dropped tasks with their existing durations
 * (`null` / `undefined` = default 30m).
 */
export function agendaDropStarts(
  above: AgendaDropRow | null,
  below: AgendaDropRow | null,
  durations: readonly (number | null | undefined)[],
): number[] {
  if (durations.length === 0) return [];
  const starts: number[] = [];
  let current = agendaDropStart(above, below);
  for (const dur of durations) {
    starts.push(current);
    const effective = dur != null && dur > 0 ? dur : AGENDA_DEFAULT_DURATION_MINUTES;
    current = agendaDropStart(
      { kind: "task", startMinute: current, durationMinutes: effective },
      null,
    );
  }
  return starts;
}

/**
 * Headings, completed/cancelled/deleted tasks, and Inbox proposals cannot be dropped on an Agenda.
 */
export function isAgendaDroppableTask(
  task: Pick<TaskRow, "status" | "kind" | "deletedAt">,
  inInboxProposal: boolean,
): boolean {
  if (task.deletedAt) return false;
  if (task.status !== "open") return false;
  if (task.kind === "heading") return false;
  if (inInboxProposal) return false;
  return true;
}

/** Returns true if a calendar refresh should run now based on last fetch time and day. */
export function shouldRefreshCalendar(
  lastFetchedAtMs: number | null,
  lastFetchedDay: string | null,
  todayYmd: string,
  nowMs: number,
  minIntervalMs: number = CALENDAR_REFRESH_MIN_MS,
): boolean {
  if (lastFetchedAtMs === null || lastFetchedDay !== todayYmd) return true;
  return nowMs - lastFetchedAtMs >= minIntervalMs;
}
