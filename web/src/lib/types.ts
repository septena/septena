import { z } from "zod";
import type { CalendarEvent, ENTITY_ENUMS } from "./generated/registries.ts";

// Boundary schemas and types for the Septena web client (WEB_CLIENT_SPEC.md).

export const zDeviceStartResponse = z.object({
  code: z.string(),
  pollSecret: z.string(),
  expiresIn: z.number(),
  interval: z.number(),
  qr: z.object({
    size: z.number().int().positive(),
    modules: z.string(),
  }),
});
export type DeviceStartResponse = z.infer<typeof zDeviceStartResponse>;

export const zSessionResponse = z.object({
  accessToken: z.string(),
  expiresIn: z.number(),
  userId: z.string(),
});
export type SessionResponse = z.infer<typeof zSessionResponse>;

// Sign-in methods this server has turned on (GET /v1/auth/methods, ADR 0047).
export const zAuthMethodEntry = z.object({
  id: z.string(),
  web: z.boolean().optional(),
  native: z.boolean().optional(),
});
export type AuthMethodEntry = z.infer<typeof zAuthMethodEntry>;

export const zAuthMethodsResponse = z.object({
  methods: z.array(zAuthMethodEntry),
});
export type AuthMethodsResponse = z.infer<typeof zAuthMethodsResponse>;

// Linked sign-in methods on the signed-in account (GET /v1/auth/identities, #643).
export const zLinkedIdentity = z.object({
  id: z.string(),
  provider: z.string(),
  label: z.string(),
  createdAt: z.number(),
});
export type LinkedIdentity = z.infer<typeof zLinkedIdentity>;

export const zLinkedIdentitiesResponse = z.object({
  identities: z.array(zLinkedIdentity),
  canRemove: z.boolean(),
});
export type LinkedIdentitiesResponse = z.infer<typeof zLinkedIdentitiesResponse>;

export type OidcRedeemSignInResult =
  | { status: "signed_in"; session: SessionResponse }
  | { status: "account_exists"; email: string; provider: string; linkToken?: string; codeSent?: boolean };

// POST /v1/auth/email/start (202).
export const zEmailStartResponse = z.object({
  status: z.literal("sent"),
  expiresInSeconds: z.number(),
  codeLength: z.number().int().min(4).max(10).optional(),
});
export type EmailStartResponse = z.infer<typeof zEmailStartResponse>;

export const zWsTicketResponse = z.object({
  ticket: z.string(),
  expiresIn: z.number(),
});
export type WsTicketResponse = z.infer<typeof zWsTicketResponse>;

// One `stat_days` row (docs/USER_STATS_SPEC.md §5.1): a content-free count for
// one local day and metric. The server counts; the web client only mirrors.
export const zStatRow = z.object({
  day: z.string(),
  metric: z.string(),
  count: z.number().int(),
});
export type StatRow = z.infer<typeof zStatRow>;

// One offer to move an agent one level (ADR 0098). `levelOffers=1` puts the
// whole list on every page; the client replaces its copy and never pushes it.
export const zLevelOffer = z.object({
  id: z.string(),
  connection: z.string(),
  agent: z.string(),
  direction: z.string(),
  from: z.string(),
  to: z.string(),
  count: z.number().int(),
  days: z.number().int(),
  at: z.string(),
});
export type LevelOffer = z.infer<typeof zLevelOffer>;

// One agent run record (docs/TASK_FACTORY_SPEC.md §9, #1914). `agentRuns=1`
// puts the newest 20 runs per task on every pull page.
export const zAgentRun = z.object({
  id: z.string(),
  taskId: z.string(),
  causeRev: z.number().int().nullable(),
  agentName: z.string().nullable(),
  state: z.enum(["starting", "started", "finished", "failed"]),
  reason: z.string().nullable(),
  httpStatus: z.number().int().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type AgentRun = z.infer<typeof zAgentRun>;

export const zPullResponse = z.object({
  alerts: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string() })).optional(),
  resetRequired: z.literal(true).optional(),
  changes: z.array(
    z.object({
      entity: z.string(),
      row: z.record(z.string(), z.unknown()),
    }),
  ),
  nextSince: z.number().int().min(0),
  hasMore: z.boolean(),
  // `statDays=1`: every stat row, present only when they changed after `since`.
  statDays: z.array(zStatRow).optional(),
  // A shape this build cannot read must not stop the sync.
  levelOffers: z.array(zLevelOffer).optional().catch(undefined),
  agentRuns: z.array(zAgentRun).optional().catch(undefined),
});
export type PullResponse = z.infer<typeof zPullResponse>;

export const zOpResult = z.discriminatedUnion("status", [
  z.object({ clientOpId: z.string(), status: z.literal("applied"), rev: z.number(), seq: z.number().optional() }),
  z.object({ clientOpId: z.string(), status: z.literal("noop") }),
  z.object({ clientOpId: z.string(), status: z.literal("dropped"), rev: z.number(), reason: z.literal("deleted") }),
  z.object({
    clientOpId: z.string(),
    status: z.literal("rejected"),
    reason: z.string(),
    // The ceiling's number on a ceiling refusal (ADR 0092).
    limit: z.number().optional(),
    rule: z.string().optional(),
  }),
]);
export type OpResult = z.infer<typeof zOpResult>;

export const zPushResponse = z.object({
  appliedThrough: z.number(),
  results: z.array(zOpResult),
});
export type PushResponse = z.infer<typeof zPushResponse>;

// One agent's access (ADR 0096, docs/AGENT_PERMISSIONS_SPEC.md §2). `states`
// maps a primitive id to allow / ask / off; `areas` null = every list, else
// area ids, with "none" for the Inbox and tasks with no area.
export const zAgentAccessSet = z.object({
  states: z.record(z.string(), z.string()),
  areas: z.array(z.string()).nullable(),
});
export type AgentAccessSet = z.infer<typeof zAgentAccessSet>;

// GET /v1/access/connections/:id/activity: newest first (spec §5).
export const zAgentActivityEntry = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("change"),
    at: z.string(),
    entity: z.string(),
    id: z.string(),
    op: z.string().optional(),
    rev: z.number().optional(),
    fields: z.unknown().optional(),
    title: z.string().nullable().optional(),
    /** True while Undo can put this change back (ADR 0097). */
    undoable: z.boolean().optional(),
  }),
  z.object({
    /** A change that waits for the person in Review, or did (#1817). */
    kind: z.literal("held"),
    at: z.string(),
    entity: z.string(),
    id: z.string(),
    seq: z.number().optional(),
    state: z.enum(["pending", "expired", "applied", "dismissed"]),
    fields: z.unknown().optional(),
    title: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal("refused"),
    at: z.string(),
    entity: z.string(),
    id: z.string(),
    code: z.string().optional(),
    primitive: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
  }),
]);
export type AgentActivityEntry = z.infer<typeof zAgentActivityEntry>;
export const zAgentActivity = z.object({ entries: z.array(zAgentActivityEntry) });

export const zAccessSummary = z.object({
  devices: z.array(
    z.object({
      sid: z.string(),
      client: z.string().nullable().optional(),
      firstSeen: z.number().optional(),
      lastSeen: z.number().optional(),
      createdAt: z.number().optional(),
      lastUsedAt: z.number().optional(),
      current: z.boolean().optional(),
      syncing: z.boolean().optional(),
      companion: z.boolean().optional(),
      // The device's widget sessions (#1119). Each signs out alone with
      // DELETE /v1/access/devices/:sid; signing out the device ends them.
      widgets: z
        .array(
          z.object({
            sid: z.string(),
            client: z.string().nullable().optional(),
            firstSeen: z.number().optional(),
            lastSeen: z.number().optional(),
          }),
        )
        .optional(),
    }),
  ),
  deviceLimit: z.number().nullable().optional(),
  connections: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().optional(),
      name: z.string().nullable().optional(),
      clientName: z.string().optional(),
      scope: z.string().optional(),
      createdAt: z.number().optional(),
      lastUsed: z.number().nullable().optional(),
      lastUsedAt: z.number().nullable().optional(),
      active: z.boolean().optional(),
      // ADR 0096: the agent's level id (or "custom") and its access set.
      // Optional so an older backend still parses; the panel then shows nothing.
      level: z.string().optional(),
      access: zAgentAccessSet.optional(),
      paused: z.boolean().optional(),
    }),
  ),
  // The agent count. No plan limits agents (ADR 0075): `limit` is null.
  agents: z.object({ count: z.number(), limit: z.number().nullable().optional() }).optional(),
});
export type AccessSummary = z.infer<typeof zAccessSummary>;

// GET /v1/entitlement: the account's plan as the server enforces it
// (docs/SYNC_SUBSCRIPTION_SPEC.md §6). The app reads it; it never decides.
export const zEntitlement = z.object({
  active: z.boolean(),
  plan: z.enum(["free", "plus", "pro"]).nullable().optional(),
  trialEndsAt: z.number().nullable().optional(),
  enforced: z.boolean().optional(),
  limits: z
    .object({
      devices: z.number().nullable().optional(),
      // People to share with (ADR 0091): 1 on Free, 10 on Plus (and on a Pro grant).
      sharePeople: z.number().optional(),
      attachmentsGB: z.number().nullable().optional(),
    })
    .optional(),
  device: z
    .object({
      syncing: z.boolean(),
      syncingDevices: z.number(),
      knownDevices: z.number(),
    })
    .optional(),
  entitlements: z.array(
    z.object({
      source: z.string(),
      plan: z.string().nullable().optional(),
      expiresAt: z.number().nullable().optional(),
      active: z.boolean().optional(),
    }),
  ),
});
export type Entitlement = z.infer<typeof zEntitlement>;

// POST /v1/access/keys (#86): the key appears in this reply only.
export const zCreatedAgentKey = z.object({
  id: z.string(),
  key: z.string().startsWith("sk1."),
  name: z.string(),
  scope: z.string(),
});

export const zChangeEntry = z.object({
  rev: z.number(),
  entity: z.string(),
  id: z.string(),
  op: z.string().optional(),
  actor: z.string(),
  at: z.string(),
  before: z.record(z.string(), z.unknown()).nullable().optional(),
  after: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type ChangeEntry = z.infer<typeof zChangeEntry>;

export const zChangesResponse = z.object({
  changes: z.array(zChangeEntry),
});
export type ChangesPage = z.infer<typeof zChangesResponse>;

export const zIcalFeedSettings = z.object({
  enabled: z.boolean(),
  scope: z.enum(["all", "timed"]),
  url: z.string().nullable(),
  webcalUrl: z.string().nullable(),
  createdAt: z.string().nullable(),
});
export type IcalFeedSettings = z.infer<typeof zIcalFeedSettings>;

// Subscribed calendar sources and events (GET/POST/PATCH/DELETE /v1/calendar/sources,
// GET /v1/calendar/events — docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #253, #1538).
export const zCalendarSource = z.object({
  id: z.string(),
  title: z.string(),
  color: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CalendarSource = z.infer<typeof zCalendarSource>;

export const zCalendarSourcesResponse = z.object({
  sources: z.array(zCalendarSource),
});

export const zCalendarEvent: z.ZodType<CalendarEvent> = z.object({
  id: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  calendarTitle: z.string(),
  color: z.string().nullable(),
});

export const zCalendarSourceError = z.object({
  sourceId: z.string(),
  calendarTitle: z.string(),
  code: z.string(),
  message: z.string(),
});
export type CalendarSourceError = z.infer<typeof zCalendarSourceError>;

export const zCalendarEventsResponse = z.object({
  events: z.array(zCalendarEvent),
  errors: z.array(zCalendarSourceError),
});
export type CalendarEventsResponse = z.infer<typeof zCalendarEventsResponse>;

export type MissedRepeatBehavior = "keepOneOpen" | "startFresh" | "keepEach";

export interface OrdinalWeekday {
  ordinal: number;
  weekday: number;
}

export interface TaskRow {
  id: string;
  title: string;
  status: "open" | "done" | "cancelled" | string;
  kind?: string | null;
  heading?: string | null;
  area?: string | null;
  project?: string | null;
  created?: string | null;
  createdAt?: string | null;
  scheduled?: string | null;
  startTime?: string | null;
  durationMinutes?: number | null;
  timeZone?: string | null;
  deadline?: string | null;
  deferredDeadline?: string | null;
  today?: boolean;
  starred?: boolean;
  tags?: string[] | null;
  todaySetOn?: string | null;
  completedAt?: string | null;
  notes?: string | null;
  position?: number | null;
  todayPosition?: number | null;
  recurrenceUnit?: "day" | "week" | "month" | "year" | string | null;
  recurrenceInterval?: number | null;
  recurrenceAfterCompletion?: boolean | null;
  recurrenceMissed?: MissedRepeatBehavior | null;
  recurrenceMissedFrom?: string | null;
  recurrencePaused?: boolean | null;
  recurrenceSeriesID?: string | null;
  recurrenceAnchorDate?: string | null;
  recurrenceWeekdays?: number[] | null;
  recurrenceMonthDay?: number | null;
  recurrenceOrdinalWeekday?: OrdinalWeekday | null;
  reminderAt?: string | null;
  reminderMode?: "floating" | "fixed" | string | null;
  reminderSnoozedUntil?: string | null;
  reminderDismissedAt?: string | null;
  source?: string | null;
  sourceClient?: string | null;
  /** How the task was added (registry enum taskAddedVia). Set once at creation, never on edits. */
  addedVia?: TaskAddedVia | null;
  acknowledgedAt?: string | null;
  touchedAt?: string | null;
  deferCount?: number | null;
  fadedAt?: string | null;
  dropReason?: string | null;
  /** The person the task waits on (ADR 0053), 1 to 80 characters, or null. */
  waitingOn?: string | null;
  /** The day the wait began, YYYY-MM-DD, or null. Cleared with `waitingOn`. */
  waitingSince?: string | null;
  /** Shared projects: member id of who does this task. */
  assignedTo?: string | null;
  /** Shared projects: member id of who set `assignedTo` (server-owned). */
  assignedBy?: string | null;
  /** Shared projects: day `assignedTo` was set, YYYY-MM-DD (server-owned). */
  assignedAt?: string | null;
  /** Derived input for core view membership; never stored or pushed. */
  assignedToOther?: boolean;
  /** Derived input for core view membership: the conversation's end state (ADR 0066); never stored or pushed. */
  endState?: string | null;
  /** Verification policy override (`auto` | `human`); null inherits from project. */
  verificationMode?: VerificationMode | null;
  effort?: string | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

/** How a task was added (ADR 0064 beta measurement), from registry/entities.json. */
export type TaskAddedVia = (typeof ENTITY_ENUMS.taskAddedVia)[number];

export interface NotesProposal {
  body: string;
  agent: string;
  at: string;
  why: string | null;
}

export interface AreaRow {
  id: string;
  title: string;
  context?: string | null;
  noteRev?: number | null;
  notesProposal?: NotesProposal | null;
  emoji?: string | null;
  position?: number | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

/**
 * An account's avatar (#857, backend/src/store/avatar.ts). Decode it with
 * `normalizeAvatar` (lib/avatar.ts): an unknown kind draws initials, an
 * unknown color draws the default color (Persimmon).
 */
export interface Avatar {
  kind: "initials" | "emoji" | "photo" | string;
  /** An id from tokens.json `avatarColors`. */
  color: string;
  /** 1 to 3 letters the person typed. Absent: derive them from the name. */
  initials?: string;
  emoji?: string;
  /** Changes with every new photo: the cache key and the `?v=` of the photo URL. */
  photoId?: string;
  /** Ms since epoch. 0: the default avatar that nobody set. */
  updatedAt: number;
}

export const zShareAvatar = z.object({
  kind: z.string(),
  color: z.string(),
  initials: z.string().optional(),
  emoji: z.string().optional(),
  photoId: z.string().optional(),
  updatedAt: z.number().optional().default(0),
});

export const zShareMember = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string(),
  avatar: zShareAvatar.nullable().optional(),
});

export interface ShareMember {
  id: string;
  name: string;
  role: string;
  /** Absent on rows from before #857: the member draws initials on the default color. */
  avatar?: Avatar | null;
}

export const zProjectShare = z.object({
  id: z.string(),
  role: z.string(),
  me: z.string(),
  members: z.array(zShareMember),
});

export interface ProjectShareInfo {
  id: string;
  role: string;
  me: string;
  members: ShareMember[];
}

export type ProjectShare = ProjectShareInfo;

export const zShareInvite = z.object({
  id: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
});
export type ShareInvite = z.infer<typeof zShareInvite>;

export const zShareDetails = z.object({
  share: zProjectShare,
  invites: z.array(zShareInvite),
});
export type ShareDetails = z.infer<typeof zShareDetails>;

export const zShareInviteCreated = z.object({
  invite: zShareInvite,
  url: z.string(),
});
export type ShareInviteCreated = z.infer<typeof zShareInviteCreated>;

export const zSharePreview = z.object({
  title: z.string(),
  from: z.string(),
  members: z.number().int().min(0).optional().default(0),
});
export type SharePreview = z.infer<typeof zSharePreview>;

export const zShareJoinResult = z.object({
  shareId: z.string(),
  title: z.string(),
});
export type ShareJoinResult = z.infer<typeof zShareJoinResult>;

export type ProjectChecklistMode = "plain" | "groceries";
export type VerificationMode = (typeof ENTITY_ENUMS.verificationMode)[number];

export interface VerificationReceipt {
  producer: string;
  verifier: string;
  check: string;
  evidence: string;
  rollback: string;
  verifiedAt: string;
}

export interface ProjectRow {
  id: string;
  title: string;
  status: "active" | "done" | "cancelled" | string;
  checklistMode?: ProjectChecklistMode | null;
  verificationMode?: VerificationMode | null;
  area?: string | null;
  created?: string | null;
  completedAt?: string | null;
  notes?: string | null;
  noteRev?: number | null;
  notesProposal?: NotesProposal | null;
  githubRepo?: string | null;
  position?: number | null;
  share?: ProjectShareInfo | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface ChecklistItemRow {
  id: string;
  taskId: string;
  title: string;
  checked?: boolean;
  checkedAt?: string | null;
  position?: number | null;
  createdAt?: string | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

/** One Do (docs/DO_SPEC.md §2). The open row is the current Do; closed rows are the history. */
export interface DoSessionRow {
  id: string;
  taskId: string;
  startedAt: string;
  plannedMinutes?: number | null;
  confirmedAt?: string | null;
  endedAt?: string | null;
  /** A registry `doExit`, null while open. */
  exit?: "done" | "stopped" | "later" | "replaced" | "closed" | string | null;
  lapsed?: boolean | number | null;
  note?: string | null;
  sourceClient?: string | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface TagRow {
  id: string;
  name: string;
  color?: string | null;
  position?: number | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface RefSnapshot {
  title?: string;
  subtitle?: string;
  date?: string;
  url?: string;
  rawId?: string;
  account?: string;
}

export interface TaskRefRow {
  id: string;
  taskId: string;
  key: string;
  kind?: string | null;
  role?: "about" | "from" | "blocked_by" | "follow_up" | string | null;
  snapshot?: RefSnapshot | null;
  position?: number | null;
  createdBy?: string | null;
  lastSeenAt?: string | null;
  createdAt?: string | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface AttachmentRow {
  id: string;
  taskId: string;
  filename: string;
  contentType: string;
  byteCount: number;
  position?: number | null;
  createdAt?: string | null;
  uploadedAt?: string | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface ConvoArtifact {
  kind: string;
  title: string;
  body: string;
  refs?: string[];
}

export interface ConvoHandoff {
  instruction: string;
  actionType: "open_url" | "compose" | "call" | "none" | string;
  payload?: string;
}

export interface ConvoRow {
  id: string; // matches taskId
  confirmedIntent?: string | null;
  acceptance?: string | null;
  subtasks?: string[] | null;
  artifact?: ConvoArtifact | null;
  handoff?: ConvoHandoff | null;
  endState?: string | null;
  endStateNote?: string | null;
  assignee?: "me" | "local" | "claude" | string | null;
  convoSeenSeq?: number | null;
  stoppedAt?: string | null;
  claimedBy?: string | null;
  claimUntil?: string | null;
  endStateAt?: string | null;
  runsSinceUser?: number | null;
  verificationReceipt?: VerificationReceipt | null;
  deletedAt?: string | null;
  updatedAt?: string | null;
  rev?: number;
  [key: string]: unknown;
}

export interface TurnRow {
  id: string; // synthetic key `${taskId}:${seq}`
  taskId: string;
  seq: number;
  role: "user" | "provider" | string;
  step: "confirm" | "ground" | "scope" | "decide" | "work" | string;
  provider?: string | null;
  confidence?: number | null;
  question?: string | null;
  options?: string[] | null;
  chosen?: string | null;
  otherText?: string | null;
  /** ADR 0071: 1 to 4 structured questions on a provider turn. Decode with `lib/agentQuestions.ts`. */
  questions?: AgentQuestion[] | null;
  /** ADR 0071: one answer for each question, on the user turn that answers them. */
  answers?: AgentAnswer[] | null;
  inReplyTo?: number | null;
  note?: string | null;
  ts: string;
  [key: string]: unknown;
}

/** One option of an agent question (docs/AGENT_QUESTIONS_SPEC.md §1). */
export interface AgentQuestionOption {
  label: string;
  description?: string | null;
  recommended?: boolean | null;
}

/** One structured agent question. A legacy turn reads as one with header "" and label-only options. */
export interface AgentQuestion {
  header: string;
  question: string;
  multiSelect: boolean;
  options: AgentQuestionOption[];
}

/** The person's answer to one question: the picked labels, or the text typed in Other. */
export interface AgentAnswer {
  chosen: string[];
  otherText?: string | null;
}

export interface WireTurn {
  role: "user" | "provider";
  step: "confirm" | "ground" | "scope" | "decide" | "work";
  provider?: string | null;
  confidence?: number | null;
  question?: string | null;
  options?: string[] | null;
  chosen?: string | null;
  otherText?: string | null;
  questions?: AgentQuestion[] | null;
  answers?: AgentAnswer[] | null;
  inReplyTo?: number | null;
  note?: string | null;
  ts: string;
}

export type SyncedEntity =
  | "task"
  | "area"
  | "project"
  | "checklistItem"
  | "tag"
  | "taskRef"
  | "convo"
  | "attachment"
  | "doSession"
  | "setting";

export type DeletableSyncedEntity =
  | "task"
  | "area"
  | "project"
  | "checklistItem"
  | "tag"
  | "taskRef"
  | "attachment";

export type OutboxOp =
  | {
      clientOpId: string;
      op: "upsert";
      entity: SyncedEntity;
      id: string;
      fields: Record<string, unknown>;
      /** A task upsert that brings the task back from Recently Deleted (ADR 0084). */
      restore?: true;
      queuedAt: number;
    }
  | {
      clientOpId: string;
      op: "delete";
      entity: DeletableSyncedEntity;
      id: string;
      queuedAt: number;
    }
  | {
      clientOpId: string;
      op: "appendTurn";
      taskId: string;
      turn: WireTurn;
      queuedAt: number;
    };

export interface NotSyncedItem {
  clientOpId: string;
  entity: string;
  id: string;
  reason: string;
  /** The ceiling's number when the server refused past a ceiling (ADR 0092). */
  limit?: number;
  at: number;
}

export interface StoreSnapshot {
  tasks: TaskRow[];
  areas: AreaRow[];
  projects: ProjectRow[];
  checklistItems: ChecklistItemRow[];
  tags: TagRow[];
  taskRefs: TaskRefRow[];
  convos: ConvoRow[];
  turns: TurnRow[];
  attachments: AttachmentRow[];
  doSessions: DoSessionRow[];
  settings: Record<string, unknown>;
  /** The account's `stat_days`, replaced whole by each pull that carries them. */
  statDays: StatRow[];
  /** Level offers for Review, replaced whole by each pull. */
  levelOffers: LevelOffer[];
  /** Newest 20 agent runs per task, replaced whole by each pull (`agentRuns=1`, #1914). */
  agentRuns: AgentRun[];
  outbox: OutboxOp[];
  cursor: number;
  userId: string | null;
  lastSyncedAt: number | null;
}

export type SmartDestination =
  | "today"
  | "review"
  | "agent"
  | "upcoming"
  | "repeating"
  | "anytime"
  | "starred"
  | "logbook"
  | "faded";

export type ActiveDestination =
  | { kind: "smart"; id: SmartDestination }
  | { kind: "area"; id: string }
  | { kind: "project"; id: string };

// GET /v1/beta?platform=web&checklist=page (docs/BETA_ONBOARDING_SPEC.md §7,
// ADR 0079). The checklist shows on the Beta page in Settings; `items` gives
// each item's state, the words come from registry/beta.json. The Today card's
// words come from `copy`. A non-member gets `{ member: false }`.
export const zBetaCopy = z.object({
  cardTitle: z.string(),
  cardBody: z.string(),
  cardOpen: z.string(),
  cardDismiss: z.string(),
});
export const zBetaMember = z.object({
  member: z.literal(true),
  /** The seeded checklist project, or null when the server has none. */
  projectId: z.string().nullable(),
  cardDismissedAt: z.number().nullable(),
  copy: zBetaCopy,
  /** The Beta page's items: when the account first used each part, and the tick. */
  items: z.array(z.object({ id: z.string(), did: z.number().nullable(), ticked: z.boolean() })).default([]),
});
export const zBetaState = z.discriminatedUnion("member", [z.object({ member: z.literal(false) }), zBetaMember]);
export type BetaMember = z.infer<typeof zBetaMember>;
export type BetaState = z.infer<typeof zBetaState>;
/** POST /v1/beta/progress: close the Today card, or tick one checklist item by hand. */
export type BetaProgress = { dismissCard: boolean } | { item: string; ticked: boolean };
