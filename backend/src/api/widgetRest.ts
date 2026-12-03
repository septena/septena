import type { Context } from "hono";
import { z } from "zod";
import type { Env } from "../env.js";
import type { Row } from "../store/TaskStore.js";
import { zId } from "../store/columns.js";
import { rpcStoreFor } from "../shadow/writes.js";
import { shareMap, taskOut } from "../shadow/mcp.js";
import { inboxFirst, matchesView, membership, type TaskOut } from "../tools/taskShared.js";
import { stampYMD, todayYMD } from "../tz.js";
import { DESTINATIONS, ICONS, REGISTRY_WIDGETS } from "../generated/registries.js";
import { accentFor, containerNames, doingOut, doneTodayCount, timeZoneFor } from "./tasksRest.js";

// GET /v1/tasks/widget (docs/WIDGETS_V2_SPEC.md §5.1, ADR 0073 §3, WV1 #1108).
//
// The server view a widget extension reads when it has no fresh snapshot. It
// answers the snapshot wire v2 (§6.2) with `source: "server"`. List
// membership runs the same core rules as `GET /v1/tasks` (`matchesView`,
// `inTriageBand` through `membership`, `inboxFirst`). The answer holds no task
// notes. The device formats dates, so a row has the raw `deadline` and
// `startTime` and no badge text. `textSizeStep` is device-local and absent.
//
// Mounted by tasksRest.ts, so it runs behind the /tasks/* middleware (user,
// plan `open`, companion device record). The golden file
// `registry/shell-conformance/widget-snapshot.json` is one answer in this
// shape: test/widgetRest.test.ts checks it against `zWidgetSnapshot`.

type Vars = { userId: string; actor: string };
type Ctx = Context<{ Bindings: Env; Variables: Vars }>;

const MAX_LISTS = 8;
const SMART_IDS: readonly string[] = REGISTRY_WIDGETS.lists.destinations;
const PLACE_ROW_LIMIT = 500;
const DONE_ROW_LIMIT = 200;

/// One widget list id: `smart:<destination>`, `project:<id>` or `area:<id>`.
const zListId = z.string().refine((s) => {
  const [kind, ...rest] = s.split(":");
  const id = rest.join(":");
  if (kind === "smart") return SMART_IDS.includes(id);
  if (kind === "project" || kind === "area") return zId.safeParse(id).success;
  return false;
}, "not a widget list id");

export const zWidgetQuery = z.object({
  /// Comma list, 1 to 8 ids. A repeated id counts once.
  lists: z.string().transform((s) => s.split(",").map((x) => x.trim())).pipe(z.array(zListId).min(1).max(MAX_LISTS)),
  tag: zId.optional(),
  /// `1` adds the done-today items to the Today list.
  done: z.enum(["0", "1"]).optional(),
});

const zItem = z.object({
  id: z.string(),
  title: z.string(),
  isOverdue: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  subtitle: z.string().optional(),
  timeBadge: z.string().optional(),
  deadlineBadge: z.string().optional(),
  box: z.enum(["open", "proposal", "done"]),
  onToday: z.boolean().optional(),
  faded: z.boolean().optional(),
  repeats: z.boolean().optional(),
  inInbox: z.boolean().optional(),
  placeKind: z.enum(["area", "project"]).optional(),
  placeEmoji: z.string().optional(),
  tagIds: z.array(z.string()),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  /// The When day, raw. A client shows it by the `taskRow.scheduled` rule (#1137).
  scheduled: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

const zList = z.object({
  id: z.string(),
  key: z.string(),
  kind: z.enum(["today", "upcoming", "anytime", "starred", "project", "area"]),
  title: z.string(),
  symbol: z.string(),
  count: z.number().int().min(0),
  inboxCount: z.number().int().min(0),
  items: z.array(zItem),
  doneItems: z.array(zItem),
}).strict();

/// The answer, snapshot wire v2 (spec §6.2).
export const zWidgetSnapshot = z.object({
  version: z.literal(2),
  source: z.enum(["app", "server"]),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  updatedAt: z.string().datetime(),
  isRedacted: z.boolean(),
  accentId: z.string(),
  textSizeStep: z.number().int().min(-2).max(2).optional(),
  doneToday: z.number().int().min(0),
  doing: z.object({
    sessionId: z.string(),
    taskId: z.string(),
    title: z.string(),
    startedAt: z.string().datetime(),
    plannedMinutes: z.number().int().optional(),
  }).strict().nullable(),
  tags: z.array(z.object({ id: z.string(), title: z.string(), color: z.string().optional() }).strict()),
  lists: z.array(zList),
}).strict();

type Item = z.infer<typeof zItem>;
type List = z.infer<typeof zList>;

/// `2026-12-01T09:30:00.123Z` becomes `2026-12-01T09:30:00Z`: the Apple
/// decoder reads ISO 8601 without fractional seconds.
const wireDate = (iso: string): string => iso.replace(/\.\d+Z$/, "Z");

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

const rowTagIds = (row: Row): string[] =>
  Array.isArray(row.tags) ? (row.tags as unknown[]).filter((t): t is string => typeof t === "string") : [];

function symbolFor(destinationId: string): string {
  const icon = DESTINATIONS.find((d) => d.id === destinationId)?.icon ?? "";
  return (ICONS as Record<string, { sfSymbol: string }>)[icon]?.sfSymbol ?? "";
}

const placeSymbol = (kind: "area" | "project"): string =>
  (ICONS as Record<string, { sfSymbol: string }>)[`place.${kind}`]?.sfSymbol ?? "";

const smartTitle = (destinationId: string): string => DESTINATIONS.find((d) => d.id === destinationId)?.title ?? destinationId;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

interface Entry { row: Row; out: TaskOut }

export async function widgetHandler(c: Ctx): Promise<Response> {
  const noStore = { "Cache-Control": "no-store" };
  const q = zWidgetQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid_request", issues: q.error.issues.slice(0, 10) }, 400, noStore);
  const { tag, done } = q.data;
  const listIds = [...new Set(q.data.lists)];

  const store = rpcStoreFor(c.env, c.get("userId"));
  const timeZone = await timeZoneFor(c, store);
  const [open, doneRows, areas, projects, tagRows, accentSetting, doing, shares] = await Promise.all([
    store.readTasks("open", PLACE_ROW_LIMIT),
    store.readTasks("done", DONE_ROW_LIMIT),
    store.readAreas(500),
    store.readProjects("active", 500),
    store.readTags(),
    store.readSetting("accentColor"),
    store.readDoing(),
    shareMap(store),
  ]);
  const today = todayYMD(timeZone);
  const nowMs = Date.now();
  const names = containerNames(areas, projects);
  const areaEmoji = new Map<string, string>();
  for (const a of areas) {
    const e = str(a.emoji)?.trim();
    if (e) areaEmoji.set(a.id as string, e);
  }
  const projectArea = new Map<string, string>();
  for (const p of projects) {
    const a = str(p.area);
    if (a) projectArea.set(p.id as string, a);
  }
  const areaIds = new Set(areas.map((a) => a.id as string));
  const projectIds = new Set(projects.map((p) => p.id as string));

  const entries: Entry[] = open.rows
    .filter((row) => row.kind !== "heading")
    .map((row) => ({ row, out: taskOut(row, undefined, shares) }))
    // Like Today in the apps: a task assigned to another member is not here.
    .filter((e) => !e.out.assignedToOther);
  const rowOf = new Map<TaskOut, Row>(entries.map((e) => [e.out, e.row]));
  const withTag = (row: Row) => !tag || rowTagIds(row).includes(tag);

  const toItem = (out: TaskOut, row: Row, box: Item["box"]): Item => {
    const m = membership(out, today, nowMs);
    const item: Item = { id: out.id, title: out.title, box, tagIds: rowTagIds(row) };
    const projectId = out.project && projectIds.has(out.project) ? out.project : undefined;
    const areaId = out.area && areaIds.has(out.area) ? out.area : projectId ? projectArea.get(projectId) : undefined;
    const place = projectId ? names.get(projectId) : areaId ? names.get(areaId) : undefined;
    if (place) {
      item.subtitle = place;
      item.placeKind = projectId ? "project" : "area";
      const emoji = areaId ? areaEmoji.get(areaId) : undefined;
      if (emoji) item.placeEmoji = emoji;
    }
    if (box === "done") {
      if (out.today) item.onToday = true;
    } else {
      if (m.isOnToday) item.onToday = true;
      if (m.inInbox) item.inInbox = true;
      if (m.dueState !== null) item.isOverdue = true;
      if (out.fadedAt) item.faded = true;
    }
    if (out.starred) item.isStarred = true;
    if (out.recurrence) item.repeats = true;
    if (out.deadline) item.deadline = out.deadline;
    if (out.startTime) item.startTime = out.startTime;
    if (out.scheduled) item.scheduled = out.scheduled;
    return item;
  };

  /// Today's manual order, then the Inbox band first, as `listTasks` does.
  const todayOrder = (list: Entry[]): TaskOut[] => {
    const key = (r: Row) => num(r.todayPosition) ?? num(r.position) ?? Number.POSITIVE_INFINITY;
    const sorted = list.map((e, i) => ({ e, i })).sort((x, y) => key(x.e.row) - key(y.e.row) || x.i - y.i).map((x) => x.e.out);
    return inboxFirst(sorted, today, nowMs);
  };

  const max = REGISTRY_WIDGETS.maxItemsPerList;
  const doneToday = done === "1"
    ? doneRows.rows.filter((r) => stampYMD(r.completedAt, timeZone) === today && withTag(r))
    : [];

  const lists: List[] = [];
  for (const id of listIds) {
    const [kind, ...rest] = id.split(":");
    const rawId = rest.join(":");
    let matched: TaskOut[];
    let title: string;
    let symbol: string;
    let listKind: List["kind"];
    if (kind === "smart") {
      const inList = (view: "today" | "upcoming" | "anytime") =>
        entries.filter((e) => withTag(e.row) && matchesView(e.out, view, today, nowMs));
      listKind = rawId as List["kind"];
      title = smartTitle(rawId);
      symbol = symbolFor(rawId);
      if (rawId === "today") matched = todayOrder(inList("today"));
      else if (rawId === "starred") {
        matched = entries
          .filter((e) => withTag(e.row) && e.out.starred && !e.out.fadedAt && !membership(e.out, today, nowMs).isTracked)
          .map((e) => e.out);
      } else matched = inList(rawId as "upcoming" | "anytime").map((e) => e.out);
    } else {
      const known = kind === "project" ? projectIds.has(rawId) : areaIds.has(rawId);
      // A deleted or archived place has no list: the widget shows its fallback.
      if (!known) continue;
      listKind = kind as "project" | "area";
      title = names.get(rawId) ?? "";
      symbol = placeSymbol(listKind);
      matched = entries
        .filter((e) => {
          if (!withTag(e.row) || e.out.fadedAt || membership(e.out, today, nowMs).isTracked) return false;
          return kind === "project"
            ? e.out.project === rawId
            : e.out.area === rawId || (!!e.out.project && projectArea.get(e.out.project) === rawId);
        })
        .map((e) => e.out);
    }
    const isToday = kind === "smart" && rawId === "today";
    lists.push({
      id,
      key: tag ? `${id}#tag:${tag}` : id,
      kind: listKind,
      title,
      symbol,
      count: matched.length,
      inboxCount: isToday ? matched.filter((t) => membership(t, today, nowMs).inInbox).length : 0,
      items: matched.slice(0, max).map((t) => {
        const row = rowOf.get(t)!;
        // An agent task still in the triage band is a proposal (as the app rows).
        const proposal = t.source === "mcp" && membership(t, today, nowMs).inTriageBand;
        return toItem(t, row, proposal ? "proposal" : "open");
      }),
      doneItems: isToday ? doneToday.slice(0, max).map((r) => toItem(taskOut(r), r, "done")) : [],
    });
  }

  const doingNow = doingOut(doing);
  const snapshot: z.infer<typeof zWidgetSnapshot> = {
    version: 2,
    source: "server",
    day: today,
    updatedAt: wireDate(new Date(nowMs).toISOString()),
    isRedacted: false,
    accentId: accentFor(accentSetting).id,
    doneToday: doneTodayCount(doneRows.rows, timeZone, today),
    doing: doingNow
      ? {
          sessionId: doingNow.sessionId,
          taskId: doingNow.taskId,
          title: doingNow.title,
          startedAt: wireDate(doingNow.startedAt),
          ...(doingNow.plannedMinutes != null ? { plannedMinutes: doingNow.plannedMinutes } : {}),
        }
      : null,
    tags: tagRows.map((t) => ({
      id: t.id as string,
      title: str(t.name) ?? "",
      ...(str(t.color) ? { color: str(t.color)! } : {}),
    })),
    lists,
  };
  return c.json(snapshot, 200, noStore);
}
