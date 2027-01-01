// Apply, fill-in, and undo (docs/MOVING_IN_SPEC.md §4.3, §4.5, I5,
// mirrors SeptenaCore/Import/ImportApplier.swift).
// Every write goes through WebSyncEngine in one atomic batch, so imported rows
// sync, clamp to registry ceilings, and notify tabs like any other edit.

import { clampCeilingFields } from "../ceilings.ts";
import {
  ensureCoreReady,
  localTodayYMD,
  localWallClockTimestamp,
  parseRef,
  taskRefId,
} from "../core/index.ts";
import { nextStructurePosition } from "../listOrder.ts";
import type { LocalMutation } from "../store/db.ts";
import type {
  AreaRow,
  ChecklistItemRow,
  OutboxOp,
  ProjectRow,
  RefSnapshot,
  StoreSnapshot,
  TagRow,
  TaskRefRow,
  TaskRow,
} from "../types.ts";
import { ImportError, type ImportChecklistItem } from "./bundle.ts";
import {
  decideImportFill,
  hasAnyImportFill,
  isImportFillRecordEmpty,
  type ImportFillCurrent,
  type ImportFillRecord,
} from "./fill.ts";
import {
  loadLineage,
  type ImportLedgerBatch,
  type ImportLedgerItem,
  type ImportLedgerStore,
} from "./ledger.ts";
import type { ImportExisting, ImportPlan } from "./planner.ts";

export interface ImportSyncEnginePort {
  getState(): { snapshot: StoreSnapshot };
  commitImportBatch(mutations: LocalMutation[], ops: OutboxOp[]): Promise<void>;
}

export interface ImportUndoResult {
  deleted: number;
  /** Created rows left in place because the user changed them since. */
  keptEdited: number;
  /** Imported areas/projects left because they now hold the user's own rows. */
  keptNonEmpty: number;
}

export interface ImportFillTarget {
  taskID: string;
  checklist: ImportChecklistItem[];
  tags: string[];
  starred: boolean;
}

function randomBase64Url(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function newId(prefix: string): string {
  return `${prefix}_${randomBase64Url(12)}`;
}

function newClientOpId(): string {
  return `op_${randomBase64Url(16)}`;
}

/**
 * The fields a user edit would change, as the store holds them now.
 * Mirrors `ImportApplier.fingerprint(taskID:context:)` in Swift.
 */
export function taskFingerprint(row: TaskRow): string {
  return [
    row.title,
    row.notes ?? "",
    row.status,
    row.scheduled ?? "",
    row.deadline ?? "",
    row.today ? "1" : "0",
    row.area ?? "",
    row.project ?? "",
    row.heading ?? "",
  ].join("\u001F");
}

function clampedTitle(entity: "area" | "project", title: string): string {
  const clamped = clampCeilingFields(entity, { title });
  return typeof clamped.title === "string" ? clamped.title : title;
}

/** Builds the snapshot `planImport` needs from the current store and ledger. */
export async function readImportExisting(
  snapshot: StoreSnapshot,
  ledger: ImportLedgerStore,
): Promise<ImportExisting> {
  const areas = snapshot.areas.filter((a) => !a.deletedAt);
  const projects = snapshot.projects.filter((p) => !p.deletedAt);
  const tasks = snapshot.tasks.filter((t) => !t.deletedAt);
  const lineage = await loadLineage(ledger);
  return {
    areas: areas.map((a) => ({ id: a.id, title: a.title })),
    projects: projects.map((p) => ({ id: p.id, title: p.title, area: p.area ?? null })),
    liveTaskIDs: new Set(tasks.map((t) => t.id)),
    liveAreaIDs: new Set(areas.map((a) => a.id)),
    liveProjectIDs: new Set(projects.map((p) => p.id)),
    lineage,
  };
}

function resolveTagIds(
  tagNames: readonly string[],
  liveTags: Map<string, TagRow>,
  nextTagPos: { value: number },
  mutations: LocalMutation[],
  ops: OutboxOp[],
  queuedAt: { value: number },
): string[] {
  const tagIDs: string[] = [];
  for (const rawName of tagNames) {
    const trimmed = rawName.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    let tag = liveTags.get(key);
    if (!tag) {
      const id = newId("tag");
      const pos = nextTagPos.value++;
      const fields: Record<string, unknown> = { name: trimmed, color: null, position: pos };
      tag = { id, name: trimmed, color: null, position: pos };
      liveTags.set(key, tag);
      mutations.push({ entity: "tag", action: "put", id, row: tag });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "tag",
        id,
        fields,
        queuedAt: queuedAt.value++,
      });
    }
    if (!tagIDs.includes(tag.id)) tagIDs.push(tag.id);
  }
  return tagIDs;
}

/**
 * Applies `plan` through `engine` as one undoable batch and records the batch
 * in `ledger`.
 */
export async function applyImportPlan(
  plan: ImportPlan,
  engine: ImportSyncEnginePort,
  ledger: ImportLedgerStore,
  options: { now?: Date } = {},
): Promise<ImportLedgerBatch> {
  await ensureCoreReady();
  const nowDate = options.now ?? new Date();
  const nowIso = nowDate.toISOString();
  const todayYMD = localTodayYMD(nowDate);
  const wallClock = localWallClockTimestamp(nowDate);
  const sourceTag = `import:${plan.source.app}`;

  const batch: ImportLedgerBatch = {
    id: plan.batchID,
    source: plan.source,
    options: plan.options,
    state: "applying",
    startedAt: nowIso,
    finishedAt: null,
    report: plan.report,
    items: [],
    bundle: plan.bundle,
    keptOnUndo: null,
    lastError: null,
    legacy: null,
    fills: null,
  };
  await ledger.save(batch);

  const snapshot = engine.getState().snapshot;
  const mutations: LocalMutation[] = [];
  const ops: OutboxOp[] = [];
  const queuedAt = { value: Date.now() };
  const ledgerItems: ImportLedgerItem[] = [];

  // Track live structure positions so newly imported areas/projects append cleanly.
  const liveAreas = [...snapshot.areas.filter((a) => !a.deletedAt)];
  const liveProjects = [...snapshot.projects.filter((p) => !p.deletedAt)];
  const liveTags = new Map<string, TagRow>();
  for (const tag of snapshot.tags) {
    if (!tag.deletedAt) {
      const key = tag.name.trim().toLowerCase();
      if (!liveTags.has(key)) liveTags.set(key, tag);
    }
  }
  const nextTagPos = { value: snapshot.tags.length };

  // 1. Areas
  for (const area of plan.areas) {
    if (area.action === "create") {
      const position = nextStructurePosition(liveAreas);
      const fields: Record<string, unknown> = {
        title: area.title,
        context: area.notes ?? null,
        emoji: area.emoji ?? null,
        position,
      };
      const row: AreaRow = {
        id: area.septenaID,
        title: area.title,
        context: area.notes ?? null,
        emoji: area.emoji ?? null,
        position,
      };
      liveAreas.push(row);
      mutations.push({ entity: "area", action: "put", id: area.septenaID, row });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "area",
        id: area.septenaID,
        fields,
        queuedAt: queuedAt.value++,
      });
    }
    ledgerItems.push({
      entity: "area",
      sourceId: area.sourceId,
      septenaID: area.septenaID,
      action: area.action,
      fingerprint: area.action === "create" ? clampedTitle("area", area.title) : null,
    });
  }

  // 2. Projects
  for (const project of plan.projects) {
    if (project.action === "create") {
      const siblings = liveProjects.filter(
        (p) => p.status === "active" && (p.area ?? null) === (project.areaSeptenaID ?? null),
      );
      const position = nextStructurePosition(siblings);
      const completedAt = project.status !== "active" ? wallClock : null;
      const fields: Record<string, unknown> = {
        title: project.title,
        status: project.status,
        area: project.areaSeptenaID ?? null,
        notes: project.notes ?? null,
        created: todayYMD,
        completedAt,
        position,
      };
      const row: ProjectRow = {
        id: project.septenaID,
        title: project.title,
        status: project.status,
        area: project.areaSeptenaID ?? null,
        notes: project.notes ?? null,
        created: todayYMD,
        completedAt,
        position,
      };
      liveProjects.push(row);
      mutations.push({ entity: "project", action: "put", id: project.septenaID, row });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "project",
        id: project.septenaID,
        fields,
        queuedAt: queuedAt.value++,
      });
    }
    ledgerItems.push({
      entity: "project",
      sourceId: project.sourceId,
      septenaID: project.septenaID,
      action: project.action,
      fingerprint: project.action === "create" ? clampedTitle("project", project.title) : null,
    });
  }

  // 3. Headings (before tasks so member tasks link to them)
  const headingIDBySource = new Map<string, string>();
  for (const heading of plan.headings) {
    const id = newId("w");
    headingIDBySource.set(heading.sourceId, id);
    const fields: Record<string, unknown> = {
      title: heading.title,
      status: "open",
      kind: "heading",
      heading: null,
      area: null,
      project: heading.projectSeptenaID,
      notes: null,
      today: false,
      todaySetOn: null,
      starred: false,
      scheduled: null,
      deadline: null,
      position: heading.position,
      created: todayYMD,
      createdAt: nowIso,
      touchedAt: nowIso,
      source: sourceTag,
      sourceClient: "web",
      addedVia: "import",
    };
    const row: TaskRow = { id, title: heading.title, status: "open", ...fields };
    const clampedRow = clampCeilingFields("task", row) as TaskRow;
    mutations.push({ entity: "task", action: "put", id, row });
    ops.push({
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id,
      fields,
      queuedAt: queuedAt.value++,
    });
    ledgerItems.push({
      entity: "heading",
      sourceId: heading.sourceId,
      septenaID: id,
      action: "create",
      fingerprint: taskFingerprint(clampedRow),
    });
  }

  // 4. Tasks (+ checklists, tags, refs)
  const trashedTaskRows: TaskRow[] = [];
  for (const task of plan.tasks) {
    const id = newId("w");
    const resolvedHeading =
      (task.headingSourceId ? headingIDBySource.get(task.headingSourceId) : null) ??
      task.existingHeadingID ??
      null;
    const tagIDs = resolveTagIds(task.tags, liveTags, nextTagPos, mutations, ops, queuedAt);

    const rec = task.recurrence;
    const recAfter = rec ? Boolean(rec.afterCompletion) : false;
    const recAnchor = rec && !recAfter ? (task.scheduled ?? todayYMD) : null;
    const recMissed = rec && !recAfter ? "keepOneOpen" : null;
    const scheduled = task.scheduled ?? (rec && !recAfter ? recAnchor : null);

    const completedAt = task.status === "done" || task.status === "cancelled" ? wallClock : null;
    const dropReason = task.status === "cancelled" ? "user" : null;

    const fields: Record<string, unknown> = {
      title: task.title,
      status: task.status,
      kind: null,
      heading: resolvedHeading,
      area: task.projectSeptenaID ? null : (task.areaSeptenaID ?? null),
      project: task.projectSeptenaID ?? null,
      notes: task.notes ?? null,
      today: Boolean(task.today),
      todaySetOn: task.today ? todayYMD : null,
      starred: Boolean(task.starred),
      scheduled,
      deadline: task.deadline ?? null,
      position: task.position,
      tags: tagIDs.length > 0 ? tagIDs : null,
      reminderAt: task.reminder ? task.reminder.fireAt : null,
      reminderMode: task.reminder ? task.reminder.mode : null,
      recurrenceUnit: rec ? rec.unit : null,
      recurrenceInterval: rec ? Math.max(1, rec.interval) : null,
      recurrenceAfterCompletion: rec ? recAfter : false,
      recurrenceMissed: recMissed,
      recurrenceMissedFrom: recMissed ? recAnchor : null,
      recurrencePaused: false,
      recurrenceSeriesID: rec ? id : null,
      recurrenceAnchorDate: recAnchor,
      recurrenceWeekdays: rec?.weekdays ?? null,
      recurrenceMonthDay: rec?.monthDay ?? null,
      recurrenceOrdinalWeekday: rec?.ordinalWeekday ?? null,
      completedAt,
      dropReason,
      created: todayYMD,
      createdAt: nowIso,
      touchedAt: nowIso,
      source: sourceTag,
      sourceClient: "web",
      addedVia: "import",
    };

    const row: TaskRow = { id, title: task.title, status: task.status, ...fields };
    const clampedRow = clampCeilingFields("task", row) as TaskRow;
    mutations.push({ entity: "task", action: "put", id, row });
    ops.push({
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id,
      fields,
      queuedAt: queuedAt.value++,
    });

    if (task.trashed) {
      trashedTaskRows.push(row);
    }

    // Checklist items
    task.checklist.forEach((item, idx) => {
      const chkId = newId("chk");
      const chkFields: Record<string, unknown> = {
        taskId: id,
        title: item.title,
        checked: Boolean(item.done),
        checkedAt: item.done ? nowIso : null,
        position: idx,
        createdAt: nowIso,
      };
      const chkRow: ChecklistItemRow = {
        id: chkId,
        taskId: id,
        title: item.title,
        ...chkFields,
      };
      mutations.push({ entity: "checklistItem", action: "put", id: chkId, row: chkRow });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "checklistItem",
        id: chkId,
        fields: chkFields,
        queuedAt: queuedAt.value++,
      });
    });

    // Task references (validated & normalized via shared Rust WASM core)
    const seenRefKeys = new Set<string>();
    task.refs.forEach((ref, idx) => {
      try {
        const parsed = parseRef(ref.key.trim());
        if (seenRefKeys.has(parsed.key)) return;
        seenRefKeys.add(parsed.key);
        const refId = taskRefId(id, parsed.key, 0);
        const snap: RefSnapshot = {
          ...(ref.snapshot?.title ? { title: ref.snapshot.title } : { title: parsed.rawId }),
          ...(ref.snapshot?.subtitle ? { subtitle: ref.snapshot.subtitle } : {}),
          ...(ref.snapshot?.date ? { date: ref.snapshot.date } : {}),
          ...(ref.snapshot?.url ? { url: ref.snapshot.url } : parsed.url ? { url: parsed.url } : {}),
          ...(ref.snapshot?.rawId ? { rawId: ref.snapshot.rawId } : { rawId: parsed.rawId }),
          ...(ref.snapshot?.account ? { account: ref.snapshot.account } : {}),
        };
        const role = ref.role ?? "about";
        const refFields: Record<string, unknown> = {
          taskId: id,
          key: parsed.key,
          role,
          snapshot: snap,
          position: idx,
          createdAt: nowIso,
        };
        const refRow: TaskRefRow = {
          id: refId,
          taskId: id,
          key: parsed.key,
          kind: parsed.kind,
          role,
          snapshot: snap,
          position: idx,
          createdAt: nowIso,
        };
        mutations.push({ entity: "taskRef", action: "put", id: refId, row: refRow });
        ops.push({
          clientOpId: newClientOpId(),
          op: "upsert",
          entity: "taskRef",
          id: refId,
          fields: refFields,
          queuedAt: queuedAt.value++,
        });
      } catch {
        // Ignore unparseable ref keys on apply (planner already handled sourceURL fallback).
      }
    });

    ledgerItems.push({
      entity: "task",
      sourceId: task.sourceId,
      septenaID: id,
      action: "create",
      fingerprint: taskFingerprint(clampedRow),
    });
  }

  try {
    await engine.commitImportBatch(mutations, ops);
    if (trashedTaskRows.length > 0) {
      const trashMutations: LocalMutation[] = [];
      const trashOps: OutboxOp[] = [];
      for (const row of trashedTaskRows) {
        trashMutations.push({
          entity: "task",
          action: "put",
          id: row.id,
          row: { ...row, deletedAt: nowIso },
        });
        trashOps.push({
          clientOpId: newClientOpId(),
          op: "delete",
          entity: "task",
          id: row.id,
          queuedAt: queuedAt.value++,
        });
      }
      await engine.commitImportBatch(trashMutations, trashOps);
    }
  } catch (err) {
    batch.state = "partial";
    batch.finishedAt = new Date().toISOString();
    batch.lastError = err instanceof Error ? err.message : String(err);
    await ledger.save(batch);
    throw err;
  }

  batch.items = ledgerItems;
  batch.state = "applied";
  batch.finishedAt = new Date().toISOString();
  await ledger.save(batch);
  return batch;
}

// ---- Fill in (I5) ----

export function computeFillTargets(
  batch: ImportLedgerBatch,
  snapshot: StoreSnapshot,
): ImportFillTarget[] {
  if (batch.legacy) return [];
  if (batch.state !== "applied" && batch.state !== "partial") return [];
  if (batch.fills && batch.fills.length > 0) return [];

  const written = new Set(
    batch.report.fields.filter((f) => f.disposition === "mapped").map((f) => f.field),
  );
  const bundleTasks = new Map(batch.bundle.tasks.map((t) => [t.sourceId, t]));
  const tasksById = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const tasksWithChecklist = new Set(
    snapshot.checklistItems.filter((c) => !c.deletedAt).map((c) => c.taskId),
  );

  const out: ImportFillTarget[] = [];
  for (const item of batch.items) {
    if (item.entity !== "task" || item.action !== "create") continue;
    const source = bundleTasks.get(item.sourceId);
    if (!source) continue;
    const row = tasksById.get(item.septenaID);
    let current: ImportFillCurrent | null = null;
    if (row && !row.deletedAt) {
      current = {
        hasChecklist: tasksWithChecklist.has(row.id),
        hasTags: Array.isArray(row.tags) && row.tags.length > 0,
        starred: Boolean(row.starred),
      };
    }
    const decision = decideImportFill(
      {
        checklistCount: source.checklist?.length ?? 0,
        tagCount: source.tags?.length ?? 0,
        starred: source.starred === true,
      },
      current,
      written,
    );
    if (!hasAnyImportFill(decision)) continue;
    out.push({
      taskID: item.septenaID,
      checklist: decision.checklist ? (source.checklist ?? []) : [],
      tags: decision.tags ? (source.tags ?? []) : [],
      starred: decision.star,
    });
  }
  return out;
}

export function previewImportFill(
  batch: ImportLedgerBatch,
  snapshot: StoreSnapshot,
  now: Date = new Date(),
): ImportFillRecord {
  const targets = computeFillTargets(batch, snapshot);
  return {
    date: now.toISOString(),
    checklists: targets.filter((t) => t.checklist.length > 0).length,
    tags: targets.filter((t) => t.tags.length > 0).length,
    stars: targets.filter((t) => t.starred).length,
  };
}

export async function applyImportFill(
  batchID: string,
  engine: ImportSyncEnginePort,
  ledger: ImportLedgerStore,
  options: { now?: Date } = {},
): Promise<ImportFillRecord> {
  const batch = await ledger.load(batchID);
  if (!batch) throw new ImportError("batchNotFound");
  const nowDate = options.now ?? new Date();
  const nowIso = nowDate.toISOString();
  const snapshot = engine.getState().snapshot;
  const targets = computeFillTargets(batch, snapshot);
  const record: ImportFillRecord = {
    date: nowIso,
    checklists: targets.filter((t) => t.checklist.length > 0).length,
    tags: targets.filter((t) => t.tags.length > 0).length,
    stars: targets.filter((t) => t.starred).length,
  };
  if (isImportFillRecordEmpty(record)) return record;

  const tasksById = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const liveTags = new Map<string, TagRow>();
  for (const tag of snapshot.tags) {
    if (!tag.deletedAt) {
      const key = tag.name.trim().toLowerCase();
      if (!liveTags.has(key)) liveTags.set(key, tag);
    }
  }
  const nextTagPos = { value: snapshot.tags.length };
  const mutations: LocalMutation[] = [];
  const ops: OutboxOp[] = [];
  const queuedAt = { value: Date.now() };

  for (const target of targets) {
    const task = tasksById.get(target.taskID);
    if (!task || task.deletedAt) continue;

    target.checklist.forEach((item, idx) => {
      const chkId = newId("chk");
      const chkFields: Record<string, unknown> = {
        taskId: task.id,
        title: item.title,
        checked: Boolean(item.done),
        checkedAt: item.done ? nowIso : null,
        position: idx,
        createdAt: nowIso,
      };
      mutations.push({
        entity: "checklistItem",
        action: "put",
        id: chkId,
        row: { id: chkId, taskId: task.id, title: item.title, ...chkFields },
      });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "checklistItem",
        id: chkId,
        fields: chkFields,
        queuedAt: queuedAt.value++,
      });
    });

    const patch: Record<string, unknown> = {};
    if (target.tags.length > 0) {
      const tagIDs = resolveTagIds(target.tags, liveTags, nextTagPos, mutations, ops, queuedAt);
      if (tagIDs.length > 0) patch.tags = tagIDs;
    }
    if (target.starred) patch.starred = true;

    if (Object.keys(patch).length > 0) {
      patch.touchedAt = nowIso;
      mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, ...patch } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id: task.id,
        fields: patch,
        queuedAt: queuedAt.value++,
      });
    }
  }

  await engine.commitImportBatch(mutations, ops);
  batch.fills = [...(batch.fills ?? []), record];
  await ledger.save(batch);
  return record;
}

// ---- Undo ----

/**
 * Soft-deletes (to Recently Deleted) everything the batch created that the user
 * has not touched. Never purges, never deletes a merged container, never
 * deletes a container that now holds the user's own rows.
 */
export async function undoImportBatch(
  batchID: string,
  engine: ImportSyncEnginePort,
  ledger: ImportLedgerStore,
  options: { now?: Date } = {},
): Promise<ImportUndoResult> {
  const batch = await ledger.load(batchID);
  if (!batch) throw new ImportError("batchNotFound");
  if (batch.legacy) throw new ImportError("legacyBatchNotUndoable");
  if (batch.state === "undone") {
    return { deleted: 0, keptEdited: 0, keptNonEmpty: 0 };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const snapshot = engine.getState().snapshot;
  const tasksById = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const projectsById = new Map(snapshot.projects.map((p) => [p.id, p]));
  const areasById = new Map(snapshot.areas.map((a) => [a.id, a]));

  const created = batch.items.filter((i) => i.action === "create");
  const createdIDs = new Set(created.map((i) => i.septenaID));
  const kept: string[] = [];
  const keptSet = new Set<string>();
  const deletedTaskIDs = new Set<string>();

  const result: ImportUndoResult = { deleted: 0, keptEdited: 0, keptNonEmpty: 0 };
  const mutations: LocalMutation[] = [];
  const ops: OutboxOp[] = [];
  let queuedAt = Date.now();

  // Tasks first, headings after (deleting a heading dissolves its members).
  for (const entity of ["task", "heading"] as const) {
    for (const item of created) {
      if (item.entity !== entity) continue;
      const row = tasksById.get(item.septenaID);
      if (!row || row.deletedAt) continue;
      if (taskFingerprint(row) === item.fingerprint) {
        mutations.push({
          entity: "task",
          action: "put",
          id: row.id,
          row: { ...row, deletedAt: nowIso },
        });
        ops.push({
          clientOpId: newClientOpId(),
          op: "delete",
          entity: "task",
          id: row.id,
          queuedAt: queuedAt++,
        });
        deletedTaskIDs.add(row.id);
        result.deleted += 1;
      } else {
        result.keptEdited += 1;
        kept.push(item.septenaID);
        keptSet.add(item.septenaID);
      }
    }
  }

  const remainingLiveTasks = snapshot.tasks.filter(
    (t) => !t.deletedAt && !deletedTaskIDs.has(t.id),
  );
  const liveProjects = snapshot.projects.filter((p) => !p.deletedAt);

  for (const item of created) {
    if (item.entity !== "project") continue;
    const project = projectsById.get(item.septenaID);
    if (!project || project.deletedAt) continue;
    const holdsUserTasks = remainingLiveTasks.some(
      (t) => t.project === item.septenaID && !createdIDs.has(t.id),
    );
    if (holdsUserTasks) {
      result.keptNonEmpty += 1;
      kept.push(item.septenaID);
      keptSet.add(item.septenaID);
      continue;
    }
    if (project.title !== item.fingerprint) {
      result.keptEdited += 1;
      kept.push(item.septenaID);
      keptSet.add(item.septenaID);
      continue;
    }
    mutations.push({ entity: "project", action: "delete", id: project.id });
    ops.push({
      clientOpId: newClientOpId(),
      op: "delete",
      entity: "project",
      id: project.id,
      queuedAt: queuedAt++,
    });
    result.deleted += 1;
  }

  for (const item of created) {
    if (item.entity !== "area") continue;
    const area = areasById.get(item.septenaID);
    if (!area || area.deletedAt) continue;
    const holdsTasks = remainingLiveTasks.some(
      (t) => t.area === item.septenaID && !createdIDs.has(t.id),
    );
    const holdsProjects = liveProjects.some(
      (p) =>
        p.area === item.septenaID && (!createdIDs.has(p.id) || keptSet.has(p.id)),
    );
    if (holdsTasks || holdsProjects) {
      result.keptNonEmpty += 1;
      kept.push(item.septenaID);
      keptSet.add(item.septenaID);
      continue;
    }
    if (area.title !== item.fingerprint) {
      result.keptEdited += 1;
      kept.push(item.septenaID);
      keptSet.add(item.septenaID);
      continue;
    }
    mutations.push({ entity: "area", action: "delete", id: area.id });
    ops.push({
      clientOpId: newClientOpId(),
      op: "delete",
      entity: "area",
      id: area.id,
      queuedAt: queuedAt++,
    });
    result.deleted += 1;
  }

  if (mutations.length > 0 || ops.length > 0) {
    await engine.commitImportBatch(mutations, ops);
  }

  batch.state = "undone";
  batch.keptOnUndo = kept;
  await ledger.save(batch);
  return result;
}
