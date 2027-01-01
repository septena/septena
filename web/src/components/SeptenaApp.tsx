"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CloudOff,
  HardDrive,
  Folder,
  FolderPlus,
  Keyboard,
  PanelLeft,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Star,
  Sun,
  Tag,
  Trash2,
  Undo2,
  Wifi,
  X,
} from "lucide-react";
import { ApiError, SeptenaApiClient } from "@/lib/api/client";
import { pickReviewImage } from "@/lib/reviewImage";
import { ReviewImagePreview } from "./ReviewImagePreview";
import { CodeBlocksCopyStrip } from "./CodeText";
import {
  completedLocalDay,
  ensureCoreReady,
  fadeFill,
  getCoreVersion,
  localTodayYMD,
  localUtcOffsetSeconds,
  localWallClockTimestamp,
  rowOpacity,
  shouldArmReminder,
  taskViewMembership,
  type CoreConversationState,
  type CoreMembership,
  type CoreProjection,
} from "@/lib/core";
import { evaluateConversation, groupTurnsByTask } from "@/lib/conversation";
import { replacingBrief } from "@/lib/containerNotes";
import { historyStepForKey, isMacPlatform } from "@/lib/historyKeys";
import { isPointerSelectClick } from "@/lib/rowPointer";
import {
  CHECKLIST_CHECKED,
  checklistLayout,
  isChecklistProject,
  suggestedChecklistHeading,
} from "@/lib/projectChecklist";
import { addDays, attributeLabel, deadlineReasonLabel, todayLabel, tomorrowLabel, type DateBoardAttribute } from "@/lib/dateBoard";
import {
  SIDEBAR_DESTINATIONS,
  BADGE_GROUP_IDS,
  destinationGroups,
  destinationInfo,
  newTaskTargetOf,
  reviewGroupOf,
  showsFilterBar,
  type SidebarDestination,
} from "@/lib/destinations";
import {
  fadeInput,
  fadeSettings,
  isInCurrentSweep,
  isSweepDue,
  sweepAnchorDay,
} from "@/lib/fade";
import {
  ACTIONS_CATALOG,
  DESIGN_TOKENS,
  DESTINATIONS,
  DOMAIN_RULES,
  ENTITY_LIMITS,
  FIRST_RUN,
  GENERIC_EMPTY_STATE,
  SETTINGS_REGISTRY,
  SURFACES_CATALOG,
  AGENT_ACCESS,
  registryText,
  PLAN_UI,
} from "@/lib/generated/registries";
import { hexWithAlpha, type HeaderTextureStyle } from "@/lib/headerWash";
import { groupTasksByList, moveIdToTarget, orderByPosition, positionAbove, positionBelow } from "@/lib/listOrder";
import {
  listSortOptions,
  LIST_SORT_SURFACE,
  listSortFor,
  listSortKey,
  listSortPatch,
  nextListSortMap,
  readListSortMap,
  sortListItems,
  bandListItems,
  bandIndex,
  sortedByLine,
  type ListSort,
} from "@/lib/listSort";
import { loadWebPrefs, saveWebPref, type WebDisplayPrefs } from "@/lib/prefs";
import {
  FILING_REJECTIONS_KEY,
  areaProjectPick,
  buildFilingModel,
  filingPick,
  loadFilingRejections,
  showsFilingPill,
  withFilingRejection,
  type FilingKind,
  type FilingRejections,
  type FilingSuggestion,
} from "@/lib/filingSuggestions";
import {
  buildWebUrl,
  destinationPath,
  isPlainLeftClick,
  settingsPath,
  type LogbookTab,
  type ParsedWebRoute,
} from "@/lib/routes";
import { decideRouteApply, decideUrlSync, resolveDeepLinkHome } from "@/lib/historySync";
import {
  AccountSwitchReplaceFailedError,
  AccountSwitchRequiredError,
  type AccountSwitchSummary,
} from "@/lib/sync/accountSwitch";
import {
  WebSyncEngine,
  needsFixedRepeatPrompt,
  type CompletionReceipt,
  type RescheduleMode,
  type SyncState,
} from "@/lib/sync/engine";
import {
  compareWaiting,
  isAssignedToOther,
  isWaitingTask,
  projectShareOf,
  shareMembersLabel,
  sharingCopy,
  waitingName,
} from "@/lib/waiting";
import { CLEARED_MOTION, COMPLETION_MOTION, CompletionSettleController, completionMotionCssVars, type SettleSnapshot } from "@/lib/settle";
import { symbolMotionCssVars } from "@/lib/symbolMotion";
import { SymbolMotion } from "@/components/SymbolMotion";
import {
  LeaveController,
  leaveCause,
  leaveExitOf,
  leaveMotionCssVars,
  leaveTaskOf,
  type LeaveEntry,
  type LeaveSnapshot,
  type LeaveStart,
} from "@/lib/leave";
import {
  agentRepliedIds,
  handedBackIds,
  latestProviderSeq,
  remoteMomentCssVars,
  remoteMomentHoldMs,
  type MomentRow,
} from "@/lib/remoteMoments";
import { isProposalBox } from "@/lib/proposalAccept";
import type { RowLeave, RowLeaveChip } from "./LeaveChip";
import { formatUpcomingDayLabel } from "@/lib/upcomingGroups";
import { TOAST_DURATION_MS, UndoStack, type UndoSnapshot } from "@/lib/sync/undo";
import { INBOX_ZERO_ANNOUNCEMENT, INBOX_ZERO_HOLD_MS, InboxZeroMotionTracker } from "@/lib/inboxZeroMotion";
import { TodaySettleInGate, playTodaySettleIn } from "@/lib/todaySettleIn";
import { playArrival } from "@/lib/arrival";
import type {
  ActiveDestination,
  AgentRun,
  AreaRow,
  CalendarSourceError,
  Entitlement,
  ProjectRow,
  SessionResponse,
  SmartDestination,
  TaskRow,
  LevelOffer,
} from "@/lib/types";
import {
  AGENDA_DEFAULT_DURATION_MINUTES,
  CALENDAR_REFRESH_MIN_MS,
  agendaDropNeighbors,
  agendaDropStarts,
  agendaMinuteForDay,
  agendaMinuteForToday,
  calendarWindowBounds,
  eventsForToday,
  formatMinuteHHMM,
  groupUpcomingEventsByDay,
  isAgendaDroppableTask,
  localStartOfDayMs,
  mergeAgendaEntries,
  shouldRefreshCalendar,
  type AgendaEntry,
  type CalendarEvent,
} from "@/lib/calendar";
import { AgendaCard, type AgendaDropState } from "./AgendaSection";
import { agentRunRetryNote, latestFailedRun } from "@/lib/agentRuns";
import { nextIsoDay } from "@/lib/upcomingGroups";
import { AccountSwitchDialog, type AccountSwitchChoice } from "./AccountSwitchDialog";
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from "./ContextMenu";
import { DateBoardPopover, anchorOf, type DateBoardAnchor } from "./DateBoard";
import { DayClearedBurst } from "./DayClearedBurst";
import { InboxZeroIcon, type InboxZeroIconPhase } from "./InboxZeroIcon";
import { FadeSweepModal } from "./FadeSweepModal";
import { FirstRunModal } from "./FirstRunModal";
import { clearWelcomeSeen, readWelcomeSeen, skipTarget, welcomeScreens, writeWelcomeSeen, type WelcomeCase, type WelcomeScreen } from "@/lib/welcome";
import { seedStarterProject, starterMarkFor } from "@/lib/starterProject";
import { writeStarterMark } from "@/lib/sync/starterOnSignIn";
import { phaseWithoutSession, readLocalMode, writeLocalMode } from "@/lib/localMode";
import { captureSignupRefFromLocation } from "@/lib/signupRef";
import { HeaderWash } from "./HeaderWash";
import { KeyboardShortcutsModal, formatShortcutKeycaps } from "./KeyboardShortcutsModal";
import { resolveRegistryMenu } from "./registryMenu";
import { SupportModal, supportCopy, supportKey } from "./SupportModal";
import { BetaCard, useBeta } from "./BetaCard";
import { Arrival } from "./Arrival";
import { QuickAddModal, type QuickAddInitial } from "./QuickAddModal";
import { QuickFindModal, type CommandBarItem } from "./QuickFindModal";
import { NotesProposalCard } from "./NotesProposalCard";
import { RegistryIcon } from "./RegistryIcon";
import { SettingsModal, type SettingsTab } from "./SettingsModal";
import { PlanSheet, PlanUpsellBanner } from "./PlanLanguage";
import { finishWebCheckout, startWebCheckout } from "@/lib/webCheckout";
import { SystemPreview, type LivePreviewTarget } from "./SystemPreview";
import {
  PLAN_PREVIEW_PRESETS,
  parsePlanPreviewPreset,
  previewEntitlement,
  readStoredPlanPreview,
  writeStoredPlanPreview,
  type PlanPreviewPreset,
} from "@/lib/planPreview";
import { ceilingNotice } from "@/lib/ceilings";
import {
  FILE_UPSELL_ID,
  accountPlan,
  addsNoFiles,
  attachmentsAllowed,
  fileSyncInPlan,
  parseApiUpsell,
  planBrandHex,
  planColors,
  upsellMoment,
} from "@/lib/plans";
import {
  SHARE_TARGET_QUERY_PARAM,
  consumePendingSharePayload,
  parseShareSearchParams,
} from "@/lib/shareTarget";
import { BootSplash } from "./BootSplash";
import { SignInScreen, oidcReturnCard } from "./SignInScreen";
import { TaskPageDrawer } from "./TaskPageDrawer";
import { DoAfterDone, DoNeedsYouNotice, DoNotice, DoScreen, DoStopNote } from "./DoScreen";
import {
  agentRequestTimeMs,
  countAgentRequestsSince,
  currentDo,
  nextDoEnded,
  readFullSession,
  writeFullSession,
  type DoEnded,
  type DoState,
} from "@/lib/doing";
import { WaitingOnDialog } from "./WaitingOnDialog";
import { ReviewRow } from "./ReviewRow";
import { LevelOfferGroup, useShownLevelOffers } from "./LevelOfferGroup";
import { trackedLink } from "@/lib/tracked";
import { reviewAge, reviewContext, reviewMeta } from "@/lib/reviewRow";
import { MovePickerDialog } from "./MovePickerDialog";
import { allFiledIn, isPageOf } from "../lib/places";
import { JoinShareModal } from "./JoinShareModal";
import { ShareProjectModal } from "./ShareProjectModal";
import { findProjectByShareId } from "@/lib/sharing";
import { MemberAvatar, useAccountAvatar } from "./Avatar";
import {
  TaskRowItem,
  openRepeatSelect,
  repeatTitle,
  type TaskRowItemProps,
} from "./TaskRowItem";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { weeklyReflection, type WeeklyReflection } from "@/lib/reflection";
import { LogbookRhythmCard } from "./LogbookRhythmCard";
import {
  WIDE_TASK_PANE_MEDIA_QUERY,
  claudeConnected,
  followTaskPageSelection,
  taskPageBlockText,
  toggleTaskPageInfo,
  type TaskPageHostMode,
} from "@/lib/taskPage";
import type { InlineReveal } from "./TaskRowItem";
import { AnswerHold, answerTurnInput, quickQuestionOf, tapAnswers, turnQuestions, turnsWithHeldAnswer, type HeldAnswer } from "@/lib/agentQuestions";

interface EvaluatedTask {
  task: TaskRow;
  membership: CoreMembership;
  opacity: number;
  convoProjection: CoreProjection | null;
  convoState: CoreConversationState | null;
}

function sumRows(groups: Array<{ items: unknown[] }>): number {
  return groups.reduce((n, g) => n + g.items.length, 0);
}

const NOTICES = SURFACES_CATALOG.notices.items;
const TOP_BAR = SURFACES_CATALOG.topBar;
/** The welcome's question about agents is bounded: no answer means "no agent yet" (ADR 0087). */
const WELCOME_ACCESS_MS = 2000;
/** Task fields whose change can take a row out of the Inbox (file, schedule, close). */
/** The bound on the first-run beta read and on the splash hold after a sign-in on this page. */
const FIRST_RUN_HOLD_MS = 8000;
const INBOX_FILING_FIELDS = ["area", "project", "scheduled", "today", "status", "deletedAt"] as const;

/** The list name of a task in no area or project (the Inbox), on the Review row's meta line. */
const INBOX_TITLE = DESTINATIONS.find((d) => d.id === "inbox")?.title ?? "Inbox";
const AREA_PROJECTS_HEADING =
  SURFACES_CATALOG.prompts.placesScreen.labels.find((l) => l.id === "areaProjectsHeading")?.label ?? "Projects";
const ACCOUNT_SWITCH_FAILED_REPLACE =
  SURFACES_CATALOG.accountSwitch.copy.find((copy) => copy.id === "failedReplace")?.label ??
  "The tasks on this device could not be removed, so nothing was replaced. Sign in again to try once more.";
/** Keyboard row id of the "New Project" line on an area page's project card. */
const AREA_NEW_PROJECT_ROW = "new-project";
const WEEKLY_SWEEP_NOTICE = NOTICES.find((n) => n.id === "weeklySweep")!;
const FADED_PILE_NOTICE = NOTICES.find((n) => n.id === "fadedPile")!;

function ProjectRing({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.min(1, done / total) : 0;
  const r = 5.5;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity="0.35"
      />
      {pct > 0 && (
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.75"
          strokeDasharray={`${pct * c} ${c}`}
          transform="rotate(-90 8 8)"
        />
      )}
    </svg>
  );
}

/** A checklist project's glyph: the ring's circle and stroke, broken into 7
 *  equal dashes. A checklist has no progress, so it never fills. Apple
 *  (`ProjectChecklistIcon`) and Android (`ProjectChecklistGlyph`) match. */
function ProjectChecklistIcon() {
  const r = 5.5;
  const segment = (2 * Math.PI * r) / 7;
  const dash = segment * 0.6;
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity="0.6"
        strokeDasharray={`${dash} ${segment - dash}`}
        strokeDashoffset={dash / 2}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

function formatDayHeading(ymd: string, todayYMD: string, lang: string): string {
  // Upcoming groups tasks with no day under "Later" (upcomingGroups).
  if (ymd === "Later") return registryText("Later", lang);
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const [ty, tm, td] = todayYMD.split("-").map(Number);
  const todayDt = new Date(ty, (tm || 1) - 1, td || 1);
  const diffDays = Math.round((dt.getTime() - todayDt.getTime()) / (24 * 60 * 60 * 1000));
  const formatted = dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (diffDays === 1) return `${tomorrowLabel(lang)} · ${formatted}`;
  if (diffDays === 0) return `${todayLabel(lang)} · ${formatted}`;
  return formatted;
}

/** Every field that a date action can change: what its undo entry restores. */
/** The fields Waiting On… and Got It Back can change, for their undo. */
function waitingFields(task: TaskRow): Record<string, unknown> {
  return {
    waitingOn: task.waitingOn ?? null,
    waitingSince: task.waitingSince ?? null,
    fadedAt: task.fadedAt ?? null,
    ...dateFields(task),
  };
}

function dateFields(task: TaskRow): Record<string, unknown> {
  return {
    scheduled: task.scheduled ?? null,
    deadline: task.deadline ?? null,
    deferredDeadline: task.deferredDeadline ?? null,
    today: Boolean(task.today),
    todaySetOn: task.todaySetOn ?? null,
    startTime: task.startTime ?? null,
    durationMinutes: task.durationMinutes ?? null,
    timeZone: task.timeZone ?? null,
    reminderAt: task.reminderAt ?? null,
    recurrenceAnchorDate: task.recurrenceAnchorDate ?? null,
  };
}

export function SeptenaApp() {
  const apiRef = useRef<SeptenaApiClient | null>(null);
  const engineRef = useRef<WebSyncEngine | null>(null);
  const undoRef = useRef<UndoStack | null>(null);
  const settleRef = useRef<CompletionSettleController | null>(null);
  if (!apiRef.current) apiRef.current = new SeptenaApiClient();
  if (!engineRef.current) engineRef.current = new WebSyncEngine(apiRef.current);
  if (!undoRef.current) undoRef.current = new UndoStack();
  if (!settleRef.current) settleRef.current = new CompletionSettleController();
  const leaveRef = useRef<LeaveController | null>(null);
  if (!leaveRef.current) leaveRef.current = new LeaveController();

  const api = apiRef.current;
  const engine = engineRef.current;
  const undoStack = undoRef.current;
  // Stable, so the first-run agent step keeps its baseline while it polls (#1281).
  const loadAccess = useCallback(() => api.getAccessSummary(), [api]);
  const settle = settleRef.current;
  const leave = leaveRef.current;

  const [bootPhase, setBootPhase] = useState<"loading" | "signed_out" | "signed_in" | "local">("loading");
  // The list is open: signed in, or local mode with no account (ADR 0077). Server
  // work (entitlement, beta, avatar, the first-run after sign-in) still asks for "signed_in".
  const appOpen = bootPhase === "signed_in" || bootPhase === "local";
  // Day-cleared burst: bumps once per completion that empties Today.
  const [dayClearedTrigger, setDayClearedTrigger] = useState(0);
  // Inbox zero motion (docs/INBOX_ZERO_MOTION_SPEC.md). The tracker holds the
  // §2 trigger rules; gesture sites record the row ids before they write.
  const inboxZeroRef = useRef(new InboxZeroMotionTracker());
  const [inboxZeroPhase, setInboxZeroPhase] = useState<InboxZeroIconPhase>("idle");
  const [inboxZeroAnnouncement, setInboxZeroAnnouncement] = useState("");
  const noteInboxGesture = useCallback((ids: readonly string[], clearedTodayArc = false) => {
    inboxZeroRef.current.recordGesture(ids, clearedTodayArc);
    leave.noteGesture(ids);
  }, [leave]);

  // The completion stamp and settle numbers, once, as CSS custom properties
  // that globals.css reads (registry/tokens.json motion.completion).
  useEffect(() => {
    for (const [name, value] of Object.entries({ ...completionMotionCssVars(), ...leaveMotionCssVars(), ...remoteMomentCssVars(), ...symbolMotionCssVars() })) {
      document.documentElement.style.setProperty(name, value);
    }
  }, []);
  const [syncState, setSyncState] = useState<SyncState>(() => engine.getState());
  // A one-tap answer waits `answerUndoSeconds` for Undo, then it is written
  // (docs/AGENT_QUESTIONS_SPEC.md §4). It is never lost: leaving the task,
  // closing the page or hiding the tab writes it at once.
  const answerHoldRef = useRef<AnswerHold | null>(null);
  if (!answerHoldRef.current) {
    answerHoldRef.current = new AnswerHold((held) => {
      void engine.appendUserTurn(held.taskId, { step: "decide", ...held.input });
    });
  }
  const answerHold = answerHoldRef.current;
  const [heldAnswer, setHeldAnswer] = useState<HeldAnswer | null>(null);
  useEffect(() => answerHold.subscribe(setHeldAnswer), [answerHold]);
  useEffect(() => {
    const flush = () => answerHold.flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") answerHold.flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      answerHold.flush();
    };
  }, [answerHold]);
  const [undoSnap, setUndoSnap] = useState<UndoSnapshot>(() => undoStack.getSnapshot());
  const [settleSnap, setSettleSnap] = useState<SettleSnapshot>(() => settle.getSnapshot());

  useEffect(() => {
    const unsub = settle.subscribe(() => setSettleSnap(settle.getSnapshot()));
    return () => {
      unsub();
      settle.clearAll();
    };
  }, [settle]);
  // Task leave motion (docs/TASK_LEAVE_MOTION_SPEC.md): leaving rows hold their slot.
  const [leaveSnap, setLeaveSnap] = useState<LeaveSnapshot>(() => leave.getSnapshot());
  useEffect(() => {
    const unsub = leave.subscribe(() => setLeaveSnap(leave.getSnapshot()));
    return () => {
      unsub();
      leave.clearAll();
    };
  }, [leave]);
  // The words of a remote leave for screen readers (§4.1), in the live region.
  const [leaveAnnouncement, setLeaveAnnouncement] = useState("");
  useEffect(() => {
    if (!leaveAnnouncement) return;
    // Empty the region again, so the same words announce on the next leave.
    const timer = setTimeout(() => setLeaveAnnouncement(""), 4000);
    return () => clearTimeout(timer);
  }, [leaveAnnouncement]);
  const [prefs, setPrefs] = useState<WebDisplayPrefs>(() => loadWebPrefs());
  const [systemDark, setSystemDark] = useState<boolean>(false);
  const [wideTaskPane, setWideTaskPane] = useState<boolean>(false);
  const taskPageMode: TaskPageHostMode = wideTaskPane ? "pane" : "drawer";

  const [destination, setDestination] = useState<ActiveDestination>({ kind: "smart", id: "today" });
  const [logbookTab, setLogbookTab] = useState<LogbookTab>("completed");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  /** Keyboard selection on an area page's project card row (#850, #864). */
  const [selectedNavRowId, setSelectedNavRowId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  // The row menu's Set ▸ / More ▸ items open the quick editor at one control (docs/TASK_DISCLOSURE_SPEC.md).
  const [inlineReveal, setInlineReveal] = useState<{ taskId: string; reveal: InlineReveal } | null>(null);
  const lastEditorCloseAtRef = useRef<number>(0);
  const collapseInlineTask = useCallback(() => {
    lastEditorCloseAtRef.current = Date.now();
    setExpandedTaskId(null);
  }, []);
  const [taskPageId, setTaskPageId] = useState<string | null>(null);
  /** Review ▸ Send back: the task page opens with its note field open. */
  const [sendBackTaskId, setSendBackTaskId] = useState<string | null>(null);
  useEffect(() => {
    if (sendBackTaskId && taskPageId !== sendBackTaskId) setSendBackTaskId(null);
  }, [sendBackTaskId, taskPageId]);
  // The person left the task that holds an answer (the page closed, another
  // task opened): write the held answer now (AGENT_QUESTIONS_SPEC §4).
  useEffect(() => {
    const held = answerHold.current();
    if (held && held.taskId !== taskPageId && held.taskId !== expandedTaskId) answerHold.flush();
  }, [answerHold, expandedTaskId, taskPageId]);
  const [inboxCollapsed, setInboxCollapsed] = useState(false);
  const [todayLoggedExpanded, setTodayLoggedExpanded] = useState(false);
  const [scopeLoggedExpandedIds, setScopeLoggedExpandedIds] = useState<Set<string>>(() => new Set());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tagFilterId, setTagFilterId] = useState<string | null>(null);
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);
  const [composerTitle, setComposerTitle] = useState("");
  // The Checked group of a Checklist project is expanded by default (#860).
  const [checkedCollapsedIds, setCheckedCollapsedIds] = useState<Set<string>>(() => new Set());
  const [creatingChecklistMode, setCreatingChecklistMode] = useState<"plain" | null>(null);
  // New Task in Section (registry section.newTask): an inline composer under one heading.
  // A task is created only on submit with a title, so there is no empty draft row to purge.
  const [sectionComposer, setSectionComposer] = useState<{ headingId: string; title: string } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modals & notices
  const [quickFindOpen, setQuickFindOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddInitial, setQuickAddInitial] = useState<QuickAddInitial | null>(null);
  const handledShareKeyRef = useRef<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The plan sheet opened from a server limit (HTTP 402 `upsell`), by moment id.
  const [upsellSheet, setUpsellSheet] = useState<string | null>(null);
  const [systemPreview, setSystemPreview] = useState(false);
  const [planPreview, setPlanPreview] = useState<PlanPreviewPreset | null>(null);
  const [previewDismissedUpsells, setPreviewDismissedUpsells] = useState<string[]>([]);
  const selectPlanPreview = useCallback((next: PlanPreviewPreset | null) => {
    setPlanPreview(next);
    setPreviewDismissedUpsells([]);
    writeStoredPlanPreview(next);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("previewPlan");
    if (raw !== null) {
      const lowered = raw.trim().toLowerCase();
      if (lowered === "off" || lowered === "none" || lowered === "clear") {
        writeStoredPlanPreview(null);
        setPlanPreview(null);
        return;
      }
      const parsed = parsePlanPreviewPreset(raw);
      if (parsed) {
        writeStoredPlanPreview(parsed);
        setPlanPreview(parsed);
        return;
      }
    }
    setPlanPreview(readStoredPlanPreview());
  }, []);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const effectiveEntitlement = previewEntitlement(planPreview, entitlement);
  const effectiveSyncUpsell = planPreview ? null : syncState.upsell;
  const refreshEntitlement = useCallback(() => {
    if (bootPhase !== "signed_in") return Promise.resolve(null);
    return api
      .getEntitlement()
      .then((e) => {
        setEntitlement(e);
        return e;
      })
      .catch(() => null);
  }, [api, bootPhase]);
  useEffect(() => {
    if (bootPhase === "signed_in") {
      // Back from web checkout (#43): pull the purchase onto the server first.
      void finishWebCheckout(api).then(() => refreshEntitlement());
    } else {
      setEntitlement(null);
    }
  }, [api, bootPhase, refreshEntitlement]);
  const upsellsSeen = useMemo(
    () => (Array.isArray(syncState.snapshot.settings.upsellsSeen) ? (syncState.snapshot.settings.upsellsSeen as string[]) : []),
    [syncState.snapshot.settings.upsellsSeen],
  );
  const effectiveUpsellsSeen = planPreview ? previewDismissedUpsells : upsellsSeen;
  const markUpsellSeen = useCallback(
    (id: string) => {
      if (planPreview) {
        setPreviewDismissedUpsells((prev) => (prev.includes(id) ? prev : [...prev, id]));
        return;
      }
      if (upsellsSeen.includes(id)) return;
      void engine.setSetting("upsellsSeen", [...upsellsSeen, id]);
    },
    [engine, planPreview, upsellsSeen],
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [routeReady, setRouteReady] = useState(false);
  const hasSyncedInitialUrlRef = useRef(false);
  const initialRouteCanonicalizeRef = useRef(false);
  const applyingPopStateRef = useRef(false);
  const deepLinkTaskIdRef = useRef<string | null>(null);
  /** A new session for another account, waiting for the user's answer (#575). Null: no question. */
  const [accountSwitch, setAccountSwitch] = useState<
    { userId: string; summary: AccountSwitchSummary } | null
  >(null);
  const [accountSwitchReplaceFailed, setAccountSwitchReplaceFailed] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Contact Support (ADR 0054): the modal and the unread replies' dot.
  // Beta mode (SUPPORT_SPEC §11.2) is the same form with diagnostics always on.
  const [supportMode, setSupportMode] = useState<"support" | "beta" | null>(null);
  const supportOpen = supportMode !== null;
  const [supportUnread, setSupportUnread] = useState(0);
  // The beta Today card (docs/BETA_ONBOARDING_SPEC.md §7): testers only, read at sign-in.
  const betaController = useBeta(api, bootPhase === "signed_in");
  const { beta, clear: clearBeta } = betaController;
  // A failed read keeps the Beta tab, so its page can say why and offer Try again (every new account is
  // in the beta, ADR 0078).
  const betaTester = beta !== null || betaController.status === "failed";
  // Day one (#1260, docs/FIRST_RUN_JOURNEY_SPEC.md A8): for 24 hours after the first run, Today shows one
  // line that says where new tasks go, above the welcome project's first task.
  const onboardedAtSetting = syncState.snapshot.settings.onboardedAt;
  const [dayOne, setDayOne] = useState(false);
  useEffect(() => {
    const at = onboardedAtSetting ? Date.parse(String(onboardedAtSetting)) : NaN;
    if (!Number.isFinite(at)) {
      setDayOne(false);
      return;
    }
    const left = at + 24 * 60 * 60 * 1000 - Date.now();
    setDayOne(left > 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setDayOne(false), Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [onboardedAtSetting]);
  // The account avatar (#857): cached, refreshed after sign-in, edits flushed when online.
  const accountAvatar = useAccountAvatar(api, bootPhase === "signed_in");
  // The dot on Settings, About, Contact Support: read when Settings opens.
  useEffect(() => {
    if (!settingsOpen) return;
    let cancelled = false;
    api
      .supportConversation(supportKey())
      .then((c) => {
        if (!cancelled) setSupportUnread(c.unread);
      })
      .catch(() => {
        // The dot stays as it was; the modal reads again when it opens.
      });
    return () => {
      cancelled = true;
    };
  }, [api, settingsOpen]);
  /** The tasks of the open keep-or-let-go sheet, fixed when it opens. Null: closed. */
  const [sweepTasks, setSweepTasks] = useState<TaskRow[] | null>(null);
  const [waitingTaskId, setWaitingTaskId] = useState<string | null>(null);
  /** Project ▸ Move… (`project.move`): the project whose area picker is open. */
  const [movingProjectId, setMovingProjectId] = useState<string | null>(null);
  /** Project ▸ Share Project… (`project.share`): the project whose share sheet is open. */
  const [shareProjectId, setShareProjectId] = useState<string | null>(null);
  /** Join a Shared Project… (`sidebar.joinShared` or `/join/<token>`). */
  const [joinShareOpen, setJoinShareOpen] = useState(false);
  const [pendingJoinToken, setPendingJoinToken] = useState<string | null>(null);
  /** The welcome after sign-in or a local start (ADR 0087): its screens, the one on show, and how it
   * ends (an account stamps `onboardedAt` and seeds the starter project; local mode did both already).
   * Null: closed. */
  const [welcome, setWelcome] = useState<{ screens: WelcomeScreen[]; index: number; ends: "account" | "local" } | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const firstRunOpen = welcome !== null;
  const welcomeNeedsAccountEmail = Boolean(
    bootPhase === "signed_in" && welcome?.screens.some((s) => s.kind === "letters"),
  );
  useEffect(() => {
    if (!welcomeNeedsAccountEmail) return;
    let cancelled = false;
    void api
      .listIdentities()
      .then((res) => {
        if (cancelled) return;
        const email = res.identities.find((i) => i.provider === "email")?.label ?? null;
        setAccountEmail(email);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, welcomeNeedsAccountEmail]);
  /** The session began on the sign-in screen in this tab, not from a stored session. */
  const signedInHereRef = useRef(false);
  /**
   * A sign-in on this page holds the boot splash until the first-run decision is made (the step is set),
   * so the empty app never flashes before the beta, agent or "Welcome back" step. Bounded by
   * FIRST_RUN_HOLD_MS. A stored session (page reload) never sets it.
   */
  const [firstRunHold, setFirstRunHold] = useState(false);
  /** The sign-in began in local mode: the device's tasks move into the account (ADR 0077). */
  const fromLocalRef = useRef(false);
  /** Local mode: the account step open over the list ("createAccount" or "account"). Null: closed. */
  const [localSignIn, setLocalSignIn] = useState<"createAccount" | "account" | null>(null);
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [datePicker, setDatePicker] = useState<{
    attribute: DateBoardAttribute;
    taskIds: string[];
    anchor: DateBoardAnchor;
    /** Later on a Do: a saved date ends this Do (docs/DO_SPEC.md §2.3). */
    doSessionId?: string;
    doStartedMs?: number;
  } | null>(null);

  // Inline creation & container notes
  const [creatingKind, setCreatingKind] = useState<"area" | "project" | "heading" | null>(null);
  const [creatingAreaId, setCreatingAreaId] = useState<string | null>(null);
  const [creatingInsertIndex, setCreatingInsertIndex] = useState<number | null>(null);
  const [newContainerTitle, setNewContainerTitle] = useState("");
  const [showContainerNotes, setShowContainerNotes] = useState(false);
  // The phone top bar's Star: show only starred tasks of the open list (registry topBar `star`).
  const [starredOnly, setStarredOnly] = useState(false);
  const [containerNotesDraft, setContainerNotesDraft] = useState("");
  const activeDestinationRef = useRef<ActiveDestination>(destination);
  activeDestinationRef.current = destination;

  // Drag-and-drop state
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [draggedSidebarItem, setDraggedSidebarItem] = useState<
    | { kind: "area"; id: string }
    | { kind: "project"; id: string }
    | { kind: "magicPlus" }
    | null
  >(null);
  // Magic Plus press and hold: the timer, where the press started, and
  // whether it opened the menu (the click that follows then does nothing).
  const magicHold = useRef<{ timer?: number; x: number; y: number; held: boolean }>({ x: 0, y: 0, held: false });
  const [magicPlusTarget, setMagicPlusTarget] = useState<
    | { kind: "area"; index: number; label: string }
    | { kind: "project"; areaId: string | null; index: number; label: string }
    | null
  >(null);
  const [dropTargetTaskId, setDropTargetTaskId] = useState<string | null>(null);
  // A project heading in drag. Kept apart from draggedTaskId so a heading never lands on a
  // task row or on the sidebar: it only reorders among the project's headings.
  const [draggedHeadingId, setDraggedHeadingId] = useState<string | null>(null);
  const [dropTargetHeadingId, setDropTargetHeadingId] = useState<string | null>(null);
  const [dropTargetSidebar, setDropTargetSidebar] = useState<string | null>(null);
  const [agendaDropTarget, setAgendaDropTarget] = useState<AgendaDropState | null>(null);

  // Subscribed calendar events (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #1538)
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [calendarErrors, setCalendarErrors] = useState<CalendarSourceError[]>([]);
  const [calendarNowMs, setCalendarNowMs] = useState<number>(() => Date.now());
  const calendarFetchRef = useRef<{ fetchedAt: number | null; day: string | null; inFlight: boolean }>({
    fetchedAt: null,
    day: null,
    inFlight: false,
  });

  // Reminders
  const [dueReminderTask, setDueReminderTask] = useState<TaskRow | null>(null);
  const notifiedRemindersRef = useRef<Set<string>>(new Set());

  const [coreVersion, setCoreVersion] = useState<string>("");
  const [todayYMD, setTodayYMD] = useState<string>(() => localTodayYMD());
  const composerRef = useRef<HTMLInputElement | null>(null);

  // One timer for the info toast: a new message restarts the full
  // `toastDurationSeconds`, so an earlier timer never hides it early.
  const infoToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    setInfoToast(msg);
    if (infoToastTimerRef.current) clearTimeout(infoToastTimerRef.current);
    infoToastTimerRef.current = setTimeout(() => setInfoToast(null), TOAST_DURATION_MS);
  }, []);

  // Agent run log (docs/TASK_FACTORY_SPEC.md §9, #1914): newest 20 runs per task.
  const agentRunsByTask = useMemo(() => {
    const map = new Map<string, AgentRun[]>();
    for (const run of syncState.snapshot.agentRuns) {
      const list = map.get(run.taskId);
      if (list) list.push(run);
      else map.set(run.taskId, [run]);
    }
    return map;
  }, [syncState.snapshot.agentRuns]);

  const failedRunByTask = useMemo(() => {
    const map = new Map<string, AgentRun>();
    for (const [taskId, runs] of agentRunsByTask) {
      const failed = latestFailedRun(runs);
      if (failed) map.set(taskId, failed);
    }
    return map;
  }, [agentRunsByTask]);

  const retryAgentRun = useCallback(
    async (taskId: string, runId: string) => {
      try {
        const outcome = await engine.retryAgentRun(taskId, runId);
        const note = agentRunRetryNote(outcome, prefs.language);
        if (note) showToast(note);
      } catch {
        const note = agentRunRetryNote("failed", prefs.language);
        if (note) showToast(note);
      }
    },
    [engine, prefs.language, showToast],
  );

  // Level offers (ADR 0098): Review shows them under Your turn, out of the badge.
  const levelOffers = useShownLevelOffers(syncState.snapshot.levelOffers, prefs.language);
  const answerLevelOffer = useCallback(
    async (offer: LevelOffer, answer: "allow" | "not_now") => {
      try {
        const result = await engine.answerLevelOffer(offer, answer);
        if (result === "ended" && answer === "allow") showToast(registryText(AGENT_ACCESS.offer.ended, prefs.language));
      } catch {
        showToast(registryText(SURFACES_CATALOG.prompts.items.find((p) => p.id === "changeNotSaved")?.title ?? "", prefs.language));
      }
    },
    [engine, prefs.language, showToast],
  );

  const handleChangePref = useCallback(
    <K extends keyof WebDisplayPrefs>(key: K, value: WebDisplayPrefs[K]) => {
      setPrefs((prev) => ({ ...prev, [key]: value }));
      saveWebPref(key, value);
    },
    [],
  );

  // Track system dark mode changes cleanly.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Track wide-window breakpoint for the docked trailing task page pane (docs/TASK_PAGE_SPEC.md §2).
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(WIDE_TASK_PANE_MEDIA_QUERY);
    setWideTaskPane(mq.matches);
    const handler = (e: MediaQueryListEvent) => setWideTaskPane(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Apply a parsed URL route to app navigation state (used on mount and popstate).
  const applyParsedRoute = useCallback(
    (parsed: ParsedWebRoute) => {
      if (parsed.expandFaded) {
        handleChangePref("reviewFadedExpanded", true);
      }
      if (parsed.destination) {
        setDestination(parsed.destination);
      }
      setLogbookTab(parsed.logbookTab);
      setTagFilterId(parsed.tagFilterId);
      setTaskPageId(parsed.taskPageId);
      setSettingsOpen(parsed.settingsOpen);
      setSystemPreview(parsed.systemPreview);
      if (parsed.settingsTab) {
        setSettingsTab(parsed.settingsTab);
      }
      setExpandedTaskId(null);
      setSelectedTaskId(null);
      setSelectedIds(new Set());
      if (parsed.taskPageId && !parsed.destination) {
        deepLinkTaskIdRef.current = parsed.taskPageId;
      }
      if (parsed.joinInviteToken) {
        setPendingJoinToken(parsed.joinInviteToken);
        setJoinShareOpen(true);
      }
    },
    [handleChangePref],
  );

  // Read the initial browser URL on mount and follow Back/Forward navigation.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const readFlags = () => ({
      applyingPopState: applyingPopStateRef.current,
      hasSyncedInitialUrl: hasSyncedInitialUrlRef.current,
      initialRouteCanonicalize: initialRouteCanonicalizeRef.current,
    });
    const run = (trigger: "mount" | "popstate") => {
      const decision = decideRouteApply({
        trigger,
        pathname: window.location.pathname,
        search: window.location.search,
        flags: readFlags(),
      });
      applyingPopStateRef.current = decision.flags.applyingPopState;
      initialRouteCanonicalizeRef.current = decision.flags.initialRouteCanonicalize;
      applyParsedRoute(decision.route);
    };
    run("mount");
    setRouteReady(true);

    const onPopState = () => run("popstate");
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [applyParsedRoute]);

  // Keep the browser URL in sync with the active destination, task page, or settings tab.
  // Never overwrite the URL while loading/signed out or while OIDC / Web Share params await handling.
  useEffect(() => {
    if (typeof window === "undefined" || !routeReady) return;
    const nextUrl = buildWebUrl({
      destination,
      logbookTab,
      tagFilterId,
      taskPageId,
      settingsOpen,
      settingsTab,
      systemPreview,
    });
    const decision = decideUrlSync({
      routeReady,
      systemPreview,
      appOpen,
      search: window.location.search,
      joinShareOpen,
      pendingJoinToken,
      nextUrl,
      currentUrl: `${window.location.pathname}${window.location.search}`,
      flags: {
        applyingPopState: applyingPopStateRef.current,
        hasSyncedInitialUrl: hasSyncedInitialUrlRef.current,
        initialRouteCanonicalize: initialRouteCanonicalizeRef.current,
      },
    });
    applyingPopStateRef.current = decision.flags.applyingPopState;
    hasSyncedInitialUrlRef.current = decision.flags.hasSyncedInitialUrl;
    initialRouteCanonicalizeRef.current = decision.flags.initialRouteCanonicalize;
    if (decision.action === "replace") window.history.replaceState({}, "", decision.url);
    else if (decision.action === "push") window.history.pushState({}, "", decision.url);
  }, [bootPhase, destination, joinShareOpen, logbookTab, pendingJoinToken, routeReady, settingsOpen, settingsTab, systemPreview, tagFilterId, taskPageId]);

  // Register offline shell Service Worker.
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
  }, []);

  // Handle PWA Web Share Target hand-offs (?share_target=<id> from sw.js POST
  // and backwards-compatible GET ?share_title=&share_text=&share_url= params).
  useEffect(() => {
    if (typeof window === "undefined" || !appOpen) return;
    const params = new URLSearchParams(window.location.search);
    const shareTargetId = params.get(SHARE_TARGET_QUERY_PARAM);
    if (shareTargetId) {
      const shareKey = `target:${shareTargetId}`;
      if (handledShareKeyRef.current === shareKey) return;
      handledShareKeyRef.current = shareKey;
      const cleanPath = destinationPath(destination, logbookTab);
      void consumePendingSharePayload(shareTargetId)
        .then((payload) => {
          window.history.replaceState({}, "", cleanPath);
          if (!payload) return;
          setQuickAddInitial({
            addedVia: "share",
            title: payload.title,
            notes: payload.notes,
            referenceUrl: payload.referenceUrl,
            referenceTitle: payload.referenceTitle,
            files: payload.files,
            today: false,
          });
          setQuickAddOpen(true);
        })
        .catch(() => {
          window.history.replaceState({}, "", cleanPath);
        });
      return;
    }

    const queryPayload = parseShareSearchParams(window.location.search);
    if (!queryPayload) return;
    const shareKey = `query:${window.location.search}`;
    if (handledShareKeyRef.current === shareKey) return;
    handledShareKeyRef.current = shareKey;

    setQuickAddInitial({
      addedVia: "share",
      title: queryPayload.title,
      notes: queryPayload.notes,
      referenceUrl: queryPayload.referenceUrl,
      referenceTitle: queryPayload.referenceTitle,
      files: queryPayload.files,
      today: false,
    });
    setQuickAddOpen(true);
    window.history.replaceState({}, "", destinationPath(destination, logbookTab));
  }, [bootPhase, destination, logbookTab]);

  // Reconcile calendar repeats on return and while the list stays open.
  useEffect(() => {
    if (!appOpen) return;
    const checkRollover = () => {
      const current = localTodayYMD();
      setTodayYMD((prev) => (prev === current ? prev : current));
      setCalendarNowMs(Date.now());
      void engine.reconcileRepeatWindows().catch((error) => console.error("Repeat reconciliation failed", error));
      // Local mode never syncs, so the daily fade pass runs here (ADR 0077).
      void engine.runLocalDailyPasses().catch((error) => console.error("Fade pass failed", error));
    };
    checkRollover();
    const interval = setInterval(checkRollover, 60_000);
    window.addEventListener("focus", checkRollover);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", checkRollover);
    };
  }, [bootPhase, engine]);

  useEffect(() => engine.subscribe(setSyncState), [engine]);
  useEffect(() => undoStack.subscribe(setUndoSnap), [undoStack]);

  // Reset drag targets cleanly if a drag ends outside any drop target.
  useEffect(() => {
    const clearDrag = () => {
      setDraggedTaskId(null);
      setDropTargetTaskId(null);
      setAgendaDropTarget(null);
    };
    window.addEventListener("dragend", clearDrag);
    return () => window.removeEventListener("dragend", clearDrag);
  }, []);

  const calendarHiddenKey = useMemo(() => {
    const raw = syncState.snapshot.settings.calendarHiddenTitles;
    return Array.isArray(raw) ? (raw as string[]).join("\0") : "";
  }, [syncState.snapshot.settings.calendarHiddenTitles]);

  const calendarHiddenTitleSet = useMemo(() => {
    const raw = syncState.snapshot.settings.calendarHiddenTitles;
    return new Set<string>(Array.isArray(raw) ? (raw as string[]) : []);
  }, [syncState.snapshot.settings.calendarHiddenTitles]);

  const refreshCalendarEvents = useCallback(
    async (force = false) => {
      if (bootPhase !== "signed_in" || !prefs.tasksShowCalendarEvents) {
        setCalendarEvents([]);
        setCalendarErrors([]);
        calendarFetchRef.current.fetchedAt = null;
        calendarFetchRef.current.day = null;
        return;
      }
      const state = calendarFetchRef.current;
      if (state.inFlight) return;
      const now = Date.now();
      if (!force && !shouldRefreshCalendar(state.fetchedAt, state.day, todayYMD, now)) {
        return;
      }
      state.inFlight = true;
      try {
        const { from, to } = calendarWindowBounds(todayYMD);
        const res = await api.getCalendarEvents(from, to);
        setCalendarEvents(res.events);
        setCalendarErrors(res.errors);
        state.fetchedAt = Date.now();
        state.day = todayYMD;
      } catch {
        // Fail gracefully: keep last known events until next refresh.
      } finally {
        state.inFlight = false;
      }
    },
    [api, bootPhase, prefs.tasksShowCalendarEvents, todayYMD],
  );

  // Refresh calendar events on sign-in, day change, visibility pref change, and synced hidden list changes.
  useEffect(() => {
    void refreshCalendarEvents(true);
  }, [refreshCalendarEvents, calendarHiddenKey]);

  // Refresh calendar events on focus/visibility and periodically, at most once every 5 minutes.
  useEffect(() => {
    if (bootPhase !== "signed_in" || !prefs.tasksShowCalendarEvents) return;
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      setCalendarNowMs(Date.now());
      void refreshCalendarEvents(false);
    };
    const timer = setInterval(() => {
      setCalendarNowMs(Date.now());
      void refreshCalendarEvents(false);
    }, CALENDAR_REFRESH_MIN_MS);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [bootPhase, prefs.tasksShowCalendarEvents, refreshCalendarEvents]);

  // Starts sync for a session. When the session is for another account and
  // this device holds that account's data, it asks first instead (#575):
  // `accountSwitch` shows the question and the boot phase does not change.
  const beginSession = useCallback(
    async (userId: string, replaceOtherAccount = false): Promise<void> => {
      if (!replaceOtherAccount) {
        const summary = await engine.accountSwitchSummary(userId);
        if (summary) {
          setAccountSwitch({ userId, summary });
          return;
        }
      }
      setBootPhase("signed_in");
      try {
        await engine.start(userId, { replaceOtherAccount });
      } catch (err) {
        if (!(err instanceof AccountSwitchRequiredError)) throw err;
        // Another tab wrote between the check and the start: ask now.
        engine.stop();
        setAccountSwitch({ userId, summary: err.summary });
      }
    },
    [engine],
  );

  // Boot: load WASM core, restore cookie session (or offline cached account).
  useEffect(() => {
    let cancelled = false;
    // The site's `ref` (ADR 0076 decision 7): kept for the account-create call.
    captureSignupRefFromLocation();
    (async () => {
      await ensureCoreReady();
      if (cancelled) return;
      setCoreVersion(getCoreVersion());
      const disk = await engine.loadFromDisk();

      let reached = true;
      try {
        const session = await api.restoreSession();
        if (cancelled) return;
        if (session) {
          await beginSession(session.userId);
          return;
        }
      } catch {
        // The server did not answer: a stored account opens from its cache.
        reached = false;
      }

      if (cancelled) return;
      if (reached && api.sessionEnded && disk.userId) {
        // The stored account was deleted elsewhere or its session revoked
        // (#1593): this device drops its copy and starts fresh.
        await engine.signOutAndWipe();
        clearWelcomeSeen();
        if (cancelled) return;
        setBootPhase("signed_out");
        return;
      }
      const phase = phaseWithoutSession({
        diskUserId: disk.userId,
        online: reached && navigator.onLine,
        localMode: readLocalMode(),
      });
      if (phase === "signed_in" && disk.userId) {
        setBootPhase("signed_in");
        await engine.start(disk.userId);
      } else if (phase === "local") {
        await engine.startLocal();
        // This device used Septena before: it counts as having seen the welcome (ADR 0087).
        writeWelcomeSeen();
        // A provider sign-in started in local mode returns here: its card redeems the code and
        // moves this device's tasks into the account (#1416).
        const returnCard = oidcReturnCard();
        if (returnCard) setLocalSignIn(returnCard);
        setBootPhase("local");
      } else {
        setBootPhase("signed_out");
      }
    })();

    return () => {
      cancelled = true;
      engine.stop();
    };
  }, [api, beginSession, engine]);

  const isDark =
    prefs.appearanceMode === "dark" || (prefs.appearanceMode === "system" && systemDark);
  const accentId =
    typeof syncState.snapshot.settings.accentColor === "string"
      ? syncState.snapshot.settings.accentColor
      : "colorful";
  const activeFruit =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === accentId) ?? DESIGN_TOKENS.fruitAccents[0];
  const accentHex = isDark ? activeFruit.dark : activeFruit.light;
  const accentCheckHex = isDark ? activeFruit.checkDark : activeFruit.checkLight;
  const isColorfulAccent = activeFruit.multicolor;
  // The beta feedback button is a Jabuticaba disc on every accent, so testers find it and it never
  // competes with Magic Plus (Persimmon) or the user's accent.
  const betaButtonFruit =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === "jabuticaba") ?? DESIGN_TOKENS.fruitAccents[0];
  const betaButtonFill = isDark ? betaButtonFruit.dark : betaButtonFruit.light;
  const betaButtonInk = isDark ? betaButtonFruit.checkDark : betaButtonFruit.checkLight;

  const canvasTexture = (
    typeof syncState.snapshot.settings.canvasTexture === "string"
      ? syncState.snapshot.settings.canvasTexture
      : "none"
  ) as HeaderTextureStyle;
  const textureIntensity =
    typeof syncState.snapshot.settings.textureIntensity === "number"
      ? syncState.snapshot.settings.textureIntensity
      : 55;
  const textureMotion =
    syncState.snapshot.settings.textureMotion === "slowDrift" ? "slowDrift" : "still";

  // Apply appearance mode, synced fruit accent, selection token alpha, and text scale.
  useEffect(() => {
    if (systemPreview) return;
    if (prefs.appearanceMode === "system") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", prefs.appearanceMode);
    }
    const selAlpha = isDark
      ? DESIGN_TOKENS.selection.emphasizedAlphaDark
      : DESIGN_TOKENS.selection.emphasizedAlphaLight;
    document.documentElement.style.setProperty("--accent", accentHex);
    document.documentElement.style.setProperty("--accent-check", accentCheckHex);
    document.documentElement.style.setProperty("--bg-selected", hexWithAlpha(accentHex, selAlpha));
    // The drag insertion mark: a soft tint in light mode (docs/DRAG_AND_DROP.md).
    document.documentElement.style.setProperty(
      "--insertion-mark",
      hexWithAlpha(accentHex, isDark ? DESIGN_TOKENS.insertionMark.alphaDark : DESIGN_TOKENS.insertionMark.alphaLight),
    );
    // Pointer hover wash: the accent at the shared token, weaker than a
    // selection and never a neutral gray (#851).
    document.documentElement.style.setProperty(
      "--bg-hover",
      hexWithAlpha(
        accentHex,
        isDark ? DESIGN_TOKENS.selection.pointerHoverAlphaDark : DESIGN_TOKENS.selection.pointerHoverAlphaLight,
      ),
    );
    // The premium language's brand and benefit colors (docs/PREMIUM_LANGUAGE.md).
    for (const [name, value] of Object.entries(planColors(activeFruit, isDark))) {
      document.documentElement.style.setProperty(name, value);
    }

    const scaleObj = DESIGN_TOKENS.textScale.steps.find((s) => s.step === prefs.textSizeStep);
    document.documentElement.style.fontSize = `${Math.round((scaleObj?.factor ?? 1) * 16)}px`;
  }, [accentCheckHex, accentHex, activeFruit, isDark, prefs.appearanceMode, prefs.textSizeStep, systemPreview]);

  const handleSignedIn = useCallback(
    async (session: SessionResponse) => {
      setAccountSwitchReplaceFailed(false);
      signedInHereRef.current = true;
      fromLocalRef.current = engine.isLocal;
      // This session gets its own first-run decision, also after a sign-out in this tab.
      autoOnboardCheckedRef.current = false;
      setFirstRunHold(true);
      try {
        await beginSession(session.userId);
        // The local tasks now belong to the account: the device leaves local mode.
        writeLocalMode(false);
        setLocalSignIn(null);
      } catch (error) {
        setFirstRunHold(false);
        if (!(error instanceof AccountSwitchReplaceFailedError)) throw error;
        signedInHereRef.current = false;
        try {
          await api.signOut();
        } catch {
          // The session is dropped locally either way (`signOut` clears it in `finally`).
        }
        setAccountSwitchReplaceFailed(true);
        setBootPhase("signed_out");
      }
    },
    [api, beginSession, engine],
  );

  // The hold after a sign-in here ends at the latest FIRST_RUN_HOLD_MS after the app would open, so a
  // slow first sync or beta read never keeps the person on the splash. Signed out: nothing to hold.
  useEffect(() => {
    if (!firstRunHold) return;
    if (bootPhase === "signed_out") {
      setFirstRunHold(false);
      return;
    }
    if (bootPhase !== "signed_in") return;
    const timer = setTimeout(() => setFirstRunHold(false), FIRST_RUN_HOLD_MS);
    return () => clearTimeout(timer);
  }, [bootPhase, firstRunHold]);

  // "Start without an account" (ADR 0077): local mode. A new device gets the
  // starter project once, as a new account does, and the first run is done.
  const handleStartLocal = useCallback(async () => {
    try {
      await engine.startLocal();
    } catch {
      // This device holds an account's tasks: it stays on the sign-in screen.
      return;
    }
    writeLocalMode(true);
    setBootPhase("local");
    const snap = engine.getState().snapshot;
    const fresh =
      !snap.settings.onboardedAt &&
      !snap.tasks.some((t) => !t.deletedAt) &&
      !snap.projects.some((p) => !p.deletedAt);
    if (fresh) {
      const seeded = await seedStarterProject(engine, prefs.language, { includeAgentTask: false, signedIn: false }).catch(() => null);
      // The first sign-in drops this project untouched from an account that already had its welcome (#943).
      const mark = seeded ? starterMarkFor(engine, seeded) : null;
      if (mark) writeStarterMark(mark);
      await engine.setSetting("onboardedAt", new Date().toISOString());
    }
    setDestination({ kind: "smart", id: "today" });
    // The shape tour, once per device (ADR 0087): local mode has no beta, agent or devices step.
    if (!readWelcomeSeen()) {
      const screens = welcomeScreens("local", { signedIn: false, betaMember: false, welcomeSeen: false, agentConnected: false });
      if (screens.length > 0) setWelcome({ screens, index: 0, ends: "local" });
      else writeWelcomeSeen();
    }
  }, [engine, prefs.language]);

  // Finish an OIDC provider-link redirect returning to `/?oidc_link=1&oidc_code=...`
  // while signed in (Settings ▸ Account ▸ Sign-in methods, #643).
  useEffect(() => {
    if (bootPhase !== "signed_in" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("oidc_link") !== "1") return;
    const code = params.get("oidc_code");
    window.history.replaceState({}, "", window.location.pathname);
    if (!code) return;
    void (async () => {
      try {
        await api.redeemOidcLink(code);
      } catch {
        // Settings Account tab shows the current linked methods on open.
      } finally {
        setSettingsTab("account");
        setSettingsOpen(true);
      }
    })();
  }, [api, bootPhase]);

  // The answer to the account-switch question. Every path ends in a phase:
  // Replace starts the new account; Cancel and Export sign the new session out
  // and keep this device's tasks (never `signOutAndWipe`).
  const handleAccountSwitchChoice = useCallback(
    async (choice: AccountSwitchChoice) => {
      const pending = accountSwitch;
      if (!pending) return;
      setAccountSwitch(null);
      setAccountSwitchReplaceFailed(false);
      if (choice === "replace") {
        undoStack.clear();
        setExpandedTaskId(null);
        setTaskPageId(null);
        setSelectedTaskId(null);
        setSelectedIds(new Set());
        try {
          await beginSession(pending.userId, true);
          return;
        } catch (error) {
          if (error instanceof AccountSwitchReplaceFailedError) {
            setAccountSwitchReplaceFailed(true);
          }
          // The replace did not start: fall through and sign out, keeping
          // whatever is still on this device, so the app never stays on Loading.
        }
      }
      try {
        await api.signOut();
      } catch {
        // The session is dropped locally either way (`signOut` clears it in `finally`).
      }
      setBootPhase("signed_out");
      if (choice === "exportFirst") {
        setSettingsTab("privacy");
        setSettingsOpen(true);
      }
    },
    [accountSwitch, api, beginSession, undoStack],
  );

  const handleSignOut = useCallback(async () => {
    undoStack.clear();
    await engine.signOutAndWipe();
    accountAvatar.store.clear();
    clearBeta();
    setExpandedTaskId(null);
    setTaskPageId(null);
    setSettingsOpen(false);
    setTagFilterId(null);
    setSelectedTaskId(null);
    setSelectedIds(new Set());
    setDestination({ kind: "smart", id: "today" });
    setLogbookTab("completed");
    hasSyncedInitialUrlRef.current = false;
    if (typeof window !== "undefined") {
      window.history.replaceState({}, "", "/");
    }
    setBootPhase("signed_out");
  }, [accountAvatar.store, clearBeta, engine, undoStack]);

  const handleDeleteAccount = useCallback(async () => {
    undoStack.clear();
    await engine.deleteAccountAndWipe();
    // A fresh install: the welcome shows again (#1593).
    clearWelcomeSeen();
    accountAvatar.store.clear();
    clearBeta();
    setExpandedTaskId(null);
    setTaskPageId(null);
    setSettingsOpen(false);
    setTagFilterId(null);
    setSelectedTaskId(null);
    setSelectedIds(new Set());
    setDestination({ kind: "smart", id: "today" });
    setLogbookTab("completed");
    hasSyncedInitialUrlRef.current = false;
    if (typeof window !== "undefined") {
      window.history.replaceState({}, "", "/");
    }
    setBootPhase("signed_out");
  }, [accountAvatar.store, clearBeta, engine, undoStack]);

  // The server ended this device's session mid-use: the account was deleted
  // on another device, or this session was revoked (#1593). Sign out, wipe
  // and show the welcome, the same as a deletion here.
  useEffect(() => {
    engine.onSessionEnded = () => {
      void handleSignOut().then(() => clearWelcomeSeen());
    };
    return () => {
      engine.onSessionEnded = null;
    };
  }, [engine, handleSignOut]);

  const nowIso = new Date().toISOString();
  const utcOffsetSeconds = localUtcOffsetSeconds();

  const {
    activeAreas,
    activeProjects,
    activeTags,
    areaById,
    projectById,
    checklistsByTask,
    refsByTask,
    attachmentsByTask,
    convoByTask,
    turnsByTask,
  } = useMemo(() => {
    const areas = orderByPosition(syncState.snapshot.areas.filter((a) => !a.deletedAt));
    const projects = orderByPosition(
      syncState.snapshot.projects.filter((p) => !p.deletedAt && p.status === "active"),
    );
    const tags = orderByPosition(syncState.snapshot.tags.filter((t) => !t.deletedAt));

    const cMap = new Map<string, typeof syncState.snapshot.checklistItems>();
    for (const item of syncState.snapshot.checklistItems) {
      if (item.deletedAt) continue;
      const list = cMap.get(item.taskId) ?? [];
      list.push(item);
      cMap.set(item.taskId, list);
    }
    for (const list of cMap.values()) list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

    const rMap = new Map<string, typeof syncState.snapshot.taskRefs>();
    for (const ref of syncState.snapshot.taskRefs) {
      if (ref.deletedAt) continue;
      const list = rMap.get(ref.taskId) ?? [];
      list.push(ref);
      rMap.set(ref.taskId, list);
    }

    const aMap = new Map<string, typeof syncState.snapshot.attachments>();
    for (const att of syncState.snapshot.attachments) {
      if (att.deletedAt) continue;
      const list = aMap.get(att.taskId) ?? [];
      list.push(att);
      aMap.set(att.taskId, list);
    }

    const cvMap = new Map(syncState.snapshot.convos.map((c) => [c.id, c]));

    return {
      activeAreas: areas,
      activeProjects: projects,
      activeTags: tags,
      areaById: new Map(areas.map((a) => [a.id, a])),
      projectById: new Map(projects.map((p) => [p.id, p])),
      checklistsByTask: cMap,
      refsByTask: rMap,
      attachmentsByTask: aMap,
      convoByTask: cvMap,
      turnsByTask: groupTurnsByTask(syncState.snapshot.turns),
    };
  }, [syncState.snapshot]);

  // Synced fade settings: the weekly sweep state.
  const fade = useMemo(() => fadeSettings(syncState.snapshot.settings), [syncState.snapshot.settings]);

  const shareForTask = useCallback(
    (task: TaskRow) => projectShareOf(task.project ? projectById.get(task.project) : null),
    [projectById],
  );

  // Clear any active completion settle window and every leave when switching lists (§5.4).
  useEffect(() => {
    settle.clearAll();
    leave.clearAll();
  }, [destination, leave, logbookTab, settle]);

  // Evaluate membership, fade opacity, and conversation projection/state via the shared Rust WASM core.
  const evaluateTask = useCallback(
    (task: TaskRow): EvaluatedTask => {
      const share = shareForTask(task);
      const settling = settleSnap.entries.has(task.id);
      // While a just-completed/cancelled row lingers in its settle window,
      // evaluate list membership as open so it stays in its exact slot until fade-out.
      const endState = convoByTask.get(task.id)?.endState ?? null;
      const membershipTask = settling && task.status !== "open"
        ? { ...task, status: "open" as const, assignedToOther: isAssignedToOther(task, share), endState }
        : { ...task, assignedToOther: isAssignedToOther(task, share), endState };
      const membership = taskViewMembership(
        membershipTask,
        todayYMD,
        nowIso,
      );
      const convo = convoByTask.get(task.id) ?? null;
      const storedTurns = turnsByTask.get(task.id) ?? [];
      // A tapped answer waiting for Undo counts as written, so the row leaves Questions at once.
      const turns = heldAnswer?.taskId === task.id ? turnsWithHeldAnswer(storedTurns, heldAnswer, nowIso) : storedTurns;

      const conversation = evaluateConversation(convo, turns, nowIso);
      const fill = fadeFill(
        fadeInput(task, convo, conversation, { now: nowIso, today: todayYMD, utcOffsetSeconds }, share),
      );

      return {
        task,
        membership,
        opacity: rowOpacity(fill),
        convoProjection: conversation?.projection ?? null,
        convoState: conversation?.state ?? null,
      };
    },
    [convoByTask, heldAnswer, nowIso, settleSnap, shareForTask, todayYMD, turnsByTask, utcOffsetSeconds],
  );
  const evaluatedTasks = useMemo((): EvaluatedTask[] => {
    if (!appOpen) return [];
    return syncState.snapshot.tasks.filter((t) => t.kind !== "heading").map(evaluateTask);
  }, [bootPhase, evaluateTask, syncState.snapshot.tasks]);

  // The open list's source rows: a leaving row is drawn as the list drew it
  // (its `before`) until its exit ends, so it keeps its slot after its nearest
  // surviving neighbour (docs/TASK_LEAVE_MOTION_SPEC.md §5.5). A row the store
  // no longer has is added back for the same beats. Only the list reads this:
  // counts and the sidebar read the store as it is.
  const listEvaluatedTasks = useMemo((): EvaluatedTask[] => {
    if (leaveSnap.entries.size === 0) return evaluatedTasks;
    const pinned = new Set<string>();
    const rows = evaluatedTasks.map((item) => {
      const entry = leaveSnap.entries.get(item.task.id);
      if (!entry) return item;
      pinned.add(item.task.id);
      return evaluateTask(entry.before);
    });
    for (const [id, entry] of leaveSnap.entries) {
      if (!pinned.has(id)) rows.push(evaluateTask(entry.before));
    }
    return rows;
  }, [evaluateTask, evaluatedTasks, leaveSnap]);

  // Project progress = done / (done + open). Cancelled and faded rows do not
  // count toward either side, matching iOS SidebarView.aggregate (docs/TASK_FADE_SPEC.md §4).
  // Area count = direct-in-area open non-faded tasks only (nested projects render separately).
  // A tracked task (the core's `isTracked`, ADR 0066) is in Review, not in its area or project.
  const { projectStats, areaOpenCount } = useMemo(() => {
    const pStats = new Map<string, { done: number; total: number }>();
    const aOpen = new Map<string, number>();
    for (const { task: t, membership } of evaluatedTasks) {
      if (t.deletedAt || t.fadedAt || membership.isTracked) continue;
      if (t.project) {
        if (t.status === "done") {
          const cur = pStats.get(t.project) ?? { done: 0, total: 0 };
          cur.done++;
          cur.total++;
          pStats.set(t.project, cur);
        } else if (t.status === "open") {
          const cur = pStats.get(t.project) ?? { done: 0, total: 0 };
          cur.total++;
          pStats.set(t.project, cur);
        }
      } else if (t.area && t.status === "open") {
        aOpen.set(t.area, (aOpen.get(t.area) ?? 0) + 1);
      }
    }
    return { projectStats: pStats, areaOpenCount: aOpen };
  }, [evaluatedTasks]);

  // A list's glyph as the sidebar draws it: a project's progress ring (a
  // checklist project's dashed ring, which never fills), an area's emoji or
  // the area glyph. `emojiPx` sizes the emoji to the place it sits in.
  const placeGlyph = useCallback(
    (kind: FilingKind, id: string, emojiPx = 12): React.ReactNode => {
      if (kind === "project") {
        const stats = projectStats.get(id) ?? { done: 0, total: 0 };
        return projectById.get(id)?.checklistMode ? (
          <ProjectChecklistIcon />
        ) : (
          <ProjectRing done={stats.done} total={stats.total} />
        );
      }
      const emoji = areaById.get(id)?.emoji;
      return emoji ? (
        <span className="leading-none" style={{ fontSize: emojiPx }}>{emoji}</span>
      ) : (
        <RegistryIcon token="place.area" className="h-3.5 w-3.5" aria-hidden />
      );
    },
    [areaById, projectById, projectStats],
  );

  // ---- Filing suggestions (lib/filingSuggestions, feature edit.filing-suggestion) ----
  // The "not this list" memory lives on this device, like Apple's and Android's.
  const [filingRejections, setFilingRejections] = useState<FilingRejections>({});
  useEffect(() => {
    try {
      setFilingRejections(loadFilingRejections(window.localStorage));
    } catch {
      // Storage blocked: start with no memory.
    }
  }, []);
  // The model trains only where a pick can show: Today (its Inbox band) and area pages.
  const filingModel = useMemo(() => {
    if (!prefs.tasksFilingSuggestions) return null;
    const onTodayOrArea =
      (destination.kind === "smart" && destination.id === "today") || destination.kind === "area";
    if (!onTodayOrArea) return null;
    return buildFilingModel(syncState.snapshot.tasks, activeAreas, activeProjects, filingRejections);
  }, [activeAreas, activeProjects, destination, filingRejections, prefs.tasksFilingSuggestions, syncState.snapshot.tasks]);

  // A new app day syncs, and the engine's daily fade pass follows the sync.
  const syncedDayRef = useRef(todayYMD);
  useEffect(() => {
    if (syncedDayRef.current === todayYMD) return;
    syncedDayRef.current = todayYMD;
    if (bootPhase === "signed_in") engine.scheduleSync();
  }, [bootPhase, engine, todayYMD]);

  // Timed reminder watcher using Rust WASM `shouldArmReminder`. It runs while the boot view shows too
  // (the tasks are read from disk by then), so a reminder that is already due is in place when Today
  // first draws.
  useEffect(() => {
    if (bootPhase === "signed_out") return;
    const checkReminders = () => {
      const nowMs = Date.now();
      let found: TaskRow | null = null;
      for (const task of syncState.snapshot.tasks) {
        if (!task.reminderAt) continue;
        const armed = shouldArmReminder({
          status: task.status,
          isDeleted: Boolean(task.deletedAt),
          isHeading: task.kind === "heading",
          isUnratifiedProposal: false,
          reminderAt: task.reminderAt,
          reminderDismissedAt: task.reminderDismissedAt ?? null,
        });
        if (!armed) continue;
        const dueMs = Date.parse(task.reminderSnoozedUntil || task.reminderAt);
        if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
        found = task;
        const notifKey = `${task.id}:${task.reminderSnoozedUntil || task.reminderAt}`;
        if (!notifiedRemindersRef.current.has(notifKey)) {
          notifiedRemindersRef.current.add(notifKey);
          if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
            try {
              new Notification(task.title, {
                body: task.notes?.slice(0, 120) || registryText("Task reminder", prefs.language),
                icon: "/icon.svg",
              });
            } catch {
              // Ignore Notification failure.
            }
          }
        }
        break;
      }
      setDueReminderTask(found);
    };
    checkReminders();
    const timer = setInterval(checkReminders, 30_000);
    return () => clearInterval(timer);
  }, [prefs.language, bootPhase, syncState.snapshot.tasks]);

  // The welcome after sign-in, once the first pull has landed (ADR 0087, FIRST_RUN_JOURNEY_SPEC §3.2). A new
  // account walks `firstRun.paths.newAccount`: the shape tour (once per device), the beta screen (every new
  // account is in the beta while it runs, ADR 0078), the agent step, "Your other devices", then Today. An
  // account that was set up before walks `newDevice`: the tour, "Welcome back", the agent step when it has
  // no agent, and "Your other devices". A stored session shows nothing; it stamps the device flag, because
  // the device used Septena before. The beta and agent reads are bounded, so a slow answer never holds the
  // account back.
  const autoOnboardCheckedRef = useRef(false);
  const finishFirstRunRef = useRef<() => Promise<void>>(async () => {});
  /** The account has an agent, or null when the server did not answer in time. */
  const readAgentConnected = useCallback(async (): Promise<boolean | null> => {
    try {
      const access = await Promise.race([
        api.getAccessSummary(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), WELCOME_ACCESS_MS)),
      ]);
      return access ? (access.agents?.count ?? access.connections.length) > 0 : null;
    } catch {
      return null;
    }
  }, [api]);
  useEffect(() => {
    if (
      bootPhase !== "signed_in" ||
      syncState.syncing ||
      syncState.snapshot.lastSyncedAt === null ||
      autoOnboardCheckedRef.current
    ) {
      return;
    }
    autoOnboardCheckedRef.current = true;
    // Only a finished first run makes an account established. Tasks do not: an account made through agent
    // sign-in holds its agent's tasks before its first app open, and it is still new (#1584).
    const onboarded = Boolean(syncState.snapshot.settings.onboardedAt);
    const established = onboarded;
    const signedInHere = signedInHereRef.current;
    if (established && !signedInHere) {
      writeWelcomeSeen();
      return;
    }
    void (async () => {
      const [member, agentConnected] = await Promise.all([
        Promise.race([
          api.getBeta().then((state) => Boolean(state.member)),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), FIRST_RUN_HOLD_MS)),
        ]).catch(() => false),
        readAgentConnected(),
      ]);
      // From local mode the device's tasks just moved in: that account is new here, as a new account is.
      const which: WelcomeCase = established && !fromLocalRef.current ? "newDevice" : "newAccount";
      const screens = welcomeScreens(which, {
        signedIn: true,
        // The beta screen is for a tester's first run only (#1233).
        betaMember: member && !onboarded,
        welcomeSeen: readWelcomeSeen(),
        agentConnected: agentConnected === true,
      });
      if (screens.length > 0) setWelcome({ screens, index: 0, ends: "account" });
      else void finishFirstRunRef.current();
      // Same render as the welcome: the app and the welcome appear together.
      setFirstRunHold(false);
    })();
  }, [api, bootPhase, readAgentConnected, syncState.snapshot.lastSyncedAt, syncState.snapshot.settings.onboardedAt, syncState.snapshot.tasks, syncState.syncing]);
  // The end of the welcome (the last button, Skip on the last screen, or Escape) stamps the device flag. After
  // sign-in it also stamps the first run as done. Every new account gets the starter project once (#812, ADR
  // 0079), beta members too: their checklist is on the Beta page, never in the list. Read before the stamp:
  // `onboardedAt` counts as prior use; the agent's tasks and projects do not (#1584).
  useEffect(() => {
    finishFirstRunRef.current = async () => {
      writeWelcomeSeen();
      if (welcome?.ends === "local") {
        setWelcome(null);
        setDestination({ kind: "smart", id: "today" });
        return;
      }
      // Tasks and projects an agent made before the first app open do not count (#1584). A starter project
      // that local mode seeded and the sign-in moved in does: it is never seeded twice.
      const starterTitle = registryText(FIRST_RUN.starterProject.title, lang);
      const seedsStarter =
        !syncState.snapshot.settings.onboardedAt &&
        !syncState.snapshot.projects.some((p) => !p.deletedAt && p.title === starterTitle);
      if (seedsStarter) {
        // An account that already has an agent gets no "Connect your agent" task. No answer: it does.
        const agentConnected = await readAgentConnected();
        await seedStarterProject(engine, lang, { includeAgentTask: agentConnected !== true, signedIn: true }).catch(() => undefined);
      }
      await engine.setSetting("onboardedAt", new Date().toISOString());
      setWelcome(null);
      setDestination({ kind: "smart", id: "today" });
    };
  });
  /** Settings ▸ Show welcome again: the whole welcome of this case, tour included (ADR 0087). */
  const showWelcomeAgain = useCallback(async () => {
    if (bootPhase === "local") {
      const screens = welcomeScreens("local", { signedIn: false, betaMember: false, welcomeSeen: false, agentConnected: false });
      if (screens.length > 0) setWelcome({ screens, index: 0, ends: "local" });
      return;
    }
    const agentConnected = await readAgentConnected();
    const screens = welcomeScreens("replay", {
      signedIn: true,
      betaMember: beta !== null,
      welcomeSeen: false,
      agentConnected: agentConnected === true,
    });
    if (screens.length > 0) setWelcome({ screens, index: 0, ends: "account" });
  }, [beta, bootPhase, readAgentConnected]);
  const welcomeMove = useCallback((to: number) => {
    if (!welcome) return;
    if (to < 0) return;
    if (to >= welcome.screens.length) {
      void finishFirstRunRef.current();
      return;
    }
    setWelcome({ ...welcome, index: to });
  }, [welcome]);

  const smartCounts = useMemo(() => {
    const counts: Record<SmartDestination, number> = {
      today: 0,
      review: 0,
      agent: 0,
      upcoming: 0,
      repeating: 0,
      anytime: 0,
      starred: 0,
      logbook: 0,
      faded: 0,
    };
    let deletedCount = 0;
    // Tasks done (not cancelled) today: the day-cleared burst floor.
    let doneToday = 0;

    for (const { task, membership, convoState } of evaluatedTasks) {
      if (task.deletedAt) {
        deletedCount++;
        continue;
      }
      if (task.status === "done" || task.status === "cancelled") {
        if (completedLocalDay(task.completedAt) === todayYMD) {
          counts.logbook++;
          if (task.status === "done") doneToday++;
        }
        continue;
      }
      if (task.status !== "open") continue;

      if (membership.matchesView.today) counts.today++;
      // Review holds agent work in progress and Waiting too (ADR 0046, ADR 0053); only what waits on the
      // user is in its badge. The other groups (Faded aside) keep Review in the sidebar through `agent`.
      const reviewGroup = reviewGroupOf(task, convoState, shareForTask(task), failedRunByTask.has(task.id));
      if (reviewGroup && BADGE_GROUP_IDS.has(reviewGroup)) counts.review++;
      else if (reviewGroup && reviewGroup !== "faded") counts.agent++;
      if (membership.matchesView.upcoming) counts.upcoming++;
      if (task.recurrenceUnit) counts.repeating++;
      if (membership.matchesView.anytime) counts.anytime++;
      if (task.starred) counts.starred++;
      if (task.fadedAt) counts.faded++;
    }
    return { counts, deletedCount, doneToday };
  }, [evaluatedTasks, failedRunByTask, shareForTask, todayYMD]);

  // Sidebar smart lists from registry/destinations.json + synced user customization.
  const sidebarDestinations = useMemo(() => {
    const rawOrder = Array.isArray(syncState.snapshot.settings.smartListOrder)
      ? (syncState.snapshot.settings.smartListOrder as string[])
      : [];
    const hiddenSet = new Set<string>(
      Array.isArray(syncState.snapshot.settings.smartListHidden)
        ? (syncState.snapshot.settings.smartListHidden as string[])
        : [],
    );
    const placementMap =
      syncState.snapshot.settings.smartListPlacement &&
      typeof syncState.snapshot.settings.smartListPlacement === "object"
        ? (syncState.snapshot.settings.smartListPlacement as Record<string, "top" | "bottom">)
        : {};

    const destById = new Map(SIDEBAR_DESTINATIONS.map((d) => [d.id, d]));
    const isEmpty = (id: SmartDestination) =>
      // Agent work in progress and the Faded group keep Review in the sidebar, but they are not in the badge.
      (id === "review"
        ? smartCounts.counts.review + smartCounts.counts.agent + smartCounts.counts.faded + levelOffers.length
        : smartCounts.counts[id]) === 0;

    const orderedIds: SmartDestination[] = [
      ...rawOrder.filter((id): id is SmartDestination => destById.has(id as SmartDestination)),
      ...SIDEBAR_DESTINATIONS.map((d) => d.id).filter((id) => !rawOrder.includes(id)),
    ];

    const top: SidebarDestination[] = [];
    const bottom: SidebarDestination[] = [];

    for (const id of orderedIds) {
      const d = destById.get(id);
      if (!d) continue;
      const isActive = destination.kind === "smart" && destination.id === id;
      if (id !== "today" && hiddenSet.has(id) && !isActive) continue;
      if (d.visibility === "whenNonEmpty" && isEmpty(id) && !isActive) continue;

      const sec =
        id === "today"
          ? "top"
          : d.canMoveSection && (placementMap[id] === "top" || placementMap[id] === "bottom")
            ? placementMap[id]
            : (d.sidebarSection ?? "top");
      if (sec === "bottom") bottom.push(d);
      else top.push(d);
    }

    return { top, bottom, all: [...top, ...bottom] };
  }, [
    destination,
    levelOffers.length,
    smartCounts.counts,
    syncState.snapshot.settings.smartListHidden,
    syncState.snapshot.settings.smartListOrder,
    syncState.snapshot.settings.smartListPlacement,
  ]);

  const projectHeadings = useMemo(() => {
    if (destination.kind !== "project") return [];
    return syncState.snapshot.tasks
      .filter((t) => !t.deletedAt && t.kind === "heading" && t.project === destination.id)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  }, [destination, syncState.snapshot.tasks]);

  const destinationTasks = useMemo(() => {
    return listEvaluatedTasks.filter(({ task, membership, convoState }) => {
      const settleEntry = settleSnap.entries.get(task.id);
      const isSettling = Boolean(settleEntry);
      if (destination.kind === "smart") {
        if (destination.id === "logbook") {
          if (logbookTab === "deleted") return Boolean(task.deletedAt);
          return !task.deletedAt && (task.status === "done" || task.status === "cancelled");
        }
        if (task.deletedAt || (task.status !== "open" && !isSettling)) return false;
        switch (destination.id) {
          case "today": return membership.matchesView.today;
          case "review":
            return (
              (isSettling && settleEntry?.reviewGroup != null) ||
              reviewGroupOf(task, convoState, shareForTask(task), failedRunByTask.has(task.id)) !== null
            );
          case "agent": return false; // a group of Review: navigateTo opens Review
          case "upcoming": return membership.matchesView.upcoming;
          case "repeating": return Boolean(task.recurrenceUnit);
          case "anytime": return membership.matchesView.anytime;
          case "starred": return Boolean(task.starred);
          case "faded": return Boolean(task.fadedAt);
        }
      }

      if (task.deletedAt || (task.status !== "open" && !isSettling)) return false;
      // A tracked task waits in Review > Tracked, not in its area or project (ADR 0066).
      if (membership.isTracked) return false;
      // An area page lists only the area's own tasks. A task in one of the
      // area's projects shows on that project's page; the area page lists the
      // projects separately (1:1 with iOS, Mac and Android).
      if (destination.kind === "area") return !task.project && task.area === destination.id;
      return task.project === destination.id;
    });
  }, [destination, failedRunByTask, listEvaluatedTasks, logbookTab, settleSnap, shareForTask]);

  // Progressive disclosure (matching iOS TaskListView.swift): only surface tags
  // that actually appear on tasks in the current list; empty → zero chrome.
  const availableTagsInList = useMemo(() => {
    const usedIds = new Set<string>();
    for (const { task } of destinationTasks) {
      if (Array.isArray(task.tags)) {
        for (const tid of task.tags) usedIds.add(tid);
      }
    }
    return activeTags.filter((t) => usedIds.has(t.id));
  }, [activeTags, destinationTasks]);

  // Sort By (docs/LIST_SORT_SPEC.md): one synced record, keyed by list. Manual is the absence of a key.
  const listSortMap = useMemo(
    () => readListSortMap(syncState.snapshot.settings.listSort),
    [syncState.snapshot.settings.listSort],
  );
  const currentListSortKey = listSortKey(destination);
  const currentListSort: ListSort = listSortFor(listSortMap, currentListSortKey);
  // Lists that keep a manual order: the registry's supportsManualOrder smart lists, projects and areas.
  const canManualOrder =
    destination.kind !== "smart" || destinationInfo(destination.id)?.supportsManualOrder === true;
  // A sorted list shows the sort, so drag-to-reorder between rows is off. Drags to other targets stay.
  const canReorderRows = canManualOrder && currentListSort === "manual";

  const setListSort = useCallback(
    (sort: ListSort) => {
      if (!currentListSortKey) return;
      // A view change: not on the undo stack.
      const next = nextListSortMap(listSortMap, currentListSortKey, sort, {
        projectIds: new Set(activeProjects.map((p) => p.id)),
        areaIds: new Set(activeAreas.map((a) => a.id)),
      });
      const patch = listSortPatch(listSortMap, next);
      // Only the changed lists go to the backend, so another device's sorts survive (#827).
      if (Object.keys(patch).length > 0) void engine.setSetting("listSort", next, patch);
    },
    [activeAreas, activeProjects, currentListSortKey, engine, listSortMap],
  );

  // A row in inline edit keeps its place until the edit ends: it sorts by the task as it was
  // when the edit began, so a rename or a new date never moves it under the cursor.
  const snapshotTasksRef = useRef(syncState.snapshot.tasks);
  snapshotTasksRef.current = syncState.snapshot.tasks;
  const [editFrozenTask, setEditFrozenTask] = useState<TaskRow | null>(null);
  useEffect(() => {
    setEditFrozenTask(
      expandedTaskId ? (snapshotTasksRef.current.find((t) => t.id === expandedTaskId) ?? null) : null,
    );
  }, [expandedTaskId]);

  // The list in manual order or its Sort By order, before the bands (ADR 0069). A drag
  // reorders in this order, so the bands never get written into the manual positions.
  // Review draws no filter bar: the groups are the filter (REVIEW_SPEC §2).
  const filterBarShown = showsFilterBar(destination);
  const unbandedTasks = useMemo(() => {
    const starFiltered = starredOnly ? destinationTasks.filter(({ task }) => Boolean(task.starred)) : destinationTasks;
    const tagFiltered = tagFilterId && filterBarShown
      ? starFiltered.filter(({ task }) => {
          const tags = Array.isArray(task.tags) ? task.tags : [];
          return tags.includes(tagFilterId);
        })
      : starFiltered;
    const filtered =
      destination.kind === "project" && filterBarShown && assigneeFilter !== null
        ? tagFiltered.filter(({ task }) =>
            assigneeFilter === "" ? !task.assignedTo : task.assignedTo === assigneeFilter,
          )
        : tagFiltered;

    const manual = [...filtered].sort((a, b) => {
      if (destination.kind === "smart" && destination.id === "logbook") {
        const ka = logbookTab === "deleted" ? String(a.task.deletedAt ?? "") : String(a.task.completedAt ?? "");
        const kb = logbookTab === "deleted" ? String(b.task.deletedAt ?? "") : String(b.task.completedAt ?? "");
        return kb.localeCompare(ka);
      }
      if (destination.kind === "smart" && destination.id === "upcoming") {
        return String(a.membership.upcomingDay ?? "").localeCompare(String(b.membership.upcomingDay ?? ""));
      }
      if (destination.kind === "smart" && destination.id === "today") {
        const pa = a.task.todayPosition ?? a.task.position ?? Number.MAX_SAFE_INTEGER;
        const pb = b.task.todayPosition ?? b.task.position ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
      }
      const pa = a.task.position ?? Number.MAX_SAFE_INTEGER;
      const pb = b.task.position ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return String(b.task.createdAt ?? "").localeCompare(String(a.task.createdAt ?? ""));
    });
    if (currentListSort === "manual") return manual;

    // Sort inside each group the list shows; groups and headings keep their order.
    const byList = destination.kind === "smart" && destination.id === "anytime";
    const groupOf = (i: EvaluatedTask): string =>
      destination.kind === "project"
        ? (i.task.heading ?? "")
        : byList
          ? i.task.project
            ? `p:${i.task.project}`
            : i.task.area
              ? `a:${i.task.area}`
              : ""
          : "";
    return sortListItems(
      manual,
      currentListSort,
      (i) => (editFrozenTask && editFrozenTask.id === i.task.id ? editFrozenTask : i.task),
      groupOf,
    );
  }, [
    assigneeFilter,
    currentListSort,
    destination,
    destinationTasks,
    editFrozenTask,
    filterBarShown,
    logbookTab,
    prefs.todayGroupByList,
    starredOnly,
    tagFilterId,
  ]);

  // Registry topBar `openStarred`: the list holds an open starred task. Never on Starred,
  // the Logbook, Review (which holds Faded) or Deleted.
  const hasOpenStarred =
    !(destination.kind === "smart" && ["starred", "logbook", "faded", "review", "agent"].includes(destination.id)) &&
    destinationTasks.some(({ task }) => task.starred && task.status === "open" && !task.deletedAt);
  useEffect(() => {
    setStarredOnly(false);
  }, [destination]);
  useEffect(() => {
    if (!hasOpenStarred) setStarredOnly(false);
  }, [hasOpenStarred]);

  // Today first, Faded last (ADR 0069, docs/LIST_SORT_SPEC.md §7) on the lists that show
  // both kinds, inside the same groups the list draws. Order only: no header marks a band.
  const bandsApply =
    destination.kind === "area" ||
    destination.kind === "project" ||
    (destination.kind === "smart" && (destination.id === "anytime" || destination.id === "starred"));
  const bandOf = useCallback(
    (i: EvaluatedTask) => ({ id: i.task.id, onToday: i.membership.isOnToday, faded: Boolean(i.task.fadedAt) }),
    [],
  );
  const listGroupOf = useCallback(
    (i: EvaluatedTask): string =>
      destination.kind === "project"
        ? (i.task.heading ?? "")
        : destination.kind === "smart" && (destination.id === "anytime" || destination.id === "starred")
          ? i.task.project
            ? `p:${i.task.project}`
            : i.task.area
              ? `a:${i.task.area}`
              : ""
          : "",
    [destination],
  );
  const listedTasks = useMemo(
    () => (bandsApply ? bandListItems(unbandedTasks, bandOf, listGroupOf) : unbandedTasks),
    [bandOf, bandsApply, listGroupOf, unbandedTasks],
  );

  // Review grouped by Zone 1 (Needs you) and Zone 2 (In flight & elsewhere)
  // (docs/REVIEW_SPEC.md §1): newest first for Questions, Finished work,
  // Working, Queued, Stopped, Tracked; oldest first for Waiting and Faded.
  const reviewGroups = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "review")) return [];
    const providerStamp = (item: EvaluatedTask): number => {
      const turns = turnsByTask.get(item.task.id) ?? [];
      let best = 0;
      for (const t of turns) {
        if (t.role === "provider" && t.ts) {
          const ms = Date.parse(t.ts);
          if (Number.isFinite(ms) && ms > best) best = ms;
        }
      }
      return best;
    };
    const stampOf = (iso: string | null | undefined): number => {
      const ms = iso ? Date.parse(iso) : NaN;
      return Number.isFinite(ms) ? ms : 0;
    };
    return destinationGroups("review")
      .map((group) => ({
        ...group,
        items: (() => {
          const items = listedTasks.filter((i) => {
            const held = settleSnap.entries.get(i.task.id)?.reviewGroup;
            const resolved = held ?? reviewGroupOf(i.task, i.convoState, shareForTask(i.task), failedRunByTask.has(i.task.id));
            return resolved === group.id;
          });
          if (group.id === "waiting") {
            return [...items].sort((a, b) => compareWaiting(a.task, b.task, shareForTask(a.task), shareForTask(b.task)));
          }
          if (group.id === "questions" || group.id === "working" || group.id === "queued" || group.id === "stopped") {
            return [...items].sort((a, b) => providerStamp(b) - providerStamp(a));
          }
          if (group.id === "finished" || group.id === "tracked") {
            return [...items].sort((a, b) => stampOf(convoByTask.get(b.task.id)?.endStateAt) - stampOf(convoByTask.get(a.task.id)?.endStateAt));
          }
          if (group.id === "failed") {
            return [...items].sort((a, b) => {
              const ra = failedRunByTask.get(a.task.id);
              const rb = failedRunByTask.get(b.task.id);
              return stampOf(rb?.endedAt ?? rb?.startedAt) - stampOf(ra?.endedAt ?? ra?.startedAt);
            });
          }
          if (group.id === "faded") {
            return [...items].sort((a, b) => (stampOf(a.task.fadedAt) || Number.MAX_SAFE_INTEGER) - (stampOf(b.task.fadedAt) || Number.MAX_SAFE_INTEGER));
          }
          return items;
        })(),
      }))
      .filter((g) => g.items.length > 0);
  }, [convoByTask, destination, failedRunByTask, listedTasks, settleSnap, shareForTask, turnsByTask]);

  // The rows on screen, in order: what the keyboard and the selection work on.
  const visibleTasks = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "review")) return listedTasks;
    return reviewGroups
      .filter((g) => (g.id !== "faded" || prefs.reviewFadedExpanded) && (g.id !== "tracked" || prefs.reviewTrackedExpanded))
      .flatMap((g) => g.items);
  }, [destination, listedTasks, prefs.reviewFadedExpanded, prefs.reviewTrackedExpanded, reviewGroups]);

  // Existing checklists keep their saved checked rows in the normal project view.
  const savedCheckedItems = useMemo(() => {
    if (destination.kind !== "project" || !isChecklistProject(projectById.get(destination.id))) return [];
    return evaluatedTasks.filter(({ task }) =>
      task.project === destination.id && !task.deletedAt && task.status === CHECKLIST_CHECKED);
  }, [destination, evaluatedTasks, projectById]);

  // A Checklist is the standard project list plus the core layout: which
  // headings have active rows, and the add-field matches for the typed text.
  const checklistProjectId =
    destination.kind === "project" && isChecklistProject(projectById.get(destination.id)) ? destination.id : null;
  const checklistView = useMemo(() => {
    if (!checklistProjectId) return null;
    const rows = syncState.snapshot.tasks
      .filter((t) => t.project === checklistProjectId && !t.deletedAt)
      .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));
    const layout = checklistLayout(rows, composerTitle);
    if (!layout) return null;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      layout,
      byId,
      activeHeadingIds: new Set(layout.groups.map((group) => group.id)),
    };
  }, [checklistProjectId, composerTitle, syncState.snapshot.tasks]);
  // Every task row on screen. A leaving row is on screen but not selectable (§5.5).
  const onScreenTasks = useMemo(() => visibleTasks.concat(savedCheckedItems), [visibleTasks, savedCheckedItems]);
  const selectableTasks = useMemo(
    () => (leaveSnap.entries.size === 0 ? onScreenTasks : onScreenTasks.filter((i) => !leaveSnap.entries.has(i.task.id))),
    [leaveSnap, onScreenTasks],
  );

  // Today's logged block: tasks completed or cancelled TODAY (local calendar
  // day), newest first — 1:1 with Apple LocalCache.tasksCompleted(onDay: today)
  // and Mac SeptenaKitTaskList.todayLoggedRows().
  const completedTodayTasks = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "today")) {
      return [];
    }
    return evaluatedTasks
      .filter(({ task }) => {
        if (task.deletedAt) return false;
        if (task.status !== "done" && task.status !== "cancelled") return false;
        if (settleSnap.entries.has(task.id)) return false;
        if (completedLocalDay(task.completedAt) !== todayYMD) return false;
        if (tagFilterId) {
          const tags = Array.isArray(task.tags) ? task.tags : [];
          if (!tags.includes(tagFilterId)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.task.completedAt ?? "").localeCompare(String(a.task.completedAt ?? "")));
  }, [destination, evaluatedTasks, settleSnap, tagFilterId, todayYMD]);

  // Project / Area logged footer: completed tasks in this scope, newest first
  // (collapsed by default, matching iOS TaskListView.scopeLoggedSection & Mac).
  const loggedScopeTasks = useMemo(() => {
    if (destination.kind !== "area" && destination.kind !== "project") return [];
    return evaluatedTasks
      .filter(({ task }) => {
        if (task.deletedAt || task.status !== "done") return false;
        if (settleSnap.entries.has(task.id)) return false;
        if (tagFilterId) {
          const tags = Array.isArray(task.tags) ? task.tags : [];
          if (!tags.includes(tagFilterId)) return false;
        }
        if (destination.kind === "project") return task.project === destination.id;
        return !task.project && task.area === destination.id;
      })
      .sort((a, b) => String(b.task.completedAt ?? "").localeCompare(String(a.task.completedAt ?? "")));
  }, [destination, evaluatedTasks, settleSnap, tagFilterId]);

  // Area page: the area's active projects, in sidebar order, on the project
  // card above the area's own tasks (1:1 with AreaDetailView and Android).
  const areaPageProjects = useMemo(
    () => (destination.kind === "area" ? activeProjects.filter((p) => p.area === destination.id) : []),
    [activeProjects, destination],
  );

  // Starts New Project in an area: the same creator as the sidebar's (#706).
  const startNewProjectInArea = useCallback((areaId: string) => {
    setCreatingAreaId(areaId);
    setCreatingInsertIndex(null);
    setNewContainerTitle("");
    setCreatingKind("project");
  }, []);

  // The project card's rows in screen order: each project, then "New
  // Project". They lead the area page's Up/Down order (#850), as on Apple.
  const areaNavRowIds = useMemo(
    () =>
      destination.kind === "area"
        ? [...areaPageProjects.map((p) => `project:${p.id}`), AREA_NEW_PROJECT_ROW]
        : [],
    [areaPageProjects, destination.kind],
  );

  // A task selection (click or keyboard) ends a project card selection.
  useEffect(() => {
    if (selectedTaskId) setSelectedNavRowId(null);
  }, [selectedTaskId]);

  // On Today: compact "Needs your call" band above Inbox for live Questions
  // and Finished work (docs/TODAY_CALLS_BAND_SPEC.md, ADR 0094, #1747).
  const todayCallEntries = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "today")) return [];
    const groupsById = new Map(destinationGroups("review").map((g) => [g.id, g]));
    const questionsGroup = groupsById.get("questions");
    const finishedGroup = groupsById.get("finished");
    const providerStamp = (item: EvaluatedTask): number => {
      const turns = turnsByTask.get(item.task.id) ?? [];
      let best = 0;
      for (const t of turns) {
        if (t.role === "provider" && t.ts) {
          const ms = Date.parse(t.ts);
          if (Number.isFinite(ms) && ms > best) best = ms;
        }
      }
      return best;
    };
    const stampOf = (iso: string | null | undefined): number => {
      const ms = iso ? Date.parse(iso) : NaN;
      return Number.isFinite(ms) ? ms : 0;
    };
    const questions: EvaluatedTask[] = [];
    const finished: EvaluatedTask[] = [];
    for (const item of evaluatedTasks) {
      if (item.task.status !== "open" || item.task.deletedAt || item.task.isHeading) continue;
      const held = settleSnap.entries.get(item.task.id)?.reviewGroup;
      const group = held ?? reviewGroupOf(item.task, item.convoState, shareForTask(item.task));
      if (group === "questions") questions.push(item);
      else if (group === "finished") finished.push(item);
    }
    questions.sort((a, b) => providerStamp(b) - providerStamp(a));
    finished.sort(
      (a, b) =>
        stampOf(convoByTask.get(b.task.id)?.endStateAt) -
        stampOf(convoByTask.get(a.task.id)?.endStateAt),
    );
    const out: { item: EvaluatedTask; group: ReturnType<typeof destinationGroups>[number] }[] = [];
    if (questionsGroup) {
      for (const item of questions) out.push({ item, group: questionsGroup });
    }
    if (finishedGroup) {
      for (const item of finished) out.push({ item, group: finishedGroup });
    }
    return out;
  }, [convoByTask, destination, evaluatedTasks, settleSnap.entries, shareForTask, turnsByTask]);

  // On Today: foldable Inbox band at top (matching iOS/Mac, docs/TRIAGE_BAND_SPEC.md),
  // and timed tasks for today move into the Agenda card (docs/AGENDA_SCHEDULING_SPEC.md §4).
  const { todayInboxTasks, todayAgendaTimedTasks, todayCommittedTasks } = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "today")) {
      return {
        todayInboxTasks: [] as EvaluatedTask[],
        todayAgendaTimedTasks: [] as { task: EvaluatedTask; minute: number }[],
        todayCommittedTasks: visibleTasks,
      };
    }
    const inboxBand: EvaluatedTask[] = [];
    const agendaTimed: { task: EvaluatedTask; minute: number }[] = [];
    const committed: EvaluatedTask[] = [];
    for (const item of visibleTasks) {
      if (item.membership.inInbox) {
        inboxBand.push(item);
      } else {
        const minute = agendaMinuteForToday(item.task, todayYMD);
        if (minute !== null) {
          agendaTimed.push({ task: item, minute });
        } else {
          committed.push(item);
        }
      }
    }
    inboxBand.sort((a, b) => Number(b.membership.inTriageBand) - Number(a.membership.inTriageBand));
    return {
      todayInboxTasks: inboxBand,
      todayAgendaTimedTasks: agendaTimed,
      todayCommittedTasks: committed,
    };
  }, [destination, todayYMD, visibleTasks]);

  const todayCalendarEvents = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "today") || !prefs.tasksShowCalendarEvents) {
      return [];
    }
    return eventsForToday(calendarEvents, todayYMD, calendarNowMs, {
      hiddenTitles: calendarHiddenTitleSet,
    });
  }, [calendarEvents, calendarHiddenTitleSet, calendarNowMs, destination, prefs.tasksShowCalendarEvents, todayYMD]);

  const todayAgendaEntries = useMemo<AgendaEntry<EvaluatedTask>[]>(() => {
    if (!(destination.kind === "smart" && destination.id === "today")) return [];
    if (todayCalendarEvents.length === 0 && todayAgendaTimedTasks.length === 0) return [];
    return mergeAgendaEntries(todayCalendarEvents, todayAgendaTimedTasks, localStartOfDayMs(todayYMD));
  }, [destination, todayAgendaTimedTasks, todayCalendarEvents, todayYMD]);

  // Inbox zero motion (docs/INBOX_ZERO_MOTION_SPEC.md §2, §5, §6). The tracker
  // sees every change of the Inbox ids on Today. It fires only for a recorded
  // gesture, so sync, load and filter changes never play the motion.
  const inboxZeroTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clearInboxZeroTimers = useCallback(() => {
    for (const t of inboxZeroTimersRef.current) clearTimeout(t);
    inboxZeroTimersRef.current = [];
  }, []);
  useEffect(() => clearInboxZeroTimers, [clearInboxZeroTimers]);
  const isTodayView = destination.kind === "smart" && destination.id === "today";
  const todayInboxKey = todayInboxTasks.map((i) => i.task.id).join(",");
  useEffect(() => {
    const tracker = inboxZeroRef.current;
    let reduceMotion = false;
    let store: Storage | null = null;
    try {
      reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      store = window.localStorage;
    } catch {
      // No storage: the budget check treats the day as unspent.
    }
    const outcome = tracker.observe({
      isToday: isTodayView,
      inboxIds: new Set(todayInboxKey ? todayInboxKey.split(",") : []),
      tagFilterActive: Boolean(tagFilterId),
      isCollapsed: inboxCollapsed,
      today: todayYMD,
      reduceMotion,
      store,
    });
    if (outcome.cancelInFlightMotion) {
      clearInboxZeroTimers();
      setInboxZeroPhase("idle");
    }
    if (outcome.announce) {
      // Clear first, so the live region speaks the same words again.
      setInboxZeroAnnouncement("");
      inboxZeroTimersRef.current.push(setTimeout(() => setInboxZeroAnnouncement(INBOX_ZERO_ANNOUNCEMENT), 50));
    }
    if (outcome.playVisualMotion) {
      clearInboxZeroTimers();
      setInboxZeroPhase("checkmark");
      // §3: hold the check mark, swap to the empty tray, then the header leaves.
      inboxZeroTimersRef.current.push(
        setTimeout(() => {
          tracker.finishMotion();
          setInboxZeroPhase("empty");
        }, INBOX_ZERO_HOLD_MS),
        setTimeout(() => setInboxZeroPhase("idle"), INBOX_ZERO_HOLD_MS + COMPLETION_MOTION.fadeOutMs),
      );
    }
  }, [clearInboxZeroTimers, inboxCollapsed, isTodayView, tagFilterId, todayInboxKey, todayYMD]);

  // Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md): the first open of the app
  // on a calendar day settles the Today rows in one after another. The gate
  // arms on page load and when the tab comes back into view; a list switch
  // never arms it.
  const mainRef = useRef<HTMLElement>(null);
  const settleInGateRef = useRef<TodaySettleInGate | null>(null);
  if (!settleInGateRef.current) {
    settleInGateRef.current = new TodaySettleInGate();
    settleInGateRef.current.arm(Date.now());
  }
  const settleInAnimationsRef = useRef<Animation[]>([]);
  const [settleInArmTick, setSettleInArmTick] = useState(0);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      settleInGateRef.current?.arm(Date.now());
      setSettleInArmTick((t) => t + 1);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const todaySettleRowCount = isTodayView
    ? todayAgendaTimedTasks.length + todayInboxTasks.length + todayCommittedTasks.length
    : 0;
  // A layout effect, so the rows wait below their place before the first paint.
  useLayoutEffect(() => {
    const gate = settleInGateRef.current;
    if (!gate?.isArmed || !appOpen || !routeReady) return;
    let reduceMotion = false;
    let store: Storage | null = null;
    try {
      reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      store = window.localStorage;
    } catch {
      // No storage: the budget check treats the day as unspent.
    }
    const plays = gate.consume({
      now: Date.now(),
      isToday: isTodayView,
      rowCount: todaySettleRowCount,
      reduceMotion,
      today: todayYMD,
      store,
    });
    if (!plays || !mainRef.current) return;
    const rows = Array.from(mainRef.current.querySelectorAll<HTMLElement>(".septena-settle-row-inner"));
    settleInAnimationsRef.current = playTodaySettleIn(rows.filter((el) => el.getBoundingClientRect().top < window.innerHeight));
  }, [bootPhase, isTodayView, routeReady, settleInArmTick, todaySettleRowCount, todayYMD]);
  // Leaving Today drops the arm and puts any settling row in place at once.
  useEffect(() => {
    if (isTodayView || !routeReady) return;
    settleInGateRef.current?.disarm();
    for (const a of settleInAnimationsRef.current) a.cancel();
    settleInAnimationsRef.current = [];
  }, [isTodayView, routeReady]);

  // Group committed Today tasks by Area & Project in exact sidebar order
  // (matching iOS TaskListView, Mac SeptenaKitTaskList, Android TaskHomeViewModel).
  const todayListGroups = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "today" && prefs.todayGroupByList)) {
      return null;
    }
    const result = groupTasksByList(todayCommittedTasks, activeAreas, activeProjects);
    return result.groups.length > 0 ? result : null;
  }, [activeAreas, activeProjects, destination, prefs.todayGroupByList, todayCommittedTasks]);

  // Anytime & Starred also group by Area & Project in sidebar order (1:1 with iOS/Mac).
  const smartListGroups = useMemo(() => {
    if (
      !(
        destination.kind === "smart" &&
        (destination.id === "anytime" || destination.id === "starred")
      )
    ) {
      return null;
    }
    const result = groupTasksByList(visibleTasks, activeAreas, activeProjects);
    return result.groups.length > 0 ? result : null;
  }, [activeAreas, activeProjects, destination, visibleTasks]);

  // Upcoming grouped by day via WASM upcomingDay merged with calendar event days
  // (next 30 days, with timed tasks + events merged into each day's Agenda card).
  const upcomingDayBuckets = useMemo(() => {
    if (!(destination.kind === "smart" && destination.id === "upcoming")) return [];
    const tasksByDay = new Map<string, EvaluatedTask[]>();
    for (const item of visibleTasks) {
      const day = item.membership.upcomingDay ?? "Later";
      const list = tasksByDay.get(day) ?? [];
      list.push(item);
      tasksByDay.set(day, list);
    }
    const eventsByDay = prefs.tasksShowCalendarEvents
      ? groupUpcomingEventsByDay(calendarEvents, todayYMD, { hiddenTitles: calendarHiddenTitleSet })
      : new Map<string, CalendarEvent[]>();

    const allDays = Array.from(new Set([...tasksByDay.keys(), ...eventsByDay.keys()])).sort((a, b) =>
      a.localeCompare(b),
    );
    return allDays.map((day) => {
      const dayTasks = tasksByDay.get(day) ?? [];
      const dayEvents = eventsByDay.get(day) ?? [];
      if (day === "Later") {
        return {
          day,
          agenda: [] as AgendaEntry<EvaluatedTask>[],
          tasks: dayTasks,
        };
      }
      const timed: { task: EvaluatedTask; minute: number }[] = [];
      const rest: EvaluatedTask[] = [];
      for (const item of dayTasks) {
        const minute = agendaMinuteForDay(item.task, day);
        if (minute !== null) timed.push({ task: item, minute });
        else rest.push(item);
      }
      const agenda =
        dayEvents.length > 0 || timed.length > 0
          ? mergeAgendaEntries(dayEvents, timed, localStartOfDayMs(day))
          : [];
      return { day, agenda, tasks: rest };
    });
  }, [calendarEvents, calendarHiddenTitleSet, destination, prefs.tasksShowCalendarEvents, todayYMD, visibleTasks]);

  // Every faded task (the Faded group's sheet), and those of this week's sweep (the prompt on Today).
  const fadedTasks = useMemo(
    () =>
      evaluatedTasks
        .filter((i) => reviewGroupOf(i.task, i.convoState, shareForTask(i.task)) === "faded")
        .map((i) => i.task),
    [evaluatedTasks, shareForTask],
  );
  const sweepCandidates = useMemo(
    () => fadedTasks.filter((t) => isInCurrentSweep(t.fadedAt, fade.sweptAt)),
    [fade.sweptAt, fadedTasks],
  );
  const sweepDue = isSweepDue(new Date(), fade, fadedTasks.map((t) => t.fadedAt));

  // Go to a place and clear the selection. Faded and Agent are groups of Review: going to one opens Review.
  const navigateTo = useCallback(
    (dest: ActiveDestination) => {
      if (dest.kind === "smart" && dest.id === "faded") {
        handleChangePref("reviewFadedExpanded", true);
        setDestination({ kind: "smart", id: "review" });
      } else if (dest.kind === "smart" && dest.id === "agent") {
        setDestination({ kind: "smart", id: "review" });
      } else {
        setDestination(dest);
      }
      setTaskPageId(null);
      setTagFilterId(null);
      setExpandedTaskId(null);
      setSelectedTaskId(null);
      setSelectedIds(new Set());
    },
    [handleChangePref],
  );

  // Return on a project card row does what its click does (#850, #864).
  const activateAreaNavRow = useCallback(
    (id: string) => {
      if (destination.kind !== "area") return;
      if (id === AREA_NEW_PROJECT_ROW) {
        startNewProjectInArea(destination.id);
      } else if (id.startsWith("project:")) {
        navigateTo({ kind: "project", id: id.slice("project:".length) });
      }
    },
    [destination, navigateTo, startNewProjectInArea],
  );

  const reviewGroupForSettle = useCallback(
    (task: TaskRow) => {
      if (!(destination.kind === "smart" && destination.id === "review")) return undefined;
      const item = evaluatedTasks.find((e) => e.task.id === task.id);
      return reviewGroupOf(task, item?.convoState ?? null, shareForTask(task), failedRunByTask.has(task.id));
    },
    [destination, evaluatedTasks, failedRunByTask, shareForTask],
  );

  // Complete and reopen: the one path for the checkbox, menus, shortcuts and
  // drops. In Review it is an Accept, and undo puts the task back in Review.
  const recordCompletion = useCallback(
    (label: string, receipt: CompletionReceipt, redo: () => Promise<CompletionReceipt>, toast: boolean) => {
      if (!receipt.before.length) return;
      let latest = receipt;
      undoStack.record(
        {
          label,
          undo: async () => {
            for (const b of latest.before) settle.cancel(b.task.id);
            await engine.undoCompletion(latest);
          },
          redo: async () => {
            latest = await redo();
          },
        },
        toast,
      );
    },
    [engine, settle, undoStack],
  );

  const toggleDone = useCallback(
    async (task: TaskRow) => {
      const wasChecked = task.status === "checklistChecked";
      const wasDone = task.status === "done" || wasChecked;
      const isChecklist = isChecklistProject(task.project ? projectById.get(task.project) : null);
      const inLogbook = destination.kind === "smart" && destination.id === "logbook";
      if (!isChecklist) {
        if (wasDone) {
          settle.cancel(task.id);
          inboxZeroRef.current.cancelGesture([task.id]);
        } else if (!inLogbook) {
          settle.start(task.id, { reviewGroup: reviewGroupForSettle(task) });
        }
      }
      // The last open Today task: play the day-cleared burst once (Apple
      // TaskListView `clearedToday`), but only when at least
      // `motion.cleared.minDoneToday` tasks are done today, this one included.
      // The done-today count is `smartCounts.doneToday` (status done, not
      // cancelled, like Apple). Only the Today screen sees the whole Today set. Undo and redo
      // do not come through here, so they never play it.
      const clearsToday =
        !wasDone &&
        task.status === "open" &&
        destination.kind === "smart" &&
        destination.id === "today" &&
        listedTasks.some((i) => i.task.id === task.id) &&
        listedTasks.every((i) => i.task.id === task.id || i.task.status !== "open");
      const playsBurst = clearsToday && smartCounts.doneToday + 1 >= CLEARED_MOTION.minDoneToday;
      if (playsBurst) setDayClearedTrigger((n) => n + 1);
      if (!wasDone) noteInboxGesture([task.id], playsBurst);
      const receipt = await engine.toggleTaskDone(task);
      recordCompletion(
        registryText(wasDone ? "Reopened “{title}”" : isChecklist ? "Checked “{title}”" : "Completed “{title}”", prefs.language, { title: task.title }),
        receipt,
        () => engine.toggleTaskDone(task),
        isChecklist || !wasDone,
      );
    },
    [prefs.language, destination, engine, listedTasks, noteInboxGesture, projectById, recordCompletion, reviewGroupForSettle, settle, smartCounts],
  );

  const acceptReview = useCallback(
    async (task: TaskRow) => {
      settle.start(task.id, { reviewGroup: reviewGroupForSettle(task) });
      const receipt = await engine.acceptAgentReview(task);
      recordCompletion(registryText("Accepted “{title}”", prefs.language, { title: task.title }), receipt, () => engine.acceptAgentReview(task), true);
    },
    [prefs.language, engine, recordCompletion, reviewGroupForSettle, settle],
  );

  // Cancel: the struck title and the completion settle, then undo (TASK_LEAVE_MOTION_SPEC §4).
  // The one path for the row menu, the inline editor and the task page.
  const cancelTask = useCallback(
    async (task: TaskRow) => {
      const inLogbook = destination.kind === "smart" && destination.id === "logbook";
      // A proposal turned down dissolves where it sits (cause `dismissed`): no
      // struck-through settle. The leave diff reads the cause from the store.
      const proposal = task.status === "open" && isProposalBox(task, evaluateTask(task).membership);
      if (!inLogbook && !proposal) settle.start(task.id, { reviewGroup: reviewGroupForSettle(task) });
      noteInboxGesture([task.id]);
      await engine.cancelTask(task);
      undoStack.record(
        {
          label: registryText("Cancelled “{title}”", prefs.language, { title: task.title }),
          undo: () => {
            settle.cancel(task.id);
            return engine.reopenTask(task);
          },
          redo: () => engine.cancelTask(task),
        },
        true,
      );
    },
    [prefs.language, destination, engine, evaluateTask, noteInboxGesture, reviewGroupForSettle, settle, undoStack],
  );

  const completeMany = useCallback(
    async (tasks: TaskRow[]) => {
      const inLogbook = destination.kind === "smart" && destination.id === "logbook";
      if (!inLogbook) {
        for (const t of tasks) {
          // A Checklist row moves to Checked at once, as in toggleDone.
          if (t.status === "open" && !isChecklistProject(t.project ? projectById.get(t.project) : null)) {
            settle.start(t.id, { reviewGroup: reviewGroupForSettle(t) });
          }
        }
      }
      noteInboxGesture(tasks.map((t) => t.id));
      const receipt = await engine.completeTasks(tasks);
      recordCompletion(registryText("Completed {count} tasks", prefs.language, { count: receipt.before.length }), receipt, () => engine.completeTasks(tasks), true);
    },
    [prefs.language, destination, engine, noteInboxGesture, projectById, recordCompletion, reviewGroupForSettle, settle],
  );

  // ---- Do: one task now (docs/DO_SPEC.md, ADR 0041, issue #522) ----
  // The core decides which Do is open (lib/doing.ts). Which Do this tab shows
  // in full is local state, never synced (§4).
  const [fullDoSession, setFullDoSessionState] = useState<string | null>(() => readFullSession());
  const setFullDoSession = useCallback((sessionId: string | null) => {
    setFullDoSessionState(sessionId);
    writeFullSession(sessionId);
  }, []);
  const [doPanel, setDoPanel] = useState<
    { kind: "afterDone"; nextTaskId: string | null } | { kind: "stopNote"; sessionId: string } | null
  >(null);
  const [doEnded, setDoEnded] = useState<DoEnded | null>(null);
  const prevDoingRef = useRef<DoState | null>(null);
  // Stale is a read rule (§2.2): read the rows again as the clock passes.
  const [doClock, setDoClock] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setDoClock(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const doing = useMemo(
    () => (appOpen ? currentDo(syncState.snapshot, new Date(doClock)) : null),
    [appOpen, syncState.snapshot.doSessions, syncState.snapshot.tasks, doClock],
  );
  const doFullHere = Boolean(doing && !doing.isStale && doing.sessionId === fullDoSession);
  // Track any Do exit (local or remote) so "N need you" shows when agent requests came in (§4).
  useEffect(() => {
    if (!appOpen) {
      prevDoingRef.current = null;
      setDoEnded(null);
      return;
    }
    const prev = prevDoingRef.current;
    prevDoingRef.current = doing;
    setDoEnded((existing) => nextDoEnded(prev, doing, existing, Date.now()));
  }, [appOpen, doing]);
  const doNeedsYouCount = useMemo(() => {
    if (!doEnded || doing) return 0;
    const times: number[] = [];
    for (const { task, convoState } of evaluatedTasks) {
      const ms = agentRequestTimeMs(
        task,
        convoState,
        convoByTask.get(task.id) ?? null,
        turnsByTask.get(task.id) ?? [],
      );
      if (ms !== null) times.push(ms);
    }
    return countAgentRequestsSince(times, doEnded);
  }, [convoByTask, doEnded, doing, evaluatedTasks, turnsByTask]);
  // A Do that ended anywhere takes the screen with it.
  useEffect(() => {
    if (fullDoSession && doing?.sessionId !== fullDoSession && syncState.snapshot.doSessions.length > 0) {
      const row = syncState.snapshot.doSessions.find((r) => r.id === fullDoSession);
      if (!row || row.endedAt) setFullDoSession(null);
    }
  }, [doing, fullDoSession, setFullDoSession, syncState.snapshot.doSessions]);

  /** task.do: start a Do of one open task and show it here. A Do that was open ends, with no dialog. */
  const beginDo = useCallback(
    async (task: TaskRow) => {
      if (task.status !== "open" || task.kind === "heading") return;
      setDoPanel(null);
      setDoEnded(null);
      if (doing && doing.taskId === task.id && !doing.isStale) {
        setFullDoSession(doing.sessionId);
        return;
      }
      const id = await engine.startDo(task.id);
      if (id) setFullDoSession(id);
    },
    [doing, engine, setFullDoSession],
  );

  /** The next open task on Today, not started (issue #522 item 7). */
  const nextTodayTaskId = useCallback(
    (exceptId: string): string | null => {
      const next = evaluatedTasks
        .filter((i) => i.membership.isOnToday && i.task.status === "open" && !i.task.deletedAt && i.task.id !== exceptId)
        .sort((a, b) => (a.task.todayPosition ?? a.task.position ?? Number.MAX_SAFE_INTEGER) - (b.task.todayPosition ?? b.task.position ?? Number.MAX_SAFE_INTEGER))[0];
      return next?.task.id ?? null;
    },
    [evaluatedTasks],
  );

  /** Done is the existing complete action; the Do ends as `done` (§2.1 rule 5). */
  const doDone = useCallback(
    async (state: Pick<DoState, "sessionId" | "taskId" | "startedMs">, fromScreen: boolean) => {
      const task = syncState.snapshot.tasks.find((t) => t.id === state.taskId);
      const nextTaskId = nextTodayTaskId(state.taskId);
      await engine.endDo(state.sessionId, "done");
      if (task && task.status === "open") await toggleDone(task);
      setFullDoSession(null);
      setDoEnded({ startedMs: state.startedMs, endedMs: Date.now() });
      if (fromScreen) setDoPanel({ kind: "afterDone", nextTaskId });
    },
    [engine, nextTodayTaskId, setFullDoSession, syncState.snapshot.tasks, toggleDone],
  );

  /** Stop for now: ends this Do by its id and offers "Where did you stop?". */
  const doStop = useCallback(
    async (state: Pick<DoState, "sessionId" | "startedMs">) => {
      if (!(await engine.endDo(state.sessionId, "stopped"))) return;
      setFullDoSession(null);
      setDoEnded({ startedMs: state.startedMs, endedMs: Date.now() });
      setDoPanel({ kind: "stopNote", sessionId: state.sessionId });
    },
    [engine, setFullDoSession],
  );

  const sendBackReview = useCallback(
    async (task: TaskRow, note: string) => {
      const before = await engine.sendBackAgentReview(task, note);
      undoStack.record(
        {
          label: registryText("Sent back “{title}”", prefs.language, { title: task.title }),
          undo: () => engine.restoreReview(before),
          redo: () => engine.restoreReview({ ...before, endState: "open", endStateNote: null, assignee: "claude", stoppedAt: null }),
        },
        true,
      );
    },
    [prefs.language, engine, undoStack],
  );

  // Bring Back (ADR 0066): a tracked task returns to its lists, with undo back into Tracked.
  const bringBackTracked = useCallback(
    async (task: TaskRow) => {
      const before = await engine.bringBackTracked(task);
      undoStack.record(
        {
          label: `${registryText(ACTIONS_CATALOG.actions["task.bringBack"].title, prefs.language)}: “${task.title}”`,
          undo: () => engine.restoreReview(before),
          redo: () => engine.bringBackTracked(task).then(() => undefined),
        },
        true,
      );
    },
    [engine, prefs.language, undoStack],
  );

  // Keep and Let Go for faded tasks, with undo back into the pile.
  const keepFaded = useCallback(
    async (task: TaskRow) => {
      leave.noteGesture([task.id]);
      await engine.keepFadedTask(task);
      undoStack.record({
        label: registryText("Kept “{title}”", prefs.language, { title: task.title }),
        undo: () => engine.restoreFadedTasks([task]),
        redo: () => engine.keepFadedTask(task),
      });
    },
    [prefs.language, engine, leave, undoStack],
  );

  // Open a task in the list or on its page. Opening a faded task keeps it
  // (docs/TASK_FADE_SPEC.md §4). A kept row leaves the Faded group, so from
  // Review it opens on the page, which stays.
  const openTask = useCallback(
    (task: TaskRow, surface: "inline" | "page" = "inline") => {
      const faded = task.status === "open" && !task.deletedAt && Boolean(task.fadedAt);
      if (faded) void keepFaded(task);
      const onReview = destination.kind === "smart" && destination.id === "review";
      // A task with an open agent question opens on its Answer page, also from
      // Edit Details… (docs/AGENT_QUESTIONS_SPEC.md §2).
      const hasOpenQuestion = Boolean(evaluateTask(task).convoState?.hasOpenProviderQuestion);
      if (surface === "page" || (faded && onReview) || hasOpenQuestion) {
        if (expandedTaskId !== null) collapseInlineTask();
        setSelectedTaskId(task.id);
        setSelectedIds(new Set([task.id]));
        setTaskPageId(task.id);
      } else {
        setExpandedTaskId(task.id);
      }
    },
    [collapseInlineTask, destination, evaluateTask, expandedTaskId, keepFaded],
  );

  useEffect(() => {
    if (!engine) return;
    let active = true;
    const review = registryText(DESTINATIONS.find(d => d.id === "review")!.title, prefs.language);
    engine.onReviewAlert = (id, title) => {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      try {
        const alert = new Notification(review, { body: title, tag: "review-" + id });
        alert.onclick = () => {
          alert.close();
          if (!active) return;
          window.focus();
          setDestination({ kind: "smart", id: "review" });
          if (id) {
            setSelectedTaskId(id);
            setSelectedIds(new Set([id]));
            setTaskPageId(id);
          }
        };
      } catch { /* Notification support varies by browser. Review keeps the item. */ }
    };
    return () => { active = false; engine.onReviewAlert = undefined; };
  }, [engine, prefs.language]);

  const toggleExpanded = useCallback(
    (task: TaskRow) => {
      if (expandedTaskId === task.id) setExpandedTaskId(null);
      else openTask(task);
    },
    [expandedTaskId, openTask],
  );

  const letGoFaded = useCallback(
    async (tasks: TaskRow[]) => {
      leave.noteGesture(tasks.map((t) => t.id));
      const dropped = await engine.dropFadedTasks(tasks);
      if (dropped.length === 0) return;
      undoStack.record(
        {
          label: registryText("Let {count} faded tasks go", prefs.language, { count: dropped.length }),
          undo: () => engine.restoreFadedTasks(dropped),
          redo: async () => {
            await engine.dropFadedTasks(dropped);
          },
        },
        true,
      );
    },
    [prefs.language, engine, leave, undoStack],
  );

  const destinationKey = `${destination.kind}:${destination.id}`;
  const prevDestinationKeyRef = useRef(destinationKey);

  // Clear per-list UI state only when switching to a different list (not on every sync update).
  useEffect(() => {
    if (prevDestinationKeyRef.current === destinationKey) return;
    prevDestinationKeyRef.current = destinationKey;
    setShowContainerNotes(false);
    setSelectedIds(new Set());
    setSelectedNavRowId(null);
    setAssigneeFilter(null);
  }, [destinationKey]);

  // Keep container notes draft aligned with the active area or project while not editing it.
  useEffect(() => {
    if (showContainerNotes) return;
    if (destination.kind === "area") {
      setContainerNotesDraft(areaById.get(destination.id)?.context ?? "");
    } else if (destination.kind === "project") {
      setContainerNotesDraft(projectById.get(destination.id)?.notes ?? "");
    }
  }, [areaById, destination, projectById, showContainerNotes]);

  // When a user opens `/task/:id` directly, resolve the task's home list behind the drawer
  // once the snapshot loads so closing the drawer lands on that list.
  useEffect(() => {
    const deepId = deepLinkTaskIdRef.current;
    const resolution = resolveDeepLinkHome({
      deepLinkTaskId: deepId,
      taskPageId,
      task: deepId ? syncState.snapshot.tasks.find((t) => t.id === deepId) : undefined,
      hasProject: (id) => projectById.has(id),
      hasArea: (id) => areaById.has(id),
    });
    if (resolution.kind !== "resolved") return;
    deepLinkTaskIdRef.current = null;
    setDestination(resolution.destination);
    if (resolution.logbookTab) setLogbookTab(resolution.logbookTab);
  }, [areaById, projectById, syncState.snapshot.tasks, taskPageId]);

  const activeSelectedTasks = useMemo(() => {
    if (selectedIds.size > 0) {
      return selectableTasks.filter((v) => selectedIds.has(v.task.id)).map((v) => v.task);
    }
    if (selectedTaskId) {
      const found = selectableTasks.find((v) => v.task.id === selectedTaskId);
      return found ? [found.task] : [];
    }
    return [];
  }, [selectedIds, selectedTaskId, selectableTasks]);

  const findTasks = useCallback(
    (ids: string[]) => {
      const tasks = engine.getState().snapshot.tasks;
      return ids.flatMap((id) => tasks.find((t) => t.id === id) ?? []);
    },
    [engine],
  );

  const [pendingReschedule, setPendingReschedule] = useState<
    | { kind: "when"; taskIds: string[]; day: string }
    | { kind: "toggleToday"; tasks: TaskRow[]; bulkPutOnToday?: boolean }
    | null
  >(null);
  // On a wide window, the docked task page follows single-row selection changes
  // in the list (docs/TASK_PAGE_SPEC.md §2). Tracking the prior single-selection
  // ID ensures direct taskPageId opens (deep links, notifications, popstate)
  // are never overwritten.
  const singleSelectionId = selectedIds.size === 1 ? selectedTaskId : null;
  const prevSingleSelectionRef = useRef<string | null>(singleSelectionId);
  useEffect(() => {
    const prev = prevSingleSelectionRef.current;
    prevSingleSelectionRef.current = singleSelectionId;
    if (prev === singleSelectionId) return;
    const nextId = followTaskPageSelection({
      mode: taskPageMode,
      openTaskPageId: taskPageId,
      selectedTaskId,
      selectedCount: selectedIds.size,
    });
    if (nextId !== taskPageId) setTaskPageId(nextId);
  }, [selectedIds.size, selectedTaskId, singleSelectionId, taskPageId, taskPageMode]);

  const toggleTaskInfo = useCallback(() => {
    const selected =
      activeSelectedTasks.find((t) => t.id === selectedTaskId) ??
      activeSelectedTasks[0] ??
      (expandedTaskId ? evaluatedTasks.find((e) => e.task.id === expandedTaskId)?.task ?? null : null);
    const nextId = toggleTaskPageInfo({
      openTaskPageId: taskPageId,
      selectedTaskId: selected?.id ?? null,
    });
    if (nextId === null) {
      if (taskPageId !== null) {
        const active = typeof document !== "undefined" ? document.activeElement : null;
        if (active instanceof HTMLElement && active.closest("[data-task-page-host]")) {
          active.blur();
        }
        setTaskPageId(null);
      }
      return;
    }
    if (selected) openTask(selected, "page");
  }, [activeSelectedTasks, evaluatedTasks, expandedTaskId, openTask, selectedTaskId, taskPageId]);

  // Escape closes the reschedule prompt and the phone sidebar drawer like any modal.
  useEscapeToClose(pendingReschedule !== null, () => setPendingReschedule(null));
  useEscapeToClose(mobileMenuOpen, () => setMobileMenuOpen(false));

  const applyTaskDay = useCallback(
    async (
      attribute: DateBoardAttribute,
      taskIds: string[],
      day: string | null,
      mode: RescheduleMode = "makeException",
    ) => {
      const before = findTasks(taskIds);
      if (attribute === "when") noteInboxGesture(taskIds);
      const apply = async () => {
        for (const task of findTasks(taskIds)) {
          if (attribute === "when") await engine.setTaskScheduled(task, day, mode);
          else await engine.setTaskDeadline(task, day);
        }
      };
      await apply();
      const name = before.length === 1 ? `“${before[0].title}”` : registryText("{count} tasks", prefs.language, { count: before.length });
      undoStack.record({
        label: `${attributeLabel(attribute, prefs.language)}: ${name}`,
        undo: async () => {
          for (const prev of before) {
            const [task] = findTasks([prev.id]);
            if (task) await engine.updateTaskFields(task, dateFields(prev));
          }
        },
        redo: apply,
      });
    },
    [engine, findTasks, noteInboxGesture, prefs.language, undoStack],
  );

  const setTaskDay = useCallback(
    async (attribute: DateBoardAttribute, taskIds: string[], day: string | null) => {
      if (
        attribute === "when" &&
        day !== null &&
        findTasks(taskIds).some((task) => needsFixedRepeatPrompt(task, day))
      ) {
        setPendingReschedule({ kind: "when", taskIds, day });
        return;
      }
      await applyTaskDay(attribute, taskIds, day, "makeException");
    },
    [applyTaskDay, findTasks],
  );

  const applyToggleToday = useCallback(
    async (tasks: TaskRow[], mode: RescheduleMode, bulkPutOnToday?: boolean) => {
      if (tasks.length === 0) return;
      noteInboxGesture(tasks.map((t) => t.id));
      if (bulkPutOnToday !== undefined) {
        await engine.bulkToggleToday(tasks, bulkPutOnToday, mode);
        return;
      }
      const task = tasks[0];
      const prev = {
        today: Boolean(task.today),
        todaySetOn: task.todaySetOn ?? null,
        scheduled: task.scheduled ?? null,
        deadline: task.deadline ?? null,
        deferredDeadline: task.deferredDeadline ?? null,
      };
      await engine.toggleTaskToday(task, mode);
      undoStack.record({
        label: prev.today
          ? registryText("Removed “{title}” from Today", prefs.language, { title: task.title })
          : registryText("Moved “{title}” to {destination}", prefs.language, { title: task.title, destination: registryText("Today", prefs.language) }),
        undo: () => engine.updateTaskFields(task, prev),
        redo: () => engine.toggleTaskToday(task, mode),
      });
    },
    [prefs.language, engine, noteInboxGesture, undoStack],
  );

  const requestToggleToday = useCallback(
    async (task: TaskRow, isCurrentlyOnToday?: boolean) => {
      const adding = isCurrentlyOnToday !== undefined ? !isCurrentlyOnToday : !task.today;
      if (adding && needsFixedRepeatPrompt(task, todayYMD)) {
        setPendingReschedule({ kind: "toggleToday", tasks: [task] });
        return;
      }
      await applyToggleToday([task], "makeException");
    },
    [applyToggleToday, todayYMD],
  );

  const requestBulkToggleToday = useCallback(
    async (tasks: TaskRow[], putOnToday: boolean) => {
      if (putOnToday && tasks.some((t) => needsFixedRepeatPrompt(t, todayYMD))) {
        setPendingReschedule({ kind: "toggleToday", tasks, bulkPutOnToday: true });
        return;
      }
      await applyToggleToday(tasks, "makeException", putOnToday);
    },
    [applyToggleToday, todayYMD],
  );

  const openDatePicker = useCallback(
    (attribute: DateBoardAttribute, taskIds: string[], anchor?: DateBoardAnchor) => {
      if (taskIds.length === 0) return;
      const row = document.querySelector(`[data-task-id="${CSS.escape(taskIds[0])}"]`);
      setDatePicker({
        attribute,
        taskIds,
        anchor: anchor ?? (row ? anchorOf(row) : { left: window.innerWidth / 2, top: 96, bottom: 96 }),
      });
    },
    [],
  );

  // Waiting On… and Got It Back (REVIEW_SPEC §6), with undo back to the fields before.
  const setWaiting = useCallback(
    async (task: TaskRow, name: string, checkBack: string | null) => {
      const [before] = findTasks([task.id]);
      const prev = waitingFields(before ?? task);
      noteInboxGesture([task.id]);
      await engine.setTaskWaiting(before ?? task, name, checkBack);
      undoStack.record({
        label: `${registryText(ACTIONS_CATALOG.actions["task.waitingOn"].title, prefs.language)} “${task.title}”`,
        undo: async () => {
          const [live] = findTasks([task.id]);
          if (live) await engine.updateTaskFields(live, prev);
        },
        redo: async () => {
          const [live] = findTasks([task.id]);
          if (live) await engine.setTaskWaiting(live, name, checkBack);
        },
      });
    },
    [engine, findTasks, noteInboxGesture, prefs.language, undoStack],
  );

  const gotItBack = useCallback(
    async (tasks: TaskRow[]) => {
      const waiting = findTasks(tasks.map((t) => t.id)).filter((t) => isWaitingTask(t, shareForTask(t)));
      if (waiting.length === 0) return;
      const before = waiting.map((t) => ({
        id: t.id,
        fields: waitingFields(t),
        assignedTo: t.assignedTo ?? null,
        hadManualWait: Boolean(waitingName(t)),
      }));
      for (const t of waiting) await engine.clearTaskWaiting(t);
      undoStack.record({
        label:
          waiting.length === 1
            ? `${registryText(ACTIONS_CATALOG.actions["task.gotItBack"].title, prefs.language)}: “${waiting[0].title}”`
            : `${registryText(ACTIONS_CATALOG.actions["task.gotItBack"].title, prefs.language)}: ${registryText("{count} tasks", prefs.language, { count: waiting.length })}`,
        undo: async () => {
          for (const b of before) {
            const [live] = findTasks([b.id]);
            if (!live) continue;
            if (b.hadManualWait) await engine.updateTaskFields(live, b.fields);
            const after = findTasks([b.id])[0] ?? live;
            if ((after.assignedTo ?? null) !== b.assignedTo) await engine.assignTask(after, b.assignedTo);
          }
        },
        redo: async () => {
          for (const live of findTasks(before.map((b) => b.id))) await engine.clearTaskWaiting(live);
        },
      });
    },
    [engine, findTasks, prefs.language, shareForTask, undoStack],
  );

  const assignMember = useCallback(
    async (task: TaskRow, memberId: string | null) => {
      const [before] = findTasks([task.id]);
      const live = before ?? task;
      const prev = live.assignedTo ?? null;
      const next = memberId && memberId.trim() ? memberId.trim() : null;
      if (prev === next) return;
      await engine.assignTask(live, next);
      const assignMenu = ACTIONS_CATALOG.contextMenus["task.row"].find(
        (i) => "id" in i && i.id === "assign",
      );
      const assignTitle = assignMenu && "title" in assignMenu ? registryText(assignMenu.title, prefs.language) : registryText("Assign To", prefs.language);
      undoStack.record({
        label: `${assignTitle}: “${live.title}”`,
        undo: async () => {
          const [cur] = findTasks([live.id]);
          if (cur) await engine.assignTask(cur, prev);
        },
        redo: async () => {
          const [cur] = findTasks([live.id]);
          if (cur) await engine.assignTask(cur, next);
        },
      });
    },
    [engine, findTasks, prefs.language, undoStack],
  );

  const handleShareTask = useCallback(
    async (task: TaskRow) => {
      const text = task.notes ? `${task.title}\n\n${task.notes}` : task.title;
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share({ title: task.title, text });
          return;
        } catch {
          // User cancelled or share blocked; fall back to copy.
        }
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast(registryText("Copied task to clipboard", prefs.language));
      } catch {
        showToast(registryText("Could not copy task", prefs.language));
      }
    },
    [prefs.language, showToast],
  );

  const handleCopyTasks = useCallback(
    async (tasks: TaskRow[]) => {
      if (tasks.length === 0) return;
      const text = tasks
        .map((t) => (t.notes ? `${t.title}\n${t.notes}` : t.title))
        .join("\n\n");
      try {
        await navigator.clipboard.writeText(text);
        showToast(registryText("Copied {count} tasks", prefs.language, { count: tasks.length }));
      } catch {
        // Ignore clipboard denial.
      }
    },
    [prefs.language, showToast],
  );

  // A manual reorder by drag, on the shared undo stack (recorded here, at the gesture, never in
  // the engine: a sync apply must not land on the stack). Undo puts back each value as it was.
  // A manual reorder by drag, on the shared undo stack (recorded here, at the gesture, never in
  // the engine: a sync apply must not land on the stack). Undo puts back each value as it was.
  // `refile` is a section change that rides in the same entry (a drop into another section).
  const reorderWithUndo = useCallback(
    async (
      reordered: string[] | null,
      field: "position" | "todayPosition",
      movedId: string,
      refile?: { task: TaskRow; heading: string | null },
    ) => {
      const byId = new Map(syncState.snapshot.tasks.map((t) => [t.id, t]));
      const before = (reordered ?? []).map((id) => ({ id, value: byId.get(id)?.[field] ?? null }));
      const prevHeading = refile ? (refile.task.heading ?? null) : null;
      const apply = async () => {
        if (refile) await engine.updateTaskFields(refile.task, { heading: refile.heading });
        if (reordered) await engine.reorderTasks(reordered, field);
      };
      await apply();
      undoStack.record({
        label: registryText("Moved “{title}”", prefs.language, { title: byId.get(movedId)?.title ?? "" }),
        undo: async () => {
          if (reordered) await engine.restoreTaskOrder(before, field);
          if (refile) await engine.updateTaskFields(refile.task, { heading: prevHeading });
        },
        redo: apply,
      });
    },
    [prefs.language, engine, syncState.snapshot.tasks, undoStack],
  );

  // Resolve the currently dragged task(s) for Agenda time drops (docs/AGENDA_SCHEDULING_SPEC.md §5).
  const draggedAgendaTasks = useMemo(() => {
    if (!draggedTaskId) return [] as EvaluatedTask[];
    const byId = new Map(evaluatedTasks.map((i) => [i.task.id, i]));
    const ids =
      selectedIds.has(draggedTaskId) && selectedIds.size > 1
        ? selectableTasks.filter((i) => selectedIds.has(i.task.id)).map((i) => i.task.id)
        : [draggedTaskId];
    return ids.map((id) => byId.get(id)).filter((i): i is EvaluatedTask => Boolean(i));
  }, [draggedTaskId, evaluatedTasks, selectableTasks, selectedIds]);

  const canAcceptAgendaDrop = useMemo(() => {
    if (draggedAgendaTasks.length === 0) return false;
    return draggedAgendaTasks.every((item) =>
      isAgendaDroppableTask(item.task, item.membership.inInbox && item.membership.inTriageBand),
    );
  }, [draggedAgendaTasks]);

  const handleDropOnAgenda = useCallback(
    async (day: string, entries: readonly AgendaEntry<EvaluatedTask>[], gap: number) => {
      const targets = draggedAgendaTasks;
      setDraggedTaskId(null);
      setDropTargetTaskId(null);
      setAgendaDropTarget(null);
      if (targets.length === 0) return;
      if (!targets.every((item) => isAgendaDroppableTask(item.task, item.membership.inInbox && item.membership.inTriageBand))) {
        return;
      }
      const draggedIdSet = new Set(targets.map((i) => i.task.id));
      const isToday = day === todayYMD;
      const hasRemainingTimed = entries.some((entry) =>
        entry.kind === "event" ? !entry.event.allDay : !draggedIdSet.has(entry.task.task.id),
      );
      if (!hasRemainingTimed) {
        const allAlreadyTimedOnDay = targets.every((item) =>
          isToday
            ? agendaMinuteForToday(item.task, day) !== null
            : agendaMinuteForDay(item.task, day) !== null,
        );
        if (allAlreadyTimedOnDay) return;
      }

      const dayStartMs = localStartOfDayMs(day);
      const unwrapped: AgendaEntry<TaskRow>[] = entries.map((e) =>
        e.kind === "event" ? e : { kind: "task", task: e.task.task },
      );
      const { above, below } = agendaDropNeighbors(unwrapped, gap, draggedIdSet, dayStartMs);
      const starts = agendaDropStarts(
        above,
        below,
        targets.map((i) => i.task.durationMinutes),
      );

      const updates: {
        task: TaskRow;
        day: string;
        isToday: boolean;
        startTime: string;
        durationMinutes: number;
      }[] = [];
      const beforeSnapshots: {
        id: string;
        scheduled: string | null;
        today: boolean;
        todaySetOn: string | null;
        startTime: string | null;
        durationMinutes: number | null;
        timeZone: string | null;
      }[] = [];

      targets.forEach((item, idx) => {
        const task = item.task;
        const hhmm = formatMinuteHHMM(starts[idx]!);
        const duration =
          task.durationMinutes != null && task.durationMinutes > 0
            ? task.durationMinutes
            : AGENDA_DEFAULT_DURATION_MINUTES;
        const needsTodayMove = isToday && ((task.scheduled != null && task.scheduled !== day) || !task.today);
        const needsDayMove = !isToday && task.scheduled !== day;
        const needsWrite =
          needsTodayMove || needsDayMove || task.startTime !== hhmm || task.durationMinutes !== duration;
        if (!needsWrite) return;
        updates.push({ task, day, isToday, startTime: hhmm, durationMinutes: duration });
        beforeSnapshots.push({
          id: task.id,
          scheduled: task.scheduled ?? null,
          today: Boolean(task.today),
          todaySetOn: task.todaySetOn ?? null,
          startTime: task.startTime ?? null,
          durationMinutes: task.durationMinutes ?? null,
          timeZone: task.timeZone ?? null,
        });
      });

      if (updates.length === 0) return;
      noteInboxGesture(updates.map((u) => u.task.id));
      await engine.applyAgendaDrop(updates);
      undoStack.record({
        label: registryText("Set time", prefs.language),
        undo: () => engine.restoreAgendaSchedules(beforeSnapshots),
        redo: () => engine.applyAgendaDrop(updates),
      });
    },
    [draggedAgendaTasks, engine, noteInboxGesture, prefs.language, todayYMD, undoStack],
  );

  // A task row can take a drop when the list reorders, or, on a project page, when the drop
  // moves the task into another section (that files it even in a sorted project, as the Mac list
  // files a drop into another group: docs/DRAG_AND_DROP.md section 1).
  const canDropOnTaskRow = useCallback(
    (target: TaskRow) => {
      if (canReorderRows) return true;
      if (destination.kind !== "project" || !draggedTaskId) return false;
      const source = syncState.snapshot.tasks.find((t) => t.id === draggedTaskId);
      return Boolean(source) && (source?.heading ?? null) !== (target.heading ?? null);
    },
    [canReorderRows, destination, draggedTaskId, syncState.snapshot.tasks],
  );

  const handleDropOnTask = useCallback(
    async (targetId: string) => {
      const sourceId = draggedTaskId;
      setDraggedTaskId(null);
      setDropTargetTaskId(null);
      if (!sourceId || sourceId === targetId) return;
      const source = syncState.snapshot.tasks.find((t) => t.id === sourceId);
      const target = syncState.snapshot.tasks.find((t) => t.id === targetId);
      if (!source || !target) return;
      // Apple handleGroupedTaskDrop: the dragged task joins the target's section (or the
      // un-headed block) and takes the target's slot there.
      const targetHeading = target.heading ?? null;
      const refile =
        destination.kind === "project" && (source.heading ?? null) !== targetHeading
          ? { task: source, heading: targetHeading }
          : undefined;
      const field =
        destination.kind === "smart" && destination.id === "today" ? "todayPosition" : "position";
      if (!canReorderRows) {
        if (refile) await reorderWithUndo(null, field, sourceId, refile);
        return;
      }
      // A drag stays inside its band (ADR 0069): a drop on a task of another band lands at
      // the nearest edge of the dragged task's own band, in its group. The new order is
      // written in the unbanded order, so the bands never become manual positions.
      let dropId = targetId;
      if (bandsApply) {
        const shown = visibleTasks;
        const src = shown.find((v) => v.task.id === sourceId);
        const tgt = shown.find((v) => v.task.id === targetId);
        if (src && tgt) {
          const sb = bandIndex(bandOf(src));
          const tb = bandIndex(bandOf(tgt));
          if (sb !== tb) {
            const own = shown.filter(
              (v) => v.task.id !== sourceId && bandIndex(bandOf(v)) === sb && listGroupOf(v) === listGroupOf(src),
            );
            const edge = tb < sb ? own[0] : own[own.length - 1];
            if (!edge) return;
            dropId = edge.task.id;
          }
        }
      }
      const order = (destination.kind === "smart" && destination.id === "review" ? visibleTasks : unbandedTasks).map(
        (v) => v.task.id,
      );
      const reordered = moveIdToTarget(order, sourceId, dropId);
      if (!reordered) return;
      await reorderWithUndo(reordered, field, sourceId, refile);
    },
    [
      bandOf,
      bandsApply,
      canReorderRows,
      destination,
      draggedTaskId,
      listGroupOf,
      reorderWithUndo,
      syncState.snapshot.tasks,
      unbandedTasks,
      visibleTasks,
    ],
  );

  // A project heading dropped on another heading: reorder the project's headings. Its tasks
  // follow, because they point at the heading. Headings keep their manual order in a sorted
  // project too (docs/LIST_SORT_SPEC.md §6), so this does not check canReorderRows.
  const handleDropOnHeading = useCallback(
    async (targetId: string) => {
      const sourceId = draggedHeadingId;
      setDraggedHeadingId(null);
      setDropTargetHeadingId(null);
      if (!sourceId) return;
      const reordered = moveIdToTarget(
        projectHeadings.map((h) => h.id),
        sourceId,
        targetId,
      );
      if (!reordered) return;
      await reorderWithUndo(reordered, "position", sourceId);
    },
    [draggedHeadingId, projectHeadings, reorderWithUndo],
  );

  // A task dropped on a section header files it into that section, at the top of its tasks
  // (Apple handleHeadingDrop). A sorted project shows the sort, so the drop files only and
  // writes no position (docs/DRAG_AND_DROP.md §1). One undo entry puts heading and position back.
  const handleTaskDropOnHeading = useCallback(
    async (headingId: string) => {
      const sourceId = draggedTaskId;
      setDraggedTaskId(null);
      setDropTargetHeadingId(null);
      if (!sourceId) return;
      const task = syncState.snapshot.tasks.find((t) => t.id === sourceId);
      const heading = projectHeadings.find((h) => h.id === headingId);
      if (!task || !heading || task.kind === "heading") return;
      const prev = { heading: task.heading ?? null, position: task.position ?? null };
      const next: { heading: string; position?: number } = { heading: headingId };
      if (currentListSort === "manual") {
        const first = visibleTasks.find((v) => v.task.heading === headingId && v.task.id !== sourceId);
        next.position = positionAbove(first?.task.position);
      }
      // projectHeadings holds only this project's headings, and the dragged row is on this
      // project page, so the task stays in its project: only heading and position change.
      await engine.updateTaskFields(task, next);
      undoStack.record({
        label: registryText("Moved “{title}” to {destination}", prefs.language, { title: task.title, destination: heading.title }),
        undo: () => engine.updateTaskFields(task, prev),
        redo: () => engine.updateTaskFields(task, next),
      });
    },
    [prefs.language, currentListSort, draggedTaskId, engine, projectHeadings, syncState.snapshot.tasks, undoStack, visibleTasks],
  );

  const handleDropOnSidebarSmart = useCallback(
    async (destId: SmartDestination) => {
      const sourceId = draggedTaskId;
      setDraggedTaskId(null);
      setDropTargetSidebar(null);
      if (!sourceId) return;
      const task = syncState.snapshot.tasks.find((t) => t.id === sourceId);
      if (!task) return;
      const reg = destinationInfo(destId);
      if (!reg) return;
      switch (reg.dropBehavior) {
        case "setToday":
          await requestBulkToggleToday([task], true);
          showToast(registryText("Moved “{title}” to {destination}", prefs.language, { title: task.title, destination: registryText("Today", prefs.language) }));
          break;
        case "scheduleTomorrow":
          await setTaskDay("when", [task.id], addDays(todayYMD, 1));
          showToast(registryText("Scheduled “{title}” for tomorrow", prefs.language, { title: task.title }));
          break;
        case "clearDates":
          noteInboxGesture([task.id]);
          await engine.clearTaskWhen(task);
          showToast(registryText("Moved “{title}” to {destination}", prefs.language, { title: task.title, destination: registryText("Anytime", prefs.language) }));
          break;
        case "complete":
          await toggleDone(task);
          break;
        case "delete":
          noteInboxGesture([task.id]);
          await engine.deleteTask(task);
          break;
      }
    },
    [prefs.language, draggedTaskId, engine, noteInboxGesture, requestBulkToggleToday, setTaskDay, showToast, syncState.snapshot.tasks, todayYMD, toggleDone],
  );

  // ---- Filing picks and Move (docs/TASK_ROW_MENU_SPEC.md) ----

  const evaluatedById = useMemo(
    () => new Map(evaluatedTasks.map((item) => [item.task.id, item])),
    [evaluatedTasks],
  );
  /** The filing pick for an Inbox row on Today. The row draws no pill (#1672); the row menu offers it. */
  const filingPillOf = useCallback(
    (item: EvaluatedTask): FilingSuggestion | null => {
      const onToday = destination.kind === "smart" && destination.id === "today";
      if (!filingModel || !showsFilingPill(item.task, item.membership, onToday)) return null;
      return filingPick(filingModel, item.task);
    },
    [destination, filingModel],
  );
  /** The row menu's pick: the pill's, or on an area page the best project of that area. */
  const filingMenuPickOf = useCallback(
    (item: EvaluatedTask): FilingSuggestion | null => {
      const pill = filingPillOf(item);
      if (pill || !filingModel || destination.kind !== "area") return pill;
      return areaProjectPick(filingModel, item.task, destination.id, activeProjects);
    },
    [activeProjects, destination, filingModel, filingPillOf],
  );

  /**
   * Move tasks to a list, as one undo entry with the "Moved to" snackbar. Filing
   * a task somewhere other than its pick tells the model "not this list"
   * (Apple `recordImplicitRejectionIfMismatch`).
   */
  const moveTasksWithUndo = useCallback(
    async (tasks: TaskRow[], target: { area: string | null; project: string | null }, label: string) => {
      const live = findTasks(tasks.map((t) => t.id));
      if (live.length === 0) return;
      let memory = filingRejections;
      for (const t of live) {
        const item = evaluatedById.get(t.id);
        const pick = item ? filingMenuPickOf(item) : null;
        const chosen = target.project ? { kind: "project", id: target.project } : target.area ? { kind: "area", id: target.area } : null;
        if (pick && chosen && (pick.kind !== chosen.kind || pick.id !== chosen.id)) {
          memory = withFilingRejection(memory, t.title, pick);
        }
      }
      if (memory !== filingRejections) {
        setFilingRejections(memory);
        try {
          window.localStorage.setItem(FILING_REJECTIONS_KEY, JSON.stringify(memory));
        } catch {
          // Storage blocked: the memory lasts for this session.
        }
      }
      const before = live.map((t) => ({
        id: t.id,
        fields: {
          area: t.area ?? null,
          project: t.project ?? null,
          heading: t.heading ?? null,
          acknowledgedAt: t.acknowledgedAt ?? null,
          ...dateFields(t),
        },
      }));
      noteInboxGesture(live.map((t) => t.id));
      for (const t of live) await engine.moveTask(t, target);
      if (selectedIds.size > 1) setSelectedIds(new Set());
      undoStack.record(
        {
          label: registryText(
            live.length === 1
              ? SURFACES_CATALOG.toasts.templates.movedBulk.format.one
              : SURFACES_CATALOG.toasts.templates.movedBulk.format.other,
            prefs.language,
            { destination: label, count: live.length },
          ),
          undo: async () => {
            for (const b of before) {
              const [cur] = findTasks([b.id]);
              if (cur) await engine.updateTaskFields(cur, b.fields);
            }
          },
          redo: async () => {
            for (const cur of findTasks(before.map((b) => b.id))) await engine.moveTask(cur, target);
          },
        },
        true,
      );
    },
    [engine, evaluatedById, filingMenuPickOf, filingRejections, findTasks, noteInboxGesture, prefs.language, selectedIds.size, undoStack],
  );

  /** Move tasks under a heading of the current project (or out of every heading when null), with Undo and toast. */
  const moveTasksToSectionWithUndo = useCallback(
    async (tasks: TaskRow[], heading: string | null, label: string) => {
      const live = findTasks(tasks.map((t) => t.id)).filter(
        (t) => t.kind !== "heading" && (t.heading ?? null) !== heading,
      );
      if (live.length === 0) {
        if (selectedIds.size > 1) setSelectedIds(new Set());
        return;
      }
      const before = live.map((t) => ({ id: t.id, heading: t.heading ?? null }));
      for (const t of live) await engine.updateTaskFields(t, { heading });
      if (selectedIds.size > 1) setSelectedIds(new Set());
      undoStack.record(
        {
          label: registryText(
            live.length === 1
              ? SURFACES_CATALOG.toasts.templates.movedBulk.format.one
              : SURFACES_CATALOG.toasts.templates.movedBulk.format.other,
            prefs.language,
            { destination: label, count: live.length },
          ),
          undo: async () => {
            for (const b of before) {
              const [cur] = findTasks([b.id]);
              if (cur) await engine.updateTaskFields(cur, { heading: b.heading });
            }
          },
          redo: async () => {
            for (const cur of findTasks(before.map((b) => b.id))) {
              await engine.updateTaskFields(cur, { heading });
            }
          },
        },
        true,
      );
    },
    [engine, findTasks, prefs.language, selectedIds.size, undoStack],
  );

  const applyFilingPick = useCallback(
    (task: TaskRow, pick: FilingSuggestion) =>
      moveTasksWithUndo(
        [task],
        pick.kind === "project" ? { area: null, project: pick.id } : { area: pick.id, project: null },
        pick.title,
      ),
    [moveTasksWithUndo],
  );

  /** The Move… picker (registry `task.move`) for the tasks in `movingTaskIds`. */
  const [movingTaskIds, setMovingTaskIds] = useState<string[] | null>(null);

  const handleDropOnSidebarPlace = useCallback(
    async (target: { area: string | null; project: string | null; label: string }) => {
      const sourceId = draggedTaskId;
      setDraggedTaskId(null);
      setDropTargetSidebar(null);
      if (!sourceId) return;
      const task = syncState.snapshot.tasks.find((t) => t.id === sourceId);
      if (!task) return;
      noteInboxGesture([task.id]);
      await engine.moveTask(task, { area: target.area, project: target.project });
      showToast(registryText("Moved to {destination}", prefs.language, { destination: target.label }));
    },
    [prefs.language, draggedTaskId, engine, noteInboxGesture, showToast, syncState.snapshot.tasks],
  );

  // New task from the open list, routed by registry newTaskTarget (iOS triggerInlineNewTask):
  // "here" and "tomorrow" focus this list's add field (Upcoming's add field schedules tomorrow);
  // "today" opens Today and focuses the add field there once Today has rendered.
  const newTaskTarget = newTaskTargetOf(destination);
  const [pendingTodayNewTask, setPendingTodayNewTask] = useState(false);
  const startNewTask = useCallback(() => {
    if (newTaskTarget === "today" && !(destination.kind === "smart" && destination.id === "today")) {
      setPendingTodayNewTask(true);
      navigateTo({ kind: "smart", id: "today" });
      return;
    }
    composerRef.current?.focus();
  }, [destination, navigateTo, newTaskTarget]);
  useEffect(() => {
    if (!pendingTodayNewTask) return;
    if (!(destination.kind === "smart" && destination.id === "today")) return;
    setPendingTodayNewTask(false);
    const frame = requestAnimationFrame(() => composerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [destination, pendingTodayNewTask]);

  // The Magic Plus long-press (and right-click) menu, with the rows Apple and
  // Android show: a section on a project, a project in an area, containers elsewhere.
  const openMagicMenu = (button: HTMLElement) => {
    const item = (id: keyof typeof ACTIONS_CATALOG.actions, onSelect: () => void): ContextMenuEntry => ({
      kind: "item",
      icon: ACTIONS_CATALOG.actions[id].icon,
      label: registryText(ACTIONS_CATALOG.actions[id].title, lang),
      onSelect: () => {
        // The new project and area forms sit in the sidebar, so the phone drawer stays.
        if (id !== "sidebar.newProject" && id !== "sidebar.newArea") setMobileMenuOpen(false);
        onSelect();
      },
    });
    const startContainer = (kind: "project" | "area", areaId: string | null) => () => {
      setCreatingAreaId(areaId);
      setCreatingInsertIndex(null);
      setNewContainerTitle("");
      setCreatingKind(kind);
    };
    const items =
      destination.kind === "project"
        ? [
            item("app.newTask", startNewTask),
            item("section.new", () => {
              setNewContainerTitle("");
              setCreatingKind("heading");
            }),
          ]
        : destination.kind === "area"
          ? [item("app.newTask", startNewTask), item("area.newProject", () => startNewProjectInArea(destination.id))]
          : [
              item("sidebar.newProject", startContainer("project", null)),
              item("sidebar.newArea", startContainer("area", null)),
              item("sidebar.joinShared", () => {
                setPendingJoinToken(null);
                setJoinShareOpen(true);
              }),
            ];
    const rect = button.getBoundingClientRect();
    setContextMenu({ x: Math.max(8, rect.left), y: rect.top - items.length * 32 - 16, items });
  };

  // Full registry keyboard shortcuts (registry/actions.json + registry/destinations.json).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!appOpen) return;
      const primary = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      // app.goBack / app.goForward (#849): Ctrl-[ / Ctrl-] off the Mac. On a
      // Mac the browser already maps Cmd-[ / Cmd-] (src/lib/historyKeys.ts).
      const historyStep = historyStepForKey(e, { isMac: isMacPlatform(), typing: Boolean(typing) });
      if (historyStep) {
        e.preventDefault();
        if (historyStep === "back") window.history.back();
        else window.history.forward();
        return;
      }

      // Global shortcuts even when browsing or typing
      if (
        (primary && !e.shiftKey && !e.altKey && key === "k") ||
        (primary && e.shiftKey && key === "f")
      ) {
        e.preventDefault();
        setQuickFindOpen((v) => !v);
        return;
      }
      // app.betaFeedback (SUPPORT_SPEC §11.2): ⌥⌘F / Alt+Ctrl+F, testers only.
      // e.code, because Option changes e.key on a Mac.
      if (betaTester && primary && e.altKey && !e.shiftKey && e.code === "KeyF") {
        e.preventDefault();
        setSupportMode((m) => (m === "beta" ? null : "beta"));
        return;
      }
      if (primary && key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }
      if (primary && e.shiftKey && (key === "/" || key === "?")) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.ctrlKey && e.metaKey && key === "s") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (primary && !e.altKey && !e.shiftKey && key === "i") {
        e.preventDefault();
        setQuickAddInitial({
          today: destination.kind === "smart" && destination.id === "today",
          area: destination.kind === "area" ? destination.id : null,
          project: destination.kind === "project" ? destination.id : null,
        });
        setQuickAddOpen(true);
        return;
      }
      if (primary && !e.altKey && !e.shiftKey && (key === "=" || key === "+")) {
        e.preventDefault();
        handleChangePref("textSizeStep", Math.min(2, prefs.textSizeStep + 1));
        return;
      }
      if (primary && !e.altKey && !e.shiftKey && key === "-") {
        e.preventDefault();
        handleChangePref("textSizeStep", Math.max(-2, prefs.textSizeStep - 1));
        return;
      }
      if (primary && !e.altKey && !e.shiftKey && key === "0") {
        e.preventDefault();
        handleChangePref("textSizeStep", 0);
        return;
      }

      // Alt+1..9 sidebar smart list navigation
      if (e.altKey && !primary && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const dest = sidebarDestinations.all[idx];
        if (dest) {
          e.preventDefault();
          navigateTo({ kind: "smart", id: dest.id });
        }
        return;
      }

      const anyModalOpen =
        quickFindOpen ||
        quickAddOpen ||
        settingsOpen ||
        shortcutsOpen ||
        supportOpen ||
        sweepTasks !== null ||
        movingTaskIds !== null ||
        firstRunOpen ||
        doFullHere ||
        doPanel !== null;
      if (anyModalOpen) return;

      // task.toggleInfo (⌥⌘I / Ctrl+Alt+I): toggles the task page pane/drawer
      // open for the selected task, or hides it when open — even while focus is
      // inside the pane's fields. e.code handles Option remapping on Mac.
      if (primary && e.altKey && !e.shiftKey && (key === "i" || e.code === "KeyI")) {
        e.preventDefault();
        toggleTaskInfo();
        return;
      }

      if (primary && !e.altKey && key === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) void undoStack.redo();
        else void undoStack.undo();
        return;
      }

      if (typing) return;

      if (primary && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        startNewTask();
        return;
      }
      if (!primary && !e.altKey && key === "n") {
        e.preventDefault();
        startNewTask();
        return;
      }
      if (!primary && !e.altKey && e.key === "/") {
        e.preventDefault();
        setQuickFindOpen(true);
        return;
      }
      if (!primary && !e.altKey && e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (primary && !e.shiftKey && !e.altKey && key === "a" && selectableTasks.length > 0) {
        e.preventDefault();
        setSelectedIds(new Set(selectableTasks.map((v) => v.task.id)));
        return;
      }

      // Row-level shortcuts from registry/actions.json when task(s) are selected
      if (activeSelectedTasks.length > 0) {
        const single = activeSelectedTasks[0];
        if (primary && !e.shiftKey && !e.altKey && e.key === "Enter") {
          e.preventDefault();
          if (expandedTaskId !== null) {
            collapseInlineTask();
            return;
          }
          if (Date.now() - lastEditorCloseAtRef.current < 550) return;
          if (activeSelectedTasks.length === 1) void toggleDone(single);
          else void completeMany(activeSelectedTasks);
          return;
        }
        if (primary && e.altKey && !e.shiftKey && e.key === "Enter") {
          e.preventDefault();
          if (expandedTaskId !== null) collapseInlineTask();
          noteInboxGesture(activeSelectedTasks.map((t) => t.id));
          void engine.bulkUpdateTasks(activeSelectedTasks, {
            status: "cancelled",
            completedAt: localWallClockTimestamp(),
            dropReason: "user",
          });
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "j") {
          // task.do: ⌘J on a Mac, Ctrl+J elsewhere (the registry's primary modifier).
          e.preventDefault();
          if (activeSelectedTasks.length === 1 && single.status === "open") void beginDo(single);
          return;
        }
        // task.tags (⇧⌘T) and its web alternate ⌥⌘T / Ctrl+Alt+T, because the
        // browser keeps ⇧⌘T. task.reminder: ⌥⌘R / Ctrl+Alt+R. e.code, because
        // Option changes e.key on a Mac. Both open the focused open task with
        // that field open, as the row menu does (#654). The web has no Tags
        // picker for a multi-selection, so several selected rows act on the
        // focused one.
        const tagsKey = primary && e.code === "KeyT" && (e.shiftKey !== e.altKey);
        const reminderKey = primary && e.altKey && !e.shiftKey && e.code === "KeyR";
        if (tagsKey || reminderKey) {
          const focused = activeSelectedTasks.find((t) => t.id === selectedTaskId) ?? single;
          if (focused.status === "open") {
            e.preventDefault();
            setInlineReveal({ taskId: focused.id, reveal: tagsKey ? "tags" : "reminder" });
            openTask(focused);
          }
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "t") {
          e.preventDefault();
          if (activeSelectedTasks.length === 1) void requestToggleToday(single);
          else {
            const anyNotToday = activeSelectedTasks.some((t) => !t.today);
            void requestBulkToggleToday(activeSelectedTasks, anyNotToday);
          }
          return;
        }
        if (primary && e.altKey && key === "s") {
          e.preventDefault();
          if (activeSelectedTasks.length === 1) void engine.toggleTaskStar(single);
          else void engine.bulkUpdateTasks(activeSelectedTasks, { starred: !single.starred });
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "s") {
          e.preventDefault();
          openDatePicker("when", activeSelectedTasks.map((t) => t.id));
          return;
        }
        if (primary && e.shiftKey && !e.altKey && e.code === "KeyM") {
          // task.move: the Move… picker. Bare ⌘M stays the browser's.
          e.preventDefault();
          setMovingTaskIds(activeSelectedTasks.map((t) => t.id));
          return;
        }
        if (primary && e.altKey && !e.shiftKey && e.code === "KeyM") {
          // task.moveSuggested: file a selected Inbox row into its pill's pick.
          const item = activeSelectedTasks.length === 1 ? evaluatedById.get(single.id) : undefined;
          const pick = item ? filingPillOf(item) : null;
          if (pick) {
            e.preventDefault();
            void applyFilingPick(single, pick);
          }
          return;
        }
        if (primary && e.shiftKey && !e.altKey && key === "d") {
          e.preventDefault();
          openDatePicker("deadline", activeSelectedTasks.map((t) => t.id));
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "d") {
          e.preventDefault();
          void Promise.all(activeSelectedTasks.map((t) => engine.duplicateTask(t)));
          showToast(registryText("Duplicated {count} tasks", prefs.language, { count: activeSelectedTasks.length }));
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "c") {
          e.preventDefault();
          void handleCopyTasks(activeSelectedTasks);
          return;
        }
        if (primary && e.shiftKey && !e.altKey && e.code === "KeyC") {
          // task.addChecklistItem: open the one selected open task's editor
          // with the checklist's add field focused (#1481).
          if (activeSelectedTasks.length === 1 && single.status === "open") {
            e.preventDefault();
            setInlineReveal({ taskId: single.id, reveal: "checklist" });
            openTask(single);
          }
          return;
        }
        if (primary && !e.shiftKey && !e.altKey && key === "r") {
          e.preventDefault();
          openTask(single);
          return;
        }
        if (primary && e.shiftKey && e.key === ".") {
          e.preventDefault();
          noteInboxGesture(activeSelectedTasks.map((t) => t.id));
          void Promise.all(activeSelectedTasks.map((t) => engine.clearTaskWhen(t)));
          return;
        }
        if (primary && (e.key === "Backspace" || e.key === "Delete")) {
          e.preventDefault();
          noteInboxGesture(activeSelectedTasks.map((t) => t.id));
          void engine.bulkDeleteTasks(activeSelectedTasks);
          if (taskPageId && activeSelectedTasks.some((t) => t.id === taskPageId)) {
            setTaskPageId(null);
          }
          setSelectedIds(new Set());
          setSelectedTaskId(null);
          setExpandedTaskId(null);
          return;
        }
      }

      // Up/Down walk the rows in screen order: an area page's project card
      // rows first (#864), then the task rows.
      const rowOrder = [
        ...areaNavRowIds.map((id) => `nav:${id}`),
        ...selectableTasks.map((t) => `task:${t.task.id}`),
      ];
      const selectRow = (row: string | undefined) => {
        if (!row) return;
        if (row.startsWith("nav:")) {
          setSelectedNavRowId(row.slice(4));
          setSelectedTaskId(null);
          setSelectedIds(new Set());
        } else {
          const id = row.slice(5);
          setSelectedNavRowId(null);
          setSelectedTaskId(id);
          setSelectedIds(new Set([id]));
        }
      };
      const currentRow = selectedNavRowId
        ? `nav:${selectedNavRowId}`
        : selectedTaskId
          ? `task:${selectedTaskId}`
          : null;
      const rowIdx = currentRow ? rowOrder.indexOf(currentRow) : -1;

      const isReviewDest = destination.kind === "smart" && destination.id === "review";
      if ((e.key === "ArrowDown" || (isReviewDest && !primary && !e.altKey && !e.shiftKey && key === "j")) && rowOrder.length > 0) {
        e.preventDefault();
        selectRow(rowOrder[Math.min(rowOrder.length - 1, rowIdx + 1)]);
      } else if ((e.key === "ArrowUp" || (isReviewDest && !primary && !e.altKey && !e.shiftKey && key === "k")) && rowOrder.length > 0) {
        e.preventDefault();
        selectRow(rowOrder[rowIdx <= 0 ? 0 : rowIdx - 1]);
      } else if (isReviewDest && !primary && !e.altKey && !e.shiftKey && activeSelectedTasks.length === 1) {
        const focused = activeSelectedTasks[0];
        const evaluated = evaluatedTasks.find((i) => i.task.id === focused.id);
        const rGroup = evaluated ? reviewGroupOf(focused, evaluated.convoState, shareForTask(focused)) : null;
        if (key === "a" && rGroup === "finished") {
          e.preventDefault();
          void acceptReview(focused);
          return;
        }
        if (key === "s" && rGroup === "finished") {
          e.preventDefault();
          setSendBackTaskId(focused.id);
          openTask(focused, "page");
          return;
        }
        if (key === "g" && rGroup === "waiting") {
          e.preventDefault();
          void gotItBack([focused]);
          return;
        }
        if (key === "r" && rGroup === "stopped") {
          e.preventDefault();
          void engine.resumeAgentOnTask(focused.id);
          return;
        }
        if (/^[1-4]$/.test(key) && rGroup === "questions") {
          const turns = turnsByTask.get(focused.id) ?? [];
          const provider = [...turns].filter((t) => t.role === "provider").sort((a, b) => b.seq - a.seq)[0];
          const qs = provider?.questions ?? (
            provider?.question && provider.options?.length
              ? [{ header: null, question: provider.question, multiSelect: false, options: provider.options.map((label) => ({ label })) }]
              : []
          );
          const idx = Number(key) - 1;
          if (provider && qs.length === 1 && !qs[0].multiSelect && qs[0].options[idx]) {
            e.preventDefault();
            const label = qs[0].options[idx].label;
            void engine.appendUserTurn(focused.id, {
              step: "decide",
              chosen: label,
              answers: [{ chosen: [label] }],
              inReplyTo: provider.seq,
            });
            return;
          }
        }
      } else if (!primary && !e.altKey && !e.shiftKey && e.key === "Enter" && selectedNavRowId) {
        e.preventDefault();
        activateAreaNavRow(selectedNavRowId);
      } else if (!primary && !e.altKey && !e.shiftKey && e.key === "Enter" && selectedTaskId) {
        e.preventDefault();
        const selected = selectableTasks.find((v) => v.task.id === selectedTaskId);
        // Review opens the task page for every group but Faded (docs/REVIEW_SPEC.md §2).
        if (
          selected &&
          destination.kind === "smart" &&
          destination.id === "review" &&
          reviewGroupOf(selected.task, selected.convoState, shareForTask(selected.task)) !== "faded"
        ) {
          openTask(selected.task, "page");
        } else if (selected) toggleExpanded(selected.task);
      } else if (e.key === "Escape") {
        collapseInlineTask();
        setSelectedTaskId(null);
        setSelectedNavRowId(null);
        setSelectedIds(new Set());
        setTaskPageId(null);
        setContextMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [prefs.language, 
    activeSelectedTasks,
    beginDo,
    doFullHere,
    doPanel,
    betaTester,
    bootPhase,
    collapseInlineTask,
    completeMany,
    destination,
    engine,
    expandedTaskId,
    firstRunOpen,
    handleChangePref,
    handleCopyTasks,
    navigateTo,
    openTask,
    openDatePicker,
    prefs.textSizeStep,
    quickAddOpen,
    quickFindOpen,
    selectedTaskId,
    settingsOpen,
    shortcutsOpen,
    showToast,
    sidebarDestinations.all,
    startNewTask,
    sweepTasks,
    taskPageId,
    toggleDone,
    toggleExpanded,
    toggleTaskInfo,
    undoStack,
    selectableTasks,
    areaNavRowIds,
    selectedNavRowId,
    activateAreaNavRow,
    shareForTask,
    evaluatedById,
    filingPillOf,
    applyFilingPick,
    movingTaskIds,
  ]);

  const lang = prefs.language;

  // The Weekly Reflection (docs/USER_STATS_SPEC.md §6): the sweep sheet and the
  // Logbook show it. Null hides it (only when the stats fail to read).
  const statDays = syncState.snapshot.statDays;
  const reflection = useMemo<WeeklyReflection | null>(() => {
    try {
      return weeklyReflection(statDays, todayYMD, lang);
    } catch {
      return null;
    }
  }, [lang, statDays, todayYMD]);

  // ---- Task leave motion (docs/TASK_LEAVE_MOTION_SPEC.md) ----

  // The destination chip (§4.1): the destination's registry icon, or the project
  // or area glyph as the sidebar draws it, and the words a screen reader hears.
  const leaveChipOf = useCallback(
    (entry: LeaveEntry): (RowLeaveChip & { announce: string }) | null => {
      const d = entry.destination;
      if (!entry.marked || !d) return null;
      const listTitle = (id: string) => registryText(destinationInfo(id)?.title ?? id, lang);
      const icon = (token: string, style?: React.CSSProperties) => (
        <RegistryIcon token={token} className="h-3.5 w-3.5" style={style} aria-hidden />
      );
      const movedTo = (label: string) => registryText("Moved to {destination}", lang, { destination: label });
      switch (d.kind) {
        case "today": {
          const label = listTitle("today");
          const tint = isColorfulAccent ? "var(--today-gold)" : "var(--accent)";
          return { icon: icon(destinationInfo("today")?.icon ?? "list.today", { color: tint }), label, travel: "back", announce: movedTo(label) };
        }
        case "anytime": {
          const label = listTitle("anytime");
          return { icon: icon(destinationInfo("anytime")?.icon ?? "list.anytime"), label, travel: "forward", announce: movedTo(label) };
        }
        case "day": {
          const label = formatUpcomingDayLabel(d.date, todayYMD, lang);
          return {
            icon: icon(destinationInfo("upcoming")?.icon ?? "list.upcoming"),
            label,
            travel: "forward",
            announce: registryText("Moved to {date} (When)", lang, { date: label }),
          };
        }
        case "place": {
          const project = d.projectId ? projectById.get(d.projectId) : undefined;
          if (project) {
            return {
              icon: placeGlyph("project", project.id, 12),
              label: project.title,
              travel: "none",
              announce: movedTo(project.title),
            };
          }
          const area = d.areaId ? areaById.get(d.areaId) : undefined;
          if (area) {
            return {
              icon: placeGlyph("area", area.id, 12),
              label: area.title,
              travel: "none",
              announce: movedTo(area.title),
            };
          }
          const label = listTitle("inbox");
          return { icon: icon(destinationInfo("inbox")?.icon ?? "list.inbox"), label, travel: "none", announce: movedTo(label) };
        }
      }
    },
    [areaById, isColorfulAccent, lang, placeGlyph, projectById, todayYMD],
  );

  const rowLeaveOf = useCallback(
    (id: string): RowLeave | null => {
      const entry = leaveSnap.entries.get(id);
      if (!entry) return null;
      const chip = leaveChipOf(entry);
      return {
        exit: leaveExitOf(entry.cause),
        phase: entry.phase,
        chip: chip ? { icon: chip.icon, label: chip.label, travel: chip.travel } : null,
      };
    },
    [leaveChipOf, leaveSnap],
  );

  // The leave rule reads who has the task: a deadline holds only your own tasks on Today (§3).
  const leaveRowOf = useCallback(
    (task: TaskRow): TaskRow =>
      task.assignedTo ? { ...task, assignedToOther: isAssignedToOther(task, shareForTask(task)) } : task,
    [shareForTask],
  );
  // An undo, or another device, that puts a leaving task back cancels its leave (§5.2).
  const taskByIdForLeave = useMemo(
    () => new Map(syncState.snapshot.tasks.map((t) => [t.id, leaveRowOf(t)])),
    [leaveRowOf, syncState.snapshot.tasks],
  );
  useEffect(() => {
    leave.reconcile((id) => taskByIdForLeave.get(id) ?? null, todayYMD);
  }, [leave, taskByIdForLeave, todayYMD]);

  // The rows the list drew last, to diff against the next render (§6). A row
  // that vanished takes its cause's leave; the controller pins it again before
  // the browser paints, so it never blinks out. Local gestures and remote
  // changes go through the same diff; a gesture tag (noteGesture) only tells
  // them apart and carries the size of the change. The key resets the diff
  // when the list, its filter or the day changes: that is not a leave.
  const leaveBaselineRef = useRef<{
    key: string;
    rows: Map<string, { task: TaskRow; pinned: boolean; proposal: boolean }>;
  } | null>(null);
  const leaveListKey = [
    bootPhase,
    destination.kind,
    destination.id,
    logbookTab,
    tagFilterId ?? "",
    assigneeFilter ?? "",
    // A new day moves rows between lists by itself: not a leave.
    todayYMD,
  ].join("|");
  const leaveContextRef = useRef({ origin: syncState.snapshotOrigin, chipOf: leaveChipOf, reviewGroupForSettle });
  leaveContextRef.current = { origin: syncState.snapshotOrigin, chipOf: leaveChipOf, reviewGroupForSettle };
  // The list key that has drawn once. A notice above the list that mounts on that list after its first
  // frame arrives with motion (Arrival); one there at the first frame, or on a list switch, is structure.
  const [arrivalsLiveKey, setArrivalsLiveKey] = useState<string | null>(null);
  const arrivalsLive = appOpen && arrivalsLiveKey === leaveListKey;
  useEffect(() => {
    if (!appOpen) return;
    const frame = requestAnimationFrame(() => setArrivalsLiveKey(leaveListKey));
    return () => cancelAnimationFrame(frame);
  }, [appOpen, leaveListKey]);
  // The snapshot the arrival check saw last: a row arrives only with a new snapshot from a sync, never
  // when a local toggle (a band, Show completed) draws more rows of the same data.
  const arrivalSeenSnapshotRef = useRef(syncState.snapshot);
  const snapshotForArrival = syncState.snapshot;
  useLayoutEffect(() => {
    const rows = new Map<string, { task: TaskRow; pinned: boolean; proposal: boolean }>();
    for (const item of onScreenTasks) {
      rows.set(item.task.id, {
        task: item.task,
        pinned: settleSnap.entries.has(item.task.id) || leaveSnap.entries.has(item.task.id),
        // A dashed row that is dropped or deleted dissolves (cause `dismissed`).
        proposal: isProposalBox(item.task, item.membership),
      });
    }
    const prev = leaveBaselineRef.current;
    leaveBaselineRef.current = { key: leaveListKey, rows };
    const newSnapshot = arrivalSeenSnapshotRef.current !== snapshotForArrival;
    arrivalSeenSnapshotRef.current = snapshotForArrival;
    // §5.3: a change that lands while the page is hidden does not replay on return.
    if (!prev || prev.key !== leaveListKey || !appOpen) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    // A row a sync brings onto the open list opens its space and fades in (lib/arrival.ts), so the rows
    // below slide down and never jump. The list's first draw and local writes are not arrivals.
    if (newSnapshot && leaveContextRef.current.origin === "sync") {
      for (const id of rows.keys()) {
        if (prev.rows.has(id) || leave.isGestured(id)) continue;
        const row = document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(id)}"]`)?.closest<HTMLElement>(".septena-settle-row");
        if (row && row.getBoundingClientRect().top < window.innerHeight) playArrival(row);
      }
    }

    const vanished: { id: string; before: TaskRow; proposal: boolean }[] = [];
    for (const [id, row] of prev.rows) {
      // A pinned row that is gone has finished its settle or its exit.
      if (rows.has(id) || row.pinned) continue;
      vanished.push({ id, before: leaveRowOf(row.task), proposal: row.proposal });
    }
    if (vanished.length === 0) return;

    const ctx = leaveContextRef.current;
    const ids = vanished.map((v) => v.id);
    const batch = leave.batchSize(ids);
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const starts: LeaveStart[] = [];
    for (const { id, before, proposal } of vanished) {
      const after = taskByIdForLeave.get(id) ?? null;
      const result = leaveCause(leaveTaskOf(before, proposal), after ? leaveTaskOf(after) : null, todayYMD);
      const remote = ctx.origin === "sync" && !leave.isGestured(id);
      // Done and cancelled replay the completion stamp and settle (§6), silently.
      // Over the batch cap they take their fade at once with the rest.
      if ((result.cause === "done" || result.cause === "cancelled") && leave.marksBatch(batch)) {
        settle.start(id, { reviewGroup: ctx.reviewGroupForSettle(before), replay: true });
        continue;
      }
      starts.push({ id, before, cause: result.cause, destination: result.destination, remote });
    }
    leave.start(starts, { batch, reducedMotion });

    // §4.1: the live region says where a remote row went, with the chip's words.
    // A local gesture already has its toast.
    const words: string[] = [];
    for (const item of starts) {
      if (!item.remote) continue;
      const entry = leave.getSnapshot().entries.get(item.id);
      const chip = entry ? ctx.chipOf(entry) : null;
      if (chip) words.push(chip.announce);
    }
    if (words.length > 0) setLeaveAnnouncement(words.join(". "));
  }, [bootPhase, leave, leaveListKey, leaveRowOf, leaveSnap, onScreenTasks, settle, settleSnap, snapshotForArrival, taskByIdForLeave, todayYMD]);

  // Remote moments (docs/HAPTICS_SPEC.md §3.1, lib/remoteMoments.ts): after a
  // sync, an agent reply pops the row's corner dot and a hand-back slides the
  // row into Finished work on Review. Same baseline rules as the leave diff:
  // never on a list's first read, never for a local write, never while the
  // page is hidden. The web has no haptics; only the motion plays.
  const momentBaselineRef = useRef<{ key: string; rows: Map<string, MomentRow> } | null>(null);
  const [remoteMoments, setRemoteMoments] = useState<{ dots: ReadonlySet<string>; handBacks: ReadonlySet<string> }>(
    () => ({ dots: new Set(), handBacks: new Set() }),
  );
  const onReviewList = destination.kind === "smart" && destination.id === "review";
  useLayoutEffect(() => {
    const rows = new Map<string, MomentRow>();
    for (const item of onScreenTasks) {
      const { task } = item;
      const isProposal = item.membership.inTriageBand && task.source === "mcp";
      rows.set(task.id, {
        id: task.id,
        providerSeq: latestProviderSeq(turnsByTask.get(task.id) ?? []),
        dot: task.status === "open" && !isProposal && item.convoProjection?.badge != null,
        finished: onReviewList && reviewGroupOf(task, item.convoState, shareForTask(task)) === "finished",
      });
    }
    const prev = momentBaselineRef.current;
    momentBaselineRef.current = { key: leaveListKey, rows };
    if (!prev || prev.key !== leaveListKey || !appOpen) return;
    if (syncState.snapshotOrigin !== "sync") return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const dots = agentRepliedIds(prev.rows, rows.values());
    const handBacks = onReviewList ? handedBackIds(prev.rows, rows.values()) : [];
    if (dots.length === 0 && handBacks.length === 0) return;
    setRemoteMoments({ dots: new Set(dots), handBacks: new Set(handBacks) });
  }, [bootPhase, leaveListKey, onReviewList, onScreenTasks, shareForTask, syncState.snapshotOrigin, turnsByTask]);
  useEffect(() => {
    if (remoteMoments.dots.size === 0 && remoteMoments.handBacks.size === 0) return;
    const timer = setTimeout(() => setRemoteMoments({ dots: new Set(), handBacks: new Set() }), remoteMomentHoldMs());
    return () => clearTimeout(timer);
  }, [remoteMoments]);
  const movingProject = movingProjectId ? (projectById.get(movingProjectId) ?? null) : null;
  const shareProject = shareProjectId ? (projectById.get(shareProjectId) ?? null) : null;
  const waitingTask = waitingTaskId
    ? (syncState.snapshot.tasks.find((t) => t.id === waitingTaskId && t.status === "open" && !t.deletedAt) ?? null)
    : null;
  const pickerTask = datePicker
    ? syncState.snapshot.tasks.find((t) => t.id === datePicker.taskIds[0])
    : undefined;

  const pageMeta = useMemo(() => {
    if (destination.kind === "smart") {
      const reg = destinationInfo(destination.id);
      const empty =
        destination.id === "logbook" && logbookTab === "deleted"
          ? destinationInfo("recentlyDeleted")?.emptyState
          : reg?.emptyState;
      return {
        title: registryText(reg?.title ?? destination.id, lang),
        name: registryText(reg?.title ?? destination.id, lang),
        subtitle: null as string | null,
        emptyTitle: empty?.title ?? GENERIC_EMPTY_STATE.title,
        emptyDetail: empty?.detail ?? GENERIC_EMPTY_STATE.detail,
      };
    }
    if (destination.kind === "area") {
      const area = areaById.get(destination.id);
      return {
        title: area ? `${area.emoji ? `${area.emoji} ` : ""}${area.title}` : registryText("Area", lang),
        // The emoji shows once, in the page title; copy that names the place uses the bare name.
        name: area?.title ?? registryText("Area", lang),
        subtitle: registryText("Area", lang),
        emptyTitle: GENERIC_EMPTY_STATE.title,
        emptyDetail: GENERIC_EMPTY_STATE.detail,
      };
    }
    const proj = projectById.get(destination.id);
    const parentArea = proj?.area ? areaById.get(proj.area) : null;
    return {
      title: proj?.title ?? registryText("Project", lang),
      name: proj?.title ?? registryText("Project", lang),
      subtitle: parentArea ? parentArea.title : registryText("Project", lang),
      emptyTitle: GENERIC_EMPTY_STATE.title,
      emptyDetail: GENERIC_EMPTY_STATE.detail,
    };
  }, [areaById, destination, lang, logbookTab, projectById]);

  // Accept or reject an agent's proposed brief update for the active area or project (ADR 0012, #1024).
  const handleAcceptNotesProposal = async () => {
    if (destination.kind === "area") {
      const area = areaById.get(destination.id);
      const proposal = area?.notesProposal;
      if (!area || !proposal) return;
      const beforeContext = showContainerNotes
        ? (containerNotesDraft.trim() ? containerNotesDraft : null)
        : (area.context ?? null);
      const merged = replacingBrief(beforeContext, proposal.body);
      const afterContext = merged.length > 0 ? merged : null;
      const areaId = area.id;
      setContainerNotesDraft(afterContext ?? "");
      await engine.updateArea(area, { context: afterContext, notesProposal: null });
      undoStack.record(
        {
          label: registryText(SURFACES_CATALOG.placeNotes.proposal.undoAccept.title, lang),
          undo: async () => {
            const live = engine.getState().snapshot.areas.find((a) => a.id === areaId);
            if (!live) return;
            await engine.updateArea(live, { context: beforeContext, notesProposal: proposal });
            if (activeDestinationRef.current.kind === "area" && activeDestinationRef.current.id === areaId) {
              setContainerNotesDraft(beforeContext ?? "");
            }
          },
          redo: async () => {
            const live = engine.getState().snapshot.areas.find((a) => a.id === areaId);
            if (!live) return;
            await engine.updateArea(live, { context: afterContext, notesProposal: null });
            if (activeDestinationRef.current.kind === "area" && activeDestinationRef.current.id === areaId) {
              setContainerNotesDraft(afterContext ?? "");
            }
          },
        },
        true,
      );
      return;
    }
    if (destination.kind === "project") {
      const proj = projectById.get(destination.id);
      const proposal = proj?.notesProposal;
      if (!proj || !proposal) return;
      const beforeNotes = showContainerNotes
        ? (containerNotesDraft.trim() ? containerNotesDraft : null)
        : (proj.notes ?? null);
      const merged = replacingBrief(beforeNotes, proposal.body);
      const afterNotes = merged.length > 0 ? merged : null;
      const projectId = proj.id;
      setContainerNotesDraft(afterNotes ?? "");
      await engine.updateProject(proj, { notes: afterNotes, notesProposal: null });
      undoStack.record(
        {
          label: registryText(SURFACES_CATALOG.placeNotes.proposal.undoAccept.title, lang),
          undo: async () => {
            const live = engine.getState().snapshot.projects.find((p) => p.id === projectId);
            if (!live) return;
            await engine.updateProject(live, { notes: beforeNotes, notesProposal: proposal });
            if (activeDestinationRef.current.kind === "project" && activeDestinationRef.current.id === projectId) {
              setContainerNotesDraft(beforeNotes ?? "");
            }
          },
          redo: async () => {
            const live = engine.getState().snapshot.projects.find((p) => p.id === projectId);
            if (!live) return;
            await engine.updateProject(live, { notes: afterNotes, notesProposal: null });
            if (activeDestinationRef.current.kind === "project" && activeDestinationRef.current.id === projectId) {
              setContainerNotesDraft(afterNotes ?? "");
            }
          },
        },
        true,
      );
    }
  };

  const handleRejectNotesProposal = async () => {
    if (destination.kind === "area") {
      const area = areaById.get(destination.id);
      const proposal = area?.notesProposal;
      if (!area || !proposal) return;
      const areaId = area.id;
      await engine.rejectAreaNotesProposal(area);
      undoStack.record(
        {
          label: registryText(SURFACES_CATALOG.placeNotes.proposal.undoReject.title, lang),
          undo: async () => {
            const live = engine.getState().snapshot.areas.find((a) => a.id === areaId);
            if (!live) return;
            await engine.updateArea(live, { notesProposal: proposal });
          },
          redo: async () => {
            const live = engine.getState().snapshot.areas.find((a) => a.id === areaId);
            if (!live) return;
            await engine.rejectAreaNotesProposal(live);
          },
        },
        true,
      );
      return;
    }
    if (destination.kind === "project") {
      const proj = projectById.get(destination.id);
      const proposal = proj?.notesProposal;
      if (!proj || !proposal) return;
      const projectId = proj.id;
      await engine.rejectProjectNotesProposal(proj);
      undoStack.record(
        {
          label: registryText(SURFACES_CATALOG.placeNotes.proposal.undoReject.title, lang),
          undo: async () => {
            const live = engine.getState().snapshot.projects.find((p) => p.id === projectId);
            if (!live) return;
            await engine.updateProject(live, { notesProposal: proposal });
          },
          redo: async () => {
            const live = engine.getState().snapshot.projects.find((p) => p.id === projectId);
            if (!live) return;
            await engine.rejectProjectNotesProposal(live);
          },
        },
        true,
      );
    }
  };

  // A new task on the shared undo stack (Apple TaskUndo.recordCreate): undo deletes it for good,
  // the same two steps as Delete Permanently (delete, then purge the local tombstone), so it
  // leaves no Recently Deleted entry. Redo creates it again, with a new id, as on Apple.
  const createTaskWithUndo = async (input: Parameters<WebSyncEngine["createTask"]>[0]) => {
    const created = await engine.createTask(input);
    let currentId = created.id;
    undoStack.record({
      label: `${registryText(ACTIONS_CATALOG.actions["app.newTask"].title, lang)} “${created.title}”`,
      undo: async () => {
        const live = engine.getState().snapshot.tasks.find((t) => t.id === currentId);
        if (!live) return;
        if (!live.deletedAt) await engine.deleteTask(live);
        const tomb = engine.getState().snapshot.tasks.find((t) => t.id === currentId);
        if (tomb) await engine.purgeDeletedTasks([tomb]);
      },
      redo: async () => {
        currentId = (await engine.createTask(input)).id;
      },
    });
  };

  // Apple startCreateUnderHeading: the new task joins the section at the bottom of the project.
  const submitSectionComposer = async (e: React.FormEvent, heading: TaskRow) => {
    e.preventDefault();
    const title = sectionComposer?.title.trim();
    setSectionComposer(null);
    if (!title || !heading.project) return;
    const last = syncState.snapshot.tasks.reduce<number | null>((max, t) => {
      if (t.deletedAt || t.project !== heading.project || t.kind === "heading") return max;
      const p = t.position;
      return typeof p === "number" && Number.isFinite(p) && (max === null || p > max) ? p : max;
    }, null);
    await createTaskWithUndo({
      title,
      project: heading.project,
      area: projectById.get(heading.project)?.area ?? null,
      heading: heading.id,
      position: positionBelow(last),
    });
  };

  // The registry icon token of an action, drawn beside its menu item.
  const actionIcon = (id: keyof typeof ACTIONS_CATALOG.actions): string => ACTIONS_CATALOG.actions[id].icon;

  // The section header's context menu, rendered from registry/actions.json "project.heading".
  const headingMenuItems = (h: TaskRow): ContextMenuEntry[] => {
    const handlers: Record<string, { onSelect: () => void; destructive?: boolean }> = {
      "section.rename": {
        onSelect: () => {
          const next = window.prompt(registryText(ACTIONS_CATALOG.actions["section.rename"].title, lang), h.title)?.trim();
          if (next && next !== h.title) void engine.updateTaskFields(h, { title: next });
        },
      },
      "section.newTask": { onSelect: () => setSectionComposer({ headingId: h.id, title: "" }) },
      "section.delete": {
        destructive: true,
        onSelect: () => {
          if (window.confirm(`${registryText("Delete this section?", lang)} ${registryText("Its tasks stay in the project.", lang)}`)) {
            void engine.deleteTask(h);
          }
        },
      },
    };
    const actions = ACTIONS_CATALOG.actions as Record<string, { title: string; icon: string }>;
    const items: ContextMenuEntry[] = [];
    for (const entry of ACTIONS_CATALOG.contextMenus["project.heading"]) {
      if (entry.kind === "divider") {
        if (items.length > 0 && items[items.length - 1].kind !== "divider") items.push({ kind: "divider" });
        continue;
      }
      const handler = handlers[entry.id];
      if (!handler) continue;
      items.push({
        kind: "item",
        label: registryText(actions[entry.id]?.title ?? entry.id, lang),
        icon: actions[entry.id]?.icon,
        destructive: handler.destructive,
        onSelect: handler.onSelect,
      });
    }
    return items;
  };

  const handleQuickAddInline = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = composerTitle.trim();
    if (!title) return;
    setComposerTitle("");

    const opts: Parameters<WebSyncEngine["createTask"]>[0] = { title };
    if (tagFilterId) opts.tags = [tagFilterId];
    if (destination.kind === "smart") {
      if (destination.id === "today") opts.today = true;
      else if (destination.id === "upcoming") opts.scheduled = nextIsoDay(todayYMD);
      else if (destination.id === "starred") opts.starred = true;
    } else if (destination.kind === "area") {
      opts.area = destination.id;
    } else if (destination.kind === "project") {
      opts.project = destination.id;
      const proj = projectById.get(destination.id);
      if (proj?.area) opts.area = proj.area;
      if (isChecklistProject(proj)) {
        // No heading is open here, so a known grocery joins its group's one
        // stable heading (core checklistHeading). Unknown items stay ungrouped.
        const projectRows = syncState.snapshot.tasks.filter((t) => t.project === destination.id);
        const placement = suggestedChecklistHeading(destination.id, title, projectRows, lang);
        if (placement.create) {
          await engine.createTask({ id: placement.create.id, title: placement.create.title, kind: "heading", project: destination.id });
        }
        opts.heading = placement.heading;
      }
    }
    await createTaskWithUndo(opts);
  };

  // An add-field suggestion for a checked row: reopen the same row in its saved group.
  const reopenChecklistMatch = async (task: TaskRow) => {
    setComposerTitle("");
    await toggleDone(task);
  };

  const activeAreaId = useMemo(() => {
    if (destination.kind === "area") return destination.id;
    if (destination.kind === "project") return projectById.get(destination.id)?.area ?? null;
    return null;
  }, [destination, projectById]);

  const reorderAreaList = async (ordered: AreaRow[]) => {
    await Promise.all(ordered.map((a, idx) => engine.updateArea(a, { position: idx + 1 })));
  };

  const reorderProjectList = async (ordered: ProjectRow[]) => {
    await Promise.all(ordered.map((p, idx) => engine.updateProject(p, { position: idx + 1 })));
  };

  const handleMoveProjectToArea = async (proj: ProjectRow, targetAreaId: string | null, insertBeforeId?: string) => {
    const oldAreaId = proj.area ?? null;
    const reparent = oldAreaId !== targetAreaId;
    const targetSiblings = activeProjects.filter(
      (p) => (p.area ?? null) === targetAreaId && p.id !== proj.id,
    );
    const nextTarget = [...targetSiblings];
    const insertAt = insertBeforeId ? nextTarget.findIndex((p) => p.id === insertBeforeId) : -1;
    if (insertAt >= 0) nextTarget.splice(insertAt, 0, proj);
    else nextTarget.push(proj);

    if (reparent) {
      await engine.updateProject(proj, { area: targetAreaId });
    }
    await reorderProjectList(nextTarget);
    if (reparent) {
      const targetName = targetAreaId ? (areaById.get(targetAreaId)?.title ?? registryText("Area", lang)) : registryText("No Area", lang);
      showToast(registryText("Moved “{title}” to {destination}", lang, { title: proj.title, destination: targetName }));
    }
  };

  const handleCreateContainer = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newContainerTitle.trim();
    if (!title || !creatingKind) return;
    setNewContainerTitle("");
    const kind = creatingKind;
    const targetAreaId = creatingAreaId;
    const insertIndex = creatingInsertIndex;
    const checklistMode = creatingChecklistMode;
    setCreatingKind(null);
    setCreatingAreaId(null);
    setCreatingInsertIndex(null);
    setCreatingChecklistMode(null);
    if (kind === "area") {
      const area = await engine.createArea(title);
      if (insertIndex !== null) {
        const next = activeAreas.filter((a) => a.id !== area.id);
        next.splice(Math.max(0, Math.min(insertIndex, next.length)), 0, area);
        await reorderAreaList(next);
      }
      setDestination({ kind: "area", id: area.id });
    } else if (kind === "project") {
      const proj = await engine.createProject(title, targetAreaId, checklistMode);
      if (insertIndex !== null) {
        const siblings = activeProjects.filter(
          (p) => (p.area ?? null) === (targetAreaId ?? null) && p.id !== proj.id,
        );
        siblings.splice(Math.max(0, Math.min(insertIndex, siblings.length)), 0, proj);
        await reorderProjectList(siblings);
      }
      setDestination({ kind: "project", id: proj.id });
    } else if (kind === "heading" && destination.kind === "project") {
      await engine.createTask({ title, kind: "heading", project: destination.id });
    }
  };

  /**
   * Builds a sidebar context menu from the registry tree (`sidebar.area`,
   * `sidebar.project`), submenus included (Move ▸). An action renders only
   * when it has a handler here.
   */
  const registryMenuItems = (
    menuId: "sidebar.area" | "sidebar.project",
    handlers: Partial<Record<keyof typeof ACTIONS_CATALOG.actions, () => void>>,
  ): ContextMenuEntry[] =>
    resolveRegistryMenu(
      ACTIONS_CATALOG.contextMenus[menuId],
      Object.fromEntries(Object.entries(handlers).map(([id, onSelect]) => [id, { onSelect: onSelect! }])),
      lang,
    );

  /**
   * Move ▸ Move Up / Move Down (`sidebar.area`, `sidebar.project`): one place
   * among the siblings, written as 1..N positions. No handler at either end.
   */
  const stepInList = <T extends { id: string }>(list: T[], id: string, delta: number, write: (ordered: T[]) => Promise<void>) => {
    const from = list.findIndex((x) => x.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return undefined;
    return () => {
      const next = [...list];
      [next[from], next[to]] = [next[to], next[from]];
      void write(next);
    };
  };

  const openAreaContextMenu = (e: React.MouseEvent, area: AreaRow) => {
    e.preventDefault();
    const handlers: Partial<Record<keyof typeof ACTIONS_CATALOG.actions, () => void>> = {
      "area.newProject": () => {
        setDestination({ kind: "area", id: area.id });
        setCreatingAreaId(area.id);
        setCreatingInsertIndex(0);
        setCreatingKind("project");
        setNewContainerTitle("");
      },
      "area.rename": () => {
        const next = window.prompt(registryText("Rename Area", lang), area.title)?.trim();
        if (next && next !== area.title) void engine.updateArea(area, { title: next });
      },
      "area.changeEmoji": () => {
        const next = window.prompt(registryText("Area emoji (leave blank to clear)", lang), area.emoji ?? "");
        if (next !== null) void engine.updateArea(area, { emoji: next.trim() || null });
      },
      "area.moveUp": stepInList(activeAreas, area.id, -1, reorderAreaList),
      "area.moveDown": stepInList(activeAreas, area.id, 1, reorderAreaList),
      "area.delete": () => {
        if (window.confirm(registryText("Delete “{name}”?", lang, { name: area.title }))) {
          void engine.deleteArea(area);
          if (destination.kind === "area" && destination.id === area.id) {
            setDestination({ kind: "smart", id: "today" });
          }
        }
      },
    };
    setContextMenu({ x: e.clientX, y: e.clientY, items: registryMenuItems("sidebar.area", handlers) });
  };

  const openProjectContextMenu = (e: React.MouseEvent, proj: ProjectRow) => {
    e.preventDefault();
    const siblingProjects = activeProjects.filter((p) => (p.area ?? null) === (proj.area ?? null));
    const finishProject = (status: "done" | "cancelled") => {
      void engine.updateProject(proj, { status, completedAt: new Date().toISOString() });
      if (destination.kind === "project" && destination.id === proj.id) {
        setDestination({ kind: "smart", id: "today" });
      }
    };
    const isShared = Boolean(projectShareOf(proj));
    const handlers: Partial<Record<keyof typeof ACTIONS_CATALOG.actions, () => void>> = {
      "project.rename": () => {
        const next = window.prompt(registryText("Rename Project", lang), proj.title)?.trim();
        if (next && next !== proj.title) void engine.updateProject(proj, { title: next });
      },
      "project.move": () => setMovingProjectId(proj.id),
      "project.moveUp": stepInList(siblingProjects, proj.id, -1, reorderProjectList),
      "project.moveDown": stepInList(siblingProjects, proj.id, 1, reorderProjectList),
      // Conversion sets checklistMode only: id, name, area, position, headings and rows stay.
      "project.useAsChecklist": isChecklistProject(proj)
        ? undefined
        : () => void engine.updateProject(proj, { checklistMode: "plain" }),
      "project.share": () => setShareProjectId(proj.id),
      "project.markDone": () => finishProject("done"),
      "project.cancel": () => finishProject("cancelled"),
      "project.delete": isShared
        ? undefined
        : () => {
            if (window.confirm(registryText("Delete “{name}”?", lang, { name: proj.title }))) {
              void engine.deleteProject(proj);
              if (destination.kind === "project" && destination.id === proj.id) {
                setDestination({ kind: "smart", id: "today" });
              }
            }
          },
    };
    setContextMenu({ x: e.clientX, y: e.clientY, items: registryMenuItems("sidebar.project", handlers) });
  };

  const moveToLabel = (name: string) => registryText("Move to {destination}", lang, { destination: name });

  /**
   * The row menu's Move submenu (registry `task.row` › `move`), in the iOS order
   * (TaskListContextMenu.swift, docs/TASK_ROW_MENU_SPEC.md): the sections of
   * this project, the filing pick when the top of the menu does not show it, the
   * Inbox, the areas and top-level projects, with Move… for the full picker first.
   */
  const moveSubmenuFor = (
    item: EvaluatedTask,
    menuTaskIds: string[],
    pillShown: boolean,
  ): ContextMenuEntry | null => {
    const tree = ACTIONS_CATALOG.contextMenus["task.row"].find((i) => "id" in i && i.id === "move");
    const menuTasks = findTasks(menuTaskIds);
    if (menuTasks.length === 0) return null;
    // Move… (the full picker) is first, as in the registry tree (#1665).
    const groups: ContextMenuEntry[][] = [
      [
        {
          kind: "item",
          label: registryText(ACTIONS_CATALOG.actions["task.move"].title, lang),
          icon: actionIcon("task.move"),
          shortcut: "⇧⌘M",
          onSelect: () => setMovingTaskIds(menuTaskIds),
        },
      ],
    ];

    if (destination.kind === "project") {
      const projectId = destination.id;
      const sections = orderByPosition(
        syncState.snapshot.tasks.filter((t) => t.kind === "heading" && t.project === projectId && !t.deletedAt),
      );
      if (sections.length > 0) {
        const noSectionLabel = registryText("No Section", lang);
        const toSection = (heading: string | null, label: string) => () => {
          void moveTasksToSectionWithUndo(menuTasks, heading, label);
        };
        groups.push([
          { kind: "item", label: noSectionLabel, onSelect: toSection(null, noSectionLabel) },
          ...sections.map((h) => ({ kind: "item" as const, label: h.title, onSelect: toSection(h.id, h.title) })),
        ]);
      }
    }

    const pick = !pillShown && menuTasks.length === 1 ? filingMenuPickOf(item) : null;
    if (pick) {
      groups.push([
        {
          kind: "item",
          label: registryText("Suggested: {destination}", lang, { destination: pick.title }),
          glyph: placeGlyph(pick.kind, pick.id, 12),
          onSelect: () => void applyFilingPick(item.task, pick),
        },
      ]);
    }

    const destinations: ContextMenuEntry[] = [];
    // A place that holds every task already is left out (#1860).
    if (!allFiledIn(menuTasks, null, null)) {
      destinations.push({
        kind: "item",
        label: registryText(INBOX_TITLE, lang),
        icon: destinationInfo("inbox")?.icon ?? "list.inbox",
        onSelect: () => void moveTasksWithUndo(menuTasks, { area: null, project: null }, registryText(INBOX_TITLE, lang)),
      });
    }
    if (destinations.length) groups.push(destinations);
    const places: ContextMenuEntry[] = [
      ...activeAreas.filter((a) => !allFiledIn(menuTasks, a.id, null)).map((a) => ({
        kind: "item" as const,
        label: a.title,
        glyph: placeGlyph("area", a.id, 12),
        onSelect: () => void moveTasksWithUndo(menuTasks, { area: a.id, project: null }, a.title),
      })),
      ...activeProjects
        .filter((p) => !p.area && !allFiledIn(menuTasks, null, p.id))
        .map((p) => ({
          kind: "item" as const,
          label: p.title,
          glyph: placeGlyph("project", p.id),
          onSelect: () => void moveTasksWithUndo(menuTasks, { area: null, project: p.id }, p.title),
        })),
    ];
    if (places.length) groups.push(places);

    return {
      kind: "submenu",
      label: tree && "title" in tree ? registryText(tree.title, lang) : registryText("Move", lang),
      icon: tree && "icon" in tree ? tree.icon : "action.move",
      items: groups.flatMap((g, i) => (i === 0 ? g : [{ kind: "divider" as const }, ...g])),
    };
  };

  /** A Review row's answer, from its button or its menu: one write, the same for both. */
  const answerQuickQuestion = (taskId: string, inReplyTo: number, label: string) => {
    void engine.appendUserTurn(taskId, {
      step: "decide",
      chosen: label,
      answers: [{ chosen: [label] }],
      inReplyTo,
    });
  };

  const buildTaskRowProps = (
    item: EvaluatedTask,
    hideContainerLabel = false,
    inAgenda = false,
  ): TaskRowItemProps => {
    const { task, membership, opacity, convoProjection, convoState } = item;
    const filingPill = filingPillOf(item);
    let containerLabel: string | null = null;
    let containerDestination: ActiveDestination | null = null;
    if (!hideContainerLabel && destination.kind === "smart") {
      if (task.project && projectById.has(task.project)) {
        containerLabel = projectById.get(task.project)!.title;
        containerDestination = { kind: "project", id: task.project };
      } else if (task.area && areaById.has(task.area)) {
        const a = areaById.get(task.area)!;
        containerLabel = `${a.emoji ? `${a.emoji} ` : ""}${a.title}`;
        containerDestination = { kind: "area", id: task.area };
      }
    }
    const containerTarget = containerDestination;
    const openContainer = containerTarget ? () => navigateTo(containerTarget) : undefined;

    const taskShare = shareForTask(task);
    const isDeletedView =
      destination.kind === "smart" && destination.id === "logbook" && logbookTab === "deleted";
    const isFadedView =
      destination.kind === "smart" &&
      destination.id === "review" &&
      reviewGroupOf(task, convoState, taskShare) === "faded";
    const isTrackedView =
      destination.kind === "smart" &&
      destination.id === "review" &&
      reviewGroupOf(task, convoState, taskShare) === "tracked";
    const showsTodayIndicator = !(destination.kind === "smart" && destination.id === "today");
    const showsFadedIndicator = destination.kind === "area" || destination.kind === "project";

    return {
      task,
      membership,
      opacity: isDeletedView ? 0.75 : opacity,
      containerLabel,
      hidesListPill: isPageOf(destination, task),
      onOpenContainer: openContainer,
      selected: selectedTaskId === task.id,
      multiSelected: selectedIds.has(task.id),
      // Select mode (#841): two or more rows selected. Every row then shows
      // the selection mark; a click on it is the ⌘-click of that row.
      selectionMarks: selectedIds.size > 1,
      onToggleSelect: () => {
        setExpandedTaskId(null);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(task.id)) next.delete(task.id);
          else next.add(task.id);
          return next;
        });
      },
      expanded: expandedTaskId === task.id,
      isDeletedView,
      isFadedView,
      isTrackedView,
      showsTodayIndicator,
      showsFadedIndicator,
      projectShare: taskShare,
      showsOwnAssignee: destination.kind === "project",
      onAssignMember: taskShare ? (memberId) => void assignMember(task, memberId) : undefined,
      todayYMD,
      lang,
      isColorfulAccent,
      isSettling: settleSnap.entries.has(task.id),
      isFadingOut: settleSnap.entries.get(task.id)?.fadingOut === true,
      replayStamp: settleSnap.entries.get(task.id)?.replay === true,
      leave: rowLeaveOf(task.id),
      dotPop: remoteMoments.dots.has(task.id),
      draggable:
        (canManualOrder || (destination.kind === "smart" && destination.id === "upcoming")) &&
        !isDeletedView &&
        !leaveSnap.entries.has(task.id),
      isDropTarget: !inAgenda && dropTargetTaskId === task.id && draggedTaskId !== task.id,
      checklistItems: checklistsByTask.get(task.id) ?? [],
      allTags: activeTags,
      taskRefs: refsByTask.get(task.id) ?? [],
      attachments: attachmentsByTask.get(task.id) ?? [],
      convo: convoByTask.get(task.id) ?? null,
      turns: turnsByTask.get(task.id) ?? [],
      convoProjection,
      convoState,
      areas: activeAreas,
      projects: activeProjects,
      onRowClick: (e) => {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          setExpandedTaskId(null);
          setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(task.id)) next.delete(task.id);
            else next.add(task.id);
            return next;
          });
          setSelectedTaskId(task.id);
          return;
        }
        if (e.shiftKey && selectedTaskId) {
          e.preventDefault();
          setExpandedTaskId(null);
          const ids = selectableTasks.map((v) => v.task.id);
          const a = ids.indexOf(selectedTaskId);
          const b = ids.indexOf(task.id);
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            setSelectedIds(new Set(ids.slice(lo, hi + 1)));
            return;
          }
        }
        setSelectedIds(new Set([task.id]));
        setSelectedTaskId(task.id);
        // A mouse click selects; touch and Return open. A double-click opens (onRowDoubleClick).
        if (isPointerSelectClick(e)) return;
        toggleExpanded(task);
      },
      onRowDoubleClick: () => {
        setSelectedIds(new Set([task.id]));
        setSelectedTaskId(task.id);
        if (expandedTaskId !== task.id) openTask(task);
      },
      onContextMenu: (e) => {
        e.preventDefault();
        setSelectedTaskId(task.id);
        if (!selectedIds.has(task.id)) setSelectedIds(new Set([task.id]));
        const menuTaskIds = selectedIds.has(task.id) ? [...selectedIds] : [task.id];
        const menuAnchor = { left: e.clientX, top: e.clientY, bottom: e.clientY };

        if (isDeletedView) {
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              {
                kind: "item",
                label: registryText("Restore", lang),
                icon: actionIcon("task.restore"),
                onSelect: () => {
                  leave.noteGesture([task.id]);
                  void engine.restoreDeletedTask(task);
                },
              },
              { kind: "divider" },
              {
                kind: "item",
                label: registryText("Delete Permanently", lang),
                icon: actionIcon("task.deletePermanently"),
                destructive: true,
                onSelect: () => {
                  if (window.confirm(`${registryText("Delete {count} tasks permanently?", lang, { count: 1 })} ${registryText("You can’t undo this.", lang)}`)) {
                    leave.noteGesture([task.id]);
                    void engine.purgeDeletedTasks([task]);
                  }
                },
              },
            ],
          });
          return;
        }

        if (isTrackedView) {
          // Registry menu `task.tracked`: Bring Back, Complete, Delete.
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              {
                kind: "item",
                label: registryText(ACTIONS_CATALOG.actions["task.bringBack"].title, lang),
                icon: actionIcon("task.bringBack"),
                onSelect: () => void bringBackTracked(task),
              },
              { kind: "divider" },
              {
                kind: "item",
                label: registryText(ACTIONS_CATALOG.actions["task.toggleComplete"].title, lang),
                icon: actionIcon("task.toggleComplete"),
                onSelect: () => void completeMany([task]),
              },
              { kind: "divider" },
              { kind: "item", label: registryText(ACTIONS_CATALOG.actions["task.delete"].title, lang), icon: actionIcon("task.delete"), destructive: true, onSelect: () => {
                noteInboxGesture([task.id]);
                void engine.deleteTask(task);
              } },
            ],
          });
          return;
        }

        if (isFadedView) {
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              {
                kind: "item",
                label: registryText(ACTIONS_CATALOG.actions["task.keepFaded"].title, lang),
                icon: actionIcon("task.keepFaded"),
                onSelect: () => void keepFaded(task),
              },
              {
                kind: "item",
                label: registryText(ACTIONS_CATALOG.actions["task.letGoFaded"].title, lang),
                icon: actionIcon("task.letGoFaded"),
                onSelect: () => void letGoFaded([task]),
              },
              { kind: "divider" },
              { kind: "item", label: registryText("Delete", lang), icon: actionIcon("task.delete"), destructive: true, onSelect: () => {
                noteInboxGesture([task.id]);
                void engine.deleteTask(task);
              } },
            ],
          });
          return;
        }

        // The row menu from the registry tree `task.row`
        // (docs/TASK_DISCLOSURE_SPEC.md, docs/TASK_ROW_MENU_SPEC.md): triage on
        // top, attribute setters in Set ▸, rare actions in More ▸. An action
        // shows only where it has a handler here.
        const menuTasks = findTasks(menuTaskIds);
        const single = menuTaskIds.length === 1;
        const reveal = (what: InlineReveal) => {
          setInlineReveal({ taskId: task.id, reveal: what });
          openTask(task);
        };
        const rowHandlers: Partial<Record<keyof typeof ACTIONS_CATALOG.actions, { onSelect: () => void; label?: string }>> = {
          ...(convoState?.needsHumanReview && single
            ? {
                "task.acceptReview": { onSelect: () => void acceptReview(task) },
                "task.sendBackReview": {
                  onSelect: () => {
                    setSendBackTaskId(task.id);
                    openTask(task, "page");
                  },
                },
              }
            : {}),
          ...(isWaitingTask(task, taskShare) ? { "task.gotItBack": { onSelect: () => void gotItBack(menuTasks) } } : {}),
          ...(single && task.status === "open" && task.kind !== "heading"
            ? { "task.do": { onSelect: () => void beginDo(task) } }
            : {}),
          "task.when": { onSelect: () => openDatePicker("when", menuTaskIds, menuAnchor) },
          "task.deadline": { onSelect: () => openDatePicker("deadline", menuTaskIds, menuAnchor) },
          ...(single
            ? {
                "task.reminder": { onSelect: () => reveal("reminder") },
                "task.repeat": { onSelect: () => reveal("repeat") },
                "task.tags": { onSelect: () => reveal("tags") },
                "task.open": { onSelect: () => openTask(task, "page") },
                "task.addReference": { onSelect: () => reveal("references") },
                "task.share": { onSelect: () => void handleShareTask(task) },
              }
            : {}),
          "task.toggleStar": {
            label: registryText(
              task.starred ? ACTIONS_CATALOG.actions["task.toggleStar"].removeTitle : ACTIONS_CATALOG.actions["task.toggleStar"].addTitle,
              lang,
            ),
            onSelect: () => {
              if (single) void engine.toggleTaskStar(task);
              else void engine.bulkUpdateTasks(menuTasks, { starred: !task.starred });
            },
          },
          "task.duplicate": {
            onSelect: () => {
              void Promise.all(menuTasks.map((t) => engine.duplicateTask(t)));
              showToast(
                single
                  ? registryText("Duplicated “{title}”", lang, { title: task.title })
                  : registryText("Duplicated {count} tasks", lang, { count: menuTasks.length }),
              );
            },
          },
          // One task completes from its checkbox; the menu offers Complete for two or more.
          ...(!single ? { "task.toggleComplete": { onSelect: () => void completeMany(menuTasks) } } : {}),
          "task.delete": {
            onSelect: () => {
              noteInboxGesture(menuTaskIds);
              for (const t of menuTasks) void engine.deleteTask(t);
            },
          },
        };
        // Registry slot `reviewActions`: the buttons a Review row shows (#1773), one task only.
        const reviewGroup = single ? reviewGroupOf(task, convoState, shareForTask(task)) : null;
        const quickQuestion = reviewGroup === "questions" ? quickQuestionOf(turnsByTask.get(task.id) ?? []) : null;
        const reviewActionEntries: ContextMenuEntry[] = (() => {
          if (reviewGroup === "questions") {
            const open = () => openTask(task, "page");
            const submit = (SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === "conversation") as
              | Record<string, unknown>
              | undefined)?.submitTitle;
            const submitLabel = registryText(typeof submit === "string" ? submit : "Submit", lang);
            if (quickQuestion) {
              // The answers sit under Submit, so the first level stays the task's own actions (#1858).
              const answers: ContextMenuEntry[] = [
                ...quickQuestion.question.options.map(
                  (opt): ContextMenuEntry => ({
                    kind: "item",
                    label: opt.label,
                    onSelect: () => answerQuickQuestion(task.id, quickQuestion.turn.seq, opt.label),
                  }),
                ),
                {
                  kind: "item",
                  label: registryText(
                    SURFACES_CATALOG.prompts.text.find((p) => p.id === "conversationOther")?.title ?? "Other…",
                    lang,
                  ),
                  onSelect: open,
                },
              ];
              return [{ kind: "submenu", label: submitLabel, items: answers }, { kind: "divider" }];
            }
            return [{ kind: "item", label: submitLabel, onSelect: open }, { kind: "divider" }];
          }
          if (reviewGroup === "stopped") {
            return [
              {
                kind: "item",
                label: registryText(ACTIONS_CATALOG.actions["task.conversation.stop"].activeTitle ?? "Resume", lang),
                onSelect: () => void engine.resumeAgentOnTask(task.id),
              },
              { kind: "divider" },
            ];
          }
          return [];
        })();
        // Registry slot `filingSuggestion`: the filing pick, one Inbox task only.
        const rowSlots: Record<string, ContextMenuEntry[]> = {
          reviewActions: reviewActionEntries,
          filingSuggestion:
            filingPill && single
              ? [
                  {
                    kind: "item",
                    label: moveToLabel(filingPill.title),
                    glyph: placeGlyph(filingPill.kind, filingPill.id, 12),
                    onSelect: () => void applyFilingPick(task, filingPill),
                  },
                ]
              : [],
        };
        const rowSubmenus: Record<string, ContextMenuEntry | null> = {
          move: moveSubmenuFor(item, menuTaskIds, Boolean(filingPill) && single),
          assign:
            taskShare && taskShare.members.length > 0
              ? (() => {
                  const assignMenu = ACTIONS_CATALOG.contextMenus["task.row"].find(
                    (i) => "id" in i && i.id === "assign",
                  );
                  const orderedMembers = [
                    ...taskShare.members.filter((m) => m.id === taskShare.me),
                    ...taskShare.members.filter((m) => m.id !== taskShare.me),
                  ];
                  return {
                    kind: "submenu" as const,
                    label: assignMenu && "title" in assignMenu ? registryText(assignMenu.title, lang) : registryText("Assign To", lang),
                    icon: assignMenu && "icon" in assignMenu ? assignMenu.icon : undefined,
                    items: [
                      ...orderedMembers.map((member) => ({
                        kind: "item" as const,
                        label: member.id === taskShare.me ? sharingCopy("you", lang) : member.name,
                        glyph: <MemberAvatar api={api} share={taskShare} member={member} isDark={isDark} size={14} />,
                        checked: task.assignedTo === member.id,
                        onSelect: () => {
                          for (const t of menuTasks) void assignMember(t, member.id);
                        },
                      })),
                      { kind: "divider" as const },
                      {
                        kind: "item" as const,
                        label: sharingCopy("nobody", lang),
                        checked: !task.assignedTo,
                        onSelect: () => {
                          for (const t of menuTasks) void assignMember(t, null);
                        },
                      },
                    ],
                  };
                })()
              : null,
        };
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: resolveRegistryMenu(ACTIONS_CATALOG.contextMenus["task.row"], rowHandlers, lang, rowSlots, rowSubmenus),
        });
      },
      onDragStart: (e) => {
        setDraggedTaskId(task.id);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", task.id);
      },
      onDragOver: inAgenda
        ? undefined
        : (e) => {
            if (!draggedTaskId || !canDropOnTaskRow(task)) return;
            e.preventDefault();
            setDropTargetTaskId(task.id);
          },
      onDragLeave: inAgenda
        ? undefined
        : () => {
            setDropTargetTaskId((prev) => (prev === task.id ? null : prev));
          },
      onDrop: inAgenda
        ? undefined
        : (e) => {
            e.preventDefault();
            void handleDropOnTask(task.id);
          },
      onOpenTaskPage: () => openTask(task, "page"),
      // A starter task's button (#938): Settings opens on its page; the task page closes under it.
      onOpenSettingsPage: (pageId: string) => {
        const tab = SETTINGS_REGISTRY.desktopTabs.find((t) => t.id === pageId);
        if (!tab) return;
        setTaskPageId(null);
        setSettingsTab(tab.id);
        setSettingsOpen(true);
      },
      revealAttribute: inlineReveal?.taskId === task.id ? inlineReveal.reveal : null,
      onRevealConsumed: () => setInlineReveal(null),
      onCollapse: collapseInlineTask,
      onToggleDone: () => void toggleDone(task),
      onToggleToday: () => void requestToggleToday(task, membership.isOnToday),
      onToggleStar: () => void engine.toggleTaskStar(task),
      onDuplicate: async () => {
        await engine.duplicateTask(task);
        showToast(registryText("Duplicated “{title}”", lang, { title: task.title }));
      },
      onShare: () => void handleShareTask(task),
      onDo: task.status === "open" && task.kind !== "heading" ? () => {
        setTaskPageId(null);
        void beginDo(task);
      } : undefined,
      onUpdateFields: (fields) => {
        if (INBOX_FILING_FIELDS.some((f) => f in fields)) noteInboxGesture([task.id]);
        void engine.updateTaskFields(task, fields);
      },
      onSetScheduled: (day) => void setTaskDay("when", [task.id], day),
      onSetDeadline: (day) => void setTaskDay("deadline", [task.id], day),
      onSetTimeSlot: (st, dur) => void engine.setTaskTimeSlot(task, st, dur),
      onSetReminder: (reminderAt, mode) => void engine.setTaskReminder(task, reminderAt, mode),
      onSetRecurrence: (rule) => void engine.setTaskRecurrence(task, rule),
      onMoveTask: (target) => {
        noteInboxGesture([task.id]);
        void engine.moveTask(task, target);
      },
      onAddChecklistItem: (title) => void engine.addChecklistItem(task.id, title),
      onToggleChecklistItem: (c) => void engine.toggleChecklistItem(c),
      onDeleteChecklistItem: (c) => void engine.deleteChecklistItem(c),
      onToggleTag: (tid) => void engine.toggleTaskTag(task, tid),
      onCreateAndToggleTag: async (name) => {
        const tag = await engine.createTag(name);
        await engine.toggleTaskTag(task, tag.id);
      },
      onAddReference: async (input) => {
        await engine.addReference(task.id, input);
      },
      onRemoveReference: (ref) => void engine.removeReference(ref),
      onUploadAttachment: async (file) => {
        await engine.uploadAttachment(task.id, file);
      },
      onDownloadAttachment: (att) => api.downloadAttachment(att.id, att.filename),
      onFetchAttachmentBlob: (att) => api.fetchAttachmentBlob(att.id),
      onDeleteAttachment: (att) => void engine.deleteAttachment(att),
      upsellsSeen: effectiveUpsellsSeen,
      onMarkUpsellSeen: markUpsellSeen,
      onOpenPlanSheet: (id) => setUpsellSheet(id),
      fileSyncInPlan: fileSyncInPlan(effectiveEntitlement, bootPhase === "signed_in"),
      attachmentsAllowed: attachmentsAllowed(effectiveEntitlement),
      addsNoFiles: addsNoFiles(effectiveEntitlement, bootPhase === "signed_in"),
      onAssignToAgent: (assignee) => void engine.assignTaskToAgent(task.id, assignee),
      onDiscussStart: async () => {
        // The web has no on-device model: only the user's Claude can answer, and only when the
        // AI mode lets it in and an agent is connected (the same rule as Android).
        if (prefs.aiMode === "onDeviceOnly") return "connectFirst";
        const access = await api.getAccessSummary();
        if (!claudeConnected(access)) return "connectFirst";
        await engine.assignTaskToAgent(task.id, "claude");
        return "handed";
      },
      onAnswerQuestion: (questionTurn, answers, hold) => {
        const input = answerTurnInput(questionTurn, answers);
        if (hold && tapAnswers(turnQuestions(questionTurn))) {
          answerHold.hold({ taskId: task.id, input });
        } else {
          // Submit: the Submit step was the review, so the answer is written at once.
          void engine.appendUserTurn(task.id, { step: "decide", ...input });
        }
      },
      heldAnswer:
        heldAnswer?.taskId === task.id && heldAnswer.input.inReplyTo
          ? {
              inReplyTo: heldAnswer.input.inReplyTo,
              answers: heldAnswer.input.answers ?? [
                {
                  chosen: heldAnswer.input.chosen ? [heldAnswer.input.chosen] : [],
                  ...(heldAnswer.input.otherText ? { otherText: heldAnswer.input.otherText } : {}),
                },
              ],
            }
          : null,
      onSendReply: (note) => void engine.appendUserTurn(task.id, { step: "work", note }),
      agentRuns: agentRunsByTask.get(task.id) ?? [],
      onRetryAgentRun: (runId) => void retryAgentRun(task.id, runId),
      onAcceptReview: () => void acceptReview(task),
      onSendBackReview: (note) => void sendBackReview(task, note),
      sendBackOpenInitially: sendBackTaskId === task.id,
      onReadAgentReply: (seq) => void engine.markConversationRead(task.id, seq),
      onStopAgent: () => void engine.stopAgentOnTask(task.id),
      onResumeAgent: () => void engine.resumeAgentOnTask(task.id),
      onLoadHistory: () => api.getChanges("task", task.id),
      onKeepFaded: () => void keepFaded(task),
      onWaitingOn: () => setWaitingTaskId(task.id),
      onGotItBack: () => void gotItBack([task]),
      onDropFaded: () => void letGoFaded([task]),
      onRestoreDeleted: () => {
        leave.noteGesture([task.id]);
        void engine.restoreDeletedTask(task);
      },
      onCancelTask: async () => {
        await cancelTask(task);
        setExpandedTaskId(null);
      },
      onDelete: async () => {
        settle.cancel(task.id);
        setExpandedTaskId(null);
        if (taskPageId === task.id) setTaskPageId(null);
        noteInboxGesture([task.id]);
        await engine.deleteTask(task);
        undoStack.record(
          {
            label: registryText("“{title}” deleted", lang, { title: task.title }),
            undo: async () => {
              await engine.restoreDeletedTask(task);
            },
            redo: () => engine.deleteTask(task),
          },
          true,
        );
      },
    };
  };

  const renderTaskRow = (item: EvaluatedTask, hideContainerLabel = false, inAgenda = false) => (
    <TaskRowItem key={item.task.id} {...buildTaskRowProps(item, hideContainerLabel, inAgenda)} />
  );

  // The one Review row (docs/REVIEW_SPEC.md §2, #854): every group but Faded.
  // It keeps the task row's selection, menu and keyboard handlers; a plain
  // click opens the task page, never the inline editor.
  const reviewListLabel = (task: TaskRow): string => {
    const project = task.project ? projectById.get(task.project) : undefined;
    const areaId = project?.area ?? task.area ?? null;
    const area = areaId ? areaById.get(areaId) : undefined;
    const areaTitle = area?.title?.trim()
      ? area.emoji?.trim() ? `${area.emoji.trim()} ${area.title.trim()}` : area.title.trim()
      : undefined;
    const parts = [areaTitle, project?.title].filter((t): t is string => Boolean(t && t.trim()));
    return parts.length > 0 ? parts.join(" › ") : registryText(INBOX_TITLE, lang);
  };

  const renderReviewRow = (item: EvaluatedTask, group: { id: string }) => {
    const base = buildTaskRowProps(item);
    const { task } = item;
    const share = shareForTask(task);
    const failedRun = failedRunByTask.get(task.id) ?? null;
    const context = reviewContext(group.id, task, base.convo, base.turns, lang, share, failedRun);
    const age = reviewAge(group.id, task, base.convo, base.turns, todayYMD, Date.parse(nowIso), lang, share, failedRun);
    const openRow = () => {
      setExpandedTaskId(null);
      setSelectedIds(new Set([task.id]));
      setSelectedTaskId(task.id);
      openTask(task, "page");
    };

    const newestProvider = [...base.turns].filter((t) => t.role === "provider").sort((a, b) => b.seq - a.seq)[0] ?? null;
    const agentLabel: string | null = (() => {
      if (group.id === "waiting") return null;
      const turnClient = (newestProvider as { sourceClient?: string | null } | null)?.sourceClient?.trim();
      if (turnClient) return turnClient;
      if (task.source === "mcp" && task.sourceClient?.trim()) return task.sourceClient.trim();
      const convoBlock = SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === "conversation") as Record<string, unknown> | undefined;
      if (newestProvider?.provider === "claude" && typeof convoBlock?.turnFromClaude === "string") return registryText(convoBlock.turnFromClaude, lang);
      if (newestProvider?.provider === "onDevice" && typeof convoBlock?.turnFromOnDevice === "string") return registryText(convoBlock.turnFromOnDevice, lang);
      if (newestProvider?.provider === "applePCC" && typeof convoBlock?.turnFromCloud === "string") return registryText(convoBlock.turnFromCloud, lang);
      return null;
    })();

    const decisionHeadline =
      group.id === "questions"
        ? context
        : group.id === "finished" && base.convo?.endStateNote?.trim()
          ? base.convo.endStateNote.trim()
          : null;

    const refLink = trackedLink(refsByTask.get(task.id) ?? []);
    const bareUrlLink = (() => {
      if (refLink || !decisionHeadline) return null;
      const t = task.title.trim();
      if (!/^https?:\/\//i.test(t)) return null;
      try {
        const u = new URL(t);
        const host = u.hostname.replace(/^www\./, "");
        return { url: u.toString(), label: host + (u.pathname === "/" ? "" : u.pathname) };
      } catch {
        return null;
      }
    })();

    const secondaryLine = decisionHeadline ? (bareUrlLink ? null : task.title.trim() || null) : context;
    const metaBase = reviewMeta(reviewListLabel(task), age);
    const metaText =
      group.id === "waiting" && task.scheduled
        ? `${metaBase} · ${formatDayHeading(task.scheduled, todayYMD, lang)}`
        : metaBase;

    const urgentDeadline =
      task.deadline && task.deadline <= todayYMD ? formatDayHeading(task.deadline, todayYMD, lang) : null;

    const structuredQuestions: Array<{
      header?: string | null;
      question: string;
      multiSelect?: boolean;
      options: Array<{ label: string; description?: string | null; recommended?: boolean | null }>;
    }> = newestProvider?.questions ?? (
      newestProvider?.question && newestProvider.options?.length
        ? [{ header: null, question: newestProvider.question, multiSelect: false, options: newestProvider.options.map((label) => ({ label })) }]
        : []
    );
    const singleQ =
      group.id === "questions" && structuredQuestions.length === 1 && !structuredQuestions[0].multiSelect && structuredQuestions[0].options.length > 0
        ? structuredQuestions[0]
        : null;
    const convoBlockCopy = SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === "conversation") as Record<string, unknown> | undefined;
    const pickedReviewImage =
      group.id === "finished" ? pickReviewImage(attachmentsByTask.get(task.id) ?? []) : null;

    return (
      <ReviewRow
        key={task.id}
        taskId={task.id}
        title={decisionHeadline ?? task.title}
        decisionHeadline={Boolean(decisionHeadline)}
        handBack={remoteMoments.handBacks.has(task.id)}
        context={secondaryLine}
        meta={metaText}
        agentLabel={agentLabel}
        questionHeader={singleQ?.header ?? null}
        urgentDeadline={urgentDeadline}
        starred={Boolean(task.starred)}
        trackedLink={refLink ?? bareUrlLink}
        artifactTitle={group.id === "finished" ? base.convo?.artifact?.title ?? null : null}
        imagePreview={
          pickedReviewImage ? (
            <ReviewImagePreview
              attachment={pickedReviewImage.attachment}
              extraCount={pickedReviewImage.extraCount}
              lang={lang}
              fetchBlob={(id) => api.fetchAttachmentBlob(id)}
              onOpenTask={openRow}
            />
          ) : null
        }
        opacity={base.opacity}
        selected={Boolean(base.selected)}
        multiSelected={Boolean(base.multiSelected)}
        selectionMarks={Boolean(base.selectionMarks)}
        selectLabel={registryText(ACTIONS_CATALOG.actions["task.select"].title, lang)}
        onToggleSelect={() => base.onToggleSelect?.()}
        isFadingOut={base.isFadingOut}
        leave={base.leave}
        onContextMenu={base.onContextMenu}
        onRowClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) {
            base.onRowClick(e);
            return;
          }
          setExpandedTaskId(null);
          setSelectedIds(new Set([task.id]));
          setSelectedTaskId(task.id);
          if (isPointerSelectClick(e)) return;
          openTask(task, "page");
        }}
        onRowDoubleClick={() => openRow()}
        actions={
          group.id === "finished"
            ? {
                acceptLabel: registryText(ACTIONS_CATALOG.actions["task.acceptReview"].title, lang),
                sendBackLabel: registryText(ACTIONS_CATALOG.actions["task.sendBackReview"].title, lang),
                onAccept: () => void acceptReview(task),
                onSendBack: () => {
                  setSendBackTaskId(task.id);
                  openRow();
                },
              }
            : undefined
        }
        inlineOptions={
          singleQ && newestProvider
            ? {
                recommendedLabel: registryText((convoBlockCopy?.recommendedLabel as string) ?? "Recommended", lang),
                otherLabel: registryText(
                  SURFACES_CATALOG.prompts.text.find((p) => p.id === "conversationOther")?.title ?? "Other…",
                  lang,
                ),
                options: singleQ.options.map((opt) => ({
                  label: opt.label,
                  description: opt.description ?? null,
                  recommended: Boolean(opt.recommended),
                  onSelect: () => answerQuickQuestion(task.id, newestProvider.seq, opt.label),
                })),
                onOther: openRow,
              }
            : undefined
        }
        singleAction={
          group.id === "questions" && !singleQ
            ? {
                label: registryText((convoBlockCopy?.submitTitle as string) ?? "Submit", lang),
                prominent: true,
                onClick: openRow,
              }
            : group.id === "failed" && failedRun
              ? {
                  label: registryText(AGENT_ACCESS.runs.tryAgain, lang),
                  prominent: true,
                  onClick: () => void retryAgentRun(task.id, failedRun.id),
                }
              : group.id === "waiting"
                ? {
                    label: registryText(ACTIONS_CATALOG.actions["task.gotItBack"].title, lang),
                    onClick: () => void gotItBack([task]),
                  }
                : group.id === "stopped"
                  ? {
                      label: registryText(ACTIONS_CATALOG.actions["task.conversation.stop"].activeTitle ?? "Resume", lang),
                      onClick: () => void engine.resumeAgentOnTask(task.id),
                    }
                  : undefined
        }
      />
    );
  };

  // iOS TaskCardChrome: 14px continuous rounded card on soft gray canvas with
  // hairline dividers; translucent frosted glass when a Header Wash is active.
  const taskCardClass = `overflow-hidden rounded-[14px] border border-[var(--border-subtle)]/75 divide-y divide-[var(--border-hairline)] ${
    canvasTexture !== "none"
      ? "bg-[var(--bg-card-glass)] backdrop-blur-md"
      : "bg-[var(--bg-card)]"
  }`;

  const renderSharedMark = (project: ProjectRow | null | undefined, sizeClass = "h-3 w-3") => {
    const share = projectShareOf(project);
    if (!share) return null;
    const label = shareMembersLabel(share, lang);
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex shrink-0 items-center text-[var(--text-secondary)]"
      >
        <RegistryIcon token="project.shared" className={sizeClass} />
      </span>
    );
  };

  // Unified iOS group/section header: shares the exact horizontal inset (`px-3`)
  // and 22px leading icon slot (`w-[22px]` + `gap-2.5`) as every task row
  // checkbox below it. Sentence case, no bottom underline.
  const renderSectionHeader = ({
    leading,
    title,
    detail,
    badge,
    count,
    muted = false,
    collapse,
    onContextMenu,
    drag,
    onOpen,
  }: {
    leading?: React.ReactNode;
    title: string;
    /** A subtitle on a second line in muted ink (a Review group's `detail`). */
    detail?: string;
    badge?: React.ReactNode;
    count?: number;
    muted?: boolean;
    collapse?: { expanded: boolean; onToggle: () => void };
    onContextMenu?: (e: React.MouseEvent) => void;
    /** A header the user reorders by drag (a project heading). Same drop mark as a task row.
     * A project heading also draws a hairline under its title (DesignSpec §4.5). */
    drag?: {
      isDropTarget: boolean;
      onDragStart: (e: React.DragEvent) => void;
      onDragEnd: () => void;
      onDragOver: (e: React.DragEvent) => void;
      onDragLeave: () => void;
      onDrop: (e: React.DragEvent) => void;
    };
    /** A header that names an area or project opens it (Today, Anytime, Starred). */
    onOpen?: () => void;
  }) => {
    const Chevron = collapse?.expanded ? ChevronDown : ChevronRight;
    const inner = (
      <>
        {leading && (
          <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
            {leading}
          </span>
        )}
        {detail ? (
          <span className="flex min-w-0 flex-col">
            <span
              className={`truncate text-[15px] font-semibold tracking-[-0.01em] ${
                muted ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]"
              }`}
            >
              {title}
            </span>
            <span className="text-[13px] font-normal leading-snug text-[var(--text-secondary)]">{detail}</span>
          </span>
        ) : (
          <span
            className={`truncate text-[15px] font-semibold tracking-[-0.01em] ${
              muted ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]"
            }`}
          >
            {title}
          </span>
        )}
        {badge}
        {typeof count === "number" && (
          <span className={`font-mono-tabular ml-auto text-[13px] font-normal text-[var(--text-secondary)] ${detail ? "mt-[2px]" : ""}`}>
            {count}
          </span>
        )}
        {collapse && (
          <Chevron
            className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] ${typeof count === "number" ? "" : "ml-auto"} ${detail ? "mt-[3px]" : ""}`}
          />
        )}
      </>
    );
    const className = `flex w-full ${detail ? "items-start" : "items-center"} gap-2.5 px-3 pb-2 text-left`;
    if (collapse) {
      return (
        <button
          type="button"
          aria-expanded={collapse.expanded}
          onClick={collapse.onToggle}
          onContextMenu={onContextMenu}
          className={`${className} transition-opacity hover:opacity-80`}
        >
          {inner}
        </button>
      );
    }
    if (drag) {
      return (
        <div
          draggable
          onDragStart={drag.onDragStart}
          onDragEnd={drag.onDragEnd}
          onDragOver={drag.onDragOver}
          onDragLeave={drag.onDragLeave}
          onDrop={drag.onDrop}
          onContextMenu={onContextMenu}
          className={`${className} mb-2 cursor-grab border-b border-[var(--border-subtle)] ${drag.isDropTarget ? "border-t-2 border-t-[var(--insertion-mark)]" : ""}`}
        >
          {inner}
        </div>
      );
    }
    if (onOpen) {
      return (
        <button
          type="button"
          onClick={onOpen}
          onContextMenu={onContextMenu}
          className={`${className} transition-opacity hover:opacity-80`}
        >
          {inner}
        </button>
      );
    }
    return (
      <div onContextMenu={onContextMenu} className={className}>
        {inner}
      </div>
    );
  };

  const openListGroup = (grp: { kind: "area"; areaId: string } | { kind: "project"; projectId: string }) =>
    setDestination(
      grp.kind === "project" ? { kind: "project", id: grp.projectId } : { kind: "area", id: grp.areaId },
    );

  // A Review group header: the title and, under it, the group's subtitle. No icon (REVIEW_SPEC §2).
  const renderGroupHeader = (
    group: { title: string; detail: string; items: EvaluatedTask[] },
    collapse?: { expanded: boolean; onToggle: () => void },
  ) =>
    renderSectionHeader({
      title: registryText(group.title, lang),
      detail: registryText(group.detail, lang),
      count: collapse && !collapse.expanded ? group.items.length : undefined,
      collapse,
    });

  // The task the Do screen shows, for its Details (#1509).
  const doDetailsItem = useMemo(() => {
    if (!doing) return null;
    return evaluatedTasks.find((e) => e.task.id === doing.taskId) ?? null;
  }, [evaluatedTasks, doing]);

  const taskPageItem = useMemo(() => {
    if (!taskPageId) return null;
    return evaluatedTasks.find((e) => e.task.id === taskPageId) ?? null;
  }, [evaluatedTasks, taskPageId]);

  const commandBarItems = useMemo<CommandBarItem[]>(() => {
    const isMac =
      typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
    const actionsMap = ACTIONS_CATALOG.actions as Record<
      string,
      {
        title: string;
        desktopTitle?: string;
        addTitle?: string;
        removeTitle?: string;
        activeTitle?: string;
        icon: string;
        shortcut?: { key: string; modifiers: readonly string[]; excludePlatforms?: readonly string[] };
      }
    >;
    const makeCmd = (
      id: string,
      run: () => void,
      opts?: { title?: string; keywords?: string[]; contextual?: boolean },
    ): CommandBarItem => {
      const def = actionsMap[id];
      const sc = def?.shortcut && !def.shortcut.excludePlatforms?.includes("web") ? def.shortcut : undefined;
      return {
        id,
        title: opts?.title ?? registryText(def?.desktopTitle ?? def?.title ?? id, lang),
        icon: def?.icon ?? "action.search",
        shortcutKeys: sc ? formatShortcutKeycaps(sc, isMac) : undefined,
        keywords: opts?.keywords,
        contextual: opts?.contextual,
        run,
      };
    };

    const items: CommandBarItem[] = [];

    if (activeSelectedTasks.length > 0) {
      const single = activeSelectedTasks[0];
      const singleOnly = activeSelectedTasks.length === 1;
      const anyWaiting = activeSelectedTasks.some((t) => isWaitingTask(t, shareForTask(t)));

      items.push(
        makeCmd(
          "task.toggleComplete",
          () => {
            if (singleOnly) void toggleDone(single);
            else void completeMany(activeSelectedTasks);
          },
          { keywords: ["done", "check", "finish", "tick"], contextual: true },
        ),
        makeCmd(
          "task.toggleToday",
          () => {
            if (singleOnly) void requestToggleToday(single);
            else {
              const anyNotToday = activeSelectedTasks.some((t) => !t.today);
              void requestBulkToggleToday(activeSelectedTasks, anyNotToday);
            }
          },
          { keywords: ["today", "schedule"], contextual: true },
        ),
        makeCmd(
          "task.when",
          () => openDatePicker("when", activeSelectedTasks.map((t) => t.id)),
          { keywords: ["schedule", "date", "defer", "later"], contextual: true },
        ),
        makeCmd(
          "task.deadline",
          () => openDatePicker("deadline", activeSelectedTasks.map((t) => t.id)),
          { keywords: ["due", "date"], contextual: true },
        ),
        makeCmd(
          "task.toggleStar",
          () => {
            if (singleOnly) void engine.toggleTaskStar(single);
            else void engine.bulkUpdateTasks(activeSelectedTasks, { starred: !single.starred });
          },
          { keywords: ["star", "pin"], contextual: true },
        ),
      );

      if (singleOnly && single.status === "open") {
        items.push(
          makeCmd("task.waitingOn", () => setWaitingTaskId(single.id), {
            keywords: ["wait", "delegate", "follow up"],
            contextual: true,
          }),
        );
      }
      if (anyWaiting) {
        items.push(
          makeCmd("task.gotItBack", () => void gotItBack(activeSelectedTasks), {
            keywords: ["waiting", "received", "unblock"],
            contextual: true,
          }),
        );
      }

      if (singleOnly) {
        items.push(
          ...(single.status === "open"
            ? [makeCmd("task.do", () => void beginDo(single), { keywords: ["start", "now"], contextual: true })]
            : []),
          makeCmd("task.editDetails", () => openTask(single), {
            keywords: ["rename", "edit", "title"],
            contextual: true,
          }),
          ...(single.status === "open"
            ? [
                makeCmd(
                  "task.addChecklistItem",
                  () => {
                    setInlineReveal({ taskId: single.id, reveal: "checklist" });
                    openTask(single);
                  },
                  { keywords: ["checklist", "step", "subtask"], contextual: true },
                ),
              ]
            : []),
        );
      }

      if (taskPageId !== null || singleOnly) {
        items.push(
          makeCmd("task.toggleInfo", toggleTaskInfo, {
            title: registryText(
              taskPageId !== null
                ? actionsMap["task.toggleInfo"].activeTitle ?? actionsMap["task.toggleInfo"].title
                : actionsMap["task.toggleInfo"].title,
              lang,
            ),
            keywords: ["inspector", "details", "page", "notes"],
            contextual: true,
          }),
        );
      }

      items.push(
        makeCmd(
          "task.duplicate",
          () => {
            void Promise.all(activeSelectedTasks.map((t) => engine.duplicateTask(t)));
            showToast(registryText("Duplicated {count} tasks", lang, { count: singleOnly ? 1 : activeSelectedTasks.length }));
          },
          { keywords: ["clone", "copy"], contextual: true },
        ),
        makeCmd("task.copy", () => void handleCopyTasks(activeSelectedTasks), {
          keywords: ["clipboard"],
          contextual: true,
        }),
        makeCmd(
          "task.clearSchedule",
          () => {
            noteInboxGesture(activeSelectedTasks.map((t) => t.id));
            void Promise.all(activeSelectedTasks.map((t) => engine.clearTaskWhen(t)));
          },
          { keywords: ["unschedule", "anytime", "clear"], contextual: true },
        ),
        makeCmd(
          "task.cancel",
          () => {
            noteInboxGesture(activeSelectedTasks.map((t) => t.id));
            void engine.bulkUpdateTasks(activeSelectedTasks, {
              status: "cancelled",
              completedAt: localWallClockTimestamp(),
              dropReason: "user",
            });
          },
          { keywords: ["drop", "wont do", "cancel"], contextual: true },
        ),
        makeCmd(
          "task.delete",
          () => {
            noteInboxGesture(activeSelectedTasks.map((t) => t.id));
            void engine.bulkDeleteTasks(activeSelectedTasks);
            setSelectedIds(new Set());
            setSelectedTaskId(null);
            setExpandedTaskId(null);
          },
          { keywords: ["trash", "remove"], contextual: true },
        ),
      );
    }

    // Global commands
    items.push(
      makeCmd("app.newTask", startNewTask, {
        keywords: ["add", "create", "task"],
      }),
      makeCmd(
        "app.quickAdd",
        () => {
          setQuickAddInitial({
            today: destination.kind === "smart" && destination.id === "today",
            area: destination.kind === "area" ? destination.id : null,
            project: destination.kind === "project" ? destination.id : null,
          });
          setQuickAddOpen(true);
        },
        { keywords: ["add", "capture", "inbox"] },
      ),
      makeCmd(
        "sidebar.newProject",
        () => {
          setCreatingAreaId(destination.kind === "area" ? destination.id : null);
          setCreatingInsertIndex(null);
          setNewContainerTitle("");
          setCreatingKind("project");
        },
        { keywords: ["add", "create", "project"] },
      ),
      makeCmd(
        "sidebar.newArea",
        () => {
          setCreatingAreaId(null);
          setCreatingInsertIndex(null);
          setNewContainerTitle("");
          setCreatingKind("area");
        },
        { keywords: ["add", "create", "area"] },
      ),
      makeCmd(
        "sidebar.joinShared",
        () => {
          setPendingJoinToken(null);
          setJoinShareOpen(true);
        },
        { keywords: ["share", "join", "invite", "collaborate"] },
      ),
    );

    if (destination.kind === "project") {
      items.push(
        makeCmd(
          "project.share",
          () => setShareProjectId(destination.id),
          { keywords: ["share", "invite", "members", "collaborate"] },
        ),
        makeCmd(
          "section.new",
          () => {
            setNewContainerTitle("");
            setCreatingKind("heading");
          },
          { keywords: ["add", "create", "heading", "section"] },
        ),
      );
    }

    if (undoSnap.canUndo) {
      items.push(
        makeCmd("app.undo", () => void undoStack.undo(), {
          keywords: ["revert", "undo"],
        }),
      );
    }

    items.push(
      makeCmd("app.toggleSidebar", () => setSidebarOpen((v) => !v), {
        title: registryText(
          sidebarOpen
            ? actionsMap["app.toggleSidebar"].removeTitle ?? actionsMap["app.toggleSidebar"].title
            : actionsMap["app.toggleSidebar"].addTitle ?? actionsMap["app.toggleSidebar"].title,
          lang,
        ),
        keywords: ["sidebar", "navigation", "panel"],
      }),
      makeCmd("app.settings", () => setSettingsOpen(true), {
        keywords: ["preferences", "prefs", "account", "theme", "sync"],
      }),
      makeCmd("app.keyboardShortcuts", () => setShortcutsOpen(true), {
        keywords: ["keys", "hotkeys", "help"],
      }),
      makeCmd("app.contactSupport", () => setSupportMode("support"), {
        keywords: ["support", "feedback", "help", "bug", "contact"],
      }),
    );
    if (betaTester) {
      items.push(
        makeCmd("app.betaFeedback", () => setSupportMode("beta"), {
          keywords: ["beta", "feedback", "bug", "report"],
        }),
      );
    }

    if (activeSelectedTasks.length === 0 && taskPageId !== null) {
      items.push(
        makeCmd("task.toggleInfo", toggleTaskInfo, {
          title: registryText(
            actionsMap["task.toggleInfo"].activeTitle ?? actionsMap["task.toggleInfo"].title,
            lang,
          ),
          keywords: ["inspector", "details", "page", "notes"],
          contextual: true,
        }),
      );
    }

    return items;
  }, [
    activeSelectedTasks,
    beginDo,
    betaTester,
    completeMany,
    destination,
    engine,
    gotItBack,
    handleCopyTasks,
    lang,
    openDatePicker,
    openTask,
    requestBulkToggleToday,
    requestToggleToday,
    shareForTask,
    showToast,
    sidebarOpen,
    startNewTask,
    taskPageId,
    toggleDone,
    toggleTaskInfo,
    undoSnap.canUndo,
    undoStack,
  ]);

  // Keep browser tab title aligned with the active view, task page, or settings tab.
  useEffect(() => {
    if (typeof document === "undefined" || systemPreview) return;
    if (!appOpen) {
      document.title = "Septena";
      return;
    }
    if (settingsOpen) {
      const tabDef = SETTINGS_REGISTRY.desktopTabs.find((t) => t.id === settingsTab);
      const tabLabel = tabDef ? registryText(tabDef.title, lang) : registryText("Settings", lang);
      document.title = `${tabLabel} · ${registryText("Settings", lang)} — Septena`;
      return;
    }
    if (taskPageItem) {
      document.title = `${taskPageItem.task.title || registryText("Task", lang)} — Septena`;
      return;
    }
    if (destination.kind === "smart" && destination.id === "logbook" && logbookTab === "deleted") {
      document.title = `${registryText(destinationInfo("recentlyDeleted")?.title ?? "Deleted", lang)} — Septena`;
      return;
    }
    document.title = `${pageMeta.name} — Septena`;
  }, [bootPhase, destination, lang, logbookTab, pageMeta.name, settingsOpen, settingsTab, systemPreview, taskPageItem]);

  const settingsModal = (
    <>
    <PlanSheet
      open={upsellSheet !== null}
      onClose={() => setUpsellSheet(null)}
      plan={accountPlan(effectiveEntitlement, bootPhase === "signed_in")}
      upsellId={upsellSheet}
      lang={prefs.language}
      onCheckout={planPreview ? undefined : (priceId) => startWebCheckout(api, priceId)}
      isDark={isDark}
      brandHex={planBrandHex(activeFruit, isDark)}
    />
    <SettingsModal
      open={settingsOpen}
      initialTab={settingsTab}
      onTabChange={setSettingsTab}
      onClose={() => {
        setSettingsOpen(false);
      }}
      api={api}
      engine={engine}
      snapshot={syncState.snapshot}
      notSynced={syncState.notSynced}
      onClearNotSynced={() => engine.clearNotSynced()}
      coreVersion={coreVersion}
      dayISO={todayYMD}
      isDark={isDark}
      accentHex={accentHex}
      prefs={prefs}
      onChangePref={handleChangePref}
      onSignOut={() => void handleSignOut()}
      onDeleteAccount={handleDeleteAccount}
      onShowWelcomeAgain={() => void showWelcomeAgain()}
      onOpenShortcuts={() => setShortcutsOpen(true)}
      onOpenSupport={() => setSupportMode("support")}
      supportUnread={supportUnread}
      betaTester={betaTester}
      beta={betaController}
      onOpenBetaFeedback={() => setSupportMode("beta")}
      accountAvatar={accountAvatar}
      planPreview={planPreview}
      localMode={bootPhase === "local"}
      onOpenAccount={(card) => {
        setSettingsOpen(false);
        setLocalSignIn(card);
      }}
      onCalendarChanged={() => void refreshCalendarEvents(true)}
    />
    </>
  );

  if (accountSwitch) {
    return (
      <main className="min-h-screen bg-[var(--bg-canvas)]">
        <AccountSwitchDialog
          summary={accountSwitch.summary}
          language={prefs.language}
          onChoose={handleAccountSwitchChoice}
        />
      </main>
    );
  }

  if (systemPreview) {
    return (
      <SystemPreview
        initialTheme={isDark ? "dark" : "light"}
        initialAccentId={accentId}
        initialLanguage={prefs.language}
        initialPlan={planPreview ?? "free"}
        onBackToApp={() => {
          setSystemPreview(false);
          if (!appOpen && typeof window !== "undefined") {
            window.history.replaceState({}, "", "/");
          }
        }}
        onOpenLivePreview={(preset, target: LivePreviewTarget) => {
          selectPlanPreview(preset);
          setSystemPreview(false);
          if (target === "today") {
            setSettingsOpen(false);
            setTaskPageId(null);
            setDestination({ kind: "smart", id: "today" });
          } else {
            const mappedTab: SettingsTab =
              target === "devices" ? "devices_access" : target === "agents" ? "agents" : "account";
            setTaskPageId(null);
            setSettingsTab(mappedTab);
            setSettingsOpen(true);
          }
          if (!appOpen && typeof window !== "undefined") {
            window.history.replaceState({}, "", "/");
          }
        }}
      />
    );
  }

  if (bootPhase === "loading" || (bootPhase === "signed_in" && firstRunHold)) {
    return <BootSplash language={prefs.language} />;
  }

  if (bootPhase === "signed_out") {
    // Settings can open here after "Export a Backup First" (#575): the other
    // account's tasks are still on this device, ready to export.
    return (
      <>
        <SignInScreen
          api={api}
          language={prefs.language}
          isDark={isDark}
          dayISO={todayYMD}
          accountSwitchError={accountSwitchReplaceFailed ? registryText(ACCOUNT_SWITCH_FAILED_REPLACE, prefs.language) : null}
          onSignedIn={handleSignedIn}
          onStartLocal={syncState.snapshot.userId ? undefined : () => void handleStartLocal()}
        />
        <ShareProjectModal
        open={shareProject !== null}
        project={shareProject}
        api={api}
        engine={engine}
        bootPhase={bootPhase}
        welcomeName={
          typeof syncState.snapshot.settings.welcomeName === "string"
            ? syncState.snapshot.settings.welcomeName.trim()
            : ""
        }
        language={lang}
        isDark={isDark}
        onClose={() => setShareProjectId(null)}
        onOpenPlanSheet={(id) => setUpsellSheet(id)}
        onOpenAccount={(card) => setLocalSignIn(card)}
        onLeftProject={(leftId) => {
          if (destination.kind === "project" && destination.id === leftId) {
            setDestination({ kind: "smart", id: "today" });
          }
        }}
      />

      <JoinShareModal
        open={joinShareOpen}
        initialToken={pendingJoinToken}
        api={api}
        engine={engine}
        bootPhase={bootPhase}
        welcomeName={
          typeof syncState.snapshot.settings.welcomeName === "string"
            ? syncState.snapshot.settings.welcomeName.trim()
            : ""
        }
        language={lang}
        onClose={() => {
          setJoinShareOpen(false);
          setPendingJoinToken(null);
        }}
        onJoined={(result) => {
          setPendingJoinToken(null);
          const joinedProject = findProjectByShareId(engine.getState().snapshot.projects, result.shareId);
          if (joinedProject) {
            navigateTo({ kind: "project", id: joinedProject.id });
          }
        }}
        onOpenAccount={(card) => setLocalSignIn(card)}
      />

      {settingsModal}
      </>
    );
  }

  if (bootPhase === "local" && localSignIn) {
    // Local mode asked for an account (ADR 0077): the account step over the list. Back returns to it;
    // a sign-in moves this device's tasks into the account.
    return (
      <SignInScreen
        key={localSignIn}
        api={api}
        language={prefs.language}
        isDark={isDark}
        dayISO={todayYMD}
        initialCard={localSignIn}
        onClose={() => setLocalSignIn(null)}
        onSignedIn={handleSignedIn}
      />
    );
  }

  const outboxCount = syncState.snapshot.outbox.length;
  const agentsPaused = Boolean(syncState.snapshot.settings.agentsPaused);
  const hasAnyActiveTasks = syncState.snapshot.tasks.some((t) => !t.deletedAt && t.kind !== "heading");
  const todayIconColor = isColorfulAccent ? "var(--today-gold)" : "var(--accent)";

  const renderSidebarButton = (
    dest: (typeof sidebarDestinations.top)[number],
    placement: "top" | "bottom",
  ) => {
    const selected = destination.kind === "smart" && destination.id === dest.id;
    const count = smartCounts.counts[dest.id];
    const isDropOver = dropTargetSidebar === `smart:${dest.id}`;
    const destHref = destinationPath({ kind: "smart", id: dest.id });
    const unselectedInk =
      placement === "top"
        ? "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
    return (
      <a
        key={dest.id}
        href={destHref}
        onDragOver={(e) => {
          if (!draggedTaskId || dest.dropBehavior === "none") return;
          e.preventDefault();
          setDropTargetSidebar(`smart:${dest.id}`);
        }}
        onDragLeave={() => setDropTargetSidebar((p) => (p === `smart:${dest.id}` ? null : p))}
        onDrop={(e) => {
          e.preventDefault();
          void handleDropOnSidebarSmart(dest.id);
        }}
        onClick={(e) => {
          if (!isPlainLeftClick(e)) return;
          e.preventDefault();
          navigateTo({ kind: "smart", id: dest.id });
          setMobileMenuOpen(false);
        }}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
          isDropOver
            ? "ring-2 ring-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
            : selected
              ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
              : unselectedInk
        }`}
      >
        <SymbolMotion moment="listSelect" value={selected} whenTrue className="shrink-0">
        <RegistryIcon
          token={dest.icon}
          className="h-4 w-4 shrink-0"
          style={
            dest.id === "today"
              ? { color: todayIconColor }
              : dest.id === "starred"
                ? { color: isColorfulAccent ? "#f59e0b" : "var(--accent)", fill: selected ? (isColorfulAccent ? "#f59e0b" : "var(--accent)") : "none" }
                : undefined
          }
        />
        </SymbolMotion>
        <span className="flex-1 truncate text-left">{registryText(dest.title, lang)}</span>
        {count > 0 && (
          <span className="font-mono-tabular text-xs text-[var(--text-secondary)]">{count}</span>
        )}
      </a>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
        <div className="flex items-center gap-2">
          <img src="/icon.svg" alt="" className="h-6 w-6 rounded-md" />
          <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
            Septena
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setQuickFindOpen(true)}
            title={`${registryText(ACTIONS_CATALOG.actions["app.quickFind"].desktopTitle, lang)} (⌘K)`}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title={`${registryText("Keyboard Shortcuts", lang)} (⌘⇧/)`}
            className="hidden rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:inline-flex"
          >
            <Keyboard className="h-4 w-4" />
          </button>
          <a
            href={settingsPath(settingsTab)}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              setSettingsOpen(true);
            }}
            title={`${registryText("Settings", lang)} (⌘,)`}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] md:hidden"
            aria-label={registryText("Hide Sidebar", lang)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-2">
        <div
          className={`space-y-0.5 rounded-lg transition-colors ${
            dropTargetSidebar === "no-area" ? "bg-[var(--bg-selected)]" : ""
          }`}
          onDragOver={(e) => {
            if (draggedSidebarItem?.kind === "project") {
              e.preventDefault();
              setDropTargetSidebar("no-area");
            }
          }}
          onDragLeave={() => setDropTargetSidebar((p) => (p === "no-area" ? null : p))}
          onDrop={(e) => {
            if (draggedSidebarItem?.kind === "project") {
              e.preventDefault();
              const proj = projectById.get(draggedSidebarItem.id);
              setDraggedSidebarItem(null);
              setDropTargetSidebar(null);
              if (proj && proj.area) void handleMoveProjectToArea(proj, null);
            }
          }}
        >
          {sidebarDestinations.top.map((d) => renderSidebarButton(d, "top"))}
        </div>

        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
          {activeProjects
            .filter((p) => !p.area || !areaById.has(p.area))
            .map((proj, looseIdx) => {
              const projSelected = destination.kind === "project" && destination.id === proj.id;
              const isProjDrop = dropTargetSidebar === `project:${proj.id}`;
              const isMagicHere =
                magicPlusTarget?.kind === "project" &&
                magicPlusTarget.areaId === null &&
                magicPlusTarget.index === looseIdx + 1;
              const stats = projectStats.get(proj.id) ?? { done: 0, total: 0 };
              return (
                <div key={proj.id} className="relative">
                  <a
                    href={destinationPath({ kind: "project", id: proj.id })}
                    draggable
                    onDragStart={() => setDraggedSidebarItem({ kind: "project", id: proj.id })}
                    onDragEnd={() => {
                      setDraggedSidebarItem(null);
                      setDropTargetSidebar(null);
                      setMagicPlusTarget(null);
                    }}
                    onContextMenu={(e) => openProjectContextMenu(e, proj)}
                    onDragOver={(e) => {
                      if (draggedSidebarItem?.kind === "magicPlus") {
                        e.preventDefault();
                        setMagicPlusTarget({
                          kind: "project",
                          areaId: null,
                          index: looseIdx + 1,
                          label: registryText("New Project", lang),
                        });
                        return;
                      }
                      if (draggedSidebarItem?.kind === "project" && draggedSidebarItem.id !== proj.id) {
                        e.preventDefault();
                        setDropTargetSidebar(`project:${proj.id}`);
                        return;
                      }
                      if (!draggedTaskId) return;
                      e.preventDefault();
                      setDropTargetSidebar(`project:${proj.id}`);
                    }}
                    onDragLeave={() => {
                      setDropTargetSidebar((p) => (p === `project:${proj.id}` ? null : p));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggedSidebarItem?.kind === "magicPlus") {
                        setDraggedSidebarItem(null);
                        setMagicPlusTarget(null);
                        setCreatingAreaId(null);
                        setCreatingInsertIndex(looseIdx + 1);
                        setCreatingKind("project");
                        setNewContainerTitle("");
                        return;
                      }
                      if (draggedSidebarItem?.kind === "project") {
                        const moved = projectById.get(draggedSidebarItem.id);
                        setDraggedSidebarItem(null);
                        setDropTargetSidebar(null);
                        if (moved && moved.id !== proj.id) {
                          void handleMoveProjectToArea(moved, null, proj.id);
                        }
                        return;
                      }
                      void handleDropOnSidebarPlace({
                        area: null,
                        project: proj.id,
                        label: proj.title,
                      });
                    }}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      navigateTo({ kind: "project", id: proj.id });
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
                      isProjDrop
                        ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                        : projSelected
                          ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      {proj.checklistMode ? <ProjectChecklistIcon /> : <ProjectRing done={stats.done} total={stats.total} />}
                    </span>
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="truncate text-left">{proj.title}</span>
                      {renderSharedMark(proj, "h-3 w-3")}
                    </span>
                    {stats.total - stats.done > 0 && (
                      <span className="font-mono-tabular text-xs text-[var(--text-secondary)]">
                        {stats.total - stats.done}
                      </span>
                    )}
                  </a>
                  {isMagicHere && (
                    <div className="pointer-events-none flex items-center gap-1.5 py-0.5 pl-6 pr-2">
                      <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                        ○ {magicPlusTarget.label}
                      </span>
                      <div className="h-0.5 flex-1 rounded-full bg-[var(--insertion-mark)]" />
                    </div>
                  )}
                </div>
              );
            })}

          {activeAreas.map((area, areaIdx) => {
            const areaSelected = destination.kind === "area" && destination.id === area.id;
            const areaProjects = activeProjects.filter((p) => p.area === area.id);
            const isAreaDrop = dropTargetSidebar === `area:${area.id}`;
            const isMagicAreaBefore =
              magicPlusTarget?.kind === "area" && magicPlusTarget.index === areaIdx;
            const isMagicFirstProject =
              magicPlusTarget?.kind === "project" &&
              magicPlusTarget.areaId === area.id &&
              magicPlusTarget.index === 0;
            return (
              <div key={area.id} className="mb-2">
                {draggedSidebarItem?.kind === "magicPlus" && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setMagicPlusTarget({ kind: "area", index: areaIdx, label: registryText("New Area", lang) });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDraggedSidebarItem(null);
                      setMagicPlusTarget(null);
                      setCreatingAreaId(null);
                      setCreatingInsertIndex(areaIdx);
                      setCreatingKind("area");
                      setNewContainerTitle("");
                    }}
                    className="flex min-h-[14px] items-center px-1"
                  >
                    {isMagicAreaBefore && (
                      <div className="pointer-events-none flex w-full items-center gap-1.5 py-0.5">
                        <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                          • New Area
                        </span>
                        <div className="h-0.5 flex-1 rounded-full bg-[var(--insertion-mark)]" />
                      </div>
                    )}
                  </div>
                )}

                <a
                  href={destinationPath({ kind: "area", id: area.id })}
                  draggable
                  onDragStart={() => setDraggedSidebarItem({ kind: "area", id: area.id })}
                  onDragEnd={() => {
                    setDraggedSidebarItem(null);
                    setDropTargetSidebar(null);
                    setMagicPlusTarget(null);
                  }}
                  onContextMenu={(e) => openAreaContextMenu(e, area)}
                  onDragOver={(e) => {
                    if (draggedSidebarItem?.kind === "magicPlus") {
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const inTopBand = e.clientY - rect.top < rect.height * 0.35;
                      if (inTopBand) {
                        setMagicPlusTarget({ kind: "area", index: areaIdx, label: registryText("New Area", lang) });
                      } else {
                        setMagicPlusTarget({
                          kind: "project",
                          areaId: area.id,
                          index: 0,
                          label: registryText("New Project in {area}", lang, { area: area.title }),
                        });
                      }
                      return;
                    }
                    if (
                      (draggedSidebarItem?.kind === "area" && draggedSidebarItem.id !== area.id) ||
                      draggedSidebarItem?.kind === "project"
                    ) {
                      e.preventDefault();
                      setDropTargetSidebar(`area:${area.id}`);
                      return;
                    }
                    if (!draggedTaskId) return;
                    e.preventDefault();
                    setDropTargetSidebar(`area:${area.id}`);
                  }}
                  onDragLeave={() => setDropTargetSidebar((p) => (p === `area:${area.id}` ? null : p))}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedSidebarItem?.kind === "magicPlus") {
                      const target = magicPlusTarget;
                      setDraggedSidebarItem(null);
                      setMagicPlusTarget(null);
                      if (target?.kind === "area") {
                        setCreatingAreaId(null);
                        setCreatingInsertIndex(target.index);
                        setCreatingKind("area");
                      } else {
                        setCreatingAreaId(area.id);
                        setCreatingInsertIndex(0);
                        setCreatingKind("project");
                      }
                      setNewContainerTitle("");
                      return;
                    }
                    if (draggedSidebarItem?.kind === "area") {
                      const moved = areaById.get(draggedSidebarItem.id);
                      setDraggedSidebarItem(null);
                      setDropTargetSidebar(null);
                      if (moved && moved.id !== area.id) {
                        const next = activeAreas.filter((a) => a.id !== moved.id);
                        const idx = next.findIndex((a) => a.id === area.id);
                        next.splice(idx >= 0 ? idx : next.length, 0, moved);
                        void reorderAreaList(next);
                      }
                      return;
                    }
                    if (draggedSidebarItem?.kind === "project") {
                      const moved = projectById.get(draggedSidebarItem.id);
                      setDraggedSidebarItem(null);
                      setDropTargetSidebar(null);
                      if (moved && moved.area !== area.id) {
                        void handleMoveProjectToArea(moved, area.id);
                      }
                      return;
                    }
                    void handleDropOnSidebarPlace({ area: area.id, project: null, label: area.title });
                  }}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    navigateTo({ kind: "area", id: area.id });
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors ${
                    isAreaDrop
                      ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                      : areaSelected
                        ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {area.emoji ? (
                      <span className="text-[14px] leading-none">{area.emoji}</span>
                    ) : (
                      <Folder className="h-4 w-4 text-[var(--text-secondary)]" />
                    )}
                  </span>
                  <span className="flex-1 truncate text-left">{area.title}</span>
                  {(areaOpenCount.get(area.id) ?? 0) > 0 && (
                    <span className="font-mono-tabular text-xs font-normal text-[var(--text-secondary)]">
                      {areaOpenCount.get(area.id)}
                    </span>
                  )}
                </a>

                {isMagicFirstProject && (
                  <div className="pointer-events-none flex items-center gap-1.5 py-0.5 pl-6 pr-2">
                    <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                      ○ {magicPlusTarget.label}
                    </span>
                    <div className="h-0.5 flex-1 rounded-full bg-[var(--insertion-mark)]" />
                  </div>
                )}

                {areaProjects.length > 0 && (
                  <div className="mt-0.5 space-y-0.5 pl-4">
                    {areaProjects.map((proj, projIdx) => {
                      const projSelected = destination.kind === "project" && destination.id === proj.id;
                      const isProjDrop = dropTargetSidebar === `project:${proj.id}`;
                      const isMagicAfterProj =
                        magicPlusTarget?.kind === "project" &&
                        magicPlusTarget.areaId === area.id &&
                        magicPlusTarget.index === projIdx + 1;
                      const stats = projectStats.get(proj.id) ?? { done: 0, total: 0 };
                      return (
                        <div key={proj.id}>
                          <a
                            href={destinationPath({ kind: "project", id: proj.id })}
                            draggable
                            onDragStart={() => setDraggedSidebarItem({ kind: "project", id: proj.id })}
                            onDragEnd={() => {
                              setDraggedSidebarItem(null);
                              setDropTargetSidebar(null);
                              setMagicPlusTarget(null);
                            }}
                            onContextMenu={(e) => openProjectContextMenu(e, proj)}
                            onDragOver={(e) => {
                              if (draggedSidebarItem?.kind === "magicPlus") {
                                e.preventDefault();
                                setMagicPlusTarget({
                                  kind: "project",
                                  areaId: area.id,
                                  index: projIdx + 1,
                                  label: registryText("New Project in {area}", lang, { area: area.title }),
                                });
                                return;
                              }
                              if (draggedSidebarItem?.kind === "project" && draggedSidebarItem.id !== proj.id) {
                                e.preventDefault();
                                setDropTargetSidebar(`project:${proj.id}`);
                                return;
                              }
                              if (!draggedTaskId) return;
                              e.preventDefault();
                              setDropTargetSidebar(`project:${proj.id}`);
                            }}
                            onDragLeave={() =>
                              setDropTargetSidebar((p) => (p === `project:${proj.id}` ? null : p))
                            }
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggedSidebarItem?.kind === "magicPlus") {
                                setDraggedSidebarItem(null);
                                setMagicPlusTarget(null);
                                setCreatingAreaId(area.id);
                                setCreatingInsertIndex(projIdx + 1);
                                setCreatingKind("project");
                                setNewContainerTitle("");
                                return;
                              }
                              if (draggedSidebarItem?.kind === "project") {
                                const moved = projectById.get(draggedSidebarItem.id);
                                setDraggedSidebarItem(null);
                                setDropTargetSidebar(null);
                                if (moved && moved.id !== proj.id) {
                                  void handleMoveProjectToArea(moved, area.id, proj.id);
                                }
                                return;
                              }
                              void handleDropOnSidebarPlace({
                                area: proj.area ?? null,
                                project: proj.id,
                                label: proj.title,
                              });
                            }}
                            onClick={(e) => {
                              if (!isPlainLeftClick(e)) return;
                              e.preventDefault();
                              navigateTo({ kind: "project", id: proj.id });
                              setMobileMenuOpen(false);
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1 text-sm transition-colors ${
                              isProjDrop
                                ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                                : projSelected
                                  ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                              {proj.checklistMode ? <ProjectChecklistIcon /> : <ProjectRing done={stats.done} total={stats.total} />}
                            </span>
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="truncate text-left">{proj.title}</span>
                              {renderSharedMark(proj, "h-3 w-3")}
                            </span>
                            {stats.total - stats.done > 0 && (
                              <span className="font-mono-tabular text-xs text-[var(--text-secondary)]">
                                {stats.total - stats.done}
                              </span>
                            )}
                          </a>
                          {isMagicAfterProj && (
                            <div className="pointer-events-none flex items-center gap-1.5 py-0.5 pl-2 pr-2">
                              <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                                ○ {magicPlusTarget.label}
                              </span>
                              <div className="h-0.5 flex-1 rounded-full bg-[var(--insertion-mark)]" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {draggedSidebarItem?.kind === "magicPlus" && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setMagicPlusTarget({ kind: "area", index: activeAreas.length, label: registryText("New Area", lang) });
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDraggedSidebarItem(null);
                setMagicPlusTarget(null);
                setCreatingAreaId(null);
                setCreatingInsertIndex(activeAreas.length);
                setCreatingKind("area");
                setNewContainerTitle("");
              }}
              className="flex min-h-[22px] items-center px-1"
            >
              {magicPlusTarget?.kind === "area" && magicPlusTarget.index === activeAreas.length && (
                <div className="pointer-events-none flex w-full items-center gap-1.5 py-0.5">
                  <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                    • New Area
                  </span>
                  <div className="h-0.5 flex-1 rounded-full bg-[var(--insertion-mark)]" />
                </div>
              )}
            </div>
          )}

          {creatingKind && creatingKind !== "heading" ? (
            <form onSubmit={(e) => void handleCreateContainer(e)} className="mt-2 space-y-1.5 px-1">
              <input
                type="text"
                autoFocus
                value={newContainerTitle}
                maxLength={ENTITY_LIMITS.titleMax}
                onChange={(e) => setNewContainerTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setCreatingKind(null);
                    setCreatingChecklistMode(null);
                    setCreatingAreaId(null);
                    setCreatingInsertIndex(null);
                    setNewContainerTitle("");
                  }
                }}
                placeholder={creatingKind === "area" ? "New area name…" : "New project name…"}
                className="w-full rounded-lg border border-[var(--accent)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none"
              />
              {creatingKind === "project" && (
                <select
                  aria-label={registryText(SURFACES_CATALOG.checklistProjects.projectType, lang)}
                  value={creatingChecklistMode ?? ""}
                  onChange={(e) => setCreatingChecklistMode(e.target.value === "plain" ? "plain" : null)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] outline-none"
                >
                  <option value="">{registryText(SURFACES_CATALOG.checklistProjects.project, lang)}</option>
                  <option value="plain">{registryText(SURFACES_CATALOG.checklistProjects.checklist, lang)}</option>
                </select>
              )}
              {creatingKind === "project" && activeAreas.length > 0 && (
                <select
                  aria-label={registryText("Area", lang)}
                  value={creatingAreaId ?? ""}
                  onChange={(e) => setCreatingAreaId(e.target.value || null)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] outline-none"
                >
                  <option value="">{registryText("No Area", lang)}</option>
                  {activeAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.emoji ? `${a.emoji} ` : ""}
                      {a.title}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingKind(null);
                    setCreatingAreaId(null);
                    setCreatingInsertIndex(null);
                    setNewContainerTitle("");
                  }}
                  className="rounded px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  {registryText("Cancel", lang)}
                </button>
                <button
                  type="submit"
                  disabled={!newContainerTitle.trim()}
                  className="rounded bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-medium text-white disabled:opacity-40"
                >
                  {registryText("Create", lang)}
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-2 flex items-center gap-1 px-1.5 text-[11px] text-[var(--text-secondary)]">
              <button
                type="button"
                draggable
                title={registryText("Tap for a new task. Hold for more. Drag onto a place in the list.", lang)}
                onDragStart={() => {
                  window.clearTimeout(magicHold.current.timer);
                  setDraggedSidebarItem({ kind: "magicPlus" });
                }}
                onDragEnd={() => {
                  setDraggedSidebarItem(null);
                  setMagicPlusTarget(null);
                }}
                onPointerDown={(e) => {
                  magicHold.current.held = false;
                  if (e.button !== 0) return;
                  magicHold.current.x = e.clientX;
                  magicHold.current.y = e.clientY;
                  const button = e.currentTarget;
                  magicHold.current.timer = window.setTimeout(() => {
                    magicHold.current.held = true;
                    openMagicMenu(button);
                  }, 450);
                }}
                onPointerMove={(e) => {
                  const { x, y } = magicHold.current;
                  if (Math.hypot(e.clientX - x, e.clientY - y) > 8) window.clearTimeout(magicHold.current.timer);
                }}
                onPointerUp={() => window.clearTimeout(magicHold.current.timer)}
                onPointerLeave={() => window.clearTimeout(magicHold.current.timer)}
                onPointerCancel={() => window.clearTimeout(magicHold.current.timer)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  window.clearTimeout(magicHold.current.timer);
                  openMagicMenu(e.currentTarget);
                }}
                onClick={(e) => {
                  window.clearTimeout(magicHold.current.timer);
                  if (magicHold.current.held) {
                    // The release after a hold: keep the menu open.
                    e.stopPropagation();
                    magicHold.current.held = false;
                    return;
                  }
                  setMobileMenuOpen(false);
                  startNewTask();
                }}
                style={{ WebkitTouchCallout: "none" }}
                className="inline-flex select-none items-center gap-1.5 rounded-full px-2 py-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                  <Plus className="h-3 w-3" />
                </span>
                {registryText(ACTIONS_CATALOG.actions["app.newTask"].title, lang)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingAreaId(null);
                  setCreatingInsertIndex(null);
                  setCreatingKind("area");
                  setNewContainerTitle("");
                }}
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderPlus className="h-3 w-3" />
                {registryText("Area", lang)}
              </button>
              <button
                type="button"
                title={registryText(ACTIONS_CATALOG.actions["sidebar.joinShared"].title, lang)}
                aria-label={registryText(ACTIONS_CATALOG.actions["sidebar.joinShared"].title, lang)}
                onClick={() => {
                  setPendingJoinToken(null);
                  setJoinShareOpen(true);
                }}
                className="ml-auto inline-flex items-center rounded p-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RegistryIcon token={ACTIONS_CATALOG.actions["sidebar.joinShared"].icon} className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {sidebarDestinations.bottom.length > 0 && (
          <div className="mt-4 space-y-0.5 border-t border-[var(--border-subtle)] pt-3">
            {sidebarDestinations.bottom.map((d) => renderSidebarButton(d, "bottom"))}
          </div>
        )}
      </nav>

      <div className="border-t border-[var(--border-subtle)] p-3 text-xs">
        {bootPhase === "local" ? (
        // Local mode (ADR 0077): nothing syncs, so the footer says where the tasks are and offers sign-in.
        <div className="mb-1 flex items-center justify-between gap-2 text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5 truncate">
            <HardDrive className="h-3.5 w-3.5" />
            <span>{registryText(PLAN_UI.status.device, prefs.language)}</span>
          </span>
          <button
            type="button"
            onClick={() => setLocalSignIn("account")}
            className="rounded px-1.5 py-0.5 font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
          >
            {registryText(PLAN_UI.noAccount.signIn, prefs.language)}
          </button>
        </div>
        ) : (
        <div className="mb-1 flex items-center justify-between gap-2 text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5 truncate">
            {!syncState.online ? (
              <>
                <CloudOff className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-amber-600 dark:text-amber-400">
                  Offline{outboxCount > 0 ? ` · ${outboxCount} queued` : ""}
                </span>
              </>
            ) : syncState.syncing ? (
              <>
                <SymbolMotion moment="syncActive" active>
                  <RefreshCw className="h-3.5 w-3.5" />
                </SymbolMotion>
                <span>{registryText("Syncing…", lang)}</span>
              </>
            ) : outboxCount > 0 ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 text-amber-500" />
                <span>{outboxCount} pending</span>
              </>
            ) : (
              <>
                <Wifi className={`h-3.5 w-3.5 ${syncState.liveConnected ? "text-emerald-500" : ""}`} />
                <span>{registryText(syncState.liveConnected ? "Live" : "Synced", lang)}</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => void engine.syncNow()}
            disabled={!syncState.online || syncState.syncing}
            className="rounded px-1.5 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {registryText("Sync", lang)}
          </button>
        </div>
        )}
        <div className="font-mono-tabular flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
          <span>rev {syncState.snapshot.cursor}</span>
          <span>core {coreVersion}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)]">
      {/* Desktop sidebar */}
      {sidebarOpen && (
        <aside className="hidden w-60 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] md:block">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile sidebar drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="w-64 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-xl">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label={registryText("Hide Sidebar", lang)}
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/30"
          />
        </div>
      )}

      {/* Main list column */}
      <main ref={mainRef} className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Procedural Header Wash backdrop synced with Apple/Android (ADR 0019) */}
        <HeaderWash
          style={canvasTexture}
          isDark={isDark}
          accentHex={accentHex}
          intensity={textureIntensity}
          motion={textureMotion}
          dayISO={todayYMD}
          projectId={destination.kind === "project" ? destination.id : null}
          fadeHeight={240}
        />

        <header
          className={`relative z-10 flex flex-wrap items-center gap-3 px-4 py-3 md:px-10 md:py-5 ${
            canvasTexture === "none" ? "border-b border-[var(--border-subtle)]/70" : ""
          }`}
        >
          {/* Phone top bar (docs/PAGE_CHROME_SPEC.md): the registry topBar decides the buttons,
              their groups and when each shows. Wide layouts keep the toolbar below. */}
          {(() => {
            // The web app's lists home is the drawer, so every page is a `list`
            // screen and Back opens the drawer.
            const onHome = destination.kind === "smart" && destination.id === "today";
            const screen = TOP_BAR.screens.find((entry) => entry.screen === "list");
            if (!screen) return null;
            const moreItems: ContextMenuEntry[] = [];
            if (currentListSortKey !== null) {
              moreItems.push({
                kind: "submenu",
                icon: LIST_SORT_SURFACE.icon,
                label: registryText(LIST_SORT_SURFACE.menuTitle, lang),
                items: listSortOptions().map((option) => ({
                  kind: "item" as const,
                  label: registryText(option.title, lang),
                  checked: option.value === currentListSort,
                  onSelect: () => setListSort(option.value),
                })),
              });
            }
            if (destination.kind === "area" || destination.kind === "project") {
              moreItems.push({
                kind: "item",
                label: registryText("Notes", lang),
                checked: showContainerNotes,
                onSelect: () => setShowContainerNotes((v) => !v),
              });
            }
            if (destination.kind === "area") {
              const areaId = destination.id;
              moreItems.push({
                kind: "item",
                icon: ACTIONS_CATALOG.actions["area.newProject"].icon,
                label: registryText(ACTIONS_CATALOG.actions["area.newProject"].title, lang),
                onSelect: () => startNewProjectInArea(areaId),
              });
            }
            if (destination.kind === "project") {
              moreItems.push({
                kind: "item",
                icon: ACTIONS_CATALOG.actions["section.new"].icon,
                label: registryText(ACTIONS_CATALOG.actions["section.new"].title, lang),
                onSelect: () => {
                  setCreatingKind("heading");
                  setNewContainerTitle("");
                },
              });
            }
            if (destination.kind === "smart" && destination.id === "logbook") {
              moreItems.push({
                kind: "item",
                label: registryText(logbookTab === "deleted" ? "Logbook" : "Deleted", lang),
                onSelect: () => setLogbookTab(logbookTab === "deleted" ? "completed" : "deleted"),
              });
              if (logbookTab === "deleted" && visibleTasks.length > 0) {
                moreItems.push({
                  kind: "item",
                  destructive: true,
                  label: registryText("Empty Trash", lang),
                  onSelect: () => {
                    if (
                      window.confirm(
                        `${registryText("Delete all {count} deleted tasks permanently?", lang, { count: visibleTasks.length })} ${registryText("You can’t undo this.", lang)}`,
                      )
                    ) {
                      leave.noteGesture(visibleTasks.map((v) => v.task.id));
                      void engine.purgeDeletedTasks(visibleTasks.map((v) => v.task));
                    }
                  },
                });
              }
            }
            if (destination.kind === "smart" && destination.id === "review") {
              moreItems.push({
                kind: "item",
                label: registryText(agentsPaused ? "Agents paused" : "Pause all agents", lang),
                onSelect: () => void engine.setSetting("agentsPaused", !agentsPaused),
              });
            }
            // The web app has no Magic Plus orb, so Quick Add lives in More on a phone.
            moreItems.push({
              kind: "item",
              icon: "action.add",
              label: registryText("Quick Add", lang),
              onSelect: () => {
                setQuickAddInitial({
                  today: onHome,
                  area: destination.kind === "area" ? destination.id : null,
                  project: destination.kind === "project" ? destination.id : null,
                });
                setQuickAddOpen(true);
              },
            });
            const shows = (when: string) =>
              when === "always" || (when === "pageActions" && moreItems.length > 0) || (when === "openStarred" && hasOpenStarred);
            const labels: Record<string, string> = {
              settings: registryText("Settings", lang),
              back: registryText(ACTIONS_CATALOG.actions["app.goBack"].title, lang),
              more: registryText("More", lang),
              star: registryText("Starred", lang),
              search: registryText(ACTIONS_CATALOG.actions["app.quickFind"].desktopTitle, lang),
            };
            const press = (button: string, e: React.MouseEvent<HTMLButtonElement>) => {
              if (button === "settings") setSettingsOpen(true);
              else if (button === "back") setMobileMenuOpen(true);
              else if (button === "search") setQuickFindOpen(true);
              else if (button === "star") setStarredOnly((v) => !v);
              else if (button === "more") {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setContextMenu({ x: Math.max(8, rect.right - 200), y: rect.bottom + 4, items: moreItems });
              }
            };
            const renderGroups = (groups: ReadonlyArray<ReadonlyArray<string>>) =>
              groups.map((group, gi) => {
                const buttons = TOP_BAR.items.filter((item) => group.includes(item.button) && shows(item.when));
                if (buttons.length === 0) return null;
                return (
                  <div key={gi} className="flex items-center rounded-full bg-[var(--bg-hover)] px-1">
                    {group
                      .map((id) => buttons.find((item) => item.button === id))
                      .filter((item): item is (typeof buttons)[number] => item !== undefined)
                      .map((item) => (
                        <button
                          key={item.button}
                          type="button"
                          aria-label={labels[item.button]}
                          aria-haspopup={item.button === "more" ? "menu" : undefined}
                          aria-pressed={item.button === "star" ? starredOnly : undefined}
                          onClick={(e) => press(item.button, e)}
                          className={`rounded-full p-2 hover:text-[var(--text-primary)] ${
                            item.button === "star" && starredOnly ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"
                          }`}
                        >
                          <RegistryIcon
                            token={item.icon}
                            className="h-4 w-4"
                            fill={item.button === "star" && starredOnly ? "currentColor" : "none"}
                          />
                        </button>
                      ))}
                  </div>
                );
              });
            return (
              <div className="flex w-full basis-full items-center justify-between gap-2 md:hidden">
                <div className="flex items-center gap-2">{renderGroups(screen.leading)}</div>
                <div className="flex items-center gap-2">{renderGroups(screen.trailing)}</div>
              </div>
            );
          })()}
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={`${registryText("Show / Hide Sidebar", lang)} (⌃⌘S)`}
            className="hidden rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:inline-flex"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex-1">
            {pageMeta.subtitle && (
              <p className="text-xs font-medium text-[var(--text-secondary)]">{pageMeta.subtitle}</p>
            )}
            <div className="flex items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                {pageMeta.title}
              </h1>
              {destination.kind === "project" && (() => {
                const proj = projectById.get(destination.id);
                const share = projectShareOf(proj);
                if (!proj || !share) return null;
                const shown = share.members.slice(0, 3);
                const extra = share.members.length - shown.length;
                const label = shareMembersLabel(share, lang);
                return (
                  <button
                    type="button"
                    title={label}
                    aria-label={label}
                    onClick={() => setShareProjectId(proj.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full py-0.5 pl-0.5 pr-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    <span className="inline-flex items-center -space-x-1.5">
                      {shown.map((member) => (
                        <MemberAvatar key={member.id} api={api} share={share} member={member} isDark={isDark} size={22} />
                      ))}
                    </span>
                    {extra > 0 && (
                      <span className="font-mono-tabular text-[11px] font-medium text-[var(--text-secondary)]">
                        {`+${extra}`}
                      </span>
                    )}
                  </button>
                );
              })()}
            </div>
            {currentListSort !== "manual" && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{sortedByLine(currentListSort, lang)}</p>
            )}
          </div>

          <div className="hidden items-center gap-2 text-xs md:flex">
            <button
              type="button"
              onClick={() => {
                setQuickAddInitial({
                  today: destination.kind === "smart" && destination.id === "today",
                  area: destination.kind === "area" ? destination.id : null,
                  project: destination.kind === "project" ? destination.id : null,
                });
                setQuickAddOpen(true);
              }}
              title={`${registryText("Quick Add", lang)} (⌘I)`}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 font-medium hover:opacity-90"
              style={{ color: "var(--accent-check)" }}
            >
              <SymbolMotion moment="magicPlus" value={quickAddOpen} whenTrue>
                <Plus className="h-3.5 w-3.5" />
              </SymbolMotion>
              <span className="hidden sm:inline">{registryText("Quick Add", lang)}</span>
            </button>

            {destination.kind === "smart" && destination.id === "logbook" && (
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 p-0.5">
                <a
                  href="/logbook"
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    setLogbookTab("completed");
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    logbookTab === "completed"
                      ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {registryText("Logbook", lang)}
                </a>
                <a
                  href="/logbook/deleted"
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    setLogbookTab("deleted");
                  }}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                    logbookTab === "deleted"
                      ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <Trash2 className="h-3 w-3" />
                  {registryText("Deleted", lang)}
                  {smartCounts.deletedCount > 0 && (
                    <span className="font-mono-tabular text-[11px] opacity-75">
                      {smartCounts.deletedCount}
                    </span>
                  )}
                </a>
              </div>
            )}

            {destination.kind === "smart" &&
              destination.id === "logbook" &&
              logbookTab === "deleted" &&
              visibleTasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `${registryText("Delete all {count} deleted tasks permanently?", lang, { count: visibleTasks.length })} ${registryText("You can’t undo this.", lang)}`,
                      )
                    ) {
                      leave.noteGesture(visibleTasks.map((v) => v.task.id));
                      void engine.purgeDeletedTasks(visibleTasks.map((v) => v.task));
                    }
                  }}
                  className="rounded-lg border border-[var(--overdue-red)]/30 px-2.5 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
                >
                  {registryText("Empty Trash", lang)}
                </button>
              )}

            {currentListSortKey !== null && (
              <button
                type="button"
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setContextMenu({
                    x: rect.left,
                    y: rect.bottom + 4,
                    items: listSortOptions().map((option) => ({
                      kind: "item" as const,
                      label: registryText(option.title, lang),
                      checked: option.value === currentListSort,
                      onSelect: () => setListSort(option.value),
                    })),
                  });
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                  currentListSort !== "manual"
                    ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <RegistryIcon token={LIST_SORT_SURFACE.icon} className="h-3 w-3" />
                {registryText(LIST_SORT_SURFACE.menuTitle, lang)}
              </button>
            )}

            {(destination.kind === "area" || destination.kind === "project") && (
              <button
                type="button"
                onClick={() => setShowContainerNotes((v) => !v)}
                className={`rounded-lg px-2.5 py-1 font-medium ${
                  showContainerNotes
                    ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {registryText("Notes", lang)}
              </button>
            )}

            {/* Area page: a visible New Project (#706). Same creator as the sidebar's. */}
            {destination.kind === "area" && (
              <button
                type="button"
                onClick={() => startNewProjectInArea(destination.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3 w-3" />
                {registryText(ACTIONS_CATALOG.actions["area.newProject"].title, prefs.language)}
              </button>
            )}

            {destination.kind === "project" && (
              <>
                <button
                  type="button"
                  onClick={() => setShareProjectId(destination.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RegistryIcon token={ACTIONS_CATALOG.actions["project.share"].icon} className="h-3.5 w-3.5" />
                  {registryText(ACTIONS_CATALOG.actions["project.share"].title, lang)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingKind("heading");
                    setNewContainerTitle("");
                  }}
                  className="rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  + Section
                </button>
              </>
            )}

            {destination.kind === "smart" && destination.id === "review" && (
              <button
                type="button"
                onClick={() => void engine.setSetting("agentsPaused", !agentsPaused)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium ${
                  agentsPaused
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <PauseCircle className="h-3.5 w-3.5" />
                {registryText(agentsPaused ? "Agents paused" : "Pause all agents", lang)}
              </button>
            )}
          </div>
        </header>

        <div
          data-inline-dim-root=""
          className="relative z-10 flex-1 overflow-y-auto px-4 py-4 md:px-10 md:py-6"
          // An open inline editor fades the rest of the list (globals.css); a
          // click anywhere else in the list folds it and does nothing else, as
          // on Apple and Android. Clicks from portals (menus the editor opens)
          // reach here through the React tree but sit outside this DOM node.
          onClickCapture={(e) => {
            if (expandedTaskId === null) return;
            const target = e.target as Element;
            if (!e.currentTarget.contains(target)) return;
            if (target.closest("[data-inline-open]")) return;
            e.preventDefault();
            e.stopPropagation();
            collapseInlineTask();
          }}
        >
          <div className="mx-auto max-w-2xl pb-16">
            {/* The Do notice (docs/DO_SPEC.md §5): one line at the top of every list. */}
            {doing && !doFullHere ? (
              <Arrival live={arrivalsLive}>
                <DoNotice
                  doing={doing}
                  lang={lang}
                  onOpenMenu={(e) => {
                    const state = doing;
                    // Read the anchor now: React clears currentTarget once this handler returns.
                    const laterAnchor = anchorOf(e.currentTarget);
                    const item = (id: "do.done" | "do.stop" | "do.later" | "do.here" | "do.confirm", onSelect: () => void): ContextMenuEntry => ({
                      kind: "item",
                      label: registryText(ACTIONS_CATALOG.actions[id].title, lang),
                      icon: ACTIONS_CATALOG.actions[id].icon,
                      onSelect,
                    });
                    // surface-part: doing.noticeDone doing.noticeStop
                    const done = item("do.done", () => void doDone(state, false));
                    const stop = item("do.stop", () => void doStop(state));
                    setContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      items: state.isStale
                        ? [done, stop, item("do.confirm", () => void engine.confirmDo(state.sessionId))]
                        : [
                            done,
                            stop,
                            // surface-part: doing.noticeLater
                            item("do.later", () =>
                              setDatePicker({
                                attribute: "when",
                                taskIds: [state.taskId],
                                anchor: laterAnchor,
                                doSessionId: state.sessionId,
                                doStartedMs: state.startedMs,
                              }),
                            ),
                            { kind: "divider" },
                            // surface-part: doing.noticeDoHere
                            item("do.here", () => setFullDoSession(state.sessionId)),
                          ],
                    });
                  }}
                />
              </Arrival>
            ) : !doing && doNeedsYouCount > 0 ? (
              <Arrival live={arrivalsLive}>
                <DoNeedsYouNotice
                  count={doNeedsYouCount}
                  lang={lang}
                  onOpenReview={() => {
                    setDoEnded(null);
                    navigateTo({ kind: "smart", id: "review" });
                  }}
                  onDismiss={() => setDoEnded(null)}
                />
              </Arrival>
            ) : null}
            {/* The Weekly Reflection on the Logbook; a tap opens the Logbook Rhythm (docs/USER_STATS_SPEC.md §6). */}
            {reflection && destination.kind === "smart" && destination.id === "logbook" && logbookTab === "completed" && (
              <LogbookRhythmCard reflection={reflection} statDays={statDays} today={todayYMD} language={lang} />
            )}

            {/* The beta card (docs/BETA_ONBOARDING_SPEC.md §7.7): at the top of
                Today with the checklist inside, until Not now closes it. */}
            {destination.kind === "smart" && destination.id === "today" && beta && beta.cardDismissedAt == null && (
              <Arrival live={arrivalsLive}>
                <BetaCard controller={betaController} />
              </Arrival>
            )}

            {destination.kind === "smart" && destination.id === "today" && dayOne && (
              <Arrival live={arrivalsLive}>
                <p className="mb-3 text-xs text-[var(--text-secondary)]">{registryText(FIRST_RUN.todayCue, lang)}</p>
              </Arrival>
            )}

            {/* Due Timed Reminder Banner */}
            {dueReminderTask && (
              <Arrival live={arrivalsLive}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-elevated)] px-4 py-2.5 text-xs shadow-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <Bell className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    Reminder: {dueReminderTask.title}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openTask(dueReminderTask, "page")}
                    className="rounded-md bg-[var(--bg-hover)] px-2 py-1 font-medium text-[var(--text-primary)]"
                  >
                    {registryText("Open", lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void engine.snoozeTaskReminder(
                        dueReminderTask,
                        new Date(Date.now() + 15 * 60_000).toISOString(),
                      )
                    }
                    className="rounded-md bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    +15m
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void engine.snoozeTaskReminder(
                        dueReminderTask,
                        new Date(Date.now() + 60 * 60_000).toISOString(),
                      )
                    }
                    className="rounded-md bg-[var(--bg-hover)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    +1h
                  </button>
                  <button
                    type="button"
                    onClick={() => void engine.dismissTaskReminder(dueReminderTask)}
                    className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {registryText("Dismiss", lang)}
                  </button>
                </div>
              </div>
              </Arrival>
            )}

            {/* Weekly sweep prompt on Today, on the sweep day only (docs/TASK_FADE_SPEC.md §5) */}
            {destination.kind === "smart" && destination.id === "today" && sweepDue && (
              <Arrival live={arrivalsLive}>
              <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2.5">
                  <RegistryIcon
                    token={WEEKLY_SWEEP_NOTICE.icon}
                    className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
                  />
                  <span className="text-[var(--text-secondary)]">
                    <strong className="font-medium text-[var(--text-primary)]">
                      {registryText(WEEKLY_SWEEP_NOTICE.title.other, lang, { count: sweepCandidates.length })}
                    </strong>{" "}
                    {registryText(WEEKLY_SWEEP_NOTICE.detail, lang)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSweepTasks(sweepCandidates)}
                    className="rounded-md bg-[var(--bg-selected)] px-2.5 py-1 font-medium text-[var(--text-primary)]"
                  >
                    {registryText(WEEKLY_SWEEP_NOTICE.primaryTitle, lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => void engine.setSetting("fadeSweepDismissedOn", sweepAnchorDay(new Date()))}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    aria-label={registryText(SURFACES_CATALOG.notices.dismissTitle, lang)}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              </Arrival>
            )}

            {/* The Get started checklist is retired (#812): the starter project's real tasks teach the same
                steps. The synced getStartedDismissed key stays for older clients. */}

            {destination.kind === "smart" && destination.id === "review" && (
              <ReviewHistory
                lang={lang}
                api={api}
                open={setTaskPageId}
                onReopened={() => void engine.syncNow()}
              />
            )}

            {agentsPaused &&
              destination.kind === "smart" &&
              destination.id === "review" && (
                <div className="mb-4 flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <span>{registryText("All agents are paused. Connected agents cannot claim or edit tasks.", lang)}</span>
                  <button
                    type="button"
                    onClick={() => void engine.setSetting("agentsPaused", false)}
                    className="font-semibold underline"
                  >
                    {registryText("Resume", lang)}
                  </button>
                </div>
              )}

            {syncState.lastError && (
              <Arrival live={arrivalsLive}>
              <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                <span>{syncState.lastError}</span>
                {/* Get help: the support door, with the request id of the failed call (feedback standard §2). */}
                <button type="button" onClick={() => setSupportMode("support")} className="shrink-0 font-semibold underline">
                  {supportCopy("getHelp", lang)}
                </button>
              </div>
              </Arrival>
            )}

            {/* A plan limit the server named (HTTP 402): its registry line and the
                plan sheet one click away. A quiet line, never a modal (spec §3.2). */}
            {effectiveSyncUpsell && upsellMoment(effectiveSyncUpsell) && (
              <Arrival live={arrivalsLive}>
                <PlanUpsellBanner
                  moment={upsellMoment(effectiveSyncUpsell)!}
                  lang={lang}
                  onSeePlan={() => setUpsellSheet(effectiveSyncUpsell)}
                />
              </Arrival>
            )}

            {syncState.notSynced.length > 0 && (
              <Arrival live={arrivalsLive}>
              <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-[var(--overdue-red)]/30 bg-[var(--overdue-red)]/10 px-3.5 py-2 text-xs text-[var(--overdue-red)]">
                {(() => {
                  // A ceiling refusal (ADR 0092) shows the registry prompt
                  // `taskLimit` or `ceilingReached`, not the raw reason.
                  const last = syncState.notSynced[syncState.notSynced.length - 1];
                  const ceiling = ceilingNotice(last.reason, last.limit, lang);
                  return ceiling ? (
                    <span>
                      <span className="font-medium">{ceiling.title}</span> {ceiling.message}
                    </span>
                  ) : (
                    <span>
                      {syncState.notSynced.length} change(s) could not be synced:{" "}
                      {last.reason}
                    </span>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => engine.clearNotSynced()}
                  className="shrink-0 font-medium underline"
                >
                  {registryText("Dismiss", lang)}
                </button>
              </div>
              </Arrival>
            )}

            {/* Agent notes proposal card (ADR 0012, docs/PROJECT_NOTES_SPEC.md §6, #1024) */}
            {(destination.kind === "area" || destination.kind === "project") && (() => {
              const container =
                destination.kind === "area"
                  ? areaById.get(destination.id)
                  : projectById.get(destination.id);
              const proposal = container?.notesProposal;
              if (!proposal) return null;
              const currentNotes = showContainerNotes
                ? containerNotesDraft
                : destination.kind === "area"
                  ? (areaById.get(destination.id)?.context ?? "")
                  : (projectById.get(destination.id)?.notes ?? "");
              return (
                <NotesProposalCard
                  proposal={proposal}
                  currentNotes={currentNotes}
                  lang={lang}
                  onAccept={() => void handleAcceptNotesProposal()}
                  onReject={() => void handleRejectNotesProposal()}
                />
              );
            })()}

            {/* Area / Project Notes (ADR 0012: brief + ## Log) */}
            {showContainerNotes && (destination.kind === "area" || destination.kind === "project") && (
              <div className="mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3.5">
                <p className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  {registryText(destination.kind === "project" ? "Project notes and agent brief" : "Area notes", lang)}
                </p>
                <textarea
                  value={containerNotesDraft}
                  maxLength={ENTITY_LIMITS.notesMax}
                  onChange={(e) => setContainerNotesDraft(e.target.value)}
                  onBlur={() => {
                    const normalized = containerNotesDraft.trim() ? containerNotesDraft : null;
                    if (destination.kind === "area") {
                      const area = areaById.get(destination.id);
                      if (area && normalized !== (area.context ?? null)) {
                        void engine.updateArea(area, { context: normalized });
                      }
                    } else if (destination.kind === "project") {
                      const proj = projectById.get(destination.id);
                      if (proj && normalized !== (proj.notes ?? null)) {
                        void engine.updateProject(proj, { notes: normalized });
                      }
                    }
                  }}
                  rows={5}
                  placeholder={registryText(SURFACES_CATALOG.placeNotes[destination.kind === "area" ? "areaPlaceholder" : "projectPlaceholder"].title, lang)}
                  className="w-full resize-y bg-transparent text-sm leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                />
                <CodeBlocksCopyStrip text={containerNotesDraft} lang={lang} />
              </div>
            )}

            {/* Inline Section (heading) creator for Projects */}
            {creatingKind === "heading" && destination.kind === "project" && (
              <form onSubmit={(e) => void handleCreateContainer(e)} className="mb-3 flex gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newContainerTitle}
                  maxLength={ENTITY_LIMITS.titleMax}
                  onChange={(e) => setNewContainerTitle(e.target.value)}
                  placeholder={registryText("Section title…", lang)}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--accent)] bg-[var(--bg-elevated)] px-3 py-1.5 text-sm outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium"
                  style={{ color: "var(--accent-check)" }}
                >
                  {registryText("Add", lang)}
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingKind(null)}
                  className="rounded-lg bg-[var(--bg-hover)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                >
                  {registryText("Cancel", lang)}
                </button>
              </form>
            )}

            {/* Person filter strip on shared projects (PROJECT_SHARING_SPEC §8) */}
            {destination.kind === "project" && filterBarShown && (() => {
              const share = projectShareOf(projectById.get(destination.id));
              if (!share || share.members.length === 0) return null;
              const orderedMembers = [
                ...share.members.filter((m) => m.id === share.me),
                ...share.members.filter((m) => m.id !== share.me),
              ];
              return (
                <div className="mb-3 flex flex-wrap items-center gap-1.5 px-1 text-xs">
                  <RegistryIcon token="action.assign" className="h-3 w-3 text-[var(--text-secondary)]" />
                  {assigneeFilter !== null && (
                    <button
                      type="button"
                      onClick={() => setAssigneeFilter(null)}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      All <X className="h-3 w-3" />
                    </button>
                  )}
                  {orderedMembers.map((member) => {
                    const active = assigneeFilter === member.id;
                    const label = member.id === share.me ? sharingCopy("you", lang) : member.name;
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => setAssigneeFilter(active ? null : member.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2.5 transition-colors ${
                          active
                            ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                            : "bg-[var(--bg-pill)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <MemberAvatar api={api} share={share} member={member} isDark={isDark} size={18} />
                        {label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setAssigneeFilter(assigneeFilter === "" ? null : "")}
                    className={`rounded-full px-2.5 py-0.5 transition-colors ${
                      assigneeFilter === ""
                        ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                        : "bg-[var(--bg-pill)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {sharingCopy("nobody", lang)}
                  </button>
                </div>
              );
            })()}

            {/* Tag filter strip — progressive disclosure (only tags present in this list) */}
            {availableTagsInList.length > 0 &&
              filterBarShown &&
              !(destination.kind === "smart" && destination.id === "logbook") && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5 px-1 text-xs">
                  <Tag className="h-3 w-3 text-[var(--text-secondary)]" />
                  {tagFilterId && (
                    <button
                      type="button"
                      onClick={() => setTagFilterId(null)}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-pill)] px-2.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      All <X className="h-3 w-3" />
                    </button>
                  )}
                  {availableTagsInList.map((t) => {
                    const active = tagFilterId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTagFilterId(active ? null : t.id)}
                        className={`rounded-full px-2.5 py-0.5 transition-colors ${
                          active
                            ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                            : "bg-[var(--bg-pill)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}

            {/* Inline Quick-Add Composer — aligned on the same 22px leading axis as task checkboxes */}
            {/* Shown where a new task lands in this list (registry newTaskTarget "here" or
                "tomorrow"); a "today" list sends N and New Task to Today instead. */}
            {newTaskTarget !== "today" && (
              <form
                id="quick-add-composer"
                onSubmit={(e) => void handleQuickAddInline(e)}
                className={`${checklistView && composerTitle.trim() ? "mb-2" : "mb-5"} flex items-center gap-2.5 rounded-[14px] border border-[var(--border-subtle)]/75 px-3 py-2.5 focus-within:border-[var(--accent)] ${
                  canvasTexture !== "none"
                    ? "bg-[var(--bg-card-glass)] backdrop-blur-md"
                    : "bg-[var(--bg-card)]"
                }`}
              >
                <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[var(--text-secondary)]">
                  <Plus className="h-[17px] w-[17px]" />
                </span>
                <input
                  ref={composerRef}
                  type="text"
                  value={composerTitle}
                  maxLength={ENTITY_LIMITS.titleMax}
                  onChange={(e) => setComposerTitle(e.target.value)}
                  placeholder={registryText("New task in {name}… (press N)", lang, { name: pageMeta.name })}
                  className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                />
                {composerTitle.trim() && !checklistView && (
                  <button
                    type="submit"
                    className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-medium hover:opacity-90"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {registryText("Add", lang)}
                  </button>
                )}
              </form>
            )}

            {/* Checklist add-field suggestions (#860): a checked match reopens that row,
                an active match is On list, and the last choice adds the typed text. */}
            {newTaskTarget !== "today" && checklistView && composerTitle.trim() && (
              <div role="listbox" aria-label={registryText(SURFACES_CATALOG.checklistProjects.addItem, lang)} className={`mb-5 ${taskCardClass}`}>
                {checklistView.layout.matches.flatMap((id) => {
                  const row = checklistView.byId.get(id);
                  if (!row) return [];
                  const checked = row.status === CHECKLIST_CHECKED;
                  const group = row.heading ? checklistView.byId.get(row.heading)?.title : undefined;
                  const detail = checked ? group : registryText(SURFACES_CATALOG.checklistProjects.onList, lang);
                  return [
                    <button
                      key={id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      disabled={!checked}
                      onClick={() => void reopenChecklistMatch(row)}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] enabled:hover:bg-[var(--bg-selected)] disabled:text-[var(--text-secondary)]"
                    >
                      <span className="truncate">{row.title}</span>
                      {detail && <span className="shrink-0 text-[13px] text-[var(--text-secondary)]">· {detail}</span>}
                    </button>,
                  ];
                })}
                <button
                  type="submit"
                  form="quick-add-composer"
                  role="option"
                  aria-selected={false}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[15px] font-medium text-[var(--accent)] hover:bg-[var(--bg-selected)]"
                >
                  {registryText(SURFACES_CATALOG.checklistProjects.addTyped, lang, { title: composerTitle.trim() })}
                </button>
              </div>
            )}

            {/* Area page: the project card above the area's own tasks (#864),
                as AreaDetailView and Android draw it. One row per active project
                in sidebar order, then the "New Project" line (#706). Always
                shown, so the line is there before the first project. */}
            {destination.kind === "area" && (
              <section aria-label={registryText(AREA_PROJECTS_HEADING, lang)} className="pb-5">
                {renderSectionHeader({ title: registryText(AREA_PROJECTS_HEADING, lang) })}
                <div className={taskCardClass}>
                  {areaPageProjects.map((proj) => {
                    const stats = projectStats.get(proj.id) ?? { done: 0, total: 0 };
                    const open = stats.total - stats.done;
                    const selected = selectedNavRowId === `project:${proj.id}`;
                    return (
                      <a
                        key={proj.id}
                        href={destinationPath({ kind: "project", id: proj.id })}
                        aria-current={selected ? "true" : undefined}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          navigateTo({ kind: "project", id: proj.id });
                        }}
                        onContextMenu={(e) => openProjectContextMenu(e, proj)}
                        className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-[15px] text-[var(--text-primary)] transition-colors ${
                          selected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
                          {proj.checklistMode ? <ProjectChecklistIcon /> : <ProjectRing done={stats.done} total={stats.total} />}
                        </span>
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className="truncate font-semibold">{proj.title}</span>
                          {renderSharedMark(proj, "h-3 w-3")}
                        </span>
                        {open > 0 && (
                          <span className="font-mono-tabular text-[13px] text-[var(--text-secondary)]">{open}</span>
                        )}
                        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      </a>
                    );
                  })}
                  <button
                    type="button"
                    aria-current={selectedNavRowId === AREA_NEW_PROJECT_ROW ? "true" : undefined}
                    onClick={() => startNewProjectInArea(destination.id)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[15px] text-[var(--text-secondary)] transition-colors ${
                      selectedNavRowId === AREA_NEW_PROJECT_ROW ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
                      <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate">
                      {registryText(ACTIONS_CATALOG.actions["area.newProject"].title, lang)}
                    </span>
                  </button>
                </div>
              </section>
            )}

            {/* Task Lists — iOS grouped rounded cards on soft gray canvas */}
            {listedTasks.length === 0 && areaPageProjects.length > 0 ? null
              : listedTasks.length === 0 && projectHeadings.length === 0
              && completedTodayTasks.length === 0 && savedCheckedItems.length === 0
              && todayCallEntries.length === 0
              && todayAgendaEntries.length === 0
              && !(destination.kind === "smart" && destination.id === "today" && prefs.tasksShowCalendarEvents && calendarErrors.length > 0)
              && !(destination.kind === "smart" && destination.id === "upcoming" && (upcomingDayBuckets.length > 0 || (prefs.tasksShowCalendarEvents && calendarErrors.length > 0)))
              && !(destination.kind === "smart" && destination.id === "review" && levelOffers.length > 0)
              && inboxZeroPhase === "idle" ? (
              <div className="py-16 text-center">
                <p className="text-sm font-medium text-[var(--text-secondary)]">{pageMeta.emptyTitle}</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{pageMeta.emptyDetail}</p>
              </div>
            ) : destination.kind === "smart" && destination.id === "today" ? (
              <div className="space-y-6">
                {todayCallEntries.length > 0 && (() => {
                  const band = SURFACES_CATALOG.todayCallsBand;
                  const visibleCalls = todayCallEntries.slice(0, band.maxRows);
                  const overflowCount = todayCallEntries.length;
                  return (
                    <section aria-label={registryText(band.title, lang)}>
                      <div className="mb-2 flex items-center justify-between gap-2 px-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {registryText(band.title, lang)}
                          </span>
                          <span className="rounded-full bg-[var(--accent)]/12 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--accent)]">
                            {todayCallEntries.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDestination({ kind: "smart", id: "review" })}
                          className="text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {registryText(band.openReview.label, lang)}
                        </button>
                      </div>
                      <div className={taskCardClass}>
                        {visibleCalls.map(({ item, group }) => renderReviewRow(item, group))}
                      </div>
                      {overflowCount > band.maxRows && (
                        <button
                          type="button"
                          onClick={() => setDestination({ kind: "smart", id: "review" })}
                          className="mt-1.5 px-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {registryText(band.overflow.format, lang, { count: overflowCount })}
                        </button>
                      )}
                    </section>
                  );
                })()}

                {(todayAgendaEntries.length > 0 || (prefs.tasksShowCalendarEvents && calendarErrors.length > 0)) && (
                  <section
                    aria-label={registryText("Agenda", lang)}
                    onDragOver={(e) => {
                      if (!canAcceptAgendaDrop) return;
                      e.preventDefault();
                      if (agendaDropTarget?.day !== todayYMD || agendaDropTarget.gap !== 0) {
                        setAgendaDropTarget({ day: todayYMD, gap: 0 });
                      }
                    }}
                    onDrop={(e) => {
                      if (!canAcceptAgendaDrop) return;
                      e.preventDefault();
                      void handleDropOnAgenda(todayYMD, todayAgendaEntries, 0);
                    }}
                  >
                    {renderSectionHeader({
                      leading: <Calendar className="h-4 w-4 text-[var(--text-secondary)]" />,
                      title: registryText("Agenda", lang),
                      count: todayAgendaEntries.length > 0 ? todayAgendaEntries.length : undefined,
                    })}
                    <AgendaCard
                      day={todayYMD}
                      entries={todayAgendaEntries}
                      nowMs={calendarNowMs}
                      lang={lang}
                      cardClass={taskCardClass}
                      canAcceptDrop={canAcceptAgendaDrop}
                      activeDrop={agendaDropTarget}
                      onDragGapChange={setAgendaDropTarget}
                      onDropGap={(day, gap) => void handleDropOnAgenda(day, todayAgendaEntries, gap)}
                      getTaskId={(item) => item.task.id}
                      renderTask={(item) => renderTaskRow(item, false, true)}
                      errors={prefs.tasksShowCalendarEvents ? calendarErrors : undefined}
                    />
                  </section>
                )}

                {(todayInboxTasks.length > 0 || inboxZeroPhase !== "idle") && (
                  <section aria-label={registryText("Inbox", lang)}>
                    {renderSectionHeader({
                      leading: <InboxZeroIcon phase={inboxZeroPhase} />,
                      title: registryText("Inbox", lang),
                      count: inboxCollapsed ? todayInboxTasks.length : undefined,
                      collapse: {
                        expanded: !inboxCollapsed,
                        onToggle: () => setInboxCollapsed((v) => !v),
                      },
                    })}
                    {!inboxCollapsed && todayInboxTasks.length > 0 && (
                      <div className={taskCardClass}>
                        {todayInboxTasks.map((i) => renderTaskRow(i))}
                      </div>
                    )}
                  </section>
                )}

                {todayCommittedTasks.length > 0 && (
                  <section aria-label={registryText("Today", lang)} className="space-y-5">
                    {todayInboxTasks.length > 0 && !todayListGroups && (
                      renderSectionHeader({
                        leading: (
                          <SymbolMotion moment="todayMark">
                            <Sun className="h-4 w-4" style={{ color: todayIconColor }} />
                          </SymbolMotion>
                        ),
                        title: registryText("Today", lang),
                      })
                    )}

                    {todayListGroups ? (
                      <>
                        {todayListGroups.ungrouped.length > 0 && (
                          <div className={taskCardClass}>
                            {todayListGroups.ungrouped.map((i) => renderTaskRow(i, true))}
                          </div>
                        )}
                        {todayListGroups.groups.map((grp) => {
                          const leading =
                            grp.kind === "project" ? (
                              <ProjectRing
                                done={projectStats.get(grp.projectId)?.done ?? 0}
                                total={projectStats.get(grp.projectId)?.total ?? 0}
                              />
                            ) : grp.emoji ? (
                              <span className="text-[16px] leading-none">{grp.emoji}</span>
                            ) : (
                              <Folder className="h-4 w-4 text-[var(--text-secondary)]" />
                            );
                          return (
                            <div key={grp.key}>
                              {renderSectionHeader({
                                leading,
                                title: grp.title,
                                badge:
                                  grp.kind === "project"
                                    ? renderSharedMark(projectById.get(grp.projectId), "h-3.5 w-3.5")
                                    : undefined,
                                onOpen: () => openListGroup(grp),
                              })}
                              <div className={taskCardClass}>
                                {grp.items.map((i) => renderTaskRow(i, true))}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    ) : (
                      <div className={taskCardClass}>
                        {todayCommittedTasks.map((i) => renderTaskRow(i))}
                      </div>
                    )}
                  </section>
                )}

                {completedTodayTasks.length > 0 && (
                  <section aria-label={registryText("Logged today", lang)} className="pt-2">
                    <button
                      type="button"
                      aria-expanded={todayLoggedExpanded}
                      onClick={() => setTodayLoggedExpanded((v) => !v)}
                      className="font-mono-tabular flex w-full items-center px-3 py-2 text-left text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      {todayLoggedExpanded
                        ? registryText("Hide {count} logged items", lang, { count: completedTodayTasks.length })
                        : registryText("Show {count} logged items", lang, { count: completedTodayTasks.length })}
                    </button>
                    {todayLoggedExpanded && (
                      <div className={taskCardClass}>
                        {completedTodayTasks.map((i) => renderTaskRow(i))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            ) : destination.kind === "smart" && destination.id === "upcoming" ? (
              <div className="space-y-6">
                {upcomingDayBuckets.map(({ day, agenda, tasks: dayRest }) => (
                  <section key={day}>
                    {renderSectionHeader({
                      title: formatDayHeading(day, todayYMD, lang),
                    })}
                    <div className="space-y-2.5">
                      {agenda.length > 0 && (
                        <AgendaCard
                          day={day}
                          entries={agenda}
                          nowMs={calendarNowMs}
                          lang={lang}
                          cardClass={taskCardClass}
                          canAcceptDrop={canAcceptAgendaDrop}
                          activeDrop={agendaDropTarget}
                          onDragGapChange={setAgendaDropTarget}
                          onDropGap={(dropDay, gap) => void handleDropOnAgenda(dropDay, agenda, gap)}
                          getTaskId={(item) => item.task.id}
                          renderTask={(item) => renderTaskRow(item, false, true)}
                        />
                      )}
                      {dayRest.length > 0 && (
                        <div className={taskCardClass}>{dayRest.map((i) => renderTaskRow(i))}</div>
                      )}
                    </div>
                  </section>
                ))}
                {prefs.tasksShowCalendarEvents && calendarErrors.length > 0 && (
                  <div className="space-y-0.5 px-3">
                    {calendarErrors.map((err) => (
                      <p
                        key={err.sourceId}
                        className="text-[11px] text-[var(--text-secondary)]"
                        title={err.message}
                      >
                        {registryText("Could not load {calendar}.", lang, { calendar: err.calendarTitle })}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ) : destination.kind === "smart" && destination.id === "review" ? (
              <div className="space-y-6">
                {(() => {
                  const needsYou = reviewGroups.filter(
                    (g) => g.id === "questions" || g.id === "finished" || g.id === "failed",
                  );
                  const fadedGroup = reviewGroups.filter((g) => g.id === "faded");
                  const agentTurn = reviewGroups.filter(
                    (g) => g.id === "working" || g.id === "queued" || g.id === "stopped",
                  );
                  const othersTurn = reviewGroups.filter((g) => g.id === "waiting" || g.id === "tracked");
                  const hasOtherTurns = fadedGroup.length > 0 || agentTurn.length > 0 || othersTurn.length > 0;
                  const renderTurnDivider = (title: string, first = false) => (
                    <div className={`flex items-center gap-2.5 ${first ? "" : "pt-2"}`}>
                      <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-secondary)] opacity-80">
                        {registryText(title, lang)}
                      </span>
                      <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                    </div>
                  );
                  const renderGroup = (group: (typeof reviewGroups)[number]) => {
                    if (group.id === "tracked") {
                      return (
                        <section key={group.id}>
                          {renderGroupHeader(group, {
                            expanded: prefs.reviewTrackedExpanded,
                            onToggle: () =>
                              handleChangePref("reviewTrackedExpanded", !prefs.reviewTrackedExpanded),
                          })}
                          {prefs.reviewTrackedExpanded && (
                            <div className={taskCardClass}>
                              {group.items.map((i) => renderReviewRow(i, group))}
                            </div>
                          )}
                        </section>
                      );
                    }
                    if (group.id !== "faded") {
                      return (
                        <section key={group.id}>
                          {renderGroupHeader(group)}
                          <div className={taskCardClass}>
                            {group.items.map((i) => renderReviewRow(i, group))}
                          </div>
                        </section>
                      );
                    }
                    return (
                      <section key={group.id}>
                        {renderGroupHeader(group, {
                          expanded: prefs.reviewFadedExpanded,
                          onToggle: () =>
                            handleChangePref("reviewFadedExpanded", !prefs.reviewFadedExpanded),
                        })}
                        {prefs.reviewFadedExpanded && (
                          <>
                            <div className="mb-3 flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border-subtle)]/75 bg-[var(--bg-card)] px-4 py-3 text-xs">
                              <div>
                                <p className="font-medium text-[var(--text-primary)]">
                                  {registryText(FADED_PILE_NOTICE.title, lang)}
                                </p>
                                <p className="mt-0.5 text-[var(--text-secondary)]">
                                  {registryText(FADED_PILE_NOTICE.detail, lang)}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setSweepTasks(fadedTasks)}
                                className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium"
                                style={{ color: "var(--accent-check)" }}
                              >
                                {registryText(FADED_PILE_NOTICE.primaryTitle, lang)}
                              </button>
                            </div>
                            <div className={taskCardClass}>
                              {group.items.map((i) => renderTaskRow(i))}
                            </div>
                          </>
                        )}
                      </section>
                    );
                  };
                  return (
                    <>
                      {(needsYou.length > 0 || levelOffers.length > 0 || hasOtherTurns) &&
                        renderTurnDivider(SURFACES_CATALOG.reviewRow.turns.yours.title, true)}
                      {needsYou.length === 0 && levelOffers.length === 0 && hasOtherTurns ? (
                        <div className="flex items-center gap-2 px-1 py-2 text-[13px] text-[var(--text-secondary)]">
                          <span>{registryText(SURFACES_CATALOG.reviewRow.clearState.title, lang)}</span>
                        </div>
                      ) : (
                        needsYou.map(renderGroup)
                      )}
                      {levelOffers.length > 0 && (
                        <LevelOfferGroup
                          offers={levelOffers}
                          lang={lang}
                          live={arrivalsLive}
                          header={renderGroupHeader({
                            title: AGENT_ACCESS.offer.title, detail: AGENT_ACCESS.offer.detail, items: [],
                          })}
                          cardClass={taskCardClass}
                          onAnswer={answerLevelOffer}
                        />
                      )}
                      {fadedGroup.map(renderGroup)}
                      {agentTurn.length > 0 && (
                        <>
                          {renderTurnDivider(SURFACES_CATALOG.reviewRow.turns.agent.title)}
                          {agentTurn.map(renderGroup)}
                        </>
                      )}
                      {othersTurn.length > 0 && (
                        <>
                          {renderTurnDivider(SURFACES_CATALOG.reviewRow.turns.others.title)}
                          {othersTurn.map(renderGroup)}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            ) : destination.kind === "project" && projectHeadings.length > 0 ? (
              <div className="space-y-6">
                {visibleTasks.filter((i) => !i.task.heading).length > 0 && (
                  <div className={taskCardClass}>
                    {visibleTasks.filter((i) => !i.task.heading).map((i) => renderTaskRow(i))}
                  </div>
                )}
                {projectHeadings.map((h) => {
                  const under = visibleTasks.filter((i) => i.task.heading === h.id);
                  // A Checklist hides a heading with no active rows; the heading row stays.
                  if (checklistView && !checklistView.activeHeadingIds.has(h.id) && sectionComposer?.headingId !== h.id) {
                    return null;
                  }
                  return (
                    <section key={h.id}>
                      {renderSectionHeader({
                        title: h.title,
                        drag: {
                          isDropTarget: dropTargetHeadingId === h.id && draggedHeadingId !== h.id,
                          onDragStart: (e) => {
                            setDraggedHeadingId(h.id);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", h.id);
                          },
                          onDragEnd: () => {
                            setDraggedHeadingId(null);
                            setDropTargetHeadingId(null);
                          },
                          onDragOver: (e) => {
                            if (!draggedHeadingId && !draggedTaskId) return;
                            e.preventDefault();
                            setDropTargetHeadingId(h.id);
                          },
                          onDragLeave: () => {
                            setDropTargetHeadingId((prev) => (prev === h.id ? null : prev));
                          },
                          onDrop: (e) => {
                            e.preventDefault();
                            if (draggedTaskId) void handleTaskDropOnHeading(h.id);
                            else void handleDropOnHeading(h.id);
                          },
                        },
                        onContextMenu: (e) => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, items: headingMenuItems(h) });
                        },
                      })}
                      {under.length > 0 && (
                        <div className={taskCardClass}>{under.map((i) => renderTaskRow(i))}</div>
                      )}
                      {sectionComposer?.headingId === h.id && (
                        <form
                          onSubmit={(e) => void submitSectionComposer(e, h)}
                          className={`mt-2 flex items-center gap-2.5 rounded-[14px] border border-[var(--accent)] px-3 py-2.5 ${
                            canvasTexture !== "none"
                              ? "bg-[var(--bg-card-glass)] backdrop-blur-md"
                              : "bg-[var(--bg-card)]"
                          }`}
                        >
                          <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[var(--text-secondary)]">
                            <Plus className="h-[17px] w-[17px]" />
                          </span>
                          <input
                            type="text"
                            autoFocus
                            value={sectionComposer.title}
                            maxLength={ENTITY_LIMITS.titleMax}
                            onChange={(e) => setSectionComposer({ headingId: h.id, title: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setSectionComposer(null);
                            }}
                            onBlur={() => {
                              if (!sectionComposer.title.trim()) setSectionComposer(null);
                            }}
                            placeholder={registryText("New task in {name}…", lang, { name: h.title })}
                            className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                          />
                        </form>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : smartListGroups ? (
              <div className="space-y-6">
                {smartListGroups.ungrouped.length > 0 && (
                  <div className={taskCardClass}>
                    {smartListGroups.ungrouped.map((i) => renderTaskRow(i, true))}
                  </div>
                )}
                {smartListGroups.groups.map((grp) => {
                  const leading =
                    grp.kind === "project" ? (
                      <ProjectRing
                        done={projectStats.get(grp.projectId)?.done ?? 0}
                        total={projectStats.get(grp.projectId)?.total ?? 0}
                      />
                    ) : grp.emoji ? (
                      <span className="text-[16px] leading-none">{grp.emoji}</span>
                    ) : (
                      <Folder className="h-4 w-4 text-[var(--text-secondary)]" />
                    );
                  return (
                    <section key={grp.key}>
                      {renderSectionHeader({
                        leading,
                        title: grp.title,
                        badge:
                          grp.kind === "project"
                            ? renderSharedMark(projectById.get(grp.projectId), "h-3.5 w-3.5")
                            : undefined,
                        onOpen: () => openListGroup(grp),
                      })}
                      <div className={taskCardClass}>
                        {grp.items.map((i) => renderTaskRow(i, true))}
                      </div>
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className={taskCardClass}>{visibleTasks.map((i) => renderTaskRow(i))}</div>
            )}

            {savedCheckedItems.length > 0 && destination.kind === "project" && (() => {
              const expanded = !checkedCollapsedIds.has(destination.id);
              return (
                <section className="pt-5">
                  {renderSectionHeader({
                    title: registryText(SURFACES_CATALOG.checklistProjects.checked, lang),
                    count: expanded ? undefined : savedCheckedItems.length,
                    collapse: {
                      expanded,
                      onToggle: () =>
                        setCheckedCollapsedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(destination.id)) next.delete(destination.id);
                          else next.add(destination.id);
                          return next;
                        }),
                    },
                  })}
                  {expanded && (
                    <div className={taskCardClass}>{savedCheckedItems.map((item) => renderTaskRow(item))}</div>
                  )}
                </section>
              );
            })()}

            {/* Project / Area collapsible logged items footer (1:1 with iOS/Mac) */}
            {(destination.kind === "area" || destination.kind === "project") &&
              loggedScopeTasks.length > 0 && (() => {
                const scopeKey = `${destination.kind}:${destination.id}`;
                const expanded = scopeLoggedExpandedIds.has(scopeKey);
                const count = loggedScopeTasks.length;
                return (
                  <section aria-label={registryText("Logged items", lang)} className="pt-5">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setScopeLoggedExpandedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(scopeKey)) next.delete(scopeKey);
                          else next.add(scopeKey);
                          return next;
                        })
                      }
                      className="font-mono-tabular flex w-full items-center px-3 py-2 text-left text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      {expanded
                        ? registryText("Hide {count} logged items", lang, { count })
                        : registryText("Show {count} logged items", lang, { count })}
                    </button>
                    {expanded && (
                      <div className={taskCardClass}>
                        {loggedScopeTasks.map((i) => renderTaskRow(i))}
                      </div>
                    )}
                  </section>
                );
              })()}
          </div>
        </div>

        {/* Multi-Select Floating Action Bar (when >= 2 tasks selected) */}
        {selectedIds.size > 1 && (
          <div className="pointer-events-none fixed right-0 bottom-5 left-0 z-30 flex justify-center px-4">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs shadow-2xl">
              <span className="font-semibold text-[var(--text-primary)]">
                {registryText("{count} selected", lang, { count: selectedIds.size })}
              </span>
              <span className="h-4 w-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={async () => {
                  const anyNotToday = activeSelectedTasks.some((t) => !t.today);
                  noteInboxGesture(activeSelectedTasks.map((t) => t.id));
                  await engine.bulkToggleToday(activeSelectedTasks, anyNotToday);
                  showToast(
                    anyNotToday
                      ? registryText("Moved {count} tasks to {destination}", lang, { count: activeSelectedTasks.length, destination: registryText("Today", lang) })
                      : registryText("Removed from Today", lang),
                  );
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
              >
                <Sun className="h-3.5 w-3.5" style={{ color: todayIconColor }} />
                {registryText("Today", lang)}
              </button>
              <button
                type="button"
                onClick={() => setMovingTaskIds(activeSelectedTasks.map((t) => t.id))}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
              >
                <RegistryIcon token={ACTIONS_CATALOG.actions["task.move"].icon} className="h-3.5 w-3.5" />
                {registryText(ACTIONS_CATALOG.actions["task.move"].shortTitle, lang)}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await completeMany(activeSelectedTasks);
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
              >
                <Check className="h-3.5 w-3.5" />
                {registryText("Complete", lang)}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const tasks = activeSelectedTasks;
                  noteInboxGesture(tasks.map((t) => t.id));
                  await engine.bulkDeleteTasks(tasks);
                  setSelectedIds(new Set());
                  showToast(registryText("{count} tasks deleted", lang, { count: tasks.length }));
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {registryText("Delete", lang)}
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="ml-1 rounded-lg bg-[var(--bg-selected)] px-2.5 py-1 font-medium text-[var(--text-primary)]"
              >
                {registryText("Done", lang)}
              </button>
            </div>
          </div>
        )}

        {/* Beta feedback button (SUPPORT_SPEC §11.2): testers only, bottom right,
            above the content and below the task page. Right click offers Hide. */}
        {betaTester && prefs.betaFeedbackButton && (
          <button
            type="button"
            onClick={() => setSupportMode("beta")}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                items: [
                  {
                    kind: "item",
                    label: supportCopy("betaButtonHide", lang),
                    onSelect: () => {
                      handleChangePref("betaFeedbackButton", false);
                      showToast(supportCopy("betaButtonHidden", lang));
                    },
                  },
                ],
              });
            }}
            title={supportCopy("betaButtonLabel", lang)}
            aria-label={supportCopy("betaButtonLabel", lang)}
            style={{ backgroundColor: betaButtonFill, color: betaButtonInk }}
            className="fixed right-4 bottom-4 z-20 flex h-10 w-10 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-105"
          >
            <RegistryIcon token="settings.feedback" className="h-[18px] w-[18px]" />
          </button>
        )}

        {/* Inbox zero: spoken each time the trigger fires (docs/INBOX_ZERO_MOTION_SPEC.md §6). */}
        <div className="sr-only" aria-live="polite" role="status">
          {inboxZeroAnnouncement}
        </div>
        {/* Where a row that another device or an agent moved went (TASK_LEAVE_MOTION_SPEC §4.1). */}
        <div className="sr-only" aria-live="polite" role="status">
          {leaveAnnouncement}
        </div>

        {/* Shared Undo / Info Toast */}
        {/* The held answer's toast: "Answered" with Undo for `answerUndoSeconds` (AGENT_QUESTIONS_SPEC §4). */}
        {heldAnswer && (
          <div className="pointer-events-none fixed right-0 bottom-5 left-0 z-30 flex justify-center px-4">
            <div
              role="status"
              className="pointer-events-auto flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs shadow-lg"
            >
              <span className="text-[var(--text-primary)]">
                {taskPageBlockText("conversation", "answeredToast", lang)}
              </span>
              <button
                type="button"
                onClick={() => answerHold.undo()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-selected)] px-2 py-1 font-medium text-[var(--text-primary)]"
              >
                <Undo2 className="h-3 w-3" />
                {registryText(ACTIONS_CATALOG.actions["app.undo"].title, lang)}
              </button>
            </div>
          </div>
        )}
        {!heldAnswer && (undoSnap.toast || infoToast) && selectedIds.size <= 1 && (
          <div className="pointer-events-none fixed right-0 bottom-5 left-0 z-30 flex justify-center px-4">
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs shadow-lg">
              <span className="text-[var(--text-primary)]">
                {infoToast ?? undoSnap.toast?.label}
              </span>
              {!infoToast && undoSnap.canUndo && (
                <button
                  type="button"
                  onClick={() => void undoStack.undo()}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-selected)] px-2 py-1 font-medium text-[var(--text-primary)]"
                >
                  <Undo2 className="h-3 w-3" />
                  {registryText(ACTIONS_CATALOG.actions["app.undo"].title, lang)}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setInfoToast(null);
                  undoStack.dismissToast();
                }}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                aria-label={registryText("Dismiss", lang)}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </main>

      <TaskPageDrawer
        open={Boolean(taskPageItem)}
        mode={taskPageMode}
        itemProps={taskPageItem ? buildTaskRowProps(taskPageItem) : null}
        language={prefs.language}
        onClose={() => setTaskPageId(null)}
      />

      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />

      {datePicker && pickerTask && (
        <DateBoardPopover
          attribute={datePicker.attribute}
          anchor={datePicker.anchor}
          value={
            // A list command (menu, selection, shortcut) opens When and Deadline
            // with no day marked: the row already shows the date
            // (docs/TASK_ROW_MENU_SPEC.md).
            null
          }
          today={todayYMD}
          lang={lang}
          // Tasks that are all in Today already: Today is no move, so the
          // strip starts at tomorrow (docs/TASK_ROW_MENU_SPEC.md).
          startsTomorrow={
            datePicker.attribute === "when" &&
            datePicker.taskIds.every((id) => evaluatedById.get(id)?.membership.isOnToday === true)
          }
          deadlineReason={(() => {
            // One task whose deadline alone puts it in Today: a mixed or bulk
            // selection shows no reason (docs/TASK_ROW_MENU_SPEC.md).
            if (datePicker.attribute !== "when" || datePicker.taskIds.length !== 1) return undefined;
            const m = evaluatedById.get(datePicker.taskIds[0]!)?.membership;
            const dl = pickerTask.deadline;
            const byWhen = pickerTask.today || (pickerTask.scheduled != null && pickerTask.scheduled <= todayYMD);
            return m?.isOnToday && m.dueState && dl && !byWhen ? deadlineReasonLabel(dl, lang) : undefined;
          })()}
          startTime={pickerTask.startTime}
          durationMinutes={pickerTask.durationMinutes}
          repeatTitle={repeatTitle(pickerTask, lang)}
          onPick={(day) => {
            void setTaskDay(datePicker.attribute, datePicker.taskIds, day);
            // Later: only a saved date ends the Do (docs/DO_SPEC.md §2.3).
            if (datePicker.doSessionId) {
              void engine.endDo(datePicker.doSessionId, "later");
              setFullDoSession(null);
              if (datePicker.doStartedMs !== undefined) {
                setDoEnded({ startedMs: datePicker.doStartedMs, endedMs: Date.now() });
              }
            }
          }}
          onClear={() => void setTaskDay(datePicker.attribute, datePicker.taskIds, null)}
          // The time and the repeat belong to one task, so a selection of several has no such rows.
          {...(datePicker.attribute === "when" && datePicker.taskIds.length === 1
            ? {
                onTimeSlotChange: (start: string | null, minutes: number | null) =>
                  void engine.setTaskTimeSlot(pickerTask, start, minutes),
                onRepeat: () => {
                  setExpandedTaskId(pickerTask.id);
                  setTimeout(() =>
                    openRepeatSelect(
                      document.querySelector<HTMLSelectElement>(
                        `[data-repeat-task="${CSS.escape(pickerTask.id)}"]`,
                      ),
                    ),
                  );
                },
              }
            : {})}
          onClose={() => setDatePicker(null)}
        />
      )}

      {doing && doFullHere && (
        <DoScreen
          // A new Do starts with the Details closed (#1509).
          key={doing.sessionId}
          doing={doing}
          task={syncState.snapshot.tasks.find((t) => t.id === doing.taskId) ?? null}
          details={doDetailsItem ? buildTaskRowProps(doDetailsItem) : null}
          lang={lang}
          checklistItems={syncState.snapshot.checklistItems}
          doSessions={syncState.snapshot.doSessions}
          onDone={() => void doDone(doing, true)}
          onStop={() => void doStop(doing)}
          onLater={(anchor) =>
            setDatePicker({
              attribute: "when",
              taskIds: [doing.taskId],
              anchor,
              doSessionId: doing.sessionId,
              doStartedMs: doing.startedMs,
            })
          }
          onShowList={() => setFullDoSession(null)}
          onSetLength={(minutes) => void engine.setDoLength(doing.sessionId, minutes)}
          onAddStep={(title) => void engine.addChecklistItem(doing.taskId, title)}
          onCapture={(text) => void engine.createTask({ title: text })}
        />
      )}
      {!doFullHere && doPanel?.kind === "afterDone" && (
        <DoAfterDone
          next={doPanel.nextTaskId ? syncState.snapshot.tasks.find((t) => t.id === doPanel.nextTaskId && t.status === "open") ?? null : null}
          lang={lang}
          onDoNext={(task) => void beginDo(task)}
          onShowList={() => setDoPanel(null)}
        />
      )}
      {!doFullHere && doPanel?.kind === "stopNote" && (
        <DoStopNote
          lang={lang}
          onAnswer={(note) => {
            const sessionId = doPanel.sessionId;
            setDoPanel(null);
            if (note && note.trim()) void engine.setDoNote(sessionId, note);
          }}
        />
      )}

      <QuickAddModal
        open={quickAddOpen}
        initial={quickAddInitial}
        areas={activeAreas}
        projects={activeProjects}
        todayYMD={todayYMD}
        lang={lang}
        signedIn={bootPhase === "signed_in"}
        addsNoFiles={addsNoFiles(effectiveEntitlement, bootPhase === "signed_in")}
        upsellsSeen={effectiveUpsellsSeen}
        onMarkUpsellSeen={markUpsellSeen}
        onOpenPlanSheet={(id) => setUpsellSheet(id)}
        onClose={() => {
          setQuickAddOpen(false);
          setQuickAddInitial(null);
        }}
        onCreate={async (input) => {
          const addedVia = quickAddInitial?.addedVia ?? "quick_add";
          const created = await engine.createTask({
            title: input.title,
            notes: input.notes,
            today: input.today,
            starred: input.starred,
            scheduled: input.scheduled,
            deadline: input.deadline,
            area: input.area,
            project: input.project,
            addedVia,
          });
          if (input.referenceUrl) {
            try {
              await engine.addReference(created.id, input.referenceUrl, {
                title: input.referenceTitle,
                role: addedVia === "share" ? "from" : "about",
              });
            } catch {
              // Ignore unparseable reference URL.
            }
          }
          const pendingFiles = input.files ?? [];
          if (
            pendingFiles.length > 0 &&
            bootPhase === "signed_in" &&
            !addsNoFiles(effectiveEntitlement, true)
          ) {
            // Push the new task first so the server accepts its attachment metadata and bytes.
            await engine.syncNow();
            let failedCount = 0;
            let upsellId: string | null = null;
            let ceilingMessage: string | null = null;
            for (const file of pendingFiles) {
              if (upsellId) {
                failedCount++;
                continue;
              }
              try {
                await engine.uploadAttachment(created.id, file);
              } catch (err) {
                failedCount++;
                if (err instanceof ApiError && err.status === 402) {
                  upsellId = parseApiUpsell(err.rawBody) ?? FILE_UPSELL_ID;
                } else if (!ceilingMessage && err instanceof Error) {
                  ceilingMessage = ceilingNotice(err.message, null, lang)?.message ?? null;
                }
              }
            }
            if (upsellId) {
              setUpsellSheet(upsellId);
            } else if (ceilingMessage) {
              showToast(ceilingMessage);
            } else if (failedCount > 0) {
              showToast(
                registryText("Attachments not added: {count}", lang, {
                  count: String(failedCount),
                }),
              );
            }
          }
        }}
      />

      <QuickFindModal
        open={quickFindOpen}
        onClose={() => setQuickFindOpen(false)}
        tasks={syncState.snapshot.tasks}
        areas={activeAreas}
        projects={activeProjects}
        tags={activeTags}
        commands={commandBarItems}
        language={lang}
        onNavigate={navigateTo}
        onSelectTask={(task) => {
          if (task.status === "done" || task.status === "cancelled") {
            setDestination({ kind: "smart", id: "logbook" });
            setLogbookTab("completed");
          } else if (task.project && projectById.has(task.project)) {
            setDestination({ kind: "project", id: task.project });
          } else if (task.area && areaById.has(task.area)) {
            setDestination({ kind: "area", id: task.area });
          } else {
            setDestination({ kind: "smart", id: "today" });
          }
          setSelectedTaskId(task.id);
          setSelectedIds(new Set([task.id]));
          openTask(task);
        }}
        onSelectTagFilter={(tid) => {
          setDestination({ kind: "smart", id: "anytime" });
          setTagFilterId(tid);
        }}
      />

      {movingProject && (
        <MovePickerDialog
          key={movingProject.id}
          title={registryText(ACTIONS_CATALOG.actions["project.move"].shortTitle, lang)}
          subtitle={movingProject.title}
          targets={[
            { id: null, title: registryText("No Area", lang) },
            ...activeAreas.map((a) => ({ id: a.id, title: a.title, emoji: a.emoji })),
          ]}
          currentId={movingProject.area ?? null}
          searchPlaceholder={registryText("Search", lang)}
          onPick={(areaId) => void handleMoveProjectToArea(movingProject, areaId)}
          onClose={() => setMovingProjectId(null)}
        />
      )}

      {movingTaskIds && (() => {
        const moving = findTasks(movingTaskIds);
        if (moving.length === 0) return null;
        const single = moving.length === 1 ? moving[0] : null;
        const areaTitle = new Map(activeAreas.map((a) => [a.id, a.title]));
        const projectSections =
          destination.kind === "project"
            ? orderByPosition(
                syncState.snapshot.tasks.filter(
                  (t) => t.kind === "heading" && t.project === destination.id && !t.deletedAt,
                ),
              )
            : [];
        const sectionTitle = new Map(projectSections.map((h) => [h.id, h.title]));
        const noSectionLabel = registryText("No Section", lang);
        const sectionsLabel = registryText("Sections", lang);
        const sectionTargets =
          projectSections.length > 0
            ? [
                {
                  id: "section:none",
                  title: noSectionLabel,
                  glyph: <RegistryIcon token="place.section" className="h-3.5 w-3.5" />,
                  group: "sections",
                  groupLabel: sectionsLabel,
                },
                ...projectSections.map((h) => ({
                  id: `section:${h.id}`,
                  title: h.title,
                  glyph: <RegistryIcon token="place.section" className="h-3.5 w-3.5" />,
                  group: "sections",
                  groupLabel: sectionsLabel,
                })),
              ]
            : [];
        return (
          <MovePickerDialog
            title={registryText(
              moving.length === 1
                ? ACTIONS_CATALOG.actions["task.move"].shortTitle
                : ACTIONS_CATALOG.actions["task.move"].pluralTitle,
              lang,
            )}
            subtitle={single ? single.title : undefined}
            targets={[
              ...sectionTargets,
              ...(allFiledIn(moving, null, null) ? [] : [{ id: null, title: registryText(INBOX_TITLE, lang) }]),
              ...activeAreas.map((a) => ({ id: `area:${a.id}`, title: a.title, emoji: a.emoji, glyph: a.emoji ? undefined : placeGlyph("area", a.id) })),
              ...activeProjects.map((p) => ({
                id: `project:${p.id}`,
                title: p.area && areaTitle.has(p.area) ? `${p.title} · ${areaTitle.get(p.area)}` : p.title,
                glyph: placeGlyph("project", p.id),
              })),
            ]}
            currentId={
              single
                ? single.project
                  ? `project:${single.project}`
                  : single.area
                    ? `area:${single.area}`
                    : null
                : "__none__"
            }
            searchPlaceholder={registryText("Search", lang)}
            onPick={(id) => {
              if (id === "section:none") {
                void moveTasksToSectionWithUndo(moving, null, noSectionLabel);
              } else if (id?.startsWith("section:")) {
                const headingId = id.slice(8);
                void moveTasksToSectionWithUndo(moving, headingId, sectionTitle.get(headingId) ?? "");
              } else if (id === null) {
                void moveTasksWithUndo(moving, { area: null, project: null }, registryText(INBOX_TITLE, lang));
              } else if (id.startsWith("area:")) {
                const areaId = id.slice(5);
                void moveTasksWithUndo(moving, { area: areaId, project: null }, areaTitle.get(areaId) ?? "");
              } else {
                const projectId = id.slice(8);
                void moveTasksWithUndo(moving, { area: null, project: projectId }, projectById.get(projectId)?.title ?? "");
              }
            }}
            onClose={() => setMovingTaskIds(null)}
          />
        );
      })()}

      {waitingTask && (
        <WaitingOnDialog
          key={waitingTask.id}
          task={waitingTask}
          todayYMD={todayYMD}
          language={lang}
          onClose={() => setWaitingTaskId(null)}
          onSave={(name, checkBack) => setWaiting(waitingTask, name, checkBack)}
        />
      )}

      <DayClearedBurst trigger={dayClearedTrigger} />

      {sweepTasks && (
        <FadeSweepModal
          tasks={sweepTasks}
          areas={activeAreas}
          projects={activeProjects}
          language={lang}
          reflection={reflection}
          onClose={() => setSweepTasks(null)}
          onKeep={keepFaded}
          onLetRestGo={letGoFaded}
          onSwept={() => engine.setSetting("fadeSweptAt", new Date().toISOString())}
        />
      )}

      <SupportModal
        open={supportOpen}
        language={lang}
        api={api}
        onClose={() => setSupportMode(null)}
        onUnreadChange={setSupportUnread}
        mode={supportMode ?? "support"}
        context={{
          openTaskId: taskPageId ?? expandedTaskId,
          appearanceMode: prefs.appearanceMode,
          isDark,
          pendingWrites: syncState.snapshot.outbox.length,
          lastSyncError: syncState.lastError,
          liveConnected: syncState.liveConnected,
        }}
      />

      <KeyboardShortcutsModal
        open={shortcutsOpen}
        language={lang}
        orderedDestinations={sidebarDestinations.all.map((d) => ({ id: d.id, title: d.title }))}
        onClose={() => setShortcutsOpen(false)}
      />

      <FirstRunModal
        screens={welcome?.screens ?? null}
        index={welcome?.index ?? 0}
        language={lang}
        isDark={isDark}
        accountEmail={accountEmail}
        loadAccess={loadAccess}
        onNext={() => welcomeMove((welcome?.index ?? 0) + 1)}
        onBack={() => welcomeMove((welcome?.index ?? 0) - 1)}
        onSkip={() => welcome && welcomeMove(skipTarget(welcome.screens, welcome.index))}
        onClose={() => void finishFirstRunRef.current()}
      />

      {pendingReschedule && (() => {
        const prompt = SURFACES_CATALOG.prompts.items.find((p) => p.id === "rescheduleFixedRepeat");
        const options: ReadonlyArray<{ readonly id: string; readonly title: string }> =
          prompt && "options" in prompt ? prompt.options : [];
        const exceptionTitle = registryText(
          options.find((o) => o.id === "exception")?.title ?? "Only This Task",
          lang,
        );
        const updateRuleTitle = registryText(
          options.find((o) => o.id === "updateRule")?.title ?? "Update Schedule",
          lang,
        );
        const cancelTitle = registryText(SURFACES_CATALOG.prompts.cancelTitle, lang);
        const title = registryText(typeof prompt?.title === "string" ? prompt.title : "Reschedule repeating task?", lang);
        const message = registryText(typeof prompt?.message === "string" ? prompt.message : "", lang);
        const choose = (mode: RescheduleMode) => {
          const current = pendingReschedule;
          setPendingReschedule(null);
          if (current.kind === "when") {
            void applyTaskDay("when", current.taskIds, current.day, mode);
          } else {
            void applyToggleToday(current.tasks, mode, current.bulkPutOnToday);
          }
        };
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={() => setPendingReschedule(null)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h2>
              {message && <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{message}</p>}
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => choose("makeException")}
                  className="w-full rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-medium hover:opacity-90"
                  style={{ color: "var(--accent-check)" }}
                >
                  {exceptionTitle}
                </button>
                <button
                  type="button"
                  onClick={() => choose("updateRule")}
                  className="w-full rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {updateRuleTitle}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingReschedule(null)}
                  className="w-full rounded-lg px-3 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  {cancelTitle}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {planPreview !== null && !systemPreview && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs shadow-lg">
          <span className="font-semibold text-[var(--text-secondary)]">Preview:</span>
          <select
            aria-label="Plan preview preset"
            value={planPreview}
            onChange={(e) => selectPlanPreview(e.target.value as PlanPreviewPreset)}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            {PLAN_PREVIEW_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSystemPreview(true)}
            className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            System
          </button>
          <button
            type="button"
            onClick={() => selectPlanPreview(null)}
            className="rounded-md px-2 py-0.5 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
          >
            Exit
          </button>
        </div>
      )}

      <ShareProjectModal
        open={shareProject !== null}
        project={shareProject}
        api={api}
        engine={engine}
        bootPhase={bootPhase}
        welcomeName={
          typeof syncState.snapshot.settings.welcomeName === "string"
            ? syncState.snapshot.settings.welcomeName.trim()
            : ""
        }
        language={lang}
        isDark={isDark}
        onClose={() => setShareProjectId(null)}
        onOpenPlanSheet={(id) => setUpsellSheet(id)}
        onOpenAccount={(card) => setLocalSignIn(card)}
        onLeftProject={(leftId) => {
          if (destination.kind === "project" && destination.id === leftId) {
            setDestination({ kind: "smart", id: "today" });
          }
        }}
      />

      <JoinShareModal
        open={joinShareOpen}
        initialToken={pendingJoinToken}
        api={api}
        engine={engine}
        bootPhase={bootPhase}
        welcomeName={
          typeof syncState.snapshot.settings.welcomeName === "string"
            ? syncState.snapshot.settings.welcomeName.trim()
            : ""
        }
        language={lang}
        onClose={() => {
          setJoinShareOpen(false);
          setPendingJoinToken(null);
        }}
        onJoined={(result) => {
          setPendingJoinToken(null);
          const joinedProject = findProjectByShareId(engine.getState().snapshot.projects, result.shareId);
          if (joinedProject) {
            navigateTo({ kind: "project", id: joinedProject.id });
          }
        }}
        onOpenAccount={(card) => setLocalSignIn(card)}
      />

      {settingsModal}
    </div>
  );
}

function ReviewHistory({
  api,
  open,
  lang,
  onReopened,
}: {
  lang: string;
  api: SeptenaApiClient;
  open: (id: string) => void;
  onReopened?: () => void;
}) {
  const copy = SURFACES_CATALOG.reviewRow.history;
  const [rows, setRows] = useState<Awaited<ReturnType<SeptenaApiClient["decisionHistory"]>>>([]);
  const [state, setState] = useState<"idle" | "loading" | "more" | "end" | "failed">("idle");
  const [reopening, setReopening] = useState<Record<string, boolean>>({});
  const [reopenedIds, setReopenedIds] = useState<Record<string, boolean>>({});
  const [reopenError, setReopenError] = useState<string | null>(null);

  async function load() {
    setState("loading");
    try {
      const page = await api.decisionHistory(rows.at(-1)?.rev);
      setRows([...rows, ...page]);
      setState(page.length === 50 ? "more" : "end");
    } catch { setState("failed"); }
  }

  function isWithinReopenWindow(row: (typeof rows)[number]): boolean {
    if (!row.reopenable) return false;
    const stamp = row.receipt?.verifiedAt ?? row.at;
    const ms = Date.parse(stamp);
    if (!Number.isFinite(ms)) return true;
    return Date.now() - ms <= DOMAIN_RULES.autoVerifyReopenDays * 24 * 60 * 60 * 1000;
  }

  async function handleReopen(taskId: string) {
    if (reopening[taskId]) return;
    setReopening((prev) => ({ ...prev, [taskId]: true }));
    setReopenError(null);
    try {
      await api.reopenTask(taskId);
      setReopenedIds((prev) => ({ ...prev, [taskId]: true }));
      onReopened?.();
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : "Failed to reopen task");
    } finally {
      setReopening((prev) => ({ ...prev, [taskId]: false }));
    }
  }

  const autoRows = rows.filter((r) => r.kind === "auto_verified");
  const decisionRows = rows.filter((r) => r.kind !== "auto_verified");

  function renderRow(row: (typeof rows)[number]) {
    const isAuto = row.kind === "auto_verified";
    const wasReopened = Boolean(row.reopened || reopenedIds[row.id]);
    return (
      <div key={row.rev} className="border-b border-[var(--border-subtle)] py-2 last:border-b-0">
        <button type="button" className="block w-full text-left text-sm" onClick={() => open(row.id)}>
          <span className="block text-xs text-[var(--text-secondary)]">{row.at.slice(0, 10)} · {row.title}</span>
          {row.request !== row.title && <span className="block">{row.request}</span>}
          <strong className="whitespace-pre-line">
            {row.kind === "answer"
              ? row.outcome
              : row.kind === "auto_verified"
                ? registryText(copy.autoVerified.title, lang)
                : registryText(copy[row.kind].title, lang)}
          </strong>
        </button>
        {isAuto && row.receipt && (
          <dl className="mt-1.5 space-y-0.5 text-xs text-[var(--text-secondary)]">
            <div><span className="font-medium">{registryText(copy.receiptProducer.title, lang)}:</span> {row.receipt.producer}</div>
            <div><span className="font-medium">{registryText(copy.receiptVerifier.title, lang)}:</span> {row.receipt.verifier}</div>
            <div><span className="font-medium">{registryText(copy.receiptCheck.title, lang)}:</span> {row.receipt.check}</div>
            <div><span className="font-medium">{registryText(copy.receiptEvidence.title, lang)}:</span> {row.receipt.evidence}</div>
            <div><span className="font-medium">{registryText(copy.receiptRollback.title, lang)}:</span> {row.receipt.rollback}</div>
          </dl>
        )}
        {isAuto && (
          <div className="mt-1.5">
            {wasReopened ? (
              <span className="text-xs text-[var(--text-secondary)]">{registryText(copy.reopened.title, lang)}</span>
            ) : isWithinReopenWindow(row) ? (
              <button
                type="button"
                disabled={Boolean(reopening[row.id])}
                onClick={() => void handleReopen(row.id)}
                className="rounded border border-[var(--border-subtle)] px-2 py-0.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                {registryText(copy.reopen.title, lang)}
              </button>
            ) : (
              <span className="text-xs text-[var(--text-secondary)]">{registryText(copy.reopenExpired.title, lang)}</span>
            )}
          </div>
        )}
      </div>
    );
  }

  return <details className="mb-3" onToggle={e => { if (e.currentTarget.open && state === "idle") void load(); }}>
    <summary className="cursor-pointer py-2 text-sm font-medium">{registryText(copy.title.title, lang)}</summary>
    {reopenError && <p className="py-1 text-xs text-red-600 dark:text-red-400">{reopenError}</p>}
    {autoRows.length > 0 && (
      <div className="mb-2">
        <div className="py-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          {registryText(copy.autoVerified.title, lang)}
        </div>
        {autoRows.map(renderRow)}
      </div>
    )}
    {decisionRows.length > 0 && (
      <div className="mb-2">
        {autoRows.length > 0 && (
          <div className="py-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            {registryText(copy.title.title, lang)}
          </div>
        )}
        {decisionRows.map(renderRow)}
      </div>
    )}
    {state === "loading" && <span role="status">…</span>}
    {state === "end" && !rows.length && <span>{registryText(copy.empty.title, lang)}</span>}
    {(state === "more" || state === "failed") && <button type="button" onClick={load}>{registryText(state === "more" ? copy.more.title : copy.retry.title, lang)}</button>}
  </details>;
}
