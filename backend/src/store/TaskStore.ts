import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import { discardRestoreTest, restoreBackup, writeBackup, type BackupResult, type RestoreResult } from "../backups/snapshot.js";
import {
  AGENT_COMMENT_NOTIFICATION_MODES,
  ENTITIES,
  ENTITY_NAMES,
  MAX_CHECKLIST_ITEMS_PER_TASK,
  MAX_REFS_PER_TASK,
  MAX_TAGS_PER_TASK,
  MAX_USER_ATTACHMENT_BYTES,
  addMissingColumnsSQL,
  createTableSQL,
  decodeRow,
  encodeValue,
  mergeListSort,
  snapshotFits,
  type AgentCommentNotificationMode,
  type EntityName,
  type EntitySpec,
  type RefSnapshot,
} from "./columns.js";
import { CoreInputError, checklistOccurrenceId, doEndWins, findIssueRefs, occurrenceId, parseRef, resolveDoSessions, taskRefId, type CoreDoSession, type CoreRef } from "../core/index.js";
import type { Op, OpResult, PullResult, PushResult, Turn } from "./ops.js";
import { answersIssue, askedQuestions, legacyAnswer, legacyAsk, turnQuestionIssues, zodMessage, zTurnAnswers, zTurnQuestions, type TurnQuestion } from "./turnQuestions.js";
import { PLAN_TABLE, resolvePlan, type EntitlementRow, type PlanLimits } from "../entitlement/entitlement.js";
import { CEILINGS, ceilingRule, noFilesRule, type CeilingReason } from "../limits/ceilings.js";
import type { IcalTask } from "../ical.js";
import {
  MAX_CALENDAR_SOURCES,
  type CalendarSourcePublic,
  type CalendarSourceRecord,
} from "../calendarSources.js";
import { AGENT_ACCESS, DOMAIN_RULES, ENTITY_ENUMS, ENTITY_LIMITS, SETTINGS_REGISTRY, TURN_FIELDS } from "../generated/registries.js";
import { MCP_REFRESH_TTL_S } from "../shadow/tokens.js";
import { logEvent, randomId } from "../util.js";
import { RequestWindow, type RequestCount } from "../limits/requestBudget.js";
import { REFUSALS, type RefusalCode } from "../errors.js";
import { NO_AREA as NO_AREA_ID, agentEventVisible, areaInScope, cleanAreas, cleanStates, defaultAccess, filterAgentEvents, legacyAccess, levelOf, levelStates, parseAccess, primitivesFor, stateFor, type AgentAccess, type Primitive } from "./agentAccess.js";
import {
  AGENT_INDEX_ANY_CLIENT,
  answerTimeBucket,
  isExcludedAgentIndexStore,
  normalizeAgentClient,
  writeAgentIndexIncrements,
  type AgentClientConnection,
  type AgentIndexIncrement,
} from "./agentIndex.js";
import {
  sendAgentPushes,
  sendSyncPushes,
  type AgentPush,
  type PushKind,
  type PushPlatform,
  type PushTokenRow,
  type WidgetPlatform,
} from "../api/apns.js";
import {
  dispatchWidgetPush,
  isWidgetPlatform,
  normalizePushToken,
  WIDGET_PUSH_COALESCE_SECONDS,
} from "../api/widgetPush.js";
import {
  MAX_AGENT_WEBHOOKS,
  SSE_HEARTBEAT_MS,
  WEBHOOK_DISABLE_AFTER_FAILURES,
  WEBHOOK_OUTBOX_BACKOFF_MS,
  WEBHOOK_OUTBOX_BATCH,
  WEBHOOK_OUTBOX_MAX_ROWS_PER_HOOK,
  deliverWebhookEvent,
  formatSseEvent,
  formatSseKeepalive,
  formatSseReady,
  isRetryableWebhookStatus,
  isWakeEventKind,
  type AgentWebhookTarget,
} from "../api/agentWake.js";
import { projectStoreFor } from "./ProjectStore.js";
import {
  SEED_FIELDS,
  SERVER_SHARED_FIELDS,
  SHARED_FIELDS,
  SHARED_PROJECT_ROW,
  ShareBook,
  isSharedEntity,
  newSharedRowId,
  sharedColumn,
  type ShareDelivery,
  type ShareFields,
  type ShareInfo,
  type ShareRow,
  type ShareValue,
  type SharedEntity,
} from "./shares.js";
import { advancesBySchedule, repeatOccurrence, repeatWindow, type RepeatClocks } from "./repeatWindows.js";
import { mergeNotes } from "./mergeText.js";
import { StatBook } from "./stats.js";
import { LevelOffers, type OfferAnswer } from "./levelOffers.js";
import { AGENT_RUN_CLAIM_TIMEOUT_MS, AgentRunLog, type AgentRun } from "./agentRunLog.js";
import { OutcomeBook, answerOutcome, cleanKind, cleanSource, type ProposalOutcomes, type ProposalSource, type WorkDay } from "./agentOutcomes.js";
import type { StatClock, StatRow, StatTask } from "../core/index.js";
import type { BetaUsage } from "./betaInvites.js";
import { defaultAvatar, type StoredAvatar } from "./avatar.js";
import { AGENT_KEY_CLIENT, AGENT_KEY_CLIENT_NAME, AGENT_KEY_EXPIRES_AT, SESSION_HEADER, SessionBook, isWidgetClient, type CompanionKind, type RenewResult, type SessionGrant } from "./sessions.js";
import { NO_RETENTION_STAMPS, RETENTION_META, type RetentionStamps } from "./retentionRules.js";

/// Task fields only the app writes (docs/TASK_FADE_SPEC.md §3): the fade
/// clock and its outcome. An agent cannot keep a task alive by touching it.
const APP_ONLY_TASK_FIELDS = ["touchedAt", "deferCount", "fadedAt", "dropReason", "effort", "convoSeenSeq"] as const;

/// Per changed field: [before, after]. `null` means absent / cleared.
export type ChangeDiff = Record<string, [unknown, unknown]>;

/// The `meta` keys of the lifecycle mails (ADR 0076 decision 6): sent-at
/// stamps per mail and the opt-out, in ms.
export const LIFECYCLE_META = {
  welcome: "mail.welcomeSentAt",
  optOut: "mail.optOutAt",
} as const;

export interface LifecycleStamps { welcome: number | null; optOut: number | null }

/// What the admin page knows about one account (ADR 0043): counts, dates and
/// plan rows, never content.
export interface AccountSummary {
  firstSeen: number | null;
  lastChangeAt: number | null;
  signedIn: boolean;
  openTasks: number;
  closedTasks: number;
  projects: number;
  areas: number;
  sharedProjects: number;
  files: number;
  fileBytes: number;
  devices: { client: string | null; version: string | null; firstSeen: number; lastSeen: number; country?: string | null }[];
  /// The account's verified address. The account index adds it when it
  /// refreshes the summary (src/admin/accounts.ts accountEmail); the store
  /// itself leaves it out.
  email?: string | null;
  /// Each version a device ran in the last 90 days, one row per device and
  /// version (`device_versions`). Optional: summaries from before it lack it.
  versions?: { client: string | null; version: string; firstSeen: number; lastSeen: number }[];
  agents: { client: string; since: number; lastUsed: number }[];
  agentChangesWeek: number;
  webhooks: number;
  failingWebhooks: number;
  entitlements: Pick<EntitlementRow, "id" | "source" | "productId" | "expiresAt" | "status" | "plan" | "environment" | "signedAt">[];
  /// The last 7 days (ADR 0064 measurement): completed agent loops, and the
  /// tasks the user added, completed and moved to Today. Counts only.
  /// Optional: summaries from before it lack them.
  agentLoops7d?: number;
  userTasksAdded7d?: number;
  userTasksDone7d?: number;
  userMovedToday7d?: number;
  /// The loop counts per day (admin "Closing the loop"): `stat_days` rows of
  /// the last LOOP_DAYS days for `done`, `done_agent`, `created` and
  /// `created_agent` (ADR 0063), one entry per day with any of them. The day
  /// is the account's local day. Optional: summaries from before it lack it.
  loopDays?: LoopDay[];
  /// The synced appearance settings (#859): a choice from a fixed list, never
  /// text the user typed. Only for a signed-in account. Optional: summaries
  /// from before it lack it.
  appearance?: Appearance;
}

/// One day of an account's loop counts (AccountSummary.loopDays).
export interface LoopDay { day: string; done: number; doneAgent: number; created: number; createdAgent: number }

/// How many days of loop counts a summary carries: 30 days of series and
/// the 7 days before the first one, so a 7-day window ends on each of them.
export const LOOP_DAYS = 37;

/// The appearance settings the admin page counts (#859), from
/// `registry/settings.json`. "other" is a value outside the registry.
export interface Appearance {
  accentColor: string;
  canvasTexture: string;
  textureIntensity: number | "other";
  textureMotion: string;
}

/// Reads the appearance settings with `read` (a missing row is null). A
/// missing row counts as the registry default; a value outside the registry
/// enum or range counts as "other".
export function appearanceFromSettings(read: (key: string) => unknown): Appearance {
  const keys = SETTINGS_REGISTRY.keys;
  const choice = (key: "accentColor" | "canvasTexture" | "textureMotion"): string => {
    const spec = keys[key];
    const v = read(key);
    if (v === null || v === undefined) return spec.default;
    const allowed: readonly string[] = ENTITY_ENUMS[spec.enum];
    return typeof v === "string" && allowed.includes(v) ? v : "other";
  };
  const spec = keys.textureIntensity;
  const v = read("textureIntensity");
  const intensity = v === null || v === undefined ? spec.default
    : typeof v === "number" && Number.isInteger(v) && v >= spec.min && v <= spec.max ? v : "other";
  return { accentColor: choice("accentColor"), canvasTexture: choice("canvasTexture"), textureIntensity: intensity, textureMotion: choice("textureMotion") };
}

/// `GET /v1/access`: every place the account is signed in.
/// A widget session, listed under the device that minted it (#1119). Sign it
/// out alone with `DELETE /v1/access/devices/:sid`.
export interface AccessWidgetSession {
  sid: string;
  client: string | null;
  firstSeen: number;
  lastSeen: number;
}

export interface AccessSummary {
  /// One row per device. A widget session is never a row of its own while
  /// the device that minted it is listed: it is in that row's `widgets`.
  devices: { sid: string; client: string | null; firstSeen: number; lastSeen: number; current: boolean; syncing: boolean; companion?: boolean; widgets: AccessWidgetSession[] }[];
  /// The plan's syncing device cap (`null` = all devices sync).
  deviceLimit: number | null;
  /// The agents: one row per connected app (an MCP token family). `name` is
  /// the name the user gave it, else the name the client registered with.
  connections: { id: string; name: string; clientName: string; scope: string; createdAt: number; lastUsed: number; level: string; access: AgentAccess; paused: boolean }[];
  /// The agent count (every row in `connections`). `limit` is always null:
  /// no plan limits agents (ADR 0075).
  agents: { count: number; limit: number | null };
}

export interface ChangeEntry {
  rev: number;
  entity: string;
  id: string;
  op: string;
  fields: string[] | null;
  diff: ChangeDiff | null;
  actor: string;
  at: string;
  /// Why the writer made this change, when it said (agent writes).
  reason: string | null;
}

/// Why a claim was refused. Every value is a rule the agent must respect,
/// not a transient error to retry.
export type ClaimRefusal =
  | "not_found" | "closed" | "terminal" | "stopped" | "paused" | "agent_paused"
  | "your_turn" | "held" | "budget" | "doing" | "not_allowed";

/// What an undo of an agent's change did (ADR 0097): `changed` means the
/// person or another writer changed the row since, so the undo would
/// overwrite their work; `not_undoable` covers a change with nothing to put
/// back (a conversation turn, a row gone for good).
export type AgentUndoResult =
  | { status: "undone"; rev: number; purgedAttachmentIds: string[] }
  | { status: "not_found" | "changed" | "not_undoable" };

/// One row of an agent's Activity page (ADR 0096).
export type AgentActivityEntry =
  | { kind: "change"; at: string; entity: string; id: string; op: string; rev: number; fields: string[] | null; title: string | null; undoable: boolean }
  /// A change that waits for the person, or did (#1817). `state` is
  /// `pending` while its question is the task's last turn, `expired` when a
  /// newer turn replaced it, else `applied` or `dismissed`.
  | { kind: "held"; at: string; entity: "task"; id: string; seq: number; state: "pending" | "expired" | "applied" | "dismissed"; fields: string[]; title: string | null }
  | { kind: "refused"; at: string; entity: string; id: string; code: string; primitive: string | null; title: string | null };

export type ClaimResult =
  | { ok: true; holder: string; claimUntil: string; renewed: boolean; runsSinceUser: number }
  | { ok: false; reason: ClaimRefusal; holder?: string; claimUntil?: string };

/// What the user does now (docs/DO_SPEC.md §7). A stale Do is still here.
export interface Doing {
  sessionId: string;
  taskId: string;
  title: string;
  startedAt: string;
  plannedMinutes: number | null;
  confirmedAt: string | null;
  staleAt: string;
  isStale: boolean;
}

/// One thing an agent may need to react to. A pointer, never content: the
/// agent reads the task itself, so text in a task can never arrive as an
/// order through this feed.
export interface AgentEvent {
  rev: number;
  kind: "assigned" | "user_turn" | "stopped" | "resumed" | "paused" | "unpaused" | "do_started" | "do_ended" | "faded";
  taskId: string | null;
  at: string;
}

/// Public view of a per-user outbound agent wake webhook (never exposes `secret`).
export interface AgentWebhookPublic {
  id: string;
  url: string;
  enabled: boolean;
  createdAt: string;
  lastDeliveredAt: string | null;
  lastStatus: number | null;
  failureCount: number;
  connectionId: string | null;
}

/// Returned once on creation so the caller can store the signing secret.
export interface AgentWebhookCreated extends AgentWebhookPublic {
  secret: string;
}

/// Structured verification receipt for `verify:auto` (Tier 0/1) tasks (#1842).
export interface VerificationReceiptInput {
  taskId: string;
  producer: string;
  verifier: string;
  check: string;
  evidence: string;
  rollback: string;
}

export interface VerificationReceipt {
  producer: string;
  verifier: string;
  check: string;
  evidence: string;
  rollback: string;
  verifiedAt: string;
}

export type VerifyReceiptRefusal =
  | "not_found" | "closed" | "stopped" | "paused" | "agent_paused"
  | "in_review" | "not_allowed" | "verification_requires_human"
  | "self_verification" | "evidence_required" | "invalid_arguments";

export type VerifyReceiptResult =
  | { ok: true; taskId: string; endState: "agent_verified_done"; completedAt: string; receipt: VerificationReceipt; seq: number }
  | { ok: false; reason: VerifyReceiptRefusal; rule?: string };

/// The conversation end states that close it as done.
const DONE_END_STATES = new Set(["agent_done", "human_done", "agent_assisted_done", "agent_verified_done"]);

/// A logged task insert: the diff of a new row carries its status from null.
const isInsert = (diff: ChangeDiff) => "title" in diff && Array.isArray(diff.status) && diff.status[0] === null;

/// True when the diff moves `field` from a value that fails `test` to one
/// that passes it.
const becomes = (diff: ChangeDiff, field: string, test: (v: unknown) => boolean) => {
  const d = diff[field];
  return Array.isArray(d) && test(d[1]) && !test(d[0]);
};

/// Agent writers (the MCP connector) carry an `mcp:` actor. Everything else
/// (`app:<client>`) is the human.
export const isAgentActor = (actor: string) => actor.startsWith("mcp:");
/// The person of this account: not an agent, not another member of a shared
/// project, not the store itself.
const isOwnPerson = (actor: string) => !isAgentActor(actor) && !actor.startsWith("member:") && !actor.startsWith("system:");

/// Guidance attached to agent write refusals, so any connector or runner knows
/// the rule instead of retrying (ADR 0008). The text is the hint of the one
/// refusal table (src/errors.ts).
const AGENT_WRITE_CODES = [
  "stopped", "stale", "brief_is_users", "paused", "agent_paused", "retired:context", "human_only_do", "human_accepts",
  "human_ends", "in_review", "note_required", "closed", "human_only:assignee",
  "human_only:stoppedAt", "human_only:agentsPaused", "human_only:restore",
  "human_only:verificationMode", "self_verification", "evidence_required",
  "verification_requires_human", "reopen_window_expired",
  "not_allowed", "ask_first", "out_of_scope",
] as const satisfies readonly RefusalCode[];
export const AGENT_WRITE_RULES: Record<string, string> = Object.fromEntries(
  AGENT_WRITE_CODES.map((code) => [code, REFUSALS[code].hint]),
);

/// Lease bounds for a claim. An agent that stops writing loses the task when
/// the lease ends; the maximum keeps a crashed run from holding it for long.
export const CLAIM_TTL_DEFAULT_MS = DOMAIN_RULES.claimTtlDefaultSeconds * 1000;
export const CLAIM_TTL_MAX_MS = DOMAIN_RULES.claimTtlMaxSeconds * 1000;
/// Fresh claims allowed between two human turns on one task.
export const AGENT_RUN_BUDGET = DOMAIN_RULES.agentRunBudget;

const LOG_TEXT_MAX = 4_000;

// ---- notes (ADR 0012, docs/PROJECT_NOTES_SPEC.md §3–§4) ----

/// The containers whose notes are agent context, and the column that holds
/// them. An area's notes keep their old wire name.
export const NOTE_FIELD = { project: "notes", area: "context" } as const;
export type NoteContainer = keyof typeof NOTE_FIELD;
const isNoteContainer = (e: string): e is NoteContainer => e in NOTE_FIELD;

export interface NoteRevision {
  rev: number;
  actor: string;
  at: string;
  reason: string | null;
  /// Full text of this version (null = cleared). Omitted unless asked for.
  body?: string | null;
}

/// Notes split at the first line that is exactly `## Log`. Everything above
/// is the user's brief; everything below is the agent log. No such line
/// means the whole note is brief.
export function splitNotes(body: string | null | undefined): { brief: string; log: string | null } {
  if (!body) return { brief: "", log: null };
  const m = /^## Log[ \t]*$/m.exec(body);
  if (!m) return { brief: body, log: null };
  return { brief: body.slice(0, m.index), log: body.slice(m.index + m[0].length) };
}

/// The retired project `context` appended to the brief, above `## Log`.
function mergeContextIntoNotes(notes: string | null, context: string, day: string): string {
  const block = `## Context (merged ${day})\n\n${context.trim()}\n`;
  const { brief, log } = splitNotes(notes);
  const top = brief.trim() ? `${brief.trimEnd()}\n\n${block}` : block;
  return log === null ? top : `${top}\n## Log${log}`;
}

/// True when an agent may change notes from `before` to `after`: the brief
/// stays as it is (unless it was empty), and the log only grows at its end.
export function agentMayWriteNotes(before: string | null, after: string | null): boolean {
  const old = splitNotes(before);
  const next = splitNotes(after);
  if (old.brief.trim() !== "" && next.brief.trim() !== old.brief.trim()) return false;
  const oldLog = (old.log ?? "").trimEnd();
  return (next.log ?? "").startsWith(oldLog);
}

/// Long text (notes, artifacts) is cut in the log; the row itself keeps it.
/// True when an undo plan is an op to run (not null, not `changed`).
const isOp = (x: Op | "changed" | null): x is Op => x !== null && x !== "changed";

/// True for a value `clipForLog` cut short: it cannot be put back.
function isClipped(v: unknown): boolean {
  return typeof v === "string" && v.length === LOG_TEXT_MAX + 1 && v.endsWith("…");
}

// A calendar repeat's rows, as `reconcileRepeats` reads them (alias `t`). The
// `tasks_repeat_*` indexes hold exactly these, so the text must stay the same.
const REPEAT_SERIES = "COALESCE(t.recurrenceSeriesID, t.id)";
const REPEAT_SLOT = "COALESCE(t.recurrenceAnchorDate, t.scheduled)";
const REPEAT_ROW = "t.deletedAt IS NULL AND t.recurrenceMissed IS NOT NULL AND t.recurrenceUnit IS NOT NULL "
  + `AND COALESCE(t.kind, '') != 'heading' AND ${REPEAT_SLOT} IS NOT NULL`;
const REPEAT_INDEXES = [["tasks_repeat_series", REPEAT_ROW], ["tasks_repeat_open", `${REPEAT_ROW} AND t.status = 'open'`]]
  .map(([name, where]) => `CREATE INDEX IF NOT EXISTS ${name} ON tasks(${REPEAT_SERIES}, ${REPEAT_SLOT}, t.id) WHERE ${where};`)
  .join("\n").replaceAll("t.", "");
/// The rows an agent's change can be undone on (ADR 0097). A conversation
/// turn and a setting are not: a turn is a message, and settings stay the
/// person's.
const UNDOABLE_ENTITIES = new Set(["task", "area", "project", "checklistItem", "taskRef"]);
/// Stamps an undo neither checks nor puts back: any touch moves them, and
/// they say when, not what.
const UNDO_SKIPS = new Set(["touchedAt", "acknowledgedAt", "todayPosition", "updatedAt", "rev"]);

/// How a person took work out of Review, by the `endState` they set.
function reviewOutcome(endState: string | null): "accepted" | "sent_back" | null {
  if (endState === "open") return "sent_back";
  return endState === "agent_assisted_done" || endState === "human_done" ? "accepted" : null;
}

function clipForLog(v: unknown): unknown {
  if (typeof v === "string" && v.length > LOG_TEXT_MAX) return `${v.slice(0, LOG_TEXT_MAX)}…`;
  if (v !== null && typeof v === "object") {
    const s = JSON.stringify(v);
    if (s.length > LOG_TEXT_MAX) return `${s.slice(0, LOG_TEXT_MAX)}…`;
  }
  return v;
}

// TaskStore — one Durable Object per user, the single writer for that user's
// task data (docs/SEPTENA_BACKEND.md in the app repo, §4–§6).
//
// The DO serializes every call, so `rev` is a total order with no gaps visible
// to a reader: a pull never sees rev N+1 committed before rev N. Conflicts are
// field-level last-writer-wins by arrival order, because an upsert writes only
// the fields the push carried. A deleted row stays deleted (§6.4).

const DAY_MS = 24 * 60 * 60 * 1000;
/// A device slot holder that has not synced this long loses the slot to the
/// next device that syncs, with no prompt (spec §6.4 finding 1).
export const DEVICE_SLOT_INACTIVE_MS = 14 * DAY_MS;
/// Minimum interval between manual device slot moves (`POST /v1/entitlement/device`)
/// on a capped plan (spec §6.4 finding 2).
export const DEVICE_SLOT_MOVE_COOLDOWN_MS = DAY_MS;
const TOMBSTONE_TTL_MS = DOMAIN_RULES.tombstoneTtlDays * DAY_MS;
const CLIENT_OP_TTL_MS = DOMAIN_RULES.clientOpTtlDays * DAY_MS;
/// Idempotency keys (ADR 0050 §4): a key and its first result live 24 hours
/// per account. A key whose call has not finished (no result) is taken over
/// after IDEMPOTENCY_PENDING_MS, so a crashed call does not block its retry.
/// At most IDEMPOTENCY_MAX_KEYS rows; the oldest go first.
export const IDEMPOTENCY_TTL_MS = DAY_MS;
export const IDEMPOTENCY_PENDING_MS = 2 * 60_000;
export const IDEMPOTENCY_MAX_KEYS = 5_000;
/// A result larger than this is not kept: a repeat runs the call again.
export const IDEMPOTENCY_MAX_RESULT_BYTES = 512 * 1024;

export type IdempotencyStart =
  | { state: "new" }
  | { state: "replay"; result: string }
  | { state: "conflict" }
  | { state: "in_progress" };
/// A connection unused this long has an expired refresh token (src/shadow/tokens.ts).
const CONNECTION_TTL_MS = MCP_REFRESH_TTL_S * 1000;
/// How often a key in use moves its "last used".
const AGENT_KEY_TOUCH_MS = 60 * 60 * 1000;
/// How long the store remembers an item whose proposal the user turned down (#497).
const DISMISSED_REF_TTL_MS = 365 * DAY_MS;
const CHANGE_LOG_TTL_MS = DOMAIN_RULES.changeLogTtlDays * DAY_MS;
/// The most tasks a project may hold when it becomes shared.
const MAX_SHARE_TASKS = 5_000;
const SHARE_RETRY_MS = 30_000;
const MAX_PULL = ENTITY_LIMITS.maxPull;
const PAIR_FAIL_WINDOW_MS = 10 * 60 * 1000;

/// The turns table's columns, in the registry's order (`registry/entities.json` `turnFields`).
const TURN_COLUMNS = TURN_FIELDS;
/// The turns columns that hold JSON text.
const TURN_JSON_COLUMNS = ["options", "questions", "answers"] as const;

/// A decoded row as it crosses the RPC boundary: JSON values only.
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Row = { [key: string]: Json };

/// A turns row as the wire carries it: nulls dropped, options parsed. Shared
/// by pull and the MCP preview's reads.
function decodeTurnRow(raw: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = { ...raw };
  delete row.askKinds; // the store's own (ADR 0099), never on the wire
  for (const [k, v] of Object.entries(row)) if (v === null) delete row[k];
  for (const k of TURN_JSON_COLUMNS) if (typeof row[k] === "string") row[k] = JSON.parse(row[k] as string);
  return row;
}

/// One task's references and end state, as a list row shows them.
export type TaskLinkRow = {
  id: string;
  endState: string | null;
  refCount: number;
  /// The newest `issue` reference: the last one added.
  issue: { key: string; snapshot: RefSnapshot | null } | null;
};

/// What a new task was made from (docs/TASK_REFERENCES_SPEC.md §6.2).
/// `fromKeys` are the keys of its `from` references, in normal form.
export interface Capture {
  taskId: string;
  fromKeys: string[];
  allowDuplicate: boolean;
  /// An agent's own suggestion, not a user's request or a person's capture.
  suggestion: boolean;
  /// Where a suggestion comes from, with a hashed group (ADR 0099). Needs no
  /// `from` reference: `fromKeys` may be empty.
  proposalSource?: ProposalSource | null;
}

/// The task a capture met: the newest one made from one of its keys.
export interface CaptureHit {
  id: string;
  title: string;
  status: string;
  area: string | null;
  project: string | null;
  /// Open and not faded. Everything else is closed.
  active: boolean;
  keys: string[];
}

export type CaptureOutcome =
  | { existing: CaptureHit }
  | { existing: null; dismissed: string[] }
  | { existing: null; dismissed: null; results: OpResult[]; followUp: { id: string; title: string } | null };

/// A task that points at a key (`findByRef`).
export type RefHit = {
  id: string;
  title: string;
  status: string;
  area: string | null;
  project: string | null;
  faded: boolean;
  role: string;
};

/// An open task with a conversation, as the agent queue reads it.
export type ConvoCandidate = {
  id: string; title: string | null; confirmedIntent: string | null;
  assignee: string | null; endState: string | null;
  stoppedAt: string | null; claimedBy: string | null; claimUntil: string | null;
  lastProviderConfidence: number | null; awaitsHuman: number | null;
};

export interface PushOutcome {
  result: PushResult;
  /// Attachments this push deleted. The Worker removes their bytes from R2.
  purgedAttachmentIds: string[];
}

const SESSION_TAG_PREFIX = "sid:";
const sessionTag = (sid: string) => `${SESSION_TAG_PREFIX}${sid}`;

export class TaskStore extends DurableObject<Env> {
  private sql: SqlStorage;
  private sessions: SessionBook;
  private shares: ShareBook;
  /// User stats (docs/USER_STATS_SPEC.md): `stat_days`, counted in the
  /// transaction of each write.
  private stats: StatBook;
  /// How the person answered agents (ADR 0099): counts only, never synced.
  private outcomes: OutcomeBook;
  private offers: LevelOffers;
  private runLog: AgentRunLog;
  /// Something an offer rests on changed in this push (`refreshOffers`).
  private offersDirty = false;
  /// The account's day and UTC offset, read at most once a minute and again
  /// after each push (a push may change `homeTimezone`).
  private statClockCache: StatClock | null = null;
  private statClockAt = 0;
  private drainingShares = false;
  /// Shared projects this push asks to delete (`shareRefusal`).
  private doomedShares = new Set<string>();
  private sseSubscribers = new Set<{
    send: (chunk: string) => boolean;
    close: () => void;
    lastRev: number;
    sid: string | null;
  }>();
  private sseHeartbeatMs = SSE_HEARTBEAT_MS;
  /// The account's request budget window (ADR 0074 §6,
  /// src/limits/requestBudget.ts). In memory on purpose: a restart only
  /// starts the window again.
  private requests = new RequestWindow();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sessions = new SessionBook(this.sql);
    this.shares = new ShareBook(this.sql);
    this.stats = new StatBook(this.sql, { get: (k) => this.meta(k), set: (k, v) => this.setMeta(k, v) });
    this.outcomes = new OutcomeBook(this.sql, { get: (k) => this.meta(k), set: (k, v) => this.setMeta(k, v) });
    this.offers = new LevelOffers(this.sql, this.outcomes);
    this.runLog = new AgentRunLog(this.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
      if ((await ctx.storage.getAlarm()) === null) {
        await ctx.storage.setAlarm(Date.now() + DAY_MS);
      }
    });
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private migrate(): void {
    this.migrateTables();
    // The change log gained per-field before/after values after it shipped.
    const changeCols = new Set(
      this.sql.exec<{ name: string }>("PRAGMA table_info(changes)").toArray().map((r) => r.name),
    );
    if (!changeCols.has("diff")) this.sql.exec("ALTER TABLE changes ADD COLUMN diff TEXT");
    if (!changeCols.has("reason")) this.sql.exec("ALTER TABLE changes ADD COLUMN reason TEXT");
    // The connection (token family) behind an agent change (ADR 0096), for
    // the agent's Activity page.
    if (!changeCols.has("agent")) this.sql.exec("ALTER TABLE changes ADD COLUMN agent TEXT");
    // The question kind an agent acted on without asking (ADR 0099), so an
    // Undo ends that kind's streak.
    if (!changeCols.has("askKind")) this.sql.exec("ALTER TABLE changes ADD COLUMN askKind TEXT");
    this.sql.exec("CREATE INDEX IF NOT EXISTS changes_agent ON changes(agent, rev) WHERE agent IS NOT NULL");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS agent_refusals (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, familyId TEXT NOT NULL, at TEXT NOT NULL,
      entity TEXT NOT NULL, entityId TEXT NOT NULL, code TEXT NOT NULL, primitive TEXT
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS agent_refusals_family ON agent_refusals(familyId, seq)");
    // Agent changes that wait for the person (Ask me, #1817). `seq` is the
    // question turn on the task; `ops` the held ops, applied as they were.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pending_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, familyId TEXT NOT NULL, actor TEXT NOT NULL,
      taskId TEXT NOT NULL, seq INTEGER NOT NULL, ops TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', at TEXT NOT NULL, settledAt TEXT
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS pending_changes_turn ON pending_changes(taskId, seq)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS pending_changes_family ON pending_changes(familyId, id)");
    const convoCols = new Set(
      this.sql.exec<{ name: string }>("PRAGMA table_info(convos)").toArray().map((r) => r.name),
    );
    if (!convoCols.has("convoSeenSeq")) this.sql.exec("ALTER TABLE convos ADD COLUMN convoSeenSeq INTEGER");
    if (!convoCols.has("agentWorkAt")) this.sql.exec("ALTER TABLE convos ADD COLUMN agentWorkAt TEXT");
    // Structured agent questions and their answers (ADR 0071), JSON text.
    const turnCols = new Set(
      this.sql.exec<{ name: string }>("PRAGMA table_info(turns)").toArray().map((r) => r.name),
    );
    if (!turnCols.has("questions")) this.sql.exec("ALTER TABLE turns ADD COLUMN questions TEXT");
    if (!turnCols.has("answers")) this.sql.exec("ALTER TABLE turns ADD COLUMN answers TEXT");
    if (!turnCols.has("sourceClient")) this.sql.exec("ALTER TABLE turns ADD COLUMN sourceClient TEXT");
    // The kind of each question in `questions`, JSON text (ADR 0099). The
    // store's own: `decodeTurnRow` never sends it.
    if (!turnCols.has("askKinds")) this.sql.exec("ALTER TABLE turns ADD COLUMN askKinds TEXT");
    // Widget push tokens share the table with alert tokens (docs/WIDGETS_V2_SPEC.md §5.3).
    const pushCols = new Set(
      this.sql.exec<{ name: string }>("PRAGMA table_info(push_tokens)").toArray().map((r) => r.name),
    );
    if (!pushCols.has("kind")) this.sql.exec("ALTER TABLE push_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'alert'");
    if (this.meta("reviewUnfadeV1") === 0) {
      this.ctx.storage.transactionSync(() => {
        this.unfadeWaiting();
        this.setMeta("reviewUnfadeV1", 1);
      });
    }
    if (this.meta("notesV1") === 0) this.ctx.storage.transactionSync(() => this.migrateNotesV1());
    if (this.meta("staleFadesV1") === 0) {
      this.ctx.storage.transactionSync(() => {
        this.endStaleFades();
        this.setMeta("staleFadesV1", 1);
      });
    }
    if (this.meta("starredFadesV1") === 0) {
      this.ctx.storage.transactionSync(() => {
        this.endStaleFades();
        this.setMeta("starredFadesV1", 1);
      });
    }
    if (this.meta("issueRefsV1") === 0) {
      // A store must open even when this fails. The next start tries again.
      try {
        this.ctx.storage.transactionSync(() => {
          this.backfillIssueRefs();
          this.setMeta("issueRefsV1", 1);
        });
      } catch (e) {
        logEvent("issue_refs_backfill_failed", { error: e instanceof CoreInputError ? e.message : "unexpected" });
      }
    }
    // User stats: the history the task rows still show, once (§5). It runs
    // on wake, before any write can count, so nothing counts twice.
    if (this.meta("statsBackfillV1") === 0) {
      try {
        this.ctx.storage.transactionSync(() => this.stats.backfill(this.statClock(), this.meta("rev")));
      } catch (e) {
        logEvent("stats_backfill_failed", { error: e instanceof CoreInputError ? e.message : "unexpected" });
        this.stats.skipBackfill();
      }
      this.statClockCache = null;
    }
    // Agent outcomes: the `work` counts the logs still show, once (ADR 0099).
    // A store must open even when this fails.
    try {
      if (!this.outcomes.filled) this.ctx.storage.transactionSync(() => this.outcomes.fill(UNDOABLE_ENTITIES, UNDO_SKIPS));
    } catch {
      logEvent("agent_outcomes_fill_failed", { error: "unexpected" });
      try { this.outcomes.skipFill(); } catch { /* the next start tries again */ }
    }
  }

  // ---- agent outcomes (ADR 0099, src/store/agentOutcomes.ts) ----

  /// Counts inside the transaction of the write it counts, in a savepoint of
  /// its own: a failure takes back the count alone, never the person's write.
  private tally(count: () => void): void {
    this.offersDirty = true;
    try {
      this.ctx.storage.transactionSync(count);
    } catch {
      logEvent("agent_outcomes_count_failed", { error: "unexpected" });
    }
  }

  /// `changed`: an agent write that Activity can undo (`undoOpFor`).
  private tallyChange(actor: string, now: string): void {
    const family = isAgentActor(actor) ? this.agentFamily : null;
    if (family) this.tally(() => this.outcomes.work(family, "changed", now));
  }

  /// A person's write of a conversation's `endState`: out of Review is
  /// `accepted` or `sent_back`, back into Review takes that answer back.
  private tallyReview(
    taskId: string,
    before: string | null,
    after: string | null,
    actor: string,
    now: string,
    handedOffAt: string | null = null,
    agentIndexEvents?: AgentIndexIncrement[],
  ): void {
    if (!isOwnPerson(actor) || before === after) return;
    if (before === "needs_verify") {
      const outcome = reviewOutcome(after);
      if (outcome) {
        const source = this.handoffSource(taskId, Number.MAX_SAFE_INTEGER);
        this.tally(() => this.outcomes.work(source?.agent ?? null, outcome, now));
        if (agentIndexEvents && this.canCollectAgentIndex()) {
          const day = now.slice(0, 10);
          const agentClient = this.resolveAgentIndexClient(source?.agent ?? null, source?.actor ?? null);
          agentIndexEvents.push({
            day,
            metric: outcome === "accepted" ? "agent_accepted" : "agent_sent_back",
            agentClient,
          });
          const bucket = answerTimeBucket(handedOffAt, now);
          if (bucket) agentIndexEvents.push({ day, metric: bucket, agentClient });
        }
      }
    } else if (after === "needs_verify") {
      this.tally(() => {
        // The write that took the work out: the newest `endState` change
        // before this one.
        const left = this.sql.exec<{ rev: number; at: string; actor: string; was: string | null; became: string | null }>(
          `SELECT rev, at, actor, json_extract(diff, '$.endState[0]') AS was, json_extract(diff, '$.endState[1]') AS became
           FROM changes WHERE entity = 'convo' AND id = ? AND json_type(diff, '$.endState') IS NOT NULL ORDER BY rev DESC LIMIT 1`, taskId,
        ).toArray()[0];
        const outcome = left ? reviewOutcome(left.became) : null;
        if (left?.was !== "needs_verify" || !outcome || !isOwnPerson(left.actor)) return;
        this.outcomes.unwork(this.handoffFamily(taskId, left.rev), outcome, left.at);
      });
    }
  }

  /// The connection and actor whose write last set `needs_verify` before `rev`.
  /// A person who takes an answer back also sets it: that is not a hand-off.
  private handoffSource(taskId: string, rev: number): { agent: string | null; actor: string | null } | null {
    return this.sql.exec<{ agent: string | null; actor: string | null }>(
      `SELECT agent, actor FROM changes WHERE entity = 'convo' AND id = ? AND rev < ? AND actor LIKE 'mcp:%'
         AND json_extract(diff, '$.endState[1]') = 'needs_verify' ORDER BY rev DESC LIMIT 1`, taskId, rev,
    ).toArray()[0] ?? null;
  }

  /// The connection whose write last set `needs_verify` before `rev`. A
  /// person who takes an answer back also sets it: that is not a hand-off.
  private handoffFamily(taskId: string, rev: number): string | null {
    return this.handoffSource(taskId, rev)?.agent ?? null;
  }

  // ---- opt-in agent index (ADR 0091 §6, docs/AGENT_INDEX_SPEC.md) ----

  private canCollectAgentIndex(): boolean {
    return Boolean(this.env.AGENT_INDEX) && this.env.AGENT_INDEX_COLLECT === "true";
  }

  private resolveAgentIndexClient(familyId: string | null, actor: string | null): string {
    const connection = familyId
      ? (this.sql.exec<AgentClientConnection>(
        "SELECT clientId, clientName, label FROM connections WHERE familyId = ?", familyId,
      ).toArray()[0] ?? null)
      : null;
    return normalizeAgentClient({ connection, actor });
  }

  /// Non-blocking D1 increment after SQLite commit, gated on binding,
  /// AGENT_INDEX_COLLECT, synced agentIndexOptIn, and non-excluded account.
  private flushAgentIndex(increments: readonly AgentIndexIncrement[]): void {
    if (increments.length === 0) return;
    if (!this.env.AGENT_INDEX) return;
    if (this.env.AGENT_INDEX_COLLECT !== "true") return;
    if (this.readSetting("agentIndexOptIn") !== true) return;
    if (isExcludedAgentIndexStore(this.ctx, this.env)) return;
    const delivery = writeAgentIndexIncrements(this.env.AGENT_INDEX, increments);
    if (typeof this.ctx.waitUntil === "function") {
      this.ctx.waitUntil(delivery);
    } else {
      void delivery;
    }
  }

  /// A person's write to a task an agent made: the answer to a proposal.
  /// `forgetTurnDown` and the two turn-downs count on their own.
  private tallyProposal(taskId: string, before: Record<string, unknown>, fields: Record<string, unknown>, actor: string, now: string): void {
    if (!isOwnPerson(actor) || before.source !== "mcp") return;
    const accepts = !before.acknowledgedAt && !!fields.acknowledgedAt;
    const takesBack = !!before.acknowledgedAt && "acknowledgedAt" in fields && !fields.acknowledgedAt;
    // An Undo from Activity puts a title back; it is not the person's wording.
    const retitles = !this.undoing && "title" in fields && fields.title !== before.title;
    if (!accepts && !takesBack && !retitles) return;
    this.tally(() => {
      if (accepts) this.outcomes.answer(taskId, "accepted", now);
      if (takesBack) this.outcomes.unanswer(taskId, "accepted", now);
      if (retitles) this.outcomes.retitle(taskId, now);
    });
  }

  /// The person's answer to a question with kinds. A question takes one
  /// answer: any turn after it makes a second one stale (`appendTurn`).
  private tallyAnswer(taskId: string, turn: Turn, actor: string, now: string): void {
    if (!isOwnPerson(actor) || turn.role !== "user" || !turn.inReplyTo) return;
    const asked = this.sql.exec<{ questions: string | null; askKinds: string | null }>(
      "SELECT questions, askKinds FROM turns WHERE taskId = ? AND seq = ?", taskId, turn.inReplyTo,
    ).toArray()[0];
    if (!asked?.askKinds || !asked.questions) return;
    this.tally(() => {
      const questions = JSON.parse(asked.questions!) as TurnQuestion[];
      const kinds = JSON.parse(asked.askKinds!) as (string | null)[];
      // A client from before `answers` answers the first question only.
      const answers = turn.answers ?? [{ chosen: turn.chosen ? [turn.chosen] : [], otherText: turn.otherText }];
      const family = this.sql.exec<{ agent: string | null }>(
        "SELECT agent FROM changes WHERE entity = 'turn' AND id = ? AND op = 'append'", `${taskId}:${turn.inReplyTo}`,
      ).toArray()[0]?.agent ?? null;
      answers.forEach((answer, i) => {
        const kind = kinds[i];
        const outcome = kind && questions[i] ? answerOutcome(questions[i], answer) : null;
        if (kind && outcome) this.outcomes.question(family, kind, outcome, now);
      });
    });
  }

  /// How the person answered proposals from this source, and from this group
  /// when it names one. Null for a source or a group the store cannot hold.
  proposalOutcomes(source: ProposalSource): ProposalOutcomes | null {
    return this.outcomes.proposals(source);
  }

  /// The question kinds whose last answers all took the recommended option.
  askStreaks(familyId: string): string[] {
    return this.outcomes.streaks(familyId);
  }

  /// One connection's `work` counts per day, for the level offers (ADR 0098,
  /// #1826). Never for an agent.
  workOutcomes(familyId: string): WorkDay[] {
    return this.outcomes.workDays(familyId);
  }

  // ---- user stats (docs/USER_STATS_SPEC.md, src/store/stats.ts) ----

  private statClock(): StatClock {
    const now = Date.now();
    if (!this.statClockCache || now - this.statClockAt > 60_000) {
      this.statClockCache = StatBook.clock(this.readSetting("homeTimezone"));
      this.statClockAt = now;
    }
    return this.statClockCache;
  }

  /// The stats row of a task before a write, when the write can count.
  private statBefore(entity: string, id: string, fields: Record<string, unknown> | null): StatTask | null | undefined {
    if (entity === "task") return this.stats.task(id);
    if (entity === "convo" && fields && "endState" in fields) return this.stats.task(id);
    return undefined;
  }

  /// Counts a task (or its conversation's `endState`) write. A failure in
  /// the stats never fails the write: it is logged and skipped.
  private countTask(id: string, before: StatTask | null | undefined, actor: string): void {
    if (before === undefined) return;
    try {
      this.stats.countTask(before, this.stats.task(id), actor, this.statClock());
    } catch (e) {
      logEvent("stats_count_failed", { error: e instanceof CoreInputError ? e.message : "unexpected" });
    }
  }

  private countSweep(before: unknown, after: unknown, actor: string): void {
    try {
      this.stats.countSweep(before, after, actor, this.statClock());
    } catch (e) {
      logEvent("stats_count_failed", { error: e instanceof CoreInputError ? e.message : "unexpected" });
    }
  }

  /// Every `stat_days` row (export, tests).
  readStatDays(): StatRow[] {
    return this.stats.rows();
  }

  /// A device's local counts from before it had an account, once (§5).
  /// Ignored (false) unless the account may still take a seed.
  seedStatDays(rows: StatRow[]): boolean {
    const taken = this.ctx.storage.transactionSync(() => this.stats.seed(rows, () => this.nextRev()));
    if (taken) this.broadcast(this.meta("rev"));
    return taken;
  }

  /// "Clear reflection stats": wipes `stat_days`, never a task. Answers the
  /// rows removed.
  clearStatDays(): number {
    const n = this.ctx.storage.transactionSync(() => this.stats.clear(() => this.nextRev()));
    this.broadcast(this.meta("rev"));
    return n;
  }

  /// Waiting (docs/REVIEW_SPEC.md §6): a write that starts a wait without a
  /// day gets today's (UTC; clients send their own local day), and a write
  /// that ends the wait clears its day. A change of who keeps the first day.
  private stampWaiting(row: Record<string, unknown> | null, fields: Record<string, unknown>, names: string[]): void {
    const who = typeof fields.waitingOn === "string" ? fields.waitingOn.trim() : "";
    const add = (f: string) => { if (!names.includes(f)) names.push(f); };
    if (!who) {
      fields.waitingOn = null;
      fields.waitingSince = null;
      add("waitingSince");
      return;
    }
    fields.waitingOn = who;
    if (row?.waitingOn && row.waitingSince && !("waitingSince" in fields)) return;
    if (typeof fields.waitingSince !== "string") {
      fields.waitingSince = new Date().toISOString().slice(0, 10);
      add("waitingSince");
    }
  }

  /// Shared assignment (docs/PROJECT_SHARING_SPEC.md §3, #672): optimistically
  /// stamps `assignedBy` and `assignedAt` on local write (ProjectStore stamps
  /// them authoritatively on echo), and clears all three when unassigned or
  /// moved out of a shared project.
  private stampAssignment(row: Record<string, unknown> | null, fields: Record<string, unknown>, names: string[]): void {
    const add = (f: string) => { if (!names.includes(f)) names.push(f); };
    const prevProject = typeof row?.project === "string" ? row.project : null;
    const nextProject = ("project" in fields ? fields.project : prevProject) as string | null | undefined;
    if (prevProject && prevProject !== nextProject && this.shares.forProject(prevProject)) {
      if (!("assignedTo" in fields) || !fields.assignedTo) {
        fields.assignedTo = null;
        fields.assignedBy = null;
        fields.assignedAt = null;
        add("assignedTo");
        add("assignedBy");
        add("assignedAt");
      }
    }
    if (!("assignedTo" in fields)) return;
    const who = typeof fields.assignedTo === "string" ? fields.assignedTo.trim() : "";
    const share = this.shares.forProject(nextProject);
    if (!who || !share) {
      fields.assignedTo = null;
      fields.assignedBy = null;
      fields.assignedAt = null;
      add("assignedBy");
      add("assignedAt");
      return;
    }
    fields.assignedTo = who;
    if (who !== (row?.assignedTo ?? null) || !row?.assignedBy || !row?.assignedAt) {
      fields.assignedBy = share.memberId;
      fields.assignedAt = new Date().toISOString().slice(0, 10);
      add("assignedBy");
      add("assignedAt");
    }
  }

  /// Shared task waiting (ADR 0053, #672): this user assigned an open shared
  /// task to another member.
  private isSharedWaiting(task: Record<string, unknown>): boolean {
    const project = typeof task.project === "string" ? task.project : null;
    const assignedTo = typeof task.assignedTo === "string" ? task.assignedTo : null;
    const assignedBy = typeof task.assignedBy === "string" ? task.assignedBy : null;
    if (!project || !assignedTo || !assignedBy) return false;
    const share = this.shares.forProject(project);
    return !!share && assignedTo !== share.memberId && assignedBy === share.memberId;
  }

  /// True when an open row is marked faded and may not be
  /// (docs/TASK_FADE_SPEC.md §4.1): it has a deadline, is starred, or a touch
  /// is newer than the fade. The last case is a device that pushes an old fade
  /// over a task the human touched since.
  private fadeEnds(task: Record<string, unknown>): boolean {
    if (!task.fadedAt || task.status !== "open") return false;
    // A task that waits on a person never fades (ADR 0053).
    if (task.waitingOn || this.isSharedWaiting(task)) return true;
    // An unaccepted proposal expires with or without a date or star (ADR 0039).
    if ((task.deadline || task.starred) && !(task.source === "mcp" && !task.acknowledgedAt)) return true;
    return !!task.touchedAt && Date.parse(task.touchedAt as string) > Date.parse(task.fadedAt as string);
  }

  /// True when a push fades a task that its device did not know well enough to
  /// fade (docs/TASK_FADE_SPEC.md §4.1): the task was touched inside the fade
  /// window, has a date ahead, or waits on the user or an agent. A push that
  /// carries its own `touchedAt` knew the touch.
  private fadeIsStale(taskId: string, row: Record<string, unknown>, fields: Record<string, unknown>): boolean {
    if (typeof fields.fadedAt !== "string" || row.fadedAt) return false;
    const at = Date.parse(fields.fadedAt);
    if (!("touchedAt" in fields)) {
      const touched = row.touchedAt as string | null;
      if (touched && at - Date.parse(touched) < DOMAIN_RULES.fadeWindowDays * DAY_MS) return true;
      const proposal = row.source === "mcp" && !row.acknowledgedAt && !touched;
      const scheduled = row.scheduled as string | null;
      if (scheduled && !proposal && scheduled > fields.fadedAt.slice(0, 10)) return true;
    }
    const convo = this.sql.exec<{ assignee: string | null; endState: string | null }>(
      "SELECT assignee, endState FROM convos WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    return !!row.waitingOn || this.isSharedWaiting(row) || convo?.assignee === "claude" || convo?.endState === "needs_verify" || this.awaitsHuman(taskId);
  }

  /// One time: ends the fade of every row `fadeEnds` is true for, so rows
  /// written before the rule come back on every device.
  endStaleFades(): number {
    const now = new Date().toISOString();
    const rows = this.sql.exec("SELECT * FROM tasks WHERE fadedAt IS NOT NULL AND deletedAt IS NULL").toArray()
      .filter((r) => this.fadeEnds(r));
    for (const r of rows) {
      const rev = this.nextRev();
      this.sql.exec("UPDATE tasks SET fadedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?", rev, now, r.id);
      this.log(rev, "task", r.id as string, "upsert", ["fadedAt"], null, "system:migration", now, { fadedAt: [r.fadedAt, null] });
    }
    return rows.length;
  }

  /// One time (docs/TASK_REFERENCES_SPEC.md §6.6, ADR 0033): every task whose
  /// conversation text names a GitHub issue or pull request gets one `about`
  /// reference to it. The search order is the app's `TaskConvo.linkedIssue`:
  /// artifact refs, body and title, the handoff payload, the end-state note,
  /// then the newest provider turn (note, then question). It runs again
  /// without effect. Returns how many references it added.
  backfillIssueRefs(): number {
    const now = new Date().toISOString();
    const tasks = this.sql.exec<{ id: string; artifact: string | null; handoff: string | null; endStateNote: string | null }>(`
      SELECT t.id AS id, c.artifact AS artifact, c.handoff AS handoff, c.endStateNote AS endStateNote
      FROM tasks t LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL
      WHERE t.deletedAt IS NULL
        AND (c.artifact LIKE '%github.com%' OR c.handoff LIKE '%github.com%' OR c.endStateNote LIKE '%github.com%'
             OR EXISTS (SELECT 1 FROM turns WHERE taskId = t.id AND role = 'provider'
                          AND (note LIKE '%github.com%' OR question LIKE '%github.com%')))
      ORDER BY t.rev
    `).toArray();
    let added = 0;
    for (const t of tasks) {
      const artifact = t.artifact ? (JSON.parse(t.artifact) as { title?: string; body?: string; refs?: string[] }) : null;
      const handoff = t.handoff ? (JSON.parse(t.handoff) as { payload?: string }) : null;
      const texts: (string | null | undefined)[] = [
        ...(artifact?.refs ?? []), artifact?.body, artifact?.title, handoff?.payload, t.endStateNote,
      ];
      const turns = this.sql.exec<{ note: string | null; question: string | null }>(
        "SELECT note, question FROM turns WHERE taskId = ? AND role = 'provider' ORDER BY seq DESC", t.id,
      ).toArray();
      for (const turn of turns) texts.push(turn.note, turn.question);
      for (const text of texts) {
        const [ref] = text ? findIssueRefs(text) : [];
        if (!ref) continue;
        if (this.addIssueRef(t.id, ref, "system:migration", now)) added++;
        break;
      }
    }
    return added;
  }

  /// One time (ADR 0012): give every existing note a first revision, then
  /// merge each project's retired `context` into its notes, above `## Log`.
  private migrateNotesV1(): void {
    const now = new Date().toISOString();
    for (const container of Object.keys(NOTE_FIELD) as NoteContainer[]) {
      const field = NOTE_FIELD[container];
      const table = ENTITIES[container].table;
      const rows = this.sql.exec<{ id: string; body: string | null }>(
        `SELECT id, "${field}" AS body FROM ${table} WHERE deletedAt IS NULL AND "${field}" IS NOT NULL AND "${field}" != '' AND COALESCE(noteRev, 0) = 0`,
      ).toArray();
      for (const r of rows) this.recordNoteRevision(container, r.id, r.body, "system:migration", now, 0, "first revision");
    }
    const merges = this.sql.exec<{ id: string; notes: string | null; context: string; noteRev: number | null }>(
      "SELECT id, notes, context, noteRev FROM projects WHERE deletedAt IS NULL AND context IS NOT NULL AND TRIM(context) != ''",
    ).toArray();
    const reason = "merge project context into notes";
    for (const r of merges) {
      const notes = mergeContextIntoNotes(r.notes, r.context, now.slice(0, 10));
      const rev = this.nextRev();
      this.sql.exec("UPDATE projects SET notes = ?, context = NULL, rev = ?, updatedAt = ? WHERE id = ?", notes, rev, now, r.id);
      const prevReason = this.reason;
      this.reason = reason;
      this.log(rev, "project", r.id, "upsert", ["notes", "context"], null, "system:migration", now,
        this.diffFor({ notes: r.notes, context: r.context }, { notes, context: null }));
      this.reason = prevReason;
      this.recordNoteRevision("project", r.id, notes, "system:migration", now, r.noteRev ?? 0, reason);
    }
    this.setMeta("notesV1", 1);
  }

  /// Writes one notes revision and bumps the row's `noteRev`. Returns it.
  private recordNoteRevision(
    container: NoteContainer, id: string, body: string | null, actor: string, at: string,
    prevNoteRev: number, reason: string | null,
  ): number {
    const noteRev = prevNoteRev + 1;
    this.sql.exec(`UPDATE ${ENTITIES[container].table} SET noteRev = ? WHERE id = ?`, noteRev, id);
    this.sql.exec(
      "INSERT INTO note_revisions (container, id, rev, body, actor, at, reason) VALUES (?, ?, ?, ?, ?, ?, ?)",
      container, id, noteRev, body, actor, at, reason,
    );
    return noteRev;
  }

  /// The notes refusal for an agent upsert on a project or area, or null.
  private agentNotesRefusal(
    op: Extract<Op, { op: "upsert" }>, container: NoteContainer, row: Record<string, unknown> | undefined,
  ): { reason: string; current?: { notes: string | null; noteRev: number } } | null {
    const field = NOTE_FIELD[container];
    if (!(field in op.fields)) return null;
    if (!row) return null; // A new container has nothing to overwrite.
    const before = (row[field] as string | null) ?? null;
    const noteRev = (row.noteRev as number | null) ?? 0;
    if (op.baseNoteRev !== noteRev) return { reason: "stale", current: { notes: before, noteRev } };
    if (!agentMayWriteNotes(before, (op.fields[field] as string | null) ?? null)) return { reason: "brief_is_users" };
    return null;
  }

  private migrateTables(): void {
    for (const name of ENTITY_NAMES) {
      const spec = ENTITIES[name];
      this.sql.exec(createTableSQL(spec));
      const existing = new Set(
        this.sql.exec<{ name: string }>(`PRAGMA table_info(${spec.table})`).toArray().map((r) => r.name),
      );
      for (const stmt of addMissingColumnsSQL(spec, existing)) this.sql.exec(stmt);
    }
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS turns (
        taskId TEXT NOT NULL, seq INTEGER NOT NULL,
        role TEXT NOT NULL, step TEXT NOT NULL, provider TEXT, sourceClient TEXT, confidence REAL,
        question TEXT, options TEXT, chosen TEXT, otherText TEXT,
        questions TEXT, answers TEXT,
        inReplyTo INTEGER, note TEXT, ts TEXT NOT NULL,
        rev INTEGER NOT NULL, updatedAt TEXT NOT NULL,
        PRIMARY KEY (taskId, seq)
      );
      CREATE INDEX IF NOT EXISTS turns_rev ON turns(rev);
      CREATE TABLE IF NOT EXISTS changes (
        rev INTEGER PRIMARY KEY, entity TEXT NOT NULL, id TEXT NOT NULL,
        op TEXT NOT NULL, fields TEXT, clientOpId TEXT, actor TEXT NOT NULL, at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS changes_row ON changes(entity, id, rev);
      CREATE TABLE IF NOT EXISTS dismissed_refs (key TEXT PRIMARY KEY, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS client_ops (
        clientOpId TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        key TEXT PRIMARY KEY, hash TEXT NOT NULL, result TEXT, at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idempotency_keys_at ON idempotency_keys(at);
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY, createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS note_revisions (
        container TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL,
        body TEXT, actor TEXT NOT NULL, at TEXT NOT NULL, reason TEXT,
        PRIMARY KEY (container, id, rev)
      );
      CREATE TABLE IF NOT EXISTS entitlements (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, productId TEXT, expiresAt INTEGER,
        originalTransactionId TEXT, status TEXT NOT NULL, environment TEXT, note TEXT,
        signedAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS task_ref_removals (
        taskId TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL,
        PRIMARY KEY (taskId, key)
      );
      CREATE TABLE IF NOT EXISTS ical_feed (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        token TEXT NOT NULL,
        tokenHash TEXT NOT NULL,
        scope TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS calendar_sources (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        urlCiphertext TEXT NOT NULL,
        urlHash TEXT NOT NULL UNIQUE,
        color TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS checklist_items_task ON checklist_items(taskId);
      CREATE INDEX IF NOT EXISTS task_refs_task ON task_refs(taskId);
      CREATE INDEX IF NOT EXISTS task_refs_key ON task_refs(key);
      CREATE INDEX IF NOT EXISTS tags_name_ci ON tags(lower(name));
      ${REPEAT_INDEXES}
      CREATE TABLE IF NOT EXISTS devices (
        sid TEXT PRIMARY KEY, client TEXT, firstSeen INTEGER NOT NULL,
        lastSeen INTEGER NOT NULL, slotAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS device_versions (
        sid TEXT NOT NULL, client TEXT, version TEXT NOT NULL,
        firstSeen INTEGER NOT NULL, lastSeen INTEGER NOT NULL,
        PRIMARY KEY (sid, version)
      );
      CREATE TABLE IF NOT EXISTS usage (
        key TEXT PRIMARY KEY, count INTEGER NOT NULL, updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS connections (
        familyId TEXT PRIMARY KEY, clientId TEXT NOT NULL, clientName TEXT NOT NULL,
        scope TEXT NOT NULL, createdAt INTEGER NOT NULL, lastUsed INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_tokens (
        token TEXT PRIMARY KEY,
        deviceId TEXT,
        platform TEXT NOT NULL,
        sandbox INTEGER NOT NULL DEFAULT 0,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS push_tokens_device ON push_tokens(deviceId);
      CREATE TABLE IF NOT EXISTS agent_webhooks (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        lastDeliveredAt TEXT,
        lastStatus INTEGER,
        failureCount INTEGER NOT NULL DEFAULT 0,
        connectionId TEXT
      );
      CREATE TABLE IF NOT EXISTS agent_webhook_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        webhookId TEXT NOT NULL,
        rev INTEGER NOT NULL,
        kind TEXT NOT NULL,
        taskId TEXT,
        eventAt TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        nextAt INTEGER NOT NULL,
        runId TEXT
      );
      CREATE INDEX IF NOT EXISTS agent_webhook_outbox_due ON agent_webhook_outbox(nextAt, id);
      CREATE INDEX IF NOT EXISTS agent_webhook_outbox_hook ON agent_webhook_outbox(webhookId);
      CREATE TABLE IF NOT EXISTS review_alerts (
        taskId TEXT PRIMARY KEY, rev INTEGER NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS review_alerts_rev ON review_alerts(rev);
      CREATE TABLE IF NOT EXISTS agent_notification_digest (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        taskId TEXT NOT NULL,
        taskTitle TEXT NOT NULL,
        kind TEXT NOT NULL,
        agentName TEXT,
        snippet TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS companion_day_blocks (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        day TEXT NOT NULL,
        blocksJson TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS avatar (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS identity_keys (
        key TEXT PRIMARY KEY,
        createdAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mail_address (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        email TEXT NOT NULL,
        provider TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
    `);
    this.sessions.migrate();
    this.shares.migrate();
    this.stats.migrate();
    this.outcomes.migrate();
    this.offers.migrate();
    this.runLog.migrate();
    const outboxCols = this.sql.exec<{ name: string }>("PRAGMA table_info(agent_webhook_outbox)").toArray().map((r) => r.name);
    if (!outboxCols.includes("runId")) this.sql.exec("ALTER TABLE agent_webhook_outbox ADD COLUMN runId TEXT");
    this.sql.exec("CREATE INDEX IF NOT EXISTS agent_webhook_outbox_run ON agent_webhook_outbox(runId)");
    // Optional link from a webhook to one agent connection so deliveries follow
    // that connection's list scope (#1820). Existing rows stay NULL (all lists).
    const webhookCols = this.sql.exec<{ name: string }>("PRAGMA table_info(agent_webhooks)").toArray().map((r) => r.name);
    if (!webhookCols.includes("connectionId")) this.sql.exec("ALTER TABLE agent_webhooks ADD COLUMN connectionId TEXT");
    this.sql.exec("CREATE INDEX IF NOT EXISTS agent_webhooks_connection ON agent_webhooks(connectionId)");
    // The name the user gave an agent (pairing or Settings rename). Null =
    // the client's registered name.
    const connectionCols = this.sql.exec<{ name: string }>("PRAGMA table_info(connections)").toArray().map((r) => r.name);
    // The plan a grant gives (ADR 0045); null = Plus.
    const entitlementCols = this.sql.exec<{ name: string }>("PRAGMA table_info(entitlements)").toArray().map((r) => r.name);
    if (!entitlementCols.includes("plan")) this.sql.exec("ALTER TABLE entitlements ADD COLUMN plan TEXT");
    // The app version a device last sent (`X-Septena-Version`).
    const deviceCols = this.sql.exec<{ name: string }>("PRAGMA table_info(devices)").toArray().map((r) => r.name);
    if (!deviceCols.includes("version")) this.sql.exec("ALTER TABLE devices ADD COLUMN version TEXT");
    if (!deviceCols.includes("companion")) this.sql.exec("ALTER TABLE devices ADD COLUMN companion INTEGER NOT NULL DEFAULT 0");
    // The country Cloudflare saw on the device's last request (ISO 3166-1
    // alpha-2, from request.cf.country). Never an IP or a city (/privacy).
    if (!deviceCols.includes("country")) this.sql.exec("ALTER TABLE devices ADD COLUMN country TEXT");
    if (!connectionCols.includes("label")) this.sql.exec("ALTER TABLE connections ADD COLUMN label TEXT");
    // What the agent may do (ADR 0096). Every agent connected before it
    // keeps what it could do (`legacy`), so no running agent changes.
    if (!connectionCols.includes("access")) {
      this.sql.exec("ALTER TABLE connections ADD COLUMN access TEXT");
      this.sql.exec("UPDATE connections SET access = ?", JSON.stringify(legacyAccess()));
    }
    // Pause one agent (#1916). Current rows stay not paused (NULL).
    if (!connectionCols.includes("pausedAt")) this.sql.exec("ALTER TABLE connections ADD COLUMN pausedAt INTEGER");
    // Which token family holds a claim, so pausing one agent releases its claims.
    const convoCols = this.sql.exec<{ name: string }>("PRAGMA table_info(convos)").toArray().map((r) => r.name);
    if (!convoCols.includes("claimedFamily")) this.sql.exec("ALTER TABLE convos ADD COLUMN claimedFamily TEXT");
  }

  // ---- rev counter ----

  private meta(key: string): number {
    const row = this.sql.exec<{ value: number }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
    return row?.value ?? 0;
  }

  private setMeta(key: string, value: number): void {
    this.sql.exec("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  }

  private nextRev(): number {
    const rev = this.meta("rev") + 1;
    this.setMeta("rev", rev);
    return rev;
  }

  /// The writer's stated reason for the push in progress (push sets it).
  private reason: string | null = null;
  /// The question kind the agent push in progress acts on (ADR 0099).
  private askKind: string | null = null;
  /// The proposal `captureTask` creates in this push, and the agent change an
  /// Undo from Activity takes back in it.
  private proposing: { taskId: string; source: NonNullable<ReturnType<typeof cleanSource>> } | null = null;
  private undoing: { familyId: string; askKind: string | null } | null = null;
  /// The connection (token family) of the agent push in progress, its
  /// access, and the tasks it created (ADR 0096). Null outside an agent push.
  private agentFamily: string | null = null;
  private agentAccess: AgentAccess | null = null;
  private agentCreated = new Set<string>();
  /// The question each task got in this push for a held change: a second
  /// held op on the same task joins it (`holdChange`).
  private heldThisPush = new Map<string, { id: number; seq: number }>();
  /// True while a held change is applied for the person who said Apply: the
  /// agent rules were checked when it was held.
  private settling = false;
  /// Live row counts for the abuse ceilings (ADR 0092), read once per push
  /// and kept current while it runs, so a 500-op import counts each table
  /// once. Keys: a table, or `table:taskId` for a per-task count.
  private ceilingCounts = new Map<string, number>();
  /// The account's plan limits for this push (read from `entitlements`).
  private pushPlanLimits: PlanLimits | null = null;

  private log(
    rev: number, entity: string, id: string, op: string, fields: string[] | null,
    clientOpId: string | null, actor: string, at: string, diff: ChangeDiff | null = null,
  ): void {
    this.sql.exec(
      "INSERT INTO changes (rev, entity, id, op, fields, clientOpId, actor, at, diff, reason, agent, askKind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      rev, entity, id, op, fields ? JSON.stringify(fields) : null, clientOpId, actor, at,
      diff && Object.keys(diff).length ? JSON.stringify(diff) : null, this.reason,
      isAgentActor(actor) ? this.agentFamily : null, isAgentActor(actor) ? this.askKind : null,
    );
  }

  /// Before/after per field for the change log. `before` is the decoded row
  /// (or null for an insert), `after` the pushed values. Only fields whose
  /// value actually changed are kept; long text is cut to keep the log small.
  /// `whole` keeps it: what a member of a shared project overwrote can be read
  /// back here.
  private diffFor(before: Record<string, unknown> | null, after: Record<string, unknown>, whole = false): ChangeDiff {
    const keep = whole ? (v: unknown) => v : clipForLog;
    const out: ChangeDiff = {};
    for (const [name, next] of Object.entries(after)) {
      const prev = before ? (before[name] ?? null) : null;
      if (JSON.stringify(prev) === JSON.stringify(next ?? null)) continue;
      out[name] = [keep(prev), keep(next ?? null)];
    }
    return out;
  }

  /// Derive the timeline from committed answers, handoff transitions, and
  /// auto-verified receipts (#1842). Join current rows so deleted tasks and
  /// conversations disappear immediately.
  decisionHistory(before: number | null, limit: number) {
    const nowMs = Date.now();
    const reopenWindowMs = DOMAIN_RULES.autoVerifyReopenDays * DAY_MS;
    return this.sql.exec<{
      rev: number; id: string; title: string; at: string; actor: string; kind: string;
      request: string; outcome: string; questions: string | null; answers: string | null;
      receiptJson: string | null; taskStatus: string | null; currentEndState: string | null;
    }>(`
      SELECT h.rev, t.id, t.title, h.at, h.actor, q.questions, u.answers,
        CASE WHEN h.entity = 'turn' THEN 'answer'
          WHEN json_extract(h.diff, '$.endState[1]') = 'agent_verified_done' THEN 'auto_verified'
          WHEN json_extract(h.diff, '$.endState[1]') = 'open' THEN 'returned' ELSE 'accepted' END AS kind,
        substr(COALESCE(
          q.question,
          json_extract(h.diff, '$.verificationReceipt[1].check'),
          json_extract(h.diff, '$.endStateNote[0]'),
          json_extract(h.diff, '$.endStateNote[1]'),
          t.title
        ), 1, 1000) AS request,
        substr(COALESCE(NULLIF(u.otherText, ''), NULLIF(u.chosen, ''), u.note, ''), 1, 1000) AS outcome,
        COALESCE(json_extract(h.diff, '$.verificationReceipt[1]'), c.verificationReceipt) AS receiptJson,
        t.status AS taskStatus,
        c.endState AS currentEndState
      FROM changes h
      LEFT JOIN turns u ON h.entity = 'turn' AND u.taskId = substr(h.id, 1, instr(h.id, ':') - 1)
        AND u.seq = CAST(substr(h.id, instr(h.id, ':') + 1) AS INTEGER)
      LEFT JOIN turns q ON q.taskId = u.taskId AND q.seq = u.inReplyTo AND q.role = 'provider'
      JOIN tasks t ON t.id = COALESCE(u.taskId, h.id) AND t.deletedAt IS NULL
      LEFT JOIN convos c ON c.id = t.id
      WHERE c.deletedAt IS NULL AND h.rev < ? AND h.entity IN ('turn', 'convo') AND (
        (u.role = 'user' AND q.options IS NOT NULL AND q.options != '[]'
          AND (u.chosen IS NOT NULL OR u.otherText IS NOT NULL OR u.answers IS NOT NULL))
        OR (h.entity = 'convo' AND json_extract(h.diff, '$.endState[0]') = 'needs_verify'
          AND json_extract(h.diff, '$.endState[1]') IN ('open', 'agent_assisted_done', 'human_done'))
        OR (h.entity = 'convo' AND json_extract(h.diff, '$.endState[1]') = 'agent_verified_done'))
      ORDER BY h.rev DESC LIMIT ?`, before ?? Number.MAX_SAFE_INTEGER, limit).toArray().map(({ questions, answers, receiptJson, taskStatus, currentEndState, ...row }) => {
        if (row.kind === "auto_verified") {
          let receipt: VerificationReceipt | undefined;
          if (receiptJson) {
            try {
              const parsed = JSON.parse(receiptJson) as VerificationReceipt;
              if (parsed && typeof parsed.producer === "string" && typeof parsed.verifier === "string") {
                receipt = parsed;
              }
            } catch {
              // Ignore malformed historical JSON.
            }
          }
          const verifiedMs = Date.parse(receipt?.verifiedAt ?? row.at);
          const reopenUntil = Number.isFinite(verifiedMs) ? new Date(verifiedMs + reopenWindowMs).toISOString() : undefined;
          const stillAutoVerified = taskStatus === "done" && currentEndState === "agent_verified_done";
          const withinWindow = Number.isFinite(verifiedMs) && nowMs - verifiedMs <= reopenWindowMs;
          return {
            ...row,
            outcome: receipt ? `Verified by ${receipt.verifier}` : row.outcome,
            ...(receipt ? { receipt } : {}),
            reopenable: stillAutoVerified && withinWindow,
            ...(reopenUntil ? { reopenUntil } : {}),
            reopened: !stillAutoVerified,
          };
        }
        if (!answers) return row;
        const replies = zTurnAnswers.safeParse(JSON.parse(answers));
        const asked = questions ? zTurnQuestions.safeParse(JSON.parse(questions)) : null;
        if (!replies.success) return row;
        const outcome = replies.data.map((reply, index) => {
          const label = asked?.success && replies.data.length > 1 ? asked.data[index]?.header : null;
          const text = [...(reply.chosen ?? []), reply.otherText].filter(Boolean).join(", ");
          return label ? label + ": " + text : text;
        }).join("\n");
        return { ...row, outcome: outcome.slice(0, 4000) };
      });
  }

  /// History of one row (newest first), or of the whole store when `id` is
  /// omitted. Paged by rev: pass the smallest rev seen as `before`.
  /// `since` (ISO) is the plan's history window: older rows stay stored but
  /// are not shown.
  history(entity: string | null, id: string | null, before: number | null, limit: number, since: string | null = null): ChangeEntry[] {
    const { where, args } = this.historyWhere(entity, id, since);
    if (before !== null) { where.push("rev < ?"); args.push(before); }
    const sql = `SELECT rev, entity, id, op, fields, diff, actor, at, reason FROM changes${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY rev DESC LIMIT ?`;
    return this.sql.exec<{ rev: number; entity: string; id: string; op: string; fields: string | null; diff: string | null; actor: string; at: string; reason: string | null }>(sql, ...args, limit)
      .toArray()
      .map((r) => ({
        rev: r.rev, entity: r.entity, id: r.id, op: r.op, actor: r.actor, at: r.at, reason: r.reason,
        fields: r.fields ? (JSON.parse(r.fields) as string[]) : null,
        diff: r.diff ? (JSON.parse(r.diff) as ChangeDiff) : null,
      }));
  }

  /// How many changes the history window hides (for the "older changes"
  /// upsell, spec §3.2).
  historyHidden(entity: string | null, id: string | null, since: string): number {
    const { where, args } = this.historyWhere(entity, id, null);
    where.push("at < ?"); args.push(since);
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM changes WHERE ${where.join(" AND ")}`, ...args).one().n;
  }

  private historyWhere(entity: string | null, id: string | null, since: string | null): { where: string[]; args: (string | number)[] } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (entity) { where.push("entity = ?"); args.push(entity); }
    if (id) {
      // Turns are logged as `taskId:seq`; a task's history includes them.
      where.push("(id = ? OR id LIKE ?)"); args.push(id, `${id}:%`);
    }
    if (since !== null) { where.push("at >= ?"); args.push(since); }
    return { where, args };
  }

  // ---- push ----

  /// `agent`: the connection (token family) of an agent push. Its access
  /// (ADR 0096) gates every op (`accessFor`). `askKind`: the question kind
  /// the agent acts on without asking (ADR 0099).
  push(ops: Op[], actor: string, reason: string | null = null, agent: string | null = null, askKind: string | null = null): PushOutcome {
    const prevAgent = { family: this.agentFamily, access: this.agentAccess, created: this.agentCreated, askKind: this.askKind };
    this.askKind = isAgentActor(actor) ? cleanKind(askKind) : null;
    this.agentFamily = isAgentActor(actor) ? agent : null;
    this.agentAccess = isAgentActor(actor) ? this.accessFor(agent) : null;
    this.agentCreated = new Set();
    this.heldThisPush = new Map();
    try {
      return this.pushInner(ops, actor, reason);
    } finally {
      this.agentFamily = prevAgent.family;
      this.agentAccess = prevAgent.access;
      this.agentCreated = prevAgent.created;
      this.askKind = prevAgent.askKind;
    }
  }

  private pushInner(ops: Op[], actor: string, reason: string | null): PushOutcome {
    const purgedAttachmentIds: string[] = [];
    const agentPushes: AgentPush[] = [];
    const agentIndexEvents: AgentIndexIncrement[] = [];
    const prevRev = this.meta("rev");
    this.reason = reason;
    this.ceilingCounts.clear();
    this.pushPlanLimits = null;
    const sharing = this.shares.any();
    this.doomedShares = new Set(sharing
      ? ops.flatMap((op) => (op.op === "delete" && op.entity === "project" && this.shares.forProject(op.id) ? [op.id] : []))
      : []);
    let results: OpResult[];
    let offersChanged = false;
    try {
      results = this.ctx.storage.transactionSync(() => {
        const applied = ops.map((op) => {
          const seen = this.sql.exec<{ result: string }>("SELECT result FROM client_ops WHERE clientOpId = ?", op.clientOpId).toArray()[0];
          if (seen) return JSON.parse(seen.result) as OpResult;
          const result = this.apply(op, actor, purgedAttachmentIds, agentPushes, agentIndexEvents);
          const undone = this.undoing;
          if (undone && result.status === "applied") {
            this.tally(() => {
              this.outcomes.work(undone.familyId, "undone", new Date().toISOString());
              if (undone.askKind) this.outcomes.question(undone.familyId, undone.askKind, "undone", new Date().toISOString());
            });
          }
          this.sql.exec("INSERT INTO client_ops (clientOpId, result, at) VALUES (?, ?, ?)", op.clientOpId, JSON.stringify(result), Date.now());
          return result;
        });
        if (this.offersDirty) offersChanged = this.refreshOffers();
        return applied;
      });
    } finally {
      this.reason = null;
      this.doomedShares.clear();
      this.statClockCache = null;
    }
    this.flushAgentIndex(agentIndexEvents);
    if (sharing) this.kickShares();
    const appliedThrough = this.meta("rev");
    if (offersChanged && !results.some((r) => r.status === "applied")) this.broadcast(appliedThrough);
    if (results.some((r) => r.status === "applied")) {
      this.broadcast(appliedThrough);
      if (appliedThrough > prevRev && !isAgentActor(actor)) {
        const { events } = this.agentEvents(prevRev, 500);
        if (events.length > 0) this.dispatchAgentEvents(events);
      }
    }
    // During a Do the question or hand-off is in the lists and counts. Its push is not sent
    // (docs/DO_SPEC.md §6).
    const doing = agentPushes.length > 0 ? this.readDoing() : null;
    if (agentPushes.length > 0 && (!doing || doing.isStale)) {
      const tokens = this.listPushTokens();
      if (tokens.length > 0) {
        const delivery = this.dispatchAgentPushes(agentPushes, tokens);
        if (typeof this.ctx.waitUntil === "function") {
          this.ctx.waitUntil(delivery);
        } else {
          void delivery;
        }
      }
    }
    return { result: { appliedThrough, results }, purgedAttachmentIds };
  }

  private apply(
    op: Op,
    actor: string,
    purgedAttachmentIds: string[],
    agentPushes: AgentPush[],
    agentIndexEvents: AgentIndexIncrement[] = [],
  ): OpResult {
    const now = new Date().toISOString();
    if (isAgentActor(actor) && !this.settling) {
      const refusal = this.agentRefusal(op);
      if (refusal) {
        const rule = AGENT_WRITE_RULES[refusal];
        return rule
          ? { clientOpId: op.clientOpId, status: "rejected", reason: refusal, rule }
          : { clientOpId: op.clientOpId, status: "rejected", reason: refusal };
      }
    }
    if (op.op === "appendTurn") {
      const denied = this.agentAccess ? this.accessRefusal(op, undefined, actor, now, agentPushes) : null;
      if (denied) return denied;
      const result = this.appendTurn(op.clientOpId, op.taskId, op.turn, actor, now, agentPushes, op.askKinds);
      if (result.status === "applied" && !isAgentActor(actor) && op.turn.role === "user" && op.turn.inReplyTo) {
        this.settlePending(op.taskId, op.turn.inReplyTo, result.seq ?? 0, purgedAttachmentIds, agentPushes, agentIndexEvents, now);
      }
      return result;
    }

    const spec: EntitySpec = ENTITIES[op.entity];
    let row: Record<string, SqlStorageValue> | undefined = this.sql.exec(`SELECT * FROM ${spec.table} WHERE id = ?`, op.id).toArray()[0];
    if (row?.deletedAt && this.isOccurrenceRespawn(op, row.deletedAt as string)) {
      // An undo removed this occurrence, and the same completion runs again
      // (#1132). The series needs its copy, so the new row replaces the
      // tombstone. A create from before a person deleted the occurrence
      // (#1905) and stale writes to other deleted rows stay dropped.
      this.clearTaskTombstone(op.id);
      row = undefined;
    }
    if (row?.deletedAt && op.op === "upsert" && op.entity === "task" && op.restore) {
      // The person brought the task back (undo, or Restore in Recently
      // Deleted; ADR 0084). A deleted row stays deleted against every other
      // write (§6.4); this one revives it, with what its delete took along.
      this.reviveTask(op.id, row.deletedAt as string, op.clientOpId, actor, now);
      row = this.sql.exec(`SELECT * FROM ${spec.table} WHERE id = ?`, op.id).toArray()[0];
    }
    if (op.op === "upsert" && op.entity === "task") {
      const fields = op.fields;
      // A stale offline expiry cannot overwrite a completion or a newer policy.
      const staleExpiry = fields.status === "repeatExpired" &&
        (row?.status !== "open" || row.recurrenceMissed !== "startFresh" || row.recurrencePaused === 1);
      // A device that has not pulled yet writes a full creation row for an
      // occurrence the server already holds, and the server has closed it
      // (done, cancelled, expired). The write must not reopen it. The id is not
      // checked against occurrenceId(series, anchor): the Apple catch-up
      // derives it from the head occurrence (occurrenceID(sourceTaskID:)), so
      // the server cannot rebuild it. The shape is enough: a creation row
      // (status open, createdAt set) for a scheduled repeat with an anchor date,
      // aimed at an existing closed row. An explicit reopen patches status
      // without createdAt, so it passes.
      const staleCreation = row && row.status !== "open" && fields.status === "open" &&
        typeof fields.createdAt === "string" && fields.recurrenceAfterCompletion !== true &&
        typeof fields.recurrenceSeriesID === "string" && typeof fields.recurrenceAnchorDate === "string";
      if (staleExpiry || staleCreation) {
        if (row) this.sql.exec("UPDATE tasks SET rev = ? WHERE id = ?", this.nextRev(), op.id);
        return { clientOpId: op.clientOpId, status: "noop" };
      }
    }

    if (this.agentAccess) {
      const denied = this.accessRefusal(op, row as Record<string, unknown> | undefined, actor, now, agentPushes);
      if (denied) return denied;
    }

    const sharing = this.shares.any();
    const shareRefusal = sharing ? this.shareRefusal(op, row as Record<string, unknown> | undefined) : null;
    if (shareRefusal) {
      // A new rev sends the row again, so the client that wrote it gets the
      // real state back.
      this.sql.exec(`UPDATE ${spec.table} SET rev = ? WHERE id = ?`, this.nextRev(), op.id);
      return { clientOpId: op.clientOpId, status: "rejected", reason: shareRefusal };
    }

    if (op.op === "delete") {
      if (!row || row.deletedAt) return { clientOpId: op.clientOpId, status: "noop" };
      const statBefore = this.statBefore(op.entity, op.id, null);
      const rev = this.nextRev();
      this.sql.exec(`UPDATE ${spec.table} SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?`, now, rev, now, op.id);
      this.countTask(op.id, statBefore, actor);
      // The deleted row's last values, so the log can show (and a later
      // tool can restore) what was removed.
      const gone = decodeRow(spec, row as Record<string, unknown>);
      const snapshot: ChangeDiff = {};
      for (const name of Object.keys(spec.columns)) {
        if (gone[name] !== null && gone[name] !== undefined && gone[name] !== false) snapshot[name] = [clipForLog(gone[name]), null];
      }
      this.log(rev, op.entity, op.id, "delete", null, op.clientOpId, actor, now, snapshot);
      if (op.entity === "attachment") purgedAttachmentIds.push(op.id);
      if (op.entity === "task") {
        this.tallyChange(actor, now);
        if (this.isTurnDown(row, actor)) {
          this.rememberTurnDown(op.id, now);
          this.tally(() => this.outcomes.answer(op.id, "dismissed", now));
        }
        this.tombstoneConvo(op.id, now);
        purgedAttachmentIds.push(...this.tombstoneAttachments(op.id, now));
        this.tombstoneChecklistItems(op.id, now);
        this.tombstoneTaskRefs(op.id, now);
        this.tombstoneDoSessions(op.id, now);
        this.runLog.deleteForTask(op.id);
      }
      if (op.entity === "taskRef" && !isAgentActor(actor)) {
        // A user's own removal wins over every automatic add (§6.6).
        this.sql.exec("INSERT OR REPLACE INTO task_ref_removals (taskId, key, at) VALUES (?, ?, ?)", gone.taskId, gone.key, now);
      }
      if (sharing) this.shareOut(op.entity, op.id, null);
      return { clientOpId: op.clientOpId, status: "applied", rev };
    }

    const noteContainer = isNoteContainer(op.entity) ? op.entity : null;
    if (op.reviewRequest && (!noteContainer || !row || row.deletedAt || !isAgentActor(actor)
        || this.isShared(op.entity, op.id) || this.sql.exec("SELECT 1 FROM tasks WHERE id = ?", op.reviewRequest.taskId).toArray().length)) {
      return { clientOpId: op.clientOpId, status: "rejected", reason: "invalid_arguments" };
    }
    if (noteContainer && isAgentActor(actor) && !row?.deletedAt) {
      const refusal = this.agentNotesRefusal(op, noteContainer, row as Record<string, unknown> | undefined);
      if (refusal) {
        return {
          clientOpId: op.clientOpId, status: "rejected", reason: refusal.reason, rule: AGENT_WRITE_RULES[refusal.reason],
          ...(refusal.current ? { current: refusal.current } : {}),
        };
      }
    }

    if (op.entity === "taskRef" && row && !row.deletedAt) this.dropSameRefIdentity(op, row as Record<string, unknown>);
    // A Sort By patch changes only the lists it names (#827). The client's
    // full `value` beside it may be stale, so the store ignores it.
    if (op.entity === "setting" && op.id === "listSort" && op.fields.patch !== undefined) {
      const stored = row ? decodeRow(spec, row as Record<string, unknown>).value ?? null : null;
      op.fields = { value: mergeListSort(stored, op.fields.patch as Record<string, string | null>) };
    }
    // The seen marker only moves forward (#1676): a device that has not
    // pulled yet must not bring back a corner dot another device cleared.
    if (op.entity === "task" && row && "convoSeenSeq" in op.fields) {
      const stored = row.convoSeenSeq;
      const next = op.fields.convoSeenSeq;
      if (typeof stored === "number" && (typeof next !== "number" || next < stored)) delete op.fields.convoSeenSeq;
    }
    const names = Object.keys(op.fields);
    // Columns only the store writes, set when the row is inserted.
    let owned: Record<string, unknown> = {};
    if (row?.deletedAt) {
      const rev = this.nextRev();
      this.log(rev, op.entity, op.id, "dropped", names, op.clientOpId, actor, now, this.diffFor(null, op.fields));
      return { clientOpId: op.clientOpId, status: "dropped", rev, reason: "deleted" };
    }
    // A delayed receipt cannot undo a later read or hide a future message.
    if (op.entity === "convo" && "convoSeenSeq" in op.fields) {
      const seq = op.fields.convoSeenSeq;
      if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) {
        return { clientOpId: op.clientOpId, status: "rejected", reason: "invalid_arguments" };
      }
      if (seq <= Number(row?.convoSeenSeq ?? 0)) {
        delete op.fields.convoSeenSeq;
        names.splice(names.indexOf("convoSeenSeq"), 1);
      } else if (!this.sql.exec("SELECT 1 FROM turns WHERE taskId = ? AND seq = ? AND role = 'provider'", op.id, seq).toArray().length) {
        return { clientOpId: op.clientOpId, status: "rejected", reason: "stale" };
      }
    }
    if (names.length === 0) return { clientOpId: op.clientOpId, status: "noop" };
    if (op.entity === "doSession") {
      const settled = this.settleDoFields(op.fields, row as Record<string, unknown> | undefined, now);
      names.splice(0, names.length, ...settled);
    }

    if (!row) {
      const missing = spec.requiredOnInsert.filter((f) => op.fields[f] === undefined || op.fields[f] === null);
      if (missing.length) return { clientOpId: op.clientOpId, status: "rejected", reason: `missing_required:${missing.join(",")}` };
      if (op.entity === "convo" && !this.liveTask(op.id)) return { clientOpId: op.clientOpId, status: "rejected", reason: "unknown_task" };
      const ceiling = this.ceilingRefusal(op.entity, op.fields);
      if (ceiling) return { clientOpId: op.clientOpId, status: "rejected", ...ceiling };
      if (op.entity === "attachment") {
        const quota = this.checkQuota(op.id, op.fields.byteCount as number);
        if (quota) return { clientOpId: op.clientOpId, status: "rejected", reason: quota };
      }
      if (op.entity === "checklistItem") {
        const taskId = op.fields.taskId as string;
        if (!this.liveTask(taskId)) return { clientOpId: op.clientOpId, status: "rejected", reason: "unknown_task" };
        const count = this.sql.exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM checklist_items WHERE taskId = ? AND deletedAt IS NULL",
          taskId,
        ).one().n;
        if (count >= MAX_CHECKLIST_ITEMS_PER_TASK) {
          return { clientOpId: op.clientOpId, status: "rejected", reason: "checklist_limit_exceeded" };
        }
      }
      if (op.entity === "doSession") {
        const task = this.sql.exec<{ kind: string | null }>(
          "SELECT kind FROM tasks WHERE id = ? AND deletedAt IS NULL", op.fields.taskId as string,
        ).toArray()[0];
        if (!task || task.kind === "heading") return { clientOpId: op.clientOpId, status: "rejected", reason: "unknown_task" };
      }
      if (op.entity === "taskRef") {
        const taskId = op.fields.taskId as string;
        const ref = this.parseKey(op.fields.key as string);
        if (!ref) return { clientOpId: op.clientOpId, status: "rejected", reason: "invalid_key" };
        if (!this.liveTask(taskId)) return { clientOpId: op.clientOpId, status: "rejected", reason: "unknown_task" };
        if (this.hasLiveRef(taskId, ref.key)) return { clientOpId: op.clientOpId, status: "rejected", reason: "duplicate_ref" };
        if (this.liveRefCount(taskId) >= MAX_REFS_PER_TASK) {
          return { clientOpId: op.clientOpId, status: "rejected", reason: "ref_limit_exceeded" };
        }
        op.fields.key = ref.key;
        owned = { kind: ref.kind, createdBy: actor, ...(op.fields.createdAt ? {} : { createdAt: now }) };
        if (!isAgentActor(actor)) {
          this.sql.exec("DELETE FROM task_ref_removals WHERE taskId = ? AND key = ?", taskId, ref.key);
          this.sql.exec("DELETE FROM dismissed_refs WHERE key = ?", ref.key);
        }
      }
    } else {
      const locked = spec.updatable ? names.filter((f) => !spec.updatable!.includes(f)) : [];
      if (locked.length) return { clientOpId: op.clientOpId, status: "rejected", reason: `immutable:${locked.join(",")}` };
      const cleared = spec.requiredOnInsert.filter((f) => op.fields[f] === null);
      if (cleared.length) return { clientOpId: op.clientOpId, status: "rejected", reason: `required:${cleared.join(",")}` };
    }

    if (op.entity === "task" && Array.isArray(op.fields.tags)) {
      const seen = new Set<string>();
      const deduped: string[] = [];
      for (const id of op.fields.tags as string[]) {
        if (!seen.has(id)) {
          seen.add(id);
          deduped.push(id);
        }
      }
      if (deduped.length > MAX_TAGS_PER_TASK) {
        return { clientOpId: op.clientOpId, status: "rejected", reason: "tag_limit_exceeded" };
      }
      op.fields.tags = deduped;
    }
    if (op.entity === "tag" && typeof op.fields.name === "string") {
      const trimmed = op.fields.name.trim();
      op.fields.name = trimmed;
      const conflict = this.sql.exec<{ id: string }>(
        "SELECT id FROM tags WHERE lower(name) = lower(?) AND deletedAt IS NULL AND id != ?",
        trimmed, op.id,
      ).toArray()[0];
      if (conflict) {
        return { clientOpId: op.clientOpId, status: "rejected", reason: "duplicate_tag_name" };
      }
    }

    // `endStateAt` (server-owned) records when `endState` last changed, so
    // Review can show how long a hand-off has waited. An agent that changes
    // what it handed over moves it too: an Accept of the earlier one is stale.
    if (op.entity === "convo") {
      const previous = (row?.endState as string | null | undefined) ?? null;
      const changed = "endState" in op.fields && ((op.fields.endState as string | null | undefined) ?? null) !== previous;
      const revised = isAgentActor(actor) && previous === "needs_verify" && this.handoffChanges(row as Record<string, unknown>, op.fields);
      if (changed || revised) {
        op.fields.endStateAt = now;
        names.push("endStateAt");
      }
    }

    // Another device or member changed the notes since this writer read them.
    if (op.base && row && "notes" in op.fields) {
      op.fields.notes = mergeNotes(
        op.base.notes, (row.notes as string | null) ?? null, (op.fields.notes as string | null) ?? null, ENTITY_LIMITS.notesMax,
      );
    }
    if (op.entity === "task" && "waitingOn" in op.fields) this.stampWaiting(row as Record<string, unknown> | null, op.fields, names);
    if (op.entity === "task" && ("assignedTo" in op.fields || "project" in op.fields)) {
      this.stampAssignment(row as Record<string, unknown> | null, op.fields, names);
    }
    if (op.entity === "task"
      && ((row && this.fadeIsStale(op.id, row as Record<string, unknown>, op.fields)) || this.fadeEnds({ ...row, ...op.fields }))) {
      if (!names.includes("fadedAt")) names.push("fadedAt");
      op.fields.fadedAt = null;
    }

    const statBefore = this.statBefore(op.entity, op.id, op.fields);
    if (op.entity === "setting" && op.id === "agentsPaused") this.offersDirty = true;
    const sweptBefore = op.entity === "setting" && op.id === "fadeSweptAt" ? this.readSetting("fadeSweptAt") : undefined;
    // A delayed completion from another device cannot reopen a reviewed week.
    if (typeof sweptBefore === "string" && typeof op.fields.value === "string"
      && Date.parse(op.fields.value) < Date.parse(sweptBefore)) {
      return { clientOpId: op.clientOpId, status: "noop" };
    }
    const rev = this.nextRev();
    const cols = Object.entries(spec.columns);
    if (!row) {
      const inserted: Record<string, unknown> = { ...op.fields, ...owned };
      const insertCols = cols.filter(([n, c]) => inserted[n] !== undefined || c.dflt !== undefined);
      const values = insertCols.map(([n, c]) => (inserted[n] !== undefined ? encodeValue(c, inserted[n]) : c.dflt ?? null));
      const colList = insertCols.map(([n]) => `"${n}"`).concat(["id", "rev", "updatedAt"]).join(", ");
      const marks = insertCols.map(() => "?").concat(["?", "?", "?"]).join(", ");
      this.sql.exec(`INSERT INTO ${spec.table} (${colList}) VALUES (${marks})`, ...values, op.id, rev, now);
      const proposing = this.proposing;
      if (proposing && op.entity === "task" && op.id === proposing.taskId && isAgentActor(actor)
        && inserted.source === "mcp" && !inserted.acknowledgedAt) {
        this.tally(() => this.outcomes.propose(op.id, proposing.source, now));
      }
    } else {
      const sets = names.map((n) => `"${n}" = ?`).concat(["rev = ?", "updatedAt = ?"]).join(", ");
      const values = names.map((n) => encodeValue(spec.columns[n], op.fields[n]));
      this.sql.exec(`UPDATE ${spec.table} SET ${sets} WHERE id = ?`, ...values, rev, now, op.id);
    }
    this.countTask(op.id, statBefore, actor);
    if (sweptBefore !== undefined) this.countSweep(sweptBefore, this.readSetting("fadeSweptAt"), actor);
    if (op.entity === "task" && row && "status" in op.fields && op.fields.status !== row.status && !isAgentActor(actor)) {
      if (op.fields.status === "cancelled" && this.isTurnDown(row, actor)) {
        this.rememberTurnDown(op.id, now);
        // The sweep lets an expired proposal go (ADR 0039): no answer.
        if (op.fields.dropReason !== "faded") this.tally(() => this.outcomes.answer(op.id, "dismissed", now));
      }
      if (op.fields.status === "open") this.forgetTurnDown(op.id);
    }
    if (op.entity === "task" && row) this.tallyProposal(op.id, row as Record<string, unknown>, op.fields, actor, now);
    const before = row ? decodeRow(spec, row as Record<string, unknown>) : null;
    // An agent's change keeps whole values, so its undo (ADR 0097) can put
    // back exactly what it replaced.
    const diff = this.diffFor(before, op.fields, (sharing && this.isShared(op.entity, op.id)) || isAgentActor(actor));
    if (op.entity === "convo" && "endState" in op.fields) {
      this.tallyReview(
        op.id,
        (row?.endState as string | null | undefined) ?? null,
        (op.fields.endState as string | null) ?? null,
        actor,
        now,
        (row?.endStateAt as string | null | undefined) ?? null,
        agentIndexEvents,
      );
    }
    this.log(rev, op.entity, op.id, "upsert", names, op.clientOpId, actor, now, diff);
    if (UNDOABLE_ENTITIES.has(op.entity) && Object.keys(diff).some((name) => !UNDO_SKIPS.has(name))) this.tallyChange(actor, now);
    if (noteContainer) {
      const field = NOTE_FIELD[noteContainer];
      const next = (op.fields[field] as string | null | undefined) ?? null;
      if (field in op.fields && next !== ((before?.[field] as string | null | undefined) ?? null)) {
        this.recordNoteRevision(noteContainer, op.id, next, actor, now, (row?.noteRev as number | null) ?? 0, this.reason);
        if (op.reviewRequest) {
          // A refusal must roll back the note too. push() owns the transaction.
          const { taskId, turn, day } = op.reviewRequest;
          const title = (turn.question ?? turn.note ?? "").split("\n")[0].slice(0, 240);
          const operations: Op[] = [
            { op: "upsert", entity: "task", id: taskId, clientOpId: op.clientOpId + "-task",
              fields: { title, status: "open", [noteContainer]: op.id, source: "mcp", addedVia: "agent", created: day, createdAt: now } },
            { op: "upsert", entity: "convo", id: taskId, clientOpId: op.clientOpId + "-thread",
              fields: { endState: "open" } },
            { op: "appendTurn", taskId, turn, clientOpId: op.clientOpId + "-request" },
          ];
          for (const child of operations) {
            const result = this.apply(child, actor, purgedAttachmentIds, agentPushes, agentIndexEvents);
            if (result.status !== "applied") throw new Error("Could not save the linked Review request.");
          }
        }
      }
    }
    if (isAgentActor(actor) && op.entity === "convo") {
      const { artifact, handoff, endStateNote } = op.fields as {
        artifact?: { title?: string; body?: string; refs?: string[] } | null;
        handoff?: { instruction?: string; payload?: string } | null;
        endStateNote?: string | null;
      };
      this.addWrittenIssueRefs(op.id, [
        ...(artifact?.refs ?? []), artifact?.body, artifact?.title, handoff?.payload, handoff?.instruction, endStateNote,
      ], actor, now);
    }
    if (op.entity === "doSession" || (op.entity === "task" && ("status" in op.fields || "fadedAt" in op.fields))) {
      this.resolveDo(actor, now, op.entity === "doSession" && !row ? op.id : null);
    }
    if (isAgentActor(actor) && op.entity === "convo" && op.fields.endState === "needs_verify") {
      // Handing off to Review puts the ball in the human's court, so the claim ends.
      this.writeConvoServerFields(op.id, { claimedBy: null, claimUntil: null }, "release", actor, now, true);
      this.runLog.recordFinished(op.id, this.agentActorDisplayName(actor), Date.now());
    } else if (isAgentActor(actor) && op.entity === "convo" && typeof op.fields.endState === "string" && op.fields.endState !== "open") {
      this.runLog.recordFinished(op.id, this.agentActorDisplayName(actor), Date.now());
    }
    if (isAgentActor(actor) && op.entity === "convo" && op.fields.endStateAt && op.fields.endStateNote
      && (op.fields.endState ?? row?.endState) === "needs_verify") {
      const title = this.sql.exec<{ title: string | null }>("SELECT title FROM tasks WHERE id = ?", op.id).toArray()[0]?.title;
      const noteText = op.fields.endStateNote as string;
      this.routeAgentNotification(
        actor,
        "review",
        { taskId: op.id, taskTitle: title ?? "", note: noteText },
        op.id,
        title ?? "",
        noteText,
        now,
        agentPushes,
      );
    }
    if (op.entity === "convo" && op.fields.endState === "needs_verify") this.unfadeForReview(op.id, actor, now);
    if (op.entity === "convo" && (op.fields.assignee === "claude" || (isAgentActor(actor) && op.fields.endState === "needs_verify"))) {
      this.setAgentWork(op.id, now);
    } else if (op.entity === "convo" && "assignee" in op.fields && !isAgentActor(actor)) {
      this.setAgentWork(op.id, null);
    }
    if (op.entity === "convo" && this.canCollectAgentIndex()) {
      const day = now.slice(0, 10);
      if (op.fields.assignee === "claude" && before?.assignee !== "claude" && (isOwnPerson(actor) || isAgentActor(actor))) {
        agentIndexEvents.push({ day, metric: "agent_assigned", agentClient: AGENT_INDEX_ANY_CLIENT });
      }
      if (isAgentActor(actor) && op.fields.endState === "needs_verify" && before?.endState !== "needs_verify") {
        agentIndexEvents.push({
          day,
          metric: "agent_handed_off",
          agentClient: this.resolveAgentIndexClient(this.agentFamily, actor),
        });
      }
    }
    if (op.entity === "task" && !isAgentActor(actor) && op.fields.status === "done") {
      this.endReview(op.id, actor, now, agentIndexEvents);
    }
    if (op.entity === "task" && !isAgentActor(actor) && op.fields.status === "open" && row?.status === "done") {
      this.reopenAutoVerifiedConvo(op.id, actor, now);
    }
    if (sharing) this.shareOut(op.entity, op.id, names, before);
    return { clientOpId: op.clientOpId, status: "applied", rev };
  }

  // ---- shared projects (docs/PROJECT_SHARING_SPEC.md, store/shares.ts) ----

  /// What a write may not do to a shared project: delete it (the app stops
  /// sharing or leaves), or, as a member, move its tasks somewhere private.
  /// A client that does not know sharing deletes a project by deleting its
  /// tasks first, so those deletes fail with it.
  private shareRefusal(op: Extract<Op, { op: "upsert" | "delete" }>, row: Record<string, unknown> | undefined): string | null {
    if (op.entity === "project") return op.op === "delete" && this.doomedShares.has(op.id) ? "shared_project" : null;
    if (op.entity !== "task" || !row || row.deletedAt) return null;
    const from = row.project as string | null;
    const moves = op.op === "upsert" && "project" in op.fields && ((op.fields.project as string | null) ?? null) !== from;
    if (from && this.doomedShares.has(from) && (op.op === "delete" || moves)) return "shared_project";
    if (moves && this.shares.shared("task", op.id) && this.shares.forProject(from)?.role !== "owner") return "shared_move_out";
    return null;
  }

  private isShared(entity: string, id: string): boolean {
    return isSharedEntity(entity) && this.shares.shared(entity, id) !== null;
  }

  private rowOf(entity: SharedEntity, id: string): Record<string, unknown> | null {
    const raw = this.sql.exec(`SELECT * FROM ${ENTITIES[entity].table} WHERE id = ?`, id).toArray()[0];
    return raw ? (decodeRow(ENTITIES[entity], raw as Record<string, unknown>)) : null;
  }

  /// A local row's shared values. A heading or a task becomes its shared id.
  private outFields(entity: SharedEntity, row: Record<string, unknown>, names: readonly string[]): ShareFields {
    const out: ShareFields = {};
    for (const name of names) {
      let v = (row[name] ?? null) as ShareValue;
      if (name === "heading" && typeof v === "string") v = this.shares.shared("task", v)?.sharedId ?? null;
      if (name === "taskId" && typeof v === "string") v = this.shares.shared("task", v)?.sharedId ?? v;
      out[name] = v;
    }
    return out;
  }

  /// Queues one applied local write for the ProjectStore. `names`: the
  /// changed fields, or null for a delete. `before`: the row it changed.
  private shareOut(entity: string, id: string, names: string[] | null, before: Record<string, unknown> | null = null): void {
    const baseNotes = before && names?.includes("notes") ? ((before.notes as string | null) ?? null) : undefined;
    if (entity === "project") {
      const share = this.shares.forProject(id);
      const fields = (names ?? []).filter((n) => SHARED_FIELDS.project.includes(n));
      if (share && fields.length) {
        this.shares.enqueue(share.id, "project", SHARED_PROJECT_ROW, false, this.outFields("project", this.rowOf("project", id)!, fields), baseNotes);
      }
    } else if (entity === "task") {
      this.shareOutTask(id, names, baseNotes);
    } else if (entity === "checklistItem") {
      this.shareOutItem(id, names);
    }
  }

  private shareOutTask(id: string, names: string[] | null, baseNotes?: string | null): void {
    const mapping = this.shares.shared("task", id);
    if (names === null) {
      if (mapping) this.shares.enqueue(mapping.shareId, "task", mapping.sharedId, true, {});
      return;
    }
    const row = this.rowOf("task", id)!;
    const share = this.shares.forProject(row.project as string | null);
    if (mapping && mapping.shareId !== share?.id) this.shareMovedOut(id, mapping);
    if (!share) return;
    if (mapping && mapping.shareId === share.id) {
      const fields = names.filter((n) => SHARED_FIELDS.task.includes(n) && !SERVER_SHARED_FIELDS.has(n));
      if (fields.length) this.shares.enqueue(share.id, "task", mapping.sharedId, false, this.outFields("task", row, fields), baseNotes);
      return;
    }
    this.shareTaskIn(share.id, id, row);
  }

  /// The owner moved a task out: it leaves the project for everyone.
  private shareMovedOut(taskId: string, mapping: { shareId: string; sharedId: string }): void {
    for (const { id } of this.sql.exec<{ id: string }>("SELECT id FROM checklist_items WHERE taskId = ?", taskId).toArray()) {
      const item = this.shares.shared("checklistItem", id);
      if (!item) continue;
      this.shares.enqueue(item.shareId, "checklistItem", item.sharedId, true, {});
      this.shares.retire(item.shareId, "checklistItem", item.sharedId);
    }
    this.shares.enqueue(mapping.shareId, "task", mapping.sharedId, true, {});
    this.shares.retire(mapping.shareId, "task", mapping.sharedId);
  }

  /// A task that is new in a shared project. An agent's proposal stays
  /// private until the user accepts it.
  private shareTaskIn(shareId: string, id: string, row: Record<string, unknown>): void {
    if (row.source === "mcp" && !row.acknowledgedAt) return;
    const repeats = !!row.recurrenceUnit;
    let sharedId = newSharedRowId();
    if (repeats && typeof row.recurrenceSeriesID === "string" && typeof row.scheduled === "string" && id.startsWith("recur-")) {
      // Two members who complete one repeat make the same next occurrence.
      const series = `s-r-${row.recurrenceSeriesID}-${row.scheduled}`;
      if (/^[A-Za-z0-9._:-]{1,128}$/.test(series)) sharedId = series;
      const other = this.shares.localId(shareId, "task", sharedId);
      if (other && other !== id) {
        this.tombstoneReplica("task", id, new Date().toISOString());
        return;
      }
    }
    this.shares.map(shareId, "task", sharedId, id);
    const out = SHARED_FIELDS.task.filter((n) => !SERVER_SHARED_FIELDS.has(n));
    this.shares.enqueue(shareId, "task", sharedId, false,
      this.outFields("task", row, repeats ? [...out, ...SEED_FIELDS] : out));
    for (const item of this.sql.exec<{ id: string }>("SELECT id FROM checklist_items WHERE taskId = ? AND deletedAt IS NULL", id).toArray()) {
      this.shareOutItem(item.id, []);
    }
  }

  private shareOutItem(id: string, names: string[] | null): void {
    const mapping = this.shares.shared("checklistItem", id);
    if (names === null) {
      if (mapping) this.shares.enqueue(mapping.shareId, "checklistItem", mapping.sharedId, true, {});
      return;
    }
    const row = this.rowOf("checklistItem", id);
    if (!row || row.deletedAt) return;
    if (mapping) {
      const fields = names.filter((n) => SHARED_FIELDS.checklistItem.includes(n));
      if (fields.length) {
        this.shares.enqueue(mapping.shareId, "checklistItem", mapping.sharedId, false, this.outFields("checklistItem", row, fields));
      }
      return;
    }
    const task = this.shares.shared("task", row.taskId as string);
    if (!task) return;
    const sharedId = newSharedRowId();
    this.shares.map(task.shareId, "checklistItem", sharedId, id);
    this.shares.enqueue(task.shareId, "checklistItem", sharedId, false, this.outFields("checklistItem", row, SHARED_FIELDS.checklistItem));
  }

  /// Turns a private project into the owner's replica of a shared one. Every
  /// row goes out through the same queue as a later edit.
  startShare(userId: string, projectId: string, info: ShareInfo): "ok" | "not_found" | "already_shared" | "too_large" {
    const result = this.ctx.storage.transactionSync(() => {
      const project = this.rowOf("project", projectId);
      if (!project || project.deletedAt) return "not_found" as const;
      if (this.shares.forProject(projectId)) return "already_shared" as const;
      const tasks = this.sql.exec<{ id: string }>(
        "SELECT id FROM tasks WHERE project = ? AND deletedAt IS NULL ORDER BY kind IS NULL OR kind != 'heading', rev", projectId,
      ).toArray();
      if (tasks.length > MAX_SHARE_TASKS) return "too_large" as const;
      this.shares.put({ id: info.id, userId, localProjectId: projectId, info });
      this.shares.map(info.id, "project", SHARED_PROJECT_ROW, projectId);
      this.shares.enqueue(info.id, "project", SHARED_PROJECT_ROW, false, this.outFields("project", project, SHARED_FIELDS.project));
      for (const { id } of tasks) this.shareTaskIn(info.id, id, this.rowOf("task", id)!);
      this.setProjectShare(projectId, info);
      return "ok" as const;
    });
    if (result === "ok") {
      this.broadcast(this.meta("rev"));
      this.kickShares();
    }
    return result;
  }

  /// The local project id a share request may name, checked before anything
  /// is created.
  canShare(projectId: string): "ok" | "not_found" | "already_shared" {
    const project = this.rowOf("project", projectId);
    if (!project || project.deletedAt) return "not_found";
    return this.shares.forProject(projectId) ? "already_shared" : "ok";
  }

  listShares(): { id: string; projectId: string; role: "owner" | "editor"; memberId: string; info: ShareInfo }[] {
    return this.shares.list().map((s) => ({ id: s.id, projectId: s.localProjectId, role: s.role, memberId: s.memberId, info: s.info }));
  }

  private setProjectShare(projectId: string, info: ShareInfo | null): void {
    const next = info ? JSON.stringify(info) : null;
    const row = this.sql.exec<{ share: string | null }>("SELECT share FROM projects WHERE id = ? AND deletedAt IS NULL", projectId).toArray()[0];
    if (!row || row.share === next) return;
    this.sql.exec("UPDATE projects SET share = ?, rev = ?, updatedAt = ? WHERE id = ?", next, this.nextRev(), new Date().toISOString(), projectId);
  }

  /// Sends queued writes to their ProjectStores. A failure is tried again by
  /// the alarm; nothing is lost in between.
  private kickShares(): void {
    if (this.drainingShares || !this.shares.pendingShares().length) return;
    this.ctx.waitUntil(this.drainShares());
  }

  /// Pulls the DO alarm forward to `targetAt` if earlier than the current
  /// alarm, preserving the daily housekeeping time in `meta.housekeepAt`.
  private async scheduleEarlierAlarm(targetAt: number): Promise<void> {
    const at = await this.ctx.storage.getAlarm();
    if (at !== null && at <= targetAt) return;
    if (at !== null && this.meta("housekeepAt") === 0) {
      this.setMeta("housekeepAt", at);
    }
    await this.ctx.storage.setAlarm(targetAt);
  }

  /// The alarm before the work: an object that stops in the middle sends the
  /// rest when it fires. `housekeepAt` keeps the daily run where it was.
  private async armShareAlarm(): Promise<void> {
    await this.scheduleEarlierAlarm(Date.now() + SHARE_RETRY_MS);
  }

  /// Nothing is left to send for shares; restore housekeeping unless a webhook
  /// retry is due sooner.
  private async disarmShareAlarm(): Promise<void> {
    const at = this.meta("housekeepAt");
    if (!at) return;
    const nextWebhookAt = this.nextWebhookOutboxAt();
    if (nextWebhookAt !== null && nextWebhookAt < at) {
      await this.ctx.storage.setAlarm(Math.max(nextWebhookAt, Date.now()));
      return;
    }
    this.setMeta("housekeepAt", 0);
    await this.ctx.storage.setAlarm(Math.max(at, Date.now()));
  }

  async drainShares(): Promise<void> {
    if (this.drainingShares || !this.shares.pendingShares().length) return;
    this.drainingShares = true;
    let failed = false;
    try {
      await this.armShareAlarm();
      for (const shareId of this.shares.pendingShares()) {
        const share = this.shares.get(shareId);
        if (!share) { this.shares.remove(shareId); continue; }
        try {
          for (let batch = this.shares.nextBatch(shareId); batch; batch = this.shares.nextBatch(shareId)) {
            const res = await projectStoreFor(this.env, shareId).push(share.userId, batch.ops);
            if (!res.ok) {
              // The membership ended. Its notice may still be on the way.
              await this.receiveShare({ shareId, userId: share.userId, state: "ended", keepCopy: res.keepCopy || share.role === "owner" });
              break;
            }
            this.shares.sent(shareId, batch.through);
          }
          for (let ids = this.shares.maskedRows(shareId); ids.length; ids = this.shares.maskedRows(shareId)) {
            const found = await projectStoreFor(this.env, shareId).rows(share.userId, ids);
            if (!found.ok) {
              await this.receiveShare({ shareId, userId: share.userId, state: "ended", keepCopy: found.keepCopy || share.role === "owner" });
              break;
            }
            const { rows } = found;
            // Deliver them like any other rows. A write that came in
            // meanwhile masks its row again; it is sent first, next round.
            const before = this.meta("rev");
            const purged: string[] = [];
            this.ctx.storage.transactionSync(() => {
              this.shares.unmask(shareId, ids);
              for (const row of rows) this.applyShared(shareId, share.localProjectId, row, purged);
            });
            if (this.meta("rev") > before) this.broadcast(this.meta("rev"));
            this.purgeAttachments(share.userId, purged);
            if (this.shares.nextBatch(shareId)) break;
          }
        } catch (e) {
          failed = true;
          logEvent("share_push_failed", { shareId, error: String(e) });
        }
      }
    } finally {
      this.drainingShares = false;
    }
    if (failed) return;
    if (this.shares.pendingShares().length) this.kickShares();
    else await this.disarmShareAlarm();
  }

  /// Takes a delivery from a ProjectStore. Only a ProjectStore calls it, and
  /// it only writes shared fields.
  async receiveShare(d: ShareDelivery): Promise<"ok" | "account_gone"> {
    if (this.deletedAt() > 0) return "account_gone";
    const purged: string[] = [];
    const before = this.meta("rev");
    this.ctx.storage.transactionSync(() => {
      if (d.state === "ended") this.endShare(d.shareId, d.keepCopy, purged);
      else this.applyDelivery(d, purged);
    });
    const rev = this.meta("rev");
    if (rev > before) this.broadcast(rev);
    this.purgeAttachments(d.userId, purged);
    return "ok";
  }

  private purgeAttachments(userId: string, ids: string[]): void {
    if (ids.length) this.ctx.waitUntil(this.env.ATTACHMENTS.delete(ids.map((id) => `u/${userId}/att/${id}`)));
  }

  private applyDelivery(d: Extract<ShareDelivery, { state: "live" }>, purged: string[]): void {
    let share = this.shares.get(d.shareId);
    if (!share) {
      // The first delivery is what makes the replica.
      const projectId = newSharedRowId();
      const now = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO projects (id, title, status, created, rev, updatedAt) VALUES (?, '', 'active', ?, ?, ?)",
        projectId, now.slice(0, 10), this.nextRev(), now,
      );
      this.shares.put({ id: d.shareId, userId: d.userId, localProjectId: projectId, info: d.info });
      this.shares.map(d.shareId, "project", SHARED_PROJECT_ROW, projectId);
      share = this.shares.get(d.shareId)!;
    } else {
      this.shares.put({ id: d.shareId, userId: d.userId, localProjectId: share.localProjectId, info: d.info });
    }
    this.setProjectShare(share.localProjectId, d.info);
    for (const row of d.rows) this.applyShared(d.shareId, share.localProjectId, row, purged);
  }

  /// The local id of a shared row, reserved when the row is not here yet.
  private localFor(shareId: string, entity: SharedEntity, sharedId: string): string {
    const known = this.shares.localId(shareId, entity, sharedId);
    if (known) return known;
    // A row from an earlier membership is a tombstone under this id.
    const id = this.rowOf(entity, sharedId) ? newSharedRowId() : sharedId;
    this.shares.map(shareId, entity, sharedId, id);
    return id;
  }

  private applyShared(shareId: string, projectId: string, row: ShareRow, purged: string[]): void {
    const { entity } = row;
    if (row.rev < this.shares.revOf(shareId, entity, row.id)) return;
    const known = this.shares.localId(shareId, entity, row.id);
    if (row.deleted) {
      if (!known) return;
      if (entity === "task" && this.keepsOwnCopy(shareId, known, row.id)) this.keepAsPrivate(shareId, known, row.id, row.by);
      else purged.push(...this.tombstoneReplica(entity, known, new Date().toISOString(), row.by));
      return;
    }
    const id = this.localFor(shareId, entity, row.id);
    // Moved out of the project here: the delete is on its way.
    if (ShareBook.isRetired(id)) return;
    const spec: EntitySpec = ENTITIES[entity];
    const before = this.rowOf(entity, id);
    if (before?.deletedAt) return;
    const pending = this.shares.pendingFields(shareId, entity, row.id);
    this.shares.took(shareId, entity, row.id, row.rev, Object.keys(row.fields).some((f) => pending.has(f)));
    const now = new Date().toISOString();
    const allowed = before ? SHARED_FIELDS[entity] : [...SHARED_FIELDS[entity], ...(entity === "task" ? SEED_FIELDS : [])];
    const next: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(row.fields)) {
      if (!allowed.includes(name) || pending.has(name)) continue;
      let v: unknown = value;
      if (typeof v === "string" && (name === "heading" || name === "taskId")) v = this.localFor(shareId, "task", v);
      if (!before || JSON.stringify(before[name] ?? null) !== JSON.stringify(v ?? null)) next[name] = v;
    }
    if (!before) {
      if (typeof next.title !== "string") return;
      // An item of a task that is gone here. (A task that is not here yet is
      // on its way: rows come in the order of their last change.)
      if (entity === "checklistItem" && typeof next.taskId === "string"
        && (ShareBook.isRetired(next.taskId) || this.rowOf("task", next.taskId)?.deletedAt)) return;
      if (entity === "task") {
        // Not a proposal, not filed yet, and its fade clock starts today.
        Object.assign(next, { project: projectId, source: "app", acknowledgedAt: now, touchedAt: now, status: next.status ?? "open" });
      }
    }
    // Another member's deadline ends the fade here too.
    if (entity === "task" && before && this.fadeEnds({ ...before, ...next })) next.fadedAt = null;
    const names = Object.keys(next);
    if (!names.length) return;
    const rev = this.nextRev();
    const encode = (n: string) => encodeValue(sharedColumn(entity, n), next[n]);
    if (before) {
      this.sql.exec(
        `UPDATE ${spec.table} SET ${names.map((n) => `"${n}" = ?`).join(", ")}, rev = ?, updatedAt = ? WHERE id = ?`,
        ...names.map(encode), rev, now, id,
      );
    } else {
      for (const [n, c] of Object.entries(spec.columns)) if (!(n in next) && c.dflt !== undefined) { next[n] = c.kind === "bool" ? c.dflt === 1 : c.dflt; names.push(n); }
      this.sql.exec(
        `INSERT INTO ${spec.table} (${names.map((n) => `"${n}"`).join(", ")}, id, rev, updatedAt) VALUES (${names.map(() => "?").join(", ")}, ?, ?, ?)`,
        ...names.map(encode), id, rev, now,
      );
    }
    const actor = `member:${row.by}`;
    this.log(rev, entity, id, "upsert", names, null, actor, now, this.diffFor(before, next, true));
    // Another member closed the task: the Do of it here ends too (docs/DO_SPEC.md §2.1).
    if (entity === "task" && "status" in next) this.resolveDo(actor, now);
    if (entity === "task" && next.status === "done") this.endReview(id, actor, now);
    if (entity === "project" && "notes" in next) {
      this.recordNoteRevision("project", id, (next.notes as string | null) ?? null, actor, now, (before?.noteRev as number | null) ?? 0, null);
    }
  }

  /// Deletes a replica row here without telling the project. Returns the
  /// attachments whose bytes to purge.
  private tombstoneReplica(entity: SharedEntity, id: string, now: string, by: string | null = null): string[] {
    const before = this.rowOf(entity, id);
    if (!before || before.deletedAt) return [];
    const rev = this.nextRev();
    this.sql.exec(`UPDATE ${ENTITIES[entity].table} SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?`, now, rev, now, id);
    const snapshot: ChangeDiff = {};
    for (const name of SHARED_FIELDS[entity]) if (before[name] !== null && before[name] !== undefined) snapshot[name] = [before[name], null];
    this.log(rev, entity, id, "delete", null, null, by ? `member:${by}` : "system:share", now, snapshot);
    if (entity !== "task") return [];
    this.tombstoneConvo(id, now);
    const purged = this.tombstoneAttachments(id, now);
    this.tombstoneChecklistItems(id, now);
    this.tombstoneTaskRefs(id, now);
    this.tombstoneDoSessions(id, now);
    return purged;
  }

  private endShare(shareId: string, keepCopy: boolean, purged: string[]): void {
    const share = this.shares.get(shareId);
    if (!share) return;
    const rows = this.shares.mapped(shareId);
    if (keepCopy) {
      this.shares.remove(shareId);
      this.setProjectShare(share.localProjectId, null);
      return;
    }
    // Tasks that hold something only this account has stay, in the project,
    // which becomes private. Their sections stay with them.
    const own = new Set(rows.filter((r) => r.entity === "task" && this.keepsOwnCopy(shareId, r.localId, r.sharedId)).map((r) => r.localId));
    for (const id of [...own]) {
      const heading = this.rowOf("task", id)?.heading;
      if (typeof heading === "string") own.add(heading);
    }
    this.shares.remove(shareId);
    const now = new Date().toISOString();
    for (const r of rows) {
      if (r.entity === "task" && !own.has(r.localId)) purged.push(...this.tombstoneReplica("task", r.localId, now));
      if (r.entity === "checklistItem" && !own.has((this.rowOf("checklistItem", r.localId)?.taskId as string | undefined) ?? "")) {
        purged.push(...this.tombstoneReplica("checklistItem", r.localId, now));
      }
    }
    if (own.size) this.setProjectShare(share.localProjectId, null);
    else purged.push(...this.tombstoneReplica("project", share.localProjectId, now));
  }

  /// Whether deleting this replica would delete something that exists nowhere
  /// else: words that did not reach the project, or this account's own files,
  /// conversation and references.
  private keepsOwnCopy(shareId: string, taskId: string, sharedId: string): boolean {
    const row = this.rowOf("task", taskId);
    if (!row || row.deletedAt) return false;
    if (this.shares.hasUnsentText(shareId, sharedId) || this.shares.revOf(shareId, "task", sharedId) === 0) return true;
    const items = this.sql.exec<{ id: string }>("SELECT id FROM checklist_items WHERE taskId = ? AND deletedAt IS NULL", taskId).toArray();
    for (const { id } of items) {
      const item = this.shares.shared("checklistItem", id);
      if (item && this.shares.hasUnsentText(shareId, item.sharedId, "checklistItem")) return true;
    }
    return ["attachments", "task_refs"].some((table) =>
      this.sql.exec(`SELECT 1 FROM ${table} WHERE taskId = ? AND deletedAt IS NULL LIMIT 1`, taskId).toArray().length > 0)
      || this.sql.exec("SELECT 1 FROM turns WHERE taskId = ? LIMIT 1", taskId).toArray().length > 0;
  }

  /// Another member deleted the task. It stays here as a private one, in the
  /// Inbox, with what this account had on it.
  private keepAsPrivate(shareId: string, taskId: string, sharedId: string, by: string): void {
    for (const { id } of this.sql.exec<{ id: string }>("SELECT id FROM checklist_items WHERE taskId = ?", taskId).toArray()) {
      const item = this.shares.shared("checklistItem", id);
      if (item) this.shares.retire(shareId, "checklistItem", item.sharedId);
    }
    this.shares.retire(shareId, "task", sharedId);
    const before = this.rowOf("task", taskId)!;
    const now = new Date().toISOString();
    const rev = this.nextRev();
    const next = { project: null, heading: null, assignedTo: null, assignedBy: null, assignedAt: null };
    this.sql.exec("UPDATE tasks SET project = NULL, heading = NULL, assignedTo = NULL, assignedBy = NULL, assignedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?", rev, now, taskId);
    this.log(rev, "task", taskId, "upsert", Object.keys(next), null, `member:${by}`, now, this.diffFor(before, next));
  }

  /// The rules an agent write must pass, enforced here so no connector can
  /// skip them: the stop and the pause are the human's alone, a paused account
  /// takes no agent writes at all, nor does a stopped task, and an agent cannot
  /// mark an agent-worked task done — only the human accepts it after review
  /// (`human_accepts`). Ending a claim (`release`) is not an op, so an agent
  /// can still let go of a task.
  private agentRefusal(op: Op): string | null {
    if (op.op !== "appendTurn" && op.entity === "doSession") return "human_only_do";
    if (op.op === "upsert" && op.entity === "task" && op.restore) return "human_only:restore";
    if (op.op === "upsert" && op.entity === "convo" && "convoSeenSeq" in op.fields) return "human_only:convoSeenSeq";
    if (op.op === "upsert" && op.entity === "convo" && "stoppedAt" in op.fields) return "human_only:stoppedAt";
    if (op.op === "upsert" && op.entity === "setting" && op.id === "agentsPaused") return "human_only:agentsPaused";
    if (op.op === "upsert" && op.entity === "setting" && op.id === "personalBrief") {
      const existing = this.readSetting("personalBrief");
      if (typeof existing === "string" && existing.trim().length > 0) return "brief_is_users";
    }
    const paused = this.pauseRefusal(this.agentFamily);
    if (paused) return paused;
    if (op.op === "upsert" && op.entity === "project" && "context" in op.fields) return "retired:context";
    if (op.op === "upsert" && (op.entity === "task" || op.entity === "project") && "verificationMode" in op.fields && op.fields.verificationMode !== "human") {
      return "human_only:verificationMode";
    }
    if (op.op === "upsert" && op.entity === "task") {
      const appOnly = APP_ONLY_TASK_FIELDS.find((f) => f in op.fields);
      if (appOnly) return `app_only:${appOnly}`;
    }
    const taskId = op.op === "appendTurn" ? op.taskId
      : (op.entity === "task" || op.entity === "convo") ? op.id
      : op.entity === "attachment" && op.op === "upsert" ? (op.fields.taskId as string | undefined) ?? null
      : op.entity === "checklistItem" ? this.checklistItemTaskId(op)
      : op.entity === "taskRef" ? this.taskRefTaskId(op)
      : null;
    if (taskId && this.convoStopped(taskId)) return "stopped";
    if (op.op !== "appendTurn" && op.entity === "task") {
      const ends = op.op === "delete" || op.fields.status === "done"
        || op.fields.status === "cancelled" || op.fields.status === "checklistChecked";
      if (ends && this.convoRequiresHumanAccept(op.id)) return "human_accepts";
      // Only the user ends a wait (ADR 0053): an agent may set one, never
      // clear it or close the task while it waits.
      if (this.isWaiting(op.id)) {
        const clears = op.op === "upsert" && (
          ("waitingOn" in op.fields && !(typeof op.fields.waitingOn === "string" && op.fields.waitingOn.trim()))
          || "assignedTo" in op.fields
        );
        if (ends || clears) return "in_review";
      }
    }
    if (op.op === "upsert" && op.entity === "convo") return this.agentHandoffRefusal(op.id, op.fields);
    return null;
  }

  /// The hand-off rules of an agent write (docs/REVIEW_SPEC.md): an agent puts
  /// work into Review, and never takes it out or ends it.
  private agentHandoffRefusal(taskId: string, fields: Record<string, unknown>): string | null {
    const row = this.sql.exec<{ endState: string | null; endStateNote: string | null; assignee: string | null }>(
      "SELECT endState, endStateNote, assignee FROM convos WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if ("assignee" in fields && row?.assignee === "claude" && fields.assignee !== "claude") return "human_only:assignee";
    const inReview = row?.endState === "needs_verify";
    const next = "endState" in fields ? (fields.endState as string | null) ?? "open" : row?.endState ?? "open";
    if (next !== "needs_verify") {
      if (inReview) return "in_review";
      // `decomposed` ends no work: the task goes on as an issue or smaller tasks.
      const free = ["open", "decomposed"];
      const current = row?.endState ?? "open";
      return next === current || (free.includes(next) && free.includes(current)) ? null : "human_ends";
    }
    if (!("endState" in fields) && !("endStateNote" in fields)) return null;
    const note = "endStateNote" in fields ? fields.endStateNote : row?.endStateNote;
    if (typeof note !== "string" || !note.trim()) return "note_required";
    const status = this.sql.exec<{ status: string }>("SELECT status FROM tasks WHERE id = ?", taskId).toArray()[0]?.status;
    return status && status !== "open" ? "closed" : null;
  }

  /// True when an agent write changes the note, the artifact or the handoff
  /// action of work that is in Review.
  private handoffChanges(row: Record<string, unknown>, fields: Record<string, unknown>): boolean {
    const before = decodeRow(ENTITIES.convo, row) as Record<string, unknown>;
    return ["endStateNote", "artifact", "handoff"].some(
      (f) => f in fields && JSON.stringify(fields[f] ?? null) !== JSON.stringify(before[f] ?? null),
    );
  }

  private isWaiting(taskId: string): boolean {
    const row = this.sql.exec<{ project: string | null; waitingOn: string | null; assignedTo: string | null; assignedBy: string | null }>(
      "SELECT project, waitingOn, assignedTo, assignedBy FROM tasks WHERE id = ? AND deletedAt IS NULL AND status = 'open'", taskId,
    ).toArray()[0];
    if (!row) return false;
    return !!row.waitingOn || this.isSharedWaiting(row);
  }

  private convoStopped(taskId: string): boolean {
    return this.sql.exec("SELECT 1 FROM convos WHERE id = ? AND deletedAt IS NULL AND stoppedAt IS NOT NULL", taskId).toArray().length > 0;
  }

  /// True when an agent must hand the task to Review (`needs_verify`) rather
  /// than ending it: assigned to an agent (`claude`), waiting in Review, or
  /// agent work since a claim. `agentWorkAt` outlives the claim, so an agent
  /// cannot release the task and then close it.
  private convoRequiresHumanAccept(taskId: string): boolean {
    const row = this.sql.exec<{ assignee: string | null; endState: string | null; agentWorkAt: string | null }>(
      "SELECT assignee, endState, agentWorkAt FROM convos WHERE id = ? AND deletedAt IS NULL",
      taskId,
    ).toArray()[0];
    return !!row && (row.assignee === "claude" || row.endState === "needs_verify" || !!row.agentWorkAt);
  }

  /// Marks a task as agent work, or ends that mark. A store column, never
  /// synced: no client can set it.
  private setAgentWork(taskId: string, at: string | null): void {
    this.sql.exec("UPDATE convos SET agentWorkAt = ? WHERE id = ? AND deletedAt IS NULL", at, taskId);
  }

  /// A task that waits for the user is never in the Faded pile: an agent may
  /// hand over, or ask about, a task that faded before.
  private unfadeForReview(taskId: string, actor: string, now: string): void {
    const row = this.sql.exec<{ fadedAt: string | null }>(
      "SELECT fadedAt FROM tasks WHERE id = ? AND deletedAt IS NULL AND status = 'open'", taskId,
    ).toArray()[0];
    if (!row?.fadedAt) return;
    const statBefore = this.stats.task(taskId);
    const rev = this.nextRev();
    this.sql.exec("UPDATE tasks SET fadedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?", rev, now, taskId);
    this.countTask(taskId, statBefore, actor);
    this.log(rev, "task", taskId, "upsert", ["fadedAt"], null, actor, now, { fadedAt: [row.fadedAt, null] });
  }

  /// One time: every faded task that waits for the user comes back.
  private unfadeWaiting(): void {
    const now = new Date().toISOString();
    const rows = this.sql.exec<{ id: string; endState: string | null }>(
      `SELECT t.id AS id, c.endState AS endState FROM tasks t LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL
       WHERE t.fadedAt IS NOT NULL AND t.deletedAt IS NULL AND t.status = 'open'`,
    ).toArray();
    for (const r of rows) {
      if (r.endState === "needs_verify" || this.awaitsHuman(r.id)) this.unfadeForReview(r.id, "system:migration", now);
    }
  }

  /// A task the user finished leaves Review, whichever button finished it, so
  /// opening it again does not put it back. A cancelled one keeps its
  /// hand-off: it is in no list, and undo brings it back as it was.
  private endReview(taskId: string, actor: string, now: string, agentIndexEvents?: AgentIndexIncrement[]): void {
    this.setAgentWork(taskId, null);
    const row = this.sql.exec<{ endState: string | null; endStateAt: string | null }>(
      "SELECT endState, endStateAt FROM convos WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if (row?.endState !== "needs_verify") return;
    const statBefore = this.stats.task(taskId);
    this.tallyReview(taskId, "needs_verify", "agent_assisted_done", actor, now, row.endStateAt, agentIndexEvents);
    this.writeConvoServerFields(taskId, { endState: "agent_assisted_done", endStateAt: now }, "upsert", actor, now);
    // Accepting from Review: the done counts as done with an agent.
    this.countTask(taskId, statBefore, actor);
  }

  /// When the user reopens an auto-verified task via plain status=open, clear
  /// `agent_verified_done` back to `open` so the conversation matches.
  private reopenAutoVerifiedConvo(taskId: string, actor: string, now: string): void {
    const row = this.sql.exec<{ endState: string | null }>(
      "SELECT endState FROM convos WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if (row?.endState !== "agent_verified_done") return;
    this.writeConvoServerFields(taskId, { endState: "open", endStateNote: null, endStateAt: now }, "upsert", actor, now);
  }

  /// Effective verification policy for a task (#1842): task overrides project,
  /// default is "human".
  effectiveVerificationMode(taskId: string): "human" | "auto" {
    const task = this.sql.exec<{ verificationMode: string | null; project: string | null }>(
      "SELECT verificationMode, project FROM tasks WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if (!task) return "human";
    if (task.verificationMode === "auto" || task.verificationMode === "human") return task.verificationMode;
    if (task.project) {
      const proj = this.sql.exec<{ verificationMode: string | null }>(
        "SELECT verificationMode FROM projects WHERE id = ? AND deletedAt IS NULL", task.project,
      ).toArray()[0];
      if (proj?.verificationMode === "auto" || proj?.verificationMode === "human") return proj.verificationMode;
    }
    return "human";
  }

  /// Closes a `verify:auto` (Tier 0/1) task with an independent verification
  /// receipt (#1842). Enforces Generator != Verifier, non-empty evidence, and
  /// effective verificationMode === "auto" strictly at the store boundary.
  verifyReceipt(
    input: VerificationReceiptInput,
    completedAt: string,
    actor: string,
    agent: string | null = null,
  ): VerifyReceiptResult {
    const result = this.ctx.storage.transactionSync((): VerifyReceiptResult => {
      const paused = this.pauseRefusal(isAgentActor(actor) ? agent : null);
      if (paused) return { ok: false, reason: paused, rule: AGENT_WRITE_RULES[paused] };
      if (isAgentActor(actor)) {
        const access = this.accessFor(agent);
        const scoped = this.taskArea(input.taskId);
        if (scoped.exists && !areaInScope(access, scoped.area)) {
          return { ok: false, reason: "not_found", rule: REFUSALS.not_found.hint };
        }
        const { state } = stateFor(access, ["work"]);
        if (state !== "allow") {
          if (agent) this.noteAgentRefusal(agent, "task", input.taskId, "not_allowed", "work");
          return { ok: false, reason: "not_allowed", rule: AGENT_WRITE_RULES.not_allowed };
        }
      }

      const rawTask = this.sql.exec("SELECT * FROM tasks WHERE id = ? AND deletedAt IS NULL", input.taskId)
        .toArray()[0] as Record<string, unknown> | undefined;
      if (!rawTask || rawTask.kind === "heading") {
        return { ok: false, reason: "not_found", rule: REFUSALS.not_found.hint };
      }
      if (this.convoStopped(input.taskId)) {
        return { ok: false, reason: "stopped", rule: AGENT_WRITE_RULES.stopped };
      }
      if (rawTask.status !== "open") {
        return { ok: false, reason: "closed", rule: AGENT_WRITE_RULES.closed };
      }
      if (this.isWaiting(input.taskId)) {
        return { ok: false, reason: "in_review", rule: AGENT_WRITE_RULES.in_review };
      }

      if (this.effectiveVerificationMode(input.taskId) !== "auto") {
        return { ok: false, reason: "verification_requires_human", rule: AGENT_WRITE_RULES.verification_requires_human };
      }

      const producer = input.producer.trim();
      const verifier = input.verifier.trim();
      const check = input.check.trim();
      const evidence = input.evidence.trim();
      const rollback = input.rollback.trim();
      if (!evidence) {
        return { ok: false, reason: "evidence_required", rule: AGENT_WRITE_RULES.evidence_required };
      }
      if (!producer || !verifier || !check || !rollback) {
        return { ok: false, reason: "invalid_arguments", rule: "producer, verifier, check, evidence, and rollback are required." };
      }
      if (producer.toLowerCase() === verifier.toLowerCase()) {
        return { ok: false, reason: "self_verification", rule: AGENT_WRITE_RULES.self_verification };
      }

      const now = new Date().toISOString();
      const receipt: VerificationReceipt = {
        producer,
        verifier,
        check,
        evidence,
        rollback,
        verifiedAt: now,
      };
      const endStateNote = `Verified by ${verifier}: ${check}`.slice(0, ENTITY_LIMITS.notesMax);

      // 1. Close the task row (no Review placement).
      const beforeTask = decodeRow(ENTITIES.task, rawTask);
      const statBefore = this.stats.task(input.taskId);
      const taskRev = this.nextRev();
      const taskUpdate: Record<string, unknown> = { status: "done", completedAt, fadedAt: null };
      this.sql.exec(
        "UPDATE tasks SET status = 'done', completedAt = ?, fadedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?",
        completedAt, taskRev, now, input.taskId,
      );
      this.countTask(input.taskId, statBefore, actor);
      this.log(taskRev, "task", input.taskId, "upsert", ["status", "completedAt", "fadedAt"], null, actor, now, this.diffFor(beforeTask, taskUpdate, true));
      this.resolveDo(actor, now, null);
      if (this.shares.any()) this.shareOut("task", input.taskId, ["status", "completedAt"], beforeTask);

      // 2. Write convo endState = agent_verified_done + receipt + clear claim.
      const rawConvo = this.sql.exec("SELECT * FROM convos WHERE id = ?", input.taskId)
        .toArray()[0] as Record<string, unknown> | undefined;
      const beforeConvo = rawConvo && !rawConvo.deletedAt ? decodeRow(ENTITIES.convo, rawConvo) : null;
      const convoRev = this.nextRev();
      const convoFields: Record<string, unknown> = {
        endState: "agent_verified_done",
        endStateNote,
        endStateAt: now,
        verificationReceipt: receipt,
        claimedBy: null,
        claimUntil: null,
      };
      if (rawConvo && !rawConvo.deletedAt) {
        this.sql.exec(
          `UPDATE convos SET endState = ?, endStateNote = ?, endStateAt = ?, verificationReceipt = ?,
           claimedBy = NULL, claimUntil = NULL, claimedFamily = NULL, agentWorkAt = NULL, rev = ?, updatedAt = ? WHERE id = ?`,
          "agent_verified_done", endStateNote, now, JSON.stringify(receipt), convoRev, now, input.taskId,
        );
      } else {
        this.sql.exec(
          `INSERT INTO convos (id, endState, endStateNote, endStateAt, verificationReceipt, claimedBy, claimUntil, claimedFamily, agentWorkAt, rev, updatedAt)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
           ON CONFLICT(id) DO UPDATE SET endState = excluded.endState, endStateNote = excluded.endStateNote,
           endStateAt = excluded.endStateAt, verificationReceipt = excluded.verificationReceipt,
           claimedBy = NULL, claimUntil = NULL, claimedFamily = NULL, agentWorkAt = NULL, deletedAt = NULL,
           rev = excluded.rev, updatedAt = excluded.updatedAt`,
          input.taskId, "agent_verified_done", endStateNote, now, JSON.stringify(receipt), convoRev, now,
        );
      }
      this.log(
        convoRev, "convo", input.taskId, "upsert",
        ["endState", "endStateNote", "endStateAt", "verificationReceipt", "claimedBy", "claimUntil"],
        null, actor, now, this.diffFor(beforeConvo, convoFields, true),
      );
      this.runLog.recordFinished(input.taskId, verifier, Date.now());
      this.addWrittenIssueRefs(input.taskId, [check, evidence, rollback], actor, now);

      // 3. Append a structured receipt turn to the conversation thread.
      const lastSeq = this.sql.exec<{ m: number | null }>("SELECT MAX(seq) AS m FROM turns WHERE taskId = ?", input.taskId).one().m ?? 0;
      const seq = lastSeq + 1;
      const turnRev = this.nextRev();
      const note = [
        `Auto-verified receipt (${verifier})`,
        `Producer: ${producer}`,
        `Verifier: ${verifier}`,
        `Check: ${check}`,
        `Evidence: ${evidence}`,
        `Rollback: ${rollback}`,
      ].join("\n").slice(0, ENTITY_LIMITS.turnNoteMax);
      const sourceClient = verifier.slice(0, 64);
      this.sql.exec(
        `INSERT INTO turns (taskId, seq, role, step, provider, sourceClient, note, ts, rev, updatedAt)
         VALUES (?, ?, 'provider', 'work', 'claude', ?, ?, ?, ?, ?)`,
        input.taskId, seq, sourceClient, note, now, turnRev, now,
      );
      this.log(turnRev, "turn", `${input.taskId}:${seq}`, "append", ["role", "step", "provider", "sourceClient", "note", "ts"], null, actor, now, {
        role: [null, "provider"], step: [null, "work"], sourceClient: [null, sourceClient], note: [null, clipForLog(note)],
      });

      return { ok: true, taskId: input.taskId, endState: "agent_verified_done", completedAt, receipt, seq };
    });
    if (result.ok) {
      if (this.shares.any()) this.kickShares();
      this.broadcast(this.meta("rev"));
    }
    return result;
  }

  private liveTask(id: string): boolean {
    return this.sql.exec("SELECT 1 FROM tasks WHERE id = ? AND deletedAt IS NULL", id).toArray().length > 0;
  }

  /// A fresh create of the occurrence a completion spawns: an open task whose
  /// id is the id of its source row and slot (Recurrence.occurrenceID), with a
  /// creation stamp. A stale edit never has all of these. The source is the
  /// occurrence before it, or the series itself for the first one.
  ///
  /// The stamp is the time of the completion on that device. A stamp from
  /// before the delete is a device that had not seen the delete yet (#1905),
  /// unless an undo did the delete: then the completion ran again, and an
  /// offline device sends all of it at once, with stamps older than the delete.
  private isOccurrenceRespawn(op: Op, deletedAt: string): boolean {
    if (op.op !== "upsert" || op.entity !== "task") return false;
    const f = op.fields;
    const series = f.recurrenceSeriesID;
    if (f.status !== "open" || typeof f.createdAt !== "string" || typeof series !== "string") return false;
    const slots = [f.scheduled, f.recurrenceAnchorDate].filter((slot): slot is string => typeof slot === "string");
    const spawns = (id: string) => slots.some((slot) => op.id === occurrenceId(id, slot));
    const source = spawns(series) ? series : this.sql.exec<{ id: string }>(
      "SELECT id FROM tasks WHERE recurrenceSeriesID = ?", series,
    ).toArray().find((r) => spawns(r.id))?.id;
    if (!source) return false;
    return Date.parse(f.createdAt) > Date.parse(deletedAt) || this.undoDeleted(op.id, source);
  }

  /// Whether an undo removed this occurrence: its source was reopened just
  /// before the delete, or at any time after it. When a person deletes the
  /// occurrence, its source is still done.
  private undoDeleted(id: string, source: string): boolean {
    const deleted = this.sql.exec<{ rev: number }>(
      "SELECT rev FROM changes WHERE entity = 'task' AND id = ? AND op = 'delete' ORDER BY rev DESC LIMIT 1", id,
    ).toArray()[0]?.rev;
    if (deleted === undefined) return false;
    const reopened = (r: { was: string | null; now: string | null }) => r.now === "open" && r.was !== null;
    const moves = this.sql.exec<{ rev: number; was: string | null; now: string | null }>(
      `SELECT rev, json_extract(diff, '$.status[0]') AS was, json_extract(diff, '$.status[1]') AS now FROM changes
       WHERE entity = 'task' AND id = ? AND op != 'delete' AND json_type(diff, '$.status') IS NOT NULL ORDER BY rev DESC`, source,
    ).toArray();
    const before = moves.find((m) => m.rev < deleted);
    return moves.some((m) => m.rev > deleted && reopened(m)) || (before !== undefined && reopened(before));
  }

  /// Brings a deleted task back with the rows its delete took along: the
  /// conversation, checklist items, references and Do sessions that carry
  /// the same delete stamp. Attachments stay deleted: their bytes were purged.
  private reviveTask(taskId: string, deletedAt: string, clientOpId: string, actor: string, now: string): void {
    const statBefore = this.statBefore("task", taskId, null);
    const rev = this.nextRev();
    this.sql.exec("UPDATE tasks SET deletedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?", rev, now, taskId);
    this.log(rev, "task", taskId, "restore", null, clientOpId, actor, now);
    this.sql.exec(
      "UPDATE convos SET deletedAt = NULL, rev = ?, updatedAt = ? WHERE id = ? AND deletedAt = ?",
      this.nextRev(), now, taskId, deletedAt,
    );
    for (const table of ["checklist_items", "task_refs", "do_sessions"]) {
      const ids = this.sql.exec<{ id: string }>(
        `SELECT id FROM ${table} WHERE taskId = ? AND deletedAt = ?`, taskId, deletedAt,
      ).toArray().map((r) => r.id);
      for (const id of ids) {
        this.sql.exec(`UPDATE ${table} SET deletedAt = NULL, rev = ?, updatedAt = ? WHERE id = ?`, this.nextRev(), now, id);
      }
    }
    this.forgetTurnDown(taskId);
    this.countTask(taskId, statBefore, actor);
  }

  /// Removes a deleted task row and the deleted rows that belong to it, so the
  /// id can be created again. The daily purge does the same after the TTL.
  private clearTaskTombstone(taskId: string): void {
    for (const table of ["checklist_items", "task_refs"]) {
      this.sql.exec(`DELETE FROM ${table} WHERE taskId = ? AND deletedAt IS NOT NULL`, taskId);
    }
    this.sql.exec("DELETE FROM convos WHERE id = ? AND deletedAt IS NOT NULL", taskId);
    this.sql.exec("DELETE FROM tasks WHERE id = ? AND deletedAt IS NOT NULL", taskId);
  }

  private tombstoneConvo(taskId: string, now: string): void {
    const live = this.sql.exec("SELECT 1 FROM convos WHERE id = ? AND deletedAt IS NULL", taskId).toArray().length > 0;
    if (!live) return;
    const rev = this.nextRev();
    this.sql.exec("UPDATE convos SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, taskId);
  }

  /// A deleted task takes its attachments with it, so their bytes stop
  /// counting against the quota. Returns the ids whose bytes to purge.
  private tombstoneAttachments(taskId: string, now: string): string[] {
    const ids = this.sql.exec<{ id: string }>("SELECT id FROM attachments WHERE taskId = ? AND deletedAt IS NULL", taskId).toArray().map((r) => r.id);
    for (const id of ids) {
      const rev = this.nextRev();
      this.sql.exec("UPDATE attachments SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, id);
    }
    return ids;
  }

  /// A permanently deleted task takes its checklist items with it.
  private tombstoneChecklistItems(taskId: string, now: string): void {
    const ids = this.sql.exec<{ id: string }>(
      "SELECT id FROM checklist_items WHERE taskId = ? AND deletedAt IS NULL",
      taskId,
    ).toArray().map((r) => r.id);
    for (const id of ids) {
      const rev = this.nextRev();
      this.sql.exec("UPDATE checklist_items SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, id);
    }
  }

  private checklistItemTaskId(op: Op): string | null {
    if (op.op === "upsert" && typeof op.fields.taskId === "string") return op.fields.taskId;
    if (op.op === "upsert" || op.op === "delete") {
      const row = this.sql.exec<{ taskId: string }>(
        "SELECT taskId FROM checklist_items WHERE id = ?",
        op.id,
      ).toArray()[0];
      return row?.taskId ?? null;
    }
    return null;
  }

  // ---- Do (docs/DO_SPEC.md, ADR 0041) ----

  /// A permanently deleted task takes its Do history with it.
  private tombstoneDoSessions(taskId: string, now: string): void {
    const ids = this.sql.exec<{ id: string }>(
      "SELECT id FROM do_sessions WHERE taskId = ? AND deletedAt IS NULL", taskId,
    ).toArray().map((r) => r.id);
    for (const id of ids) {
      const rev = this.nextRev();
      this.sql.exec("UPDATE do_sessions SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, id);
    }
  }

  /// Keeps §2.1 rules 2 and 4 on one push, in place, and returns the fields
  /// that are left to write. A closed row only takes an earlier end or a new
  /// note. A push that loses still moves the row's rev, so its device pulls
  /// what the store kept.
  private settleDoFields(fields: Record<string, unknown>, row: Record<string, unknown> | undefined, now: string): string[] {
    const startedAt = (row?.startedAt as string | undefined) ?? (fields.startedAt as string | undefined) ?? now;
    if (!row && typeof fields.startedAt === "string" && Date.parse(fields.startedAt) > Date.parse(now)) fields.startedAt = now;
    if (typeof fields.endedAt === "string" && Date.parse(fields.endedAt) < Date.parse(startedAt)) fields.endedAt = startedAt;
    const drop = (...keys: string[]) => { for (const k of keys) delete fields[k]; };
    const current = (row?.endedAt as string | null | undefined) ?? null;
    if (typeof fields.endedAt === "string" && doEndWins(current, fields.endedAt)) {
      fields.exit ??= "stopped";
      if (current) fields.lapsed ??= false;
    } else {
      drop("endedAt", "exit", "lapsed");
    }
    if (current) drop("plannedMinutes", "confirmedAt");
    return Object.keys(fields);
  }

  /// The rows the core needs: the open ones and every row that started after
  /// the oldest of them.
  private doRows(): { rows: CoreDoSession[]; taskIds: Map<string, string> } {
    const open = this.sql.exec<{ startedAt: string }>(
      "SELECT startedAt FROM do_sessions WHERE endedAt IS NULL AND deletedAt IS NULL",
    ).toArray();
    const taskIds = new Map<string, string>();
    if (open.length === 0) return { rows: [], taskIds };
    // Stamps keep their zone, so the instants are compared here, not in SQL.
    const oldest = Math.min(...open.map((r) => Date.parse(r.startedAt)));
    const rows = this.sql.exec<{
      id: string; taskId: string; startedAt: string; plannedMinutes: number | null; confirmedAt: string | null;
      endedAt: string | null; status: string | null; gone: number;
    }>(
      `SELECT s.id, s.taskId, s.startedAt, s.plannedMinutes, s.confirmedAt, s.endedAt, t.status,
              (t.id IS NULL OR t.deletedAt IS NOT NULL OR t.fadedAt IS NOT NULL) AS gone
       FROM do_sessions s LEFT JOIN tasks t ON t.id = s.taskId WHERE s.deletedAt IS NULL AND s.startedAt >= ?`,
      new Date(oldest - DAY_MS).toISOString().slice(0, 10),
    ).toArray().filter((r) => Date.parse(r.startedAt) >= oldest);
    for (const r of rows) taskIds.set(r.id, r.taskId);
    return {
      rows: rows.map((r) => ({
        id: r.id, startedAt: r.startedAt, plannedMinutes: r.plannedMinutes, confirmedAt: r.confirmedAt,
        endedAt: r.endedAt, taskStatus: r.gone ? null : r.status,
      })),
      taskIds,
    };
  }

  /// Ends every open Do that the rules end. `startedId` is a Do that this
  /// write started: when it stays open, a live agent claim on its task ends,
  /// because the user does that task now (§6).
  private resolveDo(actor: string, now: string, startedId: string | null = null): void {
    const { rows, taskIds } = this.doRows();
    if (rows.length === 0) return;
    const { ends, current } = resolveDoSessions(rows, now);
    for (const end of ends) {
      const fields = { endedAt: end.endedAt, exit: end.exit, lapsed: end.lapsed };
      const rev = this.nextRev();
      this.sql.exec(
        "UPDATE do_sessions SET endedAt = ?, exit = ?, lapsed = ?, rev = ?, updatedAt = ? WHERE id = ?",
        end.endedAt, end.exit, end.lapsed ? 1 : 0, rev, now, end.id,
      );
      this.log(rev, "doSession", end.id, "upsert", Object.keys(fields), null, actor, now, this.diffFor(null, fields));
    }
    if (!startedId || current?.id !== startedId) return;
    const taskId = taskIds.get(startedId)!;
    const claim = this.sql.exec<{ claimedBy: string | null; claimUntil: string | null }>(
      "SELECT claimedBy, claimUntil FROM convos WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if (!claim?.claimedBy || !claim.claimUntil || Date.parse(claim.claimUntil) <= Date.parse(now)) return;
    const reason = this.reason;
    this.reason = "The user does this task now.";
    try {
      this.writeConvoServerFields(taskId, { claimedBy: null, claimUntil: null }, "release", actor, now, true);
    } finally {
      this.reason = reason;
    }
  }

  /// The current Do, or null. `staleAt`, `startedAt` and the rest are stamps.
  readDoing(): Doing | null {
    const { rows, taskIds } = this.doRows();
    if (rows.length === 0) return null;
    const { current } = resolveDoSessions(rows, new Date().toISOString());
    if (!current) return null;
    const row = rows.find((r) => r.id === current.id)!;
    const taskId = taskIds.get(current.id)!;
    const title = this.sql.exec<{ title: string | null }>("SELECT title FROM tasks WHERE id = ?", taskId).toArray()[0]?.title ?? "";
    return {
      sessionId: current.id, taskId, title, startedAt: row.startedAt, plannedMinutes: row.plannedMinutes ?? null,
      confirmedAt: row.confirmedAt ?? null, staleAt: new Date(current.staleAtMs).toISOString(), isStale: current.isStale,
    };
  }

  /// One Do, open or closed, or null.
  readDoSession(id: string): Row | null {
    const raw = this.sql.exec("SELECT * FROM do_sessions WHERE id = ? AND deletedAt IS NULL", id).toArray()[0];
    return raw ? (decodeRow(ENTITIES.doSession, raw) as Row) : null;
  }

  /// The Do history of one task, newest first.
  readDoSessions(taskId: string): Row[] {
    return this.sql.exec("SELECT * FROM do_sessions WHERE taskId = ? AND deletedAt IS NULL", taskId).toArray()
      .map((r) => decodeRow(ENTITIES.doSession, r) as Row)
      .sort((a, b) => Date.parse(b.startedAt as string) - Date.parse(a.startedAt as string));
  }

  /// Stores privacy-safe calendar time blocks (startMin, endMin, color only)
  /// for today's companion 24-hour day ring. Skips rev bump when unchanged.
  setCompanionDayBlocks(
    day: string,
    blocks: Array<{ startMin: number; endMin: number; color: string }>,
  ): { changed: boolean; count: number } {
    const blocksJson = JSON.stringify(blocks);
    const existing = this.sql.exec<{ day: string; blocksJson: string }>(
      "SELECT day, blocksJson FROM companion_day_blocks WHERE id = 1",
    ).toArray()[0];
    if (existing && existing.day === day && existing.blocksJson === blocksJson) {
      return { changed: false, count: blocks.length };
    }
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "INSERT INTO companion_day_blocks (id, day, blocksJson, updatedAt) VALUES (1, ?, ?, ?) " +
          "ON CONFLICT(id) DO UPDATE SET day = excluded.day, blocksJson = excluded.blocksJson, updatedAt = excluded.updatedAt",
        day,
        blocksJson,
        now,
      );
      const rev = this.nextRev();
      this.broadcast(rev);
    });
    return { changed: true, count: blocks.length };
  }

  /// Compact metadata for `GET /v1/companion/snapshot` (CD5 #979) in one DO
  /// round-trip: current revision, active Do, live agent claims, recent stopped
  /// Do sessions, recent human let-go tasks, and account companion settings.
  readCompanionMeta(nowIso: string): {
    rev: number;
    doing: Doing | null;
    workingIds: string[];
    recentDoSessions: Array<{ taskId: string; startedAt: string; endedAt: string; exit: string }>;
    letGoRows: Row[];
    settings: {
      homeTimezone: Json;
      accentColor: Json;
      dailyReviewTime: Json;
      companionShowInbox: Json;
      companionDayRing: Json;
    };
    dayBlocks: { day: string; blocks: Array<{ startMin: number; endMin: number; color: string }> } | null;
  } {
    const nowMs = Date.parse(nowIso);
    const rev = this.head();
    const doing = this.readDoing();
    const claimed = this.sql.exec<{ id: string; claimUntil: string | null }>(`
      SELECT t.id AS id, c.claimUntil AS claimUntil
      FROM tasks t
      JOIN convos c ON c.id = t.id
      WHERE t.deletedAt IS NULL AND t.status = 'open' AND (t.kind IS NULL OR t.kind != 'heading')
        AND c.deletedAt IS NULL AND c.claimedBy IS NOT NULL AND c.claimUntil IS NOT NULL
    `).toArray();
    const workingIds = claimed
      .filter((r) => !!r.claimUntil && Date.parse(r.claimUntil) > nowMs)
      .map((r) => r.id);
    const cutoffMs = nowMs - 48 * 3600 * 1000;
    const recentDoSessions = this.sql.exec<{ taskId: string; startedAt: string; endedAt: string; exit: string }>(`
      SELECT taskId, startedAt, endedAt, exit
      FROM do_sessions
      WHERE deletedAt IS NULL AND endedAt IS NOT NULL AND exit IN ('stopped', 'later', 'replaced')
      ORDER BY endedAt DESC
      LIMIT 200
    `).toArray().filter((r) => {
      const endMs = Date.parse(r.endedAt);
      return Number.isFinite(endMs) && endMs >= cutoffMs;
    });
    const letGoRows = this.sql.exec(`
      SELECT * FROM tasks
      WHERE deletedAt IS NULL AND status = 'cancelled' AND dropReason IN ('user', 'faded')
        AND (kind IS NULL OR kind != 'heading')
      ORDER BY rev DESC
      LIMIT 100
    `).toArray().map((r) => decodeRow(ENTITIES.task, r) as Row);
    const blocksRow = this.sql.exec<{ day: string; blocksJson: string }>(
      "SELECT day, blocksJson FROM companion_day_blocks WHERE id = 1",
    ).toArray()[0];
    let dayBlocks: { day: string; blocks: Array<{ startMin: number; endMin: number; color: string }> } | null = null;
    if (blocksRow) {
      try {
        const parsed = JSON.parse(blocksRow.blocksJson);
        if (Array.isArray(parsed)) dayBlocks = { day: blocksRow.day, blocks: parsed };
      } catch {
        dayBlocks = null;
      }
    }
    return {
      rev,
      doing,
      workingIds,
      recentDoSessions,
      letGoRows,
      settings: {
        homeTimezone: this.readSetting("homeTimezone"),
        accentColor: this.readSetting("accentColor"),
        dailyReviewTime: this.readSetting("dailyReviewTime"),
        companionShowInbox: this.readSetting("companionShowInbox"),
        companionDayRing: this.readSetting("companionDayRing"),
      },
      dayBlocks,
    };
  }

  // ---- task references (docs/TASK_REFERENCES_SPEC.md, ADR 0031) ----

  /// A permanently deleted task takes its references with it.
  private tombstoneTaskRefs(taskId: string, now: string): void {
    const ids = this.sql.exec<{ id: string }>(
      "SELECT id FROM task_refs WHERE taskId = ? AND deletedAt IS NULL", taskId,
    ).toArray().map((r) => r.id);
    for (const id of ids) {
      const rev = this.nextRev();
      this.sql.exec("UPDATE task_refs SET deletedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, id);
    }
  }

  /// The task of a reference op. The stored row decides, never the push.
  private taskRefTaskId(op: Extract<Op, { op: "upsert" | "delete" }>): string | null {
    const row = this.sql.exec<{ taskId: string }>("SELECT taskId FROM task_refs WHERE id = ?", op.id).toArray()[0];
    if (row) return row.taskId;
    return op.op === "upsert" && typeof op.fields.taskId === "string" ? op.fields.taskId : null;
  }

  /// The core's parse of a key, or null when it is not valid.
  private parseKey(key: string): CoreRef | null {
    try {
      return parseRef(key);
    } catch (e) {
      if (e instanceof CoreInputError) return null;
      throw e;
    }
  }

  private hasLiveRef(taskId: string, key: string): boolean {
    return this.sql.exec("SELECT 1 FROM task_refs WHERE taskId = ? AND key = ? AND deletedAt IS NULL", taskId, key).toArray().length > 0;
  }

  private liveRefCount(taskId: string): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM task_refs WHERE taskId = ? AND deletedAt IS NULL", taskId).one().n;
  }

  /// Two offline devices that add one reference mint one id (§4), so the
  /// second insert arrives as an update of the same task and key. Its
  /// identity fields say nothing new; the rest is an ordinary update.
  private dropSameRefIdentity(op: Extract<Op, { op: "upsert" }>, row: Record<string, unknown>): void {
    const { taskId, key } = op.fields;
    if (taskId !== row.taskId || typeof key !== "string" || this.parseKey(key)?.key !== row.key) return;
    const { taskId: _t, key: _k, createdAt: _c, ...rest } = op.fields;
    op.fields = rest;
  }

  /// The id of the next reference of this task to this key. Purged
  /// tombstones lower the count, so an id in use moves on to the next one.
  newRefId(taskId: string, key: string): string {
    let n = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM task_refs WHERE taskId = ? AND key = ? AND deletedAt IS NOT NULL", taskId, key,
    ).one().n;
    for (;;) {
      const id = taskRefId(taskId, key, n++);
      if (this.sql.exec("SELECT 1 FROM task_refs WHERE id = ?", id).toArray().length === 0) return id;
    }
  }

  /// Adds the `issue` references an agent wrote as URLs into a conversation
  /// (§6.6), up to the limit. The first link in the text is added last, so it
  /// is the task's newest issue, as the text parser had it.
  private addWrittenIssueRefs(taskId: string, texts: (string | null | undefined)[], actor: string, now: string): void {
    const refs = new Map<string, CoreRef>();
    for (const text of texts) {
      if (!text) continue;
      for (const ref of findIssueRefs(text)) if (!refs.has(ref.key)) refs.set(ref.key, ref);
    }
    if (refs.size === 0 || this.pauseRefusal(isAgentActor(actor) ? this.agentFamily : null) !== null || !this.liveTask(taskId)) return;
    const room = Math.max(0, MAX_REFS_PER_TASK - this.liveRefCount(taskId));
    const fresh = [...refs.values()].filter((r) => this.mayAddIssueRef(taskId, r.key)).slice(0, room);
    for (const ref of fresh.reverse()) this.addIssueRef(taskId, ref, actor, now);
  }

  /// False when the task has the key, or a user removed it.
  private mayAddIssueRef(taskId: string, key: string): boolean {
    return !this.hasLiveRef(taskId, key)
      && this.sql.exec("SELECT 1 FROM task_ref_removals WHERE taskId = ? AND key = ?", taskId, key).toArray().length === 0;
  }

  /// One `about` reference to an issue, as its own rev. False when the task
  /// may not get it.
  private addIssueRef(taskId: string, ref: CoreRef, actor: string, now: string): boolean {
    if (!this.mayAddIssueRef(taskId, ref.key) || this.liveRefCount(taskId) >= MAX_REFS_PER_TASK) return false;
    const snapshot: RefSnapshot = {
      ...(ref.url ? { url: ref.url } : {}),
      ...(ref.rawId !== ref.id ? { rawId: ref.rawId } : {}),
    };
    const top = this.sql.exec<{ m: number | null }>(
      "SELECT MAX(position) AS m FROM task_refs WHERE taskId = ? AND deletedAt IS NULL", taskId,
    ).one().m ?? 0;
    const fields: Record<string, unknown> = {
      taskId, key: ref.key, kind: ref.kind, role: "about",
      snapshot: Object.keys(snapshot).length > 0 && snapshotFits(snapshot) ? snapshot : null,
      position: top + 1024, createdBy: actor, createdAt: now,
    };
    const id = this.newRefId(taskId, ref.key);
    const rev = this.nextRev();
    const names = Object.keys(fields);
    this.sql.exec(
      `INSERT INTO task_refs (${names.map((n) => `"${n}"`).join(", ")}, id, rev, updatedAt) VALUES (${names.map(() => "?").join(", ")}, ?, ?, ?)`,
      ...names.map((n) => encodeValue(ENTITIES.taskRef.columns[n as keyof typeof ENTITIES.taskRef.columns], fields[n])), id, rev, now,
    );
    this.log(rev, "taskRef", id, "upsert", names, null, actor, now, this.diffFor(null, fields));
    return true;
  }

  // ---- abuse ceilings (ADR 0092) ----

  /// The plan limits of this account, from its own entitlement rows. Read
  /// once per push.
  private planLimitsNow(): PlanLimits {
    this.pushPlanLimits ??= PLAN_TABLE[resolvePlan(this.entitlements())];
    return this.pushPlanLimits;
  }

  /// Live rows of a table, or of one task's rows in it (`taskId`).
  private ceilingCount(table: string, taskId?: string): number {
    const key = taskId === undefined ? table : `${table}:${taskId}`;
    const cached = this.ceilingCounts.get(key);
    if (cached !== undefined) return cached;
    const n = table === "turns"
      ? this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM turns WHERE taskId = ?", taskId ?? "").one().n
      : taskId === undefined
        ? this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE deletedAt IS NULL`).one().n
        : this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE taskId = ? AND deletedAt IS NULL`, taskId).one().n;
    this.ceilingCounts.set(key, n);
    return n;
  }

  private ceiling(reason: CeilingReason, limit: number): { reason: CeilingReason; rule: string; limit: number } {
    return { reason, rule: ceilingRule(reason, limit), limit };
  }

  /// A new row past a ceiling, or a file on a plan with no file room. These
  /// hold on every plan, always: they do not wait for ENTITLEMENT_ENFORCE.
  /// The count goes up when the row passes.
  private ceilingRefusal(
    entity: string, fields: Record<string, unknown>,
  ): { reason: string; rule: string; limit?: number } | null {
    let key: string;
    let cap: number | null;
    let reason: CeilingReason;
    switch (entity) {
      case "task": key = "tasks"; cap = this.planLimitsNow().tasks; reason = "task_limit_exceeded"; break;
      case "project": key = "projects"; cap = CEILINGS.projects; reason = "project_limit_exceeded"; break;
      case "area": key = "areas"; cap = CEILINGS.areas; reason = "area_limit_exceeded"; break;
      case "tag": key = "tags"; cap = CEILINGS.tags; reason = "account_tag_limit_exceeded"; break;
      case "attachment": {
        if (this.planLimitsNow().attachmentsGB === 0) return { reason: "attachments_not_in_plan", rule: noFilesRule() };
        const taskId = fields.taskId as string;
        const n = this.ceilingCount("attachments", taskId);
        if (n >= CEILINGS.attachmentsPerTask) return this.ceiling("attachment_limit_exceeded", CEILINGS.attachmentsPerTask);
        this.ceilingCounts.set(`attachments:${taskId}`, n + 1);
        return null;
      }
      default: return null;
    }
    if (cap === null) return null;
    const n = this.ceilingCount(key);
    if (n >= cap) return this.ceiling(reason, cap);
    this.ceilingCounts.set(key, n + 1);
    return null;
  }

  /// Returns a rejection reason, or null when the new attachment fits.
  private checkQuota(id: string, byteCount: number): string | null {
    const used = this.sql.exec<{ total: number | null }>(
      "SELECT SUM(byteCount) AS total FROM attachments WHERE deletedAt IS NULL AND id != ?", id,
    ).one().total ?? 0;
    return used + byteCount > MAX_USER_ATTACHMENT_BYTES ? "quota_exceeded" : null;
  }

  private appendTurn(
    clientOpId: string,
    taskId: string,
    turn: Turn,
    actor: string,
    now: string,
    agentPushes: AgentPush[],
    askKinds: (string | null)[] | null = null,
  ): OpResult {
    const task = this.sql.exec<{ title: string | null; deletedAt: string | null }>(
      "SELECT title, deletedAt FROM tasks WHERE id = ?",
      taskId,
    ).toArray()[0];
    if (!task) return { clientOpId, status: "rejected", reason: "unknown_task" };
    if (task.deletedAt) {
      const rev = this.nextRev();
      this.log(rev, "turn", taskId, "dropped", null, clientOpId, actor, now);
      return { clientOpId, status: "dropped", rev, reason: "deleted" };
    }
    // A reply to a question must still target the latest turn when we
    // commit it. Plain conversation (including a stopped task) stays writable.
    if (turn.role === "user" && turn.inReplyTo != null && turn.inReplyTo > 0 &&
        (turn.chosen != null || turn.answers != null || turn.otherText != null)) {
      const superseded = this.sql.exec(
        `SELECT 1 FROM turns q WHERE q.taskId = ? AND q.seq = ? AND q.role = 'provider'
         AND q.options IS NOT NULL AND q.options != '[]'
         AND EXISTS (SELECT 1 FROM turns newer WHERE newer.taskId = q.taskId AND newer.seq > q.seq)`,
        taskId, turn.inReplyTo,
      ).toArray()[0];
      if (superseded) return { clientOpId, status: "rejected", reason: "stale" };
    }
    const shaped = this.shapeQuestionTurn(taskId, turn);
    if (typeof shaped === "string") return { clientOpId, status: "rejected", reason: "invalid_arguments", rule: shaped };
    const turns = this.ceilingCount("turns", taskId);
    if (turns >= CEILINGS.turnsPerTask) {
      return { clientOpId, status: "rejected", ...this.ceiling("turn_limit_exceeded", CEILINGS.turnsPerTask) };
    }
    this.ceilingCounts.set(`turns:${taskId}`, turns + 1);
    turn = shaped;
    const seq = (this.sql.exec<{ m: number | null }>("SELECT MAX(seq) AS m FROM turns WHERE taskId = ?", taskId).one().m ?? 0) + 1;
    const rev = this.nextRev();
    const values = TURN_COLUMNS.map((c) => {
      const v = turn[c];
      if (v === undefined) return null;
      return (TURN_JSON_COLUMNS as readonly string[]).includes(c) && v !== null ? JSON.stringify(v) : (v as string | number | null);
    });
    const kinds = isAgentActor(actor) && this.agentFamily ? (turn.questions ?? []).map((_, i) => cleanKind(askKinds?.[i])) : [];
    this.sql.exec(
      `INSERT INTO turns (taskId, seq, ${TURN_COLUMNS.join(", ")}, askKinds, rev, updatedAt) VALUES (?, ?, ${TURN_COLUMNS.map(() => "?").join(", ")}, ?, ?, ?)`,
      taskId, seq, ...values, kinds.some(Boolean) ? JSON.stringify(kinds) : null, rev, now,
    );
    this.log(rev, "turn", `${taskId}:${seq}`, "append", null, clientOpId, actor, now);
    if (kinds.some(Boolean)) {
      const family = this.agentFamily;
      this.tally(() => { for (const kind of kinds) if (kind) this.outcomes.question(family, kind, "asked", now); });
    }
    this.tallyAnswer(taskId, turn, actor, now);
    if (isAgentActor(actor)) this.addWrittenIssueRefs(taskId, [turn.note, turn.question], actor, now);
    if (!isAgentActor(actor) && turn.role === "user") {
      // The human spoke: the run budget starts over.
      this.writeConvoServerFields(taskId, { runsSinceUser: 0 }, "budget", actor, now, true);
    } else if (isAgentActor(actor) && turn.role === "provider" && turn.options?.length) {
      // The agent asked: the ball is in the human's court, so the claim ends
      // and we route the notification per the user's setting (#743).
      this.writeConvoServerFields(taskId, { claimedBy: null, claimUntil: null }, "release", actor, now, true);
      this.runLog.recordFinished(taskId, this.agentActorDisplayName(actor), Date.now());
      this.unfadeForReview(taskId, actor, now);
      const snippet = turn.question?.trim() || turn.note?.trim() || "Needs your input";
      this.routeAgentNotification(
        actor,
        "question",
        {
          taskId,
          taskTitle: task.title ?? "",
          turnSeq: seq,
          step: turn.step,
          question: turn.question ?? null,
          note: turn.note ?? null,
          options: turn.options,
          requiresForm: (turn.questions?.length ?? 0) > 1 || turn.questions?.[0]?.multiSelect === true,
        },
        taskId,
        task.title ?? "",
        snippet,
        now,
        agentPushes,
      );
    } else if (isAgentActor(actor) && turn.role === "provider") {
      const text = turn.note?.trim() || turn.question?.trim();
      if (text) {
        const actorName = this.agentActorDisplayName(actor);
        this.routeAgentNotification(
          actor,
          "note",
          {
            kind: "note",
            taskId,
            taskTitle: task.title ?? "",
            note: text,
            actorName,
          },
          taskId,
          task.title ?? "",
          text,
          now,
          agentPushes,
        );
      }
    }
    return { clientOpId, status: "applied", rev, seq };
  }

  /// Checks a turn's `questions` or `answers` (ADR 0071,
  /// docs/AGENT_QUESTIONS_SPEC.md §1) and writes the legacy fields from them.
  /// Returns the turn to store, or a refusal message that names the field.
  private shapeQuestionTurn(taskId: string, turn: Turn): Turn | string {
    const own = turnQuestionIssues(turn);
    if (own.length) return own.map(([path, message]) => `${path}: ${message}`).join("; ");
    if (turn.questions != null) {
      const parsed = zTurnQuestions.safeParse(turn.questions);
      if (!parsed.success) return zodMessage("questions", parsed.error);
      return { ...turn, questions: parsed.data, ...legacyAsk(parsed.data) };
    }
    if (turn.answers != null) {
      const parsed = zTurnAnswers.safeParse(turn.answers);
      if (!parsed.success) return zodMessage("answers", parsed.error);
      const raw = this.sql.exec("SELECT role, question, options, questions FROM turns WHERE taskId = ? AND seq = ?", taskId, turn.inReplyTo ?? 0)
        .toArray()[0] as Record<string, unknown> | undefined;
      const asked = raw ? decodeTurnRow(raw) : null;
      const issue = answersIssue(parsed.data, asked ? askedQuestions(asked) : null);
      if (issue) return issue;
      return { ...turn, answers: parsed.data, ...legacyAnswer(parsed.data) };
    }
    return turn;
  }

  // ---- agent claims (docs/TASK_FACTORY_SPEC.md §5) ----

  /// Writes server-owned convo columns as their own rev, creating the convo
  /// row when the task has none. `onlyIfChanged` skips a write that would
  /// change nothing, so a quiet rule never bumps the rev.
  private writeConvoServerFields(
    taskId: string, fields: Record<string, string | number | null>, op: string,
    actor: string, now: string, onlyIfChanged = false,
  ): number | null {
    const raw = this.sql.exec("SELECT * FROM convos WHERE id = ?", taskId).toArray()[0] as Record<string, unknown> | undefined;
    if (raw?.deletedAt) return null;
    if (onlyIfChanged && Object.entries(fields).every(([k, v]) => (raw?.[k] ?? null) === v)) return null;
    if (onlyIfChanged && !raw) return null;
    const rev = this.nextRev();
    const names = Object.keys(fields);
    if (raw) {
      const sets = names.map((n) => `"${n}" = ?`).concat(["rev = ?", "updatedAt = ?"]).join(", ");
      this.sql.exec(`UPDATE convos SET ${sets} WHERE id = ?`, ...Object.values(fields), rev, now, taskId);
      if ("claimedBy" in fields && fields.claimedBy === null) {
        this.sql.exec("UPDATE convos SET claimedFamily = NULL WHERE id = ?", taskId);
      }
    } else {
      const cols = names.map((n) => `"${n}"`).concat(["id", "rev", "updatedAt"]).join(", ");
      const marks = names.map(() => "?").concat(["?", "?", "?"]).join(", ");
      this.sql.exec(`INSERT INTO convos (${cols}) VALUES (${marks})`, ...Object.values(fields), taskId, rev, now);
    }
    const before: Record<string, unknown> = {};
    for (const n of names) before[n] = raw?.[n] ?? null;
    this.log(rev, "convo", taskId, op, names, null, actor, now, this.diffFor(before, fields));
    return rev;
  }

  /// Takes or renews the claim on a task for `holder`. The DO serializes
  /// calls, so two agents can never both win. Refuses, with the rule that
  /// stopped it, when agents are paused, the human stopped the task, a
  /// question waits for the human, another holder's lease is live, or the
  /// run budget since the last human turn is spent.
  claim(taskId: string, holder: string, ttlMs: number, actor: string, reason: string | null, agent: string | null = null): ClaimResult {
    let claimIndexEvent: AgentIndexIncrement | null = null;
    const result = this.ctx.storage.transactionSync((): ClaimResult => {
      const paused = this.pauseRefusal(isAgentActor(actor) ? agent : null);
      if (paused) return { ok: false, reason: paused };
      if (isAgentActor(actor)) {
        // ADR 0096: taking on a task is the `work` primitive, inside the agent's lists.
        const access = this.accessFor(agent);
        const scoped = this.taskArea(taskId);
        if (scoped.exists && !areaInScope(access, scoped.area)) return { ok: false, reason: "not_found" };
        const { state } = stateFor(access, ["work"]);
        if (state !== "allow") {
          if (agent) this.noteAgentRefusal(agent, "task", taskId, "not_allowed", "work");
          return { ok: false, reason: "not_allowed" };
        }
      }
      const task = this.sql.exec<{ status: string; deletedAt: string | null }>("SELECT status, deletedAt FROM tasks WHERE id = ?", taskId).toArray()[0];
      if (!task || task.deletedAt) return { ok: false, reason: "not_found" };
      if (task.status !== "open") return { ok: false, reason: "closed" };
      const convo = this.sql.exec<{
        endState: string | null; stoppedAt: string | null; claimedBy: string | null;
        claimUntil: string | null; runsSinceUser: number | null;
      }>("SELECT endState, stoppedAt, claimedBy, claimUntil, runsSinceUser FROM convos WHERE id = ? AND deletedAt IS NULL", taskId).toArray()[0];
      if (convo?.stoppedAt) return { ok: false, reason: "stopped" };
      const doing = this.readDoing();
      if (doing && !doing.isStale && doing.taskId === taskId) return { ok: false, reason: "doing" };
      if (convo?.endState && convo.endState !== "open") return { ok: false, reason: "terminal" };
      if (this.awaitsHuman(taskId)) return { ok: false, reason: "your_turn" };
      const nowMs = Date.now();
      const live = !!convo?.claimedBy && !!convo.claimUntil && Date.parse(convo.claimUntil) > nowMs;
      if (live && convo!.claimedBy !== holder) {
        return { ok: false, reason: "held", holder: convo!.claimedBy!, claimUntil: convo!.claimUntil! };
      }
      const renewed = live;
      const runs = (convo?.runsSinceUser ?? 0) + (renewed ? 0 : 1);
      if (!renewed && runs > AGENT_RUN_BUDGET) return { ok: false, reason: "budget" };
      const nowIso = new Date(nowMs).toISOString();
      const claimUntil = new Date(nowMs + Math.min(Math.max(ttlMs, 60_000), CLAIM_TTL_MAX_MS)).toISOString();
      this.reason = reason;
      try {
        this.writeConvoServerFields(taskId, { claimedBy: holder, claimUntil, runsSinceUser: runs }, renewed ? "renew" : "claim", actor, nowIso);
        this.sql.exec("UPDATE convos SET claimedFamily = ? WHERE id = ?", agent, taskId);
        this.setAgentWork(taskId, nowIso);
        if (!renewed) {
          const agentDisplay = (agent && this.connectionName(agent)) || this.agentActorDisplayName(actor) || holder;
          this.runLog.recordClaim(taskId, agentDisplay, nowMs);
          if (this.canCollectAgentIndex()) {
            claimIndexEvent = {
              day: nowIso.slice(0, 10),
              metric: "agent_claimed",
              agentClient: this.resolveAgentIndexClient(agent, actor),
            };
          }
        }
      } finally {
        this.reason = null;
      }
      return { ok: true, holder, claimUntil, renewed, runsSinceUser: runs };
    });
    if (result.ok) {
      this.broadcast(this.meta("rev"));
      if (!result.renewed && claimIndexEvent) this.flushAgentIndex([claimIndexEvent]);
    }
    return result;
  }

  /// Ends `holder`'s claim. A lease that already ran out, or one held by
  /// someone else, is left as it is. Returns whether a claim was cleared.
  release(taskId: string, holder: string, actor: string, reason: string | null): boolean {
    const rev = this.ctx.storage.transactionSync(() => {
      const convo = this.sql.exec<{ claimedBy: string | null }>("SELECT claimedBy FROM convos WHERE id = ? AND deletedAt IS NULL", taskId).toArray()[0];
      if (!convo || convo.claimedBy !== holder) return null;
      this.reason = reason;
      try {
        const releasedRev = this.writeConvoServerFields(taskId, { claimedBy: null, claimUntil: null }, "release", actor, new Date().toISOString());
        if (releasedRev !== null) this.runLog.recordFinished(taskId, this.agentActorDisplayName(actor) || holder, Date.now());
        return releasedRev;
      } finally {
        this.reason = null;
      }
    });
    if (rev !== null) this.broadcast(rev);
    return rev !== null;
  }

  /// The last turn is the agent's question and no human turn followed it.
  private awaitsHuman(taskId: string): boolean {
    const last = this.sql.exec<{ role: string; options: string | null }>(
      "SELECT role, options FROM turns WHERE taskId = ? ORDER BY seq DESC LIMIT 1", taskId,
    ).toArray()[0];
    if (!last || last.role !== "provider" || !last.options) return false;
    const opts = JSON.parse(last.options) as unknown;
    return Array.isArray(opts) && opts.length > 0;
  }

  /// The newest rev: the cursor for an agent that starts listening now.
  /// Reserve an idempotency key for one call (ADR 0050 §4). `hash` is the
  /// call's body. A finished key with the same body replays its result; a
  /// different body is a conflict; a key whose call still runs is
  /// in_progress. One object per account, so two calls never both get "new".
  idempotencyBegin(key: string, hash: string, now = Date.now()): IdempotencyStart {
    const row = this.sql.exec<{ hash: string; result: string | null; at: number }>(
      "SELECT hash, result, at FROM idempotency_keys WHERE key = ?", key,
    ).toArray()[0];
    if (row && row.at >= now - IDEMPOTENCY_TTL_MS) {
      if (row.hash !== hash) return { state: "conflict" };
      if (row.result !== null) return { state: "replay", result: row.result };
      if (row.at >= now - IDEMPOTENCY_PENDING_MS) return { state: "in_progress" };
    }
    this.sql.exec(
      "INSERT INTO idempotency_keys (key, hash, result, at) VALUES (?, ?, NULL, ?) " +
        "ON CONFLICT(key) DO UPDATE SET hash = excluded.hash, result = NULL, at = excluded.at",
      key, hash, now,
    );
    this.sql.exec("DELETE FROM idempotency_keys WHERE at < ?", now - IDEMPOTENCY_TTL_MS);
    this.sql.exec(
      "DELETE FROM idempotency_keys WHERE key IN (SELECT key FROM idempotency_keys ORDER BY at DESC LIMIT -1 OFFSET ?)",
      IDEMPOTENCY_MAX_KEYS,
    );
    return { state: "new" };
  }

  /// Keep the result of the call that holds `key`. Too large a result is
  /// not kept: the key is let go, so a repeat runs again.
  idempotencyFinish(key: string, hash: string, result: string): void {
    if (result.length > IDEMPOTENCY_MAX_RESULT_BYTES) return this.idempotencyAbandon(key, hash);
    this.sql.exec("UPDATE idempotency_keys SET result = ? WHERE key = ? AND hash = ? AND result IS NULL", result, key, hash);
  }

  /// Let go of a key whose call was refused or failed: nothing was kept, so
  /// the same call may run again.
  idempotencyAbandon(key: string, hash: string): void {
    this.sql.exec("DELETE FROM idempotency_keys WHERE key = ? AND hash = ? AND result IS NULL", key, hash);
  }

  head(): number {
    return this.meta("rev");
  }

  /// What changed since `since` that an agent may need to act on, oldest
  /// first, as pointers. `nextSince` is the cursor for the next call.
  agentEvents(since: number, limit: number): { events: AgentEvent[]; nextSince: number } {
    const n = Math.min(Math.max(limit, 1), 500);
    const events: AgentEvent[] = [];
    let cursor = since;
    // The scan reached the end of the log. Only then may the cursor jump to
    // the head: a scan cut short by the page cap must resume where it
    // stopped, or the next call skips every row it did not read.
    let reachedEnd = false;
    // Scan in pages so a long run of agent-only writes cannot starve the feed.
    for (let page = 0; page < 10 && events.length < n; page++) {
      const rows = this.sql.exec<{ rev: number; entity: string; id: string; op: string; diff: string | null; actor: string; at: string }>(
        "SELECT rev, entity, id, op, diff, actor, at FROM changes WHERE rev > ? ORDER BY rev LIMIT 500", cursor,
      ).toArray();
      if (rows.length < 500) reachedEnd = true;
      if (!rows.length) break;
      for (const r of rows) {
        cursor = r.rev;
        if (isAgentActor(r.actor)) continue;
        const diff = r.diff ? (JSON.parse(r.diff) as ChangeDiff) : {};
        const push = (kind: AgentEvent["kind"], taskId: string | null) => events.push({ rev: r.rev, kind, taskId, at: r.at });
        if (r.entity === "turn" && r.op === "append") {
          // The app also writes on-device provider turns; only the human's count.
          const [taskId, seq] = r.id.split(":");
          const turn = this.sql.exec<{ role: string }>("SELECT role FROM turns WHERE taskId = ? AND seq = ?", taskId, Number(seq)).toArray()[0];
          if (turn?.role === "user") push("user_turn", taskId);
        }
        // Null to a value only: a fade that moves or ends is not news.
        else if (r.entity === "task" && diff.fadedAt && !diff.fadedAt[0] && diff.fadedAt[1]) push("faded", r.id);
        else if (r.entity === "convo" && diff.assignee?.[1] === "claude") push("assigned", r.id);
        else if (r.entity === "convo" && diff.stoppedAt) push(diff.stoppedAt[1] ? "stopped" : "resumed", r.id);
        else if (r.entity === "doSession" && (diff.taskId || diff.endedAt)) {
          const row = this.sql.exec<{ taskId: string }>("SELECT taskId FROM do_sessions WHERE id = ?", r.id).toArray()[0];
          if (row) push(diff.endedAt ? "do_ended" : "do_started", row.taskId);
        }
        else if (r.entity === "setting" && r.id === "agentsPaused" && diff.value) push(diff.value[1] === true ? "paused" : "unpaused", null);
        if (events.length >= n) break;
      }
    }
    const full = events.length >= n;
    return { events, nextSince: full || !reachedEnd ? cursor : Math.max(cursor, this.meta("rev")) };
  }

  /// Advance calendar-driven series before the client reads their window.
  /// Existing ids, including tombstones, win over generation.
  reconcileRepeats(at = Date.now()): void {
    // One template per series: its latest row. Every pull runs this, so it
    // seeks series by series (`tasks_repeat_series`) and never reads history.
    const templates = this.sql.exec(`
      WITH RECURSIVE s(series) AS (
        SELECT MIN(${REPEAT_SERIES}) FROM tasks t WHERE ${REPEAT_ROW}
        UNION ALL
        SELECT (SELECT MIN(${REPEAT_SERIES}) FROM tasks t WHERE ${REPEAT_ROW} AND ${REPEAT_SERIES} > s.series)
        FROM s WHERE s.series IS NOT NULL
      )
      SELECT h.* FROM s JOIN tasks h ON h.id = (
        SELECT t.id FROM tasks t LEFT JOIN projects p ON p.id = t.project
        WHERE ${REPEAT_ROW} AND ${REPEAT_SERIES} = s.series AND p.checklistMode IS NULL
        ORDER BY ${REPEAT_SLOT} DESC, t.id DESC LIMIT 1)
      ORDER BY COALESCE(h.recurrenceAnchorDate, h.scheduled) DESC, h.id DESC`).toArray()
      .map((row) => decodeRow(ENTITIES.task, row) as Row);
    const now = new Date(at);
    const iso = now.toISOString();
    const operations: Op[] = [];
    const clocks: RepeatClocks = new Map();
    for (const template of templates) {
      const seriesId = String(template.recurrenceSeriesID ?? template.id);
      if (!advancesBySchedule(template) || template.recurrencePaused === true || template.status === "cancelled") continue;
      const plan = repeatWindow(template, now, clocks);
      const starts = String(template.recurrenceMissedFrom ?? "");
      for (const scheduled of plan.create) {
        const id = occurrenceId(seriesId, scheduled);
        if (scheduled < starts || this.rowOf("task", id)) continue;
        operations.push({
          clientOpId: randomId(), op: "upsert", entity: "task", id,
          fields: repeatOccurrence(template, seriesId, scheduled, iso),
        });
        const templateId = String(template.id);
        this.readChecklistItems(templateId).forEach((item, index) => {
          if (typeof item.id !== "string" || typeof item.title !== "string") return;
          operations.push({
            clientOpId: randomId(), op: "upsert", entity: "checklistItem",
            id: checklistOccurrenceId(id, index, item.id),
            fields: { taskId: id, title: item.title, checked: false, position: item.position ?? null, createdAt: iso },
          });
        });
        for (const ref of this.readTaskRefs(templateId)) {
          if (ref.role !== "about" || typeof ref.key !== "string" || typeof ref.kind !== "string") continue;
          operations.push({
            clientOpId: randomId(), op: "upsert", entity: "taskRef", id: taskRefId(id, ref.key, 0),
            fields: { taskId: id, key: ref.key, kind: ref.kind, role: "about",
              snapshot: ref.snapshot ?? null, position: ref.position ?? null, createdAt: iso },
          });
        }
      }
      if (plan.expireBefore) {
        const stale = this.sql.exec<{ id: string }>(`
          SELECT t.id FROM tasks t LEFT JOIN projects p ON p.id = t.project
          WHERE ${REPEAT_ROW} AND t.status = 'open' AND ${REPEAT_SERIES} = ?
            AND ${REPEAT_SLOT} >= ? AND ${REPEAT_SLOT} < ? AND p.checklistMode IS NULL
          ORDER BY ${REPEAT_SLOT} DESC, t.id DESC`, seriesId, starts, plan.expireBefore).toArray();
        for (const row of stale) {
          operations.push({
            clientOpId: randomId(), op: "upsert", entity: "task", id: row.id,
            fields: { status: "repeatExpired" },
          });
        }
      }
    }
    if (operations.length) this.push(operations, "system:repeat");
  }

  // ---- level offers (ADR 0098, src/store/levelOffers.ts) ----

  /// The connections that can hold an offer: `accessSummary`'s live ones.
  private liveConnections(now: number): { familyId: string; name: string; scope: string; access: string | null; paused: boolean }[] {
    return this.sql.exec<{ familyId: string; name: string; scope: string; access: string | null; pausedAt: number | null }>(
      "SELECT familyId, COALESCE(label, clientName) AS name, scope, access, pausedAt FROM connections WHERE lastUsed > ? OR clientId = ?", now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT,
    ).toArray().map((r) => ({ familyId: r.familyId, name: r.name, scope: r.scope, access: r.access, paused: r.pausedAt !== null }));
  }

  /// Brings the offers up to date, in a savepoint of its own: an offer never
  /// costs the person a write. True when the apps have something new to pull;
  /// the rev moves then, so their nudge does not look old. No `changes` row:
  /// an agent reads that log.
  private refreshOffers(recount = false): boolean {
    this.offersDirty = false;
    try {
      return this.ctx.storage.transactionSync(() => {
        const now = Date.now();
        const changed = this.offers.refresh(this.liveConnections(now), this.readSetting("agentsPaused") === true, now, recount);
        if (changed) this.nextRev();
        return changed;
      });
    } catch {
      logEvent("agent_level_offers_failed", { error: "unexpected" });
      return false;
    }
  }

  private refreshOffersNow(): void {
    if (this.refreshOffers()) this.broadcast(this.meta("rev"));
  }

  /// The person's answer to a level offer. Only an app session reaches this
  /// (routes.ts /v1/access/*). Allow moves the agent one level, and only while
  /// the offer still holds: same level, live connection, agents not paused,
  /// and a record that still meets the bar.
  answerLevelOffer(familyId: string, offerId: string, answer: OfferAnswer): { status: "ok"; level: string } | { status: "not_found" | "expired" | "paused" } {
    const now = Date.now();
    const out = this.ctx.storage.transactionSync((): { status: "ok"; level: string } | { status: "not_found" | "expired" | "paused" } => {
      const connection = this.liveConnections(now).find((c) => c.familyId === familyId);
      if (!connection) return { status: "not_found" };
      const r = this.offers.answer(connection, offerId, answer, this.readSetting("agentsPaused") === true, now);
      if (r.status === "expired" || r.status === "paused") return { status: r.status };
      if (r.status === "allowed") this.writeConnectionAccess(familyId, { level: r.to });
      return { status: "ok", level: this.connectionAccess(familyId)!.level };
    });
    this.refreshOffersNow();
    return out;
  }

  // ---- pull ----

  /// `includeSettings`: the client syncs the `setting` entity. Clients built
  /// before it existed decode pulled entities strictly and would fail on it,
  /// so they get no setting rows (their cursor still moves past them).
  /// The other flags do the same for entities that came later.
  /// `includeStatDays`: the page carries `statDays`, every `stat_days` row,
  /// when they changed after `since` (or `since` is 0). The client replaces
  /// its own copy with it. Clients never push these rows.
  /// `includeLevelOffers`: every page carries `levelOffers`, often empty. It
  /// is no synced entity, so a client that predates it never sees one.
  /// `includeAgentRuns`: every page carries `agentRuns`, the newest 20 runs per
  /// live task (docs/TASK_FACTORY_SPEC.md §9, #1914).
  pull(
    since: number, limit: number, includeSettings = false, includeChecklists = false, includeTags = false,
    includeRefs = false, includeDoSessions = false, supportsRepeatWindows = true, includeStatDays = false,
    includeLevelOffers = false, includeAgentRuns = false,
  ): PullResult {
    this.reconcileRepeats();
    const n = Math.min(Math.max(limit, 1), MAX_PULL);
    if (since > 0 && since < this.meta("purgedThrough")) {
      return { resetRequired: true, changes: [], nextSince: 0, hasMore: true };
    }
    // Each table is already ordered by rev, so merging their first n rows and
    // keeping the global first n is exact.
    const merged: Array<{ rev: number; entity: EntityName | "turn"; row: Record<string, unknown> }> = [];
    for (const name of ENTITY_NAMES) {
      if (name === "setting" && !includeSettings) continue;
      if (name === "checklistItem" && !includeChecklists) continue;
      if (name === "tag" && !includeTags) continue;
      if (name === "taskRef" && !includeRefs) continue;
      if (name === "doSession" && !includeDoSessions) continue;
      const spec: EntitySpec = ENTITIES[name];
      for (const raw of this.sql.exec(`SELECT * FROM ${spec.table} WHERE rev > ? ORDER BY rev LIMIT ?`, since, n)) {
        merged.push({ rev: raw.rev as number, entity: name, row: decodeRow(spec, raw) });
      }
    }
    for (const raw of this.sql.exec(`SELECT * FROM turns WHERE rev > ? ORDER BY rev LIMIT ?`, since, n)) {
      merged.push({ rev: raw.rev as number, entity: "turn", row: decodeTurnRow(raw) });
    }
    merged.sort((a, b) => a.rev - b.rev);
    const page = merged.slice(0, n);
    const head = this.meta("rev");
    const nextSince = page.length ? page[page.length - 1].rev : Math.max(since, head);
    // Send only current requests. A receipt, answer, stop or closure between
    // the push and this pull prevents an obsolete alert.
    const alerts = since > 0 && nextSince > since ? this.sql.exec<{ id: string; title: string; kind: string }>(`
      SELECT a.taskId AS id, COALESCE(t.title, '') AS title, a.kind AS kind
      FROM review_alerts a
      LEFT JOIN tasks t ON t.id = a.taskId
      LEFT JOIN convos c ON c.id = a.taskId
      LEFT JOIN turns q ON q.taskId = a.taskId AND q.seq = (SELECT MAX(seq) FROM turns WHERE taskId = a.taskId)
      WHERE a.rev > ? AND a.rev <= ? AND a.at >= ?
        AND (a.kind = 'digest' OR (t.deletedAt IS NULL AND t.status = 'open' AND c.deletedAt IS NULL
          AND ((a.kind = 'review' AND c.endState = 'needs_verify') OR
            (a.kind IN ('question', 'note') AND c.stoppedAt IS NULL AND q.role = 'provider'
             AND q.seq > COALESCE(c.convoSeenSeq, 0) AND q.rev <= a.rev))))
      ORDER BY a.rev DESC LIMIT 10`, since, nextSince, Date.now() - 86400000).toArray() : [];
    return {
      ...(alerts.length ? { alerts } : {}),
      changes: page.map(({ entity, row }) => ({
        entity,
        // Older builds fall back to open for unknown status values.
        row: !supportsRepeatWindows && entity === "task" && row.status === "repeatExpired"
          ? { ...row, status: "cancelled" }
          : row,
      })),
      nextSince,
      hasMore: merged.length > n,
      ...(includeStatDays && (since === 0 || this.stats.rev() > since) ? { statDays: this.stats.rows() } : {}),
      ...(includeLevelOffers ? { levelOffers: this.offers.list() } : {}),
      ...(includeAgentRuns ? (() => {
        const nowMs = Date.now();
        this.runLog.expireUnclaimed(nowMs, this.agentRunClaimTimeoutMs, this.readSetting("agentsPaused") === true);
        return { agentRuns: this.runLog.list(nowMs) };
      })() : {}),
    };
  }

  // ---- reads for the MCP preview (src/shadow/) ----
  //
  // SQL queries that return decoded rows (the same shape a pull carries), so
  // a tool call never pulls the whole store. Live rows only: tombstones are
  // never returned. Formatting into tool output happens in the Worker.

  /// Open tasks (every one: the view filters need the whole open set), or
  /// done tasks newest first, capped. Headings are never tasks and are left
  /// out. `total` counts every matching row, not only the returned ones.
  readTasks(status: "open" | "done" | "dropped", limit: number): { rows: Row[]; total: number } {
    const spec: EntitySpec = ENTITIES.task;
    // "dropped" is the let-go tasks: cancelled with a `dropReason`.
    const where = "deletedAt IS NULL AND status = ? AND (kind IS NULL OR kind != 'heading')"
      + (status === "dropped" ? " AND dropReason IS NOT NULL" : "");
    const stored = status === "dropped" ? "cancelled" : status;
    const total = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE ${where}`, stored).one().n;
    const order = status !== "open"
      ? "ORDER BY completedAt IS NULL, completedAt DESC, rev DESC LIMIT ?"
      : "ORDER BY scheduled IS NULL, scheduled, position IS NULL, position, rev";
    const args: unknown[] = status !== "open" ? [stored, Math.min(Math.max(limit, 1), 500)] : [stored];
    const rows = this.sql.exec(`SELECT * FROM tasks WHERE ${where} ${order}`, ...args).toArray().map((r) => decodeRow(spec, r) as Row);
    return { rows, total };
  }

  /// Open non-heading tasks awaiting human review (`convos.endState = 'needs_verify'`),
  /// newest hand-off first. Mirrors `TaskConvo.needsHumanReview` in SeptenaCore.
  readReviewTasks(limit: number): { rows: Row[]; notes: Record<string, string | null>; ats: Record<string, string | null>; total: number } {
    const spec: EntitySpec = ENTITIES.task;
    const n = Math.min(Math.max(limit, 1), 500);
    const where =
      "t.deletedAt IS NULL AND t.status = 'open' AND (t.kind IS NULL OR t.kind != 'heading') " +
      "AND c.deletedAt IS NULL AND c.endState = 'needs_verify'";
    const total = this.sql.exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM tasks t JOIN convos c ON c.id = t.id WHERE ${where}`,
    ).one().n;
    const raw = this.sql.exec(
      `SELECT t.*, c.endStateNote AS _reviewNote, c.endStateAt AS _reviewAt FROM tasks t JOIN convos c ON c.id = t.id WHERE ${where} ORDER BY c.updatedAt DESC, c.rev DESC LIMIT ?`,
      n,
    ).toArray();
    const ats: Record<string, string | null> = {};
    const notes: Record<string, string | null> = {};
    const rows: Row[] = raw.map((r) => {
      const id = r.id as string;
      notes[id] = (r._reviewNote as string | null | undefined) ?? null;
      ats[id] = (r._reviewAt as string | null | undefined) ?? null;
      return decodeRow(spec, r) as Row;
    });
    return { rows, notes, ats, total };
  }

  // One snapshot for the Review count and rows. Rank questions first even
  // when a task also has a handoff, then failed starts (#1914). Limit only
  // after deduplication.
  readDecisions(limit: number) {
    const nowMs = Date.now();
    this.runLog.expireUnclaimed(nowMs, this.agentRunClaimTimeoutMs, this.readSetting("agentsPaused") === true);
    const cap = Math.max(1, Math.min(500, limit));
    const rows = this.sql.exec(`
      SELECT t.*, c.endStateAt AS _at, c.endStateNote AS _note,
        q.seq AS _seq, q.question AS _question, q.note AS _fallback,
        q.options AS _options, q.questions AS _questions
      FROM tasks t
      LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL
      LEFT JOIN turns q ON q.taskId = t.id AND c.stoppedAt IS NULL
        AND q.seq = (SELECT MAX(seq) FROM turns WHERE taskId = t.id)
        AND q.role = 'provider' AND q.options IS NOT NULL AND q.options != '[]'
      WHERE t.deletedAt IS NULL AND t.status = 'open' AND (t.kind IS NULL OR t.kind != 'heading')
        AND (q.seq IS NOT NULL OR c.endState = 'needs_verify')
      ORDER BY q.seq IS NULL, q.rev DESC, c.endStateAt DESC, t.id
    `).toArray();
    const seen = new Set<string>();
    const items: Array<{ task: Row; detail: Record<string, unknown> }> = [];
    for (const r of rows) {
      const task = decodeRow(ENTITIES.task, r) as Row;
      seen.add(String(task.id));
      items.push({
        task,
        detail: r._seq != null ? {
          turnSeq: Number(r._seq),
          question: String(r._question ?? r._fallback ?? ""),
          options: JSON.parse(String(r._options)) as string[],
          questions: r._questions ? JSON.parse(String(r._questions)) as unknown[] : undefined,
        } : {
          reviewAt: typeof r._at === "string" ? r._at : undefined,
          reviewNote: typeof r._note === "string" ? r._note : undefined,
        },
      });
    }
    const failedStarts = this.runLog.activeFailedStarts(nowMs);
    for (const [taskId, run] of failedStarts) {
      if (seen.has(taskId)) continue;
      const rawTask = this.sql.exec("SELECT * FROM tasks WHERE id = ? AND deletedAt IS NULL AND status = 'open'", taskId).toArray()[0];
      if (!rawTask) continue;
      seen.add(taskId);
      items.push({
        task: decodeRow(ENTITIES.task, rawTask) as Row,
        detail: {
          failedRun: {
            id: run.id,
            reason: run.reason,
            httpStatus: run.httpStatus,
            startedAt: run.startedAt,
            endedAt: run.endedAt,
            agentName: run.agentName,
          },
        },
      });
    }
    return {
      total: items.length,
      items: items.slice(0, cap),
    };
  }

  /// Open non-heading tasks whose work goes on elsewhere (`endState = decomposed`,
  /// Review ▸ Tracked, ADR 0066), newest first.
  readTrackedTasks(limit: number): { rows: Row[]; notes: Record<string, string | null>; ats: Record<string, string | null>; total: number } {
    const spec: EntitySpec = ENTITIES.task;
    const n = Math.min(Math.max(limit, 1), 500);
    const where =
      "t.deletedAt IS NULL AND t.status = 'open' AND (t.kind IS NULL OR t.kind != 'heading') " +
      "AND c.deletedAt IS NULL AND c.endState = 'decomposed'";
    const total = this.sql.exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM tasks t JOIN convos c ON c.id = t.id WHERE ${where}`,
    ).one().n;
    const raw = this.sql.exec(
      `SELECT t.*, c.endStateNote AS _reviewNote, c.endStateAt AS _reviewAt FROM tasks t JOIN convos c ON c.id = t.id WHERE ${where} ORDER BY c.updatedAt DESC, c.rev DESC LIMIT ?`,
      n,
    ).toArray();
    const ats: Record<string, string | null> = {};
    const notes: Record<string, string | null> = {};
    const rows: Row[] = raw.map((r) => {
      const id = r.id as string;
      notes[id] = (r._reviewNote as string | null | undefined) ?? null;
      ats[id] = (r._reviewAt as string | null | undefined) ?? null;
      return decodeRow(spec, r) as Row;
    });
    return { rows, notes, ats, total };
  }

  /// Open non-heading tasks whose last turn is an agent's question with
  /// options (`awaitsHuman`), newest question first. A stopped task is not in
  /// it: the user already said no.
  readOpenQuestions(limit: number): { rows: Row[]; turns: Record<string, Row>; total: number } {
    const n = Math.min(Math.max(limit, 1), 100);
    const raw = this.sql.exec(`
      SELECT t.id AS id FROM tasks t
      JOIN turns q ON q.taskId = t.id AND q.seq = (SELECT MAX(seq) FROM turns WHERE taskId = t.id)
      LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL
      WHERE t.deletedAt IS NULL AND t.status = 'open' AND (t.kind IS NULL OR t.kind != 'heading')
        AND c.stoppedAt IS NULL
        AND q.role = 'provider' AND q.options IS NOT NULL AND q.options != '[]'
      ORDER BY q.rev DESC`).toArray();
    const rows: Row[] = [];
    const turns: Record<string, Row> = {};
    for (const { id } of raw.slice(0, n) as { id: string }[]) {
      const read = this.readTask(id);
      const last = read?.turns[read.turns.length - 1];
      if (!read || !last) continue;
      rows.push(read.task);
      turns[id] = last;
    }
    return { rows, turns, total: raw.length };
  }

  /// One live task with its conversation row and turns (oldest first).
  readTask(id: string): { task: Row; convo: Row | null; turns: Row[] } | null {
    const raw = this.sql.exec("SELECT * FROM tasks WHERE id = ? AND deletedAt IS NULL", id).toArray()[0];
    if (!raw) return null;
    const convoRaw = this.sql.exec("SELECT * FROM convos WHERE id = ? AND deletedAt IS NULL", id).toArray()[0];
    const turns = this.sql.exec("SELECT * FROM turns WHERE taskId = ? ORDER BY seq", id).toArray().map((r) => decodeTurnRow(r) as Row);
    return {
      task: decodeRow(ENTITIES.task, raw) as Row,
      convo: convoRaw ? (decodeRow(ENTITIES.convo, convoRaw) as Row) : null,
      turns,
    };
  }

  readChecklistItems(taskId: string): Row[] {
    return this.sql.exec(
      "SELECT * FROM checklist_items WHERE taskId = ? AND deletedAt IS NULL ORDER BY position IS NULL, position, createdAt, id",
      taskId,
    ).toArray().map((r) => decodeRow(ENTITIES.checklistItem, r) as Row);
  }

  readChecklistItem(id: string): Row | null {
    const raw = this.sql.exec(
      "SELECT * FROM checklist_items WHERE id = ? AND deletedAt IS NULL",
      id,
    ).toArray()[0];
    return raw ? (decodeRow(ENTITIES.checklistItem, raw) as Row) : null;
  }

  readChecklistCounts(): Record<string, { total: number; done: number }> {
    const rows = this.sql.exec<{ taskId: string; total: number; done: number }>(
      "SELECT taskId, COUNT(*) AS total, SUM(CASE WHEN checked = 1 THEN 1 ELSE 0 END) AS done FROM checklist_items WHERE deletedAt IS NULL GROUP BY taskId",
    ).toArray();
    const out: Record<string, { total: number; done: number }> = {};
    for (const r of rows) out[r.taskId] = { total: r.total, done: r.done ?? 0 };
    return out;
  }

  readTags(): Row[] {
    // 0 is the Apple/cross-platform "unset" sentinel (`TaskStructureOrder`): sink 0 and NULL to bottom.
    return this.sql.exec(
      "SELECT * FROM tags WHERE deletedAt IS NULL ORDER BY (position IS NULL OR position = 0), NULLIF(position, 0), lower(name), id",
    ).toArray().map((r) => decodeRow(ENTITIES.tag, r) as Row);
  }

  readTagByName(name: string): Row | null {
    const raw = this.sql.exec(
      "SELECT * FROM tags WHERE lower(name) = lower(?) AND deletedAt IS NULL",
      name.trim(),
    ).toArray()[0];
    return raw ? (decodeRow(ENTITIES.tag, raw) as Row) : null;
  }

  readAreas(limit: number): Row[] {
    return this.sql.exec(
      "SELECT * FROM areas WHERE deletedAt IS NULL ORDER BY (position IS NULL OR position = 0), NULLIF(position, 0), lower(title), id LIMIT ?",
      Math.min(Math.max(limit, 1), 500),
    ).toArray().map((r) => decodeRow(ENTITIES.area, r) as Row);
  }

  /// True while the account's first run has not finished and it holds no
  /// project: the open beta (ADR 0078) seeds its project only then, so an
  /// account that already got the starter project never gets a second one.
  betaFresh(): boolean {
    return this.readSetting("onboardedAt") == null && this.sql.exec("SELECT 1 FROM projects WHERE deletedAt IS NULL LIMIT 1").toArray().length === 0;
  }

  /// True while the account's first run has not finished: the open beta
  /// enrolls only then (ADR 0079, an app with the Beta page).
  firstRunOpen(): boolean {
    return this.readSetting("onboardedAt") == null;
  }

  /// True when the project exists and is not deleted (the beta top-up).
  projectLive(id: string): boolean {
    return this.sql.exec("SELECT 1 FROM projects WHERE id = ? AND deletedAt IS NULL", id).toArray().length > 0;
  }

  readProjects(status: "active" | "done" | "cancelled" | "all", limit: number): Row[] {
    const n = Math.min(Math.max(limit, 1), 500);
    const order = "ORDER BY (position IS NULL OR position = 0), NULLIF(position, 0), lower(title), id LIMIT ?";
    const rows = status === "all"
      ? this.sql.exec(`SELECT * FROM projects WHERE deletedAt IS NULL ${order}`, n)
      : this.sql.exec(`SELECT * FROM projects WHERE deletedAt IS NULL AND status = ? ${order}`, status, n);
    return rows.toArray().map((r) => decodeRow(ENTITIES.project, r) as Row);
  }

  /// Open tasks that have a conversation, with what the pending-reasoning
  /// rule needs: the convo fields and the confidence of the last provider
  /// turn. The rule itself runs in the Worker (tools/taskShared.ts).
  readConvoCandidates(): ConvoCandidate[] {
    return this.sql.exec<ConvoCandidate>(`
      SELECT t.id AS id, t.title AS title, c.confirmedIntent AS confirmedIntent,
             c.assignee AS assignee, c.endState AS endState,
             c.stoppedAt AS stoppedAt, c.claimedBy AS claimedBy, c.claimUntil AS claimUntil,
             (SELECT confidence FROM turns WHERE taskId = t.id AND role = 'provider' ORDER BY seq DESC LIMIT 1)
               AS lastProviderConfidence,
             (SELECT CASE WHEN role = 'provider' AND options IS NOT NULL AND options != '[]' THEN 1 ELSE 0 END
                FROM turns WHERE taskId = t.id ORDER BY seq DESC LIMIT 1) AS awaitsHuman
      FROM tasks t LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL
      WHERE t.deletedAt IS NULL AND t.status = 'open'
        AND (c.id IS NOT NULL OR EXISTS (SELECT 1 FROM turns WHERE taskId = t.id))
      ORDER BY t.rev
    `).toArray();
  }

  /// Per task, what its list row says about references and its conversation:
  /// the reference count, the newest `issue` reference and the end state.
  /// Rows that would say nothing are left out.
  readTaskLinks(): TaskLinkRow[] {
    const out = new Map<string, TaskLinkRow>();
    const row = (id: string): TaskLinkRow => {
      let r = out.get(id);
      if (!r) out.set(id, r = { id, endState: null, refCount: 0, issue: null });
      return r;
    };
    for (const c of this.sql.exec<{ id: string; endState: string }>(
      "SELECT id, endState FROM convos WHERE deletedAt IS NULL AND endState IS NOT NULL AND endState != 'open'",
    )) row(c.id).endState = c.endState;
    for (const c of this.sql.exec<{ taskId: string; n: number }>(
      "SELECT taskId, COUNT(*) AS n FROM task_refs WHERE deletedAt IS NULL GROUP BY taskId",
    )) row(c.taskId).refCount = c.n;
    // rowid is the insert order. A later row replaces an earlier one.
    for (const r of this.sql.exec<{ taskId: string; key: string; snapshot: string | null }>(
      "SELECT taskId, key, snapshot FROM task_refs WHERE deletedAt IS NULL AND kind = 'issue' ORDER BY rowid",
    )) row(r.taskId).issue = { key: r.key, snapshot: r.snapshot ? (JSON.parse(r.snapshot) as RefSnapshot) : null };
    return [...out.values()];
  }

  /// A task's references, in order.
  readTaskRefs(taskId: string): Row[] {
    return this.sql.exec(
      "SELECT * FROM task_refs WHERE taskId = ? AND deletedAt IS NULL ORDER BY position IS NULL, position, rowid", taskId,
    ).toArray().map((r) => decodeRow(ENTITIES.taskRef, r) as Row);
  }

  readAttachments(taskId: string): Row[] {
    return this.sql.exec(
      "SELECT * FROM attachments WHERE taskId = ? AND deletedAt IS NULL ORDER BY position IS NULL, position, createdAt, id", taskId,
    ).toArray().map((r) => decodeRow(ENTITIES.attachment, r) as Row);
  }

  /// Whether the id was ever used, also by a file that is now deleted.
  hasAttachment(id: string): boolean {
    return this.sql.exec("SELECT 1 FROM attachments WHERE id = ?", id).toArray().length > 0;
  }

  /// The tasks that point at a key, active first, then the newest write
  /// first. `key` is in normal form.
  findByRef(key: string, limit: number): { tasks: RefHit[]; total: number } {
    const from = `FROM task_refs r JOIN tasks t ON t.id = r.taskId
      WHERE r.key = ? AND r.deletedAt IS NULL AND t.deletedAt IS NULL AND (t.kind IS NULL OR t.kind != 'heading')`;
    const total = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, key).one().n;
    const tasks = this.sql.exec<Record<string, string | null>>(
      `SELECT t.id, t.title, t.status, t.area, t.project, t.fadedAt, r.role ${from}
       ORDER BY (t.status = 'open' AND t.fadedAt IS NULL) DESC, t.rev DESC LIMIT ?`,
      key, Math.min(Math.max(limit, 1), 200),
    ).toArray().map((r) => ({
      id: r.id as string, title: r.title ?? "", status: r.status ?? "open", area: r.area, project: r.project,
      faded: r.fadedAt !== null, role: r.role ?? "about",
    }));
    return { tasks, total };
  }

  /// The tasks made from parts of a source item (`item:<key>#<part>`,
  /// TASK_REFERENCES_SPEC §3.1), with the part of each, and the parts of
  /// proposals the user turned down. `key` is in normal form.
  findItemsOf(key: string, limit: number): { tasks: (RefHit & { part: string })[]; dismissedParts: string[] } {
    const prefix = `item:${key}#`;
    const tasks = this.sql.exec<Record<string, string | null>>(
      `SELECT t.id, t.title, t.status, t.area, t.project, t.fadedAt, r.role, r.key
       FROM task_refs r JOIN tasks t ON t.id = r.taskId
       WHERE substr(r.key, 1, length(?)) = ? AND r.deletedAt IS NULL AND t.deletedAt IS NULL
         AND (t.kind IS NULL OR t.kind != 'heading')
       ORDER BY (t.status = 'open' AND t.fadedAt IS NULL) DESC, t.rev DESC LIMIT ?`,
      prefix, prefix, Math.min(Math.max(limit, 1), 200),
    ).toArray().map((r) => ({
      id: r.id as string, title: r.title ?? "", status: r.status ?? "open", area: r.area, project: r.project,
      faded: r.fadedAt !== null, role: r.role ?? "about", part: (r.key as string).slice(prefix.length),
    }));
    const dismissedParts = this.sql.exec<{ key: string }>(
      "SELECT key FROM dismissed_refs WHERE substr(key, 1, length(?)) = ? ORDER BY at DESC LIMIT 200", prefix, prefix,
    ).toArray().map((r) => r.key.slice(prefix.length));
    return { tasks, dismissedParts };
  }

  // ---- capture (§6.2) ----

  /// Creates a task made from items outside Septena, unless an active task is
  /// made from one of them: then nothing is created and that task is the
  /// answer. An agent's suggestion from an item that the user turned down is
  /// not created either. When only closed tasks have a key, the new task gets a
  /// `follow_up` reference to the closed one. There is no await between the
  /// lookup and the insert, so two captures of one item can never both create.
  captureTask(ops: Op[], actor: string, capture: Capture, agent: string | null = null, askKind: string | null = null): CaptureOutcome {
    const hit = this.captureHit(capture.fromKeys);
    if (hit?.active && !capture.allowDuplicate) {
      this.stampSeen(hit, actor, agent);
      return { existing: hit };
    }
    if (capture.suggestion && !capture.allowDuplicate) {
      const dismissed = this.dismissedKeys(capture.fromKeys);
      if (dismissed.length > 0) return { existing: null, dismissed };
    }
    let followUpAt = -1;
    if (hit && !hit.active) {
      const key = `task:${hit.id}`;
      const refOps = ops.filter((op) => op.op === "upsert" && op.entity === "taskRef");
      if (!refOps.some((op) => op.op === "upsert" && op.fields.key === key)) {
        followUpAt = ops.length;
        ops = [...ops, {
          clientOpId: `${ops[0].clientOpId}-follow`, op: "upsert", entity: "taskRef", id: taskRefId(capture.taskId, key, 0),
          fields: { taskId: capture.taskId, key, role: "follow_up", position: (refOps.length + 1) * 1024, createdAt: new Date().toISOString() },
        }];
      }
    }
    const source = capture.suggestion ? cleanSource(capture.proposalSource) : null;
    this.proposing = source ? { taskId: capture.taskId, source } : null;
    let results: OpResult[];
    try {
      results = this.push(ops, actor, null, agent, askKind).result.results;
    } finally {
      this.proposing = null;
    }
    if (hit && this.liveTask(capture.taskId)) this.stampSeen(hit, actor, agent);
    return {
      existing: null, dismissed: null, results,
      followUp: hit && results[followUpAt]?.status === "applied" ? { id: hit.id, title: hit.title } : null,
    };
  }

  /// The task made from one of these keys: an active one first, then the most
  /// recently touched. A deleted task is not a hit. Only a `from` reference
  /// counts, so a task that is about the item never blocks one made from it.
  private captureHit(keys: string[]): CaptureHit | null {
    if (keys.length === 0) return null;
    const from = `FROM task_refs r JOIN tasks t ON t.id = r.taskId
      WHERE r.key IN (${keys.map(() => "?").join(", ")}) AND r.role = 'from' AND r.deletedAt IS NULL
        AND t.deletedAt IS NULL AND (t.kind IS NULL OR t.kind != 'heading')`;
    const row = this.sql.exec<Record<string, string | null>>(
      `SELECT t.id, t.title, t.status, t.area, t.project, t.fadedAt ${from}
       ORDER BY (t.status = 'open' AND t.fadedAt IS NULL) DESC, COALESCE(t.touchedAt, t.createdAt) DESC, t.rev DESC LIMIT 1`,
      ...keys,
    ).toArray()[0];
    if (!row) return null;
    const matched = this.sql.exec<{ key: string }>(`SELECT r.key ${from} AND t.id = ?`, ...keys, row.id).toArray();
    return {
      id: row.id as string, title: row.title ?? "", status: row.status ?? "open", area: row.area, project: row.project,
      active: row.status === "open" && row.fadedAt === null, keys: matched.map((m) => m.key),
    };
  }

  /// True when a person removes an agent proposal they never accepted.
  private isTurnDown(row: Record<string, unknown>, actor: string): boolean {
    return !isAgentActor(actor) && row.source === "mcp" && !row.acknowledgedAt && row.status === "open";
  }

  /// Remembers the items a turned-down proposal was made from: the key and
  /// the time, nothing else.
  private rememberTurnDown(taskId: string, now: string): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO dismissed_refs (key, at)
       SELECT key, ? FROM task_refs WHERE taskId = ? AND role = 'from' AND deletedAt IS NULL`,
      now, taskId,
    );
  }

  /// The user took the task back, so its items may be proposed again.
  private forgetTurnDown(taskId: string): void {
    this.tally(() => this.outcomes.unanswer(taskId, "dismissed", new Date().toISOString()));
    this.sql.exec(
      "DELETE FROM dismissed_refs WHERE key IN (SELECT key FROM task_refs WHERE taskId = ? AND deletedAt IS NULL)", taskId,
    );
  }

  /// The keys of a capture that the user turned down. A thread key counts
  /// only alone: a new message in a thread is a new item.
  private dismissedKeys(keys: string[]): string[] {
    const items = keys.filter((k) => !k.startsWith("thread:"));
    return (items.length > 0 ? items : keys).filter((key) => this.isDismissed(key));
  }

  /// The user turned down a proposal made from this item. `key` is in normal form.
  isDismissed(key: string): boolean {
    return this.sql.exec("SELECT 1 FROM dismissed_refs WHERE key = ?", key).toArray().length > 0;
  }

  /// Stamps the references a capture met, with a "captured again" entry in
  /// the task's history. Not for an agent on a stopped task or while agents
  /// are paused (ADR 0008).
  private stampSeen(hit: CaptureHit, actor: string, agent: string | null = null): void {
    if (isAgentActor(actor) && (this.pauseRefusal(agent) !== null || this.convoStopped(hit.id))) return;
    const now = new Date().toISOString();
    this.ctx.storage.transactionSync(() => {
      for (const key of hit.keys) {
        const ref = this.sql.exec<{ id: string; lastSeenAt: string | null }>(
          "SELECT id, lastSeenAt FROM task_refs WHERE taskId = ? AND key = ? AND deletedAt IS NULL", hit.id, key,
        ).one();
        const rev = this.nextRev();
        this.sql.exec("UPDATE task_refs SET lastSeenAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, ref.id);
        this.log(rev, "task", hit.id, "capture", ["lastSeenAt"], null, actor, now, { lastSeenAt: [ref.lastSeenAt, now] });
      }
    });
    this.broadcast(this.meta("rev"));
  }

  /// The lowest order key across live tasks, or null when there is none:
  /// the app's `TaskOrder.extremeKey(highest: false)`. A row's key is its
  /// `position` once it has one (0 is the app's "never dragged" value),
  /// else its `createdAt` in seconds since 2001-01-01 (the app's
  /// `timeIntervalSinceReferenceDate`). The MCP connector subtracts the app's
  /// gap from it to put a row at the top of its list.
  readOrderTop(): number | null {
    return this.sql.exec<{ m: number | null }>(`
      SELECT MIN(k) AS m FROM (
        SELECT CASE
          WHEN position IS NOT NULL AND position != 0 THEN position
          WHEN createdAt IS NOT NULL THEN (julianday(createdAt) - 2440587.5) * 86400.0 - 978307200
        END AS k
        FROM tasks WHERE deletedAt IS NULL
      )
    `).one().m;
  }

  /// One synced setting's value (columns.ts `SETTING_VALUES`), or null when
  /// it was never set.
  /// One container's notes and their revision, or null when it is missing.
  readNote(container: NoteContainer, id: string): { notes: string | null; noteRev: number } | null {
    const field = NOTE_FIELD[container];
    const row = this.sql.exec<{ body: string | null; noteRev: number | null }>(
      `SELECT "${field}" AS body, noteRev FROM ${ENTITIES[container].table} WHERE id = ? AND deletedAt IS NULL`, id,
    ).toArray()[0];
    return row ? { notes: row.body, noteRev: row.noteRev ?? 0 } : null;
  }

  /// One project or area row, decoded, or null when missing or deleted.
  readContainer(container: NoteContainer, id: string): Row | null {
    const spec = ENTITIES[container];
    const raw = this.sql.exec(`SELECT * FROM ${spec.table} WHERE id = ? AND deletedAt IS NULL`, id).toArray()[0];
    return raw ? (decodeRow(spec, raw as Record<string, unknown>) as Row) : null;
  }

  /// A project's live headings (section dividers), in list order.
  readHeadings(projectId: string): Row[] {
    const raws = this.sql.exec(
      "SELECT * FROM tasks WHERE project = ? AND deletedAt IS NULL AND kind = 'heading' ORDER BY position, id", projectId,
    ).toArray();
    return raws.map((r) => decodeRow(ENTITIES.task, r as Record<string, unknown>) as Row);
  }

  /// Open tasks filed directly in a project or an area (headings excluded),
  /// in list order.
  readContainerTasks(container: NoteContainer, id: string, limit: number): Row[] {
    const raws = this.sql.exec(
      `SELECT * FROM tasks WHERE "${container}" = ? AND deletedAt IS NULL AND status = 'open' AND COALESCE(kind, '') != 'heading' ORDER BY position LIMIT ?`,
      id, limit,
    ).toArray();
    return raws.map((r) => decodeRow(ENTITIES.task, r as Record<string, unknown>) as Row);
  }

  /// A note's revisions, newest first. Paged by rev: pass the smallest rev
  /// seen as `before`. Bodies only when asked for (they can be long).
  noteRevisions(container: NoteContainer, id: string, before: number | null, limit: number, includeBody: boolean): NoteRevision[] {
    const rows = this.sql.exec<{ rev: number; body: string | null; actor: string; at: string; reason: string | null }>(
      `SELECT rev, body, actor, at, reason FROM note_revisions WHERE container = ? AND id = ?${before !== null ? " AND rev < ?" : ""} ORDER BY rev DESC LIMIT ?`,
      ...(before !== null ? [container, id, before, limit] : [container, id, limit]),
    ).toArray();
    return rows.map((r) => ({
      rev: r.rev, actor: r.actor, at: r.at, reason: r.reason, ...(includeBody ? { body: r.body } : {}),
    }));
  }

  readSetting(key: string): Json {
    const raw = this.sql.exec("SELECT * FROM settings WHERE id = ? AND deletedAt IS NULL", key).toArray()[0];
    if (!raw) return null;
    return (decodeRow(ENTITIES.setting, raw).value ?? null) as Json;
  }

  // ---- pairing rate limit (src/shadow/oauth.ts) ----
  //
  // Wrong pairing codes this user entered in the current window. Kept in the
  // user's own object so the count is exact and needs no KV.

  pairFailures(): number {
    if (Date.now() - this.meta("pairFailWindow") > PAIR_FAIL_WINDOW_MS) return 0;
    return this.meta("pairFailCount");
  }

  notePairFailure(): number {
    const now = Date.now();
    const fresh = now - this.meta("pairFailWindow") > PAIR_FAIL_WINDOW_MS;
    const count = fresh ? 1 : this.meta("pairFailCount") + 1;
    if (fresh) this.setMeta("pairFailWindow", now);
    this.setMeta("pairFailCount", count);
    return count;
  }

  // ---- attachments ----

  /// Checks an upload against the attachment's metadata row. Returns null when
  /// the bytes may be stored, else an error code for the Worker to map.
  checkUpload(id: string, contentLength: number): "not_found" | "size_mismatch" | null {
    const row = this.sql.exec<{ byteCount: number }>(
      "SELECT byteCount FROM attachments WHERE id = ? AND deletedAt IS NULL", id,
    ).toArray()[0];
    if (!row) return "not_found";
    if (row.byteCount !== contentLength) return "size_mismatch";
    return null;
  }

  finishUpload(id: string, actor: string): number | null {
    const now = new Date().toISOString();
    const live = this.sql.exec("SELECT 1 FROM attachments WHERE id = ? AND deletedAt IS NULL", id).toArray().length > 0;
    if (!live) return null;
    const rev = this.ctx.storage.transactionSync(() => {
      const rev = this.nextRev();
      this.sql.exec("UPDATE attachments SET uploadedAt = ?, rev = ?, updatedAt = ? WHERE id = ?", now, rev, now, id);
      this.log(rev, "attachment", id, "upload", ["uploadedAt"], null, actor, now);
      return rev;
    });
    this.broadcast(rev);
    return rev;
  }

  /// Bytes stored in R2 for live attachments (the plan's attachment quota).
  attachmentBytes(): number {
    return this.sql.exec<{ n: number | null }>(
      "SELECT SUM(byteCount) AS n FROM attachments WHERE deletedAt IS NULL AND uploadedAt IS NOT NULL",
    ).one().n ?? 0;
  }

  downloadInfo(id: string): { contentType: string; filename: string } | null {
    const row = this.sql.exec<{ contentType: string; filename: string }>(
      "SELECT contentType, filename FROM attachments WHERE id = ? AND deletedAt IS NULL AND uploadedAt IS NOT NULL", id,
    ).toArray()[0];
    return row ?? null;
  }

  // ---- sessions (refresh tokens, stored hashed; src/store/sessions.ts) ----

  /// `companionOf`: the session that minted this one through
  /// `POST /v1/auth/device` (#1119). Its widget sessions list and end with it.
  createSession(
    hash: string,
    expiresAt: number,
    sid: string,
    grant: SessionGrant | null = null,
    companionOf: { parentSid: string; kind: CompanionKind | null } | null = null,
  ): void {
    this.ctx.storage.transactionSync(() => {
      this.sessions.create(hash, expiresAt, sid, grant);
      if (companionOf && companionOf.parentSid !== sid) this.sessions.setParent(sid, companionOf.parentSid, companionOf.kind);
    });
  }

  sessionIdFor(hash: string): string | null {
    return this.sessions.idFor(hash);
  }

  /// Trades a refresh token for its child. A reused token ends the session.
  renewSession(hash: string, newHash: string, expiresAt: number, sid: string, clientId: string | null = null, now = Date.now()): RenewResult {
    const res = this.ctx.storage.transactionSync(() => this.sessions.renew(hash, newHash, expiresAt, sid, clientId, now));
    if (!res.ok && res.reason === "reused") this.endSession(sid);
    return res;
  }

  /// The check behind every access token: is the session alive, and what may
  /// it do? Null = refuse.
  /// With `countRequest`, an authorized call also counts one request against
  /// the account's budget and returns the count (src/limits/requestBudget.ts).
  authorizeSession(
    sid: string,
    hash: string | null,
    now = Date.now(),
    countRequest = false,
  ): { grant: SessionGrant | null; requests?: RequestCount } | null {
    const res = this.ctx.storage.transactionSync(() => this.sessions.authorize(sid, hash, now));
    if (!res || !countRequest) return res;
    return { ...res, requests: this.requests.note(now) };
  }

  /// Counts one request against the account's budget, for a token that does
  /// not call `authorizeSession` (agent keys, KV tokens).
  noteRequest(now = Date.now()): RequestCount {
    return this.requests.note(now);
  }

  revokeSessionAccess(sid: string, hash: string): boolean {
    return this.sessions.revokeAccess(sid, hash);
  }

  /// May an agent token that KV holds (from before ADR 0040) still work? Not
  /// after its family ended, and not when the account was deleted since.
  legacyAgentAllowed(familyId: string, issuedAt: number): boolean {
    return issuedAt > this.meta("deletedAt") && !this.sessions.hasEnded(familyId);
  }

  /// Moves an agent's refresh token from KV into this store.
  adoptSession(hash: string, issuedAt: number, expiresAt: number, sid: string, grant: SessionGrant): void {
    if (this.legacyAgentAllowed(sid, issuedAt) && !this.sessions.exists(sid)) this.sessions.create(hash, expiresAt, sid, grant);
  }

  /// A pairing approved before an account deletion must not bring it back.
  hasAppSession(): boolean {
    return this.sessions.hasAppSession();
  }

  /// When the account in this store was last deleted (ms), or 0.
  deletedAt(): number {
    return this.meta("deletedAt");
  }

  /// True once an agent's session lives here instead of in KV.
  ownsMovedAgent(familyId: string): boolean {
    return this.sessions.isAgent(familyId);
  }

  ownsAgent(familyId: string): boolean {
    return this.sessions.isAgent(familyId)
      || this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM connections WHERE familyId = ?", familyId).one().n > 0;
  }

  /// Ends one connected agent. False when it is not in this store.
  endAgent(familyId: string): boolean {
    if (!this.ownsAgent(familyId)) return false;
    this.endSession(familyId);
    return true;
  }

  // ---- agent keys (#86) ----
  // A key is an agent session: the same row in `sessions` and `connections`
  // as an OAuth agent, so the Agents list, disconnect, Stop, Pause and
  // account deletion cover it with no code of their own. Only the hash of
  // the key's secret is stored.

  createAgentKey(sid: string, hash: string, name: string, scope: string, now = Date.now(), timeZone?: string): void {
    this.ctx.storage.transactionSync(() => {
      this.sessions.create(
        hash,
        AGENT_KEY_EXPIRES_AT,
        sid,
        { clientId: AGENT_KEY_CLIENT, scope, ...(timeZone ? { timeZone } : {}) },
        now,
      );
      this.recordConnection(sid, AGENT_KEY_CLIENT, AGENT_KEY_CLIENT_NAME, scope, now, name);
    });
  }

  /// The grant behind a key, or null. Moves the key's "last used" at most
  /// once an hour, so a busy key does not write on every call.
  authorizeAgentKey(sid: string, hash: string, now = Date.now()): SessionGrant | null {
    return this.ctx.storage.transactionSync(() => {
      const res = this.sessions.authorize(sid, hash, now);
      if (res?.grant?.clientId !== AGENT_KEY_CLIENT) return null;
      this.sql.exec(
        "UPDATE connections SET lastUsed = ? WHERE familyId = ? AND lastUsed < ?",
        now, sid, now - AGENT_KEY_TOUCH_MS,
      );
      return res.grant;
    });
  }

  /// `recordConnection` for an agent whose session is here. A disconnect that
  /// lands in the middle of a renewal wins.
  noteAgent(familyId: string, clientId: string, clientName: string, scope: string, now = Date.now(), label: string | null = null): void {
    if (this.sessions.exists(familyId)) this.recordConnection(familyId, clientId, clientName, scope, now, label);
  }

  /// Sign-out with a refresh token. Any token the session ever issued ends it.
  revokeSession(hash: string, sid: string | null = null): void {
    const id = sid ?? this.sessions.idFor(hash);
    if (id) this.endSession(id);
  }

  /// Ends one session at once: its tokens, its device or agent row, its push
  /// tokens and its open sockets, and the widget sessions it minted (#1119).
  /// Returns its refresh hashes (the widget sessions' included).
  endSession(sid: string): string[] {
    const widgets = this.sessions.widgetChildrenOf(sid);
    let runsChanged = false;
    const hashes = this.ctx.storage.transactionSync(() => {
      const ended = this.sessions.end(sid);
      this.sql.exec("DELETE FROM devices WHERE sid = ?", sid);
      this.sql.exec("DELETE FROM connections WHERE familyId = ?", sid);
      runsChanged = this.deleteWebhooksForConnection(sid);
      this.outcomes.forget(sid);
      this.sql.exec("DELETE FROM push_tokens WHERE deviceId = ?", sid);
      return ended;
    });
    if (runsChanged) this.broadcast(this.meta("rev"));
    this.refreshOffersNow();
    for (const sub of [...this.sseSubscribers]) if (sub.sid === sid) sub.close();
    for (const ws of this.ctx.getWebSockets(sessionTag(sid))) {
      try { ws.close(1008, "signed out"); } catch { /* already closed */ }
    }
    for (const child of widgets) if (child !== sid) hashes.push(...this.endSession(child));
    return hashes;
  }

  /// The rotation call of a Worker from before ADR 0040, for the seconds both
  /// versions run during a deploy. Remove after 2026-12.
  rotateSession(oldHash: string, newHash: string, expiresAt: number): string | null {
    const sid = this.sessions.idFor(oldHash);
    return sid && this.renewSession(oldHash, newHash, expiresAt, sid).ok ? sid : null;
  }

  // ---- Devices & Access (Settings ▸ Devices) ----

  /// Signs one device out. Returns its refresh hashes; empty when the session
  /// is not in this store.
  revokeDevice(sid: string): string[] {
    return this.endSession(sid);
  }

  // ---- APNs push tokens (F1b #213, docs/TASK_FACTORY_SPEC.md §8) ----

  upsertPushToken(entry: {
    token: string;
    deviceId?: string | null;
    platform: PushPlatform | WidgetPlatform;
    kind?: PushKind;
    sandbox: boolean;
  }): PushTokenRow {
    const kind: PushKind = entry.kind === "widget" ? "widget" : "alert";
    const platform: PushPlatform | WidgetPlatform = kind === "widget"
      ? (isWidgetPlatform(entry.platform) ? entry.platform : "ios-widgets")
      : entry.platform === "watchos" ? "watchos" : "ios";
    const token = normalizePushToken(platform, entry.token);
    const deviceId = entry.deviceId?.trim() || null;
    const sandbox = !!entry.sandbox;
    const now = new Date().toISOString();
    this.ctx.storage.transactionSync(() => {
      // If this device rotated its push token on the same platform, drop its
      // superseded token so one device does not receive duplicate pushes.
      if (deviceId) {
        this.sql.exec(
          "DELETE FROM push_tokens WHERE deviceId = ? AND platform = ? AND kind = ? AND token != ?",
          deviceId, platform, kind, token,
        );
      }
      this.sql.exec(
        `INSERT INTO push_tokens (token, deviceId, platform, kind, sandbox, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           deviceId = COALESCE(excluded.deviceId, push_tokens.deviceId),
           platform = excluded.platform,
           kind = excluded.kind,
           sandbox = excluded.sandbox,
           updatedAt = excluded.updatedAt`,
        token, deviceId, platform, kind, sandbox ? 1 : 0, now,
      );
    });
    return { token, deviceId, platform, kind, sandbox, updatedAt: now };
  }

  /// Apple tokens are stored lower case; an FCM token keeps its case.
  deletePushToken(token: string): boolean {
    const raw = token.trim();
    return this.sql.exec("DELETE FROM push_tokens WHERE token IN (?, ?)", raw, raw.toLowerCase()).rowsWritten > 0;
  }

  /// Agent pushes read `alert` tokens; the widget push reads `widget` tokens.
  listPushTokens(kind: PushKind = "alert"): PushTokenRow[] {
    return this.sql.exec<{
      token: string;
      deviceId: string | null;
      platform: string;
      kind: string;
      sandbox: number;
      updatedAt: string;
    }>("SELECT token, deviceId, platform, kind, sandbox, updatedAt FROM push_tokens WHERE kind = ? ORDER BY updatedAt DESC", kind)
      .toArray()
      .map((r) => ({
        token: r.token,
        deviceId: r.deviceId,
        platform: isWidgetPlatform(r.platform) ? r.platform : r.platform === "watchos" ? "watchos" : "ios",
        kind,
        sandbox: r.sandbox !== 0,
        updatedAt: r.updatedAt,
      }));
  }

  prunePushTokens(tokens: string[]): number {
    if (tokens.length === 0) return 0;
    return this.ctx.storage.transactionSync(() => {
      let removed = 0;
      for (const t of tokens) {
        const raw = t.trim();
        removed += this.sql.exec("DELETE FROM push_tokens WHERE token IN (?, ?)", raw, raw.toLowerCase()).rowsWritten;
      }
      return removed;
    });
  }

  private static isNotificationMode(value: unknown): value is AgentCommentNotificationMode {
    return typeof value === "string"
      && (AGENT_COMMENT_NOTIFICATION_MODES as readonly string[]).includes(value);
  }

  /// Extracts a clean display/override key from an `mcp:<holder>` actor string.
  private agentActorDisplayName(actor: string): string | null {
    if (!actor.startsWith("mcp:")) return null;
    const raw = actor.slice(4).trim();
    if (!raw) return null;
    const beforeAt = raw.includes("@") ? raw.slice(0, raw.indexOf("@")) : raw;
    return beforeAt || raw;
  }

  /// Resolves the notification mode for `actor` (#743): per-agent override from
  /// `agentCommentNotificationsByAgent` (matching holder, connection name, or
  /// clientName), falling back to global `agentCommentNotifications` (default
  /// `needs_input`).
  resolveAgentNotificationMode(actor: string): AgentCommentNotificationMode {
    const rawOverrides = this.readSetting("agentCommentNotificationsByAgent");
    if (rawOverrides && typeof rawOverrides === "object" && !Array.isArray(rawOverrides)) {
      const overrides = rawOverrides as Record<string, unknown>;
      const candidates: string[] = [];
      const rawHolder = actor.startsWith("mcp:") ? actor.slice(4).trim() : actor.trim();
      if (rawHolder) {
        candidates.push(rawHolder);
        const atIdx = rawHolder.indexOf("@");
        if (atIdx > 0) {
          candidates.push(rawHolder.slice(0, atIdx));
          const clientPart = rawHolder.slice(atIdx + 1);
          if (clientPart) candidates.push(clientPart);
        }
        // Also match renamed connection labels whose clientId/familyId/name matches.
        const conns = this.sql.exec<{ name: string; clientName: string; clientId: string; familyId: string }>(
          "SELECT COALESCE(label, clientName) AS name, clientName, clientId, familyId FROM connections",
        ).toArray();
        for (const c of conns) {
          if (
            c.name === rawHolder || c.clientName === rawHolder
            || c.clientId === rawHolder || c.familyId === rawHolder
            || (atIdx > 0 && (c.clientId === rawHolder.slice(atIdx + 1) || c.name === rawHolder.slice(0, atIdx)))
          ) {
            candidates.push(c.name, c.clientName);
          }
        }
      }
      const lowerOverrides = new Map<string, AgentCommentNotificationMode>();
      for (const [k, v] of Object.entries(overrides)) {
        if (TaskStore.isNotificationMode(v)) lowerOverrides.set(k.trim().toLowerCase(), v);
      }
      for (const key of candidates) {
        const direct = overrides[key];
        if (TaskStore.isNotificationMode(direct)) return direct;
        const ci = lowerOverrides.get(key.trim().toLowerCase());
        if (ci) return ci;
      }
    }
    const global = this.readSetting("agentCommentNotifications");
    return TaskStore.isNotificationMode(global) ? global : "needs_input";
  }

  private routeAgentNotification(
    actor: string,
    kind: "question" | "review" | "note",
    push: AgentPush,
    taskId: string,
    taskTitle: string,
    snippet: string,
    nowIso: string,
    agentPushes: AgentPush[],
  ): void {
    const mode = this.resolveAgentNotificationMode(actor);
    if (mode === "off") return;
    if (mode === "needs_input" || mode === "every_comment") {
      const doing = this.readDoing();
      if ((!doing || doing.isStale) && (kind !== "note" || mode === "every_comment")) {
        this.sql.exec("DELETE FROM review_alerts WHERE at < ?", Date.now() - 86400000);
        this.sql.exec("INSERT OR REPLACE INTO review_alerts (taskId, rev, kind, at) VALUES (?, ?, ?, ?)",
          taskId, this.meta("rev"), kind, Date.now());
      }
    }
    if (mode === "needs_input") {
      if (kind === "question" || kind === "review") agentPushes.push(push);
      return;
    }
    if (mode === "every_comment") {
      agentPushes.push(push);
      return;
    }
    // daily_digest: queue for the daily alarm flush.
    const agentName = this.agentActorDisplayName(actor);
    this.sql.exec(
      "INSERT INTO agent_notification_digest (taskId, taskTitle, kind, agentName, snippet, at) VALUES (?, ?, ?, ?, ?, ?)",
      taskId, taskTitle, kind, agentName, snippet.slice(0, 300), nowIso,
    );
  }

  /// Sends one APNs digest push summarizing all queued `daily_digest` agent
  /// comments and clears the queue (#743). Called on the daily DO alarm.
  async flushAgentNotificationDigest(): Promise<number> {
    const rows = this.sql.exec<{
      id: number; taskId: string; taskTitle: string; kind: string; agentName: string | null; snippet: string;
    }>(
      "SELECT id, taskId, taskTitle, kind, agentName, snippet FROM agent_notification_digest ORDER BY id ASC",
    ).toArray();
    if (rows.length === 0) return 0;

    const tokens = this.listPushTokens();
    const maxId = rows[rows.length - 1].id;
    const taskIds = new Set(rows.map((r) => r.taskId));
    const first = rows[0];
    const firstLabel = first.taskTitle ? `${first.taskTitle}: ${first.snippet}` : first.snippet;
    const summary = rows.length === 1
      ? firstLabel
      : `${firstLabel} (+${rows.length - 1} more)`;

    if (tokens.length > 0) {
      await this.dispatchAgentPushes([{
        kind: "digest",
        taskId: taskIds.size === 1 ? first.taskId : null,
        count: rows.length,
        taskCount: taskIds.size,
        summary,
      }], tokens);
    }
    const digestRev = this.nextRev();
    this.sql.exec("INSERT OR REPLACE INTO review_alerts (taskId, rev, kind, at) VALUES ('', ?, 'digest', ?)", digestRev, Date.now());
    this.broadcast(digestRev);
    this.sql.exec("DELETE FROM agent_notification_digest WHERE id <= ?", maxId);
    return rows.length;
  }

  /// "Support replied" to this account's devices (docs/SUPPORT_SPEC.md §5).
  /// Called by the support reply route for a signed-in sender. Never throws.
  async pushSupportReply(): Promise<void> {
    const tokens = this.listPushTokens();
    if (tokens.length === 0) return;
    await this.dispatchAgentPushes([{ kind: "support_reply", taskId: null }], tokens);
  }

  private async dispatchAgentPushes(
    questions: AgentPush[],
    initialTokens: PushTokenRow[],
  ): Promise<void> {
    let activeTokens = initialTokens;
    for (const q of questions) {
      if (activeTokens.length === 0) break;
      try {
        const res = await sendAgentPushes(this.env, q, activeTokens);
        if (res.pruned.length > 0) {
          this.prunePushTokens(res.pruned);
          const dead = new Set(res.pruned);
          activeTokens = activeTokens.filter((t) => !dead.has(t.token));
        }
      } catch (err) {
        logEvent("apns_dispatch_error", {
          taskId: q.taskId,
          error: err instanceof Error ? err.message.slice(0, 120) : "unexpected",
        });
      }
    }
  }

  // ---- agent access (ADR 0096, docs/AGENT_PERMISSIONS_SPEC.md) ----

  /// The access of one connection. A push that names no connection comes
  /// from a token minted before token families (and from tests): it keeps
  /// what agents could do before ADR 0096 (`legacy`). A named connection
  /// with no row reads as the default level (fail closed).
  accessFor(familyId: string | null): AgentAccess {
    if (!familyId) return legacyAccess();
    const row = this.sql.exec<{ access: string | null }>("SELECT access FROM connections WHERE familyId = ?", familyId).toArray()[0];
    return row ? parseAccess(row.access) : defaultAccess();
  }

  /// Why an agent is paused, or null: Pause all agents (`paused`) wins over
  /// one paused agent (`agent_paused`). One shared check for the store and the
  /// connector (#1916).
  pauseRefusal(familyId: string | null = null): "paused" | "agent_paused" | null {
    if (this.readSetting("agentsPaused") === true) return "paused";
    if (familyId && this.isConnectionPaused(familyId)) return "agent_paused";
    return null;
  }

  private isConnectionPaused(familyId: string): boolean {
    const row = this.sql.exec<{ pausedAt: number | null }>(
      "SELECT pausedAt FROM connections WHERE familyId = ?", familyId,
    ).toArray()[0];
    return row?.pausedAt !== null && row?.pausedAt !== undefined;
  }

  /// The connection's access as the apps and the agent see it.
  connectionAccess(familyId: string): { level: string; states: AgentAccess["states"]; areas: string[] | null; paused: boolean } | null {
    const row = this.sql.exec<{ access: string | null; pausedAt: number | null }>("SELECT access, pausedAt FROM connections WHERE familyId = ?", familyId).toArray()[0];
    if (!row) return null;
    const access = parseAccess(row.access);
    return { level: levelOf(access.states), ...access, paused: row.pausedAt !== null };
  }

  /// Pauses or resumes one agent (#1916). Its level and lists stay as they
  /// are. Pausing releases the agent's active claims so other agents can take
  /// those tasks, and hides any level offer until the agent resumes.
  setConnectionPaused(familyId: string, paused: boolean, actor = "app:unknown"): boolean {
    let released = false;
    const ok = this.ctx.storage.transactionSync(() => {
      const row = this.sql.exec<{ pausedAt: number | null; clientId: string }>(
        "SELECT pausedAt, clientId FROM connections WHERE familyId = ?", familyId,
      ).toArray()[0];
      if (!row) return false;
      const nowMs = Date.now();
      if (paused) {
        if (row.pausedAt === null) {
          this.sql.exec("UPDATE connections SET pausedAt = ? WHERE familyId = ?", nowMs, familyId);
        }
        released = this.releaseAgentClaims(familyId, row.clientId, actor, new Date(nowMs).toISOString());
      } else {
        this.sql.exec("UPDATE connections SET pausedAt = NULL WHERE familyId = ?", familyId);
      }
      return true;
    });
    if (!ok) return false;
    if (released) this.broadcast(this.meta("rev"));
    this.refreshOffersNow();
    return true;
  }

  /// Releases every live claim held by `familyId` when the person pauses it.
  private releaseAgentClaims(familyId: string, clientId: string, actor: string, now: string): boolean {
    const suffix = clientId !== AGENT_KEY_CLIENT ? `%@${clientId.slice(0, 8)}` : null;
    const rows = (suffix
      ? this.sql.exec<{ id: string; claimUntil: string | null }>(
          "SELECT id, claimUntil FROM convos WHERE deletedAt IS NULL AND claimedBy IS NOT NULL AND claimUntil IS NOT NULL AND (claimedFamily = ? OR (claimedFamily IS NULL AND claimedBy LIKE ?))",
          familyId, suffix,
        )
      : this.sql.exec<{ id: string; claimUntil: string | null }>(
          "SELECT id, claimUntil FROM convos WHERE deletedAt IS NULL AND claimedBy IS NOT NULL AND claimUntil IS NOT NULL AND claimedFamily = ?",
          familyId,
        )
    ).toArray();
    const nowMs = Date.parse(now);
    let released = false;
    for (const row of rows) {
      if (!row.claimUntil || Date.parse(row.claimUntil) <= nowMs) {
        this.sql.exec("UPDATE convos SET claimedFamily = NULL WHERE id = ?", row.id);
        continue;
      }
      const prevReason = this.reason;
      this.reason = "The user paused this agent.";
      try {
        const rev = this.writeConvoServerFields(row.id, { claimedBy: null, claimUntil: null }, "release", actor, now, true);
        if (rev !== null) {
          released = true;
          this.runLog.recordFinished(row.id, this.connectionName(familyId), nowMs);
        }
      } finally {
        this.reason = prevReason;
      }
    }
    return released;
  }

  /// Changes one agent's access. Only an app session reaches this (routes.ts
  /// /v1/access/*): an agent never raises its own. `level` sets every state;
  /// `states` then overrides; `areas` replaces the lists (unknown areas are
  /// dropped). False when the connection is not in this store, or the level
  /// is unknown.
  setConnectionAccess(familyId: string, patch: { level?: string; states?: Record<string, unknown>; areas?: string[] | null }): boolean {
    const before = JSON.stringify(this.connectionAccess(familyId)?.states);
    const ok = this.ctx.storage.transactionSync(() => {
      if (!this.writeConnectionAccess(familyId, patch)) return false;
      // The person set it by hand: that ends an offer (ADR 0098).
      if (JSON.stringify(this.connectionAccess(familyId)?.states) !== before) this.offers.handSet(familyId, Date.now());
      return true;
    });
    if (ok) this.refreshOffersNow();
    return ok;
  }

  private writeConnectionAccess(familyId: string, patch: { level?: string; states?: Record<string, unknown>; areas?: string[] | null }): boolean {
    const row = this.sql.exec<{ access: string | null }>("SELECT access FROM connections WHERE familyId = ?", familyId).toArray()[0];
    if (!row) return false;
    const access = parseAccess(row.access);
    if (patch.level !== undefined) {
      const states = levelStates(patch.level);
      if (!states) return false;
      access.states = states;
    }
    if (patch.states !== undefined) access.states = cleanStates({ ...access.states, ...patch.states });
    if (patch.areas !== undefined) {
      const wanted = cleanAreas(patch.areas);
      access.areas = wanted === null ? null : wanted.filter((id) => id === NO_AREA_ID
        || this.sql.exec("SELECT 1 FROM areas WHERE id = ? AND deletedAt IS NULL", id).toArray().length > 0);
    }
    this.sql.exec("UPDATE connections SET access = ? WHERE familyId = ?", JSON.stringify(access), familyId);
    return true;
  }

  /// A client that pairs again replaces its old families (oauth.ts): the new
  /// one keeps the newest old family's access, so pairing again never
  /// changes what the agent may do. Its outcome counts move with it
  /// (ADR 0099), before the old families end.
  inheritAccess(familyId: string, fromFamilies: string[]): void {
    if (fromFamilies.length === 0) return;
    const marks = fromFamilies.map(() => "?").join(", ");
    const prior = this.sql.exec<{ access: string | null; pausedAt: number | null }>(
      `SELECT access, pausedAt FROM connections WHERE familyId IN (${marks}) AND (access IS NOT NULL OR pausedAt IS NOT NULL) ORDER BY lastUsed DESC LIMIT 1`, ...fromFamilies,
    ).toArray()[0];
    if (prior) {
      if (prior.access) this.sql.exec("UPDATE connections SET access = ?, pausedAt = ? WHERE familyId = ?", prior.access, prior.pausedAt, familyId);
      else if (prior.pausedAt !== null) this.sql.exec("UPDATE connections SET pausedAt = ? WHERE familyId = ?", prior.pausedAt, familyId);
    }
    this.sql.exec(`UPDATE agent_webhooks SET connectionId = ? WHERE connectionId IN (${marks})`, familyId, ...fromFamilies);
    this.tally(() => {
      const own = this.outcomes.workDays(familyId);
      this.outcomes.move(familyId, fromFamilies);
      this.offers.move(familyId, fromFamilies, own, Date.now());
    });
    this.refreshOffersNow();
  }

  /// The area each task counts in (its own, else its project's), for the
  /// connector's scoped reads. A task the store does not hold is left out.
  taskAreas(ids: string[]): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const id of ids.slice(0, 5_000)) {
      const t = this.taskArea(id);
      if (t.exists) out[id] = t.area;
    }
    return out;
  }

  /// The area a task counts in: its own, else its project's. `exists` is
  /// false for a task the store does not hold.
  private taskArea(taskId: string): { exists: boolean; area: string | null } {
    const row = this.sql.exec<{ area: string | null; project: string | null }>(
      "SELECT area, project FROM tasks WHERE id = ? AND deletedAt IS NULL", taskId,
    ).toArray()[0];
    if (!row) return { exists: false, area: null };
    return { exists: true, area: row.project ? this.projectArea(row.project) : row.area };
  }

  private projectArea(projectId: string): string | null {
    return this.sql.exec<{ area: string | null }>("SELECT area FROM projects WHERE id = ?", projectId).toArray()[0]?.area ?? null;
  }

  /// The effective area of a task row after `fields` land on it.
  private nextTaskArea(row: Record<string, unknown> | undefined, fields: Record<string, unknown>): string | null {
    const project = ("project" in fields ? fields.project : row?.project) as string | null | undefined;
    const area = ("area" in fields ? fields.area : row?.area) as string | null | undefined;
    return project ? this.projectArea(project) : area ?? null;
  }

  /// The areas an op touches, before and after it: each must be in scope.
  private opAreas(op: Op, row: Record<string, unknown> | undefined): (string | null)[] {
    if (op.op === "appendTurn") return [this.taskArea(op.taskId).area];
    const fields = op.op === "upsert" ? op.fields : {};
    switch (op.entity) {
      case "task": {
        const before = row && !row.deletedAt ? [this.nextTaskArea(row, {})] : [];
        return op.op === "upsert" ? [...before, this.nextTaskArea(row, fields)] : before;
      }
      case "area":
        return [op.id];
      case "project": {
        const before = row ? [(row.area as string | null) ?? null] : [];
        return op.op === "upsert" && "area" in fields ? [...before, (fields.area as string | null) ?? null] : before.length ? before : [null];
      }
      case "convo":
        return [this.taskArea(op.id).area];
      case "checklistItem": {
        const taskId = this.checklistItemTaskId(op);
        return taskId ? [this.taskArea(taskId).area] : [];
      }
      case "taskRef": {
        const taskId = this.taskRefTaskId(op);
        return taskId ? [this.taskArea(taskId).area] : [];
      }
      case "attachment": {
        const taskId = (fields.taskId as string | undefined) ?? (row?.taskId as string | undefined);
        return taskId ? [this.taskArea(taskId).area] : [];
      }
      default:
        return [];
    }
  }

  /// The task an op hangs off, when that task was made in this push.
  private opOfNewTask(op: Op): boolean {
    if (op.op === "appendTurn") return false;
    if (op.entity === "checklistItem") return this.agentCreated.has(this.checklistItemTaskId(op) ?? "");
    if (op.entity === "taskRef") return this.agentCreated.has(this.taskRefTaskId(op) ?? "");
    if (op.entity === "attachment" && op.op === "upsert") return this.agentCreated.has((op.fields.taskId as string | undefined) ?? "");
    return false;
  }

  /// The access check of one agent op (spec §3, §4). Returns the rejected
  /// result, or null to go on. An Ask me on a new task turns it into a
  /// proposal in place.
  private accessRefusal(
    op: Op, row: Record<string, unknown> | undefined, actor: string, now: string, agentPushes: AgentPush[],
  ): OpResult | null {
    const access = this.agentAccess!;
    const entity = op.op === "appendTurn" ? "task" : op.entity;
    const entityId = op.op === "appendTurn" ? op.taskId : op.id;
    const reject = (code: "not_allowed" | "ask_first" | "out_of_scope", primitive: Primitive | null): OpResult => {
      if (this.agentFamily) this.noteAgentRefusal(this.agentFamily, entity, entityId, code, primitive);
      const hint = AGENT_WRITE_RULES[code];
      return {
        clientOpId: op.clientOpId, status: "rejected", reason: code,
        rule: primitive ? `${hint} (${primitive})` : hint,
      };
    };
    const isNew = op.op !== "appendTurn" && (!row || !!row.deletedAt);
    const kind = (row?.kind as string | null | undefined) ?? null;
    const needs = primitivesFor(op as Parameters<typeof primitivesFor>[0], isNew, this.opOfNewTask(op), kind);
    for (const area of this.opAreas(op, row)) {
      if (!areaInScope(access, area)) return reject("out_of_scope", null);
    }
    const { state, primitive } = stateFor(access, needs);
    if (state === "off") return reject("not_allowed", primitive);
    if (state === "ask") {
      // A new task waits as a proposal. A change to a task that exists waits
      // as a question in Review (spec §3, #1817). Areas, projects and
      // headings have no task to ask on, so they stay refused.
      const newTask = op.op === "upsert" && op.entity === "task" && isNew && needs.length === 1 && needs[0] === "create";
      if (!newTask) {
        const taskId = needs.includes("structure") ? null : this.heldTaskId(op, isNew);
        const held = taskId && this.agentFamily ? this.holdChange(op, taskId, actor, now, agentPushes) : null;
        return held ?? reject("ask_first", primitive);
      }
      const fields = op.fields as Record<string, unknown>;
      delete fields.acknowledgedAt;
      delete fields.todayPosition;
      if (fields.today === true) fields.today = false;
      delete fields.todaySetOn;
    }
    if (op.op === "upsert" && op.entity === "task" && isNew) this.agentCreated.add(op.id);
    return null;
  }

  /// Keeps one refused agent op for the agent's Activity page: at most 500
  /// per agent and 90 days.
  private noteAgentRefusal(familyId: string, entity: string, entityId: string, code: string, primitive: string | null): void {
    const now = new Date();
    this.sql.exec(
      "INSERT INTO agent_refusals (familyId, at, entity, entityId, code, primitive) VALUES (?, ?, ?, ?, ?, ?)",
      familyId, now.toISOString(), entity, entityId, code, primitive,
    );
    this.sql.exec(
      "DELETE FROM agent_refusals WHERE familyId = ? AND (seq <= (SELECT seq FROM agent_refusals WHERE familyId = ? ORDER BY seq DESC LIMIT 1 OFFSET 500) OR at < ?)",
      familyId, familyId, new Date(now.getTime() - 90 * 86_400_000).toISOString(),
    );
  }

  /// The task a held op asks on: the task itself, or the task its step,
  /// link or file hangs off. Null when there is no live task to ask on.
  private heldTaskId(op: Op, isNew: boolean): string | null {
    if (op.op === "appendTurn") return null;
    const taskId = op.entity === "task" ? (isNew ? null : op.id)
      : op.entity === "checklistItem" ? this.checklistItemTaskId(op)
      : op.entity === "taskRef" ? this.taskRefTaskId(op)
      : op.entity === "attachment" && op.op === "upsert" ? (op.fields.taskId as string | undefined) ?? null
      : null;
    if (!taskId) return null;
    const task = this.sql.exec<{ deletedAt: string | null; kind: string | null }>("SELECT deletedAt, kind FROM tasks WHERE id = ?", taskId).toArray()[0];
    return task && !task.deletedAt && task.kind !== "heading" ? taskId : null;
  }

  /// Holds an agent op that needs Ask me (spec §3, #1817). The op is kept in
  /// `pending_changes`, and a question turn on the task asks the person to
  /// apply or dismiss it, so it shows in Review on every device. More held
  /// ops on the same task in the same push join that question. Null when the
  /// question cannot be written (the turn ceiling), so the caller refuses.
  private holdChange(op: Op, taskId: string, actor: string, now: string, agentPushes: AgentPush[]): OpResult | null {
    const copy = AGENT_ACCESS.pending;
    const same = this.heldThisPush.get(taskId);
    if (same) {
      const row = this.sql.exec<{ ops: string }>("SELECT ops FROM pending_changes WHERE id = ?", same.id).one();
      const ops = [...(JSON.parse(row.ops) as Op[]), op];
      this.sql.exec("UPDATE pending_changes SET ops = ? WHERE id = ?", JSON.stringify(ops), same.id);
      this.sql.exec("UPDATE turns SET note = ?, rev = ?, updatedAt = ? WHERE taskId = ? AND seq = ?",
        this.heldNote(ops), this.nextRev(), now, taskId, same.seq);
      return { clientOpId: op.clientOpId, status: "held", taskId, seq: same.seq };
    }
    const agent = (this.agentFamily && this.connectionName(this.agentFamily)) || this.agentActorDisplayName(actor) || actor;
    const turn: Turn = {
      role: "provider",
      step: "decide",
      provider: this.agentActorDisplayName(actor),
      questions: [{
        header: copy.header,
        question: copy.question.replace("{agent}", agent),
        options: [
          { label: copy.apply, description: copy.applyDetail },
          { label: copy.dismiss, description: copy.dismissDetail },
        ],
      }],
      note: this.heldNote([op]),
      ts: now,
    };
    const asked = this.appendTurn(`${op.clientOpId}:held`, taskId, turn, actor, now, agentPushes);
    if (asked.status !== "applied" || !asked.seq) return null;
    this.sql.exec(
      "INSERT INTO pending_changes (familyId, actor, taskId, seq, ops, at) VALUES (?, ?, ?, ?, ?, ?)",
      this.agentFamily, actor, taskId, asked.seq, JSON.stringify([op]), now,
    );
    const id = Number(this.sql.exec<{ id: number }>("SELECT last_insert_rowid() AS id").one().id);
    this.heldThisPush.set(taskId, { id, seq: asked.seq });
    this.offersDirty = true;
    return { clientOpId: op.clientOpId, status: "held", taskId, seq: asked.seq };
  }

  /// The note under a held change's question: one line per field it
  /// changes, with the new value where it is short text.
  private heldNote(ops: Op[]): string {
    const labels = AGENT_ACCESS.pending.fields as Record<string, string>;
    const lines: string[] = [];
    for (const op of ops) {
      if (op.op !== "upsert") {
        if (op.op === "delete") lines.push(`- ${labels.text}: ${this.titleOf(op.entity, op.id) ?? ""}`.trimEnd());
        continue;
      }
      for (const [name, value] of Object.entries(op.fields)) {
        const label = labels[name];
        if (!label) continue;
        let shown: string | null = null;
        if ((name === "area" || name === "project") && typeof value === "string") shown = this.titleOf(name, value);
        else if (typeof value === "string") shown = value.length > 200 ? `${value.slice(0, 200)}…` : value;
        else if (Array.isArray(value)) shown = value.filter((v) => typeof v === "string").join(", ");
        lines.push(shown ? `- ${label}: ${shown}` : `- ${label}`);
      }
    }
    return [...new Set(lines)].join("\n");
  }

  /// Settles a held change when the person answers its question: Apply runs
  /// the held ops as the agent's change (so Activity lists it and Undo can
  /// take it back); any other answer dismisses it.
  private settlePending(taskId: string, askedSeq: number, answerSeq: number, purgedAttachmentIds: string[], agentPushes: AgentPush[], agentIndexEvents: AgentIndexIncrement[], now: string): void {
    const pending = this.sql.exec<{ id: number; familyId: string; actor: string; ops: string }>(
      "SELECT id, familyId, actor, ops FROM pending_changes WHERE taskId = ? AND seq = ? AND state = 'pending'", taskId, askedSeq,
    ).toArray()[0];
    if (!pending) return;
    const answer = this.sql.exec<{ chosen: string | null }>("SELECT chosen FROM turns WHERE taskId = ? AND seq = ?", taskId, answerSeq).toArray()[0];
    const apply = answer?.chosen?.trim() === AGENT_ACCESS.pending.apply;
    if (apply) {
      const prev = { family: this.agentFamily, access: this.agentAccess, settling: this.settling };
      this.agentFamily = pending.familyId;
      this.agentAccess = null;
      this.settling = true;
      try {
        for (const op of JSON.parse(pending.ops) as Op[]) this.apply(op, pending.actor, purgedAttachmentIds, agentPushes, agentIndexEvents);
      } finally {
        this.agentFamily = prev.family;
        this.agentAccess = prev.access;
        this.settling = prev.settling;
      }
    }
    this.sql.exec("UPDATE pending_changes SET state = ?, settledAt = ? WHERE id = ?", apply ? "applied" : "dismissed", now, pending.id);
    // A turn after the question made the change expire: a late reply is no
    // answer to it.
    if (answerSeq === askedSeq + 1) {
      this.tally(() => this.outcomes.work(pending.familyId, apply ? "held_applied" : "held_dismissed", now));
    }
  }

  /// One agent's Activity (spec §5): its changes and its refused writes,
  /// newest first, each with the title of the task, area or project.
  /// `withHeld` adds held changes (#1817): a client that predates them
  /// cannot read the kind, so it gets the list without them.
  connectionActivity(familyId: string, limit: number, withHeld = false): AgentActivityEntry[] {
    const n = Math.max(1, Math.min(limit, 200));
    const changes = this.sql.exec<{ rev: number; at: string; entity: string; id: string; op: string; fields: string | null }>(
      "SELECT rev, at, entity, id, op, fields FROM changes WHERE agent = ? ORDER BY rev DESC LIMIT ?", familyId, n,
    ).toArray().map((r): AgentActivityEntry => ({
      kind: "change", at: r.at, entity: r.entity, id: r.id, op: r.op, rev: r.rev,
      fields: r.fields ? (JSON.parse(r.fields) as string[]) : null, title: this.titleOf(r.entity, r.id),
      undoable: isOp(this.undoOpFor(r.rev, familyId)),
    }));
    const held = !withHeld ? [] : this.sql.exec<{ at: string; taskId: string; seq: number; state: string; ops: string; latest: number | null }>(
      "SELECT p.at, p.taskId, p.seq, p.state, p.ops, (SELECT MAX(seq) FROM turns t WHERE t.taskId = p.taskId) AS latest FROM pending_changes p WHERE p.familyId = ? ORDER BY p.id DESC LIMIT ?", familyId, n,
    ).toArray().map((r): AgentActivityEntry => ({
      kind: "held", at: r.at, entity: "task", id: r.taskId, seq: r.seq,
      state: r.state === "pending" ? (r.latest === r.seq ? "pending" : "expired") : (r.state as "applied" | "dismissed"),
      fields: [...new Set((JSON.parse(r.ops) as Op[]).flatMap((op) => (op.op === "upsert" ? Object.keys(op.fields) : [])))],
      title: this.titleOf("task", r.taskId),
    }));
    const refused = this.sql.exec<{ at: string; entity: string; entityId: string; code: string; primitive: string | null }>(
      "SELECT at, entity, entityId, code, primitive FROM agent_refusals WHERE familyId = ? ORDER BY seq DESC LIMIT ?", familyId, n,
    ).toArray().map((r): AgentActivityEntry => ({
      kind: "refused", at: r.at, entity: r.entity, id: r.entityId, code: r.code, primitive: r.primitive,
      title: this.titleOf(r.entity, r.entityId),
    }));
    return [...changes, ...held, ...refused].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, n);
  }

  /// Undoes one change an agent made (ADR 0097), as the person: the row's
  /// fields go back to their values before the change, a row the agent
  /// added goes to Recently Deleted, and a task it deleted comes back. Only
  /// while the row still holds what the agent wrote: a later change by
  /// anyone wins, and the undo answers `changed`.
  undoAgentChange(familyId: string, rev: number, actor: string): AgentUndoResult {
    const found = this.sql.exec<{ askKind: string | null }>("SELECT askKind FROM changes WHERE rev = ? AND agent = ?", rev, familyId).toArray()[0];
    if (!found) return { status: "not_found" };
    const op = this.undoOpFor(rev, familyId);
    if (op === null) return { status: "not_undoable" };
    if (op === "changed") return { status: "changed" };
    let outcome: PushOutcome;
    this.undoing = { familyId, askKind: found.askKind };
    try {
      outcome = this.push([op], actor, "undo of an agent change");
    } finally {
      this.undoing = null;
    }
    const { result, purgedAttachmentIds } = outcome;
    const one = result.results[0];
    return one?.status === "applied" ? { status: "undone", rev: one.rev, purgedAttachmentIds } : { status: "changed" };
  }

  /// The op that undoes change `rev` of agent `familyId`: null when the
  /// change has nothing to undo, `changed` when the row moved on since.
  private undoOpFor(rev: number, familyId: string): Op | "changed" | null {
    const c = this.sql.exec<{ entity: string; id: string; op: string; diff: string | null }>(
      "SELECT entity, id, op, diff FROM changes WHERE rev = ? AND agent = ?", rev, familyId,
    ).toArray()[0];
    if (!c || !UNDOABLE_ENTITIES.has(c.entity)) return null;
    const entity = c.entity as Exclude<EntityName, "convo" | "setting">;
    const spec: EntitySpec = ENTITIES[entity];
    const row = this.sql.exec(`SELECT * FROM ${spec.table} WHERE id = ?`, c.id).toArray()[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    const clientOpId = `undo:${rev}:${crypto.randomUUID()}`;
    const later = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM changes WHERE entity = ? AND id = ? AND rev > ?", c.entity, c.id, rev,
    ).one().n > 0;
    if (c.op === "delete") {
      if (entity !== "task" || !row.deletedAt) return null;
      if (later) return "changed";
      return { clientOpId, op: "upsert", entity: "task", id: c.id, fields: { touchedAt: new Date().toISOString() }, restore: true };
    }
    if (c.op !== "upsert" || !c.diff || row.deletedAt) return null;
    const diff = JSON.parse(c.diff) as ChangeDiff;
    const added = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM changes WHERE entity = ? AND id = ? AND rev < ?", c.entity, c.id, rev,
    ).one().n === 0;
    if (added) return later ? "changed" : { clientOpId, op: "delete", entity, id: c.id };
    const now = decodeRow(spec, row);
    const fields: Record<string, unknown> = {};
    for (const [name, [prev, next]] of Object.entries(diff)) {
      if (UNDO_SKIPS.has(name)) continue;
      if (!(name in spec.columns) || isClipped(prev) || isClipped(next)) return null;
      if (JSON.stringify(now[name] ?? null) !== JSON.stringify(next ?? null)) return "changed";
      fields[name] = prev;
    }
    return Object.keys(fields).length ? { clientOpId, op: "upsert", entity, id: c.id, fields } : null;
  }

  /// The title an Activity row shows: the task's, else the task a part
  /// hangs off, else the area's or project's. Null when gone for good.
  private titleOf(entity: string, id: string): string | null {
    const one = (sql: string) => this.sql.exec<{ title: string | null }>(sql, id).toArray()[0]?.title ?? null;
    switch (entity) {
      case "task": return one("SELECT title FROM tasks WHERE id = ?");
      case "area": return one("SELECT title FROM areas WHERE id = ?");
      case "project": return one("SELECT title FROM projects WHERE id = ?");
      case "convo": return one("SELECT title FROM tasks WHERE id = ?");
      case "checklistItem": return one("SELECT t.title AS title FROM checklist_items c JOIN tasks t ON t.id = c.taskId WHERE c.id = ?");
      case "taskRef": return one("SELECT t.title AS title FROM task_refs r JOIN tasks t ON t.id = r.taskId WHERE r.id = ?");
      case "attachment": return one("SELECT t.title AS title FROM attachments a JOIN tasks t ON t.id = a.taskId WHERE a.id = ?");
      default: return null;
    }
  }

  /// Notes an MCP token family (a connected app such as Claude). Called on
  /// every issue and refresh rotation, so `lastUsed` moves about hourly.
  /// `label` is the name the user gave the agent at pairing; a refresh passes
  /// none and keeps the stored one.
  recordConnection(familyId: string, clientId: string, clientName: string, scope: string, now = Date.now(), label: string | null = null): void {
    this.sql.exec(
      "INSERT INTO connections (familyId, clientId, clientName, scope, createdAt, lastUsed, label, access) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(familyId) DO UPDATE SET lastUsed = excluded.lastUsed, scope = excluded.scope, clientName = excluded.clientName, label = COALESCE(excluded.label, connections.label)",
      familyId, clientId, clientName, scope, now, now, label, JSON.stringify(defaultAccess()),
    );
  }

  /// True when the row existed.
  forgetConnection(familyId: string): boolean {
    const had = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM connections WHERE familyId = ?", familyId).one().n > 0;
    let runsChanged = false;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM connections WHERE familyId = ?", familyId);
      runsChanged = this.deleteWebhooksForConnection(familyId);
      this.outcomes.forget(familyId);
    });
    if (runsChanged) this.broadcast(this.meta("rev"));
    this.refreshOffersNow();
    return had;
  }

  /// Renames an agent. Null or blank goes back to the client's registered
  /// name. False when the row is not in this store.
  renameConnection(familyId: string, label: string | null): boolean {
    const clean = label?.trim() || null;
    const had = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM connections WHERE familyId = ?", familyId).one().n > 0;
    if (had) {
      this.sql.exec("UPDATE connections SET label = ? WHERE familyId = ?", clean, familyId);
      this.refreshOffersNow();
    }
    return had;
  }

  /// The agent's display name: the user's name for it, else the client's.
  connectionName(familyId: string): string | null {
    const row = this.sql.exec<{ name: string | null }>(
      "SELECT COALESCE(label, clientName) AS name FROM connections WHERE familyId = ?", familyId,
    ).toArray()[0];
    return row?.name ?? null;
  }

  /// The other token families of one registered client. A client that pairs
  /// again is the same agent, so the new family replaces these.
  otherFamiliesOfClient(clientId: string, keepFamilyId: string): string[] {
    return this.sql.exec<{ familyId: string }>(
      "SELECT familyId FROM connections WHERE clientId = ? AND familyId != ?", clientId, keepFamilyId,
    ).toArray().map((r) => r.familyId);
  }

  /// The agent count: connections used within their refresh lifetime, and
  /// every agent key.
  connectedAgentCount(now = Date.now()): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM connections WHERE lastUsed > ? OR clientId = ?", now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT).one().n;
  }

  /// Every place this account is signed in: app sessions (devices) and MCP
  /// connections (agents). A connection unused for its refresh lifetime has
  /// expired and is left out.
  accessSummary(currentSid: string | null, cap: number | null, now = Date.now()): AccessSummary {
    const devices = this.deviceSummary(cap, now);
    const firstSeen = new Map(this.sql.exec<{ sid: string; firstSeen: number }>("SELECT sid, firstSeen FROM devices").toArray().map((r) => [r.sid, r.firstSeen]));
    const connections = this.sql.exec<{ familyId: string; name: string; clientName: string; scope: string; createdAt: number; lastUsed: number; access: string | null; pausedAt: number | null }>(
      "SELECT familyId, COALESCE(label, clientName) AS name, clientName, scope, createdAt, lastUsed, access, pausedAt FROM connections WHERE lastUsed > ? OR clientId = ? ORDER BY lastUsed DESC", now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT,
    ).toArray();
    // A widget session sits under the device that minted it (#1119), not in
    // its own row. With its parent not in the list, it keeps its own row, so
    // it can still be signed out.
    const links = this.sessions.parents();
    const listed = new Set(devices.map((d) => d.sid));
    const parentOf = (d: { sid: string; client: string | null }): string | null => {
      const link = links.get(d.sid);
      if (!link || !listed.has(link.parentSid) || link.parentSid === d.sid) return null;
      return link.kind === "widgets" || isWidgetClient(d.client) ? link.parentSid : null;
    };
    const widgets = new Map<string, AccessWidgetSession[]>();
    for (const d of devices) {
      const parent = parentOf(d);
      if (parent === null) continue;
      const list = widgets.get(parent) ?? [];
      list.push({ sid: d.sid, client: d.client, firstSeen: firstSeen.get(d.sid) ?? d.lastSeen, lastSeen: d.lastSeen });
      widgets.set(parent, list);
    }
    return {
      devices: devices.filter((d) => parentOf(d) === null).map((d) => ({
        sid: d.sid, client: d.client, firstSeen: firstSeen.get(d.sid) ?? d.lastSeen, lastSeen: d.lastSeen,
        current: d.sid === currentSid, syncing: d.syncing, companion: d.companion,
        widgets: widgets.get(d.sid) ?? [],
      })),
      deviceLimit: cap,
      connections: connections.map((r) => {
        const access = parseAccess(r.access);
        return { id: r.familyId, name: r.name, clientName: r.clientName, scope: r.scope, createdAt: r.createdAt, lastUsed: r.lastUsed, level: levelOf(access.states), access, paused: r.pausedAt !== null };
      }),
      // No plan limits agents (ADR 0075). `limit` stays null for older apps.
      agents: { count: connections.length, limit: null },
    };
  }

  // ---- device slot (docs/SYNC_SUBSCRIPTION_SPEC.md §3, §6.3–§6.4, ADR 0023) ----
  // A device is a session (`sid`). The slot holders are the `cap` live
  // sessions with the newest `slotAt` within the last 14 days. A device that
  // is allowed to sync refreshes its `slotAt`, so with no cap (Plus) the order
  // is "most recently used": a lapsed account keeps the device it used last.

  /// Records one sync call from `sid` and says whether it holds a slot.
  /// A device takes a free slot by itself — including when the previous holder
  /// has not synced for 14 days (spec §6.4 finding 1). It never pushes out an
  /// active holder (that is `claimDeviceSlot`), and an automatic take never
  /// counts against the 24-hour manual move cooldown.
  deviceAccess(sid: string, client: string | null, cap: number | null, now = Date.now(), version: string | null = null, country: string | null = null): { syncing: boolean } {
    return this.ctx.storage.transactionSync(() => {
      this.touchDevice(sid, client, now, version, country);
      const holders = cap === null ? null : this.slotHolders(cap, now);
      const syncing = holders === null || holders.includes(sid) || holders.length < cap!;
      if (syncing) this.sql.exec("UPDATE devices SET slotAt = ? WHERE sid = ?", this.nextSlotAt(now), sid);
      return { syncing };
    });
  }

  /// Moves a slot to `sid` ("sync this device instead"). With a cap of N the
  /// holder used least recently stops syncing; its local data stays.
  /// On a capped plan, manual moves are limited to one per 24 hours (spec §6.4
  /// finding 2). Re-claiming when already syncing or taking an open/expired
  /// slot does not count as a move.
  claimDeviceSlot(
    sid: string,
    client: string | null,
    cap: number | null = null,
    enforce = true,
    now = Date.now(),
  ): { ok: true; moved: boolean; wouldBlock?: boolean } | { ok: false; retryAfterMs: number } {
    return this.ctx.storage.transactionSync(() => {
      this.touchDevice(sid, client, now);
      if (cap !== null) {
        const holders = this.slotHolders(cap, now);
        if (holders.includes(sid) || holders.length < cap) {
          this.sql.exec("UPDATE devices SET slotAt = ? WHERE sid = ?", this.nextSlotAt(now), sid);
          return { ok: true, moved: false };
        }
        const lastMovedAt = this.meta("deviceSlotMovedAt");
        const elapsed = now - lastMovedAt;
        if (lastMovedAt > 0 && elapsed < DEVICE_SLOT_MOVE_COOLDOWN_MS) {
          const retryAfterMs = DEVICE_SLOT_MOVE_COOLDOWN_MS - elapsed;
          if (enforce) return { ok: false, retryAfterMs };
          this.sql.exec("UPDATE devices SET slotAt = ? WHERE sid = ?", this.nextSlotAt(now), sid);
          this.setMeta("deviceSlotMovedAt", now);
          return { ok: true, moved: true, wouldBlock: true };
        }
        this.sql.exec("UPDATE devices SET slotAt = ? WHERE sid = ?", this.nextSlotAt(now), sid);
        this.setMeta("deviceSlotMovedAt", now);
        return { ok: true, moved: true };
      }
      this.sql.exec("UPDATE devices SET slotAt = ? WHERE sid = ?", this.nextSlotAt(now), sid);
      return { ok: true, moved: false };
    });
  }

  /// The devices that synced (plus companion devices such as Orb/Watch), newest first, and which of them hold a slot.
  deviceSummary(cap: number | null, now = Date.now()): { client: string | null; sid: string; lastSeen: number; syncing: boolean; companion: boolean }[] {
    const holders = cap === null ? null : new Set(this.slotHolders(cap, now));
    return this.sql.exec<{ sid: string; client: string | null; lastSeen: number; companion: number }>(
      "SELECT d.sid, d.client, d.lastSeen, d.companion FROM devices d WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.sid = d.sid) ORDER BY d.lastSeen DESC",
    ).toArray().map((r) => ({
      sid: r.sid,
      client: r.client,
      lastSeen: r.lastSeen,
      companion: Boolean(r.companion),
      syncing: Boolean(r.companion) || holders === null || holders.has(r.sid),
    }));
  }

  /// Records a companion device (Orb, Watch) without allocating a sync slot (`slotAt` stays NULL).
  /// On conflict, preserves `devices.companion` so a full app calling companion routes remains non-companion.
  touchCompanionDevice(sid: string, client: string | null, now = Date.now(), version: string | null = null, country: string | null = null): void {
    this.upsertDevice(sid, client, now, version, 1, false, country);
  }

  private touchDevice(sid: string, client: string | null, now: number, version: string | null = null, country: string | null = null): void {
    this.upsertDevice(sid, client, now, version, 0, true, country);
  }

  private upsertDevice(
    sid: string,
    client: string | null,
    now: number,
    version: string | null,
    companion: 0 | 1,
    overwriteCompanion: boolean,
    country: string | null = null,
  ): void {
    const companionUpdate = overwriteCompanion ? ", companion = excluded.companion" : "";
    this.sql.exec(
      `INSERT INTO devices (sid, client, firstSeen, lastSeen, version, companion, country) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sid) DO UPDATE SET lastSeen = excluded.lastSeen, client = COALESCE(excluded.client, devices.client), version = COALESCE(excluded.version, devices.version), country = COALESCE(excluded.country, devices.country)${companionUpdate}`,
      sid, client, now, now, version, companion, country,
    );
    // Every version a device ran, for release adoption on the admin page.
    if (version !== null) {
      this.sql.exec(
        "INSERT INTO device_versions (sid, client, version, firstSeen, lastSeen) VALUES (?, ?, ?, ?, ?) ON CONFLICT(sid, version) DO UPDATE SET lastSeen = excluded.lastSeen, client = COALESCE(excluded.client, device_versions.client)",
        sid, client, version, now, now,
      );
    }
  }

  /// Strictly increasing, so two calls in the same millisecond still order.
  private nextSlotAt(now: number): number {
    const top = this.sql.exec<{ m: number | null }>("SELECT MAX(slotAt) AS m FROM devices").one().m;
    return top === null ? now : Math.max(now, top + 1);
  }

  private slotHolders(cap: number, now = Date.now()): string[] {
    if (cap <= 0) return [];
    const cutoff = now - DEVICE_SLOT_INACTIVE_MS;
    return this.sql.exec<{ sid: string }>(
      "SELECT d.sid FROM devices d WHERE d.slotAt IS NOT NULL AND d.slotAt > ? AND EXISTS (SELECT 1 FROM sessions s WHERE s.sid = d.sid) ORDER BY d.slotAt DESC LIMIT ?",
      cutoff,
      cap,
    ).toArray().map((r) => r.sid);
  }

  // ---- usage counters (connector writes per day, agent runs per month) ----

  addUsage(key: string, n = 1): number {
    const now = Date.now();
    this.sql.exec(
      "INSERT INTO usage (key, count, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = usage.count + excluded.count, updatedAt = excluded.updatedAt",
      key, n, now,
    );
    return this.usageCounts([key])[key];
  }

  usageCounts(keys: string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const k of keys) {
      out[k] = this.sql.exec<{ count: number }>("SELECT count FROM usage WHERE key = ?", k).toArray()[0]?.count ?? 0;
    }
    return out;
  }

  /// What a plan check needs, in one call: the entitlement rows and the
  /// asked-for usage counters.
  planSnapshot(usageKeys: string[]): { entitlements: EntitlementRow[]; usage: Record<string, number> } {
    return { entitlements: this.entitlements(), usage: this.usageCounts(usageKeys) };
  }

  // ---- sync entitlement (docs/SYNC_SUBSCRIPTION_SPEC.md §6) ----

  entitlements(): EntitlementRow[] {
    return this.sql.exec<Record<string, SqlStorageValue>>("SELECT * FROM entitlements ORDER BY id").toArray()
      .map((r) => ({ ...r }) as unknown as EntitlementRow);
  }

  /// Writes one row unless a newer Apple payload already wrote it. `origin`
  /// "app" (a transaction the app posted) never moves a grace or billing-retry
  /// row to expired: the transaction alone cannot see grace or retry, only
  /// Apple's notifications can. Returns whether the row was written.
  putEntitlement(row: Omit<EntitlementRow, "updatedAt">, origin: "app" | "webhook" | "admin"): boolean {
    return this.ctx.storage.transactionSync(() => {
      const cur = this.sql.exec<{ status: string; signedAt: number }>(
        "SELECT status, signedAt FROM entitlements WHERE id = ?", row.id,
      ).toArray()[0];
      if (cur && origin !== "admin") {
        if (cur.signedAt > row.signedAt) return false;
        if (origin === "app" && row.status === "expired" && (cur.status === "grace" || cur.status === "billing_retry")) {
          return false;
        }
      }
      this.sql.exec(
        `INSERT INTO entitlements (id, source, productId, expiresAt, originalTransactionId, status, plan, environment, note, signedAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET source = excluded.source, productId = excluded.productId,
           expiresAt = excluded.expiresAt, originalTransactionId = excluded.originalTransactionId,
           status = excluded.status, plan = excluded.plan, environment = excluded.environment, note = excluded.note,
           signedAt = excluded.signedAt, updatedAt = excluded.updatedAt`,
        row.id, row.source, row.productId, row.expiresAt, row.originalTransactionId, row.status,
        row.plan ?? null, row.environment, row.note, row.signedAt, Date.now(),
      );
      return true;
    });
  }

  deleteEntitlement(id: string): boolean {
    return this.sql.exec("DELETE FROM entitlements WHERE id = ?", id).rowsWritten > 0;
  }

  // ---- lifecycle mails (ADR 0076 decision 6, src/api/lifecycleMails.ts) ----
  // The sent-at stamps and the opt-out live with the account, in `meta`.

  /// The entitlement rows and the mail stamps: what the welcome decides
  /// from. A stamp is null when the mail was never sent.
  lifecycleState(): { entitlements: EntitlementRow[]; stamps: LifecycleStamps } {
    const at = (key: string) => {
      const row = this.sql.exec<{ value: number }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
      return row ? row.value : null;
    };
    return {
      entitlements: this.entitlements(),
      stamps: {
        welcome: at(LIFECYCLE_META.welcome),
        optOut: at(LIFECYCLE_META.optOut),
      },
    };
  }

  /// Stamps one mail as sent. False when it was stamped before: the caller
  /// sends only on true, so each mail goes at most once per account.
  takeLifecycleMail(kind: keyof typeof LIFECYCLE_META, now = Date.now()): boolean {
    return this.sql.exec("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)", LIFECYCLE_META[kind], now).rowsWritten > 0;
  }

  /// The verified address a provider sign-in (Apple, Google, Microsoft) gave
  /// (ADR 0043 amendment, 2026-12-09). Used only for the lifecycle mails.
  /// One row; the newest sign-in wins. Account deletion empties it with the
  /// rest of the store.
  setMailAddress(email: string, provider: string, now = Date.now()): void {
    this.sql.exec(
      "INSERT INTO mail_address (id, email, provider, updatedAt) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET email = excluded.email, provider = excluded.provider, updatedAt = excluded.updatedAt",
      email, provider, now,
    );
  }

  mailAddress(): string | null {
    return this.sql.exec<{ email: string }>("SELECT email FROM mail_address WHERE id = 1").toArray()[0]?.email ?? null;
  }

  /// The one-line unsubscribe from mails about the plan. No mail reads it
  /// since the trial mails went (ADR 0091 §4); links in older mails still
  /// work.
  optOutOfLifecycleMails(now = Date.now()): void {
    this.sql.exec("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)", LIFECYCLE_META.optOut, now);
  }

  // ---- retention (#263, src/store/retentionRules.ts, src/api/retention.ts) ----

  /// The warning and deletion stamps of the retention sweep, in ms.
  retentionStamps(): RetentionStamps {
    const out = { ...NO_RETENTION_STAMPS };
    for (const [field, key] of Object.entries(RETENTION_META) as [keyof RetentionStamps, string][]) {
      const row = this.sql.exec<{ value: number }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
      out[field] = row ? row.value : null;
    }
    return out;
  }

  /// Writes the given stamps; null removes one.
  setRetentionStamps(stamps: Partial<RetentionStamps>): void {
    for (const [field, value] of Object.entries(stamps) as [keyof RetentionStamps, number | null][]) {
      if (value === null) this.sql.exec("DELETE FROM meta WHERE key = ?", RETENTION_META[field]);
      else this.setMeta(RETENTION_META[field], value);
    }
  }

  // ---- admin summary (ADR 0043, src/admin/accounts.ts) ----

  /// Counts, dates and plan rows for the admin page. Never content: no titles,
  /// no notes, no file names, and no name the user typed (an agent shows its
  /// client's registered name, not the user's label). Null = an empty store.
  accountSummary(now = Date.now()): AccountSummary | null {
    const count = (query: string, ...args: SqlStorageValue[]) => this.sql.exec<{ n: number }>(query, ...args).one().n;
    const tasks = "SELECT COUNT(*) AS n FROM tasks WHERE deletedAt IS NULL AND COALESCE(kind, '') != 'heading' AND status";
    const devices = this.sql.exec<{ client: string | null; version: string | null; firstSeen: number; lastSeen: number; country: string | null }>(
      "SELECT client, version, firstSeen, lastSeen, country FROM devices d WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.sid = d.sid) ORDER BY lastSeen DESC",
    ).toArray().map((r) => ({ ...r }));
    const agents = this.sql.exec<{ client: string; since: number; lastUsed: number }>(
      "SELECT clientName AS client, createdAt AS since, lastUsed FROM connections WHERE lastUsed > ? OR clientId = ? ORDER BY lastUsed DESC", now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT,
    ).toArray().map((r) => ({ ...r }));
    const entitlements = this.entitlements().map((r) => ({
      id: r.id, source: r.source, productId: r.productId, expiresAt: r.expiresAt, status: r.status,
      plan: r.plan ?? null, environment: r.environment, signedAt: r.signedAt,
    }));
    const openTasks = count(`${tasks} = 'open'`);
    const closedTasks = count(`${tasks} != 'open'`);
    const signedIn = this.hasAppSession();
    if (!signedIn && openTasks + closedTasks === 0 && entitlements.length === 0 && agents.length === 0) return null;
    const first = this.sql.exec<{ at: string | null }>("SELECT MIN(at) AS at FROM changes").one().at;
    const last = this.sql.exec<{ at: string }>("SELECT at FROM changes ORDER BY rev DESC LIMIT 1").toArray()[0]?.at ?? null;
    const starts = [
      first ? Date.parse(first) : 0,
      ...devices.map((d) => d.firstSeen),
      ...agents.map((a) => a.since),
      ...entitlements.filter((e) => e.source === "trial").map((e) => e.signedAt),
    ].filter((t) => t > 0);
    return {
      firstSeen: starts.length ? Math.min(...starts) : null,
      lastChangeAt: last ? Date.parse(last) : null,
      signedIn,
      openTasks,
      closedTasks,
      projects: count("SELECT COUNT(*) AS n FROM projects WHERE deletedAt IS NULL"),
      areas: count("SELECT COUNT(*) AS n FROM areas WHERE deletedAt IS NULL"),
      sharedProjects: this.shares.list().length,
      files: count("SELECT COUNT(*) AS n FROM attachments WHERE deletedAt IS NULL AND uploadedAt IS NOT NULL"),
      fileBytes: this.attachmentBytes(),
      devices,
      versions: this.sql.exec<{ client: string | null; version: string; firstSeen: number; lastSeen: number }>(
        "SELECT client, version, firstSeen, lastSeen FROM device_versions WHERE lastSeen > ? ORDER BY firstSeen", now - 90 * DAY_MS,
      ).toArray().map((r) => ({ ...r })),
      agents,
      agentChangesWeek: count("SELECT COUNT(*) AS n FROM changes WHERE actor LIKE 'mcp:%' AND at > ?", new Date(now - 7 * DAY_MS).toISOString()),
      webhooks: count("SELECT COUNT(*) AS n FROM agent_webhooks WHERE enabled = 1"),
      failingWebhooks: count("SELECT COUNT(*) AS n FROM agent_webhooks WHERE enabled = 1 AND failureCount > 0"),
      entitlements,
      ...this.weekCounts(now),
      loopDays: this.stats.loopDays(new Date(now - (LOOP_DAYS + 1) * DAY_MS).toISOString().slice(0, 10)),
      ...(signedIn ? { appearance: appearanceFromSettings((key) => this.readSetting(key)) } : {}),
    };
  }

  // ---- measured use (ADR 0064 §7, docs/BETA_ONBOARDING_SPEC.md §7) ----
  //
  // Content-free: every reading below is a time or a count. A "user" write is
  // one an app session made (`app:`); agents (`mcp:`), the server
  // (`system:`) and the other members of a shared project (`member:`) are
  // not the user.

  /// The task changes the user made, oldest first, with their diffs.
  private userTaskChanges(since: string | null = null): { rev: number; id: string; op: string; at: string; diff: ChangeDiff }[] {
    const rows = this.sql.exec<{ rev: number; id: string; op: string; at: string; diff: string }>(
      `SELECT rev, id, op, at, diff FROM changes WHERE entity = 'task' AND actor LIKE 'app:%' AND diff IS NOT NULL${since ? " AND at >= ?" : ""} ORDER BY rev`,
      ...(since ? [since] : []),
    ).toArray();
    return rows.map((r) => ({ rev: r.rev, id: r.id, op: r.op, at: r.at, diff: JSON.parse(r.diff) as ChangeDiff }));
  }

  /// The diff of a task's insert: its first change, when that change is an
  /// insert (the log keeps a year, so an older task has none).
  private insertDiff(taskId: string): ChangeDiff | null {
    const r = this.sql.exec<{ op: string; diff: string | null }>(
      "SELECT op, diff FROM changes WHERE entity = 'task' AND id = ? ORDER BY rev LIMIT 1", taskId,
    ).toArray()[0];
    if (!r?.diff || r.op !== "upsert") return null;
    const diff = JSON.parse(r.diff) as ChangeDiff;
    return isInsert(diff) ? diff : null;
  }

  /// Times of the user's own new tasks (not headings, not imports), the
  /// tasks they completed and the tasks they moved to Today.
  private userTaskMoments(since: string | null, exclude: Set<string>): { added: number[]; done: number[]; movedToday: number[] } {
    const out = { added: [] as number[], done: [] as number[], movedToday: [] as number[] };
    const skip = new Set<string>();
    for (const id of this.sql.exec<{ id: string }>("SELECT id FROM tasks WHERE kind = 'heading' OR addedVia = 'import'").toArray().map((r) => r.id)) skip.add(id);
    for (const c of this.userTaskChanges(since)) {
      if (exclude.has(c.id) || c.op !== "upsert") continue;
      const at = Date.parse(c.at);
      if (isInsert(c.diff)) {
        if (!skip.has(c.id)) out.added.push(at);
        continue;
      }
      if (becomes(c.diff, "status", (v) => v === "done")) out.done.push(at);
      if (becomes(c.diff, "today", (v) => v === true)) out.movedToday.push(at);
    }
    return out;
  }

  /// When each completed agent loop closed: a task an agent worked (a write
  /// by an `mcp:` actor, a claim included), where a provider question got a
  /// user answer, and the user set a done end state (Accept in Review).
  private agentLoopTimes(exclude: Set<string>): number[] {
    const closed = new Map<string, number>();
    for (const r of this.sql.exec<{ id: string; at: string; diff: string }>(
      "SELECT id, at, diff FROM changes WHERE entity = 'convo' AND actor LIKE 'app:%' AND diff LIKE '%\"endState\"%' ORDER BY rev",
    ).toArray()) {
      if (exclude.has(r.id) || closed.has(r.id)) continue;
      if (becomes(JSON.parse(r.diff) as ChangeDiff, "endState", (v) => typeof v === "string" && DONE_END_STATES.has(v))) closed.set(r.id, Date.parse(r.at));
    }
    const out: number[] = [];
    for (const [id, at] of closed) {
      const worked = this.sql.exec("SELECT 1 FROM changes WHERE actor LIKE 'mcp:%' AND (id = ? OR id LIKE ?) LIMIT 1", id, `${id}:%`).toArray().length > 0;
      if (!worked) continue;
      const answered = this.sql.exec(
        `SELECT 1 FROM turns p WHERE p.taskId = ? AND p.role = 'provider' AND p.question IS NOT NULL
           AND EXISTS (SELECT 1 FROM turns u WHERE u.taskId = p.taskId AND u.role = 'user' AND u.seq > p.seq) LIMIT 1`, id,
      ).toArray().length > 0;
      if (answered) out.push(at);
    }
    return out;
  }

  /// The product-wide week (accountSummary): loops and the user's own
  /// adds, completions and moves to Today in the last 7 days.
  private weekCounts(now: number, exclude: Set<string> = new Set()) {
    const since = now - 7 * DAY_MS;
    const m = this.userTaskMoments(new Date(since).toISOString(), exclude);
    return {
      agentLoops7d: this.agentLoopTimes(exclude).filter((t) => t >= since).length,
      userTasksAdded7d: m.added.length,
      userTasksDone7d: m.done.length,
      userMovedToday7d: m.movedToday.length,
    };
  }

  /// What a beta tester did (ADR 0064): per item of registry/beta.json the
  /// first time the account did it, or null, from its own rows. The seeded
  /// beta project and its tasks never count. `ticked`: the seeded task of
  /// the item is done. The rules are in docs/BETA_ONBOARDING_SPEC.md §7.
  betaUsage(input: { seededTaskIds: Record<string, string>; seededProjectId: string | null; joinedAt: number; now?: number }): BetaUsage {
    const now = input.now ?? Date.now();
    const seeded = new Set(Object.values(input.seededTaskIds));
    const notSeeded = (col: string) => seeded.size ? ` AND ${col} NOT IN (${[...seeded].map(() => "?").join(", ")})` : "";
    const seededArgs = [...seeded];
    const first = (...times: (number | null | undefined)[]): number | null => {
      const ok = times.filter((t): t is number => typeof t === "number" && Number.isFinite(t));
      return ok.length ? Math.min(...ok) : null;
    };
    const ms = (v: unknown) => (typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : null);
    const one = <T extends SqlStorageValue>(query: string, ...args: SqlStorageValue[]) => (this.sql.exec<{ v: SqlStorageValue }>(query, ...args).toArray()[0]?.v ?? null) as T | null;

    // inbox-today: a task made with no area, project or Today that the user
    // later gave one of them.
    let inboxToday: number | null = null;
    const inboxBorn = new Map<string, boolean>();
    for (const c of this.userTaskChanges()) {
      if (seeded.has(c.id) || c.op !== "upsert" || isInsert(c.diff)) continue;
      const filed = becomes(c.diff, "today", (v) => v === true) || becomes(c.diff, "area", Boolean) || becomes(c.diff, "project", Boolean);
      if (!filed) continue;
      if (!inboxBorn.has(c.id)) {
        const born = this.insertDiff(c.id);
        inboxBorn.set(c.id, !!born && !born.area?.[1] && !born.project?.[1] && born.today?.[1] !== true);
      }
      if (inboxBorn.get(c.id)) { inboxToday = Date.parse(c.at); break; }
    }

    const doAt = ms(one<string>(`SELECT MIN(startedAt) AS v FROM do_sessions WHERE 1 = 1${notSeeded("taskId")}`, ...seededArgs));
    const secondDevice = one<number>("SELECT firstSeen AS v FROM devices d WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.sid = d.sid) ORDER BY firstSeen LIMIT 1 OFFSET 1");

    let fadeDropped: number | null = null;
    for (const r of this.sql.exec<{ id: string; at: string; diff: string }>(
      "SELECT id, at, diff FROM changes WHERE entity = 'task' AND diff LIKE '%\"dropReason\"%' ORDER BY rev",
    ).toArray()) {
      if (seeded.has(r.id)) continue;
      if (becomes(JSON.parse(r.diff) as ChangeDiff, "dropReason", (v) => v === "faded")) { fadeDropped = Date.parse(r.at); break; }
    }
    const fadeRow = ms(one<string>(`SELECT MIN(COALESCE(completedAt, updatedAt)) AS v FROM tasks WHERE dropReason = 'faded'${notSeeded("id")}`, ...seededArgs));
    const fadeSwept = ms(this.readSetting("fadeSweptAt"));

    const agentAt = one<number>("SELECT MIN(createdAt) AS v FROM connections");

    let reviewStop: number | null = null;
    for (const r of this.sql.exec<{ entity: string; id: string; at: string; diff: string }>(
      `SELECT entity, id, at, diff FROM changes WHERE actor LIKE 'app:%' AND diff IS NOT NULL
         AND ((entity = 'convo' AND (diff LIKE '%"endState"%' OR diff LIKE '%"stoppedAt"%')) OR (entity = 'setting' AND id = 'agentsPaused'))
       ORDER BY rev`,
    ).toArray()) {
      if (seeded.has(r.id)) continue;
      const d = JSON.parse(r.diff) as ChangeDiff;
      const hit = r.entity === "setting"
        ? becomes(d, "value", (v) => v === true)
        : (d.endState?.[0] === "needs_verify" && d.endState[1] !== "needs_verify") || becomes(d, "stoppedAt", Boolean);
      if (hit) { reviewStop = Date.parse(r.at); break; }
    }
    const stopped = ms(one<string>(`SELECT MIN(stoppedAt) AS v FROM convos WHERE stoppedAt IS NOT NULL${notSeeded("id")}`, ...seededArgs));

    // discuss: the user spoke in a thread the app's own model runs (a
    // provider turn that is not a connected agent's).
    const discuss = ms(one<string>(
      `SELECT MIN(u.ts) AS v FROM turns u WHERE u.role = 'user'${notSeeded("u.taskId")}
         AND EXISTS (SELECT 1 FROM turns p WHERE p.taskId = u.taskId AND p.role = 'provider' AND COALESCE(p.provider, '') != 'claude')`,
      ...seededArgs,
    ));

    const addedVia = (ways: string[]) => ms(one<string>(
      `SELECT MIN(COALESCE(createdAt, updatedAt)) AS v FROM tasks WHERE addedVia IN (${ways.map(() => "?").join(", ")})${notSeeded("id")}`,
      ...ways, ...seededArgs,
    ));

    const did: Record<string, number | null> = {
      "inbox-today": inboxToday,
      do: first(doAt),
      "second-device": first(secondDevice),
      fade: first(fadeSwept, fadeDropped, fadeRow),
      "connect-agent": first(agentAt),
      "review-stop": first(reviewStop, stopped),
      discuss: first(discuss),
      "move-in": addedVia(["import"]),
      siri: addedVia(["shortcut"]),
      capture: addedVia(["quick_entry", "quick_add", "share"]),
    };

    const ticked: Record<string, boolean> = {};
    for (const [item, taskId] of Object.entries(input.seededTaskIds)) {
      ticked[item] = one<string>("SELECT status AS v FROM tasks WHERE id = ? AND deletedAt IS NULL", taskId) === "done";
    }

    // Active days: distinct UTC days with a user change, the seeded beta
    // rows and settings left out, and so are writes of the fade clock alone
    // (the app writes those by itself).
    const weekDays = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
    for (const r of this.sql.exec<{ entity: string; id: string; fields: string | null; at: string }>(
      "SELECT entity, id, fields, at FROM changes WHERE actor LIKE 'app:%' AND entity != 'setting' AND at >= ? AND at < ? ORDER BY rev",
      new Date(input.joinedAt).toISOString(), new Date(input.joinedAt + 28 * DAY_MS).toISOString(),
    ).toArray()) {
      const owner = r.id.split(":")[0];
      if (seeded.has(owner) || r.id === input.seededProjectId) continue;
      const fields = r.fields ? (JSON.parse(r.fields) as string[]) : null;
      if (fields?.length && fields.every((f) => f === "fadedAt" || f === "touchedAt")) continue;
      const at = Date.parse(r.at);
      const week = Math.floor((at - input.joinedAt) / (7 * DAY_MS));
      const day = r.at.slice(0, 10);
      if (week >= 0 && week < 4 && !weekDays[week].has(day)) weekDays[week].set(day, at);
    }
    const week1 = [...weekDays[0].values()].sort((a, b) => a - b);

    const all = this.userTaskMoments(null, seeded);
    const loops = this.agentLoopTimes(seeded);
    const week = this.weekCounts(now, seeded);
    return {
      did,
      ticked,
      activeDays: { w1: weekDays[0].size, w2: weekDays[1].size, w4: weekDays[3].size },
      week1ThirdDayAt: week1[2] ?? null,
      loops: { total: loops.length, week: week.agentLoops7d },
      week: { added: week.userTasksAdded7d, done: week.userTasksDone7d, movedToday: week.userMovedToday7d },
      firstTaskAt: first(...all.added),
      firstDoneAt: first(...all.done),
    };
  }

  // ---- private read-only iCal feed (docs/TASK_TIMES_AND_ICAL_SPEC.md §3, #166) ----

  getIcalFeed(): { token: string; tokenHash: string; scope: "all" | "timed"; createdAt: string; updatedAt: string } | null {
    const row = this.sql.exec<{
      token: string; tokenHash: string; scope: string; createdAt: string; updatedAt: string;
    }>("SELECT token, tokenHash, scope, createdAt, updatedAt FROM ical_feed WHERE id = 1").toArray()[0];
    if (!row) return null;
    return {
      token: row.token,
      tokenHash: row.tokenHash,
      scope: row.scope === "timed" ? "timed" : "all",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  setIcalFeed(
    token: string,
    tokenHash: string,
    scope: "all" | "timed",
  ): {
    prevTokenHash: string | null;
    feed: { token: string; tokenHash: string; scope: "all" | "timed"; createdAt: string; updatedAt: string };
  } {
    const now = new Date().toISOString();
    return this.ctx.storage.transactionSync(() => {
      const prev = this.sql.exec<{ tokenHash: string }>(
        "SELECT tokenHash FROM ical_feed WHERE id = 1",
      ).toArray()[0];
      this.sql.exec(
        `INSERT INTO ical_feed (id, token, tokenHash, scope, createdAt, updatedAt)
         VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET token = excluded.token, tokenHash = excluded.tokenHash,
           scope = excluded.scope, createdAt = excluded.createdAt, updatedAt = excluded.updatedAt`,
        token, tokenHash, scope, now, now,
      );
      return {
        prevTokenHash: prev?.tokenHash ?? null,
        feed: { token, tokenHash, scope, createdAt: now, updatedAt: now },
      };
    });
  }

  setIcalScope(
    scope: "all" | "timed",
  ): { token: string; tokenHash: string; scope: "all" | "timed"; createdAt: string; updatedAt: string } | null {
    const now = new Date().toISOString();
    return this.ctx.storage.transactionSync(() => {
      const cur = this.getIcalFeed();
      if (!cur) return null;
      this.sql.exec("UPDATE ical_feed SET scope = ?, updatedAt = ? WHERE id = 1", scope, now);
      return { ...cur, scope, updatedAt: now };
    });
  }

  deleteIcalFeed(): { prevTokenHash: string | null } {
    return this.ctx.storage.transactionSync(() => {
      const prev = this.sql.exec<{ tokenHash: string }>(
        "SELECT tokenHash FROM ical_feed WHERE id = 1",
      ).toArray()[0];
      this.sql.exec("DELETE FROM ical_feed WHERE id = 1");
      return { prevTokenHash: prev?.tokenHash ?? null };
    });
  }

  readIcalSnapshot(tokenHash: string): {
    rev: number;
    scope: "all" | "timed";
    homeTimezone: string | null;
    tasks: IcalTask[];
  } | null {
    const row = this.sql.exec<{ tokenHash: string; scope: string }>(
      "SELECT tokenHash, scope FROM ical_feed WHERE id = 1",
    ).toArray()[0];
    if (!row || row.tokenHash !== tokenHash) return null;
    const tzRaw = this.readSetting("homeTimezone");
    const homeTimezone = typeof tzRaw === "string" && tzRaw.trim() ? tzRaw.trim() : null;
    const tasks = this.sql.exec<{
      id: string;
      title: string | null;
      notes: string | null;
      status: string | null;
      kind: string | null;
      scheduled: string | null;
      startTime: string | null;
      durationMinutes: number | null;
      timeZone: string | null;
      deadline: string | null;
      rev: number | null;
    }>(
      `SELECT id, title, notes, status, kind, scheduled, startTime, durationMinutes, timeZone, deadline, rev
       FROM tasks
       WHERE deletedAt IS NULL AND status = 'open' AND (kind IS NULL OR kind != 'heading')
         AND (scheduled IS NOT NULL OR deadline IS NOT NULL)
       ORDER BY scheduled IS NULL, scheduled, startTime IS NULL, startTime, deadline IS NULL, deadline, id`,
    ).toArray().map((r): IcalTask => ({
      id: r.id,
      title: r.title,
      notes: r.notes,
      status: r.status,
      kind: r.kind,
      scheduled: r.scheduled,
      startTime: r.startTime,
      durationMinutes: r.durationMinutes,
      timeZone: r.timeZone,
      deadline: r.deadline,
      rev: r.rev,
    }));
    return {
      rev: this.meta("rev"),
      scope: row.scope === "timed" ? "timed" : "all",
      homeTimezone,
      tasks,
    };
  }

  // ---- subscribed calendar sources (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #253) ----
  // Stores ONLY source metadata + AES-256-GCM encrypted URL. Never stores events.

  listCalendarSources(): CalendarSourcePublic[] {
    return this.sql.exec<{
      id: string;
      title: string;
      color: string | null;
      createdAt: string;
      updatedAt: string;
    }>(
      "SELECT id, title, color, createdAt, updatedAt FROM calendar_sources ORDER BY createdAt ASC, id ASC",
    ).toArray().map((r) => ({
      id: r.id,
      title: r.title,
      color: r.color ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  createCalendarSource(input: {
    id: string;
    title: string;
    urlCiphertext: string;
    urlHash: string;
    color: string | null;
  }): { ok: true; source: CalendarSourcePublic } | { ok: false; reason: "limit_reached" | "duplicate" } {
    const now = new Date().toISOString();
    return this.ctx.storage.transactionSync(() => {
      const dup = this.sql.exec<{ id: string }>(
        "SELECT id FROM calendar_sources WHERE urlHash = ?",
        input.urlHash,
      ).toArray()[0];
      if (dup) return { ok: false as const, reason: "duplicate" as const };

      const count = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM calendar_sources").one().n;
      if (count >= MAX_CALENDAR_SOURCES) {
        return { ok: false as const, reason: "limit_reached" as const };
      }

      this.sql.exec(
        `INSERT INTO calendar_sources (id, title, urlCiphertext, urlHash, color, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        input.id,
        input.title,
        input.urlCiphertext,
        input.urlHash,
        input.color,
        now,
        now,
      );
      return {
        ok: true as const,
        source: {
          id: input.id,
          title: input.title,
          color: input.color,
          createdAt: now,
          updatedAt: now,
        },
      };
    });
  }

  updateCalendarSource(
    id: string,
    patch: { title?: string; color?: string | null },
  ): CalendarSourcePublic | null {
    const now = new Date().toISOString();
    return this.ctx.storage.transactionSync(() => {
      const cur = this.sql.exec<{
        id: string;
        title: string;
        color: string | null;
        createdAt: string;
      }>(
        "SELECT id, title, color, createdAt FROM calendar_sources WHERE id = ?",
        id,
      ).toArray()[0];
      if (!cur) return null;
      const nextTitle = patch.title !== undefined ? patch.title : cur.title;
      const nextColor = patch.color !== undefined ? patch.color : cur.color;
      this.sql.exec(
        "UPDATE calendar_sources SET title = ?, color = ?, updatedAt = ? WHERE id = ?",
        nextTitle,
        nextColor,
        now,
        id,
      );
      return {
        id: cur.id,
        title: nextTitle,
        color: nextColor ?? null,
        createdAt: cur.createdAt,
        updatedAt: now,
      };
    });
  }

  deleteCalendarSource(id: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      return this.sql.exec("DELETE FROM calendar_sources WHERE id = ?", id).rowsWritten > 0;
    });
  }

  readCalendarFetchContext(): {
    sources: CalendarSourceRecord[];
    hiddenTitles: string[];
    homeTimezone: string | null;
  } {
    const sources = this.sql.exec<{
      id: string;
      title: string;
      urlCiphertext: string;
      color: string | null;
      createdAt: string;
      updatedAt: string;
    }>(
      "SELECT id, title, urlCiphertext, color, createdAt, updatedAt FROM calendar_sources ORDER BY createdAt ASC, id ASC",
    ).toArray().map((r) => ({
      id: r.id,
      title: r.title,
      urlCiphertext: r.urlCiphertext,
      color: r.color ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
    const hiddenRaw = this.readSetting("calendarHiddenTitles");
    const hiddenTitles = Array.isArray(hiddenRaw)
      ? hiddenRaw.filter((v): v is string => typeof v === "string")
      : [];
    const tzRaw = this.readSetting("homeTimezone");
    const homeTimezone = typeof tzRaw === "string" && tzRaw.trim() ? tzRaw.trim() : null;
    return { sources, hiddenTitles, homeTimezone };
  }

  // ---- account move: copy (docs/CLOUDFLARE_ACCOUNT_MOVE.md, ADR 0018) ----
  // Cloudflare cannot move Durable Object data between accounts. These
  // methods copy every table row for row, so rev, ids and the change log keep
  // their values and client cursors stay valid. Admin routes only.

  /// The store's own tables. Names come from sqlite_master, never from input.
  private copyTables(): string[] {
    return this.sql.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    ).toArray().map((r) => r.name);
  }

  /// Row count per table. The move compares this before and after the copy.
  copySnapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const t of this.copyTables()) {
      out[t] = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t}"`).one().n;
    }
    return out;
  }

  /// One page of rows in rowid order. `after` is the last rowid of the
  /// previous page (0 for the first). Fails on a BLOB value: no table stores
  /// one, and silently dropping bytes would corrupt the copy.
  copyExport(table: string, after: number, limit: number): { rows: Record<string, unknown>[]; next: number | null } {
    if (!this.copyTables().includes(table)) throw new Error(`unknown table ${table}`);
    const n = Math.max(1, Math.min(limit, 1000));
    const raw = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT rowid AS _rowid, * FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT ?`, after, n,
    ).toArray();
    let last = after;
    const rows = raw.map((r) => {
      const { _rowid, ...row } = r;
      last = Number(_rowid);
      for (const [k, v] of Object.entries(row)) {
        if (v !== null && typeof v === "object") throw new Error(`binary value in ${table}.${k}`);
      }
      return row;
    });
    return { rows, next: raw.length === n ? last : null };
  }

  /// Starts an import. Refuses a store that already holds data, so an import
  /// can never overwrite a live account.
  copyImportBegin(): { ok: true } | { ok: false; reason: "not_empty" } {
    for (const t of this.copyTables()) {
      if (t === "meta") continue;
      if (this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t}"`).one().n > 0) return { ok: false, reason: "not_empty" };
    }
    if (this.meta("rev") !== 0) return { ok: false, reason: "not_empty" };
    this.setMeta("copyImporting", 1);
    return { ok: true };
  }

  /// Writes one page of rows. Column names must exist in the table.
  copyImport(table: string, rows: Record<string, unknown>[]): number {
    if (this.meta("copyImporting") !== 1) throw new Error("import not started");
    if (!this.copyTables().includes(table)) throw new Error(`unknown table ${table}`);
    const cols = new Set(
      this.sql.exec<{ name: string }>(`PRAGMA table_info("${table}")`).toArray().map((r) => r.name),
    );
    this.ctx.storage.transactionSync(() => {
      for (const row of rows) {
        const keys = Object.keys(row);
        if (keys.length === 0) throw new Error("empty row");
        for (const k of keys) if (!cols.has(k)) throw new Error(`unknown column ${table}.${k}`);
        const values = keys.map((k) => {
          const v = row[k];
          if (v === null || typeof v === "string" || typeof v === "number") return v;
          throw new Error(`unsupported value in ${table}.${k}`);
        });
        this.sql.exec(
          `INSERT OR REPLACE INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
          ...values,
        );
      }
    });
    return rows.length;
  }

  /// Ends the import. The copied meta table brings the rev counter with it.
  copyImportEnd(): Record<string, number> {
    this.sql.exec("DELETE FROM meta WHERE key = 'copyImporting'");
    return this.copySnapshot();
  }

  // ---- agent wake webhooks (docs/TASK_FACTORY_SPEC.md §8, issue #5) ----

  listAgentWebhooks(): AgentWebhookPublic[] {
    return this.sql.exec<{
      id: string; url: string; enabled: number; createdAt: string;
      lastDeliveredAt: string | null; lastStatus: number | null; failureCount: number;
      connectionId: string | null;
    }>(
      "SELECT id, url, enabled, createdAt, lastDeliveredAt, lastStatus, failureCount, connectionId FROM agent_webhooks ORDER BY createdAt DESC, id",
    ).toArray().map((r) => ({
      id: r.id,
      url: r.url,
      enabled: r.enabled !== 0,
      createdAt: r.createdAt,
      lastDeliveredAt: r.lastDeliveredAt,
      lastStatus: r.lastStatus,
      failureCount: r.failureCount,
      connectionId: r.connectionId ?? null,
    }));
  }

  createAgentWebhook(
    url: string,
    secret: string,
    enabled = true,
    connectionId: string | null = null,
  ):
    | { ok: true; webhook: AgentWebhookCreated }
    | { ok: false; reason: "limit_reached" | "unknown_connection" } {
    return this.ctx.storage.transactionSync(() => {
      if (connectionId !== null) {
        const exists = this.sql.exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM connections WHERE familyId = ?",
          connectionId,
        ).one().n > 0;
        if (!exists) return { ok: false as const, reason: "unknown_connection" as const };
      }
      const count = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM agent_webhooks").one().n;
      if (count >= MAX_AGENT_WEBHOOKS) return { ok: false as const, reason: "limit_reached" as const };
      const id = `wh_${randomId(12)}`;
      const createdAt = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO agent_webhooks (id, url, secret, enabled, createdAt, lastDeliveredAt, lastStatus, failureCount, connectionId) VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, ?)",
        id, url, secret, enabled ? 1 : 0, createdAt, connectionId,
      );
      return {
        ok: true as const,
        webhook: {
          id,
          url,
          secret,
          enabled,
          createdAt,
          lastDeliveredAt: null,
          lastStatus: null,
          failureCount: 0,
          connectionId,
        },
      };
    });
  }

  deleteAgentWebhook(id: string): boolean {
    let runsChanged = false;
    const deleted = this.ctx.storage.transactionSync(() => {
      const affected = this.sql.exec<{ runId: string | null }>(
        "SELECT DISTINCT runId FROM agent_webhook_outbox WHERE webhookId = ? AND runId IS NOT NULL",
        id,
      ).toArray();
      this.sql.exec("DELETE FROM agent_webhook_outbox WHERE webhookId = ?", id);
      const removed = this.sql.exec("DELETE FROM agent_webhooks WHERE id = ?", id).rowsWritten > 0;
      const nowMs = Date.now();
      for (const { runId } of affected) {
        if (runId && this.runLog.recordDeliveryFailed(runId, null, "webhook_disabled", nowMs)) {
          runsChanged = true;
        }
      }
      return removed;
    });
    if (runsChanged) this.broadcast(this.meta("rev"));
    return deleted;
  }

  /// Deletes every webhook belonging to `connectionId` and its queued outbox rows (#1820).
  private deleteWebhooksForConnection(connectionId: string): boolean {
    const hookIds = this.sql.exec<{ id: string }>(
      "SELECT id FROM agent_webhooks WHERE connectionId = ?",
      connectionId,
    ).toArray().map((r) => r.id);
    if (hookIds.length === 0) return false;
    const marks = hookIds.map(() => "?").join(", ");
    const affected = this.sql.exec<{ runId: string | null }>(
      `SELECT DISTINCT runId FROM agent_webhook_outbox WHERE webhookId IN (${marks}) AND runId IS NOT NULL`,
      ...hookIds,
    ).toArray();
    this.sql.exec(`DELETE FROM agent_webhook_outbox WHERE webhookId IN (${marks})`, ...hookIds);
    this.sql.exec("DELETE FROM agent_webhooks WHERE connectionId = ?", connectionId);
    let runsChanged = false;
    const nowMs = Date.now();
    for (const { runId } of affected) {
      if (runId && this.runLog.recordDeliveryFailed(runId, null, "webhook_disabled", nowMs)) {
        runsChanged = true;
      }
    }
    return runsChanged;
  }

  /// Allowed areas for a wake-stream session id (`null` = all lists).
  /// App sessions and connections with `areas: null` see all lists.
  private streamAreasFor(sid: string | null): string[] | null {
    if (!sid) return null;
    return this.connectionAccess(sid)?.areas ?? null;
  }

  private sessionIdOfWebSocket(ws: WebSocket): string | null {
    const tag = this.ctx.getTags(ws).find((t) => t.startsWith(SESSION_TAG_PREFIX));
    return tag ? tag.slice(SESSION_TAG_PREFIX.length) : null;
  }

  /// True when a webhook may receive `ev` right now (#1820).
  /// Unbound webhooks (`connectionId === null`) continue to receive all events;
  /// a webhook bound to a missing connection fails closed.
  private webhookEventAllowed(
    connectionId: string | null,
    ev: AgentEvent,
    taskAreas: Readonly<Record<string, string | null>>,
  ): boolean {
    if (!connectionId) return true;
    const access = this.connectionAccess(connectionId);
    if (!access) return false;
    return agentEventVisible(ev, access.areas, taskAreas);
  }

  private nextWebhookOutboxAt(): number | null {
    const row = this.sql.exec<{ nextAt: number | null }>(
      "SELECT MIN(nextAt) AS nextAt FROM agent_webhook_outbox",
    ).one();
    return row.nextAt;
  }

  private recordAgentWebhookAttempt(id: string, status: number, deliveredAt: string): void {
    this.sql.exec(
      "UPDATE agent_webhooks SET lastDeliveredAt = ?, lastStatus = ? WHERE id = ?",
      deliveredAt, status, id,
    );
  }

  private recordAgentWebhookDelivery(id: string, status: number, ok: boolean, deliveredAt: string): void {
    if (ok) {
      this.sql.exec(
        "UPDATE agent_webhooks SET lastDeliveredAt = ?, lastStatus = ?, failureCount = 0 WHERE id = ?",
        deliveredAt, status, id,
      );
      return;
    }
    this.sql.exec(
      "UPDATE agent_webhooks SET lastDeliveredAt = ?, lastStatus = ?, failureCount = failureCount + 1 WHERE id = ?",
      deliveredAt, status, id,
    );
    const row = this.sql.exec<{ failureCount: number; enabled: number }>(
      "SELECT failureCount, enabled FROM agent_webhooks WHERE id = ?",
      id,
    ).toArray()[0];
    if (row && row.enabled !== 0 && row.failureCount >= this.webhookDisableAfterFailures) {
      const affected = this.sql.exec<{ runId: string | null }>(
        "SELECT DISTINCT runId FROM agent_webhook_outbox WHERE webhookId = ? AND runId IS NOT NULL",
        id,
      ).toArray();
      this.sql.exec("UPDATE agent_webhooks SET enabled = 0 WHERE id = ?", id);
      this.sql.exec("DELETE FROM agent_webhook_outbox WHERE webhookId = ?", id);
      const nowMs = Date.now();
      for (const { runId } of affected) {
        if (runId) this.runLog.recordDeliveryFailed(runId, null, "webhook_disabled", nowMs);
      }
      logEvent("agent_webhook_disabled", { webhookId: id, failureCount: row.failureCount });
    }
  }

  /// True when a wake event for `taskId` can start an agent run right now.
  private canStartAgentRun(taskId: string, kind: AgentEvent["kind"]): boolean {
    if (this.readSetting("agentsPaused") === true) return false;
    const task = this.sql.exec<{ status: string; deletedAt: string | null; kind: string | null }>(
      "SELECT status, deletedAt, kind FROM tasks WHERE id = ?",
      taskId,
    ).toArray()[0];
    if (!task || task.deletedAt || task.status !== "open" || task.kind === "heading") return false;
    const convo = this.sql.exec<{ assignee: string | null; stoppedAt: string | null; endState: string | null }>(
      "SELECT assignee, stoppedAt, endState FROM convos WHERE id = ? AND deletedAt IS NULL",
      taskId,
    ).toArray()[0];
    if (convo?.stoppedAt) return false;
    if (convo?.endState && convo.endState !== "open") return false;
    if (kind === "user_turn" && convo?.assignee === "local") return false;
    return true;
  }

  private broadcastToAgentListeners(events: AgentEvent[]): void {
    if (events.length === 0) return;
    const agentSockets = this.ctx.getWebSockets("agent-events");
    if (this.sseSubscribers.size === 0 && agentSockets.length === 0) return;

    let taskAreasCache: Record<string, string | null> | null = null;
    const getTaskAreas = (): Record<string, string | null> => {
      if (taskAreasCache === null) {
        const ids = [...new Set(events.flatMap((ev) => (ev.taskId ? [ev.taskId] : [])))];
        taskAreasCache = ids.length > 0 ? this.taskAreas(ids) : {};
      }
      return taskAreasCache;
    };

    // 1. Live SSE subscribers (access read at send time, #1820)
    if (this.sseSubscribers.size > 0) {
      for (const sub of [...this.sseSubscribers]) {
        const areas = this.streamAreasFor(sub.sid);
        const areasOf = areas === null ? {} : getTaskAreas();
        for (const ev of events) {
          if (ev.rev <= sub.lastRev) continue;
          sub.lastRev = ev.rev;
          if (!agentEventVisible(ev, areas, areasOf)) continue;
          if (!sub.send(formatSseEvent(ev))) break;
        }
      }
    }

    // 2. Live agent-events WebSocket subscribers (access read at send time, #1820)
    if (agentSockets.length > 0) {
      for (const ws of agentSockets) {
        const areas = this.streamAreasFor(this.sessionIdOfWebSocket(ws));
        const visible = areas === null ? events : filterAgentEvents(events, areas, getTaskAreas());
        for (const ev of visible) {
          try { ws.send(JSON.stringify({ type: "event", event: ev })); } catch { /* dead socket; reaped by runtime */ }
        }
      }
    }
  }

  private dispatchAgentEvents(events: AgentEvent[]): void {
    this.broadcastToAgentListeners(events);

    // 3. Durable outbound signed webhooks for wake-worthy events (#748).
    // Persist outbox rows synchronously before returning so DO eviction or
    // restarts never lose pending deliveries or retries.
    const wakeEvents = events.filter((ev) => isWakeEventKind(ev.kind));
    if (wakeEvents.length === 0) return;

    const allHooks = this.sql.exec<{ id: string; url: string; secret: string; enabled: number; connectionId: string | null }>(
      "SELECT id, url, secret, enabled, connectionId FROM agent_webhooks",
    ).toArray();
    // An account with no webhook gets no `failed` run: polling agents have no
    // promised start time (#1914).
    if (allHooks.length === 0) return;

    const taskIds = [...new Set(wakeEvents.flatMap((ev) => (ev.taskId ? [ev.taskId] : [])))];
    const areasOf = taskIds.length > 0 ? this.taskAreas(taskIds) : {};

    const now = Date.now();
    // Coalesce multiple wake events for the same task in one push (e.g. Send
    // Back emits `user_turn` + `assigned`) into one run per task.
    const taskEventByTask = new Map<string, AgentEvent>();
    for (const ev of wakeEvents) {
      if (ev.taskId && this.canStartAgentRun(ev.taskId, ev.kind)) {
        taskEventByTask.set(ev.taskId, ev);
      }
    }

    const runIdByTask = new Map<string, string>();
    let failedAny = false;
    for (const [taskId, ev] of taskEventByTask) {
      const matching = allHooks.filter((h) => this.webhookEventAllowed(h.connectionId, ev, areasOf));
      if (matching.length === 0) continue;
      const enabledMatching = matching.filter((h) => h.enabled !== 0);
      if (enabledMatching.length === 0) {
        // Every webhook covering this task is off: record a failed run.
        this.runLog.failWake(taskId, ev.rev, ev.kind, "webhook_disabled", null, now);
        failedAny = true;
      } else {
        const run = this.runLog.startWake(taskId, ev.rev, ev.kind, enabledMatching.length, now);
        runIdByTask.set(taskId, run.id);
      }
    }
    if (failedAny) this.broadcast(this.meta("rev"));

    let enqueuedAny = false;
    for (const hook of allHooks) {
      if (hook.enabled === 0) continue;
      const allowedEvents = wakeEvents.filter((ev) => this.webhookEventAllowed(hook.connectionId, ev, areasOf));
      if (allowedEvents.length === 0) continue;
      this.enqueueAgentWebhookOutbox([{ id: hook.id, url: hook.url, secret: hook.secret }], allowedEvents, now, runIdByTask);
      enqueuedAny = true;
    }
    if (!enqueuedAny) return;

    const delivery = this.drainAgentWebhookOutbox().catch(() => {
      // Delivery errors are recorded per webhook; never break the main write.
    });
    if (typeof this.ctx.waitUntil === "function") {
      this.ctx.waitUntil(delivery);
    }
  }

  /// App-only retry for a failed start (`POST /v1/tasks/:id/runs/:runId/retry`,
  /// #1914). Re-enqueues the wake event into the outbox. Idempotent: the same
  /// request twice makes one start. Refuses while agents are paused or the task
  /// is stopped.
  retryAgentRun(
    taskId: string,
    runId: string,
  ):
    | { status: "ok"; run: AgentRun; alreadyRetried?: true; alreadyStarted?: true }
    | { status: "not_found" | "paused" | "stopped" | "closed" | "stale" } {
    if (this.readSetting("agentsPaused") === true) return { status: "paused" };
    const task = this.sql.exec<{ status: string; deletedAt: string | null; kind: string | null }>(
      "SELECT status, deletedAt, kind FROM tasks WHERE id = ?",
      taskId,
    ).toArray()[0];
    if (!task || task.deletedAt || task.kind === "heading") return { status: "not_found" };
    if (task.status !== "open") return { status: "closed" };
    const convo = this.sql.exec<{ stoppedAt: string | null }>(
      "SELECT stoppedAt FROM convos WHERE id = ? AND deletedAt IS NULL",
      taskId,
    ).toArray()[0];
    if (convo?.stoppedAt) return { status: "stopped" };

    const nowMs = Date.now();
    this.runLog.expireUnclaimed(nowMs, this.agentRunClaimTimeoutMs, false);
    const existing = this.runLog.get(taskId, runId);
    if (!existing) return { status: "not_found" };
    if (existing.retriedByRunId) {
      const prior = this.runLog.getPublic(taskId, existing.retriedByRunId);
      if (prior) return { status: "ok", run: prior, alreadyRetried: true };
    }
    if (existing.state === "starting" || existing.state === "started") {
      const pub = this.runLog.getPublic(taskId, runId)!;
      return { status: "ok", run: pub, alreadyStarted: true };
    }
    if (existing.state === "finished") return { status: "stale" };

    const kind = (existing.causeKind && isWakeEventKind(existing.causeKind as AgentEvent["kind"])
      ? existing.causeKind
      : "assigned") as AgentEvent["kind"];
    const ev: AgentEvent = {
      rev: existing.causeRev ?? this.meta("rev"),
      kind,
      taskId,
      at: new Date(nowMs).toISOString(),
    };

    let shouldDrain = false;
    const newRun = this.ctx.storage.transactionSync((): AgentRun => {
      const allHooks = this.sql.exec<{ id: string; url: string; secret: string; enabled: number; connectionId: string | null }>(
        "SELECT id, url, secret, enabled, connectionId FROM agent_webhooks",
      ).toArray();
      const areasOf = this.taskAreas([taskId]);
      const matchingHooks = allHooks.filter((h) => this.webhookEventAllowed(h.connectionId, ev, areasOf));
      const targets: AgentWebhookTarget[] = matchingHooks
        .filter((h) => h.enabled !== 0)
        .map(({ id, url, secret }) => ({ id, url, secret }));

      if (matchingHooks.length > 0 && targets.length === 0) {
        const failed = this.runLog.failWake(taskId, ev.rev, ev.kind, "webhook_disabled", null, nowMs);
        this.runLog.linkRetry(runId, failed.id);
        return failed;
      }

      const started = this.runLog.startWake(taskId, ev.rev, ev.kind, targets.length, nowMs);
      this.runLog.linkRetry(runId, started.id);
      if (targets.length > 0) {
        const map = new Map<string, string>([[taskId, started.id]]);
        this.enqueueAgentWebhookOutbox(targets, [ev], nowMs, map);
        shouldDrain = true;
      }
      return started;
    });

    this.broadcastToAgentListeners([ev]);
    this.broadcast(this.meta("rev"));

    if (shouldDrain) {
      const delivery = this.drainAgentWebhookOutbox().catch(() => {});
      if (typeof this.ctx.waitUntil === "function") {
        this.ctx.waitUntil(delivery);
      }
    }

    return { status: "ok", run: newRun };
  }

  /// Durable backoff schedule between retry attempts (#748). Tests override this.
  private webhookRetryDelaysMs: readonly number[] = WEBHOOK_OUTBOX_BACKOFF_MS;
  /// Consecutive failed deliveries before a webhook is disabled (`enabled = 0`). Tests may override.
  private webhookDisableAfterFailures = WEBHOOK_DISABLE_AFTER_FAILURES;
  /// Unclaimed delivery timeout before a `starting` run fails (#1914). Tests may override.
  private agentRunClaimTimeoutMs = AGENT_RUN_CLAIM_TIMEOUT_MS;
  private drainingWebhookOutbox = false;
  private webhookOutboxAgain = false;

  private enqueueAgentWebhookOutbox(
    targets: AgentWebhookTarget[],
    events: AgentEvent[],
    now: number,
    runIdByTask?: Map<string, string>,
  ): void {
    for (const target of targets) {
      for (const ev of events) {
        const runId = ev.taskId ? (runIdByTask?.get(ev.taskId) ?? null) : null;
        this.sql.exec(
          "INSERT INTO agent_webhook_outbox (webhookId, rev, kind, taskId, eventAt, attempts, nextAt, runId) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
          target.id, ev.rev, ev.kind, ev.taskId, ev.at, now, runId,
        );
      }
      // Trim oldest rows if a dead receiver builds up a deep backlog.
      const queued = this.sql.exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM agent_webhook_outbox WHERE webhookId = ?",
        target.id,
      ).one().n;
      if (queued > WEBHOOK_OUTBOX_MAX_ROWS_PER_HOOK) {
        this.sql.exec(
          "DELETE FROM agent_webhook_outbox WHERE id IN (SELECT id FROM agent_webhook_outbox WHERE webhookId = ? ORDER BY id ASC LIMIT ?)",
          target.id, queued - WEBHOOK_OUTBOX_MAX_ROWS_PER_HOOK,
        );
      }
    }
  }

  /// Sends due rows from `agent_webhook_outbox`, reschedules retryable failures
  /// with exponential backoff on the DO alarm, drops rows after the final
  /// attempt or webhook deletion, and disables webhooks after consecutive failures.
  async drainAgentWebhookOutbox(): Promise<void> {
    if (this.drainingWebhookOutbox) {
      this.webhookOutboxAgain = true;
      return;
    }
    this.drainingWebhookOutbox = true;
    try {
      let runsChanged = false;
      // Loop handles zero-delay test schedules and newly enqueued rows cleanly,
      // bounded so a pathological clock cannot spin forever.
      for (let pass = 0; pass < 10; pass++) {
        this.webhookOutboxAgain = false;
        const now = Date.now();
        const rows = this.sql.exec<{
          id: number;
          webhookId: string;
          rev: number;
          kind: AgentEvent["kind"];
          taskId: string | null;
          eventAt: string;
          attempts: number;
          runId: string | null;
          url: string | null;
          secret: string | null;
          enabled: number | null;
        }>(
          `SELECT o.id, o.webhookId, o.rev, o.kind, o.taskId, o.eventAt, o.attempts, o.runId,
                  w.url, w.secret, w.enabled
           FROM agent_webhook_outbox o
           LEFT JOIN agent_webhooks w ON w.id = o.webhookId
           WHERE o.nextAt <= ?
           ORDER BY o.nextAt ASC, o.id ASC
           LIMIT ?`,
          now, WEBHOOK_OUTBOX_BATCH,
        ).toArray();
        if (rows.length === 0) break;

        for (const row of rows) {
          // Drop rows whose webhook was deleted or disabled.
          if (!row.url || !row.secret || row.enabled === 0) {
            this.sql.exec("DELETE FROM agent_webhook_outbox WHERE id = ?", row.id);
            if (row.runId && this.runLog.recordDeliveryFailed(row.runId, null, "webhook_disabled", Date.now())) {
              runsChanged = true;
            }
            continue;
          }
          // Re-check live webhook state and connection access before delivery (#1820).
          const live = this.sql.exec<{ enabled: number; connectionId: string | null }>(
            "SELECT enabled, connectionId FROM agent_webhooks WHERE id = ?",
            row.webhookId,
          ).toArray()[0];
          if (!live || live.enabled === 0) {
            this.sql.exec("DELETE FROM agent_webhook_outbox WHERE id = ?", row.id);
            if (row.runId && this.runLog.recordDeliveryFailed(row.runId, null, "webhook_disabled", Date.now())) {
              runsChanged = true;
            }
            continue;
          }

          const ev: AgentEvent = { rev: row.rev, kind: row.kind, taskId: row.taskId, at: row.eventAt };
          if (live.connectionId) {
            const areasOf = row.taskId ? this.taskAreas([row.taskId]) : {};
            if (!this.webhookEventAllowed(live.connectionId, ev, areasOf)) {
              this.sql.exec("DELETE FROM agent_webhook_outbox WHERE id = ?", row.id);
              if (row.runId && this.runLog.recordDeliveryFailed(row.runId, null, "webhook_disabled", Date.now())) {
                runsChanged = true;
              }
              continue;
            }
          }
          const res = await deliverWebhookEvent({ id: row.webhookId, url: row.url, secret: row.secret }, ev);
          try {
            if (res.ok) {
              this.sql.exec("DELETE FROM agent_webhook_outbox WHERE id = ?", row.id);
              this.recordAgentWebhookDelivery(row.webhookId, res.status, true, res.deliveredAt);
              if (row.runId) this.runLog.recordDeliveryOk(row.runId, Date.now());
            } else if (!res.blocked && isRetryableWebhookStatus(res.status) && row.attempts < this.webhookRetryDelaysMs.length) {
              const delayMs = this.webhookRetryDelaysMs[row.attempts];
              const nextAt = Date.now() + delayMs;
              this.sql.exec(
                "UPDATE agent_webhook_outbox SET attempts = attempts + 1, nextAt = ? WHERE id = ?",
                nextAt, row.id,
              );
              this.recordAgentWebhookAttempt(row.webhookId, res.status, res.deliveredAt);
            } else {
              this.sql.exec("DELETE FROM agent_webhook_outbox WHERE id = ?", row.id);
              this.recordAgentWebhookDelivery(row.webhookId, res.status, false, res.deliveredAt);
              if (row.runId && this.runLog.recordDeliveryFailed(row.runId, res.status > 0 ? res.status : null, "webhook_failed", Date.now())) {
                runsChanged = true;
              }
            }
          } catch {
            // Store may have been deleted while delivery was in flight.
            return;
          }
        }

        // Continue immediately only if more rows are already due now (e.g., delay = 0 or > batch size).
        const nextDue = this.nextWebhookOutboxAt();
        if (!this.webhookOutboxAgain && (nextDue === null || nextDue > Date.now())) {
          break;
        }
      }

      if (runsChanged) this.broadcast(this.meta("rev"));

      const nextDue = this.nextWebhookOutboxAt();
      const nextTimeout = this.runLog.nextClaimTimeoutAt(this.agentRunClaimTimeoutMs);
      const earliest = nextDue !== null && nextTimeout !== null
        ? Math.min(nextDue, nextTimeout)
        : (nextDue ?? nextTimeout);
      if (earliest !== null) {
        await this.scheduleEarlierAlarm(Math.max(earliest, Date.now()));
      }
    } finally {
      this.drainingWebhookOutbox = false;
    }
  }

  /// Account deletion (§10). The Worker empties the user's R2 prefix.
  async deleteAccount(): Promise<void> {
    for (const sub of [...this.sseSubscribers]) sub.close();
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "account deleted");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    // This instance may serve the next request: an empty store refuses every
    // token, a store without tables would answer 500 to the same request.
    this.migrate();
    this.setMeta("deletedAt", Date.now());
  }

  // ---- live nudge (§6.3) & agent event stream (docs/TASK_FACTORY_SPEC.md §8) ----

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // The session may have ended between the Worker's check and this call.
    const sid = request.headers.get(SESSION_HEADER);
    if (sid && (this.sessions.hasEnded(sid) || (this.deletedAt() > 0 && !this.sessions.exists(sid) && !this.ownsAgent(sid)))) {
      return new Response("session ended", { status: 401 });
    }
    if (url.pathname.endsWith("/agent/events/stream")) {
      return this.handleAgentEventsStream(request, url);
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], sid ? [sessionTag(sid)] : []);
    pair[1].send(JSON.stringify({ rev: this.meta("rev") }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private handleAgentEventsStream(request: Request, url: URL): Response {
    const rawCursor = url.searchParams.get("since") ?? request.headers.get("Last-Event-ID");
    let hasCursor = false;
    let cursor = 0;
    if (rawCursor !== null && rawCursor !== "") {
      if (!/^\d+$/.test(rawCursor)) {
        return new Response(JSON.stringify({ error: "invalid_request" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      cursor = Number(rawCursor);
      if (!Number.isSafeInteger(cursor) || cursor < 0) {
        return new Response(JSON.stringify({ error: "invalid_request" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      hasCursor = true;
    }

    const sid = request.headers.get(SESSION_HEADER) || null;
    const areas = this.streamAreasFor(sid);
    const head = this.meta("rev");
    const paused = this.readSetting("agentsPaused") === true;
    const replay: AgentEvent[] = [];
    let replayedThrough = hasCursor ? cursor : head;
    if (hasCursor && cursor < head) {
      let c = cursor;
      for (let page = 0; page < 5 && c < head; page++) {
        const batch = this.agentEvents(c, 500);
        if (areas === null) {
          replay.push(...batch.events);
        } else if (batch.events.length > 0) {
          const ids = [...new Set(batch.events.flatMap((e) => (e.taskId ? [e.taskId] : [])))];
          const areasOf = ids.length > 0 ? this.taskAreas(ids) : {};
          replay.push(...filterAgentEvents(batch.events, areas, areasOf));
        }
        if (batch.nextSince <= c) break;
        c = batch.nextSince;
      }
      replayedThrough = c;
    }

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], sid ? ["agent-events", sessionTag(sid)] : ["agent-events"]);
      pair[1].send(JSON.stringify({ type: "ready", head, paused }));
      for (const ev of replay) {
        pair[1].send(JSON.stringify({ type: "event", event: ev }));
      }
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    const encoder = new TextEncoder();
    const subscribers = this.sseSubscribers;
    const heartbeatMs = this.sseHeartbeatMs;
    const initialLastRev = hasCursor ? Math.max(cursor, replayedThrough) : head;
    const readyId = replay.length === 0 && replayedThrough <= head ? replayedThrough : undefined;
    let cleanupRef: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let timer: ReturnType<typeof setInterval> | null = null;

        const detach = () => {
          if (closed) return;
          closed = true;
          if (timer !== null) {
            clearInterval(timer);
            timer = null;
          }
          subscribers.delete(sub);
        };
        cleanupRef = detach;

        const sub = {
          lastRev: initialLastRev,
          sid,
          send(chunk: string): boolean {
            if (closed) return false;
            try {
              controller.enqueue(encoder.encode(chunk));
              return true;
            } catch {
              detach();
              return false;
            }
          },
          close(): void {
            if (closed) return;
            detach();
            try { controller.close(); } catch { /* already closed */ }
          },
        };

        sub.send(formatSseReady(head, paused, readyId));
        for (const ev of replay) {
          if (!sub.send(formatSseEvent(ev))) return;
        }
        subscribers.add(sub);
        timer = setInterval(() => {
          sub.send(formatSseKeepalive());
        }, heartbeatMs);
        request.signal?.addEventListener("abort", () => sub.close(), { once: true });
      },
      cancel() {
        cleanupRef?.();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }

  override async webSocketMessage(): Promise<void> {
    // The socket carries nudges / events only; clients send nothing but pings.
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code, "closing"); } catch { /* already closed */ }
  }

  private broadcast(rev: number): void {
    const msg = JSON.stringify({ rev });
    const agentSockets = new Set(this.ctx.getWebSockets("agent-events"));
    for (const ws of this.ctx.getWebSockets()) {
      if (agentSockets.has(ws)) continue;
      try { ws.send(msg); } catch { /* dead socket; the runtime reaps it */ }
    }
    this.markWidgetPushDue();
  }

  /// Every committed change calls `broadcast`: it marks one change push due and
  /// pulls the alarm to `now + coalesce`, so a burst of changes sends one push.
  /// The change push is the widget push plus the iPhone app's silent sync push
  /// (M1.6). An account with no widget token and no iPhone token has nothing to
  /// send and sets no alarm.
  private markWidgetPushDue(): void {
    const hasTarget = this.sql
      .exec("SELECT 1 FROM push_tokens WHERE kind = 'widget' OR (kind = 'alert' AND platform = 'ios') LIMIT 1")
      .toArray().length > 0;
    if (!hasTarget) return;
    this.setMeta("widgetPushDue", 1);
    const arm = this.scheduleEarlierAlarm(Date.now() + WIDGET_PUSH_COALESCE_SECONDS * 1000);
    if (typeof this.ctx.waitUntil === "function") this.ctx.waitUntil(arm);
    else void arm;
  }

  /// Sends the coalesced widget push and the iPhone silent sync push, and
  /// prunes dead tokens. Never throws.
  private async flushWidgetPush(): Promise<void> {
    if (this.meta("widgetPushDue") === 0) return;
    this.setMeta("widgetPushDue", 0);
    const iphones = this.listPushTokens("alert").filter((t) => t.platform === "ios");
    const [widgets, sync] = await Promise.allSettled([
      dispatchWidgetPush(this.env, this.listPushTokens("widget"), this.meta("rev")),
      sendSyncPushes(this.env, iphones),
    ]);
    const pruned: string[] = [];
    if (widgets.status === "fulfilled") pruned.push(...widgets.value.pruned);
    else logEvent("widget_push_error", { error: widgets.reason instanceof Error ? widgets.reason.message.slice(0, 120) : "unexpected" });
    if (sync.status === "fulfilled") pruned.push(...sync.value.pruned);
    else logEvent("sync_push_error", { error: sync.reason instanceof Error ? sync.reason.message.slice(0, 120) : "unexpected" });
    if (pruned.length > 0) this.prunePushTokens(pruned);
  }

  // ---- the account's avatar (ADR 0074 §3, #1171) ----

  /// The stored avatar row, or null when this TaskStore has never saved or
  /// migrated one (so callers can fall back to the legacy AccountStore row).
  getStoredAvatar(): StoredAvatar | null {
    const row = this.sql.exec<{ data: string }>("SELECT data FROM avatar WHERE id = 1").toArray()[0];
    return row ? (JSON.parse(row.data) as StoredAvatar) : null;
  }

  /// The account's avatar, or the default one when it has none.
  getAvatar(): StoredAvatar {
    return this.getStoredAvatar() ?? defaultAvatar();
  }

  /// Writes the avatar unless a newer one is stored (an edit made offline
  /// that arrives late). `replacedPhotoKey` is the photo the write let go,
  /// for the caller to delete from R2; it is never the photo now in use.
  setAvatar(next: StoredAvatar): { avatar: StoredAvatar; applied: boolean; replacedPhotoKey: string | null } {
    return this.ctx.storage.transactionSync(() => {
      const current = this.getAvatar();
      if (next.updatedAt < current.updatedAt) {
        // A photo that lost the race is not in use either.
        const lost = next.photoKey && next.photoKey !== current.photoKey ? next.photoKey : null;
        return { avatar: current, applied: false, replacedPhotoKey: lost };
      }
      this.sql.exec(
        "INSERT INTO avatar (id, data, updatedAt) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updatedAt = excluded.updatedAt",
        JSON.stringify(next),
        next.updatedAt,
      );
      const replaced = current.photoKey && current.photoKey !== next.photoKey ? current.photoKey : null;
      return { avatar: next, applied: true, replacedPhotoKey: replaced };
    });
  }

  // ---- the account's identity keys (ADR 0074 §2, #1170) ----
  // The IdentityStore shards map a key to a user. This list is the way back:
  // listing, unlinking and deleting the account's sign-in methods read it.

  recordIdentityKey(key: string, now = Date.now()): void {
    this.sql.exec("INSERT OR IGNORE INTO identity_keys (key, createdAt) VALUES (?, ?)", key, now);
  }

  forgetIdentityKey(key: string): void {
    this.sql.exec("DELETE FROM identity_keys WHERE key = ?", key);
  }

  listIdentityKeys(): string[] {
    return this.sql.exec<{ key: string }>("SELECT key FROM identity_keys ORDER BY createdAt, key").toArray().map((r) => String(r.key));
  }

  // ---- daily housekeeping ----

  override async alarm(): Promise<void> {
    const now = Date.now();
    this.reconcileRepeats(now);
    await this.flushWidgetPush();
    const tombstoneCutoff = new Date(now - TOMBSTONE_TTL_MS).toISOString();
    const revBefore = this.meta("rev");
    // Only a share, webhook retry, or claim timeout, and the daily run is not due.
    const housekeepAt = this.meta("housekeepAt");
    if (housekeepAt > now) {
      this.setMeta("housekeepAt", 0);
      await this.ctx.storage.setAlarm(housekeepAt);
      const expired = this.runLog.expireUnclaimed(now, this.agentRunClaimTimeoutMs, this.readSetting("agentsPaused") === true);
      if (expired) this.broadcast(this.meta("rev"));
      await this.drainShares();
      await this.drainAgentWebhookOutbox();
      const nextTimeout = this.runLog.nextClaimTimeoutAt(this.agentRunClaimTimeoutMs);
      if (nextTimeout !== null) await this.scheduleEarlierAlarm(Math.max(nextTimeout, Date.now()));
      return;
    }
    this.setMeta("housekeepAt", 0);
    this.ctx.storage.transactionSync(() => {
      // A Do nobody ended (docs/DO_SPEC.md §2.2).
      this.resolveDo("system:housekeeping", new Date(now).toISOString());
      let purged = this.meta("purgedThrough");
      for (const name of ENTITY_NAMES) {
        const table = ENTITIES[name].table;
        const m = this.sql.exec<{ m: number | null }>(`SELECT MAX(rev) AS m FROM ${table} WHERE deletedAt IS NOT NULL AND deletedAt < ?`, tombstoneCutoff).one().m;
        if (m !== null) purged = Math.max(purged, m);
        this.sql.exec(`DELETE FROM ${table} WHERE deletedAt IS NOT NULL AND deletedAt < ?`, tombstoneCutoff);
      }
      this.sql.exec("DELETE FROM turns WHERE taskId NOT IN (SELECT id FROM tasks)");
      this.sql.exec("DELETE FROM task_ref_removals WHERE taskId NOT IN (SELECT id FROM tasks)");
      // Notes history lives as long as its container, then goes with it.
      for (const c of Object.keys(NOTE_FIELD) as NoteContainer[]) {
        this.sql.exec(`DELETE FROM note_revisions WHERE container = ? AND id NOT IN (SELECT id FROM ${ENTITIES[c].table})`, c);
      }
      this.setMeta("purgedThrough", purged);
      this.sql.exec("DELETE FROM dismissed_refs WHERE at < ?", new Date(now - DISMISSED_REF_TTL_MS).toISOString());
      this.sql.exec("DELETE FROM client_ops WHERE at < ?", now - CLIENT_OP_TTL_MS);
      this.sql.exec("DELETE FROM idempotency_keys WHERE at < ?", now - IDEMPOTENCY_TTL_MS);
      this.sql.exec("DELETE FROM changes WHERE at < ?", new Date(now - CHANGE_LOG_TTL_MS).toISOString());
      // A held change holds the proposed text: it goes with its task, and with
      // the change log once it is answered or a newer turn made it stale. One
      // that still waits for an answer stays.
      this.sql.exec("DELETE FROM pending_changes WHERE taskId NOT IN (SELECT id FROM tasks)");
      this.sql.exec(
        `DELETE FROM pending_changes WHERE COALESCE(settledAt, at) < ?
         AND (state != 'pending' OR seq < (SELECT MAX(t.seq) FROM turns t WHERE t.taskId = pending_changes.taskId))`,
        new Date(now - CHANGE_LOG_TTL_MS).toISOString(),
      );
      this.sessions.purge(now);
      this.sql.exec("DELETE FROM devices WHERE sid NOT IN (SELECT sid FROM sessions WHERE sid IS NOT NULL)");
      this.sql.exec("DELETE FROM device_versions WHERE lastSeen < ?", now - 90 * DAY_MS);
      // A key never expires: its row stays until the user revokes it.
      const expiredConnections = this.sql.exec<{ familyId: string }>(
        "SELECT familyId FROM connections WHERE lastUsed < ? AND clientId != ?",
        now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT,
      ).toArray().map((r) => r.familyId);
      this.sql.exec("DELETE FROM connections WHERE lastUsed < ? AND clientId != ?", now - CONNECTION_TTL_MS, AGENT_KEY_CLIENT);
      for (const fam of expiredConnections) this.deleteWebhooksForConnection(fam);
      this.outcomes.purge(now);
      this.runLog.purge(now);
      // Day and month counters: two months covers the current month.
      this.sql.exec("DELETE FROM usage WHERE updatedAt < ?", now - 62 * DAY_MS);
    });
    const expiredRuns = this.runLog.expireUnclaimed(now, this.agentRunClaimTimeoutMs, this.readSetting("agentsPaused") === true);
    this.refreshOffers(true);
    if (this.meta("rev") > revBefore || expiredRuns) this.broadcast(this.meta("rev"));
    await this.ctx.storage.setAlarm(now + DAY_MS);
    await this.flushAgentNotificationDigest();
    // Shares, webhook retries, and unclaimed run timeouts pull the alarm earlier if pending.
    await this.drainShares();
    await this.drainAgentWebhookOutbox();
    const nextTimeout = this.runLog.nextClaimTimeoutAt(this.agentRunClaimTimeoutMs);
    if (nextTimeout !== null) await this.scheduleEarlierAlarm(Math.max(nextTimeout, Date.now()));
  }

  // ---- backup and restore (#1197, docs/backups.md, src/backups/) ----

  /// Writes this object's tables as JSON to `key` in the backup bucket.
  async backupTo(key: string): Promise<BackupResult> {
    return writeBackup(this.ctx.storage, this.env.BACKUPS, key, this.env.BACKUP_PUBLIC_KEY);
  }

  /// Replaces this object's tables with a backup. `throwaway` marks it as a
  /// restore test target first; only such an object can be discarded.
  /// `secretKey` decrypts the file for this call only; it is never stored.
  async restoreFrom(key: string, throwaway: boolean, secretKey?: string): Promise<RestoreResult> {
    return restoreBackup(this.ctx.storage, this.env.BACKUPS, key, throwaway, secretKey);
  }

  /// Wipes a restore test target. Refuses any other object.
  async discardRestoreTest(): Promise<boolean> {
    return discardRestoreTest(this.ctx.storage);
  }

  /// The shared projects this account belongs to: the backup saves them first.
  backupShareIds(): string[] {
    return this.sql.exec<{ id: string }>("SELECT id FROM shares ORDER BY id").toArray().map((r) => r.id);
  }
}
