import { ApiError, SeptenaApiClient } from "../api/client.ts";
import {
  applyDateAction,
  callCore,
  checkPullPage,
  checklistOccurrenceId,
  ensureCoreReady,
  localTodayYMD,
  localUtcOffsetSeconds,
  localWallClockTimestamp,
  nextOccurrenceDates,
  nextScheduledDate,
  occurrenceId,
  parseRef,
  planPullRow,
  planPushResponse,
  shiftReminderForRecurrence,
  shiftReminderOnReschedule,
  shouldFade,
  taskRefId,
} from "../core/index.ts";
import { evaluateConversation, groupTurnsByTask } from "../conversation.ts";
import { replacingBrief } from "../containerNotes.ts";
import { resolveDo } from "../doing.ts";
import { fadeInput, isProposal, type FadeClock } from "../fade.ts";
import { nextStructurePosition } from "../listOrder.ts";
import { ATTACHMENTS_NOT_IN_PLAN, clampCeilingFields, clampText, isQuietRejection } from "../ceilings.ts";
import { FILE_UPSELL_ID } from "../plans.ts";
import { clearWaitingFields, isAssignedToOther, projectShareOf, setWaitingFields, sharedWaitingTarget, waitingName } from "../waiting.ts";
import {
  needsFixedRepeatPrompt,
  planFixedSeriesRebase,
  type RescheduleMode,
} from "../fixedRepeat.ts";
import {
  AccountSwitchReplaceFailedError,
  AccountSwitchRequiredError,
  decideAccountSwitch,
  type AccountSwitchSummary,
} from "./accountSwitch.ts";
import { clearStarterMark, readStarterMark, starterTasksToAdd, starterToDrop } from "./starterOnSignIn.ts";
import { LocalStore, pendingFieldsFor, turnSyntheticId, type LocalMutation } from "../store/db.ts";
import type { ParsedBackupPreview, BackupAttachment } from "../export.ts";
import type {
  AreaRow,
  AttachmentRow,
  ChecklistItemRow,
  ConvoRow,
  DoSessionRow,
  LevelOffer,
  MissedRepeatBehavior,
  NotSyncedItem,
  OrdinalWeekday,
  OutboxOp,
  ProjectChecklistMode,
  ProjectRow,
  StoreSnapshot,
  SyncedEntity,
  TagRow,
  TaskRefRow,
  TaskAddedVia,
  TaskRow,
  TurnRow,
  AgentAnswer,
  WireTurn,
} from "../types.ts";

// Full WB2 sync engine & mutator boundary (docs/WEB_CLIENT_SPEC.md §6, SEPTENA_BACKEND.md §6).
// - Mutators are the single write path: optimistic local IndexedDB write + queued outbox op.
// - Every task rule (dates, recurrence spawning, reminder shifting, reference normalization)
//   and every sync decision (checkPullPage, planPullRow, planPushResponse) runs through the
//   shared Rust WASM core — zero duplicated logic in TypeScript.

export { needsFixedRepeatPrompt, type RescheduleMode };

export interface SyncState {
  snapshot: StoreSnapshot;
  online: boolean;
  syncing: boolean;
  liveConnected: boolean;
  lastError: string | null;
  notSynced: NotSyncedItem[];
  /**
   * The upsell moment the server named when it refused a sync (HTTP 402,
   * `upsell` in the body), or null. The app shows its
   * registry line and opens the plan sheet from it (#681).
   */
  upsell: string | null;
  /**
   * What produced the latest snapshot: "local" for a write made in this tab,
   * "sync" for everything else (a pull, another tab, a load). The task list
   * reads it to tell its own leaves from remote ones
   * (docs/TASK_LEAVE_MOTION_SPEC.md §6).
   */
  snapshotOrigin: "local" | "sync";
}

/** What a completion replaced, so its undo restores exactly that. */
export interface CompletionReceipt {
  before: Array<{ task: TaskRow; convo: ConvoRow | null; checklistPatch?: Record<string, unknown> }>;
  spawnedTaskIds: string[];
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

const EMPTY_SNAPSHOT: StoreSnapshot = {
  tasks: [],
  areas: [],
  projects: [],
  checklistItems: [],
  tags: [],
  taskRefs: [],
  convos: [],
  turns: [],
  attachments: [],
  doSessions: [],
  settings: {},
  statDays: [],
  levelOffers: [],
  agentRuns: [],
  outbox: [],
  cursor: 0,
  userId: null,
  lastSyncedAt: null,
};

const SYNCED_ENTITY_SET = new Set<string>([
  "task",
  "area",
  "project",
  "checklistItem",
  "tag",
  "taskRef",
  "convo",
  "attachment",
  "doSession",
  "setting",
]);

function isSyncedEntity(e: string): e is SyncedEntity {
  return SYNCED_ENTITY_SET.has(e);
}

export class WebSyncEngine {
  readonly api: SeptenaApiClient;
  readonly store: LocalStore;

  private state: SyncState;
  private listeners = new Set<(s: SyncState) => void>();
  private ws: WebSocket | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private wsRetryMs = 2000;
  private channel: BroadcastChannel | null = null;
  private syncScheduled = false;
  private running = false;
  private stopped = false;
  /** The account and app day the fade pass last ran for in this tab. */
  private lastFadePass: string | null = null;
  /** Local mode (ADR 0077): no account. Writes go to the store and the outbox; nothing syncs. */
  private localOnly = false;

  constructor(api: SeptenaApiClient, store = new LocalStore()) {
    this.api = api;
    this.store = store;
    this.state = {
      snapshot: EMPTY_SNAPSHOT,
      online: typeof navigator === "undefined" ? true : navigator.onLine,
      syncing: false,
      liveConnected: false,
      lastError: null,
      notSynced: [],
      upsell: null,
      snapshotOrigin: "sync",
    };
  }

  getState(): SyncState {
    return this.state;
  }

  onReviewAlert?: (id: string, title: string) => void;

  subscribe(fn: (s: SyncState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit(patch: Partial<SyncState>): void {
    if (patch.snapshot && !patch.snapshotOrigin) patch = { ...patch, snapshotOrigin: "sync" };
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  async loadFromDisk(): Promise<StoreSnapshot> {
    await ensureCoreReady();
    const snapshot = await this.store.loadSnapshot();
    this.emit({ snapshot });
    return snapshot;
  }

  /**
   * What a session for `userId` would remove from this device, or null when
   * `start` may go on without asking (same account, no stored account, or
   * nothing local to lose). Call it before `start`; on a summary, ask the user
   * and pass `replaceOtherAccount` only when they chose Replace (#575).
   */
  async accountSwitchSummary(userId: string): Promise<AccountSwitchSummary | null> {
    await ensureCoreReady();
    const existing = await this.store.loadSnapshot();
    this.emit({ snapshot: existing });
    const decision = decideAccountSwitch(existing, userId);
    return decision.kind === "ask" ? decision.summary : null;
  }

  /** True in local mode: the device has no account and never syncs (ADR 0077). */
  get isLocal(): boolean {
    return this.localOnly;
  }

  /**
   * Local mode (ADR 0077): the full task app on this device with no account.
   * Every write lands in the store and queues in the outbox as on a signed-in
   * device, but the engine never syncs. The device stores no account id, so
   * the first `start(userId)` keeps every row and sends the outbox to the
   * account (`decideAccountSwitch` "keep"). Fails closed on a device that
   * holds an account's data: those rows belong to that account.
   */
  async startLocal(): Promise<void> {
    this.stop();
    await ensureCoreReady();
    const existing = await this.store.loadSnapshot();
    if (existing.userId) throw new Error("This device holds an account's tasks; local mode needs an empty account id.");
    this.localOnly = true;
    this.emit({ snapshot: existing, lastError: null, syncing: false, liveConnected: false, upsell: null });
    if (typeof window !== "undefined" && "BroadcastChannel" in window && !this.channel) {
      this.channel = new BroadcastChannel("septena-web");
      this.channel.onmessage = () => {
        void this.reloadFromDisk("local");
      };
    }
    await this.runFadePassIfDue();
  }

  /** The daily passes that a sync runs, for local mode, which never syncs (day rollover). */
  async runLocalDailyPasses(): Promise<void> {
    if (!this.localOnly) return;
    await this.runFadePassIfDue();
  }

  async start(userId: string, options: { replaceOtherAccount?: boolean } = {}): Promise<void> {
    this.stopped = false;
    this.localOnly = false;
    await ensureCoreReady();
    const existing = await this.store.loadSnapshot();
    const decision = decideAccountSwitch(existing, userId);
    if (decision.kind === "ask" && !options.replaceOtherAccount) {
      // Fails closed: another account's tasks stay until the user confirms.
      this.stopped = true;
      throw new AccountSwitchRequiredError(decision.summary);
    }
    if (decision.kind !== "keep") {
      try {
        await this.store.clearAll();
        clearStarterMark();
      } catch {
        this.stopped = true;
        throw new AccountSwitchReplaceFailedError();
      }
    }
    await this.store.setUserId(userId);
    const snapshot = await this.store.loadSnapshot();
    this.emit({ snapshot, lastError: null });

    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("offline", this.onOffline);
      if ("BroadcastChannel" in window && !this.channel) {
        this.channel = new BroadcastChannel("septena-web");
        this.channel.onmessage = () => {
          void this.reloadFromDisk("sync");
        };
      }
    }

    await this.syncNow();
    this.connectLiveSocket();
  }

  stop(): void {
    this.stopped = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("offline", this.onOffline);
    }
    this.closeLiveSocket();
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
  }

  /** Set by the app: the server ended this device's session (#1593). */
  onSessionEnded: (() => void) | null = null;

  async signOutAndWipe(): Promise<void> {
    this.stop();
    await this.api.signOut();
    await this.store.clearAll();
    clearStarterMark();
    if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_SHELL_CACHE" });
    }
    this.emit({
      snapshot: EMPTY_SNAPSHOT,
      syncing: false,
      liveConnected: false,
      lastError: null,
      notSynced: [],
      upsell: null,
    });
  }

  async deleteAccountAndWipe(): Promise<void> {
    this.stop();
    await this.api.deleteAccount();
    await this.store.clearAll();
    clearStarterMark();
    if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_SHELL_CACHE" });
    }
    this.emit({
      snapshot: EMPTY_SNAPSHOT,
      syncing: false,
      liveConnected: false,
      lastError: null,
      notSynced: [],
      upsell: null,
    });
  }

  /**
   * Settings ▸ Privacy & Data ▸ Clear reflection stats (#818): the server
   * deletes its stat_days rows, then the local mirror empties. Tasks stay.
   */
  async clearReflectionStats(): Promise<void> {
    await this.api.clearStats();
    await this.store.replaceStatDays([]);
    await this.reloadFromDisk();
    this.broadcastChange();
  }

  /** Allow or Not now on a level offer (ADR 0098). The server decides; the row
   *  leaves here at once and on the other devices with their next pull. */
  async answerLevelOffer(offer: LevelOffer, answer: "allow" | "not_now"): Promise<"saved" | "ended"> {
    const result = await this.api.answerLevelOffer(offer.connection, offer.id, answer);
    await this.store.removeLevelOffer(offer.id);
    await this.reloadFromDisk();
    this.broadcastChange();
    void this.syncNow();
    return result;
  }

  /** Retries a failed agent start (`POST /v1/tasks/:id/runs/:runId/retry`, #1914). */
  async retryAgentRun(taskId: string, runId: string): Promise<"ok" | "paused" | "stopped" | "stale"> {
    const result = await this.api.retryAgentRun(taskId, runId);
    if (result.status === "ok") {
      await this.store.upsertAgentRun(result.run);
      await this.reloadFromDisk();
      this.broadcastChange();
      void this.syncNow();
      return "ok";
    }
    if (result.status === "stale") void this.syncNow();
    return result.status;
  }

  clearNotSynced(): void {
    this.emit({ notSynced: [] });
  }

  private onOnline = () => {
    this.emit({ online: true, lastError: null });
    void this.syncNow();
    this.connectLiveSocket();
  };

  private onOffline = () => {
    this.emit({ online: false, liveConnected: false });
    this.closeLiveSocket();
  };

  private async reloadFromDisk(origin: SyncState["snapshotOrigin"] = "local"): Promise<void> {
    const snapshot = await this.store.loadSnapshot();
    this.emit({ snapshot, snapshotOrigin: origin });
  }

  private broadcastChange(): void {
    try {
      this.channel?.postMessage({ type: "updated", at: Date.now() });
    } catch {
      // Ignore closed BroadcastChannel.
    }
  }

  private async commit(mutations: LocalMutation[], ops: OutboxOp[]): Promise<void> {
    // The write boundary clamps titles and notes to the registry ceilings
    // (ADR 0092), so the server's schema never refuses them.
    const clampedMutations = mutations.map((m) =>
      m.row ? { ...m, row: clampCeilingFields(m.entity, m.row) } : m,
    );
    const clampedOps = ops.map((o) => (o.op === "upsert" ? { ...o, fields: clampCeilingFields(o.entity, o.fields) } : o));
    await this.store.commitLocalAndQueue(clampedMutations, clampedOps);
    await this.reloadFromDisk();
    this.broadcastChange();
    this.scheduleSync();
  }

  /**
   * Commits a batch of local mutations and outbox ops in one IndexedDB
   * transaction (used by the import engine for atomic apply / fill / undo).
   */
  async commitImportBatch(mutations: LocalMutation[], ops: OutboxOp[]): Promise<void> {
    if (mutations.length === 0 && ops.length === 0) return;
    await ensureCoreReady();
    await this.commit(mutations, ops);
  }

  // ---- Task mutators ----

  async createTask(input: {
    id?: string;
    title: string;
    notes?: string;
    kind?: "heading" | null;
    heading?: string | null;
    today?: boolean;
    starred?: boolean;
    scheduled?: string | null;
    deadline?: string | null;
    area?: string | null;
    project?: string | null;
    tags?: string[] | null;
    position?: number | null;
    /** How the task was added (ADR 0064). Default "typed". Written once here, never on edits. */
    addedVia?: TaskAddedVia | null;
  }): Promise<TaskRow> {
    await ensureCoreReady();
    const title = input.title.trim();
    if (!title) throw new Error("Task title is required");

    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const id = input.id ?? newId("w");
    const fields: Record<string, unknown> = {
      title,
      status: "open",
      kind: input.kind ?? null,
      heading: input.heading ?? null,
      created: todayYMD,
      createdAt: now,
      touchedAt: now,
      source: "app",
      sourceClient: "web",
      addedVia: input.addedVia === undefined ? "typed" : input.addedVia,
      today: Boolean(input.today),
      todaySetOn: input.today ? todayYMD : null,
      starred: Boolean(input.starred),
      scheduled: input.scheduled ?? null,
      deadline: input.deadline ?? null,
      area: input.area ?? null,
      project: input.project ?? null,
      tags: input.tags ?? null,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      ...(input.position !== undefined ? { position: input.position } : {}),
    };

    const row: TaskRow = { id, title, status: "open", ...fields };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id,
      fields,
      queuedAt: Date.now(),
    };
    await this.commit([{ entity: "task", action: "put", id, row }], [op]);
    return row;
  }

  private buildNextRecurrenceMutations(
    task: TaskRow,
    completedOn: string,
    now: string,
    calendarDay?: string,
  ): { mutations: LocalMutation[]; ops: OutboxOp[]; spawnedTaskId: string | null } {
    if (!task.recurrenceUnit || task.recurrencePaused ||
        (!calendarDay && !task.recurrenceAfterCompletion &&
          (task.recurrenceMissed === "startFresh" || task.recurrenceMissed === "keepEach"))) {
      return { mutations: [], ops: [], spawnedTaskId: null };
    }
    const nextDay = calendarDay ?? nextScheduledDate({
      completedOn,
      scheduled: task.scheduled ?? null,
      logicalScheduled: task.recurrenceAnchorDate ?? null,
      rule: {
        unit: task.recurrenceUnit,
        interval: Math.max(1, task.recurrenceInterval ?? 1),
        afterCompletion: Boolean(task.recurrenceAfterCompletion),
        weekdays: task.recurrenceWeekdays ?? null,
        monthDay: task.recurrenceMonthDay ?? null,
        ordinalWeekday: task.recurrenceOrdinalWeekday ?? null,
      },
    });
    if (!nextDay) return { mutations: [], ops: [], spawnedTaskId: null };

    const newTaskID = occurrenceId(calendarDay ? task.recurrenceSeriesID ?? task.id : task.id, nextDay);
    const dateFields = nextOccurrenceDates(task, nextDay, now);
    const shiftedReminder = shiftReminderForRecurrence({
      sourceReminderAt: task.reminderAt ?? null,
      sourceScheduled: task.scheduled ?? null,
      nextScheduled: nextDay,
    });

    const seriesId = task.recurrenceSeriesID ?? task.id;
    const fields: Record<string, unknown> = {
      title: task.title,
      status: "open",
      area: task.area ?? null,
      project: task.project ?? null,
      heading: task.heading ?? null,
      notes: task.notes ?? null,
      starred: Boolean(task.starred),
      tags: task.tags ?? null,
      startTime: task.startTime ?? null,
      durationMinutes: task.durationMinutes ?? null,
      timeZone: task.timeZone ?? null,
      recurrenceUnit: task.recurrenceUnit,
      recurrenceInterval: Math.max(1, task.recurrenceInterval ?? 1),
      recurrenceAfterCompletion: Boolean(task.recurrenceAfterCompletion),
      recurrenceMissed: task.recurrenceMissed ?? null,
      recurrenceMissedFrom: task.recurrenceMissedFrom ?? null,
      recurrencePaused: false,
      recurrenceSeriesID: seriesId,
      recurrenceAnchorDate: nextDay,
      recurrenceWeekdays: task.recurrenceWeekdays ?? null,
      recurrenceMonthDay: task.recurrenceMonthDay ?? null,
      recurrenceOrdinalWeekday: task.recurrenceOrdinalWeekday ?? null,
      reminderAt: shiftedReminder,
      reminderMode: shiftedReminder ? (task.reminderMode ?? "floating") : null,
      created: completedOn,
      createdAt: now,
      touchedAt: now,
      source: "app",
      sourceClient: "web",
      // The next occurrence keeps how its series was added: it is the same task, not a new add.
      addedVia: task.addedVia ?? null,
      ...dateFields,
    };

    const row: TaskRow = { id: newTaskID, title: task.title, status: "open", ...fields };
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [{ entity: "task", action: "put", id: newTaskID, row }];
    const ops: OutboxOp[] = [
      {
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id: newTaskID,
        fields,
        queuedAt,
      },
    ];

    // Carry checklist items (unchecked) via WASM checklistOccurrenceId.
    const items = this.state.snapshot.checklistItems
      .filter((c) => !c.deletedAt && c.taskId === task.id)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    items.forEach((item, index) => {
      const nextItemId = checklistOccurrenceId(newTaskID, index, item.id);
      const itemFields: Record<string, unknown> = {
        taskId: newTaskID,
        title: item.title,
        checked: false,
        checkedAt: null,
        position: item.position ?? index,
        createdAt: now,
      };
      const nextItemRow: ChecklistItemRow = { id: nextItemId, taskId: newTaskID, title: item.title, ...itemFields };
      mutations.push({ entity: "checklistItem", action: "put", id: nextItemId, row: nextItemRow });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "checklistItem",
        id: nextItemId,
        fields: itemFields,
        queuedAt: queuedAt + index + 1,
      });
    });

    // Carry `about` references onto the next occurrence.
    const aboutRefs = this.state.snapshot.taskRefs.filter(
      (r) => !r.deletedAt && r.taskId === task.id && (r.role ?? "about") === "about",
    );
    aboutRefs.forEach((ref, index) => {
      const nextRefId = taskRefId(newTaskID, ref.key, 0);
      const refFields: Record<string, unknown> = {
        taskId: newTaskID,
        key: ref.key,
        role: "about",
        snapshot: ref.snapshot ?? null,
        position: ref.position ?? index,
        createdAt: now,
      };
      const nextRefRow: TaskRefRow = { id: nextRefId, taskId: newTaskID, key: ref.key, kind: ref.kind, ...refFields };
      mutations.push({ entity: "taskRef", action: "put", id: nextRefId, row: nextRefRow });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "taskRef",
        id: nextRefId,
        fields: refFields,
        queuedAt: queuedAt + items.length + index + 2,
      });
    });

    return { mutations, ops, spawnedTaskId: newTaskID };
  }

  private windowPending: Promise<void> | null = null;

  reconcileRepeatWindows(): Promise<void> {
    if (this.windowPending) return this.windowPending;
    this.windowPending = this.advanceRepeatWindows().finally(() => { this.windowPending = null; });
    return this.windowPending;
  }

  private async advanceRepeatWindows(): Promise<void> {
    await ensureCoreReady();
    const now = new Date();
    const stamp = now.toISOString();
    const snap = this.state.snapshot;
    const ids = new Set(snap.tasks.map((task) => task.id));
    const groups = new Map<string, TaskRow[]>();
    const slot = (task: TaskRow) => task.recurrenceAnchorDate ?? task.scheduled ?? "";
    for (const row of snap.tasks) {
      if (row.deletedAt || row.kind === "heading" || !row.recurrenceMissed || !row.recurrenceUnit) continue;
      const series = row.recurrenceSeriesID ?? row.id;
      const members = groups.get(series) ?? [];
      members.push(row);
      groups.set(series, members);
    }
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    for (const [id, members] of groups) {
      const head = members.reduce((latest, candidate) =>
        slot(candidate) > slot(latest) || (slot(candidate) === slot(latest) && candidate.id > latest.id) ? candidate : latest);
      if (this.isChecklistItem(head) || head.status === "cancelled" || head.recurrencePaused || head.recurrenceAfterCompletion ||
          (head.recurrenceMissed !== "startFresh" && head.recurrenceMissed !== "keepEach") || !slot(head)) continue;

      const local = new Intl.DateTimeFormat("sv-SE", {
        timeZone: head.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        dateStyle: "short", timeStyle: "short", hourCycle: "h23",
      }).formatToParts(now);
      const part = (kind: Intl.DateTimeFormatPartTypes) => local.find((value) => value.type === kind)?.value;
      const today = `${part("year")}-${part("month")}-${part("day")}`;
      const plan = callCore<{ create: string[]; expireBefore: string | null }>("recurrenceWindow", {
        mode: head.recurrenceMissed, lastSlot: slot(head), today,
        localTime: `${part("hour")}:${part("minute")}`, startTime: head.startTime,
        rule: {
          unit: head.recurrenceUnit, interval: head.recurrenceInterval ?? 1, afterCompletion: false,
          weekdays: head.recurrenceWeekdays, monthDay: head.recurrenceMonthDay, ordinalWeekday: head.recurrenceOrdinalWeekday,
        },
      });
      const starts = head.recurrenceMissedFrom ?? "";
      for (const day of plan.create) {
        if (day < starts || ids.has(occurrenceId(id, day))) continue;
        const copy = this.buildNextRecurrenceMutations(head, today, stamp, day);
        mutations.push(...copy.mutations);
        ops.push(...copy.ops);
      }
      if (!plan.expireBefore) continue;
      for (const row of members) {
        if (row.status !== "open" || slot(row) < starts || slot(row) >= plan.expireBefore) continue;
        const fields = { status: "repeatExpired" };
        mutations.push({ entity: "task", action: "put", id: row.id, row: { ...row, ...fields } });
        ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "task", id: row.id, fields, queuedAt: Date.now() });
      }
    }
    if (ops.length) await this.commit(mutations, ops);
  }

  /** The rows and ops that complete one task. In Review, completing accepts (docs/REVIEW_SPEC.md §4). */
  private completionWrites(
    task: TaskRow,
    now: string,
    queuedAt: number,
  ): { mutations: LocalMutation[]; ops: OutboxOp[]; spawnedTaskId: string | null; reviewed: ConvoRow | null; checklistPatch?: Record<string, unknown> } {
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];

    if (task.status === "open" && this.isChecklistItem(task)) {
      const fields = callCore<Record<string, unknown>>("checklistCheckPatch", { checked: true });
      mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, ...fields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "task", id: task.id, fields, queuedAt });
      return { mutations, ops, spawnedTaskId: null, reviewed: null, checklistPatch: fields };
    }
    const convo = this.existingConvo(task.id);
    const reviewed = convo.endState === "needs_verify" ? convo : null;
    if (reviewed) {
      const convoFields = { endState: "agent_assisted_done" };
      mutations.push({ entity: "convo", action: "put", id: task.id, row: { ...reviewed, ...convoFields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: task.id, fields: convoFields, queuedAt });
    }

    const fields: Record<string, unknown> = {
      status: "done",
      completedAt: localWallClockTimestamp(),
      touchedAt: now,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    };
    mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, ...fields } });
    ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "task", id: task.id, fields, queuedAt: queuedAt + 1 });

    let spawnedTaskId: string | null = null;
    if (task.recurrenceUnit && !task.recurrencePaused) {
      const nextOcc = this.buildNextRecurrenceMutations(task, localTodayYMD(), now);
      mutations.push(...nextOcc.mutations);
      ops.push(...nextOcc.ops);
      spawnedTaskId = nextOcc.spawnedTaskId;
    }
    return { mutations, ops, spawnedTaskId, reviewed };
  }

  async completeTasks(tasks: TaskRow[]): Promise<CompletionReceipt> {
    const receipt: CompletionReceipt = { before: [], spawnedTaskIds: [] };
    if (tasks.length === 0) return receipt;
    await ensureCoreReady();
    const now = new Date().toISOString();
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    tasks.forEach((row, idx) => {
      const task = this.liveTask(row.id) ?? row;
      if (task.status === "checklistChecked") return;
      const writes = this.completionWrites(task, now, queuedAt + idx * 10);
      mutations.push(...writes.mutations);
      ops.push(...writes.ops);
      receipt.before.push({ task, convo: writes.reviewed, checklistPatch: writes.checklistPatch });
      if (writes.spawnedTaskId) receipt.spawnedTaskIds.push(writes.spawnedTaskId);
    });
    if (mutations.length) await this.commit(mutations, ops);
    return receipt;
  }

  /** Undo of a completion: the task, its place in Review with the note, and the next occurrence. */
  async undoCompletion(receipt: CompletionReceipt): Promise<void> {
    for (const { task, convo, checklistPatch } of receipt.before) {
      if (checklistPatch) {
        const current = this.liveTask(task.id);
        if (current && this.isChecklistItem(current) &&
            Object.entries(checklistPatch).every(([key, value]) => (current[key] ?? null) === value)) {
          await this.patchTask(current, Object.fromEntries(Object.keys(checklistPatch).map((key) => [key, task[key] ?? null])));
        }
        continue;
      }
      await this.patchTask(this.liveTask(task.id) ?? task, {
        status: task.status,
        completedAt: task.completedAt ?? null,
        touchedAt: task.touchedAt ?? null,
        acknowledgedAt: task.acknowledgedAt ?? null,
      });
      if (convo) await this.restoreReview(convo);
    }
    for (const id of receipt.spawnedTaskIds) {
      const spawned = this.liveTask(id);
      if (spawned) await this.deleteTask(spawned);
    }
  }

  private isChecklistItem(task: TaskRow): boolean {
    return Boolean(task.project && task.kind !== "heading" && this.state.snapshot.projects.some(
      (project) => project.id === task.project && !project.deletedAt && project.checklistMode,
    ));
  }

  async toggleTaskDone(task: TaskRow): Promise<CompletionReceipt> {
    const current = this.liveTask(task.id) ?? task;
    if (current.status === "checklistChecked" && this.isChecklistItem(current)) {
      await ensureCoreReady();
      const checklistPatch = callCore<Record<string, unknown>>("checklistCheckPatch", { checked: false });
      await this.patchTask(current, checklistPatch);
      return { before: [{ task: current, convo: null, checklistPatch }], spawnedTaskIds: [] };
    }
    if (task.status !== "done") return this.completeTasks([task]);
    const now = new Date().toISOString();
    await this.patchTask(this.liveTask(task.id) ?? task, {
      status: "open",
      completedAt: null,
      touchedAt: now,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    });
    return { before: [{ task, convo: null }], spawnedTaskIds: [] };
  }

  async cancelTask(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, {
      status: "cancelled",
      completedAt: localWallClockTimestamp(),
      dropReason: "user",
      touchedAt: now,
    });
  }

  async reopenTask(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, {
      status: "open",
      completedAt: null,
      dropReason: null,
      fadedAt: null,
      touchedAt: now,
    });
  }

  /** Keep a task out of the Faded pile. Keeping a proposal accepts it (ADR 0039). */
  async keepFadedTask(task: TaskRow): Promise<void> {
    const now = new Date().toISOString();
    await this.patchTask(this.liveTask(task.id) ?? task, {
      fadedAt: null,
      touchedAt: now,
      deferCount: 0,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    });
  }

  /**
   * Let faded tasks go. Only tasks that are still faded and open: a task that
   * another device kept stays. Returns the rows it dropped.
   */
  async dropFadedTasks(tasks: TaskRow[]): Promise<TaskRow[]> {
    const dropped = tasks
      .map((t) => this.liveTask(t.id))
      .filter((t): t is TaskRow => t !== null && t.status === "open" && !t.deletedAt && Boolean(t.fadedAt));
    await this.patchTasks(dropped, {
      status: "cancelled",
      completedAt: localWallClockTimestamp(),
      dropReason: "faded",
    });
    return dropped;
  }

  /** Undo of Keep and Let Go: puts the rows back in the Faded pile with their own stamps. */
  async restoreFadedTasks(before: TaskRow[]): Promise<void> {
    for (const task of before) {
      await this.patchTask(this.liveTask(task.id) ?? task, {
        status: task.status,
        completedAt: task.completedAt ?? null,
        dropReason: task.dropReason ?? null,
        fadedAt: task.fadedAt ?? null,
        touchedAt: task.touchedAt ?? null,
        deferCount: task.deferCount ?? 0,
        acknowledgedAt: task.acknowledgedAt ?? null,
      });
    }
  }

  /**
   * Waiting On… (REVIEW_SPEC §6): the task waits on `name`. `scheduled` is the
   * day to check back: a day, null for no date, or undefined to keep When.
   */
  async setTaskWaiting(task: TaskRow, name: string, scheduled?: string | null): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const live = this.liveTask(task.id) ?? task;
    await this.patchTask(live, {
      ...setWaitingFields(live, name, localTodayYMD()),
      touchedAt: now,
      ...(isProposal(live) ? { acknowledgedAt: now } : {}),
    });
    if (scheduled === undefined) return;
    const next = this.liveTask(task.id) ?? live;
    if ((next.scheduled ?? null) === scheduled) return;
    await this.setTaskScheduled(next, scheduled);
  }

  private shareForTask(task: TaskRow) {
    const project = task.project ? this.state.snapshot.projects.find((p) => p.id === task.project) : null;
    return projectShareOf(project);
  }

  private taskDatePatch(task: TaskRow, action: Parameters<typeof applyDateAction>[1], today: string, now: string) {
    const patch = applyDateAction(this.taskForCore(task), action, today, now);
    if (patch.timeZone === null && !task.recurrenceAfterCompletion &&
        (task.recurrenceMissed === "startFresh" || task.recurrenceMissed === "keepEach")) {
      delete patch.timeZone;
    }
    return patch;
  }

  private taskForCore(task: TaskRow): TaskRow {
    const share = this.shareForTask(task);
    return { ...task, assignedToOther: isAssignedToOther(task, share) };
  }

  /** Assign To (PROJECT_SHARING_SPEC §8): sets `assignedTo` and optimistically stamps local `assignedBy`/`assignedAt`. */
  async assignTask(task: TaskRow, memberId: string | null): Promise<void> {
    const live = this.liveTask(task.id) ?? task;
    const normalized = memberId && memberId.trim() ? memberId.trim() : null;
    const now = new Date().toISOString();
    const share = this.shareForTask(live);
    const wireFields: Record<string, unknown> = { assignedTo: normalized, touchedAt: now };
    const localRow: TaskRow = {
      ...live,
      ...wireFields,
      assignedBy: normalized && share ? share.me : null,
      assignedAt: normalized && share ? localTodayYMD() : null,
    };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id: live.id,
      fields: wireFields,
      queuedAt: Date.now(),
    };
    await this.commit([{ entity: "task", action: "put", id: live.id, row: localRow }], [op]);
  }

  /** Got It Back: ends manual waiting and/or takes back a shared task you assigned. */
  async clearTaskWaiting(task: TaskRow): Promise<void> {
    const live = this.liveTask(task.id) ?? task;
    const now = new Date().toISOString();
    if (waitingName(live)) {
      await this.patchTask(live, { ...clearWaitingFields(), touchedAt: now });
    }
    const latest = this.liveTask(task.id) ?? live;
    const project = latest.project ? this.state.snapshot.projects.find((p) => p.id === latest.project) : null;
    const share = projectShareOf(project);
    if (share && sharedWaitingTarget(latest, share)) {
      await this.assignTask(latest, share.me);
    }
  }

  async toggleTaskToday(task: TaskRow, mode: RescheduleMode = "makeException"): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const datePatch = this.taskDatePatch(task, { type: "toggleToday", mode }, todayYMD, now);
    if (Object.keys(datePatch).length === 0) return;
    await this.patchTask(task, {
      ...datePatch,
      touchedAt: now,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    });
    if (
      mode === "updateRule" &&
      typeof datePatch.recurrenceAnchorDate === "string" &&
      task.recurrenceUnit &&
      !task.recurrenceAfterCompletion
    ) {
      await this.rebaseFixedSeries(task, datePatch.recurrenceAnchorDate);
    }
  }

  async toggleTaskStar(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, { starred: !task.starred, touchedAt: now });
  }

  async setTaskScheduled(
    task: TaskRow,
    day: string | null,
    mode: RescheduleMode = "makeException",
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const datePatch = day
      ? this.taskDatePatch(task, { type: "scheduleFor", day, mode }, todayYMD, now)
      : this.taskDatePatch(task, { type: "clearWhenDate" }, todayYMD, now);
    if (Object.keys(datePatch).length === 0) return;

    const shiftedReminder = shiftReminderOnReschedule({
      reminderAt: task.reminderAt ?? null,
      oldScheduled: task.scheduled ?? null,
      newScheduled: day,
    });

    await this.patchTask(task, {
      ...datePatch,
      ...(task.reminderAt && shiftedReminder !== task.reminderAt ? { reminderAt: shiftedReminder } : {}),
      touchedAt: now,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    });
    if (
      mode === "updateRule" &&
      typeof datePatch.recurrenceAnchorDate === "string" &&
      task.recurrenceUnit &&
      !task.recurrenceAfterCompletion
    ) {
      await this.rebaseFixedSeries(task, datePatch.recurrenceAnchorDate);
    }
  }

  /**
   * Rebase sibling open occurrences of a fixed repeating series after "Update Schedule"
   * moves the anchor slot (#573, matching Apple `TasksBackend.rebaseFixedSeries`).
   */
  private async rebaseFixedSeries(source: TaskRow, newAnchor: string): Promise<void> {
    if (!source.recurrenceUnit || source.recurrenceAfterCompletion) return;
    const seriesID = source.recurrenceSeriesID ?? source.id;
    const liveSource = this.liveTask(source.id) ?? source;
    if (liveSource.recurrenceSeriesID !== seriesID) {
      await this.patchTask(liveSource, { recurrenceSeriesID: seriesID });
    }
    const updates = planFixedSeriesRebase(
      source,
      this.state.snapshot.tasks,
      newAnchor,
      nextScheduledDate,
    );
    for (const { task: sibling, nextDay } of updates) {
      const shiftedReminder = shiftReminderOnReschedule({
        reminderAt: sibling.reminderAt ?? null,
        oldScheduled: sibling.scheduled ?? null,
        newScheduled: nextDay,
      });
      await this.patchTask(sibling, {
        recurrenceSeriesID: seriesID,
        recurrenceAnchorDate: nextDay,
        scheduled: nextDay,
        ...(sibling.reminderAt && shiftedReminder !== sibling.reminderAt
          ? { reminderAt: shiftedReminder, reminderSnoozedUntil: null, reminderDismissedAt: null }
          : {}),
      });
    }
  }

  async setTaskDeadline(task: TaskRow, day: string | null): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const datePatch = this.taskDatePatch(task, { type: "setDeadline", day }, todayYMD, now);
    if (Object.keys(datePatch).length === 0) return;
    await this.patchTask(task, {
      ...datePatch,
      touchedAt: now,
      ...(task.source === "mcp" && !task.acknowledgedAt ? { acknowledgedAt: now } : {}),
    });
  }

  /** Clear When (`task.clearSchedule`, TASK_DATES_SPEC A6): the When date, the deadline and the pin. */
  async clearTaskWhen(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const datePatch = this.taskDatePatch(task, { type: "clearWhen" }, localTodayYMD(), now);
    if (Object.keys(datePatch).length === 0) return;
    await this.patchTask(task, {
      ...datePatch,
      touchedAt: now,
      ...(task.source === "mcp" && !task.acknowledgedAt ? { acknowledgedAt: now } : {}),
    });
  }

  async setTaskTimeSlot(
    task: TaskRow,
    startTime: string | null,
    durationMinutes: number | null,
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const timeZone = startTime ? Intl.DateTimeFormat().resolvedOptions().timeZone : null;
    const datePatch = this.taskDatePatch(
      task,
      { type: "setTimeSlot", startTime, durationMinutes, timeZone },
      todayYMD,
      now,
    );
    await this.patchTask(task, {
      ...datePatch,
      touchedAt: now,
      ...(task.source === "mcp" && !task.acknowledgedAt ? { acknowledgedAt: now } : {}),
    });
  }

  /**
   * Schedules one or more tasks into an Agenda gap on `day` (`YYYY-MM-DD`,
   * `docs/AGENDA_SCHEDULING_SPEC.md` §5), applying both the day move (when needed)
   * and the time slot cleanly through `applyDateAction`.
   */
  async applyAgendaDrop(
    items: readonly {
      task: TaskRow;
      day: string;
      isToday: boolean;
      startTime: string;
      durationMinutes: number;
    }[],
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const item of items) {
      const live = this.liveTask(item.task.id) ?? item.task;
      let merged: Record<string, unknown> = {};
      let working: TaskRow = live;
      if (item.isToday) {
        if ((live.scheduled != null && live.scheduled !== item.day) || !live.today) {
          const dayPatch = this.taskDatePatch(working, { type: "putOnToday", mode: "makeException" }, todayYMD, now);
          merged = { ...merged, ...dayPatch };
          working = { ...working, ...dayPatch };
        }
      } else if (live.scheduled !== item.day) {
        const dayPatch = this.taskDatePatch(
          working,
          { type: "scheduleFor", day: item.day, mode: "makeException" },
          todayYMD,
          now,
        );
        merged = { ...merged, ...dayPatch };
        working = { ...working, ...dayPatch };
      }
      const timePatch = this.taskDatePatch(
        working,
        {
          type: "setTimeSlot",
          startTime: item.startTime,
          durationMinutes: item.durationMinutes,
          timeZone: live.timeZone ?? timeZone,
        },
        todayYMD,
        now,
      );
      merged = { ...merged, ...timePatch };
      await this.patchTask(live, {
        ...merged,
        touchedAt: now,
        ...(live.source === "mcp" && !live.acknowledgedAt ? { acknowledgedAt: now } : {}),
      });
    }
  }

  /** Restores scheduling & time-slot fields captured before an Agenda drop (undo). */
  async restoreAgendaSchedules(
    snapshots: readonly {
      id: string;
      scheduled: string | null;
      today: boolean;
      todaySetOn: string | null;
      startTime: string | null;
      durationMinutes: number | null;
      timeZone: string | null;
    }[],
  ): Promise<void> {
    const now = new Date().toISOString();
    for (const snap of snapshots) {
      const live = this.liveTask(snap.id);
      if (!live) continue;
      await this.patchTask(live, {
        scheduled: snap.scheduled,
        today: snap.today,
        todaySetOn: snap.todaySetOn,
        startTime: snap.startTime,
        durationMinutes: snap.durationMinutes,
        timeZone: snap.timeZone,
        touchedAt: now,
      });
    }
  }

  async setTaskRecurrence(
    task: TaskRow,
    rule: {
      unit: "day" | "week" | "month" | "year" | null;
      interval?: number;
      afterCompletion?: boolean;
      missed?: MissedRepeatBehavior | null;
      paused?: boolean;
      weekdays?: number[] | null;
      monthDay?: number | null;
      ordinalWeekday?: OrdinalWeekday | null;
    },
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const seriesId = task.recurrenceSeriesID ?? task.id;
    const siblings = this.state.snapshot.tasks.filter(
      (row) => row.id !== task.id && !row.deletedAt && row.recurrenceSeriesID === seriesId,
    );
    if (!rule.unit) {
      await this.patchTasks([task, ...siblings], {
        recurrenceUnit: null,
        recurrenceInterval: null,
        recurrenceAfterCompletion: false,
        recurrenceMissed: null,
        recurrenceMissedFrom: null,
        recurrencePaused: false,
        recurrenceAnchorDate: null,
        recurrenceWeekdays: null,
        recurrenceMonthDay: null,
        recurrenceOrdinalWeekday: null,
        touchedAt: now,
      });
      return;
    }
    const anchor = task.recurrenceAnchorDate ?? task.scheduled ?? todayYMD;
    const afterCompletion = Boolean(rule.afterCompletion);
    const missed = afterCompletion ? null : rule.missed ?? task.recurrenceMissed ?? (!task.recurrenceUnit ? "keepOneOpen" : null);
    const starts = missed === task.recurrenceMissed
      ? task.recurrenceMissedFrom ?? null
      : missed != null && task.recurrenceUnit
        ? nextScheduledDate({
            completedOn: todayYMD,
            scheduled: task.scheduled ?? anchor,
            logicalScheduled: anchor,
            rule: { unit: rule.unit, interval: rule.interval ?? 1, afterCompletion: false,
              weekdays: rule.weekdays, monthDay: rule.monthDay, ordinalWeekday: rule.ordinalWeekday },
          })
        : missed != null ? anchor : null;
    const seriesFields = {
      recurrenceUnit: rule.unit,
      recurrenceInterval: Math.max(1, rule.interval ?? 1),
      recurrenceAfterCompletion: afterCompletion,
      recurrenceMissed: missed,
      recurrenceMissedFrom: starts,
      ...(missed === "startFresh" || missed === "keepEach"
        ? { timeZone: task.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }
        : {}),
      recurrencePaused: Boolean(rule.paused),
      recurrenceSeriesID: seriesId,
      recurrenceWeekdays: rule.weekdays ?? task.recurrenceWeekdays ?? null,
      recurrenceMonthDay: rule.monthDay ?? task.recurrenceMonthDay ?? null,
      recurrenceOrdinalWeekday: rule.ordinalWeekday ?? task.recurrenceOrdinalWeekday ?? null,
    };
    await this.patchTask(task, {
      ...seriesFields,
      recurrenceAnchorDate: afterCompletion ? null : anchor,
      scheduled: task.scheduled ?? anchor,
      touchedAt: now,
    });
    if (siblings.length) await this.patchTasks(siblings, seriesFields);
  }

  async moveTask(
    task: TaskRow,
    target: { area: string | null; project: string | null; heading?: string | null },
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const filePatch =
      target.area || target.project
        ? this.taskDatePatch(task, { type: "fileFromTriage" }, todayYMD, now)
        : {};
    await this.patchTask(task, {
      ...filePatch,
      // A task in a project has no area of its own (same rule as the Apple
      // TasksBackend.moveToList): the project carries the area.
      area: target.project ? null : target.area,
      project: target.project,
      heading: target.heading ?? null,
      touchedAt: now,
      ...(isProposal(task) ? { acknowledgedAt: now } : {}),
    });
  }

  async updateTaskFields(task: TaskRow, fields: Record<string, unknown>): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, { ...fields, touchedAt: now });
  }

  async deleteTask(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    // Soft-delete locally (tombstone on server keeps deletedAt for 30 days in Deleted).
    const deletedRow: TaskRow = { ...task, deletedAt: now };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "delete",
      entity: "task",
      id: task.id,
      queuedAt: Date.now(),
    };
    await this.commit([{ entity: "task", action: "put", id: task.id, row: deletedRow }], [op]);
  }

  async restoreDeletedTask(task: TaskRow): Promise<TaskRow> {
    // The same task comes back under its own id, repeat and all. The op is
    // marked as a restore, so the backend revives the deleted row for it
    // (ADR 0084); it drops every other write to a deleted row.
    await ensureCoreReady();
    const live = this.liveTask(task.id) ?? task;
    const now = new Date().toISOString();
    const restored: TaskRow = { ...live, deletedAt: null, touchedAt: now };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id: task.id,
      fields: { touchedAt: now },
      restore: true,
      queuedAt: Date.now(),
    };
    await this.commit([{ entity: "task", action: "put", id: task.id, row: restored }], [op]);
    return restored;
  }

  private async patchTask(task: TaskRow, fields: Record<string, unknown>): Promise<void> {
    const updated: TaskRow = { ...task, ...fields };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "task",
      id: task.id,
      fields,
      queuedAt: Date.now(),
    };
    await this.commit([{ entity: "task", action: "put", id: task.id, row: updated }], [op]);
  }

  private async patchTasks(tasks: TaskRow[], fields: Record<string, unknown>): Promise<void> {
    if (tasks.length === 0) return;
    const queuedAt = Date.now();
    await this.commit(
      tasks.map((task) => ({ entity: "task", action: "put", id: task.id, row: { ...task, ...fields } })),
      tasks.map((task, idx) => ({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id: task.id,
        fields,
        queuedAt: queuedAt + idx,
      })),
    );
  }

  private liveTask(id: string): TaskRow | null {
    return this.state.snapshot.tasks.find((t) => t.id === id) ?? null;
  }

  // ---- Do (docs/DO_SPEC.md §2, ADR 0041) ----
  // The rules are the core's (`resolveDoSessions`). A client ends rows for its
  // own gestures only: the store ends every other row (§2.1).

  private liveDoSession(id: string): DoSessionRow | null {
    return this.state.snapshot.doSessions.find((r) => r.id === id && !r.deletedAt) ?? null;
  }

  /**
   * Starts a Do of an open task and returns its id. A Do that was open ends
   * as `replaced`, with no dialog. The start touches the task (§2.3): it
   * resets the fade and the defer count, and keeps a faded task. Null, and no
   * write, when the task cannot be done or the core refuses the rows.
   */
  async startDo(taskId: string, plannedMinutes: number | null = null): Promise<string | null> {
    await ensureCoreReady();
    const task = this.liveTask(taskId);
    if (!task || task.deletedAt || task.kind === "heading" || task.status !== "open") return null;
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const touched: TaskRow = { ...task, touchedAt: now, deferCount: 0, fadedAt: null };
    const id = `do-${crypto.randomUUID()}`;
    const fields: Record<string, unknown> = {
      taskId,
      startedAt: now,
      lapsed: false,
      sourceClient: "web",
      ...(plannedMinutes !== null ? { plannedMinutes: Math.max(1, Math.min(240, Math.round(plannedMinutes))) } : {}),
    };
    const row: DoSessionRow = { id, ...fields } as DoSessionRow;
    const tasks = this.state.snapshot.tasks.map((t) => (t.id === taskId ? touched : t));
    const resolution = resolveDo([...this.state.snapshot.doSessions, row], tasks, nowDate);
    if (!resolution) return null;
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [
      { entity: "task", action: "put", id: taskId, row: touched },
      { entity: "doSession", action: "put", id, row },
    ];
    const ops: OutboxOp[] = [
      { clientOpId: newClientOpId(), op: "upsert", entity: "task", id: taskId, fields: { touchedAt: now, deferCount: 0, fadedAt: null }, queuedAt },
      { clientOpId: newClientOpId(), op: "upsert", entity: "doSession", id, fields, queuedAt: queuedAt + 1 },
    ];
    let seq = 2;
    for (const end of resolution.ends) {
      if (end.id === id) continue;
      const before = this.liveDoSession(end.id);
      if (!before || before.endedAt) continue;
      const endFields = { endedAt: end.endedAt, exit: end.exit, lapsed: end.lapsed };
      mutations.push({ entity: "doSession", action: "put", id: end.id, row: { ...before, ...endFields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "doSession", id: end.id, fields: endFields, queuedAt: queuedAt + seq++ });
    }
    await this.commit(mutations, ops);
    return id;
  }

  /** Ends one open Do by its id, never "whatever is open" (§2.1 rule 3). False when it had ended. */
  async endDo(sessionId: string, exit: "done" | "stopped" | "later"): Promise<boolean> {
    await ensureCoreReady();
    const row = this.liveDoSession(sessionId);
    if (!row || row.endedAt) return false;
    const now = new Date();
    const current = resolveDo(this.state.snapshot.doSessions, this.state.snapshot.tasks, now)?.current;
    return this.patchOpenDo(row, {
      endedAt: now.toISOString(),
      exit,
      lapsed: current?.id === sessionId && current.isStale,
    });
  }

  /** The stale question's Still on It (§2.2). */
  async confirmDo(sessionId: string): Promise<boolean> {
    const row = this.liveDoSession(sessionId);
    return row ? this.patchOpenDo(row, { confirmedAt: new Date().toISOString() }) : false;
  }

  /** The length of an open Do in minutes. Null counts up. */
  async setDoLength(sessionId: string, minutes: number | null): Promise<boolean> {
    const row = this.liveDoSession(sessionId);
    if (!row) return false;
    const planned = minutes === null ? null : Math.max(1, Math.min(240, Math.round(minutes)));
    return this.patchOpenDo(row, { plannedMinutes: planned });
  }

  /** "Where did you stop?". A closed row keeps a note (§2.1 rule 4). An empty answer writes nothing. */
  async setDoNote(sessionId: string, note: string): Promise<boolean> {
    const row = this.liveDoSession(sessionId);
    const text = note.trim().slice(0, 500);
    if (!row || !text) return false;
    await this.commit(
      [{ entity: "doSession", action: "put", id: row.id, row: { ...row, note: text } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "doSession", id: row.id, fields: { note: text }, queuedAt: Date.now() }],
    );
    return true;
  }

  /** A closed row never opens again and only its note changes (§2.1 rule 4). */
  private async patchOpenDo(row: DoSessionRow, fields: Record<string, unknown>): Promise<boolean> {
    if (row.endedAt) return false;
    await this.commit(
      [{ entity: "doSession", action: "put", id: row.id, row: { ...row, ...fields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "doSession", id: row.id, fields, queuedAt: Date.now() }],
    );
    return true;
  }

  // ---- Checklists ----

  async addChecklistItem(taskId: string, title: string): Promise<ChecklistItemRow> {
    const trimmed = title.trim();
    if (!trimmed) throw new Error("Checklist item title is required");
    const existing = this.state.snapshot.checklistItems.filter((c) => !c.deletedAt && c.taskId === taskId);
    const maxPos = existing.reduce((m, c) => Math.max(m, c.position ?? 0), -1);
    const id = newId("chk");
    const now = new Date().toISOString();
    const fields: Record<string, unknown> = {
      taskId,
      title: trimmed,
      checked: false,
      checkedAt: null,
      position: maxPos + 1,
      createdAt: now,
    };
    const row: ChecklistItemRow = { id, taskId, title: trimmed, ...fields };
    await this.commit(
      [{ entity: "checklistItem", action: "put", id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "checklistItem", id, fields, queuedAt: Date.now() }],
    );
    return row;
  }

  async toggleChecklistItem(item: ChecklistItemRow): Promise<void> {
    const nextChecked = !item.checked;
    const now = new Date().toISOString();
    const fields: Record<string, unknown> = {
      checked: nextChecked,
      checkedAt: nextChecked ? now : null,
    };
    const row: ChecklistItemRow = { ...item, ...fields };
    await this.commit(
      [{ entity: "checklistItem", action: "put", id: item.id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "checklistItem", id: item.id, fields, queuedAt: Date.now() }],
    );
  }

  async deleteChecklistItem(item: ChecklistItemRow): Promise<void> {
    await this.commit(
      [{ entity: "checklistItem", action: "delete", id: item.id }],
      [{ clientOpId: newClientOpId(), op: "delete", entity: "checklistItem", id: item.id, queuedAt: Date.now() }],
    );
  }

  // ---- Tags ----

  async createTag(name: string, color: string | null = null): Promise<TagRow> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Tag name is required");
    const existing = this.state.snapshot.tags.find(
      (t) => !t.deletedAt && t.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) return existing;
    const id = newId("tag");
    const pos = this.state.snapshot.tags.length;
    const fields: Record<string, unknown> = { name: trimmed, color, position: pos };
    const row: TagRow = { id, name: trimmed, color, position: pos };
    await this.commit(
      [{ entity: "tag", action: "put", id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "tag", id, fields, queuedAt: Date.now() }],
    );
    return row;
  }

  async toggleTaskTag(task: TaskRow, tagId: string): Promise<void> {
    const current = Array.isArray(task.tags) ? [...task.tags] : [];
    const idx = current.indexOf(tagId);
    if (idx === -1) current.push(tagId);
    else current.splice(idx, 1);
    await this.updateTaskFields(task, { tags: current.length ? current : null });
  }

  // ---- References (validated & normalized via shared Rust WASM core) ----

  async addReference(
    taskId: string,
    rawInput: string,
    opts?: { title?: string; role?: "about" | "from" | "blocked_by" | "follow_up" },
  ): Promise<TaskRefRow> {
    await ensureCoreReady();
    const parsed = parseRef(rawInput.trim());
    const deletedCount = this.state.snapshot.taskRefs.filter(
      (r) => r.deletedAt && r.taskId === taskId && r.key === parsed.key,
    ).length;
    const id = taskRefId(taskId, parsed.key, deletedCount);
    const now = new Date().toISOString();
    const role = opts?.role ?? "about";
    const rawTitle = opts?.title?.trim();
    const snapshotTitle = rawTitle ? clampText(rawTitle, 200) : parsed.rawId;
    const snapshot = {
      title: snapshotTitle,
      ...(parsed.url ? { url: parsed.url } : {}),
      rawId: parsed.rawId,
    };
    const fields: Record<string, unknown> = {
      taskId,
      key: parsed.key,
      role,
      snapshot,
      createdAt: now,
    };
    const row: TaskRefRow = {
      id,
      taskId,
      key: parsed.key,
      kind: parsed.kind,
      role,
      snapshot,
      createdAt: now,
    };
    await this.commit(
      [{ entity: "taskRef", action: "put", id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "taskRef", id, fields, queuedAt: Date.now() }],
    );
    return row;
  }

  async removeReference(ref: TaskRefRow): Promise<void> {
    await this.commit(
      [{ entity: "taskRef", action: "delete", id: ref.id }],
      [{ clientOpId: newClientOpId(), op: "delete", entity: "taskRef", id: ref.id, queuedAt: Date.now() }],
    );
  }

  // ---- Attachments (metadata sync + R2 binary PUT) ----

  async uploadAttachment(taskId: string, file: File): Promise<AttachmentRow> {
    await ensureCoreReady();
    const maxBytes = 26_214_400; // ENTITY_LIMITS.maxAttachmentBytes
    if (file.size > maxBytes) {
      throw new Error(`File exceeds the 25 MB attachment limit (${file.name}).`);
    }
    const id = newId("att");
    const now = new Date().toISOString();
    const existing = this.state.snapshot.attachments.filter((a) => !a.deletedAt && a.taskId === taskId);
    const maxPos = existing.reduce((m, a) => Math.max(m, a.position ?? 0), -1);
    const contentType = file.type || "application/octet-stream";
    const fields: Record<string, unknown> = {
      taskId,
      filename: file.name,
      contentType,
      byteCount: file.size,
      position: maxPos + 1,
      createdAt: now,
    };
    const row: AttachmentRow = {
      id,
      taskId,
      filename: file.name,
      contentType,
      byteCount: file.size,
      position: maxPos + 1,
      createdAt: now,
    };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "upsert",
      entity: "attachment",
      id,
      fields,
      queuedAt: Date.now(),
    };
    // Push metadata first so the server accepts PUT /v1/attachments/:id.
    const pushRes = await this.api.push([op]);
    const rejected = pushRes.results.find((r) => r.status === "rejected");
    if (rejected && rejected.status === "rejected") {
      if (rejected.reason === ATTACHMENTS_NOT_IN_PLAN) {
        // A free account adds no files (ADR 0092): the same shape as the 402 the
        // upload route sends, so the row shows the plan upsell.
        throw new ApiError(402, rejected.reason, undefined, JSON.stringify({ code: rejected.reason, upsell: FILE_UPSELL_ID }));
      }
      throw new Error(rejected.reason);
    }
    try {
      await this.api.uploadAttachmentBytes(id, file);
    } catch (err) {
      // Never leave an unbacked uploadedAt: null attachment row on the server when byte upload fails (#1881).
      await this.api
        .push([{ clientOpId: newClientOpId(), op: "delete", entity: "attachment", id, queuedAt: Date.now() }])
        .catch(() => {});
      throw err;
    }
    const uploadedRow: AttachmentRow = { ...row, uploadedAt: new Date().toISOString() };
    await this.store.commitLocalAndQueue([{ entity: "attachment", action: "put", id, row: uploadedRow }], []);
    await this.reloadFromDisk();
    this.broadcastChange();
    this.scheduleSync();
    return uploadedRow;
  }

  async deleteAttachment(att: AttachmentRow): Promise<void> {
    await this.commit(
      [{ entity: "attachment", action: "delete", id: att.id }],
      [{ clientOpId: newClientOpId(), op: "delete", entity: "attachment", id: att.id, queuedAt: Date.now() }],
    );
  }

  // ---- Reminders ----

  async setTaskReminder(
    task: TaskRow,
    reminderAt: string | null,
    mode: "floating" | "fixed" = "floating",
  ): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, {
      reminderAt,
      reminderMode: reminderAt ? mode : null,
      reminderSnoozedUntil: null,
      reminderDismissedAt: null,
      touchedAt: now,
    });
  }

  async snoozeTaskReminder(task: TaskRow, untilIso: string): Promise<void> {
    await ensureCoreReady();
    await this.patchTask(task, {
      reminderSnoozedUntil: untilIso,
      reminderDismissedAt: null,
      touchedAt: new Date().toISOString(),
    });
  }

  async dismissTaskReminder(task: TaskRow): Promise<void> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    await this.patchTask(task, {
      reminderDismissedAt: now,
      reminderSnoozedUntil: null,
      touchedAt: now,
    });
  }

  // ---- Duplicate, Reorder, Bulk Operations, Fade Pass & JSON Import ----

  async duplicateTask(task: TaskRow): Promise<TaskRow> {
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const id = newId("w");
    const fields: Record<string, unknown> = {
      title: task.title,
      status: "open",
      kind: task.kind ?? null,
      heading: task.heading ?? null,
      area: task.area ?? null,
      project: task.project ?? null,
      notes: task.notes ?? null,
      today: Boolean(task.today),
      todaySetOn: task.today ? todayYMD : null,
      starred: Boolean(task.starred),
      scheduled: task.scheduled ?? null,
      deadline: task.deadline ?? null,
      startTime: task.startTime ?? null,
      durationMinutes: task.durationMinutes ?? null,
      timeZone: task.timeZone ?? null,
      tags: task.tags ?? null,
      created: todayYMD,
      createdAt: now,
      touchedAt: now,
      source: "app",
      sourceClient: "web",
      // A duplicate is a new task the user made in the app: the normal add path.
      addedVia: "typed",
    };
    const row: TaskRow = { id, title: task.title, status: "open", ...fields };
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [{ entity: "task", action: "put", id, row }];
    const ops: OutboxOp[] = [{ clientOpId: newClientOpId(), op: "upsert", entity: "task", id, fields, queuedAt }];

    const items = this.state.snapshot.checklistItems
      .filter((c) => !c.deletedAt && c.taskId === task.id)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    items.forEach((item, idx) => {
      const cid = newId("chk");
      const cFields: Record<string, unknown> = {
        taskId: id,
        title: item.title,
        checked: false,
        checkedAt: null,
        position: idx,
        createdAt: now,
      };
      mutations.push({
        entity: "checklistItem",
        action: "put",
        id: cid,
        row: { id: cid, taskId: id, title: item.title, ...cFields },
      });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "checklistItem",
        id: cid,
        fields: cFields,
        queuedAt: queuedAt + idx + 1,
      });
    });

    await this.commit(mutations, ops);
    return row;
  }

  async reorderTasks(orderedIds: string[], field: "position" | "todayPosition"): Promise<void> {
    if (orderedIds.length === 0) return;
    const byId = new Map(this.state.snapshot.tasks.map((t) => [t.id, t]));
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    const queuedAt = Date.now();
    orderedIds.forEach((id, index) => {
      const task = byId.get(id);
      if (!task) return;
      const nextPos = (index + 1) * 1000;
      if (task[field] === nextPos) return;
      const patch = { [field]: nextPos };
      mutations.push({ entity: "task", action: "put", id, row: { ...task, ...patch } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id,
        fields: patch,
        queuedAt: queuedAt + index,
      });
    });
    if (mutations.length > 0) await this.commit(mutations, ops);
  }

  /** Undo for `reorderTasks`: put back each task's order value as it was before the drop. */
  async restoreTaskOrder(
    entries: readonly { id: string; value: number | null }[],
    field: "position" | "todayPosition",
  ): Promise<void> {
    const byId = new Map(this.state.snapshot.tasks.map((t) => [t.id, t]));
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    const queuedAt = Date.now();
    entries.forEach(({ id, value }, index) => {
      const task = byId.get(id);
      if (!task || (task[field] ?? null) === value) return;
      const patch = { [field]: value };
      mutations.push({ entity: "task", action: "put", id, row: { ...task, ...patch } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id,
        fields: patch,
        queuedAt: queuedAt + index,
      });
    });
    if (mutations.length > 0) await this.commit(mutations, ops);
  }

  async bulkUpdateTasks(tasks: TaskRow[], fields: Record<string, unknown>): Promise<void> {
    await this.patchTasks(tasks, { ...fields, touchedAt: new Date().toISOString() });
  }

  async bulkToggleToday(
    tasks: TaskRow[],
    putOnToday: boolean,
    mode: RescheduleMode = "makeException",
  ): Promise<void> {
    if (tasks.length === 0) return;
    await ensureCoreReady();
    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    const toRebase: Array<{ task: TaskRow; newAnchor: string }> = [];
    tasks.forEach((task, idx) => {
      const datePatch = this.taskDatePatch(
        task,
        putOnToday ? { type: "putOnToday", mode } : { type: "removeFromToday" },
        todayYMD,
        now,
      );
      if (Object.keys(datePatch).length === 0) return;
      const patch = { ...datePatch, touchedAt: now };
      mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, ...patch } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "task",
        id: task.id,
        fields: patch,
        queuedAt: queuedAt + idx,
      });
      if (
        putOnToday &&
        mode === "updateRule" &&
        typeof datePatch.recurrenceAnchorDate === "string" &&
        task.recurrenceUnit &&
        !task.recurrenceAfterCompletion
      ) {
        toRebase.push({ task, newAnchor: datePatch.recurrenceAnchorDate });
      }
    });
    if (mutations.length > 0) await this.commit(mutations, ops);
    for (const item of toRebase) {
      await this.rebaseFixedSeries(item.task, item.newAnchor);
    }
  }

  async bulkDeleteTasks(tasks: TaskRow[]): Promise<void> {
    if (tasks.length === 0) return;
    const now = new Date().toISOString();
    const queuedAt = Date.now();
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    tasks.forEach((task, idx) => {
      mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, deletedAt: now } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "delete",
        entity: "task",
        id: task.id,
        queuedAt: queuedAt + idx,
      });
    });
    await this.commit(mutations, ops);
  }

  async purgeDeletedTasks(tasks: TaskRow[]): Promise<void> {
    if (tasks.length === 0) return;
    const mutations: LocalMutation[] = tasks.map((t) => ({
      entity: "task",
      action: "delete",
      id: t.id,
    }));
    await this.store.commitLocalAndQueue(mutations, []);
    await this.reloadFromDisk();
    this.broadcastChange();
  }

  /** `skippedAttachments`: files of the backup the server did not take. */
  async importBackup(preview: ParsedBackupPreview): Promise<{ imported: number; skippedAttachments: number }> {
    await ensureCoreReady();
    const snap = this.state.snapshot;
    const existingAreas = new Set(snap.areas.map((a) => a.id));
    const existingProjects = new Set(snap.projects.map((p) => p.id));
    const existingTags = new Set(snap.tags.map((t) => t.id));
    const existingTasks = new Set(snap.tasks.map((t) => t.id));
    const existingChecks = new Set(snap.checklistItems.map((c) => c.id));
    const existingRefs = new Set(snap.taskRefs.map((r) => r.id));
    const existingDos = new Set(snap.doSessions.map((d) => d.id));

    const now = new Date().toISOString();
    const todayYMD = localTodayYMD();
    let queuedAt = Date.now();
    const mutations: LocalMutation[] = [];
    const ops: OutboxOp[] = [];
    let count = 0;

    for (const a of preview.areas) {
      if (existingAreas.has(a.id)) continue;
      const fields: Record<string, unknown> = {
        title: a.title,
        context: a.context ?? null,
        emoji: a.emoji ?? null,
        position: a.position ?? count,
      };
      mutations.push({ entity: "area", action: "put", id: a.id, row: { ...a, ...fields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "area", id: a.id, fields, queuedAt: queuedAt++ });
      count++;
    }

    for (const p of preview.projects) {
      if (existingProjects.has(p.id)) continue;
      const fields: Record<string, unknown> = {
        title: p.title,
        status: p.status,
        checklistMode: p.checklistMode ?? null,
        area: p.area ?? null,
        notes: p.notes ?? null,
        created: p.created ?? todayYMD,
        position: p.position ?? count,
      };
      mutations.push({ entity: "project", action: "put", id: p.id, row: { ...p, ...fields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "project", id: p.id, fields, queuedAt: queuedAt++ });
      count++;
    }

    for (const t of preview.tags) {
      if (existingTags.has(t.id)) continue;
      const fields: Record<string, unknown> = {
        name: t.name,
        color: t.color ?? null,
        position: t.position ?? count,
      };
      mutations.push({ entity: "tag", action: "put", id: t.id, row: { ...t, ...fields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "tag", id: t.id, fields, queuedAt: queuedAt++ });
      count++;
    }

    for (const task of preview.tasks) {
      if (existingTasks.has(task.id)) continue;
      const fields: Record<string, unknown> = {
        title: task.title,
        status: task.status,
        kind: task.kind ?? null,
        heading: task.heading ?? null,
        area: task.area ?? null,
        project: task.project ?? null,
        notes: task.notes ?? null,
        today: Boolean(task.today),
        todaySetOn: task.todaySetOn ?? (task.today ? todayYMD : null),
        starred: Boolean(task.starred),
        scheduled: task.scheduled ?? null,
        deadline: task.deadline ?? null,
        startTime: task.startTime ?? null,
        durationMinutes: task.durationMinutes ?? null,
        tags: task.tags ?? null,
        position: task.position ?? null,
        todayPosition: task.todayPosition ?? null,
        created: task.created ?? todayYMD,
        createdAt: task.createdAt ?? now,
        completedAt: task.completedAt ?? null,
        touchedAt: now,
        source: "app",
        sourceClient: "web",
        addedVia: "import",
        recurrenceUnit: task.recurrenceUnit ?? null,
        recurrenceInterval: task.recurrenceInterval ?? null,
        recurrenceAfterCompletion: Boolean(task.recurrenceAfterCompletion),
        recurrenceMissed: task.recurrenceMissed ?? null,
        recurrenceMissedFrom: task.recurrenceMissedFrom ?? null,
        recurrencePaused: Boolean(task.recurrencePaused),
      };
      mutations.push({ entity: "task", action: "put", id: task.id, row: { ...task, ...fields } });
      ops.push({ clientOpId: newClientOpId(), op: "upsert", entity: "task", id: task.id, fields, queuedAt: queuedAt++ });
      count++;
    }

    for (const c of preview.checklistItems) {
      if (existingChecks.has(c.id)) continue;
      const fields: Record<string, unknown> = {
        taskId: c.taskId,
        title: c.title,
        checked: Boolean(c.checked),
        checkedAt: c.checkedAt ?? null,
        position: c.position ?? 0,
        createdAt: now,
      };
      mutations.push({ entity: "checklistItem", action: "put", id: c.id, row: { ...c, ...fields } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "checklistItem",
        id: c.id,
        fields,
        queuedAt: queuedAt++,
      });
      count++;
    }

    for (const r of preview.taskRefs) {
      if (existingRefs.has(r.id)) continue;
      const fields: Record<string, unknown> = {
        taskId: r.taskId,
        key: r.key,
        role: r.role ?? "about",
        snapshot: r.snapshot ?? null,
        position: r.position ?? 0,
        createdAt: now,
      };
      mutations.push({ entity: "taskRef", action: "put", id: r.id, row: { ...r, ...fields } });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "taskRef",
        id: r.id,
        fields,
        queuedAt: queuedAt++,
      });
      count++;
    }

    // The Do history: a row whose task is not here is dropped.
    const taskIds = new Set([...existingTasks, ...preview.tasks.map((t) => t.id)]);
    for (const d of preview.doSessions ?? []) {
      if (existingDos.has(d.id) || !taskIds.has(d.taskId)) continue;
      const fields: Record<string, unknown> = {
        taskId: d.taskId,
        startedAt: d.startedAt,
        plannedMinutes: d.plannedMinutes ?? null,
        confirmedAt: d.confirmedAt ?? null,
        endedAt: d.endedAt ?? d.startedAt,
        exit: d.exit ?? "stopped",
        lapsed: Boolean(d.lapsed),
        note: d.note ?? null,
        sourceClient: "web",
      };
      mutations.push({ entity: "doSession", action: "put", id: d.id, row: { ...d, ...fields } as DoSessionRow });
      ops.push({
        clientOpId: newClientOpId(),
        op: "upsert",
        entity: "doSession",
        id: d.id,
        fields,
        queuedAt: queuedAt++,
      });
      count++;
    }

    if (mutations.length > 0) {
      await this.commit(mutations, ops);
    }
    const files = await this.restoreAttachments(preview.attachments ?? []);
    return { imported: count + files.added, skippedAttachments: files.skipped };
  }

  /**
   * Adds the files of an Export .zip under their own ids, so a second restore
   * adds nothing. A row whose bytes never arrived gets them again. The tasks
   * are already restored here, so a refused file is skipped and counted, never
   * thrown. A plan without file sync, or an ended session, skips the rest.
   */
  private async restoreAttachments(files: BackupAttachment[]): Promise<{ added: number; skipped: number }> {
    if (!files.length) return { added: 0, skipped: 0 };
    // The tasks go to the server before their files.
    await this.syncNow();
    let added = 0;
    let skipped = 0;
    let refused = false;
    for (const f of files) {
      const existing = this.state.snapshot.attachments.find((a) => a.id === f.id);
      if (existing && (existing.deletedAt || existing.uploadedAt)) continue;
      if (refused) {
        skipped++;
        continue;
      }
      const fields = {
        taskId: f.taskId,
        filename: f.filename,
        contentType: f.contentType,
        byteCount: f.byteCount,
        position: f.position,
        createdAt: f.createdAt ?? new Date().toISOString(),
      };
      try {
        const res = await this.api.push([
          { clientOpId: newClientOpId(), op: "upsert", entity: "attachment", id: f.id, fields, queuedAt: Date.now() },
        ]);
        const result = res.results[0];
        if (result?.status === "rejected") {
          refused = result.reason === ATTACHMENTS_NOT_IN_PLAN;
          skipped++;
          continue;
        }
        const bytes = new Uint8Array(await f.read());
        await this.api.uploadAttachmentBytes(f.id, new File([bytes], f.filename, { type: f.contentType }));
        const row: AttachmentRow = { id: f.id, ...fields, uploadedAt: new Date().toISOString() };
        await this.store.commitLocalAndQueue([{ entity: "attachment", action: "put", id: f.id, row }], []);
        added++;
      } catch (err) {
        refused = err instanceof ApiError && (err.status === 401 || err.code === ATTACHMENTS_NOT_IN_PLAN);
        skipped++;
      }
    }
    await this.reloadFromDisk();
    this.broadcastChange();
    this.scheduleSync();
    return { added, skipped };
  }

  // ---- Areas & Projects ----

  async createArea(title: string, emoji: string | null = null): Promise<AreaRow> {
    const trimmed = title.trim();
    if (!trimmed) throw new Error("Area title is required");
    const id = newId("area");
    const position = nextStructurePosition(this.state.snapshot.areas.filter((a) => !a.deletedAt));
    const fields: Record<string, unknown> = { title: trimmed, emoji, position };
    const row: AreaRow = { id, title: trimmed, emoji, position };
    await this.commit(
      [{ entity: "area", action: "put", id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "area", id, fields, queuedAt: Date.now() }],
    );
    return row;
  }

  async updateArea(area: AreaRow, fields: Record<string, unknown>): Promise<void> {
    const row: AreaRow = { ...area, ...fields };
    await this.commit(
      [{ entity: "area", action: "put", id: area.id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "area", id: area.id, fields, queuedAt: Date.now() }],
    );
  }

  /** Accepts the area's pending notes proposal in one sync write (replaces brief, clears proposal). */
  async acceptAreaNotesProposal(area: AreaRow): Promise<string | null> {
    const proposal = area.notesProposal;
    if (!proposal) return null;
    const merged = replacingBrief(area.context, proposal.body);
    const nextContext = merged.length > 0 ? merged : null;
    await this.updateArea(area, { context: nextContext, notesProposal: null });
    return nextContext;
  }

  /** Rejects the area's pending notes proposal (clears proposal). */
  async rejectAreaNotesProposal(area: AreaRow): Promise<void> {
    if (!area.notesProposal) return;
    await this.updateArea(area, { notesProposal: null });
  }

  async deleteArea(area: AreaRow): Promise<void> {
    await this.commit(
      [{ entity: "area", action: "delete", id: area.id }],
      [{ clientOpId: newClientOpId(), op: "delete", entity: "area", id: area.id, queuedAt: Date.now() }],
    );
  }

  async createProject(title: string, areaId: string | null = null, checklistMode: ProjectChecklistMode | null = null): Promise<ProjectRow> {
    const trimmed = title.trim();
    if (!trimmed) throw new Error("Project title is required");
    const id = newId("proj");
    const siblings = this.state.snapshot.projects.filter(
      (p) => !p.deletedAt && p.status === "active" && (p.area ?? null) === areaId,
    );
    const position = nextStructurePosition(siblings);
    const fields: Record<string, unknown> = {
      title: trimmed,
      status: "active",
      area: areaId,
      ...(checklistMode ? { checklistMode } : {}),
      created: localTodayYMD(),
      position,
    };
    const row: ProjectRow = { id, title: trimmed, status: "active", area: areaId, position, checklistMode };
    await this.commit(
      [{ entity: "project", action: "put", id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "project", id, fields, queuedAt: Date.now() }],
    );
    return row;
  }

  async updateProject(project: ProjectRow, fields: Record<string, unknown>): Promise<void> {
    const row: ProjectRow = { ...project, ...fields };
    await this.commit(
      [{ entity: "project", action: "put", id: project.id, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "project", id: project.id, fields, queuedAt: Date.now() }],
    );
  }

  /** Accepts the project's pending notes proposal in one sync write (replaces brief, clears proposal). */
  async acceptProjectNotesProposal(project: ProjectRow): Promise<string | null> {
    const proposal = project.notesProposal;
    if (!proposal) return null;
    const merged = replacingBrief(project.notes, proposal.body);
    const nextNotes = merged.length > 0 ? merged : null;
    await this.updateProject(project, { notes: nextNotes, notesProposal: null });
    return nextNotes;
  }

  /** Rejects the project's pending notes proposal (clears proposal). */
  async rejectProjectNotesProposal(project: ProjectRow): Promise<void> {
    if (!project.notesProposal) return;
    await this.updateProject(project, { notesProposal: null });
  }

  async deleteProject(project: ProjectRow): Promise<void> {
    await this.commit(
      [{ entity: "project", action: "delete", id: project.id }],
      [{ clientOpId: newClientOpId(), op: "delete", entity: "project", id: project.id, queuedAt: Date.now() }],
    );
  }

  // ---- Agent Conversations (Review, Agent stages, Discuss) ----

  private existingConvo(taskId: string): ConvoRow {
    return this.state.snapshot.convos.find((c) => c.id === taskId) ?? { id: taskId };
  }

  private nextTurnSeq(taskId: string): number {
    const turns = this.state.snapshot.turns.filter((t) => t.taskId === taskId);
    return turns.reduce((m, t) => Math.max(m, t.seq), 0) + 1;
  }

  async assignTaskToAgent(taskId: string, assignee: "claude" | "me"): Promise<void> {
    const convo = this.existingConvo(taskId);
    const fields: Record<string, unknown> = {
      assignee,
      ...(assignee === "claude" ? { stoppedAt: null } : {}),
    };
    const row: ConvoRow = { ...convo, ...fields };
    await this.commit(
      [{ entity: "convo", action: "put", id: taskId, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: taskId, fields, queuedAt: Date.now() }],
    );
  }

  async markConversationRead(taskId: string, sequence: number): Promise<void> {
    const convo = this.existingConvo(taskId);
    if (sequence <= (convo.convoSeenSeq ?? 0)) return;
    const fields = { convoSeenSeq: sequence };
    await this.commit(
      [{ entity: "convo", action: "put", id: taskId, row: { ...convo, ...fields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: taskId, fields, queuedAt: Date.now() }],
    );
  }

  async stopAgentOnTask(taskId: string): Promise<void> {
    const convo = this.existingConvo(taskId);
    const fields = { stoppedAt: new Date().toISOString() };
    await this.commit(
      [{ entity: "convo", action: "put", id: taskId, row: { ...convo, ...fields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: taskId, fields, queuedAt: Date.now() }],
    );
  }

  async resumeAgentOnTask(taskId: string): Promise<void> {
    const convo = this.existingConvo(taskId);
    const fields = { stoppedAt: null };
    await this.commit(
      [{ entity: "convo", action: "put", id: taskId, row: { ...convo, ...fields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: taskId, fields, queuedAt: Date.now() }],
    );
  }

  /**
   * A question with tap-to-answer options, written by the app itself: the starter project's Discuss
   * task (#812, `lib/starterProject.ts`). Agents write their own provider turns through the backend.
   */
  async appendProviderQuestion(taskId: string, question: string, options: string[]): Promise<void> {
    const seq = this.nextTurnSeq(taskId);
    const turn: WireTurn = { role: "provider", step: "confirm", question, options, ts: new Date().toISOString() };
    const localTurn: TurnRow = { id: turnSyntheticId(taskId, seq), taskId, seq, ...turn };
    const op: OutboxOp = { clientOpId: newClientOpId(), op: "appendTurn", taskId, turn, queuedAt: Date.now() };
    await this.commit([{ entity: "turn", action: "put", id: localTurn.id, row: localTurn }], [op]);
  }

  async appendUserTurn(
    taskId: string,
    input: {
      step?: WireTurn["step"];
      chosen?: string | null;
      otherText?: string | null;
      /** ADR 0071: one answer for each question (`lib/agentQuestions.ts` `answerTurnInput`). */
      answers?: AgentAnswer[] | null;
      inReplyTo?: number | null;
      note?: string | null;
    },
  ): Promise<void> {
    const now = new Date().toISOString();
    const seq = this.nextTurnSeq(taskId);
    const turn: WireTurn = {
      role: "user",
      step: input.step ?? (input.inReplyTo ? "decide" : "work"),
      ...(input.chosen ? { chosen: input.chosen } : {}),
      ...(input.otherText ? { otherText: input.otherText } : {}),
      ...(input.answers && input.answers.length > 0 ? { answers: input.answers } : {}),
      ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
      ...(input.note ? { note: input.note } : {}),
      ts: now,
    };
    const localTurn: TurnRow = {
      id: turnSyntheticId(taskId, seq),
      taskId,
      seq,
      ...turn,
    };
    const op: OutboxOp = {
      clientOpId: newClientOpId(),
      op: "appendTurn",
      taskId,
      turn,
      queuedAt: Date.now(),
    };
    // An answer is a user gesture on the task: it stamps `touchedAt`
    // (docs/TASK_FADE_SPEC.md §3, AGENT_QUESTIONS_SPEC §4), in the same write.
    const task = input.inReplyTo ? this.liveTask(taskId) : null;
    if (task) {
      const fields = { touchedAt: now };
      await this.commit(
        [
          { entity: "turn", action: "put", id: localTurn.id, row: localTurn },
          { entity: "task", action: "put", id: task.id, row: { ...task, ...fields } },
        ],
        [op, { clientOpId: newClientOpId(), op: "upsert", entity: "task", id: task.id, fields, queuedAt: op.queuedAt + 1 }],
      );
      return;
    }
    await this.commit([{ entity: "turn", action: "put", id: localTurn.id, row: localTurn }], [op]);
  }

  acceptAgentReview(task: TaskRow): Promise<CompletionReceipt> {
    return this.completeTasks([task]);
  }

  /** Undo of Accept and Send back: the task waits in Review again, with its note. */
  async restoreReview(convo: ConvoRow): Promise<void> {
    const fields = {
      endState: convo.endState ?? null,
      endStateNote: convo.endStateNote ?? null,
      assignee: convo.assignee ?? null,
      stoppedAt: convo.stoppedAt ?? null,
    };
    await this.commit(
      [{ entity: "convo", action: "put", id: convo.id, row: { ...this.existingConvo(convo.id), ...fields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: convo.id, fields, queuedAt: Date.now() }],
    );
  }

  /**
   * Bring Back (ADR 0066): the user takes a tracked task back into the working lists. Sets
   * `endState = open` and clears the note. Returns the conversation it replaced, for undo.
   */
  async bringBackTracked(task: TaskRow): Promise<ConvoRow> {
    const convo = this.existingConvo(task.id);
    const convoFields: Record<string, unknown> = { endState: "open", endStateNote: null };
    await this.commit(
      [{ entity: "convo", action: "put", id: task.id, row: { ...convo, ...convoFields } }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: task.id, fields: convoFields, queuedAt: Date.now() }],
    );
    return convo;
  }

  /** Sends a hand-off back with the user's note. Returns the conversation it replaced. */
  async sendBackAgentReview(task: TaskRow, note: string): Promise<ConvoRow> {
    const trimmed = note.trim();
    if (!trimmed) throw new Error("Send back needs a note");
    const now = new Date().toISOString();
    const convo = this.existingConvo(task.id);
    const convoFields: Record<string, unknown> = {
      endState: "open",
      endStateNote: null,
      stoppedAt: null,
      assignee: "claude",
    };
    const seq = this.nextTurnSeq(task.id);
    const turn: WireTurn = {
      role: "user",
      step: "work",
      note: trimmed,
      ts: now,
    };
    const localTurn: TurnRow = { id: turnSyntheticId(task.id, seq), taskId: task.id, seq, ...turn };
    const nowMs = Date.now();
    await this.commit(
      [
        { entity: "convo", action: "put", id: task.id, row: { ...convo, ...convoFields } },
        { entity: "turn", action: "put", id: localTurn.id, row: localTurn },
      ],
      [
        { clientOpId: newClientOpId(), op: "upsert", entity: "convo", id: task.id, fields: convoFields, queuedAt: nowMs },
        { clientOpId: newClientOpId(), op: "appendTurn", taskId: task.id, turn, queuedAt: nowMs + 1 },
      ],
    );
    return convo;
  }

  /**
   * Writes a synced setting. `patch` (only `listSort`, #827): the keys this write changed. The
   * backend applies the patch and ignores the full `value`, which stays the local row and keeps
   * the pull from overwriting this write while it waits.
   */
  async setSetting(key: string, value: unknown, patch?: Record<string, unknown>): Promise<void> {
    const row = { id: key, value };
    const fields: Record<string, unknown> = patch ? { value, patch } : { value };
    await this.commit(
      [{ entity: "setting", action: "put", id: key, row }],
      [{ clientOpId: newClientOpId(), op: "upsert", entity: "setting", id: key, fields, queuedAt: Date.now() }],
    );
  }

  // ---- Sync loop (push with WASM bisection, then pull with WASM merge) ----

  scheduleSync(): void {
    if (this.stopped || !this.state.online) return;
    if (this.running) {
      this.syncScheduled = true;
      return;
    }
    void this.syncNow();
  }

  async syncNow(): Promise<void> {
    if (this.stopped) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.emit({ online: false });
      return;
    }
    if (this.running) {
      this.syncScheduled = true;
      return;
    }

    const runLocked = async () => {
      this.running = true;
      this.emit({ syncing: true, lastError: null });
      try {
        await this.settleStarterOnSignIn();
        await this.drainOutbox();
        await this.pullAllPages();
        if (this.state.upsell) this.emit({ upsell: null });
        await this.runFadePassIfDue();
        this.broadcastChange();
      } catch (err) {
        if (err instanceof ApiError && err.status === 402) {
          // A plan limit, not a failure: the device keeps its tasks and the
          // app explains the limit with the plan sheet (spec §6.3).
          let upsell: string | null = null;
          try {
            const body = JSON.parse(err.rawBody) as { upsell?: unknown };
            if (typeof body.upsell === "string") upsell = body.upsell;
          } catch {
            // No body: no plan names a moment, so the app shows none.
          }
          this.emit({ lastError: null, upsell });
        } else if (err instanceof ApiError && err.status === 401 && err.code === "session_ended") {
          // The account was deleted elsewhere or this session was revoked:
          // the app signs out and wipes this device (#1593).
          this.emit({ lastError: null });
          this.onSessionEnded?.();
        } else if (err instanceof ApiError && err.status === 401) {
          this.emit({ lastError: "Session expired — please sign in again." });
        } else if (err instanceof TypeError || (typeof navigator !== "undefined" && !navigator.onLine)) {
          this.emit({ online: false, lastError: null });
        } else {
          this.emit({ lastError: err instanceof Error ? err.message : "Sync failed" });
        }
      } finally {
        this.running = false;
        const snapshot = await this.store.loadSnapshot();
        this.emit({ syncing: false, snapshot });
        if (this.syncScheduled && !this.stopped) {
          this.syncScheduled = false;
          void this.syncNow();
        }
      }
    };

    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      await navigator.locks.request("septena-web-sync", runLocked);
    } else {
      await runLocked();
    }
  }

  private async pushBatchWithBisection(batch: OutboxOp[]): Promise<void> {
    if (!batch.length) return;
    const sentIds = batch.map((o) => o.clientOpId);
    try {
      const res = await this.api.push(batch);
      const plan = planPushResponse(sentIds, {
        kind: "response",
        resultIds: res.results.map((r) => r.clientOpId),
      });
      if (plan.plan === "fail") {
        throw new Error(plan.reason);
      }

      const doneIds: string[] = [];
      const newlyRejected: NotSyncedItem[] = [];
      for (const r of res.results) {
        doneIds.push(r.clientOpId);
        if (r.status === "rejected") {
          // A file a free account cannot sync raises no notice (ADR 0092).
          if (isQuietRejection(r.reason)) continue;
          const orig = batch.find((o) => o.clientOpId === r.clientOpId);
          newlyRejected.push({
            clientOpId: r.clientOpId,
            entity: orig?.op === "appendTurn" ? "turn" : (orig?.entity ?? "task"),
            id: orig?.op === "appendTurn" ? orig.taskId : (orig?.id ?? ""),
            reason: r.reason,
            ...(typeof r.limit === "number" ? { limit: r.limit } : {}),
            at: Date.now(),
          });
        }
      }
      await this.store.removeOutboxOps(doneIds);
      if (newlyRejected.length) {
        this.emit({ notSynced: [...this.state.notSynced, ...newlyRejected].slice(-20) });
      }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      const plan = planPushResponse(sentIds, {
        kind: "httpFailure",
        status: err.status,
        body: err.rawBody || err.message,
      });
      if (plan.plan === "bisect") {
        await this.pushBatchWithBisection(batch.slice(0, plan.splitAt));
        await this.pushBatchWithBisection(batch.slice(plan.splitAt));
        return;
      }
      if (plan.plan === "rejectOne") {
        const orig = batch.find((o) => o.clientOpId === plan.clientOpId);
        await this.store.removeOutboxOps([plan.clientOpId]);
        this.emit({
          notSynced: [
            ...this.state.notSynced,
            {
              clientOpId: plan.clientOpId,
              entity: orig?.op === "appendTurn" ? "turn" : (orig?.entity ?? "task"),
              id: orig?.op === "appendTurn" ? orig.taskId : (orig?.id ?? ""),
              reason: plan.reason,
              at: Date.now(),
            },
          ].slice(-20),
        });
        return;
      }
      throw err;
    }
  }

  private async drainOutbox(): Promise<void> {
    while (!this.stopped) {
      const snap = await this.store.loadSnapshot();
      if (!snap.outbox.length) return;
      const batch = snap.outbox.slice(0, 100);
      await this.pushBatchWithBisection(batch);
    }
  }

  /**
   * The first sync after a sign-in from local mode (#943). Local mode seeded
   * the starter project before the device knew an account. Pull the account
   * before the outbox drains: when its first run already finished (a pulled
   * `onboardedAt`), drop an untouched starter project so it never reaches the
   * account. A touched one goes up with every other local row. The mark is
   * settled once: dropped or kept, it is removed.
   */
  private async settleStarterOnSignIn(): Promise<void> {
    const mark = readStarterMark();
    if (!mark) return;
    const before = await this.store.loadSnapshot();
    if (!before.userId) return; // Still local mode: nothing to settle yet.
    if (before.cursor > 0) {
      // An earlier pull of this account stopped part way, so this pull cannot
      // see the whole account. Keep the starter project (the old behavior).
      clearStarterMark();
      return;
    }
    const { accountOnboarded } = await this.pullAllPages();
    const snap = await this.store.loadSnapshot();
    const drop = starterToDrop(snap, mark, accountOnboarded);
    if (drop) {
      const mutations: LocalMutation[] = [
        { entity: "project", action: "delete", id: drop.projectId },
        ...drop.taskIds.map((id): LocalMutation => ({ entity: "task", action: "delete", id })),
        ...drop.turnIds.map((id): LocalMutation => ({ entity: "turn", action: "delete", id })),
      ];
      await this.store.discardLocal(mutations, drop.clientOpIds);
      this.emit({ snapshot: await this.store.loadSnapshot() });
    }
    // Cleared first: a retry after a failure must not add the tasks twice.
    clearStarterMark();
    for (const task of starterTasksToAdd(snap, mark, accountOnboarded)) {
      await this.createTask({ ...task, project: mark.projectId });
    }
  }

  /** `accountOnboarded`: a pulled `onboardedAt` setting row (meaningful for a pull from cursor 0). */
  private async pullAllPages(): Promise<{ accountOnboarded: boolean }> {
    let accountOnboarded = false;
    let resets = 0;
    let snap = await this.store.loadSnapshot();
    let cursor = snap.cursor;

    // A store that synced before this client knew Do has a cursor past the
    // `doSession` rows: pull once from 0, so an open Do and the history arrive.
    // Rows merge as on any pull, so nothing local is lost.
    const doSessionsPulled = await this.store.doSessionsPulled();
    if (cursor > 0 && !doSessionsPulled) cursor = 0;

    // A store that synced before `stat_days` existed: fetch the rows once
    // (a since=0 page always carries them; one change row is the cheapest).
    if (cursor > 0 && !(await this.store.statDaysPulled())) {
      const first = await this.api.pull(0, 1);
      if (first.statDays) await this.store.replaceStatDays(first.statDays);
    }

    let notify = cursor > 0;
    while (!this.stopped) {
      const page = await this.api.pull(cursor);
      const check = checkPullPage(cursor, page, resets);
      if (check.decision === "reset") {
        resets += 1;
        notify = false;
        await this.store.resetRowsKeepOutbox();
        snap = await this.store.loadSnapshot();
        cursor = 0;
        continue;
      }
      if (check.decision === "fail") {
        throw new Error(check.reason);
      }

      const maps: Record<SyncedEntity, Map<string, Record<string, unknown>>> = {
        task: new Map(snap.tasks.map((r) => [r.id, r])),
        area: new Map(snap.areas.map((r) => [r.id, r])),
        project: new Map(snap.projects.map((r) => [r.id, r])),
        checklistItem: new Map(snap.checklistItems.map((r) => [r.id, r])),
        tag: new Map(snap.tags.map((r) => [r.id, r])),
        taskRef: new Map(snap.taskRefs.map((r) => [r.id, r])),
        convo: new Map(snap.convos.map((r) => [r.id, r])),
        attachment: new Map(snap.attachments.map((r) => [r.id, r])),
        doSession: new Map(snap.doSessions.map((r) => [r.id, r])),
        setting: new Map(Object.entries(snap.settings).map(([id, value]) => [id, { id, value }])),
      };

      const mutations: LocalMutation[] = [];

      for (const change of page.changes) {
        const entity = change.entity;
        if (
          entity === "setting" &&
          change.row.id === "onboardedAt" &&
          change.row.value != null &&
          change.row.deletedAt == null
        ) {
          accountOnboarded = true;
        }
        if (entity === "turn") {
          const plan = planPullRow({
            entity: "turn",
            row: change.row,
            current: null,
            pendingFields: [],
            pendingDelete: false,
          });
          if (plan.plan === "turn") {
            const id = turnSyntheticId(plan.taskId, plan.seq);
            mutations.push({
              entity: "turn",
              action: "put",
              id,
              row: { ...plan.row, id, taskId: plan.taskId, seq: plan.seq },
            });
          }
          continue;
        }

        if (!isSyncedEntity(entity)) continue;
        const id = typeof change.row.id === "string" ? change.row.id : null;
        if (!id) continue;

        const entityMap = maps[entity];
        const current = entityMap.get(id) ?? null;
        const { pendingFields, pendingDelete } = pendingFieldsFor(snap.outbox, entity, id);
        const plan = planPullRow({
          entity,
          row: change.row,
          current,
          pendingFields,
          pendingDelete,
        });

        if (plan.plan === "skip" || plan.plan === "shadowOnly" || plan.plan === "turn") {
          continue;
        }
        if (plan.plan === "tombstone") {
          // A restore queued here (ADR 0084) is newer than this delete.
          if (snap.outbox.some((o) => o.op === "upsert" && o.restore && o.entity === entity && o.id === id)) continue;
          if (entity === "task" && plan.keepLocalRow && current) {
            const deletedRow = {
              ...current,
              id,
              rev: plan.revision,
              updatedAt: plan.updatedAt,
              deletedAt: plan.deletedAt,
            };
            mutations.push({ entity, action: "put", id, row: deletedRow });
            entityMap.set(id, deletedRow);
          } else {
            mutations.push({ entity, action: "delete", id });
            entityMap.delete(id);
          }
          continue;
        }
        if (plan.plan === "merge") {
          const row = {
            ...plan.fields,
            id,
            rev: plan.revision,
            ...(plan.updatedAt ? { updatedAt: plan.updatedAt } : {}),
            // The backend holds the row live: a task restored on another
            // device leaves Recently Deleted here too (ADR 0084).
            ...((plan.fields as { deletedAt?: unknown }).deletedAt ? { deletedAt: null } : {}),
          };
          mutations.push({ entity, action: "put", id, row });
          entityMap.set(id, row);
        }
      }

      await this.store.applyPulledBatch(mutations, page.nextSince, Date.now(), page.statDays, page.levelOffers, page.agentRuns);
      if (notify && !this.stopped) {
        for (const alert of page.alerts ?? []) this.onReviewAlert?.(alert.id, alert.title);
      }
      snap = await this.store.loadSnapshot();
      cursor = page.nextSince;

      if (check.decision === "apply") break;
    }
    if (!doSessionsPulled && !this.stopped) await this.store.markDoSessionsPulled();
    return { accountOnboarded };
  }

  /**
   * The daily fade pass (docs/TASK_FADE_SPEC.md §4), as Android's
   * TaskMutator.runFadePass. It runs after a full sync, so it sees the touches
   * of other devices first, once per app day. A failed sync leaves the day open. It never writes `touchedAt` and is
   * not on the undo stack.
   */
  private async runFadePassIfDue(): Promise<void> {
    if (this.stopped && !this.localOnly) return;
    const snap = await this.store.loadSnapshot();
    const clock: FadeClock = {
      now: new Date().toISOString(),
      today: localTodayYMD(),
      utcOffsetSeconds: localUtcOffsetSeconds(),
    };
    const pass = `${snap.userId}:${clock.today}`;
    if (this.lastFadePass === pass) return;

    const convoById = new Map(snap.convos.map((c) => [c.id, c]));
    const turnsByTask = groupTurnsByTask(snap.turns);
    const faded = snap.tasks.filter((task) => {
      if (task.status !== "open" || task.deletedAt || task.fadedAt) return false;
      const convo = convoById.get(task.id) ?? null;
      const conversation = evaluateConversation(convo, turnsByTask.get(task.id) ?? [], clock.now);
      return shouldFade(fadeInput(task, convo, conversation, clock));
    });
    await this.patchTasks(faded, { fadedAt: clock.now });
    this.lastFadePass = pass;
  }

  // ---- Live WebSocket nudge via single-use /v1/sync/ws-ticket ----

  private connectLiveSocket(): void {
    if (this.stopped || typeof window === "undefined" || !navigator.onLine) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.clearReconnectTimer();

    void (async () => {
      try {
        const { ticket } = await this.api.wsTicket();
        if (this.stopped) return;
        const socket = new WebSocket(this.api.wsUrl(ticket));
        this.ws = socket;

        socket.onopen = () => {
          this.wsRetryMs = 2000;
          this.emit({ liveConnected: true });
        };

        socket.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as { rev?: number };
            if (typeof msg.rev === "number" && msg.rev > this.state.snapshot.cursor) {
              this.scheduleSync();
            }
          } catch {
            // Ignore non-JSON frames.
          }
        };

        socket.onclose = () => {
          if (this.ws === socket) this.ws = null;
          this.emit({ liveConnected: false });
          this.scheduleWsReconnect();
        };

        socket.onerror = () => {
          socket.close();
        };
      } catch {
        this.emit({ liveConnected: false });
        this.scheduleWsReconnect();
      }
    })();
  }

  private scheduleWsReconnect(): void {
    if (this.stopped || typeof window === "undefined" || !navigator.onLine) return;
    this.clearReconnectTimer();
    const wait = this.wsRetryMs;
    this.wsRetryMs = Math.min(this.wsRetryMs * 2, 30_000);
    this.wsReconnectTimer = setTimeout(() => {
      this.connectLiveSocket();
    }, wait);
  }

  private clearReconnectTimer(): void {
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
  }

  private closeLiveSocket(): void {
    this.clearReconnectTimer();
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
