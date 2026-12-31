import type { CalendarEvent } from "./generated/registries.js";
import { addDaysYMD, isValidTz } from "./tz.js";

// RFC 5545 iCalendar (.ics) parser and recurrence expander for subscribed
// calendar sources (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, IC4 #253).
//
// Zero external dependencies so it runs identically on Cloudflare Workers and
// Node 24 without bundle/CJS shims. Uses V8/ICU `Intl.DateTimeFormat` for
// exact IANA TZID → UTC conversion across DST transitions, with a Windows
// timezone lookup table (for Outlook/Exchange feeds) and a VTIMEZONE fallback.

const MAX_RRULE_PERIODS = 50_000;
const MAX_EVENTS_PER_SOURCE = 2_000;
const DAY_MS = 86_400_000;

/** Common Microsoft/Windows timezone identifiers emitted by Outlook/Exchange. */
const WINDOWS_TO_IANA: Record<string, string> = {
  "UTC": "UTC",
  "Coordinated Universal Time": "UTC",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "GMT Standard Time": "Europe/London",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Turkey Standard Time": "Europe/Istanbul",
  "Israel Standard Time": "Asia/Jerusalem",
  "Middle East Standard Time": "Asia/Beirut",
  "Egypt Standard Time": "Africa/Cairo",
  "South Africa Standard Time": "Africa/Johannesburg",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "E. Africa Standard Time": "Africa/Nairobi",
  "Arabian Standard Time": "Asia/Dubai",
  "Arab Standard Time": "Asia/Riyadh",
  "Iran Standard Time": "Asia/Tehran",
  "Pakistan Standard Time": "Asia/Karachi",
  "India Standard Time": "Asia/Kolkata",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "SE Asia Standard Time": "Asia/Bangkok",
  "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore",
  "Taipei Standard Time": "Asia/Taipei",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "W. Australia Standard Time": "Australia/Perth",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "AUS Central Standard Time": "Australia/Darwin",
  "E. Australia Standard Time": "Australia/Brisbane",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "Tasmania Standard Time": "Australia/Hobart",
  "New Zealand Standard Time": "Pacific/Auckland",
  "Samoa Standard Time": "Pacific/Apia",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles",
  "Pacific Standard Time (Mexico)": "America/Tijuana",
  "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time": "America/Denver",
  "Mountain Standard Time (Mexico)": "America/Chihuahua",
  "Central America Standard Time": "America/Guatemala",
  "Central Standard Time": "America/Chicago",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "Canada Central Standard Time": "America/Regina",
  "SA Pacific Standard Time": "America/Bogota",
  "Eastern Standard Time": "America/New_York",
  "Eastern Standard Time (Mexico)": "America/Cancun",
  "US Eastern Standard Time": "America/Indianapolis",
  "Cuba Standard Time": "America/Havana",
  "Venezuela Standard Time": "America/Caracas",
  "Paraguay Standard Time": "America/Asuncion",
  "Atlantic Standard Time": "America/Halifax",
  "SA Western Standard Time": "America/La_Paz",
  "Pacific SA Standard Time": "America/Santiago",
  "Newfoundland Standard Time": "America/St_Johns",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Buenos_Aires",
  "SA Eastern Standard Time": "America/Cayenne",
  "Greenland Standard Time": "America/Godthab",
  "Montevideo Standard Time": "America/Montevideo",
  "Azores Standard Time": "Atlantic/Azores",
  "Cape Verde Standard Time": "Atlantic/Cape_Verde",
};

const NAMED_COLORS: Record<string, string> = {
  red: "#FF3B30",
  orange: "#FF9500",
  yellow: "#FFCC00",
  green: "#34C759",
  mint: "#00C7BE",
  teal: "#30B0C7",
  cyan: "#32ADE6",
  blue: "#007AFF",
  indigo: "#5856D6",
  purple: "#AF52DE",
  pink: "#FF2D55",
  brown: "#A2845E",
  gray: "#8E8E93",
  grey: "#8E8E93",
};

export interface IcsDateValue {
  allDay: boolean;
  year: number;
  month: number; // 1..12
  day: number;   // 1..31
  hour: number;  // 0..23
  minute: number;
  second: number;
  utc: boolean;
  tzid: string | null;
}

export interface ParsedVTimezone {
  tzid: string;
  standardOffsetMin: number;
  daylightOffsetMin: number | null;
}

export interface ParsedRRule {
  freq: "HOURLY" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count: number | null;
  until: IcsDateValue | null;
  byMonth: number[] | null;
  byMonthDay: number[] | null;
  byDay: Array<{ ordinal: number | null; weekday: number }> | null; // weekday: 0=SU..6=SA
  bySetPos: number[] | null;
  wkst: number; // 0=SU..6=SA, default 1=MO
}

export interface ParsedVEvent {
  uid: string;
  summary: string;
  status: string | null;
  dtstart: IcsDateValue;
  dtend: IcsDateValue | null;
  durationMs: number | null;
  durationDays: number | null;
  rrule: ParsedRRule | null;
  rdates: IcsDateValue[];
  exdates: IcsDateValue[];
  recurrenceId: IcsDateValue | null;
  color: string | null;
}

export interface ParsedIcsCalendar {
  calName: string | null;
  calTimeZone: string | null;
  calColor: string | null;
  vtimezones: Map<string, ParsedVTimezone>;
  events: ParsedVEvent[];
}

export interface ExpandWindow {
  fromMs: number;
  toMs: number;
  /** Local YYYY-MM-DD lower bound (inclusive) for all-day events. */
  fromYmd: string;
  /** Local YYYY-MM-DD upper bound (exclusive) for all-day events. */
  toYmdExclusive: string;
  /** Fallback timezone for floating DTSTARTs when the calendar has no X-WR-TIMEZONE. */
  fallbackTz: string;
}

// ---- Formatting & timezone conversion ----

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getDtf(tz: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(tz);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    if (dtfCache.size > 128) dtfCache.clear();
    dtfCache.set(tz, dtf);
  }
  return dtf;
}

function tzOffsetMsAt(epochMs: number, tz: string): number {
  const parts = getDtf(tz).formatToParts(new Date(epochMs));
  let y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0;
  for (const p of parts) {
    if (p.type === "year") y = Number(p.value);
    else if (p.type === "month") mo = Number(p.value);
    else if (p.type === "day") d = Number(p.value);
    else if (p.type === "hour") h = Number(p.value);
    else if (p.type === "minute") mi = Number(p.value);
    else if (p.type === "second") s = Number(p.value);
  }
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const truncated = Math.floor(epochMs / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * Exact 2-pass wall-clock (y, mo, d, hh, mi, ss) in IANA `tz` → UTC epoch ms.
 * Handles DST transitions cleanly.
 */
export function wallClockToUtcMs(
  y: number,
  mo: number,
  d: number,
  hh: number,
  mi: number,
  ss: number,
  tz: string,
): number {
  const wallUtc = Date.UTC(y, mo - 1, d, hh, mi, ss);
  if (tz === "UTC" || tz === "Etc/UTC" || tz === "GMT") return wallUtc;
  const off1 = tzOffsetMsAt(wallUtc, tz);
  let candidate = wallUtc - off1;
  const off2 = tzOffsetMsAt(candidate, tz);
  if (off2 !== off1) {
    candidate = wallUtc - off2;
  }
  return candidate;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

export function formatYmd(y: number, m: number, d: number): string {
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

export function formatUtcIso(epochMs: number): string {
  const dt = new Date(epochMs);
  return (
    `${pad4(dt.getUTCFullYear())}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}` +
    `T${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())}:${pad2(dt.getUTCSeconds())}Z`
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function ymdToDayNumber(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dayNumberToYmd(dayNum: number): { year: number; month: number; day: number } {
  const dt = new Date(dayNum * DAY_MS);
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function dayOfWeek(y: number, m: number, d: number): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=SU..6=SA
}

/** Normalizes a TZID string (strips quotes, vendor prefixes, maps Windows names). */
export function resolveTimeZone(
  rawTzid: string | null | undefined,
  vtimezones?: Map<string, ParsedVTimezone>,
): { iana: string | null; fixedOffsetMin: number | null } {
  if (!rawTzid) return { iana: null, fixedOffsetMin: null };
  let cleaned = rawTzid.trim().replace(/^"(.*)"$/, "$1").trim();
  if (!cleaned) return { iana: null, fixedOffsetMin: null };

  // Strip common vendor prefixes like `/mozilla.org/20070129_1/America/New_York`
  const prefixMatch = /^\/[^/]+\/[^/]+\/(.+)$/.exec(cleaned);
  if (prefixMatch) cleaned = prefixMatch[1]!;

  if (isValidTz(cleaned)) return { iana: cleaned, fixedOffsetMin: null };
  const mapped = WINDOWS_TO_IANA[cleaned];
  if (mapped && isValidTz(mapped)) return { iana: mapped, fixedOffsetMin: null };

  // Check fixed UTC offset format like `UTC+02:00` or `GMT-0500`
  const offMatch = /^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(cleaned);
  if (offMatch) {
    const sign = offMatch[1] === "-" ? -1 : 1;
    const h = Number(offMatch[2]);
    const m = Number(offMatch[3] ?? "0");
    return { iana: null, fixedOffsetMin: sign * (h * 60 + m) };
  }

  const vtz = vtimezones?.get(rawTzid) ?? vtimezones?.get(cleaned);
  if (vtz) {
    return { iana: null, fixedOffsetMin: vtz.standardOffsetMin };
  }

  return { iana: null, fixedOffsetMin: null };
}

function normalizeColor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  // `#RRGGBB` or `#RRGGBBAA` (Apple emits 8-digit hex with alpha)
  const hex = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(s);
  if (hex) return `#${hex[1]!.toUpperCase()}`;
  const hex3 = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(s);
  if (hex3) return `#${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`.toUpperCase();
  const named = NAMED_COLORS[s.toLowerCase()];
  return named ?? null;
}

function unescapeIcalText(text: string): string {
  return text
    .replace(/\\[nN]/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function parseTzOffsetMinutes(raw: string): number | null {
  const m = /^([+-])(\d{2})(\d{2})(?:\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

interface ContentLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseContentLine(line: string): ContentLine | null {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const head = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);

  // Split head on unquoted `;`
  const parts: string[] = [];
  let cur = "";
  inQuotes = false;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (ch === ";" && !inQuotes) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  parts.push(cur);

  const name = parts[0]!.trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i]!;
    const eq = seg.indexOf("=");
    if (eq <= 0) continue;
    const pk = seg.slice(0, eq).trim().toUpperCase();
    let pv = seg.slice(eq + 1).trim();
    if (pv.startsWith('"') && pv.endsWith('"') && pv.length >= 2) {
      pv = pv.slice(1, -1);
    }
    params[pk] = pv;
  }

  return { name, params, value };
}

export function parseIcsDateValue(raw: string, params: Record<string, string> = {}): IcsDateValue | null {
  const s = raw.trim();
  const valueParam = (params.VALUE ?? "").toUpperCase();
  const tzid = params.TZID ? params.TZID.trim() : null;

  // Date-only: YYYYMMDD (or YYYY-MM-DD defensively)
  const dateOnly = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
  if (dateOnly || valueParam === "DATE") {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s);
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return { allDay: true, year, month, day, hour: 0, minute: 0, second: 0, utc: false, tzid: null };
  }

  // Date-time: YYYYMMDDTHHMMSS[Z]
  const dt = /^(\d{4})-?(\d{2})-?(\d{2})T(\d{2}):?(\d{2}):?(\d{2})(Z)?$/i.exec(s);
  if (!dt) return null;
  const year = Number(dt[1]);
  const month = Number(dt[2]);
  const day = Number(dt[3]);
  const hour = Number(dt[4]);
  const minute = Number(dt[5]);
  const second = Number(dt[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
    return null;
  }
  const utc = Boolean(dt[7]);
  return {
    allDay: false,
    year,
    month,
    day,
    hour,
    minute,
    second: Math.min(second, 59),
    utc,
    tzid: utc ? null : tzid,
  };
}

function parseDuration(raw: string): { ms: number; days: number | null } | null {
  const m = /^([+-])?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/i.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const minutes = Number(m[5] ?? 0);
  const seconds = Number(m[6] ?? 0);
  const totalDays = weeks * 7 + days;
  const ms = sign * ((totalDays * 86400 + hours * 3600 + minutes * 60 + seconds) * 1000);
  const isWholeDays = hours === 0 && minutes === 0 && seconds === 0 && totalDays > 0;
  return { ms, days: isWholeDays ? sign * totalDays : null };
}

const WEEKDAY_MAP: Record<string, number> = {
  SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
};

export function parseRRule(raw: string): ParsedRRule | null {
  const pairs = raw.trim().split(";");
  let freq: ParsedRRule["freq"] | null = null;
  let interval = 1;
  let count: number | null = null;
  let until: IcsDateValue | null = null;
  let byMonth: number[] | null = null;
  let byMonthDay: number[] | null = null;
  let byDay: Array<{ ordinal: number | null; weekday: number }> | null = null;
  let bySetPos: number[] | null = null;
  let wkst = 1; // MO

  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq).trim().toUpperCase();
    const v = pair.slice(eq + 1).trim();
    if (!v) continue;

    switch (k) {
      case "FREQ": {
        const up = v.toUpperCase();
        if (up === "HOURLY" || up === "DAILY" || up === "WEEKLY" || up === "MONTHLY" || up === "YEARLY") {
          freq = up;
        } else {
          return null;
        }
        break;
      }
      case "INTERVAL": {
        const n = Number(v);
        if (Number.isInteger(n) && n >= 1 && n <= 1000) interval = n;
        break;
      }
      case "COUNT": {
        const n = Number(v);
        if (Number.isInteger(n) && n >= 1) count = n;
        break;
      }
      case "UNTIL": {
        until = parseIcsDateValue(v);
        break;
      }
      case "BYMONTH": {
        const vals = v.split(",").map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12);
        if (vals.length > 0) byMonth = [...new Set(vals)].sort((a, b) => a - b);
        break;
      }
      case "BYMONTHDAY": {
        const vals = v.split(",").map(Number).filter((n) => Number.isInteger(n) && n !== 0 && n >= -31 && n <= 31);
        if (vals.length > 0) byMonthDay = vals;
        break;
      }
      case "BYDAY": {
        const parsed: Array<{ ordinal: number | null; weekday: number }> = [];
        for (const token of v.split(",")) {
          const dm = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token.trim());
          if (!dm) continue;
          const ord = dm[1] !== undefined ? Number(dm[1]) : null;
          const wd = WEEKDAY_MAP[dm[2]!.toUpperCase()];
          if (wd !== undefined && (ord === null || (Number.isInteger(ord) && ord !== 0 && Math.abs(ord) <= 53))) {
            parsed.push({ ordinal: ord, weekday: wd });
          }
        }
        if (parsed.length > 0) byDay = parsed;
        break;
      }
      case "BYSETPOS": {
        const vals = v.split(",").map(Number).filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 366);
        if (vals.length > 0) bySetPos = vals;
        break;
      }
      case "WKST": {
        const wd = WEEKDAY_MAP[v.toUpperCase()];
        if (wd !== undefined) wkst = wd;
        break;
      }
    }
  }

  if (!freq) return null;
  return { freq, interval, count, until, byMonth, byMonthDay, byDay, bySetPos, wkst };
}

/** Parses an RFC 5545 iCalendar document into structured metadata and VEVENTs. */
export function parseIcs(raw: string): ParsedIcsCalendar {
  const cleaned = raw.replace(/^\uFEFF/, "");
  const unfolded = cleaned.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  let hasVCalendar = false;
  let calName: string | null = null;
  let calTimeZone: string | null = null;
  let calColor: string | null = null;
  const vtimezones = new Map<string, ParsedVTimezone>();
  const events: ParsedVEvent[] = [];

  const stack: string[] = [];
  let currentVtz: { tzid: string | null; std: number | null; dst: number | null } | null = null;
  let currentEvent: {
    uid: string | null;
    summary: string;
    status: string | null;
    dtstart: IcsDateValue | null;
    dtend: IcsDateValue | null;
    durationMs: number | null;
    durationDays: number | null;
    rrule: ParsedRRule | null;
    rdates: IcsDateValue[];
    exdates: IcsDateValue[];
    recurrenceId: IcsDateValue | null;
    color: string | null;
  } | null = null;

  let eventSeq = 0;

  for (const rawLine of lines) {
    if (!rawLine) continue;
    const cl = parseContentLine(rawLine);
    if (!cl) continue;

    if (cl.name === "BEGIN") {
      const comp = cl.value.trim().toUpperCase();
      stack.push(comp);
      if (comp === "VCALENDAR") hasVCalendar = true;
      else if (comp === "VTIMEZONE" && stack[stack.length - 2] === "VCALENDAR") {
        currentVtz = { tzid: null, std: null, dst: null };
      } else if (comp === "VEVENT" && stack[stack.length - 2] === "VCALENDAR") {
        currentEvent = {
          uid: null,
          summary: "",
          status: null,
          dtstart: null,
          dtend: null,
          durationMs: null,
          durationDays: null,
          rrule: null,
          rdates: [],
          exdates: [],
          recurrenceId: null,
          color: null,
        };
      }
      continue;
    }

    if (cl.name === "END") {
      const comp = cl.value.trim().toUpperCase();
      const top = stack[stack.length - 1];
      if (top === comp) stack.pop();

      if (comp === "VTIMEZONE" && currentVtz) {
        if (currentVtz.tzid && (currentVtz.std !== null || currentVtz.dst !== null)) {
          vtimezones.set(currentVtz.tzid, {
            tzid: currentVtz.tzid,
            standardOffsetMin: currentVtz.std ?? currentVtz.dst ?? 0,
            daylightOffsetMin: currentVtz.dst,
          });
        }
        currentVtz = null;
      } else if (comp === "VEVENT" && currentEvent) {
        if (currentEvent.dtstart) {
          eventSeq += 1;
          events.push({
            uid: currentEvent.uid || `evt-${eventSeq}`,
            summary: currentEvent.summary,
            status: currentEvent.status,
            dtstart: currentEvent.dtstart,
            dtend: currentEvent.dtend,
            durationMs: currentEvent.durationMs,
            durationDays: currentEvent.durationDays,
            rrule: currentEvent.rrule,
            rdates: currentEvent.rdates,
            exdates: currentEvent.exdates,
            recurrenceId: currentEvent.recurrenceId,
            color: currentEvent.color,
          });
        }
        currentEvent = null;
      }
      continue;
    }

    const top = stack[stack.length - 1];
    if (top === "VCALENDAR") {
      if (cl.name === "X-WR-CALNAME" && !calName) {
        const name = unescapeIcalText(cl.value).trim();
        if (name) calName = name;
      } else if (cl.name === "X-WR-TIMEZONE" && !calTimeZone) {
        const tz = cl.value.trim();
        if (tz) calTimeZone = tz;
      } else if ((cl.name === "X-APPLE-CALENDAR-COLOR" || cl.name === "COLOR") && !calColor) {
        calColor = normalizeColor(cl.value);
      }
    } else if (top === "VTIMEZONE" && currentVtz) {
      if (cl.name === "TZID") currentVtz.tzid = cl.value.trim();
    } else if ((top === "STANDARD" || top === "DAYLIGHT") && currentVtz) {
      if (cl.name === "TZOFFSETTO") {
        const off = parseTzOffsetMinutes(cl.value);
        if (off !== null) {
          if (top === "STANDARD" && currentVtz.std === null) currentVtz.std = off;
          if (top === "DAYLIGHT" && currentVtz.dst === null) currentVtz.dst = off;
        }
      }
    } else if (top === "VEVENT" && currentEvent) {
      switch (cl.name) {
        case "UID":
          currentEvent.uid = cl.value.trim();
          break;
        case "SUMMARY":
          currentEvent.summary = unescapeIcalText(cl.value).trim();
          break;
        case "STATUS":
          currentEvent.status = cl.value.trim().toUpperCase();
          break;
        case "DTSTART":
          currentEvent.dtstart = parseIcsDateValue(cl.value, cl.params);
          break;
        case "DTEND":
          currentEvent.dtend = parseIcsDateValue(cl.value, cl.params);
          break;
        case "DURATION": {
          const dur = parseDuration(cl.value);
          if (dur) {
            currentEvent.durationMs = dur.ms;
            currentEvent.durationDays = dur.days;
          }
          break;
        }
        case "RRULE":
          currentEvent.rrule = parseRRule(cl.value);
          break;
        case "RDATE":
          for (const part of cl.value.split(",")) {
            const parsed = parseIcsDateValue(part, cl.params);
            if (parsed) currentEvent.rdates.push(parsed);
          }
          break;
        case "EXDATE":
          for (const part of cl.value.split(",")) {
            const parsed = parseIcsDateValue(part, cl.params);
            if (parsed) currentEvent.exdates.push(parsed);
          }
          break;
        case "RECURRENCE-ID":
          currentEvent.recurrenceId = parseIcsDateValue(cl.value, cl.params);
          break;
        case "COLOR":
          currentEvent.color = normalizeColor(cl.value);
          break;
      }
    }
    // Nested components like VALARM inside VEVENT are intentionally skipped.
  }

  if (!hasVCalendar) {
    throw new Error("invalid_ical");
  }

  return { calName, calTimeZone, calColor, vtimezones, events };
}

// ---- Recurrence expansion & window filtering ----

function dateValueToUtcMs(
  v: IcsDateValue,
  vtimezones: Map<string, ParsedVTimezone>,
  calTimeZone: string | null,
  fallbackTz: string,
): number {
  if (v.allDay) {
    return Date.UTC(v.year, v.month - 1, v.day, 0, 0, 0);
  }
  if (v.utc) {
    return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
  }
  const resolved = resolveTimeZone(v.tzid, vtimezones);
  if (resolved.iana) {
    return wallClockToUtcMs(v.year, v.month, v.day, v.hour, v.minute, v.second, resolved.iana);
  }
  if (resolved.fixedOffsetMin !== null) {
    return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - resolved.fixedOffsetMin * 60_000;
  }
  // Floating date-time: use calendar's X-WR-TIMEZONE, then user's homeTimezone, then UTC.
  const calTz = resolveTimeZone(calTimeZone, vtimezones);
  if (calTz.iana) {
    return wallClockToUtcMs(v.year, v.month, v.day, v.hour, v.minute, v.second, calTz.iana);
  }
  if (calTz.fixedOffsetMin !== null) {
    return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - calTz.fixedOffsetMin * 60_000;
  }
  if (isValidTz(fallbackTz)) {
    return wallClockToUtcMs(v.year, v.month, v.day, v.hour, v.minute, v.second, fallbackTz);
  }
  return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
}

interface EventSpan {
  allDay: boolean;
  /** Span in calendar days for all-day events (at least 1). */
  allDaySpanDays: number;
  /** Span in milliseconds for timed events (at least 0). */
  timedDurationMs: number;
}

function computeEventSpan(
  ev: ParsedVEvent,
  vtimezones: Map<string, ParsedVTimezone>,
  calTimeZone: string | null,
  fallbackTz: string,
): EventSpan {
  if (ev.dtstart.allDay) {
    let spanDays = 1;
    if (ev.dtend) {
      const diff = ymdToDayNumber(ev.dtend.year, ev.dtend.month, ev.dtend.day) -
        ymdToDayNumber(ev.dtstart.year, ev.dtstart.month, ev.dtstart.day);
      spanDays = Math.max(1, diff);
    } else if (ev.durationDays !== null) {
      spanDays = Math.max(1, ev.durationDays);
    } else if (ev.durationMs !== null) {
      spanDays = Math.max(1, Math.round(ev.durationMs / DAY_MS));
    }
    return { allDay: true, allDaySpanDays: spanDays, timedDurationMs: spanDays * DAY_MS };
  }

  let durationMs = 0;
  if (ev.dtend) {
    const startMs = dateValueToUtcMs(ev.dtstart, vtimezones, calTimeZone, fallbackTz);
    const endMs = dateValueToUtcMs(ev.dtend, vtimezones, calTimeZone, fallbackTz);
    durationMs = Math.max(0, endMs - startMs);
  } else if (ev.durationMs !== null) {
    durationMs = Math.max(0, ev.durationMs);
  }
  return { allDay: false, allDaySpanDays: 0, timedDurationMs: durationMs };
}

function applyBySetPos<T>(items: T[], bySetPos: number[] | null): T[] {
  if (!bySetPos || bySetPos.length === 0) return items;
  const out: T[] = [];
  const seen = new Set<number>();
  for (const pos of bySetPos) {
    const idx = pos > 0 ? pos - 1 : items.length + pos;
    if (idx >= 0 && idx < items.length && !seen.has(idx)) {
      seen.add(idx);
      out.push(items[idx]!);
    }
  }
  return out;
}

function monthDaysForRule(
  year: number,
  month: number,
  rule: ParsedRRule,
  defaultDay: number,
): number[] {
  const dim = daysInMonth(year, month);
  let days: number[];

  if (rule.byDay && rule.byDay.length > 0) {
    const set = new Set<number>();
    for (const spec of rule.byDay) {
      const matching: number[] = [];
      for (let d = 1; d <= dim; d++) {
        if (dayOfWeek(year, month, d) === spec.weekday) matching.push(d);
      }
      if (spec.ordinal === null) {
        for (const d of matching) set.add(d);
      } else {
        const idx = spec.ordinal > 0 ? spec.ordinal - 1 : matching.length + spec.ordinal;
        if (idx >= 0 && idx < matching.length) set.add(matching[idx]!);
      }
    }
    days = [...set].sort((a, b) => a - b);
    if (rule.byMonthDay && rule.byMonthDay.length > 0) {
      const allowed = new Set<number>();
      for (const md of rule.byMonthDay) {
        const resolved = md > 0 ? md : dim + 1 + md;
        if (resolved >= 1 && resolved <= dim) allowed.add(resolved);
      }
      days = days.filter((d) => allowed.has(d));
    }
  } else if (rule.byMonthDay && rule.byMonthDay.length > 0) {
    const set = new Set<number>();
    for (const md of rule.byMonthDay) {
      const resolved = md > 0 ? md : dim + 1 + md;
      if (resolved >= 1 && resolved <= dim) set.add(resolved);
    }
    days = [...set].sort((a, b) => a - b);
  } else {
    days = defaultDay <= dim ? [defaultDay] : [];
  }

  return applyBySetPos(days, rule.bySetPos);
}

/**
 * Generates wall-clock occurrence starts (`IcsDateValue`) for a recurring VEVENT
 * that could overlap `window`, honoring `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`,
 * `BYMONTH`, `BYSETPOS`, and `WKST`.
 */
function expandRRuleStarts(
  dtstart: IcsDateValue,
  rule: ParsedRRule,
  span: EventSpan,
  window: ExpandWindow,
  vtimezones: Map<string, ParsedVTimezone>,
  calTimeZone: string | null,
): IcsDateValue[] {
  const startDayNum = ymdToDayNumber(dtstart.year, dtstart.month, dtstart.day);
  // Pad search bounds by event duration + 2 days so timezone offsets and multi-day spans never clip.
  const durationDaysPad = Math.ceil((span.allDay ? span.allDaySpanDays * DAY_MS : span.timedDurationMs) / DAY_MS) + 2;
  const searchFromDayNum = Math.floor(window.fromMs / DAY_MS) - durationDaysPad;
  const searchToDayNum = Math.ceil(window.toMs / DAY_MS) + 2;

  const untilMs = rule.until
    ? (rule.until.allDay
      ? Date.UTC(rule.until.year, rule.until.month - 1, rule.until.day, 23, 59, 59)
      : dateValueToUtcMs(rule.until, vtimezones, calTimeZone, window.fallbackTz))
    : null;
  const untilDayNum = rule.until
    ? ymdToDayNumber(rule.until.year, rule.until.month, rule.until.day)
    : null;

  const makeOcc = (y: number, mo: number, d: number, hh = dtstart.hour, mi = dtstart.minute, ss = dtstart.second): IcsDateValue => ({
    allDay: dtstart.allDay,
    year: y,
    month: mo,
    day: d,
    hour: hh,
    minute: mi,
    second: ss,
    utc: dtstart.utc,
    tzid: dtstart.tzid,
  });

  const results: IcsDateValue[] = [];
  let emittedCount = 0;
  let periods = 0;

  const recordCandidate = (occ: IcsDateValue): "continue" | "stop" => {
    const dayNum = ymdToDayNumber(occ.year, occ.month, occ.day);
    if (dayNum < startDayNum) return "continue";
    if (dayNum === startDayNum && !occ.allDay) {
      const occSec = occ.hour * 3600 + occ.minute * 60 + occ.second;
      const startSec = dtstart.hour * 3600 + dtstart.minute * 60 + dtstart.second;
      if (occSec < startSec) return "continue";
    }
    if (untilDayNum !== null && occ.allDay && dayNum > untilDayNum) return "stop";
    if (untilMs !== null && !occ.allDay) {
      const ms = dateValueToUtcMs(occ, vtimezones, calTimeZone, window.fallbackTz);
      if (ms > untilMs) return "stop";
    }
    if (dayNum > searchToDayNum) return "stop";

    emittedCount += 1;
    if (dayNum >= searchFromDayNum) {
      results.push(occ);
    }
    if (rule.count !== null && emittedCount >= rule.count) return "stop";
    if (results.length >= MAX_EVENTS_PER_SOURCE) return "stop";
    return "continue";
  };

  if (rule.freq === "HOURLY") {
    const stepMs = rule.interval * 3600_000;
    const baseMs = dateValueToUtcMs(dtstart, vtimezones, calTimeZone, window.fallbackTz);
    let step = 0;
    if (rule.count === null && baseMs < window.fromMs - span.timedDurationMs - DAY_MS) {
      step = Math.max(0, Math.floor((window.fromMs - span.timedDurationMs - DAY_MS - baseMs) / stepMs));
    }
    while (periods < MAX_RRULE_PERIODS) {
      periods++;
      const ms = baseMs + step * stepMs;
      step++;
      if (untilMs !== null && ms > untilMs) break;
      if (ms > window.toMs + DAY_MS) break;
      emittedCount += 1;
      if (ms + span.timedDurationMs >= window.fromMs - DAY_MS) {
        const dt = new Date(ms);
        results.push({
          allDay: false,
          year: dt.getUTCFullYear(),
          month: dt.getUTCMonth() + 1,
          day: dt.getUTCDate(),
          hour: dt.getUTCHours(),
          minute: dt.getUTCMinutes(),
          second: dt.getUTCSeconds(),
          utc: true,
          tzid: null,
        });
      }
      if (rule.count !== null && emittedCount >= rule.count) break;
      if (results.length >= MAX_EVENTS_PER_SOURCE) break;
    }
    return results;
  }

  if (rule.freq === "DAILY") {
    let dayNum = startDayNum;
    const hasFilter = Boolean(rule.byMonth || rule.byMonthDay || rule.byDay);
    if (rule.count === null && !hasFilter && dayNum < searchFromDayNum) {
      const skip = Math.floor((searchFromDayNum - dayNum) / rule.interval);
      dayNum += skip * rule.interval;
    } else if (rule.count === null && hasFilter && dayNum < searchFromDayNum) {
      const skip = Math.max(0, Math.floor((searchFromDayNum - dayNum) / rule.interval) - 1);
      dayNum += skip * rule.interval;
    }
    const allowedDays = rule.byDay ? new Set(rule.byDay.map((d) => d.weekday)) : null;
    while (periods < MAX_RRULE_PERIODS && dayNum <= searchToDayNum) {
      periods++;
      const { year, month, day } = dayNumberToYmd(dayNum);
      let ok = true;
      if (rule.byMonth && !rule.byMonth.includes(month)) ok = false;
      if (ok && rule.byMonthDay) {
        const dim = daysInMonth(year, month);
        const matches = rule.byMonthDay.some((md) => (md > 0 ? md : dim + 1 + md) === day);
        if (!matches) ok = false;
      }
      if (ok && allowedDays && !allowedDays.has(dayOfWeek(year, month, day))) ok = false;
      if (ok) {
        if (recordCandidate(makeOcc(year, month, day)) === "stop") break;
      }
      dayNum += rule.interval;
    }
    return results;
  }

  if (rule.freq === "WEEKLY") {
    const startDow = dayOfWeek(dtstart.year, dtstart.month, dtstart.day);
    const offsetToWkst = (startDow - rule.wkst + 7) % 7;
    let weekStartDayNum = startDayNum - offsetToWkst;
    const targetWeekdays = rule.byDay
      ? [...new Set(rule.byDay.map((d) => d.weekday))]
      : [startDow];
    // Sort weekdays relative to WKST so chronological order within the week is exact.
    const sortedOffsets = targetWeekdays
      .map((wd) => (wd - rule.wkst + 7) % 7)
      .sort((a, b) => a - b);

    if (rule.count === null && weekStartDayNum + 7 < searchFromDayNum) {
      const stepDays = 7 * rule.interval;
      const skip = Math.max(0, Math.floor((searchFromDayNum - weekStartDayNum) / stepDays) - 1);
      weekStartDayNum += skip * stepDays;
    }

    while (periods < MAX_RRULE_PERIODS && weekStartDayNum <= searchToDayNum) {
      periods++;
      const weekCandidates: IcsDateValue[] = [];
      for (const off of sortedOffsets) {
        const dn = weekStartDayNum + off;
        const { year, month, day } = dayNumberToYmd(dn);
        if (rule.byMonth && !rule.byMonth.includes(month)) continue;
        weekCandidates.push(makeOcc(year, month, day));
      }
      const selected = applyBySetPos(weekCandidates, rule.bySetPos);
      for (const cand of selected) {
        if (recordCandidate(cand) === "stop") return results;
      }
      weekStartDayNum += 7 * rule.interval;
    }
    return results;
  }

  if (rule.freq === "MONTHLY") {
    let monthIdx = dtstart.year * 12 + (dtstart.month - 1);
    const searchFromDate = dayNumberToYmd(searchFromDayNum);
    const searchFromMonthIdx = searchFromDate.year * 12 + (searchFromDate.month - 1);
    if (rule.count === null && monthIdx < searchFromMonthIdx) {
      const skip = Math.max(0, Math.floor((searchFromMonthIdx - monthIdx) / rule.interval) - 1);
      monthIdx += skip * rule.interval;
    }
    const searchToDate = dayNumberToYmd(searchToDayNum);
    const searchToMonthIdx = searchToDate.year * 12 + (searchToDate.month - 1);

    while (periods < MAX_RRULE_PERIODS && monthIdx <= searchToMonthIdx) {
      periods++;
      const year = Math.floor(monthIdx / 12);
      const month = (monthIdx % 12) + 1;
      if (!rule.byMonth || rule.byMonth.includes(month)) {
        const days = monthDaysForRule(year, month, rule, dtstart.day);
        for (const d of days) {
          if (recordCandidate(makeOcc(year, month, d)) === "stop") return results;
        }
      }
      monthIdx += rule.interval;
    }
    return results;
  }

  // YEARLY
  let year = dtstart.year;
  const searchFromYear = dayNumberToYmd(searchFromDayNum).year;
  const searchToYear = dayNumberToYmd(searchToDayNum).year;
  if (rule.count === null && year < searchFromYear) {
    const skip = Math.max(0, Math.floor((searchFromYear - year) / rule.interval) - 1);
    year += skip * rule.interval;
  }

  while (periods < MAX_RRULE_PERIODS && year <= searchToYear) {
    periods++;
    const yearCandidates: IcsDateValue[] = [];
    if (!rule.byMonth && rule.byDay && rule.byDay.some((d) => d.ordinal !== null && Math.abs(d.ordinal) > 5)) {
      // Year-wide ordinal weekday (e.g., 20MO or -1FR of the year)
      const set = new Set<number>();
      const yStart = ymdToDayNumber(year, 1, 1);
      const yEnd = ymdToDayNumber(year, 12, 31);
      for (const spec of rule.byDay) {
        const matching: number[] = [];
        for (let dn = yStart; dn <= yEnd; dn++) {
          const ymd = dayNumberToYmd(dn);
          if (dayOfWeek(ymd.year, ymd.month, ymd.day) === spec.weekday) matching.push(dn);
        }
        if (spec.ordinal === null) {
          for (const dn of matching) set.add(dn);
        } else {
          const idx = spec.ordinal > 0 ? spec.ordinal - 1 : matching.length + spec.ordinal;
          if (idx >= 0 && idx < matching.length) set.add(matching[idx]!);
        }
      }
      for (const dn of [...set].sort((a, b) => a - b)) {
        const ymd = dayNumberToYmd(dn);
        yearCandidates.push(makeOcc(ymd.year, ymd.month, ymd.day));
      }
    } else {
      const months = rule.byMonth ?? [dtstart.month];
      for (const month of months) {
        const subRule: ParsedRRule = { ...rule, bySetPos: null };
        const days = monthDaysForRule(year, month, subRule, dtstart.day);
        for (const d of days) yearCandidates.push(makeOcc(year, month, d));
      }
    }
    const selected = applyBySetPos(yearCandidates, rule.bySetPos);
    for (const cand of selected) {
      if (recordCandidate(cand) === "stop") return results;
    }
    year += rule.interval;
  }

  return results;
}

/**
 * Expands all VEVENTs in a parsed calendar for `window`, honoring `RRULE`,
 * `RDATE`, `EXDATE`, `RECURRENCE-ID`, `STATUS:CANCELLED`, and `TZID` → UTC.
 */
export function expandCalendarEvents(
  cal: ParsedIcsCalendar,
  sourceId: string,
  calendarTitle: string,
  sourceColor: string | null,
  window: ExpandWindow,
): CalendarEvent[] {
  const defaultColor = sourceColor ?? cal.calColor ?? null;

  // Group events by UID to pair RECURRENCE-ID overrides with their master VEVENT.
  const mastersByUid = new Map<string, ParsedVEvent[]>();
  const overridesByUid = new Map<string, ParsedVEvent[]>();
  for (const ev of cal.events) {
    if (ev.recurrenceId) {
      const list = overridesByUid.get(ev.uid) ?? [];
      list.push(ev);
      overridesByUid.set(ev.uid, list);
    } else {
      const list = mastersByUid.get(ev.uid) ?? [];
      list.push(ev);
      mastersByUid.set(ev.uid, list);
    }
  }

  const out: CalendarEvent[] = [];

  const emitSingle = (ev: ParsedVEvent, startVal: IcsDateValue, span: EventSpan): void => {
    if (out.length >= MAX_EVENTS_PER_SOURCE) return;
    if (ev.status === "CANCELLED") return;

    const title = ev.summary.trim() || "Event";
    const color = ev.color ?? defaultColor;

    if (span.allDay) {
      const startYmd = formatYmd(startVal.year, startVal.month, startVal.day);
      const endYmd = addDaysYMD(startYmd, span.allDaySpanDays);
      if (startYmd < window.toYmdExclusive && endYmd > window.fromYmd) {
        out.push({
          id: `${sourceId}:${ev.uid}@${startYmd}`,
          title,
          start: startYmd,
          end: endYmd,
          allDay: true,
          calendarTitle,
          color,
        });
      }
      return;
    }

    const startMs = dateValueToUtcMs(startVal, cal.vtimezones, cal.calTimeZone, window.fallbackTz);
    const endMs = startMs + span.timedDurationMs;
    const overlaps = endMs > startMs
      ? startMs < window.toMs && endMs > window.fromMs
      : startMs >= window.fromMs && startMs < window.toMs;

    if (overlaps) {
      const startIso = formatUtcIso(startMs);
      const endIso = formatUtcIso(endMs);
      out.push({
        id: `${sourceId}:${ev.uid}@${startIso}`,
        title,
        start: startIso,
        end: endIso,
        allDay: false,
        calendarTitle,
        color,
      });
    }
  };

  for (const [uid, masters] of mastersByUid) {
    const overrides = overridesByUid.get(uid) ?? [];

    // Build exclusion sets from both EXDATE and RECURRENCE-ID overrides.
    const overrideUtcMs = new Set<number>();
    const overrideYmds = new Set<string>();
    for (const ov of overrides) {
      if (!ov.recurrenceId) continue;
      if (ov.recurrenceId.allDay) {
        overrideYmds.add(formatYmd(ov.recurrenceId.year, ov.recurrenceId.month, ov.recurrenceId.day));
      } else {
        overrideUtcMs.add(dateValueToUtcMs(ov.recurrenceId, cal.vtimezones, cal.calTimeZone, window.fallbackTz));
      }
    }

    for (const ev of masters) {
      const span = computeEventSpan(ev, cal.vtimezones, cal.calTimeZone, window.fallbackTz);

      if (!ev.rrule && ev.rdates.length === 0) {
        // Non-recurring event
        emitSingle(ev, ev.dtstart, span);
        continue;
      }

      const exUtcMs = new Set<number>(overrideUtcMs);
      const exYmds = new Set<string>(overrideYmds);
      for (const ex of ev.exdates) {
        if (ex.allDay) {
          exYmds.add(formatYmd(ex.year, ex.month, ex.day));
        } else {
          exUtcMs.add(dateValueToUtcMs(ex, cal.vtimezones, cal.calTimeZone, window.fallbackTz));
        }
      }

      const starts: IcsDateValue[] = ev.rrule
        ? expandRRuleStarts(ev.dtstart, ev.rrule, span, window, cal.vtimezones, cal.calTimeZone)
        : [ev.dtstart];

      const seenKey = new Set<string>();
      const allStarts = [...starts, ...ev.rdates];

      for (const occ of allStarts) {
        const ymd = formatYmd(occ.year, occ.month, occ.day);
        if (span.allDay) {
          if (seenKey.has(ymd)) continue;
          seenKey.add(ymd);
          if (exYmds.has(ymd)) continue;
          emitSingle(ev, occ, span);
        } else {
          const ms = dateValueToUtcMs(occ, cal.vtimezones, cal.calTimeZone, window.fallbackTz);
          const key = String(ms);
          if (seenKey.has(key)) continue;
          seenKey.add(key);
          if (exUtcMs.has(ms) || exYmds.has(ymd)) continue;
          emitSingle(ev, occ, span);
        }
      }
    }
  }

  // Emit all RECURRENCE-ID override VEVENTs (including orphan overrides whose
  // master VEVENT wasn't in the feed, which some servers emit for single invites).
  for (const overrides of overridesByUid.values()) {
    for (const ov of overrides) {
      const span = computeEventSpan(ov, cal.vtimezones, cal.calTimeZone, window.fallbackTz);
      emitSingle(ov, ov.dtstart, span);
    }
  }

  return out;
}
