// Todoist repeat-text parser (mirrors SeptenaCore/Import/Adapters/TodoistRepeatParser.swift).
// Parses English Todoist `due.string` repeat phrases into a Septena repeat rule.
// An unreadable phrase returns null: the task imports once and the report counts it under Repeats.

import type { ImportRecurrenceUnit } from "./bundle.ts";

export interface TodoistRepeat {
  unit: ImportRecurrenceUnit;
  interval: number;
  /** Todoist "every!": the next date counts from the completion day. */
  afterCompletion: boolean;
  /** 1 = Sunday ... 7 = Saturday. */
  weekdays: number[] | null;
  /** 1..31, or -1 for the last day of the month. */
  monthDay: number | null;
  /** 1..4 or -1, paired with `ordinalWeekday`. */
  ordinal: -1 | 1 | 2 | 3 | 4 | null;
  ordinalWeekday: number | null;
}

const STRIP_MARKERS = [
  " at ",
  " @ ",
  " starting ",
  " from ",
  " until ",
  " ending ",
  " for ",
] as const;

const WEEKDAY_PREFIXES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const MONTH_PREFIXES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;

function makeRepeat(
  unit: ImportRecurrenceUnit,
  patch: Partial<Omit<TodoistRepeat, "unit">> = {},
): TodoistRepeat {
  return {
    unit,
    interval: patch.interval ?? 1,
    afterCompletion: patch.afterCompletion ?? false,
    weekdays: patch.weekdays ?? null,
    monthDay: patch.monthDay ?? null,
    ordinal: patch.ordinal ?? null,
    ordinalWeekday: patch.ordinalWeekday ?? null,
  };
}

function parseUnit(word: string): ImportRecurrenceUnit | null {
  switch (word) {
    case "day":
    case "days":
      return "day";
    case "week":
    case "weeks":
      return "week";
    case "month":
    case "months":
      return "month";
    case "year":
    case "years":
      return "year";
    default:
      return null;
  }
}

function parseWeekday(word: string): number | null {
  for (let i = 0; i < WEEKDAY_PREFIXES.length; i++) {
    if (word.startsWith(WEEKDAY_PREFIXES[i])) return i + 1;
  }
  return null;
}

function parseMonth(word: string): number | null {
  for (let i = 0; i < MONTH_PREFIXES.length; i++) {
    if (word.startsWith(MONTH_PREFIXES[i])) return i + 1;
  }
  return null;
}

function parseOrdinal(word: string): -1 | 1 | 2 | 3 | 4 | null {
  switch (word) {
    case "1st":
    case "first":
      return 1;
    case "2nd":
    case "second":
      return 2;
    case "3rd":
    case "third":
      return 3;
    case "4th":
    case "fourth":
      return 4;
    case "last":
      return -1;
    default:
      return null;
  }
}

function parseDayOfMonth(word: string): number | null {
  const m = /^(\d+)(st|nd|rd|th)?$/.exec(word);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}

function parsePositiveInt(word: string): number | null {
  if (!/^\d+$/.test(word)) return null;
  const n = Number(word);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseRuleBody(text: string): TodoistRepeat | null {
  const words = text.split(/[ ,]+/).filter((w) => w.length > 0 && w !== "and");
  if (words.length === 0) return null;
  const first = words[0];

  // "day", "week", "month", "year" (optionally plural).
  if (words.length === 1) {
    const unit = parseUnit(first);
    if (unit) return makeRepeat(unit);
  }
  if (
    words.length === 1 &&
    (first === "workday" || first === "weekday" || first === "workdays" || first === "weekdays")
  ) {
    return makeRepeat("week", { weekdays: [2, 3, 4, 5, 6] });
  }
  if (words.length === 1 && (first === "weekend" || first === "weekends")) {
    return makeRepeat("week", { weekdays: [1, 7] });
  }
  // "other day", "other week", ...
  if (words.length === 2 && first === "other") {
    const unit = parseUnit(words[1]);
    if (unit) return makeRepeat(unit, { interval: 2 });
  }
  // "3 days", "2 weeks".
  if (words.length === 2) {
    const n = parsePositiveInt(first);
    const unit = parseUnit(words[1]);
    if (n !== null && unit) return makeRepeat(unit, { interval: n });
  }

  // "monday", "mon, fri", "tue and thu".
  const days = words.map(parseWeekday).filter((d): d is number => d !== null);
  if (days.length > 0 && days.length === words.length) {
    return makeRepeat("week", { weekdays: Array.from(new Set(days)).sort((a, b) => a - b) });
  }
  // "other monday"
  if (words.length === 2 && first === "other") {
    const day = parseWeekday(words[1]);
    if (day !== null) return makeRepeat("week", { interval: 2, weekdays: [day] });
  }
  // "last day" (of the month).
  if (words.length === 2 && first === "last" && words[1] === "day") {
    return makeRepeat("month", { monthDay: -1 });
  }
  // "15th", "1st", "15"
  if (words.length === 1) {
    const day = parseDayOfMonth(first);
    if (day !== null) return makeRepeat("month", { monthDay: day });
  }
  // "3rd friday", "last friday", "1st monday".
  if (words.length === 2) {
    const ord = parseOrdinal(first);
    const day = parseWeekday(words[1]);
    if (ord !== null && day !== null) {
      return makeRepeat("month", { ordinal: ord, ordinalWeekday: day });
    }
  }
  // "jan 1", "1 jan", "january 1st"
  if (words.length === 2) {
    const d2 = parseDayOfMonth(words[1]);
    if (parseMonth(first) !== null && d2 !== null) return makeRepeat("year", { monthDay: d2 });
    const d1 = parseDayOfMonth(first);
    if (d1 !== null && parseMonth(words[1]) !== null) return makeRepeat("year", { monthDay: d1 });
  }
  return null;
}

export function parseTodoistRepeat(raw: string): TodoistRepeat | null {
  let text = raw.toLowerCase().trim();
  for (const marker of STRIP_MARKERS) {
    const idx = text.indexOf(marker);
    if (idx !== -1) text = text.slice(0, idx);
  }
  text = text.trim();

  switch (text) {
    case "daily":
      return makeRepeat("day");
    case "weekly":
      return makeRepeat("week");
    case "monthly":
      return makeRepeat("month");
    case "yearly":
    case "annually":
      return makeRepeat("year");
    default:
      break;
  }

  let afterCompletion = false;
  if (text.startsWith("every!")) {
    afterCompletion = true;
    text = text.slice(6);
  } else if (text.startsWith("every")) {
    text = text.slice(5);
  } else if (text.startsWith("ev!")) {
    afterCompletion = true;
    text = text.slice(3);
  } else if (text.startsWith("ev ")) {
    text = text.slice(2);
  } else {
    return null;
  }

  text = text.trim();
  const rule = parseRuleBody(text);
  if (!rule) return null;
  rule.afterCompletion = afterCompletion;
  if (afterCompletion) {
    rule.weekdays = null;
    rule.monthDay = null;
    rule.ordinal = null;
    rule.ordinalWeekday = null;
  }
  return rule;
}
