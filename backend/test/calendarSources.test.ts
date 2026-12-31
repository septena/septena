import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, ensureSession, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const { api } = await import("../src/api/routes.ts");
const { signAccessToken } = await import("../src/api/session.ts");
const { issueMcpTokens, MCP_GRANT_SCOPE } = await import("../src/shadow/tokens.ts");
const { encryptSecretText, decryptSecretText } = await import("../src/backups/crypto.ts");
const { parseIcs, expandCalendarEvents } = await import("../src/calendarIcs.ts");
const {
  CALENDAR_CACHE_TTL_MS,
  CALENDAR_EVENT_FIELDS,
  CalendarFetchError,
  MAX_CALENDAR_SOURCES,
  clearCalendarCache,
  decryptCalendarUrl,
  encryptCalendarUrl,
  fetchAndParseIcs,
  fetchEventsForUserSources,
  parseCalendarWindow,
  validateCalendarSourceUrl,
  zCreateCalendarSourceBody,
} = await import("../src/calendarSources.ts");

const TEST_SIGNING_KEY = Buffer.alloc(32, 7).toString("base64");
const TEST_CAL_KEY = Buffer.alloc(32, 19).toString("base64");
const TEST_CAL_KEY_OLD = Buffer.alloc(32, 11).toString("base64");
const EXEC_CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function makeKv() {
  const map = new Map<string, string>();
  return {
    map,
    async get(key: string) { return map.get(key) ?? null; },
    async put(key: string, value: string) { map.set(key, value); },
    async delete(key: string) { map.delete(key); },
  };
}

async function makeRouteHarness() {
  const tokens = makeKv();
  const clients = makeKv();
  const stores = new Map<string, Awaited<ReturnType<typeof createTestTaskStore>>>();

  async function ensureStore(userId: string) {
    let entry = stores.get(userId);
    if (!entry) {
      entry = await createTestTaskStore();
      stores.set(userId, entry);
    }
    return entry;
  }

  const env = {
    API_PUBLIC_URL: "https://api.septena.app",
    APPLE_AUDIENCES: "com.septena.tasks",
    ENTITLEMENT_ENFORCE: "false",
    APPLE_IAP_BUNDLE_IDS: "com.septena.tasks",
    APPLE_IAP_ENVIRONMENTS: "Production,Sandbox",
    SESSION_SIGNING_KEY: TEST_SIGNING_KEY,
    CALENDAR_SOURCE_KEY: TEST_CAL_KEY,
    STATE: makeKv(),
    TOKENS: tokens,
    CLIENTS: clients,
    TASK_STORE: {
      idFromName(name: string) { return name; },
      get(id: string) {
        return new Proxy({}, {
          get(_target, prop: string) {
            return async (...args: unknown[]) => {
              const entry = await ensureStore(id);
              const fn = (entry.store as unknown as Record<string, (...a: unknown[]) => unknown>)[prop];
              if (typeof fn !== "function") throw new Error(`TaskStore.${prop} is not a function`);
              return fn.apply(entry.store, args);
            };
          },
        });
      },
    },
  };

  async function authHeaderFor(userId: string): Promise<string> {
    const entry = await ensureStore(userId);
    const sid = `sid_${userId}`;
    ensureSession(entry.store, sid);
    const tok = await signAccessToken(env as never, userId, sid);
    return `Bearer ${tok}`;
  }

  async function req(method: string, path: string, opts: { auth?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = {};
    if (opts.auth) headers.Authorization = opts.auth;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const request = new Request(`https://api.septena.app${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    return api.fetch(request, env as never, EXEC_CTX);
  }

  return { env, tokens, ensureStore, authHeaderFor, req };
}

// ---- Realistic ICS fixtures ----

const GOOGLE_FIXTURE_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "CALSCALE:GREGORIAN",
  "X-WR-CALNAME:Work Calendar",
  "X-WR-TIMEZONE:America/New_York",
  // Weekly standup Mon & Wed 09:00 America/New_York across March 2026 DST (Mar 8)
  "BEGIN:VEVENT",
  "UID:standup-weekly@google.com",
  "DTSTART;TZID=America/New_York:20260302T090000",
  "DTEND;TZID=America/New_York:20260302T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260318T235959Z",
  // Exclude Wed Mar 4
  "EXDATE;TZID=America/New_York:20260304T090000",
  "SUMMARY:Team Standup",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "SUMMARY:Alarm should not overwrite event summary",
  "DURATION:PT15M",
  "TRIGGER:-PT10M",
  "END:VALARM",
  "END:VEVENT",
  // RECURRENCE-ID override: Mon Mar 9 moved to 10:30 and renamed
  "BEGIN:VEVENT",
  "UID:standup-weekly@google.com",
  "RECURRENCE-ID;TZID=America/New_York:20260309T090000",
  "DTSTART;TZID=America/New_York:20260309T103000",
  "DTEND;TZID=America/New_York:20260309T111500",
  "SUMMARY:Standup (moved)",
  "END:VEVENT",
  // RECURRENCE-ID override cancelling Wed Mar 11
  "BEGIN:VEVENT",
  "UID:standup-weekly@google.com",
  "RECURRENCE-ID;TZID=America/New_York:20260311T090000",
  "DTSTART;TZID=America/New_York:20260311T090000",
  "DTEND;TZID=America/New_York:20260311T093000",
  "STATUS:CANCELLED",
  "SUMMARY:Team Standup",
  "END:VEVENT",
  // All-day event (single day)
  "BEGIN:VEVENT",
  "UID:allday-offsite@google.com",
  "DTSTART;VALUE=DATE:20260310",
  "DTEND;VALUE=DATE:20260311",
  "SUMMARY:Company Offsite\\, Day 1",
  "END:VEVENT",
  // Multi-day all-day event
  "BEGIN:VEVENT",
  "UID:conf-multiday@google.com",
  "DTSTART;VALUE=DATE:20260314",
  "DTEND;VALUE=DATE:20260316",
  "SUMMARY:Spring Summit",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n") + "\r\n";

const ICLOUD_FIXTURE_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Apple Inc.//iCloud Calendar//EN",
  "X-WR-CALNAME:Personal",
  "X-APPLE-CALENDAR-COLOR:#1BADF8FF",
  "BEGIN:VEVENT",
  "UID:dentist-icloud@icloud.com",
  "DTSTART;TZID=Europe/Berlin:20260310T140000",
  "DURATION:PT1H",
  "SUMMARY:Dentist visit with Dr. ",
  " Meyer\\; bring insurance card",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n") + "\r\n";

const OUTLOOK_WINDOWS_TZ_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "X-WR-CALNAME:Outlook",
  "BEGIN:VEVENT",
  "UID:outlook-1@outlook.com",
  'DTSTART;TZID="Eastern Standard Time":20260309T130000',
  "DURATION:PT45M",
  "SUMMARY:Quarterly Review",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:monthly-last-weekday@outlook.com",
  "DTSTART;VALUE=DATE:20260130",
  "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=4",
  "SUMMARY:Month-End Close",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n") + "\r\n";

// ---- Tests ----

describe("Calendar source URL & SSRF validation (#253)", () => {
  it("accepts https and rewrites webcal to https", () => {
    const g = validateCalendarSourceUrl("https://calendar.google.com/calendar/ical/user%40example.com/private-abc/basic.ics");
    assert.equal(g.ok, true);
    if (g.ok) assert.ok(g.url.startsWith("https://calendar.google.com/"));

    const ic = validateCalendarSourceUrl("  webcal://p01-caldav.icloud.com/published/2/secret-token  ");
    assert.equal(ic.ok, true);
    if (ic.ok) assert.equal(ic.url, "https://p01-caldav.icloud.com/published/2/secret-token");

    const parsed = zCreateCalendarSourceBody.safeParse({ url: "WEBCAL://p02-caldav.icloud.com/published/2/xyz" });
    assert.equal(parsed.success, true);
    if (parsed.success) assert.equal(parsed.data.url, "https://p02-caldav.icloud.com/published/2/xyz");
  });

  it("refuses non-https/webcal schemes, credentials, disallowed ports, IP literals, localhost and private hosts", () => {
    const badUrls = [
      "http://calendar.google.com/basic.ics",
      "ftp://calendar.google.com/basic.ics",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:pass@calendar.google.com/basic.ics",
      "https://calendar.google.com:22/basic.ics",
      "https://calendar.google.com:80/basic.ics",
      // All IPv4 literals (private & public & obfuscated)
      "https://127.0.0.1/cal.ics",
      "https://10.0.0.1/cal.ics",
      "https://172.16.0.5/cal.ics",
      "https://192.168.1.10/cal.ics",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/cal.ics",
      "https://1.1.1.1/cal.ics",
      "https://8.8.8.8/cal.ics",
      "https://127.1/cal.ics",
      "https://2130706433/cal.ics",
      "https://0x7f000001/cal.ics",
      "https://0177.0.0.1/cal.ics",
      // All IPv6 literals
      "https://[::1]/cal.ics",
      "https://[::ffff:127.0.0.1]/cal.ics",
      "https://[fe80::1]/cal.ics",
      "https://[fc00::1]/cal.ics",
      "https://[2606:4700::1]/cal.ics",
      // Localhost & private/internal hostnames
      "https://localhost/cal.ics",
      "webcal://localhost/cal.ics",
      "https://foo.localhost/cal.ics",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://printer.local/cal.ics",
      "https://db.internal/cal.ics",
      "https://nas.lan/cal.ics",
      "https://intranet/cal.ics",
    ];
    for (const u of badUrls) {
      const r = validateCalendarSourceUrl(u);
      assert.equal(r.ok, false, `expected ${u} to be rejected`);
      const zRes = zCreateCalendarSourceBody.safeParse({ url: u });
      assert.equal(zRes.success, false, `expected Zod to reject ${u}`);
    }
  });

  it("blocks SSRF redirects to private/IP/http targets and enforces timeout and 5 MB body cap", async () => {
    // Redirect to metadata IP -> blocked
    await assert.rejects(
      () =>
        fetchAndParseIcs("https://calendar.example.com/start.ics", {
          fetcher: async () => new Response(null, { status: 302, headers: { Location: "https://169.254.169.254/latest" } }),
        }),
      (err: unknown) => err instanceof CalendarFetchError && err.code === "redirect_blocked",
    );

    // Redirect to http -> blocked
    await assert.rejects(
      () =>
        fetchAndParseIcs("https://calendar.example.com/start.ics", {
          fetcher: async () => new Response(null, { status: 301, headers: { Location: "http://calendar.example.com/insecure.ics" } }),
        }),
      (err: unknown) => err instanceof CalendarFetchError && err.code === "redirect_blocked",
    );

    // Safe https redirect -> followed
    let calls = 0;
    const redirected = await fetchAndParseIcs("https://calendar.example.com/start.ics", {
      fetcher: async (input) => {
        calls++;
        if (String(input).endsWith("/start.ics")) {
          return new Response(null, { status: 302, headers: { Location: "https://calendar.example.com/final.ics" } });
        }
        return new Response(ICLOUD_FIXTURE_ICS, { status: 200 });
      },
    });
    assert.equal(calls, 2);
    assert.equal(redirected.calName, "Personal");

    // Content-Length > cap -> rejected before reading
    await assert.rejects(
      () =>
        fetchAndParseIcs("https://calendar.example.com/huge.ics", {
          maxBodyBytes: 1024,
          fetcher: async () => new Response("x", { status: 200, headers: { "Content-Length": "2048" } }),
        }),
      (err: unknown) => err instanceof CalendarFetchError && err.code === "body_too_large",
    );

    // Streaming body > cap without Content-Length -> rejected
    await assert.rejects(
      () =>
        fetchAndParseIcs("https://calendar.example.com/stream.ics", {
          maxBodyBytes: 100,
          fetcher: async () =>
            new Response(
              new ReadableStream({
                start(ctrl) {
                  ctrl.enqueue(new Uint8Array(60));
                  ctrl.enqueue(new Uint8Array(60));
                  ctrl.close();
                },
              }),
              { status: 200 },
            ),
        }),
      (err: unknown) => err instanceof CalendarFetchError && err.code === "body_too_large",
    );

    // Timeout -> rejected with code "timeout"
    await assert.rejects(
      () =>
        fetchAndParseIcs("https://calendar.example.com/slow.ics", {
          timeoutMs: 30,
          fetcher: (_input, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
            }),
        }),
      (err: unknown) => err instanceof CalendarFetchError && err.code === "timeout",
    );
  });
});

describe("Encryption at rest for calendar source URLs (#253)", () => {
  it("encrypts with fresh random salt/IV, validates AAD/context, and supports key rotation", async () => {
    const url = "https://calendar.google.com/calendar/ical/me/private-secret/basic.ics";
    const c1 = await encryptSecretText(TEST_CAL_KEY, url, "calendar-source:u1:src1");
    const c2 = await encryptSecretText(TEST_CAL_KEY, url, "calendar-source:u1:src1");
    assert.ok(c1.startsWith("sgcm1:"));
    assert.notEqual(c1, c2, "fresh salt + IV must produce distinct ciphertexts");
    assert.ok(!c1.includes("private-secret"));

    assert.equal(await decryptSecretText(TEST_CAL_KEY, c1, "calendar-source:u1:src1"), url);
    // Wrong context (cross-row swap) fails
    await assert.rejects(() => decryptSecretText(TEST_CAL_KEY, c1, "calendar-source:u2:src1"));
    // Wrong key fails
    await assert.rejects(() => decryptSecretText(TEST_CAL_KEY_OLD, c1, "calendar-source:u1:src1"));
    // Tampered ciphertext fails
    const tampered = c1.slice(0, -4) + (c1.endsWith("AAAA") ? "BBBB" : "AAAA");
    await assert.rejects(() => decryptSecretText(TEST_CAL_KEY, tampered, "calendar-source:u1:src1"));

    // Key rotation: encrypted under old key, decrypted when old key is in CALENDAR_SOURCE_KEY_PREVIOUS
    const envOld = { CALENDAR_SOURCE_KEY: TEST_CAL_KEY_OLD, SESSION_SIGNING_KEY: TEST_SIGNING_KEY };
    const envRotated = {
      CALENDAR_SOURCE_KEY: TEST_CAL_KEY,
      CALENDAR_SOURCE_KEY_PREVIOUS: TEST_CAL_KEY_OLD,
      SESSION_SIGNING_KEY: TEST_SIGNING_KEY,
    };
    const ctOld = await encryptCalendarUrl(envOld, "u_rot", "calsrc_1", url);
    assert.equal(await decryptCalendarUrl(envRotated, "u_rot", "calsrc_1", ctOld), url);

    // Fallback to SESSION_SIGNING_KEY when CALENDAR_SOURCE_KEY is unset
    const envFallback = { SESSION_SIGNING_KEY: TEST_SIGNING_KEY };
    const ctFb = await encryptCalendarUrl(envFallback, "u_fb", "calsrc_2", url);
    assert.equal(await decryptCalendarUrl(envFallback, "u_fb", "calsrc_2", ctFb), url);
  });
});

describe("ICS parsing, RRULE/EXDATE/RECURRENCE-ID expansion, TZID → UTC (#253)", () => {
  it("expands a weekly rule across DST, honors EXDATE and RECURRENCE-ID overrides/cancellations, and parses all-day events", () => {
    const parsed = parseIcs(GOOGLE_FIXTURE_ICS);
    assert.equal(parsed.calName, "Work Calendar");
    assert.equal(parsed.calTimeZone, "America/New_York");

    const win = parseCalendarWindow("2026-03-01", "2026-03-20", "UTC");
    assert.equal(win.ok, true);
    if (!win.ok) return;

    const events = expandCalendarEvents(parsed, "src_g", "Work Calendar", "#007AFF", win.window);

    // Expected standup occurrences from Mar 2..18 (Mon/Wed):
    // - Mon Mar 2 (EST -05:00): 09:00 -> 14:00Z .. 14:30Z
    // - Wed Mar 4: EXDATE -> omitted!
    // - Mon Mar 9 (EDT -04:00): RECURRENCE-ID override -> "Standup (moved)" 10:30 -> 14:30Z .. 15:15Z
    // - Wed Mar 11: RECURRENCE-ID STATUS:CANCELLED -> omitted!
    // - Mon Mar 16 (EDT -04:00): 09:00 -> 13:00Z .. 13:30Z
    // - Wed Mar 18 (EDT -04:00): 09:00 -> 13:00Z .. 13:30Z
    const standups = events
      .filter((e) => e.id.includes("standup-weekly@google.com"))
      .sort((a, b) => a.start.localeCompare(b.start));

    assert.equal(standups.length, 4);
    assert.deepEqual(
      standups.map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay })),
      [
        { title: "Team Standup", start: "2026-03-02T14:00:00Z", end: "2026-03-02T14:30:00Z", allDay: false },
        { title: "Standup (moved)", start: "2026-03-09T14:30:00Z", end: "2026-03-09T15:15:00Z", allDay: false },
        { title: "Team Standup", start: "2026-03-16T13:00:00Z", end: "2026-03-16T13:30:00Z", allDay: false },
        { title: "Team Standup", start: "2026-03-18T13:00:00Z", end: "2026-03-18T13:30:00Z", allDay: false },
      ],
    );

    // All-day events (escaped comma unescaped, exclusive end dates)
    const allDays = events.filter((e) => e.allDay).sort((a, b) => a.start.localeCompare(b.start));
    assert.equal(allDays.length, 2);
    assert.deepEqual(
      allDays.map((e) => ({ title: e.title, start: e.start, end: e.end, calendarTitle: e.calendarTitle, color: e.color })),
      [
        { title: "Company Offsite, Day 1", start: "2026-03-10", end: "2026-03-11", calendarTitle: "Work Calendar", color: "#007AFF" },
        { title: "Spring Summit", start: "2026-03-14", end: "2026-03-16", calendarTitle: "Work Calendar", color: "#007AFF" },
      ],
    );

    // Every event matches the canonical registry wire shape fields exactly
    for (const ev of events) {
      assert.deepEqual(Object.keys(ev).sort(), [...CALENDAR_EVENT_FIELDS].sort());
    }
  });

  it("handles iCloud folded lines + color, Windows TZIDs, DURATION, and monthly BYSETPOS=-1", () => {
    const ic = parseIcs(ICLOUD_FIXTURE_ICS);
    assert.equal(ic.calName, "Personal");
    assert.equal(ic.calColor, "#1BADF8");
    const w1 = parseCalendarWindow("2026-03-10", "2026-03-10", "Europe/Berlin");
    assert.equal(w1.ok, true);
    if (!w1.ok) return;
    const icEvents = expandCalendarEvents(ic, "src_ic", "Personal", null, w1.window);
    assert.equal(icEvents.length, 1);
    assert.equal(icEvents[0]!.title, "Dentist visit with Dr. Meyer; bring insurance card");
    // Europe/Berlin on 2026-03-10 is CET (+01:00): 14:00 -> 13:00Z, 1h -> 14:00Z
    assert.equal(icEvents[0]!.start, "2026-03-10T13:00:00Z");
    assert.equal(icEvents[0]!.end, "2026-03-10T14:00:00Z");
    assert.equal(icEvents[0]!.color, "#1BADF8");

    const ol = parseIcs(OUTLOOK_WINDOWS_TZ_ICS);
    const w2 = parseCalendarWindow("2026-03-01", "2026-04-05", "UTC");
    assert.equal(w2.ok, true);
    if (!w2.ok) return;
    const olEvents = expandCalendarEvents(ol, "src_ol", "Outlook", null, w2.window);
    const qReview = olEvents.find((e) => e.title === "Quarterly Review");
    assert.ok(qReview);
    // Mar 9 2026 is EDT (-04:00): 13:00 EDT = 17:00Z, duration 45m = 17:45Z
    assert.equal(qReview.start, "2026-03-09T17:00:00Z");
    assert.equal(qReview.end, "2026-03-09T17:45:00Z");

    const close = olEvents.find((e) => e.title === "Month-End Close");
    assert.ok(close);
    assert.equal(close.allDay, true);
    assert.equal(close.start, "2026-03-31");
    assert.equal(close.end, "2026-04-01");
  });
});

describe("Per-source in-memory cache expiration (#253)", () => {
  beforeEach(() => clearCalendarCache());

  it("caches per source for 5 minutes across windows and refetches after expiry", async () => {
    const env = { CALENDAR_SOURCE_KEY: TEST_CAL_KEY, SESSION_SIGNING_KEY: TEST_SIGNING_KEY };
    const url = "https://calendar.google.com/calendar/ical/me/private/basic.ics";
    const ct = await encryptCalendarUrl(env, "u_cache", "calsrc_c1", url);
    const source = {
      id: "calsrc_c1",
      title: "Work Calendar",
      urlCiphertext: ct,
      color: null,
      createdAt: "2026-03-01T00:00:00Z",
      updatedAt: "2026-03-01T00:00:00Z",
    };

    let nowMs = 1_700_000_000_000;
    let fetches = 0;
    const fetcher = (async () => {
      fetches++;
      return new Response(GOOGLE_FIXTURE_ICS, { status: 200 });
    }) as typeof fetch;

    const w1 = parseCalendarWindow("2026-03-01", "2026-03-05", "UTC");
    const w2 = parseCalendarWindow("2026-03-08", "2026-03-12", "UTC");
    assert.ok(w1.ok && w2.ok);

    // First fetch populates cache
    const r1 = await fetchEventsForUserSources(env, "u_cache", [source], [], w1.window, {
      fetcher,
      now: () => nowMs,
    });
    assert.equal(fetches, 1);
    assert.equal(r1.errors.length, 0);
    assert.equal(r1.events.length, 1);

    // 4 minutes later, different window -> cache HIT (still 1 fetch!)
    nowMs += CALENDAR_CACHE_TTL_MS - 60_000;
    const r2 = await fetchEventsForUserSources(env, "u_cache", [source], [], w2.window, {
      fetcher,
      now: () => nowMs,
    });
    assert.equal(fetches, 1);
    assert.ok(r2.events.some((e) => e.title === "Standup (moved)"));

    // Advance past 5 minutes -> cache EXPIRED -> refetches
    nowMs += 60_001;
    const r3 = await fetchEventsForUserSources(env, "u_cache", [source], [], w2.window, {
      fetcher,
      now: () => nowMs,
    });
    assert.equal(fetches, 2);
    assert.equal(r3.errors.length, 0);
  });
});

describe("Calendar sources & events HTTP routes (/v1/calendar/*, #253)", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => clearCalendarCache());
  afterEach(() => {
    globalThis.fetch = realFetch;
    clearCalendarCache();
  });

  it("requires app authentication and rejects unauthenticated & MCP tokens", async () => {
    const h = await makeRouteHarness();

    for (const [method, path] of [
      ["GET", "/calendar/sources"],
      ["POST", "/calendar/sources"],
      ["PATCH", "/calendar/sources/calsrc_1"],
      ["DELETE", "/calendar/sources/calsrc_1"],
      ["GET", "/calendar/events?from=2026-03-01&to=2026-03-10"],
    ] as const) {
      const res = await h.req(method, path);
      assert.equal(res.status, 401, `${method} ${path} must require auth`);
    }

    // MCP OAuth token is NOT app auth -> rejected with 401
    const grant = await issueMcpTokens(h.env as never, {
      userId: "u_mcp_only",
      clientId: "client_1",
      clientName: "Claude",
      scope: MCP_GRANT_SCOPE,
    });
    const mcpRes = await h.req("GET", "/calendar/sources", { auth: `Bearer ${grant.access_token}` });
    assert.equal(mcpRes.status, 401);
  });

  it("supports iCloud + Google sources CRUD, encrypts URLs, hides calendarHiddenTitles, isolates per-source errors, and deletes cleanly", async () => {
    const h = await makeRouteHarness();
    const userId = "u_cal_user";
    const auth = await h.authHeaderFor(userId);

    const googleUrl = "https://calendar.google.com/calendar/ical/user/private-xyz/basic.ics";
    const icloudWebcal = "webcal://p01-caldav.icloud.com/published/2/secret-abc";
    const icloudHttps = "https://p01-caldav.icloud.com/published/2/secret-abc";
    let failIcloud = false;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      fetchedUrls.push(u);
      if (u === googleUrl) return new Response(GOOGLE_FIXTURE_ICS, { status: 200 });
      if (u === icloudHttps) {
        if (failIcloud) return new Response("Upstream error", { status: 503 });
        return new Response(ICLOUD_FIXTURE_ICS, { status: 200 });
      }
      if (u.includes("/broken.ics")) return new Response("not a calendar", { status: 200 });
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    // 1. Add Google source
    const addG = await h.req("POST", "/calendar/sources", { auth, body: { url: googleUrl } });
    assert.equal(addG.status, 201);
    const gBody = (await addG.json()) as Record<string, unknown>;
    assert.equal(gBody.title, "Work Calendar");
    assert.equal("url" in gBody, false, "response must never expose URL");
    assert.equal("urlCiphertext" in gBody, false);

    // 2. Add iCloud webcal:// source (rewritten to https://, picks up X-WR-CALNAME + X-APPLE-CALENDAR-COLOR)
    const addI = await h.req("POST", "/calendar/sources", { auth, body: { url: icloudWebcal } });
    assert.equal(addI.status, 201);
    const iBody = (await addI.json()) as Record<string, unknown>;
    assert.equal(iBody.title, "Personal");
    assert.equal(iBody.color, "#1BADF8");

    // 3. Duplicate URL rejected with 409
    const dup = await h.req("POST", "/calendar/sources", { auth, body: { url: icloudHttps } });
    assert.equal(dup.status, 409);

    // 4. Non-ICS feed rejected with 422
    const badFeed = await h.req("POST", "/calendar/sources", {
      auth,
      body: { url: "https://calendar.example.com/broken.ics" },
    });
    assert.equal(badFeed.status, 422);

    // 5. Private URL rejected at Zod boundary with 400
    const ssrf = await h.req("POST", "/calendar/sources", {
      auth,
      body: { url: "https://127.0.0.1/private.ics" },
    });
    assert.equal(ssrf.status, 400);

    // 6. Inspect SQLite directly: URL is encrypted at rest, never plaintext, and NO events table exists!
    const { db, store } = await h.ensureStore(userId);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    assert.ok(tables.some((t) => t.name === "calendar_sources"));
    assert.equal(tables.some((t) => t.name.includes("calendar_event")), false, "events must never be stored");
    const rawRows = db.prepare("SELECT id, title, urlCiphertext FROM calendar_sources").all() as Array<{
      id: string; title: string; urlCiphertext: string;
    }>;
    assert.equal(rawRows.length, 2);
    for (const row of rawRows) {
      assert.ok(row.urlCiphertext.startsWith("sgcm1:"));
      assert.equal(row.urlCiphertext.includes("private-xyz"), false);
      assert.equal(row.urlCiphertext.includes("secret-abc"), false);
    }

    // 7. GET /calendar/sources lists both sources without URLs
    const listRes = await h.req("GET", "/calendar/sources", { auth });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { sources: Array<Record<string, unknown>> };
    assert.equal(listBody.sources.length, 2);
    assert.ok(listBody.sources.every((s) => !("url" in s) && !("urlCiphertext" in s)));

    // 8. GET /calendar/events returns merged events from both Google & iCloud
    const evRes = await h.req("GET", "/calendar/events?from=2026-03-08&to=2026-03-12", { auth });
    assert.equal(evRes.status, 200);
    const evBody = (await evRes.json()) as { events: Array<{ title: string; calendarTitle: string }>; errors: unknown[] };
    assert.equal(evBody.errors.length, 0);
    assert.ok(evBody.events.some((e) => e.title === "Standup (moved)" && e.calendarTitle === "Work Calendar"));
    assert.ok(evBody.events.some((e) => e.title === "Company Offsite, Day 1" && e.calendarTitle === "Work Calendar"));
    assert.ok(evBody.events.some((e) => e.title.startsWith("Dentist visit") && e.calendarTitle === "Personal"));

    // 9. Window > 45 days rejected with 400
    const tooWide = await h.req("GET", "/calendar/events?from=2026-03-01&to=2026-05-01", { auth });
    assert.equal(tooWide.status, 400);

    // 10. Synced `calendarHiddenTitles` hides matching calendar (and skips fetching it)
    store.push(
      [{
        clientOpId: "hide_cal_op_1",
        op: "upsert",
        entity: "setting",
        id: "calendarHiddenTitles",
        fields: { value: ["Personal"] },
      }],
      "app:test",
    );
    clearCalendarCache();
    fetchedUrls.length = 0;
    const hiddenRes = await h.req("GET", "/calendar/events?from=2026-03-08&to=2026-03-12", { auth });
    assert.equal(hiddenRes.status, 200);
    const hiddenBody = (await hiddenRes.json()) as { events: Array<{ calendarTitle: string }>; errors: unknown[] };
    assert.equal(hiddenBody.events.some((e) => e.calendarTitle === "Personal"), false);
    assert.ok(hiddenBody.events.some((e) => e.calendarTitle === "Work Calendar"));
    assert.equal(fetchedUrls.includes(icloudHttps), false, "hidden calendar should not even be fetched");

    // Unhide and test per-source error isolation (iCloud fails 503 -> returns 200 with Google events + iCloud error)
    store.push(
      [{
        clientOpId: "unhide_cal_op_2",
        op: "upsert",
        entity: "setting",
        id: "calendarHiddenTitles",
        fields: { value: [] },
      }],
      "app:test",
    );
    clearCalendarCache();
    failIcloud = true;
    const partialRes = await h.req("GET", "/calendar/events?from=2026-03-08&to=2026-03-12", { auth });
    assert.equal(partialRes.status, 200, "a failing source must not 500 the endpoint");
    const partialBody = (await partialRes.json()) as {
      events: Array<{ calendarTitle: string }>;
      errors: Array<{ sourceId: string; calendarTitle: string; code: string }>;
    };
    assert.ok(partialBody.events.some((e) => e.calendarTitle === "Work Calendar"));
    assert.equal(partialBody.errors.length, 1);
    assert.equal(partialBody.errors[0]!.sourceId, iBody.id);
    assert.equal(partialBody.errors[0]!.code, "http_error");

    // 11. PATCH renames source title
    failIcloud = false;
    const patchRes = await h.req("PATCH", `/calendar/sources/${iBody.id}`, {
      auth,
      body: { title: "Home", color: "#34C759" },
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { title: string; color: string };
    assert.equal(patched.title, "Home");
    assert.equal(patched.color, "#34C759");

    // 12. DELETE removes source and its events are immediately gone
    const delRes = await h.req("DELETE", `/calendar/sources/${iBody.id}`, { auth });
    assert.equal(delRes.status, 204);
    const afterDel = await h.req("GET", "/calendar/events?from=2026-03-08&to=2026-03-12", { auth });
    assert.equal(afterDel.status, 200);
    const afterDelBody = (await afterDel.json()) as { events: Array<{ calendarTitle: string }>; errors: unknown[] };
    assert.equal(afterDelBody.errors.length, 0);
    assert.equal(afterDelBody.events.some((e) => e.calendarTitle === "Home" || e.calendarTitle === "Personal"), false);
    assert.ok(afterDelBody.events.some((e) => e.calendarTitle === "Work Calendar"));
  });

  it("enforces at most 10 calendar sources per user", async () => {
    const h = await makeRouteHarness();
    const auth = await h.authHeaderFor("u_limit");

    globalThis.fetch = (async () => new Response(ICLOUD_FIXTURE_ICS, { status: 200 })) as typeof fetch;

    for (let i = 1; i <= MAX_CALENDAR_SOURCES; i++) {
      const res = await h.req("POST", "/calendar/sources", {
        auth,
        body: { url: `https://cal${i}.example.com/feed.ics`, title: `Cal ${i}` },
      });
      assert.equal(res.status, 201, `source ${i} should succeed`);
    }

    const eleventh = await h.req("POST", "/calendar/sources", {
      auth,
      body: { url: "https://cal11.example.com/feed.ics", title: "Cal 11" },
    });
    assert.equal(eleventh.status, 409);
    const body = (await eleventh.json()) as { error: string; max: number };
    assert.equal(body.error, "calendar_source_limit_reached");
    assert.equal(body.max, MAX_CALENDAR_SOURCES);
  });
});
