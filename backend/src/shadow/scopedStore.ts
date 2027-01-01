// One agent's view of the account's task store (ADR 0096 §3, spec §4).
//
// The connector wraps the store for every tool call. The wrap does two
// things:
// 1. It names the connection on every write (`push`, `captureTask`,
//    `claim`), so the store checks the agent's access, and the question kind
//    the call acts on (`ask_kind`, ADR 0099). The rules live in the
//    store (ADR 0008); this file never decides a write.
// 2. For an agent that sees only some lists, it filters every read to those
//    lists. A method it does not know is refused (fail closed), so a new read
//    method stays closed to a scoped agent until it gets a filter here.

import { Refusal } from "../errors.js";
import { NO_AREA, filterAgentEvents } from "../store/agentAccess.js";
import type { Row } from "../store/TaskStore.js";
import type { StoreRpc } from "./writes.js";

type Any = (...args: never[]) => Promise<unknown>;

/// Methods that hold nothing from one list: tags, settings, counters,
/// idempotency and the connection's own rows.
const PASS = new Set<string>([
  "readTags", "readTagByName", "readOrderTop", "readSetting", "head", "addUsage", "connectionName", "connectionAccess",
  "isDismissed", "newRefId", "hasAttachment", "attachmentBytes", "finishUpload", "release", "askStreaks",
  "idempotencyBegin", "idempotencyFinish", "idempotencyAbandon",
]);

export function scopeStore(store: StoreRpc, family: string | null, areas: string[] | null, askKind: string | null = null): StoreRpc {
  const writes = {
    push: (ops: unknown, actor: string, reason?: string | null) => (store.push as unknown as (...a: unknown[]) => Promise<unknown>)(ops, actor, reason ?? null, family, askKind),
    captureTask: (ops: unknown, actor: string, capture: unknown) => (store.captureTask as unknown as (...a: unknown[]) => Promise<unknown>)(ops, actor, capture, family, askKind),
    claim: (taskId: string, holder: string, ttlMs: number, actor: string, reason: string | null) =>
      (store.claim as unknown as (...a: unknown[]) => Promise<unknown>)(taskId, holder, ttlMs, actor, reason, family),
    verifyReceipt: (input: unknown, completedAt: string, actor: string) =>
      (store.verifyReceipt as unknown as (...a: unknown[]) => Promise<unknown>)(input, completedAt, actor, family),
    pauseRefusal: (familyId?: string | null) =>
      (store.pauseRefusal as unknown as (f?: string | null) => Promise<"paused" | "agent_paused" | null>)(
        familyId === undefined ? family : familyId,
      ),
  };
  const forward = (target: StoreRpc, name: string) => {
    const v = (target as Record<string, unknown>)[name];
    return typeof v === "function" ? (...a: unknown[]) => (target as Record<string, (...b: unknown[]) => unknown>)[name](...a) : v;
  };
  if (areas === null) {
    return new Proxy(store, {
      get(target, name: string) {
        return (writes as Record<string, unknown>)[name] ?? forward(target, name);
      },
    });
  }

  const allowed = new Set(areas);
  let projectAreas: Promise<Map<string, string | null>> | null = null;
  const projects = () => {
    projectAreas ??= store.readProjects("all", 10_000).then((rows) => new Map(rows.map((r) => [String(r.id), (r.area as string | null) ?? null])));
    return projectAreas;
  };
  const areaOk = (area: string | null | undefined) => allowed.has(area ?? NO_AREA);
  const rowOk = async (row: Record<string, unknown> | null | undefined): Promise<boolean> => {
    if (!row) return false;
    const project = row.project as string | null | undefined;
    return areaOk(project ? (await projects()).get(project) ?? null : (row.area as string | null | undefined));
  };
  const projectOk = async (id: string) => {
    const map = await projects();
    return map.has(id) && areaOk(map.get(id));
  };
  const containerOk = (container: string, id: string) => (container === "area" ? Promise.resolve(areaOk(id)) : projectOk(id));
  const taskOk = async (id: string): Promise<boolean> => {
    const t = await store.readTask(id);
    return !!t && (await rowOk(t.task));
  };
  const okIds = async (ids: string[]): Promise<Set<string>> => {
    const areasOf = await store.taskAreas([...new Set(ids)]);
    return new Set(Object.entries(areasOf).filter(([, a]) => a !== undefined && areaOk(a)).map(([id]) => id));
  };
  const filterRows = async <T extends Record<string, unknown>>(rows: T[]): Promise<T[]> => {
    const keep: T[] = [];
    for (const r of rows) if (await rowOk(r)) keep.push(r);
    return keep;
  };

  const reads: Record<string, Any> = {
    readTasks: async (...a: unknown[]) => {
      const res = await (store.readTasks as Any)(...(a as never[])) as { rows: Row[]; total: number };
      const rows = await filterRows(res.rows);
      return { rows, total: rows.length };
    },
    readReviewTasks: listWithRows("readReviewTasks"),
    readTrackedTasks: listWithRows("readTrackedTasks"),
    readOpenQuestions: listWithRows("readOpenQuestions"),
    readDecisions: async (...a: unknown[]) => {
      const res = await (store.readDecisions as Any)(...(a as never[])) as { total: number; items: { task: Row }[] };
      const items = [];
      for (const item of res.items) if (await rowOk(item.task)) items.push(item);
      return { ...res, items, total: items.length };
    },
    readTask: async (id: string) => {
      const t = await store.readTask(id);
      return t && (await rowOk(t.task)) ? t : null;
    },
    readAreas: async (...a: unknown[]) => ((await (store.readAreas as Any)(...(a as never[]))) as Row[]).filter((r) => areaOk(String(r.id))),
    readProjects: async (...a: unknown[]) => ((await (store.readProjects as Any)(...(a as never[]))) as Row[]).filter((r) => areaOk((r.area as string | null) ?? null)),
    readConvoCandidates: async () => {
      const rows = await store.readConvoCandidates();
      const ok = await okIds(rows.map((r) => r.id));
      return rows.filter((r) => ok.has(r.id));
    },
    readTaskLinks: async () => {
      const rows = await store.readTaskLinks();
      const ok = await okIds(rows.map((r) => r.id));
      return rows.filter((r) => ok.has(r.id));
    },
    readChecklistCounts: async () => {
      const counts = await store.readChecklistCounts();
      const ok = await okIds(Object.keys(counts));
      return Object.fromEntries(Object.entries(counts).filter(([id]) => ok.has(id)));
    },
    readAttachments: byTask("readAttachments", []),
    readTaskRefs: byTask("readTaskRefs", []),
    readChecklistItems: byTask("readChecklistItems", []),
    readDoSessions: byTask("readDoSessions", []),
    readChecklistItem: async (id: string) => {
      const row = await store.readChecklistItem(id);
      return row && (await taskOk(String(row.taskId))) ? row : null;
    },
    readDoSession: async (id: string) => {
      const row = await store.readDoSession(id);
      return row && (await taskOk(String(row.taskId))) ? row : null;
    },
    readDoing: async () => {
      const doing = await store.readDoing();
      return doing && (await taskOk(doing.taskId)) ? doing : null;
    },
    findByRef: async (...a: unknown[]) => {
      const res = await (store.findByRef as Any)(...(a as never[])) as { tasks: Row[]; total: number };
      const tasks = await filterRows(res.tasks);
      return { tasks, total: tasks.length };
    },
    findItemsOf: async (...a: unknown[]) => {
      const res = await (store.findItemsOf as Any)(...(a as never[])) as { tasks: Row[]; dismissedParts: string[] };
      return { ...res, tasks: await filterRows(res.tasks) };
    },
    // Proposals land in the Inbox: an agent that cannot see it does not learn
    // how the person answers them (ADR 0099).
    proposalOutcomes: async (source: Parameters<StoreRpc["proposalOutcomes"]>[0]) => (areaOk(null) ? store.proposalOutcomes(source) : null),
    agentEvents: async (...a: unknown[]) => {
      const res = await (store.agentEvents as Any)(...(a as never[])) as { events: { taskId: string | null }[]; nextSince: number };
      const ids = [...new Set(res.events.flatMap((e) => (e.taskId ? [e.taskId] : [])))];
      const areasOf = ids.length > 0 ? await store.taskAreas(ids) : {};
      return { ...res, events: filterAgentEvents(res.events, areas, areasOf) };
    },
    history: async (...a: unknown[]) => {
      const entries = await (store.history as Any)(...(a as never[])) as { entity: string; id: string }[];
      const ok = await okIds(entries.filter((e) => e.entity === "task" || e.entity === "convo").map((e) => e.id));
      const keep = [];
      for (const e of entries) {
        if (e.entity === "task" || e.entity === "convo") { if (ok.has(e.id)) keep.push(e); }
        else if (e.entity === "area") { if (areaOk(e.id)) keep.push(e); }
        else if (e.entity === "project") { if (await projectOk(e.id)) keep.push(e); }
        // Parts of a task (steps, references, files) name only their own
        // id: a scoped agent does not see them in history.
      }
      return keep;
    },
    readNote: byContainer("readNote", null),
    noteRevisions: byContainer("noteRevisions", []),
    readContainer: byContainer("readContainer", null),
    readContainerTasks: byContainer("readContainerTasks", []),
    readHeadings: async (projectId: string) => ((await projectOk(projectId)) ? store.readHeadings(projectId) : []),
    listShares: async () => {
      const rows = await store.listShares();
      const keep = [];
      for (const r of rows) if (await projectOk(r.projectId)) keep.push(r);
      return keep;
    },
  };

  function listWithRows(name: "readReviewTasks" | "readTrackedTasks" | "readOpenQuestions"): Any {
    return async (...a: unknown[]) => {
      const res = await (store[name] as Any)(...(a as never[])) as { rows: Row[]; total: number };
      const rows = await filterRows(res.rows);
      return { ...res, rows, total: rows.length };
    };
  }
  function byTask(name: "readAttachments" | "readTaskRefs" | "readChecklistItems" | "readDoSessions", empty: unknown): Any {
    return async (taskId: string, ...rest: unknown[]) => ((await taskOk(taskId)) ? (store[name] as Any)(...([taskId, ...rest] as never[])) : empty);
  }
  function byContainer(name: "readNote" | "noteRevisions" | "readContainer" | "readContainerTasks", empty: unknown): Any {
    return async (container: string, id: string, ...rest: unknown[]) =>
      ((await containerOk(container, id)) ? (store[name] as Any)(...([container, id, ...rest] as never[])) : empty);
  }

  return new Proxy(store, {
    get(target, name: string) {
      const w = (writes as Record<string, unknown>)[name];
      if (w) return w;
      if (reads[name]) return reads[name];
      if (PASS.has(name)) return forward(target, name);
      if (name === "then") return undefined;
      return () => Promise.reject(new Refusal("out_of_scope", `${name} is not open to an agent that sees only some lists.`));
    },
  });
}
