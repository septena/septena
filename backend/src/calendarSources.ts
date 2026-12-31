import { z } from "zod";
import { decryptSecretText, encryptSecretText } from "./backups/crypto.js";
import {
  expandCalendarEvents,
  parseIcs,
  wallClockToUtcMs,
  type ExpandWindow,
  type ParsedIcsCalendar,
} from "./calendarIcs.js";
import type { Env } from "./env.js";
import { CALENDAR_EVENT_FIELDS, type CalendarEvent } from "./generated/registries.js";
import { addDaysYMD, epochMsToYMD, isValidTz } from "./tz.js";

// Subscribed calendar sources on the server (docs/TASK_TIMES_AND_ICAL_SPEC.md
// §5.2, IC4 #253):
//   - Zod boundary validation (`https:` or `webcal:` rewritten to `https:`,
//     refusing all IP literals, `localhost`, private/internal hostnames)
//   - Safe fetch with redirect validation, 10 s timeout, 5 MB body cap
//   - AES-256-GCM encryption at rest via `backups/crypto.ts`
//   - 5-minute in-memory per-source cache (events are NEVER written to storage)
//   - Per-source error isolation so one broken feed never 500s the endpoint

export const MAX_CALENDAR_SOURCES = 10;
export const CALENDAR_MAX_WINDOW_DAYS = 45;
export const CALENDAR_FETCH_TIMEOUT_MS = 10_000;
export const CALENDAR_MAX_BODY_BYTES = 5 * 1024 * 1024;
export const CALENDAR_CACHE_TTL_MS = 5 * 60 * 1000;
const CALENDAR_MAX_REDIRECTS = 5;
const CALENDAR_CACHE_MAX_ENTRIES = 200;

export { CALENDAR_EVENT_FIELDS };

export interface CalendarSourcePublic {
  id: string;
  title: string;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarSourceRecord extends CalendarSourcePublic {
  urlCiphertext: string;
}

export interface CalendarSourceError {
  sourceId: string;
  calendarTitle: string;
  code: CalendarFetchErrorCode;
  message: string;
}

export interface CalendarEventsResponse {
  events: CalendarEvent[];
  errors: CalendarSourceError[];
}

export type CalendarFetchErrorCode =
  | "invalid_url"
  | "redirect_blocked"
  | "too_many_redirects"
  | "timeout"
  | "body_too_large"
  | "http_error"
  | "network_error"
  | "invalid_ical"
  | "decrypt_failed";

export class CalendarFetchError extends Error {
  readonly code: CalendarFetchErrorCode;
  readonly status?: number;
  constructor(code: CalendarFetchErrorCode, message: string, status?: number) {
    super(message);
    this.name = "CalendarFetchError";
    this.code = code;
    this.status = status;
  }
}

// ---- URL & SSRF validation ----

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "broadcasthost",
  "wpad",
]);

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".localdomain",
  ".corp",
  ".lan",
  ".home",
  ".intranet",
  ".private",
  ".arpa",
];

const HOSTNAME_CHARS_RE = /^[a-z0-9.-]+$/;

export type CalendarUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: string; message: string };

/**
 * Validates and normalizes a subscribed calendar URL:
 * - Only `https:` or `webcal:` (rewritten to `https:`)
 * - Refuses credentials, disallowed ports, ALL IPv4/IPv6 literals (public &
 *   private), `localhost`, single-label hosts, and private/internal suffixes.
 */
export function validateCalendarSourceUrl(raw: string): CalendarUrlResult {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, reason: "url_length", message: "Calendar address must be between 1 and 2048 characters." };
  }

  let normalizedInput = trimmed;
  if (/^webcal:\/\//i.test(trimmed)) {
    normalizedInput = "https://" + trimmed.slice("webcal://".length);
  } else if (!/^https:\/\//i.test(trimmed)) {
    return { ok: false, reason: "scheme_disallowed", message: "Calendar address must start with https:// or webcal://." };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalizedInput);
  } catch {
    return { ok: false, reason: "invalid_url", message: "Calendar address is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "scheme_disallowed", message: "Calendar address must use https:// or webcal://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials_disallowed", message: "Calendar address cannot contain a username or password." };
  }
  if (parsed.port) {
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || (port !== 443 && port < 1024) || port > 65535) {
      return { ok: false, reason: "port_disallowed", message: "Calendar address uses a disallowed port." };
    }
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) {
    return { ok: false, reason: "invalid_host", message: "Calendar address has an empty host." };
  }

  // Refuse ALL IPv6 literals (bracketed or raw)
  if (host.startsWith("[") || host.endsWith("]") || host.includes(":")) {
    return { ok: false, reason: "ip_literal_disallowed", message: "IP addresses are not allowed for calendar sources." };
  }

  if (!HOSTNAME_CHARS_RE.test(host) || host.includes("..")) {
    return { ok: false, reason: "invalid_host", message: "Calendar address host is invalid." };
  }

  // Refuse ALL IPv4 literals (dotted quad, shorthand 127.1, decimal integer, hex, octal)
  const labels = host.split(".");
  if (labels.every((label) => /^(?:0x[0-9a-f]+|\d+)$/i.test(label))) {
    return { ok: false, reason: "ip_literal_disallowed", message: "IP addresses are not allowed for calendar sources." };
  }

  if (BLOCKED_HOSTS.has(host)) {
    return { ok: false, reason: "private_host", message: "Local and private hosts are not allowed." };
  }
  for (const suffix of BLOCKED_SUFFIXES) {
    if (host.endsWith(suffix)) {
      return { ok: false, reason: "private_host", message: "Local and private hosts are not allowed." };
    }
  }
  if (!host.includes(".")) {
    return { ok: false, reason: "private_host", message: "Calendar address must use a public domain name." };
  }

  return { ok: true, url: parsed.toString() };
}

// ---- Zod schemas (exported for openapi.ts & routes.ts) ----

export const zCalendarSourceUrl = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .superRefine((val, ctx) => {
    const res = validateCalendarSourceUrl(val);
    if (!res.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.message });
    }
  })
  .transform((val) => {
    const res = validateCalendarSourceUrl(val);
    return res.ok ? res.url : val;
  });

const zHexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "expected #RRGGBB hex color");

export const zCreateCalendarSourceBody = z.object({
  url: zCalendarSourceUrl,
  title: z.string().trim().min(1).max(200).optional(),
  color: zHexColor.nullable().optional(),
}).strict();

export const zUpdateCalendarSourceBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  color: zHexColor.nullable().optional(),
}).strict().refine(
  (b) => b.title !== undefined || b.color !== undefined,
  "at least one field (title or color) is required",
);

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/i;

const zCalendarBound = z.string().trim().refine(
  (s) => YMD_RE.test(s) || (ISO_STAMP_RE.test(s) && Number.isFinite(Date.parse(s))),
  "expected YYYY-MM-DD or ISO-8601 timestamp with timezone",
);

export const zCalendarEventsQuery = z.object({
  from: zCalendarBound,
  to: zCalendarBound,
});

// ---- Window parsing & 45-day cap ----

export type WindowResult =
  | { ok: true; window: ExpandWindow }
  | { ok: false; reason: string; message: string };

function isValidCalendarYmd(ymd: string): boolean {
  if (!YMD_RE.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/**
 * Parses `from` and `to` query bounds (either `YYYY-MM-DD` or ISO-8601 with zone)
 * and enforces `from <= to` and a maximum span of 45 days.
 */
export function parseCalendarWindow(
  from: string,
  to: string,
  homeTimezone: string | null,
): WindowResult {
  const tz = homeTimezone && isValidTz(homeTimezone) ? homeTimezone : "UTC";
  const fromIsYmd = YMD_RE.test(from);
  const toIsYmd = YMD_RE.test(to);

  if (fromIsYmd && !isValidCalendarYmd(from)) {
    return { ok: false, reason: "invalid_date", message: "from is not a valid calendar date." };
  }
  if (toIsYmd && !isValidCalendarYmd(to)) {
    return { ok: false, reason: "invalid_date", message: "to is not a valid calendar date." };
  }

  let fromMs: number;
  let toMs: number;
  let fromYmd: string;
  let toYmdExclusive: string;

  if (fromIsYmd) {
    const [y, m, d] = from.split("-").map(Number);
    fromMs = wallClockToUtcMs(y!, m!, d!, 0, 0, 0, tz);
    fromYmd = from;
  } else {
    fromMs = Date.parse(from);
    if (!Number.isFinite(fromMs)) {
      return { ok: false, reason: "invalid_date", message: "from is not a valid timestamp." };
    }
    fromYmd = epochMsToYMD(fromMs, tz);
  }

  if (toIsYmd) {
    const nextDay = addDaysYMD(to, 1);
    const [y, m, d] = nextDay.split("-").map(Number);
    toMs = wallClockToUtcMs(y!, m!, d!, 0, 0, 0, tz);
    toYmdExclusive = nextDay;
  } else {
    toMs = Date.parse(to);
    if (!Number.isFinite(toMs)) {
      return { ok: false, reason: "invalid_date", message: "to is not a valid timestamp." };
    }
    // Include all-day events on the calendar day of `to` if `to` is past midnight.
    toYmdExclusive = addDaysYMD(epochMsToYMD(Math.max(fromMs, toMs - 1), tz), 1);
  }

  if (fromIsYmd && toIsYmd) {
    if (to < from) {
      return { ok: false, reason: "inverted_window", message: "to must not be before from." };
    }
    const [fy, fm, fd] = from.split("-").map(Number);
    const [ty, tm, td] = to.split("-").map(Number);
    const exactDays = Math.round((Date.UTC(ty!, tm! - 1, td!) - Date.UTC(fy!, fm! - 1, fd!)) / 86_400_000) + 1;
    if (exactDays > CALENDAR_MAX_WINDOW_DAYS) {
      return {
        ok: false,
        reason: "window_too_large",
        message: `Window cannot exceed ${CALENDAR_MAX_WINDOW_DAYS} days.`,
      };
    }
  } else {
    if (toMs <= fromMs) {
      return { ok: false, reason: "inverted_window", message: "to must be after from." };
    }
    if (toMs - fromMs > CALENDAR_MAX_WINDOW_DAYS * 86_400_000) {
      return {
        ok: false,
        reason: "window_too_large",
        message: `Window cannot exceed ${CALENDAR_MAX_WINDOW_DAYS} days.`,
      };
    }
  }

  return {
    ok: true,
    window: { fromMs, toMs, fromYmd, toYmdExclusive, fallbackTz: tz },
  };
}

// ---- Encryption at rest ----

function encryptionContext(userId: string, sourceId: string): string {
  return `calendar-source:${userId}:${sourceId}`;
}

function primarySecret(env: Pick<Env, "CALENDAR_SOURCE_KEY" | "SESSION_SIGNING_KEY">): string {
  return env.CALENDAR_SOURCE_KEY?.trim() || env.SESSION_SIGNING_KEY;
}

function decryptionSecrets(
  env: Pick<Env, "CALENDAR_SOURCE_KEY" | "CALENDAR_SOURCE_KEY_PREVIOUS" | "SESSION_SIGNING_KEY" | "SESSION_SIGNING_KEY_PREVIOUS">,
): string[] {
  const candidates = [
    env.CALENDAR_SOURCE_KEY?.trim(),
    env.CALENDAR_SOURCE_KEY_PREVIOUS?.trim(),
    env.SESSION_SIGNING_KEY?.trim(),
    env.SESSION_SIGNING_KEY_PREVIOUS?.trim(),
  ].filter((s): s is string => Boolean(s));
  return [...new Set(candidates)];
}

export async function encryptCalendarUrl(
  env: Pick<Env, "CALENDAR_SOURCE_KEY" | "SESSION_SIGNING_KEY">,
  userId: string,
  sourceId: string,
  normalizedUrl: string,
): Promise<string> {
  return encryptSecretText(primarySecret(env), normalizedUrl, encryptionContext(userId, sourceId));
}

export async function decryptCalendarUrl(
  env: Pick<Env, "CALENDAR_SOURCE_KEY" | "CALENDAR_SOURCE_KEY_PREVIOUS" | "SESSION_SIGNING_KEY" | "SESSION_SIGNING_KEY_PREVIOUS">,
  userId: string,
  sourceId: string,
  ciphertext: string,
): Promise<string> {
  const ctx = encryptionContext(userId, sourceId);
  for (const secret of decryptionSecrets(env)) {
    try {
      return await decryptSecretText(secret, ciphertext, ctx);
    } catch {
      // Try next key in rotation chain.
    }
  }
  throw new CalendarFetchError("decrypt_failed", "Could not decrypt the stored calendar address.");
}

// ---- Safe fetch with redirect validation, 10 s timeout, 5 MB body cap ----

export interface FetchIcsOptions {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  maxBodyBytes?: number;
}

async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  const contentLength = res.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      throw new CalendarFetchError("body_too_large", "Calendar file exceeds the 5 MB limit.");
    }
  }

  if (!res.body) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new CalendarFetchError("body_too_large", "Calendar file exceeds the 5 MB limit.");
    }
    return new TextDecoder().decode(buf);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new CalendarFetchError("body_too_large", "Calendar file exceeds the 5 MB limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Fetches and parses an `.ics` calendar URL with SSRF redirect validation,
 * a 10-second timeout, and a 5 MB streaming body cap.
 */
export async function fetchAndParseIcs(
  url: string,
  opts: FetchIcsOptions = {},
): Promise<ParsedIcsCalendar> {
  const fetcher = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? CALENDAR_FETCH_TIMEOUT_MS;
  const maxBodyBytes = opts.maxBodyBytes ?? CALENDAR_MAX_BODY_BYTES;

  const initial = validateCalendarSourceUrl(url);
  if (!initial.ok) {
    throw new CalendarFetchError("invalid_url", initial.message);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let currentUrl = initial.url;
  try {
    for (let hop = 0; hop <= CALENDAR_MAX_REDIRECTS; hop++) {
      let res: Response;
      try {
        res = await fetcher(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            Accept: "text/calendar, text/plain;q=0.9, */*;q=0.1",
            "User-Agent": "Septena/1.0 (+https://septena.app)",
          },
        });
      } catch {
        if (controller.signal.aborted) {
          throw new CalendarFetchError("timeout", "The calendar server took too long to respond.");
        }
        throw new CalendarFetchError("network_error", "Could not reach the calendar server.");
      }

      if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308) {
        const location = res.headers.get("location");
        try { await res.body?.cancel(); } catch { /* ignore */ }
        if (!location) {
          throw new CalendarFetchError("http_error", `Calendar server returned redirect (${res.status}) without Location.`, res.status);
        }
        if (hop === CALENDAR_MAX_REDIRECTS) {
          throw new CalendarFetchError("too_many_redirects", "Calendar address redirected too many times.");
        }
        let resolved: string;
        try {
          resolved = new URL(location, currentUrl).toString();
        } catch {
          throw new CalendarFetchError("redirect_blocked", "Calendar server returned an invalid redirect.");
        }
        const checked = validateCalendarSourceUrl(resolved);
        if (!checked.ok) {
          throw new CalendarFetchError("redirect_blocked", "Calendar redirect target is not allowed.");
        }
        currentUrl = checked.url;
        continue;
      }

      if (!res.ok) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new CalendarFetchError("http_error", `Calendar server responded with HTTP ${res.status}.`, res.status);
      }

      let text: string;
      try {
        text = await readBodyCapped(res, maxBodyBytes);
      } catch (err) {
        if (err instanceof CalendarFetchError) throw err;
        if (controller.signal.aborted) {
          throw new CalendarFetchError("timeout", "The calendar server took too long to respond.");
        }
        throw new CalendarFetchError("network_error", "Could not read the calendar response.");
      }

      try {
        return parseIcs(text);
      } catch {
        throw new CalendarFetchError("invalid_ical", "The address did not return a valid iCalendar (.ics) file.");
      }
    }

    throw new CalendarFetchError("too_many_redirects", "Calendar address redirected too many times.");
  } finally {
    clearTimeout(timer);
  }
}

// ---- 5-minute in-memory per-source cache ----

interface CachedCalendar {
  calendar: ParsedIcsCalendar;
  fetchedAt: number;
}

const sourceCache = new Map<string, CachedCalendar>();

function cacheKey(userId: string, sourceId: string): string {
  return `${userId}:${sourceId}`;
}

export function getCachedCalendar(
  userId: string,
  sourceId: string,
  nowMs: number = Date.now(),
  ttlMs: number = CALENDAR_CACHE_TTL_MS,
): ParsedIcsCalendar | null {
  const key = cacheKey(userId, sourceId);
  const entry = sourceCache.get(key);
  if (!entry) return null;
  if (nowMs - entry.fetchedAt >= ttlMs) {
    sourceCache.delete(key);
    return null;
  }
  return entry.calendar;
}

export function setCachedCalendar(
  userId: string,
  sourceId: string,
  calendar: ParsedIcsCalendar,
  nowMs: number = Date.now(),
): void {
  const key = cacheKey(userId, sourceId);
  if (!sourceCache.has(key) && sourceCache.size >= CALENDAR_CACHE_MAX_ENTRIES) {
    // Evict oldest entry (Map preserves insertion order)
    const oldest = sourceCache.keys().next().value;
    if (oldest !== undefined) sourceCache.delete(oldest);
  }
  sourceCache.delete(key);
  sourceCache.set(key, { calendar, fetchedAt: nowMs });
}

export function evictCalendarCache(userId: string, sourceId: string): void {
  sourceCache.delete(cacheKey(userId, sourceId));
}

export function clearCalendarCache(): void {
  sourceCache.clear();
}

// ---- Fallback title helper ----

export function fallbackCalendarTitle(normalizedUrl: string): string {
  try {
    const host = new URL(normalizedUrl).hostname.replace(/^www\./, "");
    return host.slice(0, 200) || "Calendar";
  } catch {
    return "Calendar";
  }
}

// ---- Aggregate events across a user's sources ----

function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  const aKey = a.allDay ? `${a.start}T00:00:00Z` : a.start;
  const bKey = b.allDay ? `${b.start}T00:00:00Z` : b.start;
  if (aKey !== bKey) return aKey < bKey ? -1 : 1;
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  if (a.end !== b.end) return a.end < b.end ? -1 : 1;
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface FetchUserEventsOptions extends FetchIcsOptions {
  now?: () => number;
  ttlMs?: number;
}

/**
 * Fetches and expands events for all non-hidden calendar sources of a user.
 * Never throws on individual source failures — reports them per source in `errors`.
 */
export async function fetchEventsForUserSources(
  env: Pick<Env, "CALENDAR_SOURCE_KEY" | "CALENDAR_SOURCE_KEY_PREVIOUS" | "SESSION_SIGNING_KEY" | "SESSION_SIGNING_KEY_PREVIOUS">,
  userId: string,
  sources: CalendarSourceRecord[],
  hiddenTitles: string[],
  window: ExpandWindow,
  opts: FetchUserEventsOptions = {},
): Promise<CalendarEventsResponse> {
  const hidden = new Set(hiddenTitles);
  const nowFn = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? CALENDAR_CACHE_TTL_MS;

  const visibleSources = sources.filter((s) => !hidden.has(s.title));
  const results = await Promise.all(
    visibleSources.map(async (source): Promise<{ events: CalendarEvent[]; error: CalendarSourceError | null }> => {
      try {
        const nowMs = nowFn();
        let parsed = getCachedCalendar(userId, source.id, nowMs, ttlMs);
        if (!parsed) {
          const url = await decryptCalendarUrl(env, userId, source.id, source.urlCiphertext);
          parsed = await fetchAndParseIcs(url, opts);
          setCachedCalendar(userId, source.id, parsed, nowFn());
        }
        const events = expandCalendarEvents(parsed, source.id, source.title, source.color, window);
        return { events, error: null };
      } catch (err) {
        const code: CalendarFetchErrorCode = err instanceof CalendarFetchError ? err.code : "network_error";
        const message = err instanceof CalendarFetchError
          ? err.message
          : "Could not load events from this calendar.";
        return {
          events: [],
          error: {
            sourceId: source.id,
            calendarTitle: source.title,
            code,
            message,
          },
        };
      }
    }),
  );

  const events: CalendarEvent[] = [];
  const errors: CalendarSourceError[] = [];
  for (const r of results) {
    for (const ev of r.events) events.push(ev);
    if (r.error) errors.push(r.error);
  }
  events.sort(compareEvents);
  return { events, errors };
}
