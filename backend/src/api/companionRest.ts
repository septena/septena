import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Env } from "../env.js";
import type { Doing, Row } from "../store/TaskStore.js";
import { rpcStoreFor, type StoreRpc } from "../shadow/writes.js";
import { taskOut } from "../shadow/mcp.js";
import { annotate, inboxFirst, inTriageBand, matchesView, type TaskOut } from "../tools/taskShared.js";
import { addDaysYMD, epochMsToYMD, isValidTz, posixTzFor, todayYMD, utcOffsetMinutes } from "../tz.js";
import { accentFor, addedTasks, doingOut } from "./tasksRest.js";
import { sha256Base64Url } from "../util.js";

// Single-call Companion Snapshot API (docs/COMPANION_DEVICES_SPEC.md §8, CD5 #979).
//
// Designed for any ambient or thin companion client: the ESP32 desk orb,
// Apple Watch, TRMNL e-ink frames, Tidbyt/Pixoo LED matrices, Stream Deck,
// Home Assistant, or custom scripts. Never returns task notes (ADR 0034).
// All list membership, due states, aging/stuck rules, and witness events are
// computed on the server so companions stay thin and hackable.

type Vars = { userId: string; actor: string };
type Ctx = Context<{ Bindings: Env; Variables: Vars }>;

export const companionRest = new Hono<{ Bindings: Env; Variables: Vars }>();

export const zCompanionSnapshotQuery = z.object({
  include: z.enum(["week"]).optional(),
  sinceRev: z.coerce.number().int().min(0).optional(),
});

export interface CompanionDayBlock {
  startMin: number;
  endMin: number;
  color: string;
}

export const zCompanionDayBlocksBody = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  blocks: z.array(
    z.object({
      startMin: z.number().int().min(0).max(1439),
      endMin: z.number().int().min(1).max(1440),
      color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    }).refine((b) => b.endMin > b.startMin, "endMin must be after startMin"),
  ).max(48),
}).strict();

export type DueState = "none" | "soon" | "today" | "past";

export interface CompanionTodayItem {
  id: string;
  title: string;
  area?: string;
  areaEmoji?: string;
  status: "open" | "done";
  inbox?: true;
  /** An agent proposal the user has not accepted: the app draws its box dashed. */
  proposal?: true;
  starred?: true;
  deadline?: string;
  dueState: DueState;
  daysOnToday?: number;
  stuck?: true;
  working?: true;
  workedOnToday?: true;
  review?: true;
  waitingOn?: string;
}

export interface CompanionAttentionItem {
  kind: "question" | "review";
  eventKey: string;
  taskId: string;
  title: string;
  prompt: string;
  options?: string[];
  moreOptions?: true;
  turnSeq?: number;
  reviewAt?: string;
}

export interface CompanionWitnessEvent {
  seq: number;
  kind: "done" | "let_go" | "added";
  taskId: string;
  title: string;
  actor: "you" | "agent";
  actorName?: string;
  onToday: boolean;
  at: string;
}

export interface CompanionWeekDay {
  date: string;
  count: number;
  due: boolean;
  titles: string[];
}

export interface CompanionSnapshot {
  schemaVersion: 1;
  revision: number;
  now: string;
  today: string;
  refreshSeconds: number;
  liveUrl: string;
  account: {
    timeZone: string;
    utcOffsetMinutes: number;
    posixTz: string;
    accent: { id: string; light: string; dark: string };
    dailyReviewTime: string;
    quietHours: { from: string; to: string };
    showInbox: boolean;
    dayRing: boolean;
  };
  doing: (Omit<Doing, "isStale"> & { now: string }) | null;
  summary: {
    openCount: number;
    doneTodayCount: number;
    letGoTodayCount: number;
    reviewCount: number;
    questionCount: number;
    workingCount: number;
    dueTodayCount: number;
    pastDueCount: number;
  };
  todayItems: CompanionTodayItem[];
  attention: CompanionAttentionItem[];
  events: CompanionWitnessEvent[];
  week?: CompanionWeekDay[];
  dayBlocks?: CompanionDayBlock[];
}

const DEFAULT_DAILY_REVIEW_TIME = "18:00";
const DEFAULT_QUIET_HOURS = { from: "23:00", to: "07:00" };
const DEFAULT_REFRESH_SECONDS = 300;
const STUCK_DEFER_THRESHOLD = 3;
const STUCK_DAYS_THRESHOLD = 7;
const DUE_SOON_DAYS = 7;
const MAX_EVENTS = 20;
const MAX_TODAY_ITEMS = 64;
const MAX_ATTENTION_ITEMS = 16;

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const TZ_SUFFIX_RE = /(Z|[+-]\d\d:?\d\d)$/i;
const YMD_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

/// Extracts the local calendar day ("YYYY-MM-DD") from either a UTC/zoned ISO
/// timestamp or a naive local timestamp ("YYYY-MM-DDTHH:mm:ss").
export function stampYMD(stamp: unknown, timeZone: string): string | null {
  if (typeof stamp !== "string" || !stamp) return null;
  if (TZ_SUFFIX_RE.test(stamp)) {
    const ms = Date.parse(stamp);
    return Number.isFinite(ms) ? epochMsToYMD(ms, timeZone) : null;
  }
  const m = YMD_PREFIX_RE.exec(stamp);
  return m ? m[0] : null;
}

export function dueStateFor(deadline: string | undefined, today: string): DueState {
  if (!deadline || deadline.length < 10) return "none";
  const d = deadline.slice(0, 10);
  if (d < today) return "past";
  if (d === today) return "today";
  if (d <= addDaysYMD(today, DUE_SOON_DAYS)) return "soon";
  return "none";
}

function resolveTimeZone(headerTz: string | undefined, syncedTz: unknown): string {
  if (headerTz && isValidTz(headerTz)) return headerTz;
  if (typeof syncedTz === "string" && isValidTz(syncedTz)) return syncedTz;
  return "UTC";
}

function resolveDailyReviewTime(setting: unknown): string {
  return typeof setting === "string" && HHMM_RE.test(setting) ? setting : DEFAULT_DAILY_REVIEW_TIME;
}

function containerNames(areas: Row[], projects: Row[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of [...areas, ...projects]) {
    if (typeof r.title === "string" && r.title) m.set(r.id as string, r.title);
  }
  return m;
}

function projectAreas(projects: Row[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of projects) {
    if (typeof p.id === "string" && typeof p.area === "string" && p.area) m.set(p.id, p.area);
  }
  return m;
}

function areaEmojis(areas: Row[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of areas) {
    if (typeof a.id === "string" && typeof a.emoji === "string") {
      const trimmed = a.emoji.trim();
      if (trimmed) m.set(a.id, trimmed);
    }
  }
  return m;
}

function areaTitleFor(t: TaskOut, names: Map<string, string>, projArea: Map<string, string>): string | undefined {
  const areaId = t.area ?? (t.project ? projArea.get(t.project) : undefined);
  return (areaId ? names.get(areaId) : undefined) ?? (t.project ? names.get(t.project) : undefined);
}

function areaEmojiFor(t: TaskOut, emojis: Map<string, string>, projArea: Map<string, string>): string | undefined {
  const areaId = t.area ?? (t.project ? projArea.get(t.project) : undefined);
  return areaId ? emojis.get(areaId) : undefined;
}

/// Orders Today's open tasks identically to the Septena app's Today view
/// (`groupByAreaAndProject` / `web/src/lib/listOrder.ts`):
/// 1. Inbox / triage band + unfiled tasks first.
/// 2. Each Area in sidebar order: direct Area tasks, then each child Project in sidebar order.
/// 3. Standalone Projects in sidebar order.
function orderTodayLikeApp(
  tasks: TaskOut[],
  areas: Row[],
  projects: Row[],
  today: string,
  nowMs: number,
): TaskOut[] {
  const ordered = inboxFirst(tasks, today, nowMs);
  const areaIds = new Set(areas.map((a) => a.id as string));
  const projectIds = new Set(projects.map((p) => p.id as string));

  const ungrouped: TaskOut[] = [];
  const byArea = new Map<string, TaskOut[]>();
  const byProject = new Map<string, TaskOut[]>();

  for (const t of ordered) {
    if (t.inbox) {
      ungrouped.push(t);
    } else if (t.project && projectIds.has(t.project)) {
      const list = byProject.get(t.project) ?? [];
      list.push(t);
      byProject.set(t.project, list);
    } else if (t.area && areaIds.has(t.area)) {
      const list = byArea.get(t.area) ?? [];
      list.push(t);
      byArea.set(t.area, list);
    } else {
      ungrouped.push(t);
    }
  }

  const projectsByArea = new Map<string, string[]>();
  const standaloneProjects: string[] = [];
  for (const p of projects) {
    const pid = p.id as string;
    const aid = typeof p.area === "string" && areaIds.has(p.area) ? p.area : null;
    if (aid) {
      const list = projectsByArea.get(aid) ?? [];
      list.push(pid);
      projectsByArea.set(aid, list);
    } else {
      standaloneProjects.push(pid);
    }
  }

  const out: TaskOut[] = [...ungrouped];
  for (const a of areas) {
    const aid = a.id as string;
    const direct = byArea.get(aid);
    if (direct) out.push(...direct);
    const childProjs = projectsByArea.get(aid);
    if (childProjs) {
      for (const pid of childProjs) {
        const list = byProject.get(pid);
        if (list) out.push(...list);
      }
    }
  }
  for (const pid of standaloneProjects) {
    const list = byProject.get(pid);
    if (list) out.push(...list);
  }
  return out;
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const stripWeak = (v: string) => v.trim().replace(/^W\//i, "");
  const target = stripWeak(etag);
  for (const part of ifNoneMatch.split(",")) {
    const trimmed = part.trim();
    if (trimmed === "*" || stripWeak(trimmed) === target) return true;
  }
  return false;
}

export async function companionEtag(parts: {
  rev: number;
  today: string;
  timeZone: string;
  includeWeek: boolean;
  sinceRev?: number;
  doingSessionId: string | null;
  workingIds: string[];
  showInbox: boolean;
  dayRing: boolean;
  dayBlocksKey: string;
}): Promise<string> {
  const raw = JSON.stringify([
    3,
    parts.rev,
    parts.today,
    parts.timeZone,
    parts.includeWeek ? 1 : 0,
    parts.sinceRev ?? null,
    parts.doingSessionId,
    [...parts.workingIds].sort(),
    parts.showInbox ? 1 : 0,
    parts.dayRing ? 1 : 0,
    parts.dayBlocksKey,
  ]);
  const digest = await sha256Base64Url(raw);
  return `W/"c2-${parts.rev}-${digest.slice(0, 12)}"`;
}

export interface CompanionSnapshotInput {
  now: Date;
  timeZone: string;
  includeWeek: boolean;
  sinceRev?: number;
  meta: ReturnType<import("../store/TaskStore.js").TaskStore["readCompanionMeta"]>;
  openRows: Row[];
  doneRows: Row[];
  reviewData: ReturnType<import("../store/TaskStore.js").TaskStore["readReviewTasks"]>;
  questionData: ReturnType<import("../store/TaskStore.js").TaskStore["readOpenQuestions"]>;
  areas: Row[];
  projects: Row[];
}

export function buildCompanionSnapshot(input: CompanionSnapshotInput): CompanionSnapshot {
  const { now, timeZone, includeWeek, sinceRev, meta, openRows, doneRows, reviewData, questionData, areas, projects } = input;
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const today = todayYMD(timeZone);
  const names = containerNames(areas, projects);
  const emojis = areaEmojis(areas);
  const projArea = projectAreas(projects);

  const workingSet = new Set(meta.workingIds);
  const workedOnTodaySet = new Set<string>();
  for (const s of meta.recentDoSessions) {
    if (stampYMD(s.endedAt, timeZone) === today || stampYMD(s.startedAt, timeZone) === today) {
      workedOnTodaySet.add(s.taskId);
    }
  }

  const reviewIdSet = new Set([
    ...reviewData.rows.map((r) => r.id as string),
    ...questionData.rows.map((r) => r.id as string),
  ]);
  const openRevById = new Map<string, number>();
  const deferCountById = new Map<string, number>();
  const openTasks: TaskOut[] = [];
  for (const r of openRows) {
    const id = r.id as string;
    if (typeof r.rev === "number") openRevById.set(id, r.rev);
    if (typeof r.deferCount === "number") deferCountById.set(id, r.deferCount);
    openTasks.push(taskOut(r));
  }

  // Open Today tasks in exact app Today order (Inbox/unfiled, then Areas + child Projects in sidebar order).
  const openTodayAll = orderTodayLikeApp(
    openTasks.filter((t) => matchesView(t, "today", today, nowMs)).map((t) => annotate(t, today, nowMs)),
    areas,
    projects,
    today,
    nowMs,
  );
  const showInbox = meta.settings.companionShowInbox !== false;
  const dayRing = meta.settings.companionDayRing === true;
  const openToday = showInbox ? openTodayAll : openTodayAll.filter((t) => !t.inbox);
  const openTodayIds = new Set(openToday.map((t) => t.id));

  // Tasks completed today (in user's local calendar day).
  const doneTodayRows = doneRows.filter((r) => stampYMD(r.completedAt, timeZone) === today);
  const letGoTodayRows = meta.letGoRows.filter((r) => stampYMD(r.completedAt ?? r.updatedAt, timeZone) === today);

  let dueTodayCount = 0;
  let pastDueCount = 0;

  const todayItems: CompanionTodayItem[] = [];
  for (const t of openToday) {
    const dueState = dueStateFor(t.deadline, today);
    if (dueState === "today") dueTodayCount++;
    if (dueState === "past") pastDueCount++;
    if (todayItems.length >= MAX_TODAY_ITEMS) continue;
    const item: CompanionTodayItem = {
      id: t.id,
      title: t.title,
      status: "open",
      dueState,
    };
    const area = areaTitleFor(t, names, projArea);
    if (area) item.area = area;
    const areaEmoji = areaEmojiFor(t, emojis, projArea);
    if (areaEmoji) item.areaEmoji = areaEmoji;
    if (t.inbox) item.inbox = true;
    // Same rule as the app rows: an agent task still in the triage band.
    if (t.source === "mcp" && inTriageBand(t, today, nowMs)) item.proposal = true;
    if (t.starred) item.starred = true;
    if (t.deadline) item.deadline = t.deadline;
    if (t.daysOnToday && t.daysOnToday > 0) item.daysOnToday = t.daysOnToday;
    const defers = deferCountById.get(t.id) ?? 0;
    if (defers >= STUCK_DEFER_THRESHOLD || (t.daysOnToday ?? 0) >= STUCK_DAYS_THRESHOLD) {
      item.stuck = true;
    }
    if (workingSet.has(t.id)) item.working = true;
    if (workedOnTodaySet.has(t.id)) item.workedOnToday = true;
    if (reviewIdSet.has(t.id)) item.review = true;
    if (t.waitingOn) item.waitingOn = t.waitingOn;
    todayItems.push(item);
  }

  // Done-today rows sit after open rows in the advent-calendar day ring.
  for (const r of doneTodayRows) {
    if (todayItems.length >= MAX_TODAY_ITEMS) break;
    const t = taskOut(r);
    const item: CompanionTodayItem = {
      id: t.id,
      title: t.title,
      status: "done",
      dueState: dueStateFor(t.deadline, today),
    };
    const area = areaTitleFor(t, names, projArea);
    if (area) item.area = area;
    const areaEmoji = areaEmojiFor(t, emojis, projArea);
    if (areaEmoji) item.areaEmoji = areaEmoji;
    if (t.starred) item.starred = true;
    if (t.deadline) item.deadline = t.deadline;
    todayItems.push(item);
  }

  // Attention queue: Questions first, then Finished work (deduplicated by taskId).
  const attention: CompanionAttentionItem[] = [];
  const seenAttention = new Set<string>();
  for (const row of questionData.rows) {
    if (attention.length >= MAX_ATTENTION_ITEMS) break;
    const id = row.id as string;
    const turn = questionData.turns[id];
    if (!turn) continue;
    seenAttention.add(id);
    const rawOptions = Array.isArray(turn.options) ? (turn.options as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const turnSeq = typeof turn.seq === "number" ? turn.seq : 0;
    const promptText =
      (typeof turn.question === "string" && turn.question) ||
      (typeof turn.note === "string" && turn.note) ||
      "Question from your agent";
    const entry: CompanionAttentionItem = {
      kind: "question",
      eventKey: `${id}:q:${turnSeq}`,
      taskId: id,
      title: typeof row.title === "string" ? row.title : "",
      prompt: promptText,
      options: rawOptions.slice(0, 4),
      turnSeq,
    };
    if (rawOptions.length > 4) entry.moreOptions = true;
    attention.push(entry);
  }
  for (const row of reviewData.rows) {
    if (attention.length >= MAX_ATTENTION_ITEMS) break;
    const id = row.id as string;
    if (seenAttention.has(id)) continue;
    seenAttention.add(id);
    const note = reviewData.notes[id];
    const reviewAt = reviewData.ats[id] ?? (typeof row.updatedAt === "string" ? row.updatedAt : "");
    attention.push({
      kind: "review",
      eventKey: `${id}:r:${reviewAt}`,
      taskId: id,
      title: typeof row.title === "string" ? row.title : "",
      prompt: typeof note === "string" && note ? note : "Ready for review",
      ...(reviewAt ? { reviewAt } : {}),
    });
  }

  // Typed witness events: done today, let go today, and recently added (24h).
  const events: CompanionWitnessEvent[] = [];
  for (const r of doneTodayRows) {
    const seq = typeof r.rev === "number" ? r.rev : 0;
    const title = typeof r.title === "string" ? r.title : "";
    if (!title) continue;
    events.push({
      seq,
      kind: "done",
      taskId: r.id as string,
      title,
      actor: "you",
      onToday: true,
      at: typeof r.completedAt === "string" ? r.completedAt : (typeof r.updatedAt === "string" ? r.updatedAt : nowIso),
    });
  }
  for (const r of letGoTodayRows) {
    const seq = typeof r.rev === "number" ? r.rev : 0;
    const title = typeof r.title === "string" ? r.title : "";
    if (!title) continue;
    events.push({
      seq,
      kind: "let_go",
      taskId: r.id as string,
      title,
      actor: "you",
      onToday: true,
      at: typeof r.completedAt === "string" ? r.completedAt : (typeof r.updatedAt === "string" ? r.updatedAt : nowIso),
    });
  }
  const added = addedTasks(openRows, names, nowMs);
  for (const t of added.tasks) {
    const seq = openRevById.get(t.id) ?? 0;
    events.push({
      seq,
      kind: "added",
      taskId: t.id,
      title: t.title,
      actor: t.addedBy === "agent" ? "agent" : "you",
      ...(t.agentName ? { actorName: t.agentName } : {}),
      onToday: openTodayIds.has(t.id),
      at: t.createdAt ? new Date(t.createdAt).toISOString() : nowIso,
    });
  }

  const filteredEvents = (sinceRev !== undefined ? events.filter((e) => e.seq > sinceRev) : events)
    .sort((a, b) => b.seq - a.seq)
    .slice(0, MAX_EVENTS);

  const snapshot: CompanionSnapshot = {
    schemaVersion: 1,
    revision: meta.rev,
    now: nowIso,
    today,
    refreshSeconds: DEFAULT_REFRESH_SECONDS,
    liveUrl: "/v1/tasks/live",
    account: {
      timeZone,
      utcOffsetMinutes: utcOffsetMinutes(timeZone, now),
      posixTz: posixTzFor(timeZone, now),
      accent: accentFor(meta.settings.accentColor),
      dailyReviewTime: resolveDailyReviewTime(meta.settings.dailyReviewTime),
      quietHours: DEFAULT_QUIET_HOURS,
      showInbox,
      dayRing,
    },
    doing: doingOut(meta.doing),
    summary: {
      openCount: openToday.length,
      doneTodayCount: doneTodayRows.length,
      letGoTodayCount: letGoTodayRows.length,
      reviewCount: reviewData.total,
      questionCount: questionData.total,
      workingCount: workingSet.size,
      dueTodayCount,
      pastDueCount,
    },
    todayItems,
    attention,
    events: filteredEvents,
  };

  if (includeWeek) {
    const week: CompanionWeekDay[] = [];
    const byDate = new Map<string, CompanionWeekDay>();
    for (let i = 1; i <= 7; i++) {
      const date = addDaysYMD(today, i);
      const day: CompanionWeekDay = { date, count: 0, due: false, titles: [] };
      week.push(day);
      byDate.set(date, day);
    }
    for (const t of openTasks) {
      if (!matchesView(t, "upcoming", today, nowMs)) continue;
      const schedDay = t.scheduled ? byDate.get(t.scheduled.slice(0, 10)) : undefined;
      const dueDay = t.deadline ? byDate.get(t.deadline.slice(0, 10)) : undefined;
      const target = schedDay ?? dueDay;
      if (target) {
        target.count++;
        if (target.titles.length < 3) target.titles.push(t.title);
      }
      if (dueDay) {
        dueDay.due = true;
        if (dueDay !== target) {
          dueDay.count++;
          if (dueDay.titles.length < 3) dueDay.titles.push(t.title);
        }
      }
    }
    snapshot.week = week;
  }

  if (dayRing) {
    snapshot.dayBlocks = meta.dayBlocks && meta.dayBlocks.day === today ? meta.dayBlocks.blocks : [];
  }

  return snapshot;
}

export async function handleCompanionSnapshot(c: Ctx, store: StoreRpc): Promise<Response> {
  const q = zCompanionSnapshotQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid_request" }, 400);

  const now = new Date();
  const nowIso = now.toISOString();
  const meta = await store.readCompanionMeta(nowIso);
  const timeZone = resolveTimeZone(c.req.header("X-Septena-TimeZone"), meta.settings.homeTimezone);
  const today = todayYMD(timeZone);
  const includeWeek = q.data.include === "week";
  const activeDoing = doingOut(meta.doing);
  const showInbox = meta.settings.companionShowInbox !== false;
  const dayRing = meta.settings.companionDayRing === true;
  const dayBlocksKey = dayRing && meta.dayBlocks && meta.dayBlocks.day === today
    ? JSON.stringify(meta.dayBlocks.blocks)
    : "";

  const etag = await companionEtag({
    rev: meta.rev,
    today,
    timeZone,
    includeWeek,
    sinceRev: q.data.sinceRev,
    doingSessionId: activeDoing?.sessionId ?? null,
    workingIds: meta.workingIds,
    showInbox,
    dayRing,
    dayBlocksKey,
  });

  if (etagMatches(c.req.header("If-None-Match"), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": "private, no-cache",
        "X-Septena-Revision": String(meta.rev),
      },
    });
  }

  const [open, done, reviewData, questionData, areas, projects] = await Promise.all([
    store.readTasks("open", 500),
    store.readTasks("done", 200),
    store.readReviewTasks(100),
    store.readOpenQuestions(100),
    store.readAreas(500),
    store.readProjects("active", 500),
  ]);

  const snapshot = buildCompanionSnapshot({
    now,
    timeZone,
    includeWeek,
    sinceRev: q.data.sinceRev,
    meta,
    openRows: open.rows,
    doneRows: done.rows,
    reviewData,
    questionData,
    areas,
    projects,
  });

  return c.json(snapshot, 200, {
    ETag: etag,
    "Cache-Control": "private, no-cache",
    "X-Septena-Revision": String(meta.rev),
  });
}

companionRest.get("/snapshot", async (c) => {
  const store = rpcStoreFor(c.env, c.get("userId"));
  return handleCompanionSnapshot(c, store);
});

companionRest.put("/day-blocks", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "invalid_request" }, 400);
  }
  const parsed = zCompanionDayBlocksBody.safeParse(raw);
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const store = rpcStoreFor(c.env, c.get("userId"));
  const res = await store.setCompanionDayBlocks(parsed.data.day, parsed.data.blocks);
  return c.json({ ok: true, count: res.count }, 200);
});
