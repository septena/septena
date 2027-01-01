import type { ImportLedgerBatch } from "../import/ledger.ts";
import type {
  AreaRow,
  AttachmentRow,
  ChecklistItemRow,
  ConvoRow,
  DoSessionRow,
  OutboxOp,
  ProjectRow,
  StatRow,
  AgentRun,
  LevelOffer,
  StoreSnapshot,
  SyncedEntity,
  TagRow,
  TaskRefRow,
  TaskRow,
  TurnRow,
} from "../types";

// IndexedDB local store for the web client (docs/WEB_CLIENT_SPEC.md §6, WB2).
// Holds every synced entity, append-only conversation turns, sync cursor, the
// persistent coalesced outbox, and the pulled `stat_days` mirror
// (docs/USER_STATS_SPEC.md §5.1: the web client never counts or pushes them).

const DB_NAME = "septena-web-v1";
const DB_VERSION = 5;

const STORES = {
  tasks: "tasks",
  areas: "areas",
  projects: "projects",
  checklistItems: "checklistItems",
  tags: "tags",
  taskRefs: "taskRefs",
  convos: "convos",
  turns: "turns",
  attachments: "attachments",
  doSessions: "doSessions",
  settings: "settings",
  statDays: "statDays",
  outbox: "outbox",
  meta: "meta",
  importBatches: "importBatches",
} as const;

type StoreName = (typeof STORES)[keyof typeof STORES];

export function storeNameForEntity(entity: SyncedEntity | "turn"): StoreName {
  switch (entity) {
    case "task": return STORES.tasks;
    case "area": return STORES.areas;
    case "project": return STORES.projects;
    case "checklistItem": return STORES.checklistItems;
    case "tag": return STORES.tags;
    case "taskRef": return STORES.taskRefs;
    case "convo": return STORES.convos;
    case "turn": return STORES.turns;
    case "attachment": return STORES.attachments;
    case "doSession": return STORES.doSessions;
    case "setting": return STORES.settings;
  }
}

export function turnSyntheticId(taskId: string, seq: number): string {
  return `${taskId}:${seq}`;
}

/**
 * The fields of two queued upserts of one row, the newer winning. A setting `patch` (#827)
 * merges key by key, so two quick Sort By changes both reach the backend. When either write has
 * no patch, the merged write is a whole-value replace with the newer value.
 */
function mergeUpsertFields(prev: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...prev, ...incoming };
  const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (isRecord(prev.patch) && isRecord(incoming.patch)) merged.patch = { ...prev.patch, ...incoming.patch };
  else delete merged.patch;
  return merged;
}

export function coalesceOutboxOp(existing: OutboxOp[], incoming: OutboxOp): OutboxOp[] {
  const next = [...existing];
  if (incoming.op === "appendTurn") {
    // Conversation turns are append-only and never coalesce.
    next.push(incoming);
    return next;
  }

  if (incoming.op === "delete") {
    const filtered = next.filter(
      (o) => o.op === "appendTurn" || !(o.entity === incoming.entity && o.id === incoming.id),
    );
    filtered.push(incoming);
    return filtered;
  }

  // A restore takes back a delete the backend has not seen yet (ADR 0084).
  if (incoming.restore) {
    const pending = next.findIndex((o) => o.op === "delete" && o.entity === incoming.entity && o.id === incoming.id);
    if (pending !== -1) next.splice(pending, 1);
  }

  // Upsert: merge into the latest pending upsert for the same entity+id (preserving its clientOpId).
  const idx = next.findIndex(
    (o) => o.op === "upsert" && o.entity === incoming.entity && o.id === incoming.id,
  );
  if (idx !== -1) {
    const prev = next[idx];
    if (prev.op === "upsert") {
      next[idx] = {
        ...prev,
        fields: mergeUpsertFields(prev.fields, incoming.fields),
        ...(prev.restore || incoming.restore ? { restore: true as const } : {}),
        queuedAt: incoming.queuedAt,
      };
      return next;
    }
  }
  next.push(incoming);
  return next;
}

export function pendingFieldsFor(outbox: OutboxOp[], entity: string, id: string): {
  pendingFields: string[];
  pendingDelete: boolean;
} {
  const fields = new Set<string>();
  let pendingDelete = false;
  for (const op of outbox) {
    if (op.op === "appendTurn") continue;
    if (op.entity !== entity || op.id !== id) continue;
    if (op.op === "delete") {
      pendingDelete = true;
    } else {
      for (const k of Object.keys(op.fields)) fields.add(k);
    }
  }
  return { pendingFields: Array.from(fields), pendingDelete };
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const createIfMissing = (name: string, keyPath: string | string[]) => {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      };
      createIfMissing(STORES.tasks, "id");
      createIfMissing(STORES.areas, "id");
      createIfMissing(STORES.projects, "id");
      createIfMissing(STORES.checklistItems, "id");
      createIfMissing(STORES.tags, "id");
      createIfMissing(STORES.taskRefs, "id");
      createIfMissing(STORES.convos, "id");
      createIfMissing(STORES.turns, "id");
      createIfMissing(STORES.attachments, "id");
      createIfMissing(STORES.doSessions, "id");
      createIfMissing(STORES.settings, "id");
      createIfMissing(STORES.statDays, ["day", "metric"]);
      createIfMissing(STORES.outbox, "clientOpId");
      createIfMissing(STORES.meta, "key");
      createIfMissing(STORES.importBatches, "id");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

export interface LocalMutation {
  entity: SyncedEntity | "turn";
  action: "put" | "delete";
  id: string;
  row?: Record<string, unknown>;
}

const ALL_DATA_STORES: StoreName[] = [
  STORES.tasks,
  STORES.areas,
  STORES.projects,
  STORES.checklistItems,
  STORES.tags,
  STORES.taskRefs,
  STORES.convos,
  STORES.turns,
  STORES.attachments,
  STORES.doSessions,
  STORES.settings,
  STORES.statDays,
];

export class LocalStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) this.dbPromise = openDb();
    return this.dbPromise;
  }

  async loadSnapshot(): Promise<StoreSnapshot> {
    const db = await this.db();
    const tx = db.transaction([...ALL_DATA_STORES, STORES.outbox, STORES.meta], "readonly");
    const [
      tasks,
      areas,
      projects,
      checklistItems,
      tags,
      taskRefs,
      convos,
      turns,
      attachments,
      doSessions,
      settingsRows,
      statDays,
      outbox,
      metaRows,
    ] = await Promise.all([
      reqPromise<TaskRow[]>(tx.objectStore(STORES.tasks).getAll()),
      reqPromise<AreaRow[]>(tx.objectStore(STORES.areas).getAll()),
      reqPromise<ProjectRow[]>(tx.objectStore(STORES.projects).getAll()),
      reqPromise<ChecklistItemRow[]>(tx.objectStore(STORES.checklistItems).getAll()),
      reqPromise<TagRow[]>(tx.objectStore(STORES.tags).getAll()),
      reqPromise<TaskRefRow[]>(tx.objectStore(STORES.taskRefs).getAll()),
      reqPromise<ConvoRow[]>(tx.objectStore(STORES.convos).getAll()),
      reqPromise<TurnRow[]>(tx.objectStore(STORES.turns).getAll()),
      reqPromise<AttachmentRow[]>(tx.objectStore(STORES.attachments).getAll()),
      reqPromise<DoSessionRow[]>(tx.objectStore(STORES.doSessions).getAll()),
      reqPromise<Array<{ id: string; value: unknown }>>(tx.objectStore(STORES.settings).getAll()),
      reqPromise<StatRow[]>(tx.objectStore(STORES.statDays).getAll()),
      reqPromise<OutboxOp[]>(tx.objectStore(STORES.outbox).getAll()),
      reqPromise<Array<{ key: string; value: unknown }>>(tx.objectStore(STORES.meta).getAll()),
    ]);
    await txDone(tx);

    const meta = new Map(metaRows.map((m) => [m.key, m.value]));
    const settings: Record<string, unknown> = {};
    for (const s of settingsRows) settings[s.id] = s.value;

    outbox.sort((a, b) => a.queuedAt - b.queuedAt);

    return {
      tasks,
      areas,
      projects,
      checklistItems,
      tags,
      taskRefs,
      convos,
      turns,
      attachments,
      doSessions,
      settings,
      statDays,
      levelOffers: (meta.get("levelOffers") as LevelOffer[] | undefined) ?? [],
      agentRuns: (meta.get("agentRuns") as AgentRun[] | undefined) ?? [],
      outbox,
      cursor: typeof meta.get("cursor") === "number" ? (meta.get("cursor") as number) : 0,
      userId: typeof meta.get("userId") === "string" ? (meta.get("userId") as string) : null,
      lastSyncedAt: typeof meta.get("lastSyncedAt") === "number" ? (meta.get("lastSyncedAt") as number) : null,
    };
  }

  async setUserId(userId: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readwrite");
    tx.objectStore(STORES.meta).put({ key: "userId", value: userId });
    await txDone(tx);
  }

  async resetRowsKeepOutbox(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([...ALL_DATA_STORES, STORES.meta], "readwrite");
    for (const s of ALL_DATA_STORES) tx.objectStore(s).clear();
    tx.objectStore(STORES.meta).put({ key: "cursor", value: 0 });
    await txDone(tx);
  }

  async commitLocalAndQueue(mutations: LocalMutation[], ops: OutboxOp[]): Promise<void> {
    const db = await this.db();
    const touched = new Set<StoreName>([STORES.outbox]);
    for (const m of mutations) touched.add(storeNameForEntity(m.entity));

    const tx = db.transaction(Array.from(touched), "readwrite");
    for (const m of mutations) {
      const store = tx.objectStore(storeNameForEntity(m.entity));
      if (m.action === "delete") {
        store.delete(m.id);
      } else if (m.row) {
        store.put(m.row);
      }
    }

    if (ops.length) {
      const outboxStore = tx.objectStore(STORES.outbox);
      let current = await reqPromise<OutboxOp[]>(outboxStore.getAll());
      current.sort((a, b) => a.queuedAt - b.queuedAt);
      for (const op of ops) {
        current = coalesceOutboxOp(current, op);
      }
      outboxStore.clear();
      for (const item of current) outboxStore.put(item);
    }

    await txDone(tx);
  }

  async putLocalAndQueue(
    entity: SyncedEntity,
    row: Record<string, unknown> | null,
    op: OutboxOp,
  ): Promise<void> {
    const mutation: LocalMutation = row
      ? { entity, action: "put", id: String(row.id), row }
      : { entity, action: "delete", id: op.op === "appendTurn" ? op.taskId : op.id };
    await this.commitLocalAndQueue([mutation], [op]);
  }

  /**
   * Removes local rows and the queued changes that would send them, in one
   * transaction, with no new outbox op: the server never saw these rows
   * (the starter project on a sign-in from local mode, #943).
   */
  async discardLocal(mutations: LocalMutation[], clientOpIds: string[]): Promise<void> {
    const db = await this.db();
    const touched = new Set<StoreName>([STORES.outbox]);
    for (const m of mutations) touched.add(storeNameForEntity(m.entity));
    const tx = db.transaction(Array.from(touched), "readwrite");
    for (const m of mutations) {
      if (m.action === "delete") tx.objectStore(storeNameForEntity(m.entity)).delete(m.id);
    }
    const outbox = tx.objectStore(STORES.outbox);
    for (const id of clientOpIds) outbox.delete(id);
    await txDone(tx);
  }

  async removeOutboxOps(clientOpIds: string[]): Promise<void> {
    if (!clientOpIds.length) return;
    const db = await this.db();
    const tx = db.transaction([STORES.outbox], "readwrite");
    const store = tx.objectStore(STORES.outbox);
    for (const id of clientOpIds) store.delete(id);
    await txDone(tx);
  }

  /** `statDays`, when the page carries them, replace the whole local table. */
  async applyPulledBatch(
    mutations: LocalMutation[],
    nextSince: number,
    syncedAt: number,
    statDays?: StatRow[],
    levelOffers?: LevelOffer[],
    agentRuns?: AgentRun[],
  ): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([...ALL_DATA_STORES, STORES.meta], "readwrite");

    for (const m of mutations) {
      const target = tx.objectStore(storeNameForEntity(m.entity));
      if (m.action === "delete") {
        target.delete(m.id);
      } else if (m.row) {
        target.put(m.row);
      }
    }

    if (statDays) this.putStatDays(tx, statDays);
    if (levelOffers) tx.objectStore(STORES.meta).put({ key: "levelOffers", value: levelOffers });
    if (agentRuns) tx.objectStore(STORES.meta).put({ key: "agentRuns", value: agentRuns });

    const meta = tx.objectStore(STORES.meta);
    meta.put({ key: "cursor", value: nextSince });
    meta.put({ key: "lastSyncedAt", value: syncedAt });
    await txDone(tx);
  }

  private putStatDays(tx: IDBTransaction, rows: StatRow[]): void {
    const stats = tx.objectStore(STORES.statDays);
    stats.clear();
    for (const r of rows) stats.put({ day: r.day, metric: r.metric, count: r.count });
    tx.objectStore(STORES.meta).put({ key: "statDaysPulled", value: true });
  }

  /**
   * True once a pull carried `statDays`. A store that synced before the table
   * existed has a cursor past the rows, and the server sends them again only
   * when they change, so the engine asks for them once with `since=0`.
   */
  async statDaysPulled(): Promise<boolean> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readonly");
    const row = await reqPromise<{ key: string; value: unknown } | undefined>(
      tx.objectStore(STORES.meta).get("statDaysPulled"),
    );
    await txDone(tx);
    return row?.value === true;
  }

  /**
   * True once a pull carried `doSession` rows from the start. A store that
   * synced before the web client knew Do has a cursor past the rows, so the
   * engine pulls once from 0 (docs/DO_SPEC.md §10 D8).
   */
  async doSessionsPulled(): Promise<boolean> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readonly");
    const row = await reqPromise<{ key: string; value: unknown } | undefined>(
      tx.objectStore(STORES.meta).get("doSessionsPulled"),
    );
    await txDone(tx);
    return row?.value === true;
  }

  async markDoSessionsPulled(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readwrite");
    tx.objectStore(STORES.meta).put({ key: "doSessionsPulled", value: true });
    await txDone(tx);
  }

  async removeLevelOffer(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readwrite");
    const meta = tx.objectStore(STORES.meta);
    const row = await reqPromise<{ key: string; value: LevelOffer[] } | undefined>(meta.get("levelOffers"));
    if (row) meta.put({ key: "levelOffers", value: row.value.filter((o) => o.id !== id) });
    await txDone(tx);
  }

  async upsertAgentRun(run: AgentRun): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.meta], "readwrite");
    const meta = tx.objectStore(STORES.meta);
    const row = await reqPromise<{ key: string; value: AgentRun[] } | undefined>(meta.get("agentRuns"));
    const existing = row?.value ?? [];
    const others = existing.filter((r) => r.taskId !== run.taskId);
    const sameTask = existing.filter((r) => r.taskId === run.taskId && r.id !== run.id);
    const nextTask = [run, ...sameTask].slice(0, 20);
    meta.put({ key: "agentRuns", value: [...others, ...nextTask] });
    await txDone(tx);
  }

  async replaceStatDays(rows: StatRow[]): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.statDays, STORES.meta], "readwrite");
    this.putStatDays(tx, rows);
    await txDone(tx);
  }

  async saveImportBatch(batch: ImportLedgerBatch): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.importBatches], "readwrite");
    tx.objectStore(STORES.importBatches).put(batch);
    await txDone(tx);
  }

  async loadImportBatch(id: string): Promise<ImportLedgerBatch | null> {
    const db = await this.db();
    const tx = db.transaction([STORES.importBatches], "readonly");
    const row = await reqPromise<ImportLedgerBatch | undefined>(
      tx.objectStore(STORES.importBatches).get(id),
    );
    await txDone(tx);
    return row ?? null;
  }

  async loadAllImportBatches(): Promise<ImportLedgerBatch[]> {
    const db = await this.db();
    const tx = db.transaction([STORES.importBatches], "readonly");
    const rows = await reqPromise<ImportLedgerBatch[]>(
      tx.objectStore(STORES.importBatches).getAll(),
    );
    await txDone(tx);
    return rows;
  }

  async clearAll(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("Failed to delete IndexedDB"));
      req.onblocked = () => resolve();
    });
  }
}
