import { callCore, nextOccurrenceDates, type CoreTask } from "../core/index.js";
import { isValidTz } from "../tz.js";

type Task = Record<string, unknown>;
interface Window {
  create: string[];
  expireBefore: string | null;
  hasMore: boolean;
}

const templateFields = [
  "title", "area", "project", "heading", "notes", "tags", "starred", "source", "sourceClient",
  "recurrenceUnit", "recurrenceInterval", "recurrenceAfterCompletion", "recurrenceWeekdays",
  "recurrenceMonthDay", "recurrenceOrdinalWeekday", "recurrenceMissed", "recurrenceMissedFrom",
] as const;

export function scheduledSlot(task: Task): string {
  return String(task.recurrenceAnchorDate ?? task.scheduled ?? "");
}

export function advancesBySchedule(task: Record<string, unknown>): boolean {
  return task.recurrenceAfterCompletion !== true &&
    (task.recurrenceMissed === "startFresh" || task.recurrenceMissed === "keepEach");
}

/// The wall clock per stored zone, for one `now`. Building an
/// `Intl.DateTimeFormat` costs more than the rest of a series' plan, so one
/// pass over many series builds one per zone.
export type RepeatClocks = Map<unknown, Intl.DateTimeFormatPart[]>;

export function repeatWindow(task: Task, now: Date, clocks: RepeatClocks = new Map()): Window {
  let clock = clocks.get(task.timeZone);
  if (!clock) {
    const zone = typeof task.timeZone === "string" && isValidTz(task.timeZone) ? task.timeZone : "UTC";
    clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone, dateStyle: "short", timeStyle: "short", hourCycle: "h23",
    }).formatToParts(now);
    clocks.set(task.timeZone, clock);
  }
  const part = (kind: Intl.DateTimeFormatPartTypes) => clock.find((item) => item.type === kind)?.value;
  return callCore<Window>("recurrenceWindow", {
    mode: task.recurrenceMissed,
    lastSlot: scheduledSlot(task),
    today: `${part("year")}-${part("month")}-${part("day")}`,
    localTime: `${part("hour")}:${part("minute")}`,
    startTime: task.startTime,
    rule: {
      unit: task.recurrenceUnit,
      interval: task.recurrenceInterval ?? 1,
      afterCompletion: false,
      weekdays: task.recurrenceWeekdays,
      monthDay: task.recurrenceMonthDay,
      ordinalWeekday: task.recurrenceOrdinalWeekday,
    },
  });
}

export function repeatOccurrence(task: Task, seriesId: string, scheduled: string, now: string): Record<string, unknown> {
  const fields = Object.fromEntries(templateFields
    .filter((key) => key in task)
    .map((key) => [key, task[key]]));
  const dates = nextOccurrenceDates(task as unknown as CoreTask, scheduled, now);
  return {
    ...fields,
    ...dates,
    ...(dates.reminderAt ? { reminderMode: task.reminderMode ?? "floating" } : {}),
    status: "open",
    scheduled: scheduled,
    recurrenceAnchorDate: scheduled,
    recurrenceSeriesID: seriesId,
    created: scheduled,
    createdAt: now,
    touchedAt: now,
    recurrencePaused: false,
  };
}
