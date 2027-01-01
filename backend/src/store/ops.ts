import { z } from "zod";
import { ENTITIES, ENTITY_NAMES, LIST_SORT_PATCH, SETTING_KEYS, SETTING_VALUES, pushableFields, zId, type EntityName } from "./columns.js";
import { DELETABLE_ENTITIES, ENTITY_ENUMS, ENTITY_LIMITS, ENTITY_PATTERNS } from "../generated/registries.js";
import type { LevelOffer } from "./levelOffers.js";
import type { AgentRun } from "./agentRunLog.js";
import { refineTurnQuestions, zTurnAnswers, zTurnQuestions } from "./turnQuestions.js";

// Wire shapes for POST /v1/sync/push (docs/SEPTENA_BACKEND.md §6.1).
// Validated in the Worker before anything reaches the Durable Object.

const zClientOpId = z.string().regex(new RegExp(ENTITY_PATTERNS.clientOpId));

/// The notes a write was made from. With it, two people (or two devices) who
/// edit the same notes at once both keep their words (`mergeText.ts`).
const zBase = z.object({ notes: z.string().max(ENTITY_LIMITS.notesMax).nullable() }).strict();
const hasNotes = (entity: string): boolean => entity === "task" || entity === "project";

const upsertOps = ENTITY_NAMES.filter((name) => name !== "setting").map((name) =>
  z.object({
    clientOpId: zClientOpId,
    op: z.literal("upsert"),
    entity: z.literal(name),
    id: zId,
    fields: z.object(pushableFields(ENTITIES[name])).partial().strict(),
    ...(hasNotes(name) ? { base: zBase.optional() } : {}),
    // The person brings a task back from Recently Deleted (undo or Restore,
    // ADR 0084). Only a task upsert carries it.
    ...(name === "task" ? { restore: z.literal(true).optional() } : {}),
  }).strict(),
);

// A setting upsert names its key as the id and carries only `value`, typed by
// that key's schema (columns.ts `SETTING_VALUES`). Unknown keys fail.
//
// `listSort` also takes `patch` (#827): only the lists the client changed.
// Clients from before #827 send `value` alone, the whole record, and it
// replaces the stored record as before.
const settingOps = SETTING_KEYS.map((key) =>
  z.object({
    clientOpId: zClientOpId,
    op: z.literal("upsert"),
    entity: z.literal("setting"),
    id: z.literal(key),
    fields: key === "listSort"
      ? z.object({ value: SETTING_VALUES[key].nullable().optional(), patch: LIST_SORT_PATCH.optional() }).strict()
        .refine((f) => f.value !== undefined || f.patch !== undefined, "expected value or patch")
      : z.object({ value: SETTING_VALUES[key].nullable() }).strict(),
  }).strict(),
);

const zDelete = z.object({
  clientOpId: zClientOpId,
  op: z.literal("delete"),
  // Conversations are deleted with their task, never on their own. Settings
  // are never deleted (columns.ts).
  entity: z.enum(DELETABLE_ENTITIES),
  id: zId,
}).strict();

export const zTurn = z.object({
  role: z.enum(ENTITY_ENUMS.convoTurnRole),
  step: z.enum(ENTITY_ENUMS.convoTurnStep),
  provider: z.string().max(ENTITY_LIMITS.turnProviderMax).nullable().optional(),
  sourceClient: z.string().max(64).nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  question: z.string().max(ENTITY_LIMITS.turnQuestionMax).nullable().optional(),
  options: z.array(z.string().max(ENTITY_LIMITS.turnOptionMax)).max(ENTITY_LIMITS.turnMaxOptions).nullable().optional(),
  chosen: z.string().max(ENTITY_LIMITS.turnChosenMax).nullable().optional(),
  otherText: z.string().max(ENTITY_LIMITS.turnOtherTextMax).nullable().optional(),
  /// Structured questions on a provider turn (ADR 0071). The server writes
  /// the legacy `question` and `options` from them.
  questions: zTurnQuestions.nullable().optional(),
  /// One answer for each question of the turn in `inReplyTo` (ADR 0071). The
  /// server writes the legacy `chosen` and `otherText` from the first one.
  answers: zTurnAnswers.nullable().optional(),
  inReplyTo: z.number().int().positive().nullable().optional(),
  note: z.string().max(ENTITY_LIMITS.turnNoteMax).nullable().optional(),
  ts: z.string().datetime({ offset: true }),
}).strict().superRefine(refineTurnQuestions);
export type Turn = z.infer<typeof zTurn>;

const zAppendTurn = z.object({
  clientOpId: zClientOpId,
  op: z.literal("appendTurn"),
  taskId: zId,
  turn: zTurn,
}).strict();

const zOp = z.union([...upsertOps, ...settingOps, zDelete, zAppendTurn] as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);

export const MAX_OPS_PER_PUSH = ENTITY_LIMITS.maxOpsPerPush;

export const zPushBody = z.object({
  ops: z.array(zOp).min(1).max(MAX_OPS_PER_PUSH),
}).strict();

export type Op =
  | {
      clientOpId: string; op: "upsert"; entity: EntityName; id: string; fields: Record<string, unknown>;
      /// The notes revision the writer read (ADR 0012). Required for an agent
      /// write that changes a project's or an area's notes. Not on the wire:
      /// only server-side callers (the MCP connector) set it.
      baseNoteRev?: number;
      reviewRequest?: { taskId: string; turn: Turn; day: string };
      base?: { notes: string | null };
      /// A task upsert that brings the task back from Recently Deleted
      /// (ADR 0084). People only: an agent write with it is refused.
      restore?: true;
    }
  | { clientOpId: string; op: "delete"; entity: Exclude<EntityName, "convo" | "setting">; id: string }
  | {
      clientOpId: string; op: "appendTurn"; taskId: string; turn: Turn;
      /// The kind of each question in `turn.questions`, in order (ADR 0099).
      /// Not on the wire: only the MCP connector sets it.
      askKinds?: (string | null)[];
    };

export type OpResult =
  | { clientOpId: string; status: "applied"; rev: number; seq?: number }
  | { clientOpId: string; status: "noop" }
  /// An agent change that waits for the person (ADR 0096 Ask me, #1817): a
  /// question turn on the task at `seq` asks to apply or dismiss it.
  | { clientOpId: string; status: "held"; taskId: string; seq: number }
  | { clientOpId: string; status: "dropped"; rev: number; reason: "deleted" }
  | {
      clientOpId: string; status: "rejected"; reason: string; rule?: string;
      /// On a ceiling refusal (ADR 0092): the number the account or task
      /// holds at most. The apps put it in the `taskLimit` prompt.
      limit?: number;
      /// On a `stale` notes refusal: the notes as they are now, to re-read.
      current?: { notes: string | null; noteRev: number };
    };

export interface PushResult {
  appliedThrough: number;
  results: OpResult[];
}

export interface PullResult {
  alerts?: Array<{ id: string; title: string; kind: string }>;
  /// Set when `since` is older than the tombstone purge horizon: the client
  /// must discard its cache and pull again from 0.
  resetRequired?: true;
  changes: Array<{ entity: EntityName | "turn"; row: Record<string, unknown> }>;
  nextSince: number;
  hasMore: boolean;
  /// `statDays=1` only (docs/USER_STATS_SPEC.md §5): every `stat_days` row,
  /// sent when they changed after `since` or `since` is 0. Read-only: the
  /// client replaces its copy and never pushes them.
  statDays?: Array<{ day: string; metric: string; count: number }>;
  /// `levelOffers=1` only (ADR 0098): the level offers the person sees now,
  /// on every page. The client replaces its copy and never pushes them.
  levelOffers?: LevelOffer[];
  /// `agentRuns=1` only (docs/TASK_FACTORY_SPEC.md §9, #1914): newest 20 runs
  /// per live task, on every page. Read-only: the client replaces its copy.
  agentRuns?: AgentRun[];
}
