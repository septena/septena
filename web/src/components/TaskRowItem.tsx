"use client";

import { SURFACES_CATALOG } from "../lib/generated/registries";
import type { MissedRepeatBehavior } from "../lib/types";
import { pickReviewImage } from "../lib/reviewImage";
import { ReviewImagePreview } from "./ReviewImagePreview";
import { CodeBlocksCopyStrip, CodeRichText } from "./CodeText";

import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Bell,
  Calendar,
  Check,
  CheckSquare,
  CopyPlus,
  ExternalLink,
  Flag,
  Folder,
  History,
  Link2,
  ListChecks,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Share2,
  Square,
  Star,
  Sun,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { isCaretOnLastLine } from "@/lib/caret";
import { attributeLabel, dayValueLabel } from "@/lib/dateBoard";
import { timeSlotLabel } from "@/lib/timeSlot";
import { PROPOSAL_ACCEPT, isProposalBox, observeProposalBox } from "@/lib/proposalAccept";
import { ACTIONS_CATALOG, AGENT_ACCESS, DESIGN_TOKENS, ENTITY_LIMITS, PLAN_UI, registryText } from "@/lib/generated/registries";
import { agentRunReasonText, agentRunStateLabel } from "@/lib/agentRuns";
import { ApiError } from "@/lib/api/client";
import { FILE_UPSELL_ID, parseApiUpsell, upsellMoment } from "@/lib/plans";
import { ceilingNotice } from "@/lib/ceilings";
import {
  completedLocalDay,
  type CoreConversationState,
  type CoreMembership,
  type CoreProjection,
} from "@/lib/core";
import { agentStageTitle } from "@/lib/destinations";
import { COMPLETION_MOTION } from "@/lib/settle";
import {
  conversationInAttributesCard,
  foldedAttributes,
  formatReminderValue,
  inlineAttributes,
  orderTaskRefs,
  referencePlaceholder,
  repeatSummaryLabel,
  taskAttributeLabel,
  taskPageAttributes,
  taskDetailControl,
  taskPageBlockText,
  taskPageBlocks,
  taskPageDepth,
  togglePagePicker,
  turnProviderLine,
  type TaskAttributeId,
  type TaskPageAttribute,
  type TaskPageBlock,
  type TaskPageBlockKind,
} from "@/lib/taskPage";
import { trackedLink } from "@/lib/tracked";
import { assigneeLabel, sharedWaitingTarget, sharingCopy, waitingLabel, waitingName } from "@/lib/waiting";
import type {
  AgentRun,
  AreaRow,
  AttachmentRow,
  ChangesPage,
  ChecklistItemRow,
  ConvoRow,
  ProjectRow,
  ProjectShareInfo,
  TagRow,
  TaskRefRow,
  TaskRow,
  TurnRow,
  AgentAnswer,
} from "@/lib/types";
import { openQuestionTurn as findOpenQuestionTurn, turnAnswers, turnQuestions, answerText } from "@/lib/agentQuestions";
import { relativeAgo } from "@/lib/reviewRow";
import { InlinePlanUpsell } from "./PlanLanguage";
import { QuestionCard } from "./QuestionCard";
import { DateBoardButton, DateBoardInline, DateBoardPopover, anchorOf, type DateBoardAnchor, type FoldedBoardRow } from "./DateBoard";
import {
  AttributeFoldRow,
  EmbeddedListPicker,
  EmbeddedReminderPicker,
  EmbeddedRepeatPicker,
  EmbeddedTagsPicker,
} from "./PagePickers";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from "./ContextMenu";
import { resolveRegistryMenu, type RegistryMenuHandlers } from "./registryMenu";
import { RegistryIcon } from "./RegistryIcon";
import { starterActionForTitle } from "@/lib/starterAction";
import { LeaveChip, leaveRowAttrs, type RowLeave } from "./LeaveChip";
import { SymbolMotion } from "@/components/SymbolMotion";

/** The task row anatomy (surfaces.json `taskRow`, ADR 0068). */
const TASK_ROW = SURFACES_CATALOG.taskRow;
const boxMark = (id: string) =>
  TASK_ROW.box.marks.find((m) => m.id === id) as { icon?: string; opacity?: number; titleTone?: string; boxOpacity?: number };
const TODAY_MARK = boxMark("taskRow.box.today");
const FADED_MARK = boxMark("taskRow.box.faded");

export interface TaskRowItemProps {
  task: TaskRow;
  membership: CoreMembership;
  opacity: number;
  containerLabel?: string | null;
  /** The open page is the task's own list: the inline editor's list pill would repeat its title (#1859). */
  hidesListPill?: boolean;
  /** Opens the list that `containerLabel` names (the row's area or project). */
  onOpenContainer?: () => void;
  selected: boolean;
  multiSelected?: boolean;
  /** Select mode (#841, two or more rows selected): the row shows the selection mark in its checkbox column. */
  selectionMarks?: boolean;
  /** A click on the selection mark: adds the row to the selection or takes it out. */
  onToggleSelect?: () => void;
  expanded: boolean;
  isDeletedView?: boolean;
  isFadedView?: boolean;
  /** Review > Tracked (ADR 0066): the row shows the end-state note and its issue link. */
  isTrackedView?: boolean;
  /** True on off-Today lists (Projects, Areas, Anytime, etc.); false on Today (matching iOS TaskRow.showsTodayIndicator). */
  showsTodayIndicator?: boolean;
  /** True on Projects/Areas when faded tasks are shown inline. */
  showsFadedIndicator?: boolean;
  /** Shared project metadata for this task's project, if shared. */
  projectShare?: ProjectShareInfo | null;
  /** True inside a shared project so rows also show "You" for your own tasks. */
  showsOwnAssignee?: boolean;
  /** Assign To (PROJECT_SHARING_SPEC §8): memberId or null for nobody. */
  onAssignMember?: (memberId: string | null) => void;
  isColorfulAccent?: boolean;
  /** True while this completed/cancelled row lingers in place during the standard settle window. */
  isSettling?: boolean;
  /** True during the final fade-out beat of the settle window. */
  isFadingOut?: boolean;
  /**
   * A completion from another device (docs/TASK_LEAVE_MOTION_SPEC.md §6): the
   * row mounts already done, and still plays the stamp once.
   */
  replayStamp?: boolean;
  /** The row is leaving its list (TASK_LEAVE_MOTION_SPEC §4): its exit, beat and destination chip. */
  leave?: RowLeave | null;
  /** An agent just replied on this row after a sync: the corner dot pops (lib/remoteMoments.ts). */
  dotPop?: boolean;
  draggable?: boolean;
  isDropTarget?: boolean;
  checklistItems: ChecklistItemRow[];
  allTags: TagRow[];
  taskRefs: TaskRefRow[];
  attachments: AttachmentRow[];
  convo: ConvoRow | null;
  turns: TurnRow[];
  agentRuns?: AgentRun[];
  onRetryAgentRun?: (runId: string) => void;
  convoProjection: CoreProjection | null;
  convoState: CoreConversationState | null;
  areas: AreaRow[];
  projects: ProjectRow[];
  todayYMD: string;
  lang: string;
  onRowClick: (e: React.MouseEvent) => void;
  /** A double-click opens the task; a single mouse click only selects it (#1414). */
  onRowDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent) => void;
  onOpenTaskPage?: () => void;
  /** A starter task's button (#938): opens this Settings page (`settings.json` page id). */
  onOpenSettingsPage?: (pageId: string) => void;
  onCollapse?: () => void;
  onToggleDone: () => void;
  onToggleToday: () => void;
  onToggleStar: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  /** task.do (docs/DO_SPEC.md §4.1): start a Do of this open task. */
  onDo?: () => void;
  onUpdateFields: (fields: Record<string, unknown>) => void;
  onSetScheduled: (day: string | null) => void;
  onSetDeadline: (day: string | null) => void;
  onSetTimeSlot: (startTime: string | null, durationMinutes: number | null) => void;
  onSetReminder: (reminderAt: string | null, mode?: "floating" | "fixed") => void;
  onSetRecurrence: (rule: {
    unit: "day" | "week" | "month" | "year" | null;
    interval?: number;
    afterCompletion?: boolean;
    missed?: MissedRepeatBehavior | null;
    paused?: boolean;
  }) => void;
  onMoveTask: (target: { area: string | null; project: string | null }) => void;
  onAddChecklistItem: (title: string) => void;
  onToggleChecklistItem: (item: ChecklistItemRow) => void;
  onDeleteChecklistItem: (item: ChecklistItemRow) => void;
  onToggleTag: (tagId: string) => void;
  onCreateAndToggleTag: (name: string) => void;
  onAddReference: (input: string) => Promise<void>;
  onRemoveReference: (ref: TaskRefRow) => void;
  onUploadAttachment: (file: File) => Promise<void>;
  onDownloadAttachment: (att: AttachmentRow) => Promise<void>;
  onFetchAttachmentBlob?: (att: AttachmentRow) => Promise<Blob>;
  onDeleteAttachment: (att: AttachmentRow) => void;
  upsellsSeen?: readonly string[];
  onMarkUpsellSeen?: (id: string) => void;
  onOpenPlanSheet?: (upsellId: string) => void;
  fileSyncInPlan?: boolean | null;
  attachmentsAllowed?: boolean;
  /** The account adds no files (plan limit `attachmentsGB` 0, ADR 0092): the add-file control shows the plan upsell. */
  addsNoFiles?: boolean;
  onAssignToAgent: (assignee: "claude" | "me") => void;
  /**
   * Discuss on a task with no conversation yet. Hands the task to the user's Claude when the
   * AI mode admits it and an agent is connected; "connectFirst" when it cannot.
   */
  onDiscussStart: () => Promise<"handed" | "connectFirst">;
  /**
   * Answers the open question (docs/AGENT_QUESTIONS_SPEC.md §4). `hold`: a
   * one-tap answer that waits `answerUndoSeconds` for Undo before it is written.
   */
  onAnswerQuestion: (questionTurn: TurnRow, answers: AgentAnswer[], hold: boolean) => void;
  /** The answer held for the undo window on this task's open question, or null. */
  heldAnswer?: { inReplyTo: number; answers: AgentAnswer[] } | null;
  onSendReply: (note: string) => void;
  onAcceptReview: () => void;
  onSendBackReview: (note: string) => void;
  /** Review ▸ Send back on a row opens the task page with the note field open (docs/REVIEW_SPEC.md §2). */
  sendBackOpenInitially?: boolean;
  onReadAgentReply: (sequence: number) => void;
  onStopAgent: () => void;
  onResumeAgent: () => void;
  onLoadHistory: () => Promise<ChangesPage>;
  onKeepFaded?: () => void;
  /** Waiting On… (REVIEW_SPEC §6): opens the sheet. */
  onWaitingOn?: () => void;
  /** Got It Back: only on a waiting task. */
  onGotItBack?: () => void;
  onDropFaded?: () => void;
  onRestoreDeleted?: () => void;
  onCancelTask: () => void;
  onDelete: () => void;
  /**
   * The row menu's Set ▸ and More ▸ items open the quick editor at one control
   * (docs/TASK_DISCLOSURE_SPEC.md): an attribute, or the references block.
   */
  revealAttribute?: InlineReveal | null;
  onRevealConsumed?: () => void;
}

/** What the quick editor can open on request: an attribute's control, or the references block. */
export type InlineReveal = TaskAttributeId | "references";

/** The action that opens an attribute (`opensAttribute`), or Toggle Star for Star. */
function attributeAction(id: TaskAttributeId): string | undefined {
  if (id === "star") return "task.toggleStar";
  const actions = ACTIONS_CATALOG.actions as unknown as Record<string, { opensAttribute?: string }>;
  return Object.keys(actions).find((key) => actions[key].opensAttribute === id);
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isoToLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function formatShortDate(ymd: string | null | undefined, todayYMD: string, lang: string): string | null {
  if (!ymd) return null;
  const clean = ymd.slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return clean;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayYMD);
  if (tm) {
    const tdt = new Date(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
    const diff = Math.round(
      (Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()) -
        Date.UTC(tdt.getFullYear(), tdt.getMonth(), tdt.getDate())) /
        86_400_000,
    );
    if (diff === 0) return registryText("Today", lang);
    if (diff === 1) return registryText("Tomorrow", lang);
  }
  return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const REPEAT_UNITS: Record<string, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  year: "Yearly",
};

/** The day the When board shows as chosen. The Today pin carries no date, so it is today. */
export function whenDay(task: TaskRow, todayYMD: string): string | null {
  return task.scheduled ?? (task.today ? todayYMD : null);
}

/** The When board's Repeat row: "Repeat…", or the rule when the task already repeats. */
export function repeatTitle(task: TaskRow, lang: string): string {
  const unit = task.recurrenceUnit ? REPEAT_UNITS[task.recurrenceUnit] : undefined;
  return unit
    ? `${attributeLabel("repeat", lang)}: ${registryText(unit, lang)}`
    : registryText(ACTIONS_CATALOG.actions["task.repeat"].title, lang);
}

export function openRepeatSelect(select: HTMLSelectElement | null | undefined) {
  if (!select) return;
  select.focus();
  try {
    select.showPicker?.();
  } catch {
    // The browser opens a menu only inside a user gesture. The focus stays on the control.
  }
}

/**
 * iOS TaskCheckbox (Task Row Language v2):
 * - Neutral gray 17px rounded-square stroke (no yellow Today box)
 * - Dashed outline for unratified MCP triage-band proposals (tokens.json `checkbox`)
 * - 7px haloed accent corner dot on committed tasks with unread agent context
 * - Centered inside a fixed 22px column so every row aligns with group header icons
 */
/**
 * True for one pulse after the box goes from open to done: the check pops and
 * the ring plays (COMPLETION_MOTION). `replay` starts from open, so a replayed
 * completion pulses on mount.
 */
export function useCompletionPulse(isDone: boolean, replay = false): boolean {
  const [justChecked, setJustChecked] = useState(false);
  const prevIsDoneRef = useRef(replay ? false : isDone);

  useEffect(() => {
    const wasDone = prevIsDoneRef.current;
    prevIsDoneRef.current = isDone;
    if (!wasDone && isDone) {
      setJustChecked(true);
      const timer = setTimeout(() => setJustChecked(false), COMPLETION_MOTION.pulseRingMs + 40);
      return () => clearTimeout(timer);
    }
    if (!isDone) setJustChecked(false);
  }, [isDone]);

  return justChecked;
}

/**
 * The accept close of a proposal box (`observeProposalBox`): while it plays,
 * the elapsed ms; else null. Re-renders once when it ends. Reduce Motion turns
 * the box solid at once.
 */
function useAcceptClose(start: number | null): number | null {
  const [, setTick] = useState(0);
  const reduced =
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const now = Date.now();
  const active = start !== null && !reduced && now - start < PROPOSAL_ACCEPT.closeMs;
  useEffect(() => {
    if (!active || start === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, PROPOSAL_ACCEPT.closeMs - (Date.now() - start)) + 16);
    return () => clearTimeout(timer);
  }, [active, start]);
  return active && start !== null ? now - start : null;
}

export function TaskCheckboxControl({
  isDone,
  isCancelled,
  isProposal,
  proposalId,
  hasCornerDot,
  dotPop,
  justChecked,
  todayMarkColor,
  fadedMark,
  lang = "en",
  onToggle,
}: {
  isDone: boolean;
  isCancelled: boolean;
  isProposal: boolean;
  /** The task id, for the accept close: a box that was dashed and now is not closes its dashes. */
  proposalId?: string;
  hasCornerDot: boolean;
  /** An agent just replied (lib/remoteMoments.ts): the corner dot pops in. */
  dotPop?: boolean;
  justChecked: boolean;
  /** The Today sun inside an open, committed box (surfaces.json taskRow.box.today, ADR 0068). */
  todayMarkColor?: string;
  /** The faded box: an open, committed box whose outline fades (surfaces.json taskRow.box.faded, ADR 0068). */
  fadedMark?: boolean;
  /** The registry language for the screen-reader label of the faded box. */
  lang?: string;
  onToggle: (e: React.MouseEvent) => void;
}) {
  const isOpen = !isDone && !isCancelled;
  const closeElapsedMs = useAcceptClose(
    proposalId ? observeProposalBox(proposalId, isProposal && isOpen, isOpen) : null,
  );
  // While the dashes close, the box keeps the proposal's drawing.
  const drawsDashed = (isProposal && isOpen) || closeElapsedMs !== null;
  const showsFadedBox = Boolean(fadedMark) && !isDone && !isCancelled && !isProposal;
  const fadedBoxPercent = Math.round((FADED_MARK.boxOpacity ?? 1) * 100);
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={registryText(isDone ? "Mark as Not Done" : "Mark as Complete", lang)}
      className="flex h-[22px] w-[22px] shrink-0 items-center justify-center"
    >
      <span
        className={`relative flex h-[17px] w-[17px] items-center justify-center rounded-[4.5px] border-[1.4px] transition-colors ${
          justChecked ? "animate-check-pop" : ""
        } ${
          isDone
            ? "border-[var(--accent)] bg-[var(--accent)]"
            : drawsDashed
              ? "border-transparent text-[var(--checkbox-stroke)]"
              : "border-[var(--checkbox-stroke)]"
        }`}
        style={
          isDone
            ? { color: "var(--accent-check)" }
            : showsFadedBox
              ? { borderColor: `color-mix(in srgb, var(--checkbox-stroke) ${fadedBoxPercent}%, transparent)` }
              : undefined
        }
      >
        {/* row-mark: taskRow.box.open, taskRow.box.proposal, taskRow.box.faded (outline above) */}
        {drawsDashed && <ProposalDashedOutline closeElapsedMs={closeElapsedMs} />}
        {justChecked && (
          <span
            aria-hidden="true"
            className="animate-check-ring pointer-events-none absolute inset-[-1.4px] rounded-[4.5px] border-[1.5px] border-[var(--accent)]"
          />
        )}
        {/* row-mark: taskRow.box.done */}
        {isDone && <Check className={`h-[11px] w-[11px] stroke-[3] ${justChecked ? "animate-check-mark" : ""}`} />}
        {/* row-mark: taskRow.box.today */}
        {todayMarkColor && !isDone && !isCancelled && !drawsDashed && (
          <Sun
            aria-label={registryText("On Today", lang)}
            className="h-[10px] w-[10px] stroke-[2.5]"
            style={{ color: todayMarkColor, opacity: TODAY_MARK.opacity ?? 1 }}
          />
        )}
        {showsFadedBox && FADED_MARK.icon && (
          <RegistryIcon
            token={FADED_MARK.icon}
            aria-hidden="true"
            className="h-[10px] w-[10px] stroke-[2.5] text-[var(--text-secondary)]"
          />
        )}
        {showsFadedBox && <span className="sr-only">{registryText("Faded", lang)}</span>}
        {/* row-mark: taskRow.box.unread */}
        {hasCornerDot && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -top-[3px] -right-[3px] h-[7px] w-[7px] rounded-full bg-[var(--accent)] ring-[1.5px] ring-[var(--bg-card)] ${
              dotPop ? "septena-dot-pop" : ""
            }`}
          />
        )}
      </span>
    </button>
  );
}

/**
 * The dashed outline of a proposal box, drawn over the 17px box's border area.
 * CSS `border-dashed` leaves the dash length to the browser, so the outline is
 * an SVG stroke with the shared pattern (tokens.json `checkbox`), the same as
 * every other platform. It strokes in the box's current text color.
 *
 * With `closeElapsedMs` (an accept, docs/TASK_ROW_LANGUAGE_SPEC.md §3.1.1) the
 * gap closes to 0 on the registry curve, picking up where the close is by now.
 */
function ProposalDashedOutline({ closeElapsedMs = null }: { closeElapsedMs?: number | null }) {
  const { proposalDash, proposalGap } = DESIGN_TOKENS.checkbox;
  const closeStyle =
    closeElapsedMs === null
      ? undefined
      : ({
          "--septena-proposal-from": `${proposalDash} ${proposalGap}`,
          "--septena-proposal-to": `${proposalDash + proposalGap} 0`,
          animation: `septena-proposal-close ${PROPOSAL_ACCEPT.closeMs}ms ${PROPOSAL_ACCEPT.curve} -${closeElapsedMs}ms forwards`,
        } as CSSProperties);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 17 17"
      className="pointer-events-none absolute inset-[-1.4px] h-[17px] w-[17px]"
    >
      <rect
        x="0.7"
        y="0.7"
        width="15.6"
        height="15.6"
        rx="3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeDasharray={`${proposalDash} ${proposalGap}`}
        style={closeStyle}
      />
    </svg>
  );
}

/**
 * The selection mark in select mode (#841), the same mark every platform draws
 * (registry/icons.json `selection.mark`): an empty ring in the checkbox ink on
 * a row that is not selected, the accent disc with the accent's check ink on a
 * selected row. It stands in the checkbox's 22px column.
 */
export function SelectionMarkControl({
  isSelected,
  label,
  onToggle,
}: {
  isSelected: boolean;
  label: string;
  onToggle: (e: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isSelected}
      aria-label={label}
      onClick={onToggle}
      className="flex h-[22px] w-[22px] shrink-0 items-center justify-center"
    >
      <span
        className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border-[1.4px] transition-colors ${
          isSelected
            ? "border-[var(--accent)] bg-[var(--accent)]"
            : "border-[var(--checkbox-stroke)]"
        }`}
        style={isSelected ? { color: "var(--accent-check)" } : undefined}
      >
        {isSelected && <Check className="h-[11px] w-[11px] stroke-[3]" />}
      </span>
    </button>
  );
}

export function TaskDetailEditor({
  props,
  isPageMode = false,
  onlyKinds,
}: {
  props: TaskRowItemProps;
  isPageMode?: boolean;
  /**
   * Only these page blocks, in this order, with no checkbox and no footer: the
   * Details of the Do screen (`surfaces.json` `doing.screen.details.blocks`,
   * docs/DO_SPEC.md §4). The blocks are the page's own renderers.
   */
  onlyKinds?: readonly TaskPageBlockKind[];
}) {
  const {
    task,
    membership,
    isColorfulAccent = true,
    checklistItems,
    allTags,
    taskRefs,
    attachments,
    convo,
    turns,
    convoState,
    areas,
    projects,
  } = props;

  const [titleDraft, setTitleDraft] = useState(task.title);
  const [notesDraft, setNotesDraft] = useState(task.notes ?? "");
  const [newCheckItem, setNewCheckItem] = useState("");
  const [newTagName, setNewTagName] = useState("");
  const [newRefInput, setNewRefInput] = useState("");
  const [refError, setRefError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fileUpsellId, setFileUpsellId] = useState<string | null>(null);
  const [fileStillSyncing, setFileStillSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [sendBackOpen, setSendBackOpen] = useState(Boolean(props.sendBackOpenInitially));
  const [sendBackNote, setSendBackNote] = useState("");
  const [showHistory, setShowHistory] = useState(isPageMode);
  const [historyPage, setHistoryPage] = useState<ChangesPage | null>(null);
  const [justChecked, setJustChecked] = useState(false);
  // Edit Task in the Answer page's ••• menu: the page goes on to the page depth.
  const [editRequested, setEditRequested] = useState(false);
  const [answerMenuOpen, setAnswerMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const repeatSelectRef = useRef<HTMLSelectElement | null>(null);
  const checklistInputRef = useRef<HTMLInputElement | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const firstStepRef = useRef<HTMLButtonElement | null>(null);
  // Inline disclosure (docs/TASK_DISCLOSURE_SPEC.md): blocks the person opened,
  // the one attribute control open under the bar, the When or Deadline picker,
  // and the ⋯ menu.
  const [revealed, setRevealed] = useState<ReadonlySet<TaskPageBlockKind>>(new Set());
  /** Discuss found nobody to answer, or could not reach the account: the line under the conversation. */
  const [discussProblem, setDiscussProblem] = useState<string | null>(null);
  const [discussWorking, setDiscussWorking] = useState(false);
  const [openPanel, setOpenPanel] = useState<TaskAttributeId | null>(null);
  // Page depth embedded pickers (docs/TASK_PAGE_SPEC.md §3): one open at a time; Escape closes it.
  const [openPagePicker, setOpenPagePicker] = useState<TaskAttributeId | null>(null);
  const [board, setBoard] = useState<{ attribute: "when" | "deadline"; anchor: DateBoardAnchor } | null>(null);
  const [moreMenu, setMoreMenu] = useState<ContextMenuState | null>(null);
  const [pending, setPending] = useState<"checklist" | "file" | "repeat" | null>(null);

  useEscapeToClose(isPageMode && openPagePicker !== null, () => setOpenPagePicker(null));

  useEffect(() => {
    setTitleDraft(task.title);
    setNotesDraft(task.notes ?? "");
    setHistoryPage(null);
    setUploadError(null);
    setFileUpsellId(null);
    setFileStillSyncing(false);
  }, [task.id, task.title, task.notes]);

  useEffect(() => {
    setEditRequested(false);
    setAnswerMenuOpen(false);
    setRevealed(new Set());
    setDiscussProblem(null);
    setOpenPanel(null);
    setOpenPagePicker(null);
    setBoard(null);
    setMoreMenu(null);
  }, [task.id]);

  // A control the person asked for draws on the next render; focus or open it then.
  useEffect(() => {
    if (pending === "checklist") checklistInputRef.current?.focus();
    else if (pending === "file") {
      if (props.addsNoFiles) setFileUpsellId(FILE_UPSELL_ID);
      else fileInputRef.current?.click();
    }
    else if (pending === "repeat") openRepeatSelect(repeatSelectRef.current);
    if (pending) setPending(null);
  }, [pending]);

  const revealBlock = (kind: TaskPageBlockKind) =>
    setRevealed((prev) => (prev.has(kind) ? prev : new Set([...prev, kind])));

  /** Discuss: hands the task to the user's Claude, or says to connect one first. */
  const startDiscuss = () => {
    if (discussWorking || convoState?.hasStarted || convo?.assignee === "claude") return;
    setDiscussProblem(null);
    setDiscussWorking(true);
    props
      .onDiscussStart()
      .then((result) => {
        if (result === "connectFirst") {
          setDiscussProblem(taskDetailControl("conversationConnectFirst", lang));
        }
      })
      .catch(() => setDiscussProblem(taskDetailControl("conversationCheckFailed", lang)))
      .finally(() => setDiscussWorking(false));
  };

  /** Opens one attribute's control in the quick editor. `anchor`: where a picker hangs from. */
  const revealAttribute = (id: InlineReveal, anchor?: DateBoardAnchor) => {
    switch (id) {
      case "when":
      case "deadline":
        if (anchor) setBoard({ attribute: id, anchor });
        break;
      case "checklist":
        revealBlock("checklist");
        setPending("checklist");
        break;
      case "attachments":
        revealBlock("attachments");
        setPending("file");
        break;
      case "discuss":
        revealBlock("conversation");
        startDiscuss();
        break;
      case "references":
        revealBlock("references");
        break;
      case "star":
        props.onToggleStar();
        break;
      case "repeat":
        setOpenPanel("repeat");
        setPending("repeat");
        break;
      case "tags":
      case "list":
      case "reminder":
        setOpenPanel((open) => (open === id ? null : id));
        break;
      default:
        break;
    }
  };

  // The row menu's Set ▸ and More ▸ items (SeptenaApp) open the editor at a control.
  const requestedReveal = props.revealAttribute ?? null;
  useEffect(() => {
    if (!requestedReveal) return;
    revealAttribute(requestedReveal);
    props.onRevealConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedReveal]);

  useEffect(() => {
    if (isPageMode && showHistory && historyPage === null) {
      void props.onLoadHistory().then(setHistoryPage);
    }
  }, [historyPage, isPageMode, props, showHistory]);

  const isDone = task.status === "done" || task.status === "checklistChecked";
  const isCancelled = task.status === "cancelled";
  const isToday = membership.isOnToday;
  const taskTagIds = Array.isArray(task.tags) ? task.tags : [];
  const editorWaitingLabel = waitingLabel(task, props.todayYMD, props.lang, props.projectShare);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== task.title) props.onUpdateFields({ title: trimmed });
    else setTitleDraft(task.title);
  };

  const commitNotes = () => {
    const normalized = notesDraft.trim() ? notesDraft : null;
    if (normalized !== (task.notes ?? null)) props.onUpdateFields({ notes: normalized });
  };

  const moveValue = task.project
    ? `project:${task.project}`
    : task.area
      ? `area:${task.area}`
      : "inbox";

  const openQuestionTurn = findOpenQuestionTurn(turns, Boolean(convoState?.hasOpenProviderQuestion));
  const heldForTurn =
    openQuestionTurn && props.heldAnswer?.inReplyTo === openQuestionTurn.seq ? props.heldAnswer.answers : null;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadError(null);
    setFileStillSyncing(false);
    // A free account adds no files (ADR 0092): the picker, a drop and a paste
    // all land here and show the plan upsell instead.
    if (props.addsNoFiles) {
      setFileUpsellId(FILE_UPSELL_ID);
      return;
    }
    setFileUpsellId(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await props.onUploadAttachment(file);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        setFileUpsellId(parseApiUpsell(err.rawBody) ?? FILE_UPSELL_ID);
      } else if (err instanceof Error && ceilingNotice(err.message, null, props.lang)) {
        setUploadError(ceilingNotice(err.message, null, props.lang)!.message);
      } else {
        setUploadError(err instanceof Error ? err.message : registryText("Upload failed", props.lang));
      }
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadAttachment = async (att: AttachmentRow) => {
    setUploadError(null);
    setFileStillSyncing(false);
    if (!att.uploadedAt && props.fileSyncInPlan === false) {
      setFileUpsellId("file_elsewhere");
      return;
    }
    try {
      await props.onDownloadAttachment(att);
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        setFileUpsellId(parseApiUpsell(err.rawBody) ?? "file_elsewhere");
      } else if (err instanceof ApiError && err.status === 404) {
        if (props.fileSyncInPlan === true && !att.uploadedAt) {
          setFileStillSyncing(true);
        } else if (props.fileSyncInPlan === false || props.attachmentsAllowed === false || !att.uploadedAt) {
          setFileUpsellId("file_elsewhere");
        } else {
          setUploadError(err.message);
        }
      } else {
        setUploadError(err instanceof Error ? err.message : registryText("Download failed", props.lang));
      }
    }
  };

  const todayColor = isColorfulAccent ? "var(--today-gold)" : "var(--accent)";
  const isProposal = isProposalBox(task, membership);
  const last = turns.at(-1);
  useEffect(() => {
    if (last?.role !== "provider") return;
    if (last.seq > (convo?.convoSeenSeq ?? 0)) props.onReadAgentReply(last.seq);
    const key = "agentRead." + task.id;
    try {
      if (last.seq > Number(localStorage.getItem(key))) localStorage.setItem(key, String(last.seq));
    } catch { /* Storage can be disabled. Keep the decision visible. */ }
  }, [task.id, last?.role, last?.seq]);
  const hasCornerDot = false;

  // The registry decides the blocks, their order and the attribute row (#952).
  const lang = props.lang;
  // A starter task's button under its notes (#938): found by the task's title.
  const starterAction = starterActionForTitle(task.title, lang);
  const depth = taskPageDepth(isPageMode, Boolean(convoState?.needsHumanReview), Boolean(openQuestionTurn), editRequested);
  // The Answer page (ADR 0071): the review depth for an open question. No edit
  // chrome; answering is the only commit; Edit Task is in the ••• menu.
  const isAnswerPage = depth === "review" && openQuestionTurn !== null;
  const turnBySeq = new Map(turns.map((t) => [t.seq, t]));
  // The open question shows as the card, above the thread.
  const threadTurns = openQuestionTurn ? turns.filter((t) => t.seq !== openQuestionTurn.seq) : turns;
  // The quick view shows the conversation once it has started (registry
  // `inlineWhenStarted`), so an agent's question or hand-off reads in place.
  // Inline, a checklist, attachments or references block shows when it has
  // content or the person opened it (registry `inlineWhenSet`).
  const shownKinds = new Set<TaskPageBlockKind>(revealed);
  if (checklistItems.length > 0) shownKinds.add("checklist");
  if (attachments.length > 0 || uploading || uploadError || fileUpsellId) shownKinds.add("attachments");
  if (taskRefs.length > 0) shownKinds.add("references");
  const blocks = onlyKinds
    ? taskPageBlocks("page", lang)
        .filter((b) => onlyKinds.includes(b.kind))
        .sort((x, y) => onlyKinds.indexOf(x.kind) - onlyKinds.indexOf(y.kind))
    : taskPageBlocks(depth, lang, undefined, undefined, Boolean(convoState?.hasStarted) || (props.agentRuns?.length ?? 0) > 0, depth === "inline" ? shownKinds : null);
  const attributes = taskPageAttributes(lang);
  const conversationInAttributes = conversationInAttributesCard(depth, blocks);
  const hasHistoryBlock = blocks.some((b) => b.kind === "history");
  const orderedRefs = orderTaskRefs(taskRefs);
  const agentFallbackName = taskPageBlockText("provenance", "agentFallbackName", lang);
  const selfLabel = taskPageBlockText("provenance", "selfLabel", lang);

  const renderAttribute = (attribute: TaskPageAttribute) => {
    switch (attribute.id) {
      case "when":
        return (
          <>
            <button
              type="button"
              onClick={props.onToggleToday}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                isToday
                  ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                  : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Sun className="h-3.5 w-3.5" style={isToday ? { color: todayColor } : undefined} />
              {registryText(isToday ? "Today" : "Move to Today", lang)}
            </button>

            <DateBoardButton
              attribute="when"
              value={whenDay(task, props.todayYMD)}
              today={props.todayYMD}
              lang={props.lang}
              startTime={task.startTime}
              durationMinutes={task.durationMinutes}
              repeatTitle={repeatTitle(task, props.lang)}
              onPick={props.onSetScheduled}
              onClear={() => props.onSetScheduled(null)}
              onTimeSlotChange={props.onSetTimeSlot}
              onRepeat={() => openRepeatSelect(repeatSelectRef.current)}
            />
          </>
        );
      case "deadline":
        return (
          <DateBoardButton
            attribute="deadline"
            value={task.deadline ?? null}
            today={props.todayYMD}
            lang={props.lang}
            red={membership.deadlineRed}
            onPick={props.onSetDeadline}
            onClear={() => props.onSetDeadline(null)}
          />
        );
      case "reminder":
        return (
          <label className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 text-[var(--text-secondary)]">
            <SymbolMotion moment="reminderSet" value={Boolean(task.reminderAt)} whenTrue>
              <Bell className="h-3.5 w-3.5" />
            </SymbolMotion>
            <span>{attribute.label}</span>
            <input
              type="datetime-local"
              value={isoToLocalDatetimeInput(task.reminderAt)}
              onChange={(e) => {
                const val = e.target.value;
                props.onSetReminder(val ? new Date(val).toISOString() : null);
              }}
              className="font-mono-tabular bg-transparent text-[var(--text-primary)] outline-none"
            />
            {task.reminderAt && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  props.onSetReminder(null);
                }}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                title={registryText("Clear reminder", lang)}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </label>
        );
      case "repeat":
        return (
          <>
            <label title={attribute.label} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 text-[var(--text-secondary)]">
              <Repeat className="h-3.5 w-3.5" />
              <select
                ref={repeatSelectRef}
                data-repeat-task={task.id}
                value={task.recurrenceUnit ?? ""}
                onChange={(e) => {
                  const v = e.target.value;
                  props.onSetRecurrence({
                    unit: v ? (v as "day" | "week" | "month" | "year") : null,
                    interval: task.recurrenceInterval ?? 1,
                    afterCompletion: Boolean(task.recurrenceAfterCompletion),
                    paused: Boolean(task.recurrencePaused),
                  });
                }}
                className="bg-transparent text-[var(--text-primary)] outline-none"
              >
                <option value="">{registryText("No repeat", lang)}</option>
                {Object.entries(REPEAT_UNITS).map(([unit, title]) => (
                  <option key={unit} value={unit}>
                    {registryText(title, lang)}
                  </option>
                ))}
              </select>
            </label>

            {task.recurrenceUnit && task.scheduled && (
              <select aria-label={registryText("Repeat schedule", lang)} value={task.recurrenceAfterCompletion ? "completion" : "schedule"}
                onChange={(event) => props.onSetRecurrence({
                  unit: task.recurrenceUnit as "day" | "week" | "month" | "year",
                  interval: task.recurrenceInterval ?? 1,
                  afterCompletion: event.target.value === "completion",
                  paused: Boolean(task.recurrencePaused),
                })}>
                <option value="schedule">{registryText("On scheduled date", lang)}</option>
                <option value="completion">{registryText("After completion", lang)}</option>
              </select>
            )}
            {task.recurrenceUnit && !task.recurrenceAfterCompletion && (
              <label className="inline-flex items-center gap-1 px-2">
                {registryText(SURFACES_CATALOG.missedRepeat.label, props.lang)}
                <select value={task.recurrenceMissed ?? "keepOneOpen"} onChange={(event) => props.onSetRecurrence({
                  unit: task.recurrenceUnit as "day" | "week" | "month" | "year",
                  interval: task.recurrenceInterval ?? 1,
                  afterCompletion: false,
                  missed: event.target.value as MissedRepeatBehavior,
                  paused: Boolean(task.recurrencePaused),
                })}>
                  {SURFACES_CATALOG.missedRepeat.options.map((option) => (
                    <option key={option.id} value={option.id}>{registryText(option.title, props.lang)}</option>
                  ))}
                </select>
              </label>
            )}

            {task.recurrenceUnit && (
              <button
                type="button"
                onClick={() =>
                  props.onSetRecurrence({
                    unit: task.recurrenceUnit as "day" | "week" | "month" | "year",
                    interval: task.recurrenceInterval ?? 1,
                    afterCompletion: Boolean(task.recurrenceAfterCompletion),
                    paused: !task.recurrencePaused,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {task.recurrencePaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                {task.recurrencePaused ? registryText("Paused", lang) : registryText("Active", lang)}
              </button>
            )}
          </>
        );
      case "list":
        return (
          <label title={attribute.label} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 text-[var(--text-secondary)]">
            <Folder className="h-3.5 w-3.5" />
            <select
              value={moveValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "inbox") props.onMoveTask({ area: null, project: null });
                else if (v.startsWith("area:")) props.onMoveTask({ area: v.slice(5), project: null });
                else if (v.startsWith("project:")) {
                  const pId = v.slice(8);
                  const proj = projects.find((p) => p.id === pId);
                  props.onMoveTask({ area: proj?.area ?? null, project: pId });
                }
              }}
              className="bg-transparent text-[var(--text-primary)] outline-none"
            >
              <option value="inbox">{registryText("Inbox (top of Today)", lang)}</option>
              {areas.map((a) => (
                <option key={a.id} value={`area:${a.id}`}>
                  {a.emoji ? `${a.emoji} ` : ""}{a.title}
                </option>
              ))}
              {projects.map((p) => (
                <option key={p.id} value={`project:${p.id}`}>
                  ○ {p.title}
                </option>
              ))}
            </select>
          </label>
        );
      case "tags":
        return (
          <div title={attribute.label} className="flex w-full flex-wrap items-center gap-1.5 text-xs">
            <Tag className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            {allTags.map((t) => {
              const active = taskTagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => props.onToggleTag(t.id)}
                  className={`rounded-full px-2 py-0.5 transition-colors ${
                    active
                      ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                      : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t.name}
                </button>
              );
            })}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTagName.trim()) return;
                props.onCreateAndToggleTag(newTagName);
                setNewTagName("");
              }}
              className="inline-flex"
            >
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder={registryText("+ tag", lang)}
                className="w-20 bg-transparent px-1 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
              />
            </form>
          </div>
        );
      default:
        return null;
    }
  };

  /**
   * Page-depth attribute row (docs/TASK_PAGE_SPEC.md §3): tapping a row folds
   * its embedded picker open inside the page card (no floating popover, no
   * native `datetime-local` or `select`). Only one picker stays open at a time.
   */
  const renderPageAttribute = (attribute: TaskPageAttribute) => {
    const expanded = openPagePicker === attribute.id;
    const toggle = () => setOpenPagePicker((current) => togglePagePicker(current, attribute.id));
    const close = () => setOpenPagePicker(null);

    switch (attribute.id) {
      case "when": {
        const currentWhen = whenDay(task, props.todayYMD);
        const datePart = currentWhen ? dayValueLabel(currentWhen, props.todayYMD, lang) : null;
        const timePart = task.startTime ? (timeSlotLabel(task.startTime, task.durationMinutes) ?? task.startTime) : null;
        const whenValue =
          datePart && timePart
            ? `${datePart} · ${timePart}`
            : datePart ?? timePart ?? taskDetailControl("noDate", lang);
        const whenIsSet = Boolean(datePart || timePart);
        return (
          <AttributeFoldRow
            attributeId="when"
            icon={
              isToday ? (
                <Sun className="h-3.5 w-3.5" style={{ color: todayColor }} />
              ) : (
                <Calendar className="h-3.5 w-3.5" style={whenIsSet ? { color: "var(--accent)" } : undefined} />
              )
            }
            label={attribute.label}
            value={whenValue}
            valueTone={whenIsSet ? "accent" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <DateBoardInline
              key="when"
              attribute="when"
              value={currentWhen}
              today={props.todayYMD}
              lang={lang}
              startTime={task.startTime}
              durationMinutes={task.durationMinutes}
              repeatTitle={repeatTitle(task, lang)}
              onPick={props.onSetScheduled}
              onClear={() => props.onSetScheduled(null)}
              onTimeSlotChange={props.onSetTimeSlot}
              onRepeat={() => setOpenPagePicker("repeat")}
              onClose={close}
            />
          </AttributeFoldRow>
        );
      }
      case "deadline": {
        const deadlineValue = task.deadline
          ? dayValueLabel(task.deadline, props.todayYMD, lang)
          : taskDetailControl("noDate", lang);
        return (
          <AttributeFoldRow
            attributeId="deadline"
            icon={
              <Flag
                className="h-3.5 w-3.5"
                style={membership.deadlineRed ? { color: "var(--overdue-red)" } : undefined}
              />
            }
            label={attribute.label}
            value={deadlineValue}
            valueTone={membership.deadlineRed ? "red" : task.deadline ? "primary" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <DateBoardInline
              key="deadline"
              attribute="deadline"
              value={task.deadline ?? null}
              today={props.todayYMD}
              lang={lang}
              onPick={props.onSetDeadline}
              onClear={() => props.onSetDeadline(null)}
              onClose={close}
            />
          </AttributeFoldRow>
        );
      }
      case "reminder": {
        const reminderValue = formatReminderValue(task.reminderAt, task.reminderSnoozedUntil, props.todayYMD, lang);
        return (
          <AttributeFoldRow
            attributeId="reminder"
            icon={
              <SymbolMotion moment="reminderSet" value={Boolean(task.reminderAt)} whenTrue>
                <Bell className="h-3.5 w-3.5" style={task.reminderAt ? { color: "var(--accent)" } : undefined} />
              </SymbolMotion>
            }
            label={attribute.label}
            value={reminderValue}
            valueTone={task.reminderAt ? "accent" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <EmbeddedReminderPicker
              reminderAt={task.reminderAt}
              reminderMode={task.reminderMode}
              today={props.todayYMD}
              lang={lang}
              onSet={(iso, mode) => props.onSetReminder(iso, mode)}
              onClear={() => props.onSetReminder(null)}
              onClose={close}
            />
          </AttributeFoldRow>
        );
      }
      case "repeat": {
        const repeatValue = repeatSummaryLabel(task, lang);
        return (
          <AttributeFoldRow
            attributeId="repeat"
            icon={<Repeat className="h-3.5 w-3.5" style={task.recurrenceUnit ? { color: "var(--accent)" } : undefined} />}
            label={attribute.label}
            value={repeatValue}
            valueTone={task.recurrenceUnit ? "accent" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <EmbeddedRepeatPicker
              task={task}
              lang={lang}
              onSetRecurrence={props.onSetRecurrence}
              onClose={close}
            />
          </AttributeFoldRow>
        );
      }
      case "list": {
        const project = task.project ? projects.find((p) => p.id === task.project) : undefined;
        const area = task.area ? areas.find((a) => a.id === task.area) : undefined;
        const listValue = project?.title ?? area?.title ?? registryText("Inbox (top of Today)", lang);
        const listIsSet = Boolean(project || area);
        return (
          <AttributeFoldRow
            attributeId="list"
            icon={<Folder className="h-3.5 w-3.5" style={listIsSet ? { color: "var(--accent)" } : undefined} />}
            label={attribute.label}
            value={listValue}
            valueTone={listIsSet ? "primary" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <EmbeddedListPicker
              task={task}
              areas={areas}
              projects={projects}
              lang={lang}
              onMoveTask={props.onMoveTask}
              onClose={close}
            />
          </AttributeFoldRow>
        );
      }
      case "tags": {
        const selectedNames = allTags.filter((t) => taskTagIds.includes(t.id)).map((t) => t.name);
        return (
          <AttributeFoldRow
            attributeId="tags"
            icon={
              <Tag
                className="h-3.5 w-3.5"
                style={selectedNames.length > 0 ? { color: "var(--accent)" } : undefined}
              />
            }
            label={attribute.label}
            value={selectedNames.join(", ")}
            valueTone={selectedNames.length > 0 ? "primary" : "muted"}
            expanded={expanded}
            onToggle={toggle}
          >
            <EmbeddedTagsPicker
              allTags={allTags}
              selectedTagIds={taskTagIds}
              lang={lang}
              onToggleTag={props.onToggleTag}
              onCreateAndToggleTag={props.onCreateAndToggleTag}
            />
          </AttributeFoldRow>
        );
      }
      default:
        return null;
    }
  };

  /**
   * The Discuss card (conversation thread, Review/Accept/Send back, image
   * preview, QuestionCard, artifact, handoff, reply form, and agent runs).
   * On the page depth it renders under the attribute rows inside the attributes
   * block (`conversationInAttributes`); on inline and review depths it renders
   * in the conversation block's registry position.
   */
  const renderConversation = () => (
    <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
          {taskAttributeLabel("discuss", lang)}
          {convoState?.agentStage && (
            <span className="rounded bg-[var(--bg-selected)] px-1.5 py-0.5 text-[10px] font-medium">
              {agentStageTitle(convoState.agentStage)}
            </span>
          )}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => props.onAssignToAgent(convo?.assignee === "claude" ? "me" : "claude")}
            className={`rounded-md px-2 py-1 font-medium ${
              convo?.assignee === "claude"
                ? "bg-[var(--accent)]"
                : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
            style={convo?.assignee === "claude" ? { color: "var(--accent-check)" } : undefined}
          >
            {registryText(convo?.assignee === "claude" ? "Assigned to Claude" : "Assign to Claude", lang)}
          </button>
          {convo?.assignee === "claude" &&
            (convo.stoppedAt ? (
              <button
                type="button"
                onClick={props.onResumeAgent}
                className="rounded-md bg-[var(--accent)] px-2 py-1 font-medium text-[var(--accent-check)]"
              >
                {registryText("Resume", lang)}
              </button>
            ) : (
              <button
                type="button"
                onClick={props.onStopAgent}
                className="rounded-md bg-[var(--bg-hover)] px-2 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {registryText("Stop", lang)}
              </button>
            ))}
        </div>
      </div>

      {discussProblem && <p className="text-[11px] text-[var(--text-secondary)]">{discussProblem}</p>}

      {openQuestionTurn && turnProviderLine(openQuestionTurn.provider, lang) && (
        <p className="text-[10px] text-[var(--text-secondary)]">{turnProviderLine(openQuestionTurn.provider, lang)}</p>
      )}

      {openQuestionTurn && (
        <QuestionCard
          turn={openQuestionTurn}
          lang={lang}
          age={relativeAgo(openQuestionTurn.ts, Date.now(), lang)}
          held={heldForTurn}
          autoFocus={isAnswerPage}
          onAnswer={(answers, hold) => props.onAnswerQuestion(openQuestionTurn, answers, hold)}
        />
      )}

      {convoState?.needsHumanReview && (() => {
        const reviewImage = props.onFetchAttachmentBlob ? pickReviewImage(attachments) : null;
        return (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-hover)] p-2.5">
          <p className="text-[10px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
            {taskPageBlockText("conversation", "reviewKicker", lang)}
          </p>
          <CodeRichText
            text={convo?.endStateNote || taskPageBlockText("conversation", "reviewFallback", lang)}
            lang={lang}
            className="mt-0.5 whitespace-pre-wrap text-[var(--text-primary)] select-text"
          />
          {reviewImage && props.onFetchAttachmentBlob && (
            <ReviewImagePreview
              attachment={reviewImage.attachment}
              extraCount={reviewImage.extraCount}
              lang={lang}
              fetchBlob={() => props.onFetchAttachmentBlob!(reviewImage.attachment)}
            />
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={props.onAcceptReview}
              className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium text-[var(--accent-check)] hover:opacity-90"
            >
              {registryText("Accept", lang)}
            </button>
            <button
              type="button"
              onClick={() => setSendBackOpen((v) => !v)}
              className="rounded-md bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--text-primary)]"
            >
              {registryText("Send Back…", lang)}
            </button>
          </div>
          {sendBackOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!sendBackNote.trim()) return;
                props.onSendBackReview(sendBackNote);
                setSendBackNote("");
                setSendBackOpen(false);
              }}
              className="mt-2 flex gap-1.5"
            >
              <input
                type="text"
                value={sendBackNote}
                onChange={(e) => setSendBackNote(e.target.value)}
                placeholder={registryText("What needs another pass?", lang)}
                className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs outline-none"
              />
              <button
                type="submit"
                disabled={!sendBackNote.trim()}
                className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium disabled:opacity-50"
                style={{ color: "var(--accent-check)" }}
              >
                {registryText("Send back", lang)}
              </button>
            </form>
          )}
        </div>
        );
      })()}

      {convo?.artifact && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
          <p className="font-medium text-[var(--text-primary)]">{convo.artifact.title}</p>
          <CodeRichText
            text={convo.artifact.body}
            lang={lang}
            className="mt-1 whitespace-pre-wrap text-[var(--text-secondary)] select-text"
          />
        </div>
      )}

      {convo?.handoff && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
          <span className="text-[var(--text-secondary)] select-text">{convo.handoff.instruction}</span>
          {convo.handoff.actionType === "open_url" && convo.handoff.payload && (
            <a
              href={convo.handoff.payload}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--accent)] px-2 py-1 font-medium"
              style={{ color: "var(--accent-check)" }}
            >
              Open <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}

      {threadTurns.length > 0 && (
        <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
          {threadTurns.map((turn) => {
            const isUser = turn.role === "user";
            const asked = isUser ? [] : turnQuestions(turn);
            const answers = isUser ? turnAnswers(turn) : [];
            const answeredQuestions =
              isUser && turn.inReplyTo != null ? turnQuestions(turnBySeq.get(turn.inReplyTo) ?? {}) : [];
            const structuredAnswer = isUser && Array.isArray(turn.answers) && answers.length > 0;
            return (
              <div
                key={turn.id}
                className={`rounded-lg px-2.5 py-2 ${
                  isUser
                    ? "ml-6 bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "mr-4 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
                  <span className="font-medium">{isUser ? selfLabel : (turnProviderLine(turn.provider, lang) || turn.provider || agentFallbackName)}</span>
                  <span className="font-mono-tabular">#{turn.seq}</span>
                </div>
                {asked.length > 1 || (asked.length === 1 && asked[0].header) ? (
                  <div className="space-y-1">
                    {asked.map((q, i) => (
                      <div key={i} className="text-[var(--text-primary)] select-text">
                        {q.header && <span className="mr-1.5 text-[10px] font-semibold text-[var(--accent)]">{q.header}</span>}
                        <CodeRichText text={q.question} lang={lang} className="font-medium whitespace-pre-wrap text-[var(--text-primary)] select-text" />
                      </div>
                    ))}
                  </div>
                ) : (
                  turn.question && (
                    <CodeRichText text={turn.question} lang={lang} className="font-medium whitespace-pre-wrap text-[var(--text-primary)] select-text" />
                  )
                )}
                {structuredAnswer ? (
                  <div className="space-y-0.5">
                    {answers.map((a, i) => (
                      <div key={i} className="whitespace-pre-wrap select-text">
                        {answeredQuestions[i]?.header && answers.length > 1 && (
                          <span className="mr-1.5 text-[10px] text-[var(--text-muted)]">{answeredQuestions[i].header}</span>
                        )}
                        <CodeRichText text={answerText(a)} lang={lang} className="font-medium whitespace-pre-wrap select-text" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {turn.chosen && <CodeRichText text={turn.chosen} lang={lang} className="font-medium whitespace-pre-wrap select-text" />}
                    {turn.otherText && <CodeRichText text={turn.otherText} lang={lang} className="whitespace-pre-wrap select-text" />}
                  </>
                )}
                {turn.note && <CodeRichText text={turn.note} lang={lang} className="mt-0.5 whitespace-pre-wrap select-text" />}
              </div>
            );
          })}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!replyDraft.trim()) return;
          props.onSendReply(replyDraft.trim());
          setReplyDraft("");
        }}
        className="flex items-center gap-1.5"
      >
        <input
          type="text"
          value={replyDraft}
          onChange={(e) => setReplyDraft(e.target.value)}
          placeholder={registryText("Write a note or reply in this thread…", lang)}
          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          disabled={!replyDraft.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
          style={{ color: "var(--accent-check)" }}
        >
          <Send className="h-3 w-3" />
        </button>
      </form>

      {(props.agentRuns?.length ?? 0) > 0 && (
        <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2">
          <p className="text-[11px] font-medium text-[var(--text-secondary)]">
            {registryText(AGENT_ACCESS.runs.title, lang)}
          </p>
          <ul className="space-y-1.5">
            {(props.agentRuns ?? []).map((run, idx) => {
              const reason = agentRunReasonText(run, lang);
              const ago = relativeAgo(run.endedAt ?? run.startedAt, Date.now(), lang);
              const dotColor =
                run.state === "failed"
                  ? "var(--overdue-red)"
                  : run.state === "finished" || run.state === "started"
                    ? "var(--accent)"
                    : "var(--text-secondary)";
              return (
                <li key={run.id} className="flex items-start gap-2 text-[11px]">
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: dotColor }}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className="truncate font-medium"
                        style={{ color: run.state === "failed" ? "var(--overdue-red)" : "var(--text-primary)" }}
                      >
                        {agentRunStateLabel(run.state, lang)}
                        {run.agentName ? (
                          <span className="font-normal text-[var(--text-secondary)]"> · {run.agentName}</span>
                        ) : null}
                      </span>
                      {ago && <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">{ago}</span>}
                    </div>
                    {reason && <p className="text-[11px] text-[var(--text-secondary)]">{reason}</p>}
                    {idx === 0 &&
                      run.state === "failed" &&
                      task.status === "open" &&
                      !convo?.stoppedAt &&
                      props.onRetryAgentRun && (
                        <button
                          type="button"
                          onClick={() => props.onRetryAgentRun?.(run.id)}
                          className="mt-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          {registryText(AGENT_ACCESS.runs.tryAgain, lang)}
                        </button>
                      )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );

  const isInline = depth === "inline";
  const pillClass =
    "inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]";
  const iconButtonClass =
    "rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

  /** The When picker's rows for Deadline and Remind (registry `foldsInto: "when"`). */
  const foldedRows = (anchor: DateBoardAnchor): FoldedBoardRow[] =>
    foldedAttributes("when", lang, true).map((attribute) => {
      if (attribute.id === "deadline") {
        return {
          id: attribute.id,
          icon: attribute.icon,
          label: attribute.label,
          value: task.deadline ? dayValueLabel(task.deadline, props.todayYMD, lang) : null,
          red: membership.deadlineRed,
          onActivate: () => setBoard({ attribute: "deadline", anchor }),
        };
      }
      return {
        id: attribute.id,
        icon: attribute.icon,
        label: attribute.label,
        value:
          attribute.id === "reminder" && task.reminderAt
            ? new Date(task.reminderAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })
            : null,
        onActivate: () => {
          setBoard(null);
          revealAttribute(attribute.id);
        },
      };
    });

  /**
   * The quick editor's ⋯ menu (`contextMenus["task.editorMore"]`, docs/TASK_DISCLOSURE_SPEC.md
   * §1 rule 4): grouped like the row menu. Move… and Waiting On… first, then Assign To ▸ and
   * Set ▸, Open, More ▸, and Cancel and Delete last.
   */
  const openMoreMenu = (button: HTMLElement) => {
    const anchor = anchorOf(button);
    const rect = button.getBoundingClientRect();
    const star = ACTIONS_CATALOG.actions["task.toggleStar"];
    const open = !isDone && !isCancelled;
    const shown = [...foldedAttributes("when", lang), ...inlineAttributes("more", lang), ...inlineAttributes("icon", lang)];
    const handlers: RegistryMenuHandlers = {};
    // Every attribute the editor has a control for opens from the action that opens it.
    for (const attribute of shown) {
      const actionId = attributeAction(attribute.id) as keyof typeof ACTIONS_CATALOG.actions | undefined;
      if (!actionId) continue;
      handlers[actionId] = {
        label: attribute.id === "star" ? registryText(task.starred ? star.removeTitle : star.addTitle, lang) : undefined,
        onSelect: () => revealAttribute(attribute.id, anchor),
      };
    }
    handlers["task.addReference"] = { onSelect: () => revealAttribute("references") };
    if (open && props.onWaitingOn && (!editorWaitingLabel || Boolean(waitingName(task)))) {
      handlers["task.waitingOn"] = { onSelect: props.onWaitingOn };
    }
    handlers["task.duplicate"] = { onSelect: props.onDuplicate };
    handlers["task.share"] = { onSelect: props.onShare };
    if (props.onOpenTaskPage) handlers["task.open"] = { onSelect: props.onOpenTaskPage };
    if (open) handlers["task.cancel"] = { onSelect: props.onCancelTask };
    handlers["task.delete"] = { onSelect: props.onDelete };

    const slots: Record<string, ContextMenuEntry[]> = {
      // The ⋯ attributes no registry action opens (Attachments).
      editorAttributes: [...foldedAttributes("when", lang), ...inlineAttributes("more", lang)]
        .filter((attribute) => !attributeAction(attribute.id))
        .map((attribute) => ({
          kind: "item" as const,
          label: attribute.label,
          icon: attribute.icon,
          onSelect: () => revealAttribute(attribute.id, anchor),
        })),
      assignees: [],
    };
    if (open && props.projectShare && props.onAssignMember) {
      const share = props.projectShare;
      slots.assignees = [
        ...share.members.map((m) => ({
          kind: "item" as const,
          label: m.id === share.me ? sharingCopy("you", lang) : m.name,
          checked: task.assignedTo === m.id,
          onSelect: () => props.onAssignMember?.(m.id),
        })),
        { kind: "divider" as const },
        {
          kind: "item" as const,
          label: sharingCopy("nobody", lang),
          checked: !task.assignedTo,
          onSelect: () => props.onAssignMember?.(null),
        },
      ];
    }
    const items = resolveRegistryMenu(ACTIONS_CATALOG.contextMenus["task.editorMore"], handlers, lang, slots);
    setMoreMenu({ x: rect.left, y: rect.bottom + 4, items });
  };

  /**
   * The quick editor's attribute bar (docs/TASK_DISCLOSURE_SPEC.md): a pill for
   * each value that is set, then the inline icons and ⋯. A set value never
   * hides; an empty one is an icon or a ⋯ item, never a pill.
   */
  const renderInlineBar = () => {
    const whenValue = whenDay(task, props.todayYMD);
    const hasTimeValue = Boolean(whenValue || task.deadline || task.reminderAt || task.recurrenceUnit);
    const container = task.project
      ? projects.find((p) => p.id === task.project)?.title
      : task.area
        ? areas.find((a) => a.id === task.area)?.title
        : null;
    const taskTags = allTags.filter((t) => taskTagIds.includes(t.id));
    const panel = openPanel ? attributes.find((a) => a.id === openPanel) : undefined;
    return (
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {hasTimeValue && (
            <button
              type="button"
              title={attributeLabel("when", lang)}
              aria-haspopup="dialog"
              onClick={(e) => setBoard({ attribute: "when", anchor: anchorOf(e.currentTarget) })}
              className={pillClass}
            >
              {whenValue && (
                <>
                  {isToday ? (
                    <Sun className="h-3.5 w-3.5" style={{ color: todayColor }} />
                  ) : (
                    <RegistryIcon token="action.when" className="h-3.5 w-3.5" />
                  )}
                  <span className="text-[var(--text-primary)]">{dayValueLabel(whenValue, props.todayYMD, lang)}</span>
                </>
              )}
              {task.startTime && <span className="font-mono-tabular text-[var(--text-primary)]">{timeSlotLabel(task.startTime, task.durationMinutes) ?? task.startTime}</span>}
              {task.deadline && (
                <>
                  <Flag className={`h-3.5 w-3.5 ${whenValue ? "ml-1" : ""}`} />
                  <span
                    className={`font-mono-tabular ${membership.deadlineRed ? "text-[var(--overdue-red)]" : "text-[var(--text-primary)]"}`}
                  >
                    {dayValueLabel(task.deadline, props.todayYMD, lang)}
                  </span>
                </>
              )}
              {task.reminderAt && <Bell className="ml-1 h-3.5 w-3.5" aria-label={attributeLabel("reminder", lang)} />}
              {task.recurrenceUnit && <Repeat className="ml-1 h-3.5 w-3.5" aria-label={attributeLabel("repeat", lang)} />}
            </button>
          )}
          {container && !props.hidesListPill && (
            <button type="button" title={attributeLabel("list", lang)} onClick={() => revealAttribute("list")} className={pillClass}>
              <RegistryIcon token="action.move" className="h-3.5 w-3.5" />
              <span className="max-w-[160px] truncate text-[var(--text-primary)]">{container}</span>
            </button>
          )}
          {taskTags.map((t) => (
            <button
              key={t.id}
              type="button"
              title={attributeLabel("tags", lang)}
              onClick={() => revealAttribute("tags")}
              className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
            >
              {t.name}
            </button>
          ))}
          {task.starred && (
            <button
              type="button"
              title={registryText(ACTIONS_CATALOG.actions["task.toggleStar"].removeTitle, lang)}
              onClick={props.onToggleStar}
              className={iconButtonClass}
            >
              <SymbolMotion moment="star" value>
                <Star className="h-3.5 w-3.5" style={{ color: "var(--today-gold)", fill: "var(--today-gold)" }} />
              </SymbolMotion>
            </button>
          )}
          <span className="ml-auto flex items-center gap-0.5">
            {inlineAttributes("icon", lang).map((attribute) => (
              <button
                key={attribute.id}
                type="button"
                title={attribute.label}
                aria-label={attribute.label}
                aria-pressed={
                  attribute.id === "tags" ? openPanel === "tags" : attribute.id === "discuss" ? revealed.has("conversation") : undefined
                }
                onClick={(e) => revealAttribute(attribute.id, anchorOf(e.currentTarget))}
                className={iconButtonClass}
              >
                <RegistryIcon token={attribute.icon} className="h-3.5 w-3.5" />
              </button>
            ))}
            <button
              type="button"
              title={registryText("More", lang)}
              aria-label={registryText("More", lang)}
              aria-haspopup="menu"
              onClick={(e) => {
                e.stopPropagation();
                openMoreMenu(e.currentTarget);
              }}
              className={iconButtonClass}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        {panel && <div className="flex flex-wrap items-center gap-2">{renderAttribute(panel)}</div>}
      </div>
    );
  };

  const renderBlock = (block: TaskPageBlock) => {
    switch (block.kind) {
      case "header":
        if (isAnswerPage) {
          return (
            <div className="space-y-0.5">
              <div className="flex items-start gap-1.5">
                <h2 className="min-w-0 flex-1 text-[15px] font-medium text-[var(--text-primary)] select-text">{task.title}</h2>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setAnswerMenuOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={answerMenuOpen}
                    aria-label={registryText("More", lang)}
                    className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {answerMenuOpen && (
                    <div
                      role="menu"
                      className="absolute top-full right-0 z-10 mt-1 min-w-[10rem] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 text-xs shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAnswerMenuOpen(false);
                          setEditRequested(true);
                        }}
                        className="block w-full rounded-md px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        {taskPageBlockText("conversation", "editTaskTitle", lang)}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {props.containerLabel && (
                <p className="text-xs text-[var(--text-muted)]">{props.containerLabel}</p>
              )}
            </div>
          );
        }
        return (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={titleDraft}
              maxLength={ENTITY_LIMITS.titleMax}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  commitTitle();
                  e.currentTarget.blur();
                  props.onCollapse?.();
                } else if (e.key === "Enter") {
                  e.currentTarget.blur();
                } else if (e.key === "Escape" && props.onCollapse) {
                  props.onCollapse();
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-[var(--text-primary)] outline-none"
              placeholder={registryText("Task title", lang)}
            />
            {!isInline && (
            <button
              type="button"
              onClick={props.onToggleStar}
              title={`${registryText(task.starred ? "Unstar" : "Star", lang)} (⌘⌥S)`}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <SymbolMotion moment="star" value={Boolean(task.starred)}>
                <Star
                  className="h-4 w-4"
                  style={task.starred ? { color: "var(--today-gold)", fill: "var(--today-gold)" } : undefined}
                />
              </SymbolMotion>
            </button>
            )}
            {!isPageMode && props.onOpenTaskPage && (
              <button
                type="button"
                onClick={props.onOpenTaskPage}
                title={`${registryText("Open Task Page", lang)} (⌘⌥I)`}
                className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      case "notes":
        if (isAnswerPage) {
          return task.notes ? (
            <CodeRichText
              text={task.notes}
              lang={lang}
              className="text-sm leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)] select-text"
            />
          ) : null;
        }
        return (
          <>
          <textarea
            ref={notesRef}
            value={notesDraft}
            maxLength={ENTITY_LIMITS.notesMax}
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={commitNotes}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                commitNotes();
                e.currentTarget.blur();
                props.onCollapse?.();
              } else if (e.key === "Escape" && props.onCollapse) {
                commitNotes();
                props.onCollapse();
              } else if (
                e.key === "ArrowDown" &&
                !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey &&
                !e.nativeEvent.isComposing &&
                firstStepRef.current &&
                isCaretOnLastLine(e.currentTarget)
              ) {
                // ↓ from the last line enters the first step (#355).
                e.preventDefault();
                firstStepRef.current.focus();
              }
            }}
            rows={isPageMode ? 4 : 3}
            placeholder={taskAttributeLabel("notes", lang)}
            className="w-full resize-y bg-transparent text-sm leading-relaxed text-[var(--text-secondary)] outline-none placeholder:text-[var(--text-secondary)]"
          />
          <CodeBlocksCopyStrip text={notesDraft} lang={lang} />
          {starterAction && props.onOpenSettingsPage && (
            <button
              type="button"
              onClick={() => {
                commitNotes();
                props.onOpenSettingsPage?.(starterAction.settingsPage);
              }}
              className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {starterAction.label}
            </button>
          )}
          </>
        );
      case "attributes":
        if (isInline) return renderInlineBar();
        // The page lists every attribute as a row, set or not, with its picker
        // embedded under the row; the conversation sits directly below inside
        // the Discuss card (docs/TASK_PAGE_SPEC.md §3, docs/TASK_DISCLOSURE_SPEC.md).
        return (
          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
              {attributes.map((attribute) => (
                <Fragment key={attribute.id}>{renderPageAttribute(attribute)}</Fragment>
              ))}
            </div>
            {conversationInAttributes && (
              <div data-discuss-card="attributes">{renderConversation()}</div>
            )}
          </div>
        );
      case "checklist":
        return (
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
            {checklistItems.map((item, index) => (
              <div key={item.id} className="group flex items-center gap-2 text-sm">
                <button
                  type="button"
                  ref={index === 0 ? firstStepRef : undefined}
                  onClick={() => props.onToggleChecklistItem(item)}
                  onKeyDown={(e) => {
                    const notes = notesRef.current;
                    if (index !== 0 || e.key !== "ArrowUp" || !notes) return;
                    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    notes.focus();
                    notes.setSelectionRange(notes.value.length, notes.value.length);
                  }}
                  className="text-[var(--text-secondary)] hover:text-[var(--accent)]"
                >
                  {item.checked ? (
                    <CheckSquare className="h-4 w-4 text-[var(--accent)]" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                </button>
                <span
                  className={`min-w-0 flex-1 ${
                    item.checked ? "text-[var(--text-secondary)] line-through" : "text-[var(--text-primary)]"
                  }`}
                >
                  {item.title}
                </span>
                <button
                  type="button"
                  onClick={() => props.onDeleteChecklistItem(item)}
                  className="opacity-0 text-[var(--text-secondary)] hover:text-[var(--overdue-red)] group-hover:opacity-100"
                  aria-label={registryText("Delete Checklist Item", lang)}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCheckItem.trim()) return;
                props.onAddChecklistItem(newCheckItem);
                setNewCheckItem("");
              }}
              className="flex items-center gap-2"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <input
                ref={checklistInputRef}
                type="text"
                value={newCheckItem}
                maxLength={ENTITY_LIMITS.titleMax}
                onChange={(e) => setNewCheckItem(e.target.value)}
                placeholder={registryText("Add Checklist Item", lang)}
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
              />
            </form>
          </div>
        );
      case "attachments": {
        const hasElsewhereRows = attachments.some((a) => !a.uploadedAt);
        const activeFileUpsell =
          upsellMoment(fileUpsellId) ??
          (props.addsNoFiles ? upsellMoment(FILE_UPSELL_ID) : null) ??
          (props.fileSyncInPlan === false && hasElsewhereRows ? upsellMoment("file_elsewhere") : null);
        const showFilesSyncing =
          !activeFileUpsell && (fileStillSyncing || (props.fileSyncInPlan === true && hasElsewhereRows));
        return (
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <Paperclip className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)]"
                >
                  <button
                    type="button"
                    onClick={() => void handleDownloadAttachment(att)}
                    className="inline-flex items-center gap-1.5 hover:text-[var(--accent)]"
                  >
                    <span className="max-w-[180px] truncate">{att.filename}</span>
                    <span className="font-mono-tabular text-[10px] text-[var(--text-secondary)]">
                      {formatBytes(att.byteCount)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onDeleteAttachment(att)}
                    className="ml-0.5 text-[var(--text-secondary)] hover:text-[var(--overdue-red)]"
                    aria-label={registryText("Delete {name}", lang, { name: att.filename })}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
              {!props.addsNoFiles && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Upload className="h-3 w-3" />
                {registryText(uploading ? "Uploading…" : "Attach file", lang)}
              </button>
              )}
            </div>
            {activeFileUpsell && (
              <InlinePlanUpsell
                moment={activeFileUpsell}
                seen={Boolean(props.upsellsSeen?.includes(activeFileUpsell.id))}
                lang={lang}
                onSeePlus={() => {
                  props.onMarkUpsellSeen?.(activeFileUpsell.id);
                  props.onOpenPlanSheet?.(activeFileUpsell.id);
                }}
              />
            )}
            {showFilesSyncing && (
              <p className="text-[11px] text-[var(--text-secondary)]">
                {registryText(PLAN_UI.status.filesSyncing, lang)}
              </p>
            )}
            {uploadError && <p className="text-[11px] text-[var(--overdue-red)]">{uploadError}</p>}
          </div>
        );
      }
      case "references":
        return (
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              {orderedRefs.map((ref) => {
                const href = ref.snapshot?.url ?? (ref.key.startsWith("url:") ? ref.key.slice(4) : null);
                const label = ref.snapshot?.title || ref.key;
                return (
                  <span
                    key={ref.id}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-hover)] px-2 py-0.5 text-[var(--text-secondary)]"
                  >
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 hover:text-[var(--accent)] hover:underline"
                      >
                        <span className="max-w-[220px] truncate">{label}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="font-mono-tabular max-w-[220px] truncate">{label}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => props.onRemoveReference(ref)}
                      className="ml-0.5 text-[var(--text-secondary)] hover:text-[var(--overdue-red)]"
                      aria-label={registryText("Remove reference", lang)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newRefInput.trim()) return;
                  setRefError(null);
                  try {
                    await props.onAddReference(newRefInput);
                    setNewRefInput("");
                  } catch (err) {
                    setRefError(err instanceof Error ? err.message : registryText("Couldn’t add the reference.", lang));
                  }
                }}
                className="inline-flex flex-1"
              >
                <input
                  type="text"
                  value={newRefInput}
                  onChange={(e) => setNewRefInput(e.target.value)}
                  placeholder={referencePlaceholder(lang)}
                  className="min-w-[180px] flex-1 bg-transparent px-1 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                />
              </form>
            </div>
            {refError && <p className="text-[11px] text-[var(--overdue-red)]">{refError}</p>}
          </div>
        );
      case "conversation":
        // On the page depth, the conversation sits inside the Discuss card
        // under the attributes (docs/TASK_PAGE_SPEC.md §3).
        if (conversationInAttributes) return null;
        return renderConversation();
      case "provenance":
        return (
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            {task.source === "mcp" && (
              <RegistryIcon
                token="task.added_by_agent"
                className="h-3.5 w-3.5 text-[var(--text-secondary)]"
              />
            )}
            <span>
              {block.label}{" "}
              <strong className="font-medium text-[var(--text-secondary)]">
                {task.source === "mcp" ? (task.sourceClient || agentFallbackName) : selfLabel}
              </strong>
              {task.createdAt ? ` · ${new Date(task.createdAt).toLocaleDateString()}` : ""}
            </span>
          </div>
        );
      case "history": {
        if (!showHistory) return null;
        const historyRows = historyPage?.changes ?? null;
        return (
          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
            {historyRows === null ? (
              <span>{registryText("Loading history…", lang)}</span>
            ) : historyRows.length === 0 ? (
              <span>{registryText("No recorded history.", lang)}</span>
            ) : (
              <div className="max-h-36 space-y-1 overflow-y-auto">
                {historyRows.map((h) => (
                  <div key={h.rev} className="font-mono-tabular flex justify-between gap-2">
                    <span className="truncate">{h.actor} · {h.op ?? "edit"}</span>
                    <span className="shrink-0">{new Date(h.at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }
      default:
        return null;
    }
  };

  if (onlyKinds) {
    return (
      <div data-task-id={task.id} className="space-y-3">
        {blocks.map((block) => (
          <Fragment key={block.id}>{renderBlock(block)}</Fragment>
        ))}
      </div>
    );
  }

  return (
    <div
      data-task-id={task.id}
      // The open inline editor: the list fades everything else (globals.css).
      data-inline-open={isPageMode ? undefined : ""}
      className={
        isPageMode
          ? "space-y-4"
          : "bg-[var(--bg-elevated)] px-3 py-3.5"
      }
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void handleFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="flex items-start gap-2.5">
        <div className={isAnswerPage ? "hidden" : "mt-[1px]"}>
          <TaskCheckboxControl
            isDone={isDone}
            isCancelled={isCancelled}
            isProposal={isProposal}
            proposalId={task.id}
            hasCornerDot={hasCornerDot}
            dotPop={props.dotPop}
            justChecked={justChecked}
            onToggle={() => {
              if (!isDone) {
                setJustChecked(true);
                setTimeout(() => setJustChecked(false), COMPLETION_MOTION.pulseRingMs + 40);
              }
              props.onToggleDone();
            }}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          {blocks.map((block) => (
            <Fragment key={block.id}>{renderBlock(block)}</Fragment>
          ))}

          {board && (
            <DateBoardPopover
              key={board.attribute}
              attribute={board.attribute}
              anchor={board.anchor}
              value={board.attribute === "when" ? whenDay(task, props.todayYMD) : (task.deadline ?? null)}
              today={props.todayYMD}
              lang={lang}
              {...(board.attribute === "when"
                ? {
                    startTime: task.startTime,
                    durationMinutes: task.durationMinutes,
                    repeatTitle: repeatTitle(task, lang),
                    onTimeSlotChange: props.onSetTimeSlot,
                    onRepeat: () => revealAttribute("repeat"),
                    folded: foldedRows(board.anchor),
                  }
                : {})}
              onPick={board.attribute === "when" ? props.onSetScheduled : props.onSetDeadline}
              onClear={() => (board.attribute === "when" ? props.onSetScheduled(null) : props.onSetDeadline(null))}
              onClose={() => setBoard(null)}
            />
          )}
          <ContextMenu menu={moreMenu} onClose={() => setMoreMenu(null)} />

          {/* Footer actions: none on the Answer page (ADR 0071 §2). */}
          <div hidden={isAnswerPage} className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
            {hasHistoryBlock && (
              <button
                type="button"
                onClick={async () => {
                  const next = !showHistory;
                  setShowHistory(next);
                  if (next && historyPage === null) {
                    setHistoryPage(await props.onLoadHistory());
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <History className="h-3.5 w-3.5" />
                {taskAttributeLabel("history", lang)}
              </button>
            )}
            {/* The quick editor keeps these in its ⋯ menu (docs/TASK_DISCLOSURE_SPEC.md). */}
            {!isInline && (
            <>
            {props.onDo && (
              <button
                type="button"
                onClick={props.onDo}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RegistryIcon token={ACTIONS_CATALOG.actions["task.do"].icon} className="h-3.5 w-3.5" />
                {registryText(ACTIONS_CATALOG.actions["task.do"].title, lang)}
              </button>
            )}
            <button
              type="button"
              onClick={props.onDuplicate}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              {registryText("Duplicate", lang)}
            </button>
            <button
              type="button"
              onClick={props.onShare}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Share2 className="h-3.5 w-3.5" />
              {registryText("Share…", lang)}
            </button>
            {!isDone && !isCancelled && props.onWaitingOn && (!editorWaitingLabel || Boolean(waitingName(task))) && (
              <button
                type="button"
                onClick={props.onWaitingOn}
                title={editorWaitingLabel ?? undefined}
                className="inline-flex max-w-[16rem] items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RegistryIcon token="action.waiting" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {editorWaitingLabel ?? registryText(ACTIONS_CATALOG.actions["task.waitingOn"].title, props.lang)}
                </span>
              </button>
            )}
            </>
            )}
            {!isDone && !isCancelled && editorWaitingLabel && props.onGotItBack && (
              <button
                type="button"
                onClick={props.onGotItBack}
                className="rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {registryText(ACTIONS_CATALOG.actions["task.gotItBack"].title, props.lang)}
              </button>
            )}
            {!isInline && !isDone && !isCancelled && props.projectShare && props.onAssignMember && (
              <label className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                <RegistryIcon token="action.assign" className="h-3.5 w-3.5 shrink-0" />
                <select
                  aria-label={registryText("Assign To", lang)}
                  value={task.assignedTo ?? ""}
                  onChange={(e) => props.onAssignMember?.(e.target.value || null)}
                  className="bg-transparent text-xs text-inherit focus:outline-none"
                >
                  <option value="">{sharingCopy("nobody", props.lang)}</option>
                  {props.projectShare.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === props.projectShare?.me ? `${m.name} (${sharingCopy("you", props.lang)})` : m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              {!isInline && !isCancelled && !isDone && (
                <button
                  type="button"
                  onClick={props.onCancelTask}
                  className="rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {registryText("Cancel Task", lang)}
                </button>
              )}
              {!isInline && (
              <button
                type="button"
                onClick={props.onDelete}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {registryText("Delete", lang)}
              </button>
              )}
              {!isPageMode && props.onCollapse && (
                <button
                  type="button"
                  onClick={props.onCollapse}
                  className="rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-primary)]"
                >
                  {registryText("Done", lang)}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TaskRowItem(props: TaskRowItemProps) {
  const {
    task,
    membership,
    opacity,
    containerLabel,
    selected,
    multiSelected = false,
    selectionMarks = false,
    expanded,
    isDeletedView,
    isFadedView,
    isTrackedView = false,
    showsTodayIndicator = true,
    showsFadedIndicator = false,
    todayYMD,
    isColorfulAccent = true,
    isFadingOut = false,
    draggable = false,
    isDropTarget = false,
    checklistItems,
    allTags,
    attachments,
    taskRefs,
    convo,
    convoState,
  } = props;

  const isDone = task.status === "done" || task.status === "checklistChecked";
  const justChecked = useCompletionPulse(isDone, Boolean(props.replayStamp));

  if (expanded) {
    return <TaskDetailEditor props={props} />;
  }

  const isCancelled = task.status === "cancelled";
  const isInactive = isDone || isCancelled;
  const isToday = membership.isOnToday;
  const isProposal = isProposalBox(task, membership);
  const last = props.turns.at(-1);
  let read = 0;
  try { read = Number(localStorage.getItem("agentRead." + task.id)); } catch { /* No device storage. */ }
  const hasCornerDot = !isProposal && !isInactive && last?.role === "provider" && last.seq > Math.max(read, props.convo?.convoSeenSeq ?? 0);
  const hasNotes = Boolean(task.notes && task.notes.trim().length > 0);
  const tagMap = new Map(allTags.map((t) => [t.id, t]));
  const resolvedTags = (Array.isArray(task.tags) ? task.tags : [])
    .map((tid) => tagMap.get(tid))
    .filter((t): t is TagRow => Boolean(t));
  const checkedCount = checklistItems.filter((c) => c.checked).length;
  const todayColor = isColorfulAccent ? "var(--today-gold)" : "var(--accent)";
  const hasActiveReminder = Boolean(task.reminderAt && !task.reminderDismissedAt);
  const rowTrackedLink = isTrackedView ? trackedLink(taskRefs) : null;
  const rowTrackedNote = isTrackedView ? convo?.endStateNote?.trim() || null : null;
  const rowWaitingLabel = isDone || isCancelled ? null : waitingLabel(task, props.todayYMD, props.lang, props.projectShare);
  const waitingCoversAssignee = Boolean(rowWaitingLabel && !waitingName(task) && sharedWaitingTarget(task, props.projectShare));
  const rowAssigneeLabel = waitingCoversAssignee
    ? null
    : assigneeLabel(task, props.projectShare, Boolean(props.showsOwnAssignee), props.lang);
  const reminderPastDue =
    hasActiveReminder &&
    Number.isFinite(Date.parse(task.reminderSnoozedUntil || task.reminderAt!)) &&
    Date.parse(task.reminderSnoozedUntil || task.reminderAt!) <= Date.now();

  // Faded is a mark in the box (surfaces.json taskRow.box.faded, ADR 0068), the
  // opposite of the Today sun; the title drops to the secondary color.
  const showFadedMark = Boolean(
    showsFadedIndicator && task.fadedAt && !isDeletedView && !isInactive,
  );
  const deadlineYMD = task.deadline ? task.deadline.slice(0, 10) : null;
  const deadlineIsToday = deadlineYMD === todayYMD;
  // Today once on a row (docs/REVIEW_SPEC.md §2): a deadline of today shows
  // the red "Today" deadline, so the Today sun in the box hides (ADR 0068).
  const showTodayMark = Boolean(
    !showFadedMark &&
      showsTodayIndicator &&
      isToday &&
      !isDeletedView &&
      !isInactive &&
      !task.fadedAt &&
      !deadlineIsToday,
  );
  const scheduledYMD = task.scheduled ? task.scheduled.slice(0, 10) : null;
  const showScheduledDate = Boolean(
    !isInactive &&
      !task.deadline &&
      scheduledYMD &&
      !(!showsTodayIndicator && scheduledYMD <= todayYMD) &&
      !(showTodayMark && scheduledYMD <= todayYMD),
  );
  const completedShort = formatShortDate(completedLocalDay(task.completedAt), todayYMD, props.lang);

  // The trailing cluster in registry order (surfaces.json `taskRow.trailing`, ADR 0068).
  const trailingItems: Record<string, React.ReactNode> = {
    "taskRow.restore": (
      <>
        {isDeletedView && props.onRestoreDeleted && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              props.onRestoreDeleted!();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
          >
            <RotateCcw className="h-3 w-3" />
            {registryText("Restore", props.lang)}
          </button>
        )}
      </>
    ),
    "taskRow.fadedActions": (
      <>
        {isFadedView && props.onKeepFaded && props.onDropFaded && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                props.onKeepFaded!();
              }}
              className="rounded-full bg-[var(--bg-selected)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]"
            >
              {registryText("Keep", props.lang)}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                props.onDropFaded!();
              }}
              className="rounded-full bg-[var(--bg-pill)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
            >
              {registryText("Let go", props.lang)}
            </button>
          </div>
        )}
      </>
    ),
    "taskRow.accept": (
      <>
        {!isDeletedView && !isFadedView && convoState?.needsHumanReview && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              props.onAcceptReview();
            }}
            className="rounded-full bg-[var(--bg-hover)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {registryText("Accept", props.lang)}
          </button>
        )}
      </>
    ),
    "taskRow.tracked": (
      <>
        {rowTrackedNote && (
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <RegistryIcon token="list.tracked" className="h-[11px] w-[11px] shrink-0" />
            <span className="truncate">{rowTrackedNote}</span>
          </span>
        )}
      </>
    ),
    "taskRow.trackedLink": (
      <>
        {rowTrackedLink && (
          <a
            href={rowTrackedLink.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
          >
            <span className="truncate">{rowTrackedLink.label}</span>
            <ExternalLink className="h-[11px] w-[11px] shrink-0" />
          </a>
        )}
      </>
    ),
    "taskRow.waiting": (
      <>
        {rowWaitingLabel && !isDeletedView && (
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <RegistryIcon token="action.waiting" className="h-[11px] w-[11px] shrink-0" />
            <span className="truncate">{rowWaitingLabel}</span>
          </span>
        )}
      </>
    ),
    "taskRow.assignee": (
      <>
        {rowAssigneeLabel && !isDeletedView && (
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <RegistryIcon token="action.assign" className="h-[11px] w-[11px] shrink-0" />
            <span className="truncate">{rowAssigneeLabel}</span>
          </span>
        )}
      </>
    ),
    "taskRow.completed": (
      <>
        {isDone && completedShort && (
          <span className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)]">
            <Check className="h-3 w-3" />
            {completedShort}
          </span>
        )}
      </>
    ),
    "taskRow.cancelled": (
      <>
        {isCancelled && (
          <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
            {task.dropReason === "faded" ? registryText("Let go", props.lang) : registryText("Cancelled", props.lang)}
            {completedShort ? ` · ${completedShort}` : ""}
          </span>
        )}
      </>
    ),
    "taskRow.deadline": (
      <>
        {!isInactive && deadlineYMD && (
          <span
            className={`font-mono-tabular inline-flex items-center gap-0.5 text-[11px] ${
              deadlineIsToday || membership.deadlineRed
                ? "text-[var(--overdue-red)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            <Flag className="h-[11px] w-[11px]" />
            {deadlineIsToday
              ? registryText("Today", props.lang)
              : membership.deadlineRed
                ? registryText("Overdue", props.lang)
                : formatShortDate(deadlineYMD, todayYMD, props.lang)}
          </span>
        )}
      </>
    ),
    "taskRow.scheduled": (
      <>
        {showScheduledDate && (
          <span className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)]">
            <Calendar className="h-[11px] w-[11px]" />
            {formatShortDate(scheduledYMD, todayYMD, props.lang)}
          </span>
        )}
      </>
    ),
    "taskRow.time": (
      <>
        {!isInactive && task.startTime && (
          <span className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)]">
            <RegistryIcon token="date.time" className="h-[11px] w-[11px]" />
            {timeSlotLabel(task.startTime, task.durationMinutes) ?? task.startTime}
          </span>
        )}
      </>
    ),
    "taskRow.checklist": (
      <>
        {checklistItems.length > 0 && (
          <span className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)]">
            <ListChecks className="h-[11px] w-[11px]" />
            {checkedCount}/{checklistItems.length}
          </span>
        )}
      </>
    ),
    "taskRow.tags": (
      <>
        {resolvedTags.slice(0, 2).map((t) => (
          <span
            key={t.id}
            className="max-w-[96px] truncate rounded-full border border-[var(--text-secondary)]/30 px-1.5 py-[1px] text-[10.5px] leading-tight text-[var(--text-secondary)]"
          >
            {t.name}
          </span>
        ))}
        {resolvedTags.length > 2 && (
          <span className="font-mono-tabular text-[10.5px] text-[var(--text-secondary)]">
            +{resolvedTags.length - 2}
          </span>
        )}
      </>
    ),
    "taskRow.attachments": (
      <>
        {attachments.length > 0 && (
          <span className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)]">
            <Paperclip className="h-[11px] w-[11px]" />
            {attachments.length}
          </span>
        )}
      </>
    ),
    "taskRow.reminder": (
      <>
        {hasActiveReminder && (
          <span
            className={`font-mono-tabular inline-flex items-center gap-0.5 text-[11px] ${
              reminderPastDue ? "text-[var(--overdue-red)]" : "text-[var(--text-secondary)]"
            }`}
            aria-label={registryText("Reminder set", props.lang)}
          >
            <Bell className="h-[11px] w-[11px] shrink-0" />
            {reminderBadgeText(task.reminderSnoozedUntil || task.reminderAt!)}
          </span>
        )}
      </>
    ),
    "taskRow.repeat": (
      <>
        {task.recurrenceUnit && (
          <Repeat
            className={`h-[12px] w-[12px] shrink-0 ${
              task.recurrencePaused ? "opacity-40" : "text-[var(--text-secondary)]"
            }`}
            aria-label={registryText("Repeating task", props.lang)}
          />
        )}
      </>
    ),
    "taskRow.starred": (
      <>
        {task.starred && (
          <Star
            className="h-[12px] w-[12px] shrink-0"
            style={{ color: "var(--today-gold)", fill: "var(--today-gold)" }}
            aria-label={registryText("Starred", props.lang)}
          />
        )}
      </>
    ),
  };

  return (
    <div
      className="septena-settle-row"
      data-fading-out={isFadingOut ? "true" : undefined}
      {...leaveRowAttrs(props.leave)}
    >
      <div className="septena-settle-row-inner">
        <div
          data-task-id={task.id}
          draggable={draggable && !isDeletedView}
          onDragStart={props.onDragStart}
          onDragOver={props.onDragOver}
          onDragLeave={props.onDragLeave}
          onDrop={props.onDrop}
          onClick={props.onRowClick}
          onDoubleClick={props.onRowDoubleClick}
          onContextMenu={props.onContextMenu}
          role="button"
          tabIndex={0}
          style={{ opacity }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              props.onRowClick(e as unknown as React.MouseEvent);
            }
          }}
          className={`group relative flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left transition-colors ${
            isDropTarget ? "border-t-2 border-[var(--insertion-mark)]" : ""
          } ${
            selected || multiSelected
              ? "bg-[var(--bg-selected)]"
              : "hover:bg-[var(--bg-hover)]"
          }`}
        >
          {selectionMarks ? (
            <SelectionMarkControl
              isSelected={multiSelected}
              label={registryText(ACTIONS_CATALOG.actions["task.select"].title, props.lang)}
              onToggle={(e) => {
                e.stopPropagation();
                props.onToggleSelect?.();
              }}
            />
          ) : !isDeletedView && (
            <TaskCheckboxControl
              isDone={isDone}
              isCancelled={isCancelled}
              isProposal={isProposal}
              proposalId={task.id}
              hasCornerDot={hasCornerDot}
              dotPop={props.dotPop}
              justChecked={justChecked}
              todayMarkColor={showTodayMark ? todayColor : undefined}
              fadedMark={showFadedMark}
              lang={props.lang}
              onToggle={(e) => {
                e.stopPropagation();
                props.onToggleDone();
              }}
            />
          )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className={`line-clamp-2 text-[15px] leading-[1.3] ${
              isInactive
                ? "text-[var(--text-secondary)] line-through"
                : showFadedMark && FADED_MARK.titleTone === "secondary"
                  ? "text-[var(--text-secondary)]"
                  : "text-[var(--text-primary)]"
            }`}
          >
            {task.title}
            {/* Title-end glyphs (surfaces.json taskRow.titleEnd): inline after the text, not at the right edge. */}
          {hasNotes && (
            <RegistryIcon
              token="action.notes"
              className="ml-1.5 inline-block h-[12px] w-[12px] align-[-1px] text-[var(--text-secondary)]"
              aria-label={registryText("Has notes", props.lang)}
            />
          )}
          </span>
        </div>

        {containerLabel && (
          <div className="mt-0.5 truncate text-[12px] leading-tight text-[var(--text-secondary)]">
            {props.onOpenContainer ? (
              // Its own target: a click opens the list, the rest of the row opens the task.
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.metaKey || e.ctrlKey || e.shiftKey) {
                    props.onRowClick(e);
                    return;
                  }
                  props.onOpenContainer!();
                }}
                onKeyDown={(e) => e.stopPropagation()}
                className="max-w-full truncate text-left hover:text-[var(--text-secondary)] hover:underline"
              >
                {containerLabel}
              </button>
            ) : (
              containerLabel
            )}
          </div>
        )}
      </div>

      {/* Trailing cluster: registry order (surfaces.json taskRow.trailing, ADR 0068). */}
      {/* The cluster keeps its place in layout while the chip shows, so the title
          column keeps its width and never rewraps (§4.1). The chip draws over the
          slot's trailing edge. */}
      <div className="relative flex shrink-0 items-center">
        <div
          className={`flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-secondary)]${props.leave?.chip ? " invisible" : ""}`}
          aria-hidden={props.leave?.chip ? true : undefined}
        >
          {TASK_ROW.trailing.map((item) => (
            <Fragment key={item.id}>{trailingItems[item.id]}</Fragment>
          ))}
        </div>
        {props.leave?.chip ? (
          <div className="absolute inset-y-0 end-0 flex items-center">
            <LeaveChip chip={props.leave.chip} phase={props.leave.phase} />
          </div>
        ) : null}
      </div>
        </div>
      </div>
    </div>
  );
}

/** Row label for an active reminder (Apple `badgeText`): the time today, weekday and time within a week, else month, day and time. 24-hour. */
function reminderBadgeText(iso: string): string {
  const fire = new Date(iso);
  if (!Number.isFinite(fire.getTime())) return "";
  const time = fire.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(fire) - startOf(new Date())) / 86_400_000);
  if (days === 0) return time;
  if (days > 0 && days < 7) return `${fire.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${fire.getFullYear()}-${pad(fire.getMonth() + 1)}-${pad(fire.getDate())}, ${time}`;
}
