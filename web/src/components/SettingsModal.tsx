"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { LocalModeCard } from "./LocalModeCard";
import { ToggleRow } from "./ToggleRow";
import { AgentAccessPanel } from "./AgentAccessPanel";
import { BetaCardRestore, type BetaController } from "./BetaCard";
import { localMoment, localMomentForSettingsPage } from "@/lib/localMode";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  BookOpen,
  Bot,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  CirclePlus,
  Code,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  Globe,
  History,
  Info,
  KeyRound,
  Keyboard,
  Link2,
  LogOut,
  MessagesSquare,
  MonitorSmartphone,
  Palette,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  SlidersHorizontal,
  Plus,
  Sun,
  Trash2,
  Upload,
  UserCircle,
  Users,
  Wrench,
  X,
} from "lucide-react";
import {
  AGENT_ACCESS,
  DESIGN_TOKENS,
  FIRST_RUN,
  COMMUNITY_URL,
  HELP_URL,
  ICONS,
  agentMarkFor,
  deviceMarkFor,
  PLAN_UI,
  REGISTRY_LANGUAGES,
  SETTINGS_REGISTRY,
  SOURCE_URL,
  SURFACES_CATALOG,
  registryText,
} from "@/lib/generated/registries";
import { callCore, coreHasFunction, ensureCoreReady } from "@/lib/core";
import {
  downloadOpenExport,
  exportAsCsv,
  exportAsJson,
  exportAsMarkdown,
  parseImportFile,
  type ParsedBackupPreview,
} from "@/lib/export";
import { BackupZipError } from "@/lib/zip";
import { OPEN_EXPORT_FUNCTIONS, buildOpenExport, type OpenFormat } from "@/lib/openExport";
import { ChangelogModal } from "./ChangelogModal";
import { SIDEBAR_DESTINATIONS, destinationInfo } from "@/lib/destinations";
import type { HeaderTextureStyle } from "@/lib/headerWash";
import type { WebDisplayPrefs } from "@/lib/prefs";
import { ApiError, CLIENT_VERSION, type SeptenaApiClient } from "@/lib/api/client";
import { accountPlan, currentTier, planBrandHex, seePlanLabel, statusLine, tierBenefits, tierCard, tiersAbove, upsellMoment, type PlanTier } from "@/lib/plans";
import type { WebSyncEngine } from "@/lib/sync/engine";
import type {
  AccessSummary,
  CalendarSource,
  Entitlement,
  IcalFeedSettings,
  NotSyncedItem,
  SmartDestination,
  StoreSnapshot,
} from "@/lib/types";
import { HeaderWashPreview } from "./HeaderWash";
import { PlanBenefitRow, PlanHead, PlanMark, PlanPolicyLinks, PlanPriceLine, PlanSheet, PlanWash } from "./PlanLanguage";
import { previewAccess, previewEntitlement, type PlanPreviewPreset } from "@/lib/planPreview";
import { openWebManage, startWebCheckout } from "@/lib/webCheckout";
import { SignInMethodsSection } from "./SignInMethodsSection";
import { ImportSourcesPanel } from "./ImportSourcesPanel";
import { AccountAvatar, AvatarEditor, type AccountAvatarController } from "./Avatar";
import { avatarCopy } from "@/lib/avatar";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { copyToClipboard } from "@/lib/clipboard";
import { CONNECT_EXPLAINER, ChoiceMark, DirectoryButton, LISTED_DIRECTORIES, OTHER_AGENT_CHOICES, RegistrySvgMark, choiceCopyValue } from "./AgentConnect";

export type SettingsTab = (typeof SETTINGS_REGISTRY.desktopTabs)[number]["id"];

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  api: SeptenaApiClient;
  engine: WebSyncEngine;
  snapshot: StoreSnapshot;
  notSynced: NotSyncedItem[];
  onClearNotSynced: () => void;
  coreVersion: string;
  dayISO: string;
  isDark: boolean;
  accentHex: string;
  prefs: WebDisplayPrefs;
  onChangePref: <K extends keyof WebDisplayPrefs>(key: K, value: WebDisplayPrefs[K]) => void;
  onSignOut: () => void;
  onDeleteAccount: () => Promise<void>;
  onShowWelcomeAgain: () => void;
  onOpenShortcuts: () => void;
  /** Opens Contact Support (ADR 0054). */
  onOpenSupport: () => void;
  /** Unread support replies: a dot on the Contact Support row. */
  supportUnread: number;
  /** The account holds a beta tester's grant: shows the Beta tab (SUPPORT_SPEC §11.2). */
  betaTester: boolean;
  /** The beta state behind Settings ▸ Beta ▸ Checklist, which brings a closed Today card back (ADR 0079). */
  beta: BetaController;
  /** Opens Contact Support in beta mode (the `beta_feedback` surface). */
  onOpenBetaFeedback: () => void;
  /** The tab to show when the modal opens. Without it, the last tab stays. */
  initialTab?: SettingsTab;
  /** Called when the user switches tabs inside Settings so the URL stays in sync. */
  onTabChange?: (tab: SettingsTab) => void;
  /** The account avatar (#857). */
  accountAvatar: AccountAvatarController;
  /** Optional local plan preview override (`?previewPlan=...` / `/system`). */
  planPreview?: PlanPreviewPreset | null;
  /** Local mode (ADR 0077): no account. Server pages show the free-account card instead. */
  localMode?: boolean;
  /** Local mode: open the account step ("createAccount" or "account"). */
  onOpenAccount?: (card: "createAccount" | "account") => void;
  /** Called whenever subscribed calendar sources or hidden titles change so Agenda refreshes immediately. */
  onCalendarChanged?: () => void;
}

interface RegistryItem {
  kind: "pageLink" | "setting" | "customSurface";
  key?: string;
  page?: string;
  surface?: string;
  label?: string;
  detail?: string;
  icon?: string;
  statusKey?: string;
  visibility?: string;
  platforms?: readonly string[];
  featureId?: string;
}

interface RegistrySection {
  id: string;
  header?: string;
  footer?: string;
  /** The footer while signed in, when it differs (#1256). */
  footerSignedIn?: string;
  platforms?: readonly string[];
  /** `sheet`: the page header shows an add button (`addLabel`) that opens this section. */
  presentation?: string;
  addLabel?: string;
  addIcon?: string;
  items: readonly RegistryItem[];
}

interface RegistryPage {
  id: string;
  title: string;
  icon: string;
  depth: number;
  platforms?: readonly string[];
  featureId: string;
  sections: readonly RegistrySection[];
}

// The Beta tab (SUPPORT_SPEC §11.2) shows only for a beta tester.
const DESKTOP_TABS = SETTINGS_REGISTRY.desktopTabs;
const NON_TESTER_TABS = DESKTOP_TABS.filter((t) => t.id !== "beta");
const PAGES = SETTINGS_REGISTRY.pages as readonly RegistryPage[];
const PAGE_BY_ID = new Map<string, RegistryPage>(PAGES.map((p) => [p.id, p]));
const TAB_BY_ID = new Map<string, (typeof DESKTOP_TABS)[number]>(DESKTOP_TABS.map((t) => [t.id, t]));

const NEW_KEY_PROMPT = SURFACES_CATALOG.prompts.text.find((p) => p.id === "newAgentKey");
const RENAME_PROMPT = SURFACES_CATALOG.prompts.text.find((p) => p.id === "renameAgent");
const DISCONNECT_PROMPT = SURFACES_CATALOG.prompts.items.find((p) => p.id === "disconnectAgent");
const CLEAR_STATS_PROMPT = SURFACES_CATALOG.prompts.items.find((p) => p.id === "clearReflectionStats");
const AGENTS_COUNT_PHRASE = SURFACES_CATALOG.prompts.countPhrases.find((p) => p.id === "agents");
const DEVICES_COUNT_PHRASE = SURFACES_CATALOG.prompts.countPhrases.find((p) => p.id === "devices");
const KEY_CREATED_PROMPT = SURFACES_CATALOG.prompts.items.find((p) => p.id === "agentKeyCreated");
const BETA_TITLE_LABEL =
  SURFACES_CATALOG.support.copy.find((c) => c.id === "betaTitle")?.label ?? SURFACES_CATALOG.support.title;
const SUPPORT_UNREAD_LABEL =
  SURFACES_CATALOG.support.copy.find((c) => c.id === "unreadReply")?.label ?? SURFACES_CATALOG.support.title;
const CUSTOMIZABLE_SMART_LISTS: SmartDestination[] = SIDEBAR_DESTINATIONS.map((d) => d.id);
const CONNECTOR_URL = FIRST_RUN.connectorUrl;

const LUCIDE_BY_NAME: Record<string, ComponentType<{ className?: string }>> = {
  "user-circle": UserCircle,
  "sliders-horizontal": SlidersHorizontal,
  palette: Palette,
  cpu: Cpu,
  link: Link2,
  shield: Shield,
  info: Info,
  "monitor-smartphone": MonitorSmartphone,
  "key-round": KeyRound,
  users: Users,
  bot: Bot,
  "book-open": BookOpen,
  calendar: Calendar,
  sun: Sun,
  bell: Bell,
  globe: Globe,
  keyboard: Keyboard,
  "arrow-up-down": ArrowUpDown,
  "circle-plus": CirclePlus,
  "circle-help": CircleHelp,
  history: History,
  code: Code,
  "flask-conical": FlaskConical,
  send: Send,
  wrench: Wrench,
  activity: Activity,
  download: Download,
  upload: Upload,
};

function iconFor(iconId?: string): ComponentType<{ className?: string }> {
  if (!iconId) return Info;
  const lucide = (ICONS as Record<string, { lucide?: string }>)[iconId]?.lucide;
  return (lucide && LUCIDE_BY_NAME[lucide]) || Info;
}

/**
 * A connected agent's mark (Apple `SeptenaAgentMark`): its client's logo when the
 * registry knows the client (`icons.json` `agentLogos`), else the letters AI in a
 * rounded square. Drawn in the text color, not the accent.
 */
function AgentMark({ clientName }: { clientName: string }) {
  return <RegistrySvgMark mark={agentMarkFor(clientName)} />;
}

/**
 * A signed-in device's mark (Apple `SeptenaDeviceMark`): its platform logo when the
 * registry knows the client (`icons.json` `deviceLogos`), else a generic display
 * outline. Drawn in the text color, not the accent.
 */
function DeviceMark({ client }: { client?: string | null }) {
  return <RegistrySvgMark mark={deviceMarkFor(client)} />;
}

/** A device's `X-Septena-Client` name, in words (matches Apple/Android `deviceName`). */
function deviceName(client: string | null | undefined, lang: string): string {
  const lower = (client ?? "").toLowerCase();
  if (client === "septena-ios" || client === "septask-ios" || lower.includes("ios") || lower.includes("iphone") || lower.includes("ipad")) {
    return settingsCopy("access_devices", "deviceApplePhone", lang);
  }
  if (client === "septena-mac" || client === "septask-mac" || lower.includes("mac")) {
    return settingsCopy("access_devices", "deviceMac", lang);
  }
  if (client === "septena-watch" || client === "septask-watch" || lower.includes("watch")) {
    return settingsCopy("access_devices", "deviceWatch", lang);
  }
  if (lower.includes("android")) return settingsCopy("access_devices", "deviceAndroid", lang);
  if (lower.includes("web") || lower.includes("browser")) return settingsCopy("access_devices", "deviceBrowser", lang);
  if (lower.includes("windows") || lower === "win" || lower.startsWith("win32")) return "Windows";
  if (lower.includes("linux")) return "Linux";
  if (lower.includes("orb") || lower.includes("tinyseptena")) return "Septena Orb";
  return client || settingsCopy("access_devices", "deviceUnknown", lang);
}

function appliesToWeb(platforms?: readonly string[]): boolean {
  return !platforms || platforms.length === 0 || platforms.includes("web");
}

/** Byte size in the reader's language, as Apple's ByteCountFormatter (`device_storage`). */
function formatStorageBytes(bytes: number, lang: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(lang, { style: "unit", unit: units[unit], unitDisplay: "short", maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
}

function settingsCopy(
  owner: keyof typeof SETTINGS_REGISTRY.copy,
  id: string,
  lang: string,
  replacements?: Record<string, string>,
): string {
  const list = SETTINGS_REGISTRY.copy[owner] as ReadonlyArray<{ id: string; label: string }>;
  const raw = list.find((e) => e.id === id)?.label ?? id;
  let text = registryText(raw, lang);
  if (replacements) {
    for (const [k, v] of Object.entries(replacements)) {
      text = text.replace(`{${k}}`, v);
    }
  }
  return text;
}

export function SettingsModal({
  open,
  onClose,
  api,
  engine,
  snapshot,
  notSynced,
  onClearNotSynced,
  coreVersion,
  dayISO,
  isDark,
  accentHex,
  prefs,
  onChangePref,
  onSignOut,
  onDeleteAccount,
  onShowWelcomeAgain,
  onOpenShortcuts,
  onOpenSupport,
  supportUnread,
  betaTester,
  beta,
  onOpenBetaFeedback,
  initialTab,
  onTabChange,
  accountAvatar,
  planPreview = null,
  localMode = false,
  onOpenAccount,
  onCalendarChanged,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [pageStack, setPageStack] = useState<string[]>([]);
  const [access, setAccess] = useState<AccessSummary | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [planSheet, setPlanSheet] = useState<{ upsellId: string | null; tier: PlanTier | null } | null>(null);
  const [pairCode, setPairCode] = useState("");
  const [pairPreview, setPairPreview] = useState<{ kind: "connector" | "device"; client: string } | null>(null);
  const [pairReplaces, setPairReplaces] = useState("");
  const [pairStatus, setPairStatus] = useState<string | null>(null);
  const [renamingAgentId, setRenamingAgentId] = useState<string | null>(null);
  const [openAgentId, setOpenAgentId] = useState<string | null>(null);
  const [confirmingDisconnectId, setConfirmingDisconnectId] = useState<string | null>(null);
  const [keyNameDraft, setKeyNameDraft] = useState<string | null>(null);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  // The sheet section the page's add button opened (`presentation: sheet`).
  const [openSheetId, setOpenSheetId] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [welcomeNameDraft, setWelcomeNameDraft] = useState("");
  const [personalBriefDraft, setPersonalBriefDraft] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Clear reflection stats (#818): confirm open, request running, last failure.
  const [clearStatsConfirm, setClearStatsConfirm] = useState(false);
  const [clearingStats, setClearingStats] = useState(false);
  const [clearStatsFailed, setClearStatsFailed] = useState(false);

  const [ical, setIcal] = useState<IcalFeedSettings | null>(null);
  const [icalBusy, setIcalBusy] = useState(false);
  const [icalError, setIcalError] = useState<string | null>(null);
  const [calendarSources, setCalendarSources] = useState<CalendarSource[]>([]);
  const [calendarSourcesLoaded, setCalendarSourcesLoaded] = useState(false);
  const [calendarSourcesError, setCalendarSourcesError] = useState<string | null>(null);
  const [sourceUrlDraft, setSourceUrlDraft] = useState("");
  const [sourceAdding, setSourceAdding] = useState(false);
  const [sourceAddError, setSourceAddError] = useState<string | null>(null);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editingSourceTitle, setEditingSourceTitle] = useState("");
  const [sourceBusyId, setSourceBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailedId, setCopyFailedId] = useState<string | null>(null);
  const [confirmRotateIcal, setConfirmRotateIcal] = useState(false);

  const [skillText, setSkillText] = useState<string | null>(null);
  const [skillFailed, setSkillFailed] = useState(false);
  const [showSkill, setShowSkill] = useState(false);
  const [showAiExplainer, setShowAiExplainer] = useState(false);

  const [importPreview, setImportPreview] = useState<ParsedBackupPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Open-format export (ADR 0081) shows once the loaded core package can write the formats.
  const [openFormatsReady, setOpenFormatsReady] = useState(false);
  const [openExportMessage, setOpenExportMessage] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    return Notification.permission;
  });

  const applyTab = useCallback((next: SettingsTab) => {
    setTab(next);
    setPageStack([]);
    setOpenSheetId(null);
    setPairCode("");
    setPairPreview(null);
    setPairReplaces("");
    setPairStatus(null);
  }, []);

  const selectTab = useCallback(
    (next: SettingsTab) => {
      applyTab(next);
      onTabChange?.(next);
    },
    [applyTab, onTabChange],
  );

  const pushPage = useCallback((pageId: string) => {
    if (!PAGE_BY_ID.has(pageId)) return;
    setPageStack((prev) => [...prev, pageId]);
    setPairCode("");
    setPairPreview(null);
    setPairReplaces("");
    setPairStatus(null);
  }, []);

  const popPage = useCallback(() => {
    setPageStack((prev) => prev.slice(0, -1));
  }, []);

  useEffect(() => {
    if (open && initialTab) {
      applyTab(initialTab);
    }
  }, [applyTab, initialTab, open]);

  useEffect(() => {
    if (open) {
      setWelcomeNameDraft(
        typeof snapshot.settings.welcomeName === "string" ? snapshot.settings.welcomeName : "",
      );
      setPersonalBriefDraft(
        typeof snapshot.settings.personalBrief === "string" ? snapshot.settings.personalBrief : "",
      );
      setDeleteDialogOpen(false);
      setDeleteConfirmText("");
      setDeleteError(null);
      setImportError(null);
      setImportStatus(null);
    }
  }, [open, snapshot.settings.welcomeName, snapshot.settings.personalBrief]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void ensureCoreReady()
      .then(() => {
        if (!cancelled) {
          setOpenFormatsReady(Object.values(OPEN_EXPORT_FUNCTIONS).every((fn) => coreHasFunction(fn)));
        }
      })
      .catch(() => {
        if (!cancelled) setOpenFormatsReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleOpenExport = async (format: OpenFormat) => {
    setOpenExportMessage(null);
    try {
      await ensureCoreReady();
      if (!coreHasFunction(OPEN_EXPORT_FUNCTIONS[format])) {
        setOpenExportMessage(settingsCopy("export_formats", "openExportUnavailable", lang));
        return;
      }
      const result = buildOpenExport(snapshot, format, callCore, {
        noListTitle: settingsCopy("export_formats", "openExportNoList", lang),
      });
      downloadOpenExport(result.file);
      if (result.skipped > 0) {
        setOpenExportMessage(
          result.skipped === 1
            ? settingsCopy("export_formats", "openExportSkippedOne", lang)
            : settingsCopy("export_formats", "openExportSkippedOther", lang, { count: String(result.skipped) }),
        );
      }
    } catch {
      setOpenExportMessage(settingsCopy("export_formats", "exportFailed", lang));
    }
  };

  const loadAccess = useCallback(async () => {
    setAccessError(null);
    try {
      setAccess(await api.getAccessSummary());
    } catch (err) {
      setAccessError(err instanceof Error ? err.message : registryText("Could not load devices and agents", prefs.language));
    }
  }, [api, prefs.language]);

  const loadEntitlement = useCallback(async () => {
    try {
      setEntitlement(await api.getEntitlement());
    } catch {
      // Keep last known entitlement if offline.
    }
  }, [api]);

  const loadIcal = useCallback(async () => {
    setIcalError(null);
    try {
      setIcal(await api.getIcalSettings());
    } catch (err) {
      setIcalError(err instanceof Error ? err.message : registryText("Could not load calendar feed settings", prefs.language));
    }
  }, [api, prefs.language]);

  const loadCalendarSources = useCallback(async () => {
    setCalendarSourcesError(null);
    try {
      const list = await api.listCalendarSources();
      setCalendarSources(list);
      setCalendarSourcesLoaded(true);
    } catch (err) {
      setCalendarSourcesLoaded(true);
      setCalendarSourcesError(
        err instanceof Error ? err.message : settingsCopy("calendar_detail", "loadSourcesFailed", prefs.language),
      );
    }
  }, [api, prefs.language]);

  const activePageId = pageStack[pageStack.length - 1] ?? null;

  useEffect(() => {
    // Local mode has no account: nothing to read from the server (ADR 0077).
    if (!open || localMode) return;
    void loadEntitlement();
    if (tab === "account" || tab === "agents" || tab === "devices_access" || activePageId === "devices_access" || activePageId === "agents") {
      void loadAccess();
    }
    if (tab === "account") void accountAvatar.store.refresh();
    if (tab === "connections" || activePageId === "calendar") {
      void loadIcal();
      void loadCalendarSources();
    }
  }, [accountAvatar.store, activePageId, loadAccess, loadCalendarSources, loadEntitlement, loadIcal, localMode, open, tab]);

  // Escape closes an open confirmation first, then Settings. The avatar editor
  // and the plan sheet register their own layer on top.
  // Closing the add sheet reloads the agent list: a new agent may have connected.
  const closeSheet = useCallback(() => {
    setOpenSheetId(null);
    void loadAccess();
  }, [loadAccess]);

  useEscapeToClose(open, () => {
    if (openSheetId) closeSheet();
    else if (deleteDialogOpen) setDeleteDialogOpen(false);
    else if (confirmRotateIcal) setConfirmRotateIcal(false);
    else onClose();
  });

  // Every hook runs before this return: a hook after it changes the hook count
  // when `open` flips and React throws #310 (the whole app goes blank).
  const [changelogOpen, setChangelogOpen] = useState(false);
  if (!open) return null;

  const lang = prefs.language;
  const signedIn = Boolean(snapshot.userId);
  /** A section's footer for the sign-in state: signed in, `footerSignedIn` when it has one (#1256). */
  const sectionFooter = (sec: RegistrySection) => (signedIn ? (sec.footerSignedIn ?? sec.footer) : sec.footer);
  const effectiveEntitlement = previewEntitlement(planPreview, entitlement);
  const effectiveAccess = previewAccess(planPreview, access);
  const welcomeName =
    typeof snapshot.settings.welcomeName === "string" ? snapshot.settings.welcomeName.trim() : "";
  const plan = accountPlan(effectiveEntitlement, signedIn || Boolean(planPreview));
  const planCurrent = currentTier(plan);
  const planAbove = tiersAbove(plan);
  const planStatus = statusLine(plan);
  const planStatusText = planStatus ? registryText(planStatus.text, lang, planStatus.vars ?? {}) : null;
  const planBadge =
    planCurrent === "pro"
      ? registryText(PLAN_UI.proName, lang)
      : planCurrent === "plus"
        ? registryText(PLAN_UI.shortName, lang)
        : signedIn || Boolean(planPreview)
          ? registryText(PLAN_UI.status.free, lang)
          : null;
  const isPro = planCurrent === "pro";
  const isPlus = planCurrent !== null;
  // A plan bought on the web is managed in the customer portal (#43).
  const webOwned = !planPreview && (entitlement?.entitlements ?? []).some((r) => r.source === "stripe" && r.active);
  const currentAccent =
    typeof snapshot.settings.accentColor === "string" ? snapshot.settings.accentColor : "colorful";
  const activeFruit =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === currentAccent) ?? DESIGN_TOKENS.fruitAccents[0];
  const brandHex = planBrandHex(activeFruit, isDark);
  const currentTexture = (
    typeof snapshot.settings.canvasTexture === "string" ? snapshot.settings.canvasTexture : "none"
  ) as HeaderTextureStyle;
  const textureIntensity =
    typeof snapshot.settings.textureIntensity === "number" ? snapshot.settings.textureIntensity : 55;
  const textureMotion = snapshot.settings.textureMotion === "slowDrift" ? "slowDrift" : "still";
  const agentsPaused = Boolean(snapshot.settings.agentsPaused);
  const agentIndexOptIn = Boolean(snapshot.settings.agentIndexOptIn);
  const companionShowInbox = snapshot.settings.companionShowInbox !== false;
  const companionDayRing = Boolean(snapshot.settings.companionDayRing);

  // Synced smart list sidebar customization.
  const rawOrder = Array.isArray(snapshot.settings.smartListOrder)
    ? (snapshot.settings.smartListOrder as string[])
    : [];
  const hiddenSet = new Set<string>(
    Array.isArray(snapshot.settings.smartListHidden) ? (snapshot.settings.smartListHidden as string[]) : [],
  );
  const placementMap =
    snapshot.settings.smartListPlacement && typeof snapshot.settings.smartListPlacement === "object"
      ? (snapshot.settings.smartListPlacement as Record<string, "top" | "bottom">)
      : {};

  const orderedSmartListIds: SmartDestination[] = [
    ...rawOrder.filter((id): id is SmartDestination => CUSTOMIZABLE_SMART_LISTS.includes(id as SmartDestination)),
    ...CUSTOMIZABLE_SMART_LISTS.filter((id) => !rawOrder.includes(id)),
  ];

  const sectionFor = (id: SmartDestination): "top" | "bottom" => {
    if (id === "today") return "top";
    const info = destinationInfo(id);
    const override = info?.canMoveSection ? placementMap[id] : undefined;
    if (override === "top" || override === "bottom") return override;
    return info?.sidebarSection ?? "top";
  };

  const moveSmartListOrder = async (id: SmartDestination, delta: -1 | 1) => {
    const sec = sectionFor(id);
    const inSec = orderedSmartListIds.filter((x) => sectionFor(x) === sec);
    const idx = inSec.indexOf(id);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= inSec.length) return;
    const swapped = [...inSec];
    [swapped[idx], swapped[swapIdx]] = [swapped[swapIdx], swapped[idx]];
    const otherSec = orderedSmartListIds.filter((x) => sectionFor(x) !== sec);
    const nextOrder = sec === "top" ? [...swapped, ...otherSec] : [...otherSec, ...swapped];
    await engine.setSetting("smartListOrder", nextOrder);
  };

  const toggleSmartListHidden = async (id: SmartDestination) => {
    if (id === "today") return;
    const next = new Set(hiddenSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    await engine.setSetting("smartListHidden", Array.from(next));
  };

  const toggleSmartListSection = async (id: SmartDestination) => {
    if (id === "today") return;
    const nextSection = sectionFor(id) === "top" ? "bottom" : "top";
    await engine.setSetting("smartListPlacement", { ...placementMap, [id]: nextSection });
  };

  const resetSmartLists = async () => {
    await engine.setSetting("smartListOrder", []);
    await engine.setSetting("smartListHidden", []);
    await engine.setSetting("smartListPlacement", {});
  };

  // Every Copy button goes through `copyToClipboard`: a refused write shows
  // `copyFailed` instead of doing nothing (#1251).
  const copyText = async (id: string, value: string) => {
    const ok = await copyToClipboard(value);
    setCopyFailedId(ok ? null : id);
    if (!ok) return;
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

  const upsellFromApiError = (err: unknown): string | null => {
    if (!(err instanceof ApiError) || err.status !== 402) return null;
    try {
      const parsed = JSON.parse(err.rawBody) as { upsell?: unknown };
      if (typeof parsed.upsell === "string" && parsed.upsell) return parsed.upsell;
    } catch {
      // Ignore malformed error body.
    }
    return null;
  };

  const handleInspectCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pairCode.trim();
    if (!cleaned) return;
    setPairStatus(null);
    setPairPreview(null);
    setPairReplaces("");
    try {
      const res = await api.inspectPairingCode(cleaned);
      setPairPreview({ kind: res.kind, client: res.client });
    } catch (err) {
      setPairStatus(err instanceof Error ? err.message : settingsCopy("sign_in_approval", "invalidCode", lang));
    }
  };

  const handleApproveCode = async () => {
    if (!pairPreview) return;
    try {
      await api.approvePairingCode(pairCode.trim(), pairPreview.kind, undefined, pairReplaces || undefined);
      setPairStatus(
        pairPreview.kind === "connector"
          ? settingsCopy("sign_in_approval", "doneConnector", lang)
          : settingsCopy("sign_in_approval", "doneDevice", lang, { client: pairPreview.client }),
      );
      setPairPreview(null);
      setPairReplaces("");
      setPairCode("");
      void loadAccess();
    } catch (err) {
      const upsell = upsellFromApiError(err);
      if (upsell || (err instanceof ApiError && err.status === 402)) {
        setPairStatus(null);
        setPlanSheet({ upsellId: upsell, tier: null });
      } else {
        setPairStatus(err instanceof Error ? err.message : registryText("Approval failed", lang));
      }
    }
  };

  const handleIcalUpdate = async (body: { enabled?: boolean; scope?: "all" | "timed"; rotate?: boolean }) => {
    setIcalBusy(true);
    setIcalError(null);
    try {
      const updated = await api.updateIcalSettings(body);
      setIcal(updated);
      setConfirmRotateIcal(false);
    } catch (err) {
      setIcalError(err instanceof Error ? err.message : registryText("Could not update calendar feed", lang));
    } finally {
      setIcalBusy(false);
    }
  };

  const calendarHiddenTitles: string[] = Array.isArray(snapshot.settings.calendarHiddenTitles)
    ? (snapshot.settings.calendarHiddenTitles as string[])
    : [];
  const hiddenCalendarSet = new Set(calendarHiddenTitles);

  const handleAddCalendarSource = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = sourceUrlDraft.trim();
    if (!url || sourceAdding) return;
    setSourceAdding(true);
    setSourceAddError(null);
    try {
      const created = await api.createCalendarSource({ url });
      setCalendarSources((prev) => [...prev, created]);
      setSourceUrlDraft("");
      onCalendarChanged?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === "duplicate_calendar_source") {
        setSourceAddError(settingsCopy("calendar_detail", "duplicateSource", lang));
      } else if (err instanceof ApiError && err.code === "calendar_source_limit_reached") {
        let max = "10";
        try {
          const parsed = JSON.parse(err.rawBody) as { max?: unknown };
          if (typeof parsed.max === "number") max = String(parsed.max);
        } catch {
          // Default to 10.
        }
        setSourceAddError(settingsCopy("calendar_detail", "sourceLimitReached", lang, { max }));
      } else if (err instanceof ApiError && err.message) {
        setSourceAddError(err.message);
      } else {
        setSourceAddError(settingsCopy("calendar_detail", "addSourceFailed", lang));
      }
    } finally {
      setSourceAdding(false);
    }
  };

  const handleToggleCalendarHidden = async (title: string) => {
    const next = new Set(calendarHiddenTitles);
    if (next.has(title)) next.delete(title);
    else next.add(title);
    await engine.setSetting("calendarHiddenTitles", Array.from(next));
    onCalendarChanged?.();
  };

  const handleSaveCalendarRename = async (source: CalendarSource) => {
    const nextTitle = editingSourceTitle.trim();
    if (!nextTitle || nextTitle === source.title) {
      setEditingSourceId(null);
      return;
    }
    setSourceBusyId(source.id);
    setCalendarSourcesError(null);
    try {
      const updated = await api.updateCalendarSource(source.id, { title: nextTitle });
      setCalendarSources((prev) => prev.map((s) => (s.id === source.id ? updated : s)));
      if (hiddenCalendarSet.has(source.title)) {
        const nextHidden = Array.from(
          new Set(calendarHiddenTitles.map((t) => (t === source.title ? updated.title : t))),
        );
        await engine.setSetting("calendarHiddenTitles", nextHidden);
      }
      setEditingSourceId(null);
      onCalendarChanged?.();
    } catch (err) {
      setCalendarSourcesError(
        err instanceof Error ? err.message : settingsCopy("calendar_detail", "updateSourceFailed", lang),
      );
    } finally {
      setSourceBusyId(null);
    }
  };

  const handleRemoveCalendarSource = async (source: CalendarSource) => {
    setSourceBusyId(source.id);
    setCalendarSourcesError(null);
    try {
      await api.deleteCalendarSource(source.id);
      const remaining = calendarSources.filter((s) => s.id !== source.id);
      setCalendarSources(remaining);
      if (editingSourceId === source.id) setEditingSourceId(null);
      if (hiddenCalendarSet.has(source.title) && !remaining.some((s) => s.title === source.title)) {
        await engine.setSetting(
          "calendarHiddenTitles",
          calendarHiddenTitles.filter((t) => t !== source.title),
        );
      }
      onCalendarChanged?.();
    } catch (err) {
      setCalendarSourcesError(
        err instanceof Error ? err.message : settingsCopy("calendar_detail", "removeSourceFailed", lang),
      );
    } finally {
      setSourceBusyId(null);
    }
  };

  const handlePickImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportError(null);
    setImportStatus(null);
    try {
      setImportPreview(await parseImportFile(file));
    } catch (err) {
      setImportError(
        err instanceof BackupZipError ? settingsCopy("backup_import", err.copyId, lang)
          : err instanceof Error ? err.message : settingsCopy("backup_import", "importFailed", lang),
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const { imported, skippedAttachments } = await engine.importBackup(importPreview);
      const status = [settingsCopy("backup_import", "importedCount", lang, { count: String(imported) })];
      if (skippedAttachments > 0) {
        status.push(settingsCopy("backup_import", "importAttachmentsSkipped", lang, { count: String(skippedAttachments) }));
      }
      setImportStatus(status.join(" "));
      setImportPreview(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : settingsCopy("backup_import", "importFailed", lang));
    } finally {
      setImporting(false);
    }
  };

  const handleRequestNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
  };

  const handleToggleSkillBrief = async () => {
    const next = !showSkill;
    setShowSkill(next);
    if (next && skillText === null) {
      // A failed load never becomes the text that Copy Skill copies (#1251).
      try {
        const text = await api.fetchSkillMarkdown();
        if (text.trim()) {
          setSkillText(text);
          setSkillFailed(false);
        } else {
          setSkillFailed(true);
        }
      } catch {
        setSkillFailed(true);
      }
    }
  };

  const handleClearReflectionStats = async () => {
    if (clearingStats) return;
    setClearingStats(true);
    setClearStatsFailed(false);
    try {
      await engine.clearReflectionStats();
      setClearStatsConfirm(false);
    } catch {
      setClearStatsFailed(true);
    } finally {
      setClearingStats(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deletingAccount) return;
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await onDeleteAccount();
      onClose();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : settingsCopy("delete_account", "failed", lang));
    } finally {
      setDeletingAccount(false);
    }
  };

  const isItemVisible = (item: RegistryItem): boolean => {
    if (!appliesToWeb(item.platforms)) return false;
    if (item.visibility === "signedIn") return signedIn;
    if (item.visibility === "signedOut") return !signedIn;
    if (item.visibility === "betaTester") return betaTester;
    if (item.visibility === "debugOnly" || item.visibility === "minAppleOS27") return false;
    return true;
  };

  const statusText = (statusKey?: string): string | null => {
    if (!statusKey) return null;
    switch (statusKey) {
      case "planStatus":
        return planStatusText;
      case "agentsStatus": {
        const paused = settingsCopy("access_agents", "paused", lang);
        const count = effectiveAccess ? `${effectiveAccess.connections.length}` : null;
        if (agentsPaused) return count ? `${count} · ${paused}` : paused;
        return count;
      }
      case "devicesStatus": {
        if (!effectiveAccess) return null;
        const n = effectiveAccess.devices.length;
        return DEVICES_COUNT_PHRASE
          ? n === 1
            ? registryText(DEVICES_COUNT_PHRASE.label.one, lang)
            : registryText(DEVICES_COUNT_PHRASE.label.other, lang, { count: n })
          : String(n);
      }
      case "aiMode": {
        const opts = SETTINGS_REGISTRY.keys.aiMode.options;
        const match = opts.find((o) => o.value === prefs.aiMode);
        return match ? registryText(match.title, lang) : null;
      }
      case "calendarStatus": {
        const hasVisibleSources =
          prefs.tasksShowCalendarEvents &&
          calendarSources.some((s) => !hiddenCalendarSet.has(s.title));
        if (hasVisibleSources || ical?.enabled) return registryText("On", lang);
        if (!ical && !calendarSourcesLoaded) return null;
        return registryText("Off", lang);
      }
      default:
        return null;
    }
  };


  const replacesPrompt = SURFACES_CATALOG.prompts.items.find((i) => i.id === "agentReplaces");

  const renderApproveCodeBox = (placeholder: string, footer: string) => (
    <div className="space-y-2.5">
      <form onSubmit={(e) => void handleInspectCode(e)} className="flex gap-2">
        <input
          type="text"
          value={pairCode}
          onChange={(e) => setPairCode(e.target.value)}
          placeholder={placeholder}
          className="font-mono-tabular min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-transparent px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          disabled={!pairCode.trim()}
          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-40"
          style={{ color: "var(--accent-check)" }}
        >
          {settingsCopy("sign_in_approval", "continue", lang)}
        </button>
      </form>
      {pairPreview && (
        <div className="space-y-2 rounded-lg bg-[var(--bg-hover)] p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span>
              {pairPreview.kind === "connector"
                ? settingsCopy("sign_in_approval", "confirmConnector", lang, { client: pairPreview.client })
                : settingsCopy("sign_in_approval", "confirmDevice", lang, { client: pairPreview.client })}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPairPreview(null);
                  setPairReplaces("");
                }}
                className="rounded-md px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                {settingsCopy("sign_in_approval", "dontApprove", lang)}
              </button>
              <button
                type="button"
                onClick={() => void handleApproveCode()}
                className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium"
                style={{ color: "var(--accent-check)" }}
              >
                {settingsCopy("sign_in_approval", "approve", lang)}
              </button>
            </div>
          </div>
          {pairPreview.kind === "connector" && effectiveAccess && effectiveAccess.connections.length > 0 && replacesPrompt && (
            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
              <label htmlFor="pair-replaces-select" className="text-[11px] text-[var(--text-secondary)]">
                {registryText(replacesPrompt.title ?? "", lang)}
              </label>
              <select
                id="pair-replaces-select"
                value={pairReplaces}
                onChange={(e) => setPairReplaces(e.target.value)}
                className="max-w-[60%] rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
              >
                <option value="">
                  {registryText(replacesPrompt.options?.[0]?.title ?? "Nothing, a new agent", lang)}
                </option>
                {effectiveAccess.connections.map((conn) => (
                  <option key={conn.id} value={conn.id}>
                    {conn.name || conn.clientName || conn.clientId || conn.id}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
      {pairStatus && <p className="text-xs text-[var(--text-secondary)]">{pairStatus}</p>}
      <p className="text-[11px] text-[var(--text-secondary)]">{footer}</p>
    </div>
  );

  const renderSettingItem = (item: RegistryItem) => {
    const key = item.key;
    if (!key) return null;
    const label = registryText(item.label ?? key, lang);
    const detail = item.detail ? registryText(item.detail, lang) : undefined;
    switch (key) {
      case "todayGroupByList":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={prefs.todayGroupByList}
            onChange={(v) => onChangePref("todayGroupByList", v)}
          />
        );
      case "betaFeedbackButton":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={prefs.betaFeedbackButton}
            onChange={(v) => onChangePref("betaFeedbackButton", v)}
          />
        );
      case "tasksFilingSuggestions":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={prefs.tasksFilingSuggestions}
            onChange={(v) => onChangePref("tasksFilingSuggestions", v)}
          />
        );
      case "agentsPaused":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={agentsPaused}
            onChange={(v) => void engine.setSetting("agentsPaused", v)}
          />
        );
      case "agentIndexOptIn":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={agentIndexOptIn}
            onChange={(v) => void engine.setSetting("agentIndexOptIn", v)}
          />
        );
      case "personalBrief": {
        const saved = typeof snapshot.settings.personalBrief === "string" ? snapshot.settings.personalBrief : "";
        const maxLen = 8000;
        const dirty = personalBriefDraft !== saved;
        const commitBrief = () => {
          const clamped = personalBriefDraft.slice(0, maxLen);
          if (clamped !== personalBriefDraft) setPersonalBriefDraft(clamped);
          if (clamped !== saved) {
            void engine.setSetting("personalBrief", clamped);
          }
        };
        return (
          <div className="space-y-2 py-2.5">
            <textarea
              aria-label={label}
              value={personalBriefDraft}
              maxLength={maxLen}
              rows={5}
              placeholder={detail}
              onChange={(e) => setPersonalBriefDraft(e.target.value.slice(0, maxLen))}
              onBlur={commitBrief}
              className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:outline-none"
            />
            {(dirty || personalBriefDraft.length > 6000) && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="tabular-nums">
                  {personalBriefDraft.length} / {maxLen}
                </span>
                {dirty && (
                  <button
                    type="button"
                    onClick={commitBrief}
                    className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:opacity-90"
                  >
                    {registryText("Save", lang)}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      }
      case "companionShowInbox":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={companionShowInbox}
            onChange={(v) => void engine.setSetting("companionShowInbox", v)}
          />
        );
      case "companionDayRing":
        return (
          <ToggleRow
            label={label}
            detail={detail}
            checked={companionDayRing}
            onChange={(v) => void engine.setSetting("companionDayRing", v)}
          />
        );
      case "agentCommentNotifications": {
        const opts = SETTINGS_REGISTRY.keys.agentCommentNotifications.options;
        const current =
          typeof snapshot.settings.agentCommentNotifications === "string"
            ? snapshot.settings.agentCommentNotifications
            : SETTINGS_REGISTRY.keys.agentCommentNotifications.default;
        return (
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--text-primary)]">{label}</p>
              {detail && <p className="text-[11px] text-[var(--text-secondary)]">{detail}</p>}
            </div>
            <select
              value={current}
              onChange={(e) => void engine.setSetting("agentCommentNotifications", e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {opts.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {registryText(opt.title, lang)}
                </option>
              ))}
            </select>
          </div>
        );
      }
      case "textSizeStep":
        return (
          <div className="py-2.5">
            <p className="mb-2 text-xs font-medium text-[var(--text-primary)]">{label}</p>
            <div className="grid grid-cols-5 gap-1.5">
              {DESIGN_TOKENS.textScale.steps.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onChangePref("textSizeStep", s.step)}
                  className={`rounded-lg border px-2 py-1.5 text-xs transition-colors ${
                    prefs.textSizeStep === s.step
                      ? "border-[var(--accent)] bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {registryText(s.label, lang)}
                </button>
              ))}
            </div>
          </div>
        );
      case "aiMode": {
        const opts = SETTINGS_REGISTRY.keys.aiMode.options;
        const desc =
          prefs.aiMode === "onDeviceOnly"
            ? settingsCopy("aiMode", "onDeviceOnlyNoModel", lang)
            : prefs.aiMode === "auto"
              ? settingsCopy("aiMode", "autoNoModel", lang)
              : settingsCopy("aiMode", "useMyClaude", lang, { app: "Septena" });
        return (
          <div className="space-y-2.5 py-2">
            <div className="grid grid-cols-3 gap-2">
              {opts.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangePref("aiMode", opt.value as WebDisplayPrefs["aiMode"])}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                    prefs.aiMode === opt.value
                      ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {registryText(opt.title, lang)}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">{desc}</p>
          </div>
        );
      }
      default:
        return null;
    }
  };

  const renderSurface = (item: RegistryItem) => {
    const surface = item.surface;
    if (!surface) return null;
    switch (surface) {
      case "account_profile_editor":
        return (
          <div className="py-2">
            {signedIn && (
              <div className="mb-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setAvatarEditorOpen(true)}
                  aria-label={avatarCopy("edit", lang)}
                  title={avatarCopy("edit", lang)}
                  className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <AccountAvatar api={api} state={accountAvatar.state} name={welcomeName} isDark={isDark} size={56} />
                </button>
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setAvatarEditorOpen(true)}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    {avatarCopy("edit", lang)}
                  </button>
                  {accountAvatar.state.photoProblem && (
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {avatarCopy(accountAvatar.state.photoProblem, lang)}
                    </p>
                  )}
                </div>
              </div>
            )}
            <label className="block text-xs font-medium text-[var(--text-primary)]">
              {registryText(item.label ?? "Your name", lang)}
            </label>
            <input
              type="text"
              value={welcomeNameDraft}
              onChange={(e) => setWelcomeNameDraft(e.target.value)}
              onBlur={() => {
                const trimmed = welcomeNameDraft.trim();
                if (trimmed !== (snapshot.settings.welcomeName ?? "")) {
                  void engine.setSetting("welcomeName", trimmed);
                }
              }}
              placeholder={registryText(item.label ?? "Your name", lang)}
              className="mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-transparent px-3 py-1.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        );

      case "sync_account_status": {
        const syncHeader =
          SETTINGS_REGISTRY.pages.find((p) => p.id === "account")?.sections.find((s) => s.id === "sync")?.header ??
          "Sync";
        return (
          <div className="space-y-3 py-2">
            {snapshot.userId && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">{registryText(syncHeader, lang)}</span>
                  <span className="text-[var(--text-secondary)]">
                    {settingsCopy("sync_account_status", "syncing", lang)}
                  </span>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--text-primary)]">
                        {settingsCopy("sync_account_status", "accountIdLabel", lang)}
                      </p>
                      <p className="font-mono-tabular mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                        {snapshot.userId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText("account-id", snapshot.userId!)}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      {copiedId === "account-id" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>{settingsCopy("sync_account_status", "copied", lang)}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>{settingsCopy("sync_account_status", "copy", lang)}</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("sync_account_status", "accountIdFooter", lang)}
                  </p>
                </div>
                {!isPlus && (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("sync_account_status", "freeSyncFooter", lang)}
                  </p>
                )}
              </>
            )}
            <div className="border-t border-[var(--border-subtle)] pt-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSignOut();
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <LogOut className="h-3.5 w-3.5" />
                {registryText("Sign out and clear local browser data", lang)}
              </button>
            </div>
          </div>
        );
      }

      case "delete_account":
        return (
          <div className="space-y-3 py-2">
            <button
              type="button"
              onClick={() => setDeleteDialogOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--overdue-red)]/35 px-3 py-1.5 text-xs font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {settingsCopy("delete_account", "button", lang)}
            </button>
            <p className="text-[11px] text-[var(--text-secondary)]">
              {settingsCopy("delete_account", "footer", lang)}
            </p>
            {deleteDialogOpen && (
              <div className="space-y-2.5 rounded-xl border border-[var(--overdue-red)]/40 bg-[var(--overdue-red)]/5 p-3.5 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">
                  {settingsCopy("delete_account", "title", lang)}
                </p>
                <p className="text-[var(--text-secondary)]">
                  {settingsCopy("delete_account", "intro", lang)}
                </p>
                <ul className="list-disc space-y-0.5 pl-4 text-[var(--text-secondary)]">
                  <li>{settingsCopy("delete_account", "tasks", lang)}</li>
                  <li>{settingsCopy("delete_account", "attachments", lang)}</li>
                  <li>{settingsCopy("delete_account", "conversations", lang)}</li>
                  <li>{settingsCopy("delete_account", "settings", lang)}</li>
                </ul>
                <p className="text-[var(--text-secondary)]">
                  {settingsCopy("delete_account", "consequence", lang)}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={registryText("Type “{word}” to confirm", lang, { word: "DELETE" })}
                    className="font-mono-tabular min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteDialogOpen(false);
                      setDeleteConfirmText("");
                    }}
                    className="rounded-lg bg-[var(--bg-hover)] px-3 py-1.5 font-medium text-[var(--text-primary)]"
                  >
                    {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                  </button>
                  <button
                    type="button"
                    disabled={deleteConfirmText.trim().toUpperCase() !== "DELETE" || deletingAccount}
                    onClick={() => void handleDeleteAccount()}
                    className="rounded-lg bg-[var(--overdue-red)] px-3 py-1.5 font-medium text-white disabled:opacity-40"
                  >
                    {deletingAccount ? registryText("Deleting…", lang) : settingsCopy("delete_account", "button", lang)}
                  </button>
                </div>
                {deleteError && <p className="text-[var(--overdue-red)]">{deleteError}</p>}
              </div>
            )}
          </div>
        );

      case "access_devices": {
        const devicesHeader =
          SETTINGS_REGISTRY.pages.find((p) => p.id === "devices_access")?.sections.find((s) => s.id === "devices")
            ?.header ?? "Devices";
        return (
          <div className="space-y-2 py-2">
            {effectiveAccess && (
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">{registryText(devicesHeader, lang)}</span>
              </div>
            )}
            {accessError && <p className="text-xs text-[var(--overdue-red)]">{accessError}</p>}
            {(effectiveAccess?.devices ?? []).map((dev) => (
              <div
                key={dev.sid}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <DeviceMark client={dev.client} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-[var(--text-primary)]">
                        {deviceName(dev.client, lang)}
                        {dev.current && (
                          <span className="ml-2 rounded bg-[var(--bg-selected)] px-1.5 py-0.5 text-[10px]">
                            {settingsCopy("access_devices", "currentDevice", lang)}
                          </span>
                        )}
                      </p>
                      {(dev.lastSeen ?? dev.lastUsedAt) && (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {settingsCopy(
                            "access_devices",
                            dev.syncing === false ? "activeNotSyncing" : "active",
                            lang,
                            { time: new Date((dev.lastSeen ?? dev.lastUsedAt)!).toLocaleDateString() },
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                  {!dev.current && (
                    <button
                      type="button"
                      disabled={Boolean(planPreview) || dev.sid.startsWith("preview-")}
                      onClick={async () => {
                        if (planPreview || dev.sid.startsWith("preview-")) return;
                        await api.revokeDevice(dev.sid);
                        void loadAccess();
                      }}
                      className="rounded px-2 py-1 text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-40"
                    >
                      {registryText("Sign out", lang)}
                    </button>
                  )}
                </div>
                {/* A device's widgets are a part of it, not a row of their own (#1119). */}
                {(dev.widgets ?? []).map((w) => (
                  <div
                    key={w.sid}
                    className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 pl-[calc(1rem+0.625rem)]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[var(--text-primary)]">{settingsCopy("access_devices", "widgets", lang)}</p>
                      {w.lastSeen != null && (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {settingsCopy("access_devices", "active", lang, {
                            time: new Date(w.lastSeen).toLocaleDateString(),
                          })}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={settingsCopy("access_devices", "signOutWidgets", lang)}
                      disabled={Boolean(planPreview) || w.sid.startsWith("preview-")}
                      onClick={async () => {
                        if (planPreview || w.sid.startsWith("preview-")) return;
                        await api.revokeDevice(w.sid);
                        void loadAccess();
                      }}
                      className="rounded px-2 py-1 text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-40"
                    >
                      {registryText("Sign out", lang)}
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      }

      case "sign_in_approval": {
        // The web approval box has no Scan Code button, so its footer says to type the code (#1255).
        const typeFooter = settingsCopy("sign_in_approval", "footerNoCamera", lang);
        const approvalFooter = !isPlus
          ? `${typeFooter} ${settingsCopy("access_devices", "addDeviceFreeFooter", lang)}`
          : typeFooter;
        return (
          <div className="py-2">
            <p className="mb-2 text-xs font-medium text-[var(--text-primary)]">
              {settingsCopy("sign_in_approval", "title", lang)}
            </p>
            {renderApproveCodeBox(
              settingsCopy("sign_in_approval", "codePlaceholder", lang),
              approvalFooter,
            )}
          </div>
        );
      }

      case "plus_offer":
        return (
          <div className="space-y-4 py-2 text-xs">
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
              <PlanWash tier={planCurrent ?? "plus"} isDark={isDark} brandHex={brandHex} height={150} />
              <div className="relative z-10">
                {planCurrent ? (
                  <PlanHead
                    tier={planCurrent}
                    lang={lang}
                    line={
                      planStatusText ?? registryText(tierCard(planCurrent)?.detail ?? "", lang)
                    }
                  />
                ) : (
                  <div>
                    <p className="text-base font-bold text-[var(--text-primary)]">{registryText(PLAN_UI.headline, lang)}</p>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{registryText(PLAN_UI.subhead, lang)}</p>
                    {planStatusText ? (
                      <p className="mt-2 text-xs text-[var(--text-secondary)]">{planStatusText}</p>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
            {planCurrent ? (
              <div className="space-y-3">
                <p className="text-xs font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                  {registryText(PLAN_UI.paywall.yourPlanIncludes, lang)}
                </p>
                {(planCurrent === "pro" ? PLAN_UI.benefits.pro : PLAN_UI.benefits.plus).map((b) => (
                  <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                ))}
              </div>
            ) : null}
            {planAbove.map((t) => (
              <div key={t} className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <PlanWash tier={t} isDark={isDark} brandHex={brandHex} height={120} />
                <div className="relative z-10 space-y-3">
                  <PlanHead tier={t} lang={lang} markSize={40} line={registryText(tierCard(t)?.detail ?? "", lang)} />
                  {tierBenefits(t).map((b) => (
                    <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                  ))}
                  <PlanPriceLine tier={t} lang={lang} />
                  <button
                    type="button"
                    onClick={() => setPlanSheet({ upsellId: null, tier: t })}
                    className="rounded-lg px-3 py-1.5 text-sm font-semibold"
                    style={{ background: "var(--brand)", color: "var(--brand-ink)" }}
                  >
                    {registryText(seePlanLabel(t), lang)}
                  </button>
                </div>
              </div>
            ))}
            {planAbove.length > 0 ? (
              <p className="text-[11px] text-[var(--text-secondary)]">
                {registryText(PLAN_UI.checkout.open ? PLAN_UI.priceFootnote : PLAN_UI.checkout.notice, lang)}
              </p>
            ) : null}
            {webOwned ? (
              <div>
                <button
                  type="button"
                  onClick={() => void openWebManage(api)}
                  className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {registryText(PLAN_UI.actions.manage, lang)}
                </button>
              </div>
            ) : null}
            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              {/* Nothing to cancel while checkout is closed (#1592). */}
              {PLAN_UI.promises.filter((p) => PLAN_UI.checkout.open || p.id !== "cancel").map((p) => (
                <div key={p.id}>
                  <p className="font-medium text-[var(--text-primary)]">{registryText(p.title, lang)}</p>
                  <p className="text-[11px] text-[var(--text-secondary)]">{registryText(p.detail, lang)}</p>
                </div>
              ))}
            </div>
            <a
              href={PLAN_UI.compareURL}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs text-[var(--accent)] hover:underline"
            >
              {registryText(PLAN_UI.paywall.compareAll, lang)}
            </a>
            <div className="text-xs text-[var(--text-secondary)] [&>p]:justify-start">
              <PlanPolicyLinks lang={lang} />
            </div>
          </div>
        );

      case "smart_lists_editor":
        return (
          <div className="space-y-4 py-2 text-xs">
            {(["top", "bottom"] as const).map((sec) => {
              const ids = orderedSmartListIds.filter((id) => sectionFor(id) === sec);
              return (
                <div key={sec}>
                  <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                    {settingsCopy("smart_lists_editor", sec === "top" ? "topHeader" : "bottomHeader", lang)}
                  </p>
                  {ids.length === 0 ? (
                    <p className="py-1 text-[var(--text-secondary)]">
                      {settingsCopy("smart_lists_editor", "empty", lang)}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {ids.map((id, idx) => {
                        const reg = destinationInfo(id);
                        const isHidden = hiddenSet.has(id);
                        const locked = id === "today";
                        return (
                          <div
                            key={id}
                            className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5"
                          >
                            <span
                              className={`min-w-0 flex-1 truncate font-medium ${
                                isHidden ? "text-[var(--text-secondary)] line-through" : "text-[var(--text-primary)]"
                              }`}
                            >
                              {registryText(reg?.title ?? id, lang)}
                            </span>
                            <span className="text-[10px] text-[var(--text-secondary)]">
                              {settingsCopy(
                                "smart_lists_editor",
                                reg?.visibility === "whenNonEmpty" ? "whenNonEmpty" : "alwaysShown",
                                lang,
                              )}
                            </span>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void moveSmartListOrder(id, -1)}
                              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                              title={settingsCopy("smart_lists_editor", "moveUp", lang)}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === ids.length - 1}
                              onClick={() => void moveSmartListOrder(id, 1)}
                              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                              title={settingsCopy("smart_lists_editor", "moveDown", lang)}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            {!locked && (
                              <>
                                {destinationInfo(id)?.canMoveSection && (
                                  <button
                                    type="button"
                                    onClick={() => void toggleSmartListSection(id)}
                                    className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                    title={settingsCopy(
                                      "smart_lists_editor",
                                      sec === "top" ? "moveBelow" : "moveAbove",
                                      lang,
                                    )}
                                  >
                                    {sec === "top" ? `↓ ${registryText("Below", lang)}` : `↑ ${registryText("Above", lang)}`}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void toggleSmartListHidden(id)}
                                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                  title={registryText(isHidden ? "Show in sidebar" : "Hide from sidebar", lang)}
                                >
                                  {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-[var(--text-secondary)]">
                {settingsCopy("smart_lists_editor", "bottomFooterButtons", lang)}
              </span>
              <button
                type="button"
                onClick={() => void resetSmartLists()}
                className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                {settingsCopy("smart_lists_editor", "reset", lang)}
              </button>
            </div>
          </div>
        );

      case "browser_notifications":
        return (
          <div className="flex items-center justify-between gap-3 py-2 text-xs">
            <div className="flex items-center gap-2.5">
              <Bell className="h-4 w-4 text-[var(--accent)]" />
              <div>
                <p className="font-medium text-[var(--text-primary)]">
                  {registryText(item.label ?? "Timed reminders", lang)}
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {registryText(
                    notifPerm === "granted"
                      ? "Browser notifications are on for task reminders."
                      : notifPerm === "denied"
                        ? "Browser notifications are blocked. Reminders still show as banners in the app."
                        : notifPerm === "unsupported"
                          ? "Reminders show as banners while Septena is open in this browser."
                          : "Allow browser notifications to get an alert when a task reminder is due.",
                    lang,
                  )}
                </p>
              </div>
            </div>
            {notifPerm === "default" && (
              <button
                type="button"
                onClick={() => void handleRequestNotifications()}
                className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium"
                style={{ color: "var(--accent-check)" }}
              >
                {registryText("Allow notifications", lang)}
              </button>
            )}
          </div>
        );

      case "web_language":
        return (
          <div className="flex flex-wrap gap-1.5 py-2">
            {REGISTRY_LANGUAGES.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onChangePref("language", l)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  prefs.language === l
                    ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        );

      case "accent_color":
        return (
          <div className="space-y-5 py-2">
            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {registryText("Appearance", lang)}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {SETTINGS_REGISTRY.keys.appearanceMode.options.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => onChangePref("appearanceMode", m.value as WebDisplayPrefs["appearanceMode"])}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      prefs.appearanceMode === m.value
                        ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {registryText(m.title, lang)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {registryText(item.label ?? "Accent", lang)}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {DESIGN_TOKENS.fruitAccents.map((fruit) => {
                  const selected = currentAccent === fruit.id;
                  const swatch = isDark ? fruit.dark : fruit.light;
                  return (
                    <button
                      key={fruit.id}
                      type="button"
                      onClick={() => void engine.setSetting("accentColor", fruit.id)}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full"
                        style={{ backgroundColor: swatch }}
                      />
                      <span className="truncate font-medium">{fruit.name}</span>
                      {selected && <Check className="ml-auto h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {registryText("Header Texture", lang)}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {DESIGN_TOKENS.textures.map((tex) => {
                  const selected = currentTexture === tex.id;
                  return (
                    <button
                      key={tex.id}
                      type="button"
                      onClick={() => void engine.setSetting("canvasTexture", tex.id)}
                      className={`flex flex-col overflow-hidden rounded-xl border p-2 text-left transition-colors ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                          : "border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="mb-1.5 h-11 w-full overflow-hidden rounded-md bg-[var(--bg-canvas)]">
                        <HeaderWashPreview
                          style={tex.id as HeaderTextureStyle}
                          isDark={isDark}
                          accentHex={accentHex}
                          intensity={textureIntensity}
                          dayISO={dayISO}
                        />
                      </div>
                      <span className="text-xs font-medium text-[var(--text-primary)]">{tex.name}</span>
                      <span className="text-[10px] text-[var(--text-secondary)]">{tex.tag}</span>
                    </button>
                  );
                })}
              </div>

              {currentTexture !== "none" && (
                <div className="mt-3 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-[var(--text-primary)]">{registryText("Intensity", lang)}</span>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={textureIntensity}
                      onChange={(e) => void engine.setSetting("textureIntensity", Number(e.target.value))}
                      className="w-40 accent-[var(--accent)]"
                    />
                    <span className="font-mono-tabular w-9 text-right text-[var(--text-secondary)]">
                      {textureIntensity}%
                    </span>
                  </div>
                  <ToggleRow
                    label={registryText("Slow drift", lang)}
                    detail={registryText("Refreshes daily · pauses under Reduce Motion.", lang)}
                    checked={textureMotion === "slowDrift"}
                    onChange={(v) => void engine.setSetting("textureMotion", v ? "slowDrift" : "still")}
                  />
                </div>
              )}
            </div>
          </div>
        );

      case "access_agents": {
        const agentsCount = effectiveAccess?.agents?.count ?? effectiveAccess?.connections.length ?? 0;
        const agentsHeader = settingsCopy("access_agents", "title", lang);
        const agentsPhraseDef = SURFACES_CATALOG.prompts.countPhrases.find((p) => p.id === "agents");
        // No plan limits agents (ADR 0075): the row shows the count only.
        const countLabel = agentsPhraseDef
          ? agentsCount === 1
            ? registryText(agentsPhraseDef.label.one, lang)
            : registryText(agentsPhraseDef.label.other, lang, { count: agentsCount })
          : String(agentsCount);
        return (
          <div className="space-y-2 py-2 text-xs">
            {effectiveAccess && (
              <div className="flex items-center justify-between px-1 text-[12px]">
                <span className="font-medium text-[var(--text-primary)]">{agentsHeader}</span>
                <span className="text-[var(--text-secondary)]">{countLabel}</span>
              </div>
            )}
            {!effectiveAccess || effectiveAccess.connections.length === 0 ? null : (
              <div className="space-y-1.5">
                {effectiveAccess.connections.map((conn) => {
                  const displayName = conn.name || conn.clientName || conn.clientId || registryText("Agent", lang);
                  const isRenaming = renamingAgentId === conn.id;
                  const isOpen = openAgentId === conn.id;
                  const overrides =
                    snapshot.settings.agentCommentNotificationsByAgent &&
                    typeof snapshot.settings.agentCommentNotificationsByAgent === "object" &&
                    !Array.isArray(snapshot.settings.agentCommentNotificationsByAgent)
                      ? (snapshot.settings.agentCommentNotificationsByAgent as Record<string, string>)
                      : {};
                  const override = typeof overrides[displayName] === "string" ? overrides[displayName] : "";
                  const overrideTitle = SETTINGS_REGISTRY.keys.agentCommentNotifications.options.find(
                    (opt) => opt.value === override,
                  )?.title;
                  const lastUsed = conn.lastUsed ?? conn.lastUsedAt;
                  const usedLine = lastUsed
                    ? settingsCopy("access_agents", "lastUsed", lang, {
                        time: new Date(lastUsed).toLocaleDateString(),
                      })
                    : "";
                  const disconnect = DISCONNECT_PROMPT;
                  return (
                    <div key={conn.id} className="rounded-lg border border-[var(--border-subtle)]">
                      {/* The row: mark, name, last use and the notification override.
                          A click opens the agent's panel; Disconnect never sits on the row. */}
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          setOpenAgentId(isOpen ? null : conn.id);
                          setConfirmingDisconnectId(null);
                          setRenamingAgentId(null);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
                      >
                        <AgentMark clientName={conn.clientName || ""} />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-[var(--text-primary)]">{displayName}</p>
                          <p className="text-[11px] text-[var(--text-secondary)]">
                            {[
                              conn.paused ? registryText(AGENT_ACCESS.pause.paused, lang) : "",
                              usedLine,
                              overrideTitle ? registryText(overrideTitle, lang) : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <ChevronRight
                          className={`h-3.5 w-3.5 text-[var(--text-secondary)] transition-transform ${isOpen ? "rotate-90" : ""}`}
                        />
                      </button>
                      {isOpen ? (
                        <div className="space-y-3 border-t border-[var(--border-subtle)] px-3 py-3">
                          <div className="space-y-1">
                            <label className="flex items-center justify-between gap-2">
                              <span className="text-[var(--text-primary)]">
                                {settingsCopy("access_agents", "notificationsLabel", lang)}
                              </span>
                              <select
                                value={override}
                                onChange={(e) => {
                                  if (planPreview || conn.id.startsWith("preview-")) return;
                                  const next = { ...overrides };
                                  if (!e.target.value) delete next[displayName];
                                  else next[displayName] = e.target.value;
                                  void engine.setSetting("agentCommentNotificationsByAgent", next);
                                }}
                                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                              >
                                <option value="">{settingsCopy("access_agents", "notificationsDefault", lang)}</option>
                                {SETTINGS_REGISTRY.keys.agentCommentNotifications.options.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {registryText(opt.title, lang)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              {settingsCopy("access_agents", "notificationsFooter", lang)}
                            </p>
                          </div>
                          <AgentAccessPanel
                            conn={conn}
                            api={api}
                            areas={snapshot.areas}
                            lang={lang}
                            readOnly={Boolean(planPreview) || conn.id.startsWith("preview-")}
                            allAgentsPaused={Boolean(snapshot.settings.agentsPaused)}
                            onChanged={loadAccess}
                          />
                          {isRenaming ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (planPreview || conn.id.startsWith("preview-")) {
                                  setRenamingAgentId(null);
                                  return;
                                }
                                await api.renameAgent(conn.id, renameDraft.trim() || null);
                                setRenamingAgentId(null);
                                void loadAccess();
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                placeholder={registryText(RENAME_PROMPT?.placeholder ?? "", lang)}
                                className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-transparent px-2 py-0.5 text-xs outline-none"
                              />
                              <button
                                type="submit"
                                className="rounded bg-[var(--accent)] px-2 py-0.5 font-medium"
                                style={{ color: "var(--accent-check)" }}
                              >
                                {registryText(RENAME_PROMPT?.confirmTitle ?? "", lang)}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingAgentId(null)}
                                className="rounded px-1.5 py-0.5 text-[var(--text-secondary)]"
                              >
                                {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingAgentId(conn.id);
                                setRenameDraft(displayName);
                              }}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <Pencil className="h-3 w-3" />
                              {registryText(RENAME_PROMPT?.title ?? "", lang)}
                            </button>
                          )}
                          {/* Disconnect sits alone at the bottom, behind a confirm. */}
                          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                            {confirmingDisconnectId === conn.id ? (
                              <>
                                <p className="font-medium text-[var(--text-primary)]">
                                  {registryText(disconnect?.title ?? "", lang, { name: displayName })}
                                </p>
                                <p className="text-[11px] text-[var(--text-secondary)]">
                                  {registryText(disconnect?.message ?? "", lang, { name: displayName })}
                                </p>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setConfirmingDisconnectId(null);
                                      setOpenAgentId(null);
                                      if (planPreview || conn.id.startsWith("preview-")) return;
                                      await api.disconnectAgent(conn.id);
                                      void loadAccess();
                                    }}
                                    className="rounded px-2 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
                                  >
                                    {registryText(disconnect?.confirmTitle ?? "", lang)}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmingDisconnectId(null)}
                                    className="rounded px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                  >
                                    {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                                  </button>
                                </div>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmingDisconnectId(conn.id)}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
                              >
                                <Trash2 className="h-3 w-3" />
                                {registryText(disconnect?.confirmTitle ?? "", lang)}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-1">
              {createdKey ? (
                <div className="space-y-2 rounded-lg border border-[var(--accent)] p-3">
                  <p className="font-medium text-[var(--text-primary)]">
                    {registryText(KEY_CREATED_PROMPT?.title ?? "", lang)}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {registryText(KEY_CREATED_PROMPT?.message ?? "", lang)}
                  </p>
                  <code className="block break-all rounded bg-[var(--bg-hover)] px-2 py-1 font-mono text-[11px] select-all">
                    {createdKey}
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdKey).catch(() => {});
                      setCreatedKey(null);
                    }}
                    className="rounded bg-[var(--accent)] px-2 py-0.5 font-medium"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {registryText(KEY_CREATED_PROMPT?.confirmTitle ?? "", lang)}
                  </button>
                </div>
              ) : keyNameDraft !== null ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const name = keyNameDraft.trim();
                    if (!name) return;
                    if (planPreview) {
                      setKeyError(null);
                      setKeyNameDraft(null);
                      return;
                    }
                    try {
                      const created = await api.createAgentKey(name);
                      setKeyError(null);
                      setKeyNameDraft(null);
                      setCreatedKey(created.key);
                    } catch (err) {
                      const upsell = upsellFromApiError(err);
                      if (upsell || (err instanceof ApiError && err.status === 402)) {
                        setKeyError(null);
                        setKeyNameDraft(null);
                        setPlanSheet({ upsellId: upsell, tier: null });
                      } else {
                        setKeyError(err instanceof Error ? err.message : String(err));
                      }
                    }
                    void loadAccess();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 py-2"
                >
                  <input
                    type="text"
                    autoFocus
                    maxLength={40}
                    value={keyNameDraft}
                    onChange={(e) => setKeyNameDraft(e.target.value)}
                    placeholder={registryText(NEW_KEY_PROMPT?.placeholder ?? "", lang)}
                    className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-transparent px-2 py-0.5 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!keyNameDraft.trim()}
                    className="rounded bg-[var(--accent)] px-2 py-0.5 font-medium disabled:opacity-50"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {registryText(NEW_KEY_PROMPT?.confirmTitle ?? "", lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setKeyNameDraft(null)}
                    className="rounded px-1.5 py-0.5 text-[var(--text-secondary)]"
                  >
                    {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setKeyNameDraft("")}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                >
                  {registryText(NEW_KEY_PROMPT?.title ?? "", lang)}
                </button>
              )}
              {keyError && <p className="mt-1 text-[11px] text-[var(--overdue-red)]">{keyError}</p>}
            </div>
          </div>
        );
      }

      case "agent_directories":
        // Connect your agent (FIRST_RUN_JOURNEY_SPEC §4.1 B1): the same explainer and
        // Connect buttons as the first-run step, from the registry (#1259).
        return (
          <div className="space-y-3 py-3 text-xs">
            {CONNECT_EXPLAINER && (
              <p className="text-[var(--text-secondary)]">{registryText(CONNECT_EXPLAINER, lang)}</p>
            )}
            {LISTED_DIRECTORIES.map((dir) => (
              <DirectoryButton
                key={dir.id}
                dir={dir}
                label={settingsCopy("claude_connector", "connectDirectory", lang, { name: dir.name })}
              />
            ))}
          </div>
        );

      case "claude_connector":
        return (
          <div className="space-y-4 py-2 text-xs">
            <div className="divide-y divide-[var(--border-subtle)]">
              {/* The listed directories sit at the top of the Agents page (`agent_directories`, #1259);
                  this sheet holds every other way in. */}
              <div className="py-2 first:pt-0">
                <p className="font-medium text-[var(--text-primary)]">
                  {settingsCopy("claude_connector", "otherAgents", lang)}
                </p>
              </div>

              {OTHER_AGENT_CHOICES.map((choice) => (
                <div key={choice.id} className="flex items-center gap-3 py-2">
                  <ChoiceMark choice={choice} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-[var(--text-primary)]">{registryText(choice.title, lang)}</p>
                    <p className="text-[11px] text-[var(--text-secondary)]">{registryText(choice.detail, lang)}</p>
                    {choice.action === "copyConnectorUrl" && (
                      <p className="font-mono-tabular truncate text-[11px] text-[var(--text-secondary)]">{CONNECTOR_URL}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(`choice_${choice.id}`, choiceCopyValue(choice))}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedId === `choice_${choice.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {settingsCopy("claude_connector", copiedId === `choice_${choice.id}` ? "copied" : "copy", lang)}
                  </button>
                </div>
              ))}

              <div className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="font-medium text-[var(--text-primary)]">
                    {settingsCopy("claude_connector", "setupPrompt", lang)}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("claude_connector", "setupPromptDetail", lang)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText("setup_prompt", FIRST_RUN.prompts.setup)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {copiedId === "setup_prompt" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {settingsCopy("claude_connector", copiedId === "setup_prompt" ? "copied" : "copy", lang)}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-2 last:pb-0">
                <div className="min-w-0">
                  <p className="font-medium text-[var(--text-primary)]">
                    {settingsCopy("claude_connector", "firstPrompt", lang)}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("claude_connector", "firstPromptDetail", lang)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText("first_prompt", FIRST_RUN.prompts.first)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {copiedId === "first_prompt" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {settingsCopy("claude_connector", copiedId === "first_prompt" ? "copied" : "copy", lang)}
                </button>
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <p className="mb-2 font-medium text-[var(--text-primary)]">
                {settingsCopy("claude_connector", "approveHeader", lang)}
              </p>
              {renderApproveCodeBox(
                settingsCopy("claude_connector", "codePlaceholder", lang),
                settingsCopy("claude_connector", "footer", lang),
              )}
            </div>
          </div>
        );

      case "sign_in_methods":
        return <SignInMethodsSection api={api} language={lang} />;

      case "mcp_skills":
        return (
          <div className="space-y-2 py-2 text-xs">
            <button
              type="button"
              onClick={() => void handleToggleSkillBrief()}
              className="flex w-full items-center justify-between text-left font-medium text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[var(--text-secondary)]" />
                {registryText(item.label ?? "MCP Skills", lang)}
              </span>
              <span className="text-[var(--text-secondary)]">{registryText(showSkill ? "Hide" : "Show", lang)}</span>
            </button>
            {showSkill && (
              <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--text-primary)]">{registryText("Agent skill brief (skill.md)", lang)}</span>
                  {skillText && (
                    <button
                      type="button"
                      onClick={() => void copyText("skill_md", skillText)}
                      className="inline-flex items-center gap-1 rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-medium"
                    >
                      {copiedId === "skill_md" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedId === "skill_md"
                        ? settingsCopy("claude_connector", "copied", lang)
                        : settingsCopy("mcp_skills", "copySkill", lang)}
                    </button>
                  )}
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-[11px] text-[var(--text-secondary)]">
                  {skillText ?? (skillFailed ? settingsCopy("mcp_skills", "loadFailed", lang) : registryText("Loading…", lang))}
                </pre>
              </div>
            )}
          </div>
        );

      case "ai_explainer":
        return (
          <div className="space-y-2 py-2 text-xs">
            <button
              type="button"
              onClick={() => setShowAiExplainer((v) => !v)}
              className="flex w-full items-center justify-between text-left font-medium text-[var(--accent)] hover:underline"
            >
              <span>{registryText(item.label ?? "How AI helps with your tasks", lang)}</span>
              <span>{registryText(showAiExplainer ? "Hide" : "Read", lang)}</span>
            </button>
            {showAiExplainer && (
              <div className="space-y-2 rounded-lg bg-[var(--bg-sidebar)] p-3 text-[11px] text-[var(--text-secondary)]">
                <p className="font-medium text-[var(--text-primary)]">
                  {settingsCopy("ai_explainer", "intro", lang)}
                </p>
                <p>{settingsCopy("ai_explainer", "privateBody", lang, { app: "Septena" })}</p>
                <p>{settingsCopy("ai_explainer", "closing", lang)}</p>
              </div>
            )}
          </div>
        );

      case "calendar_detail":
        return (
          <div className="space-y-4 py-2 text-xs">
            {/* Show calendar events toggle + subscribed calendar addresses */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-[var(--accent)]" />
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      {settingsCopy("calendar_detail", "deviceToggle", lang)}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {settingsCopy("calendar_detail", "deviceToggleDetail", lang)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onChangePref("tasksShowCalendarEvents", !prefs.tasksShowCalendarEvents)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    prefs.tasksShowCalendarEvents ? "bg-[var(--accent)]" : "bg-[var(--border-subtle)]"
                  }`}
                  role="switch"
                  aria-checked={prefs.tasksShowCalendarEvents}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      prefs.tasksShowCalendarEvents ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                <p className="font-semibold text-[var(--text-primary)]">
                  {settingsCopy("calendar_detail", "sourcesHeader", lang)}
                </p>

                {signedIn && !localMode ? (
                  <>
                    <form onSubmit={(e) => void handleAddCalendarSource(e)} className="flex gap-2">
                      <input
                        type="url"
                        value={sourceUrlDraft}
                        onChange={(e) => {
                          setSourceUrlDraft(e.target.value);
                          if (sourceAddError) setSourceAddError(null);
                        }}
                        placeholder={settingsCopy("calendar_detail", "sourceUrlPlaceholder", lang)}
                        disabled={sourceAdding}
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-transparent px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={!sourceUrlDraft.trim() || sourceAdding}
                        className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-40"
                        style={{ color: "var(--accent-check)" }}
                      >
                        {sourceAdding
                          ? settingsCopy("calendar_detail", "addingSource", lang)
                          : settingsCopy("calendar_detail", "addSource", lang)}
                      </button>
                    </form>

                    {sourceAddError && <p className="text-[var(--overdue-red)]">{sourceAddError}</p>}
                    {calendarSourcesError && <p className="text-[var(--overdue-red)]">{calendarSourcesError}</p>}

                    {calendarSources.length > 0 ? (
                      <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
                        {calendarSources.map((source) => {
                          const isHidden = hiddenCalendarSet.has(source.title);
                          const isEditing = editingSourceId === source.id;
                          const isBusy = sourceBusyId === source.id;
                          return (
                            <div
                              key={source.id}
                              className="flex items-center gap-2 px-2.5 py-2"
                            >
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleCalendarHidden(source.title)}
                                aria-label={registryText(isHidden ? "Show" : "Hide", lang)}
                                title={registryText(isHidden ? "Show" : "Hide", lang)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                              >
                                {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: source.color ?? "var(--text-secondary)",
                                  opacity: isHidden ? 0.35 : 0.85,
                                }}
                              />
                              {isEditing ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void handleSaveCalendarRename(source);
                                  }}
                                  className="flex min-w-0 flex-1 items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingSourceTitle}
                                    onChange={(e) => setEditingSourceTitle(e.target.value)}
                                    placeholder={settingsCopy("calendar_detail", "sourceTitlePlaceholder", lang)}
                                    className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-transparent px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none"
                                  />
                                  <button
                                    type="submit"
                                    disabled={isBusy || !editingSourceTitle.trim()}
                                    aria-label={settingsCopy("calendar_detail", "saveSource", lang)}
                                    className="rounded p-1 text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingSourceId(null)}
                                    aria-label={registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                                    className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </form>
                              ) : (
                                <>
                                  <span
                                    className={`min-w-0 flex-1 truncate font-medium ${
                                      isHidden
                                        ? "text-[var(--text-secondary)] line-through opacity-60"
                                        : "text-[var(--text-primary)]"
                                    }`}
                                  >
                                    {source.title}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingSourceId(source.id);
                                      setEditingSourceTitle(source.title);
                                    }}
                                    aria-label={settingsCopy("calendar_detail", "renameSource", lang)}
                                    className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleRemoveCalendarSource(source)}
                                    aria-label={settingsCopy("calendar_detail", "removeSource", lang)}
                                    className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--overdue-red)]/10 hover:text-[var(--overdue-red)] disabled:opacity-40"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      calendarSourcesLoaded && (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {settingsCopy("calendar_detail", "sourcesEmpty", lang)}
                        </p>
                      )
                    )}

                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {settingsCopy("calendar_detail", "sourcesPrivacy", lang)}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("calendar_detail", "sourcesSignIn", lang)}
                  </p>
                )}
              </div>
            </div>

            {/* Outbound private iCal feed */}
            <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[var(--accent)]" />
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    {settingsCopy("calendar_detail", "feedHeader", lang)}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("calendar_detail", "feedToggle", lang)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={icalBusy || !ical}
                onClick={() => void handleIcalUpdate({ enabled: !ical?.enabled })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                  ical?.enabled ? "bg-[var(--accent)]" : "bg-[var(--border-subtle)]"
                }`}
                role="switch"
                aria-checked={Boolean(ical?.enabled)}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    ical?.enabled ? "translate-x-4.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            {icalError && <p className="text-[var(--overdue-red)]">{icalError}</p>}

            {ical?.enabled && ical.url && (
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center gap-2">
                  <span className="text-[var(--text-secondary)]">
                    {settingsCopy("calendar_detail", "include", lang)}:
                  </span>
                  {(["all", "timed"] as const).map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      disabled={icalBusy}
                      onClick={() => void handleIcalUpdate({ enabled: true, scope })}
                      className={`rounded-lg border px-2.5 py-1 font-medium ${
                        ical.scope === scope
                          ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {settingsCopy("calendar_detail", scope === "all" ? "scopeAll" : "scopeTimed", lang)}
                    </button>
                  ))}
                </div>

                <div className="font-mono-tabular truncate rounded-lg bg-[var(--bg-sidebar)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  {ical.url}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText("ical_url", ical.url!)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {copiedId === "ical_url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === "ical_url"
                      ? settingsCopy("claude_connector", "copied", lang)
                      : settingsCopy("calendar_detail", "copyUrl", lang)}
                  </button>
                  {ical.webcalUrl && (
                    <a
                      href={ical.webcalUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {settingsCopy("calendar_detail", "openInCalendar", lang)}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmRotateIcal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {settingsCopy("calendar_detail", "rotate", lang)}
                  </button>
                </div>

                {confirmRotateIcal && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                    <p className="font-medium text-[var(--text-primary)]">
                      {settingsCopy("calendar_detail", "rotateTitle", lang)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {settingsCopy("calendar_detail", "rotateMessage", lang)}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmRotateIcal(false)}
                        className="rounded-md bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                      >
                        {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                      </button>
                      <button
                        type="button"
                        disabled={icalBusy}
                        onClick={() => void handleIcalUpdate({ enabled: true, rotate: true })}
                        className="rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white"
                      >
                        {settingsCopy("calendar_detail", "rotate", lang)}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="text-[11px] text-[var(--text-secondary)]">
              {settingsCopy("calendar_detail", "feedFooter", lang)}
            </p>
            </div>
          </div>
        );

      case "privacy_explainer":
        return (
          <p className="py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            {registryText(item.detail ?? "", lang)}
          </p>
        );

      case "export_formats":
        return (
          <div className="space-y-4 py-2 text-xs">
            <div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => exportAsJson(snapshot)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  {settingsCopy("export_formats", "exportJsonTitle", lang)}
                </button>
                <button
                  type="button"
                  onClick={() => exportAsMarkdown(snapshot)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  {settingsCopy("export_formats", "exportMarkdownTitle", lang)}
                </button>
                <button
                  type="button"
                  onClick={() => exportAsCsv(snapshot)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  {settingsCopy("export_formats", "exportCsvTitle", lang)}
                </button>
              </div>
            </div>

            {openFormatsReady && (
              <div className="space-y-2">
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {settingsCopy("export_formats", "openFormatsNote", lang)}
                </p>
                <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenExport("jscalendar")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {settingsCopy("export_formats", "exportJscalendarTitle", lang)}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenExport("ics")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {settingsCopy("export_formats", "exportIcsTitle", lang)}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenExport("todotxt")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {settingsCopy("export_formats", "exportTodotxtTitle", lang)}
                    </button>
                </div>
                {openExportMessage && <p className="text-[var(--overdue-red)]">{openExportMessage}</p>}
              </div>
            )}

          </div>
        );

      case "import_sources":
        return <ImportSourcesPanel engine={engine} snapshot={snapshot} lang={lang} />;

      case "backup_import":
        return (
          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-[var(--text-primary)]">
                    {settingsCopy("backup_import", "importJsonTitle", lang)}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("backup_import", "importJsonDetail", lang)}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json,application/zip,.zip"
                  onChange={(e) => void handlePickImportFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {registryText("Choose file", lang)}
                </button>
              </div>

              {importError && <p className="text-[var(--overdue-red)]">{importError}</p>}
              {importStatus && <p className="font-medium text-emerald-600 dark:text-emerald-400">{importStatus}</p>}

              {importPreview && (
                <div className="space-y-2 rounded-lg bg-[var(--bg-sidebar)] p-3">
                  <p className="font-semibold text-[var(--text-primary)]">
                    {settingsCopy("backup_import", "importDialogTitle", lang)}
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    {settingsCopy("backup_import", "importSummary", lang, {
                      areas: String(importPreview.areas.length),
                      projects: String(importPreview.projects.length),
                      tasks: String(importPreview.tasks.length),
                    })}
                  </p>
                  {(importPreview.attachments?.length ?? 0) > 0 && (
                    <p className="text-[var(--text-secondary)]">
                      {settingsCopy("backup_import", "importAttachments", lang, {
                        count: String(importPreview.attachments?.length),
                      })}
                    </p>
                  )}
                  {importPreview.skippedNonTaskCount > 0 && (
                    <p className="text-[var(--text-secondary)]">
                      {settingsCopy("backup_import", "importSkipped", lang, {
                        count: String(importPreview.skippedNonTaskCount),
                      })}
                    </p>
                  )}
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {settingsCopy("backup_import", "importNote", lang)}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setImportPreview(null)}
                      className="rounded-lg bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-secondary)]"
                    >
                      {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                    </button>
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => void handleConfirmImport()}
                      className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium disabled:opacity-40"
                      style={{ color: "var(--accent-check)" }}
                    >
                      {importing ? registryText("Importing…", lang) : settingsCopy("backup_import", "importConfirm", lang)}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );

      case "clear_reflection_stats": {
        const prompt = CLEAR_STATS_PROMPT;
        return (
          <div className="space-y-2 py-2 text-xs">
            {!clearStatsConfirm ? (
              <button
                type="button"
                onClick={() => {
                  setClearStatsConfirm(true);
                  setClearStatsFailed(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {registryText(SURFACES_CATALOG.weeklyReflection.clearTitle, lang)}
              </button>
            ) : (
              <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] p-3">
                <p className="font-medium text-[var(--text-primary)]">{registryText(prompt?.title ?? "", lang)}</p>
                <p className="text-[11px] text-[var(--text-secondary)]">{registryText(prompt?.message ?? "", lang)}</p>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={clearingStats}
                    onClick={() => void handleClearReflectionStats()}
                    className="rounded px-2 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-50"
                  >
                    {registryText(prompt?.confirmTitle ?? "", lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setClearStatsConfirm(false)}
                    className="rounded px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                  </button>
                </div>
              </div>
            )}
            {clearStatsFailed && (
              <p className="text-[11px] text-[var(--text-secondary)]">
                {registryText(SURFACES_CATALOG.weeklyReflection.clearFailed, lang)}
              </p>
            )}
          </div>
        );
      }

      case "device_storage": {
        const liveTasks = snapshot.tasks.filter((t) => !t.deletedAt && t.kind !== "heading").length;
        const liveProjects = snapshot.projects.filter((p) => !p.deletedAt).length;
        const liveAreas = snapshot.areas.filter((a) => !a.deletedAt).length;
        const files = snapshot.attachments.filter((a) => !a.deletedAt);
        const bytes = files.reduce((sum, a) => sum + (a.byteCount || 0), 0);
        const rows: [string, string][] = [
          ["tasks", String(liveTasks)],
          ["projects", String(liveProjects)],
          ["areas", String(liveAreas)],
          ["attachments", files.length === 0 ? "0" : `${files.length} (${formatStorageBytes(bytes, lang)})`],
        ];
        return (
          <dl className="divide-y divide-[var(--border-subtle)] py-1 text-xs">
            {rows.map(([id, value]) => (
              <div key={id} className="flex items-center justify-between py-1.5">
                <dt className="text-[var(--text-primary)]">{settingsCopy("device_storage", id, lang)}</dt>
                <dd className="tabular-nums text-[var(--text-secondary)]">{value}</dd>
              </div>
            ))}
          </dl>
        );
      }

      case "about_header":
        return (
          <div className="flex items-center gap-3.5 py-2">
            <img src="/icon.svg" alt="" className="h-11 w-11 rounded-xl" />
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">Septena</p>
              <p className="text-xs text-[var(--text-secondary)]">
                {registryText(item.label ?? "Tasks for you and your agents", lang)}
              </p>
              <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {registryText(item.detail ?? "Version {version}", lang).replace("{version}", CLIENT_VERSION)}
              </p>
            </div>
          </div>
        );

      case "open_community":
        return (
          <a
            href={COMMUNITY_URL}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <MessagesSquare className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span className="min-w-0">
              <span className="block">{registryText(item.label ?? "Community", lang)}</span>
              {item.detail && (
                <span className="block text-[11px] text-[var(--text-secondary)]">{registryText(item.detail, lang)}</span>
              )}
            </span>
            <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          </a>
        );

      case "open_source":
        return (
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <Code className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? "Open source", lang)}</span>
            {item.detail && (
              <span className="ml-auto text-[11px] text-[var(--text-secondary)]">{registryText(item.detail, lang)}</span>
            )}
            <ExternalLink className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          </a>
        );

      case "open_help":
        return (
          <a
            href={HELP_URL}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <CircleHelp className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? "Help", lang)}</span>
            <ExternalLink className="ml-auto h-3.5 w-3.5 text-[var(--text-secondary)]" />
          </a>
        );

      case "open_changelog":
        return (
          <button
            type="button"
            onClick={() => setChangelogOpen(true)}
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <History className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? "Version history", lang)}</span>
          </button>
        );

      case "keyboard_shortcuts":
        return (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenShortcuts();
            }}
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <Keyboard className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? "Keyboard Shortcuts", lang)}</span>
            <span className="font-mono-tabular ml-auto text-[11px] text-[var(--text-secondary)]">⌘⇧/</span>
          </button>
        );

      case "reset_first_run":
        return (
          <button
            type="button"
            onClick={() => {
              onClose();
              onShowWelcomeAgain();
            }}
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <Info className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? "Show Welcome Again", lang)}</span>
          </button>
        );

      case "beta_checklist":
        return <BetaCardRestore controller={beta} detail={item.detail ? registryText(item.detail, lang) : undefined} />;

      case "beta_feedback":
        return (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenBetaFeedback();
            }}
            className="flex w-full items-start gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <Send className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span className="min-w-0">
              <span className="block">{registryText(item.label ?? BETA_TITLE_LABEL, lang)}</span>
              {item.detail && (
                <span className="block text-[11px] text-[var(--text-secondary)]">{registryText(item.detail, lang)}</span>
              )}
            </span>
          </button>
        );

      case "contact_support":
        return (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSupport();
            }}
            className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
          >
            <Send className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{registryText(item.label ?? SURFACES_CATALOG.support.title, lang)}</span>
            {supportUnread > 0 && (
              <span
                className="ml-auto h-2 w-2 rounded-full bg-[var(--accent)]"
                role="status"
                aria-label={registryText(SUPPORT_UNREAD_LABEL, lang)}
              />
            )}
          </button>
        );

      case "sync_diagnostics":
        return (
          <div className="space-y-2 py-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                <Activity className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                {registryText(item.label ?? "Sync & storage diagnostics", lang)}
              </span>
              {notSynced.length > 0 && (
                <button
                  type="button"
                  onClick={onClearNotSynced}
                  className="text-[11px] text-[var(--accent)] hover:underline"
                >
                  {settingsCopy("sync_diagnostics", "clear", lang)}
                </button>
              )}
            </div>
            <p className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
              Core WASM v{coreVersion} · Revision {snapshot.cursor}
            </p>
            <p className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
              Tasks: {snapshot.tasks.length} · Areas: {snapshot.areas.length} · Projects: {snapshot.projects.length} ·
              Tags: {snapshot.tags.length} · Checklists: {snapshot.checklistItems.length} · Outbox:{" "}
              {snapshot.outbox.length}
            </p>
            {notSynced.length === 0 ? (
              <p className="text-[11px] text-[var(--text-secondary)]">{registryText("No sync issues.", lang)}</p>
            ) : (
              <div className="max-h-36 space-y-1 overflow-y-auto pt-1">
                {notSynced.map((entry) => (
                  <div
                    key={entry.clientOpId}
                    className="font-mono-tabular rounded bg-[var(--overdue-red)]/10 px-2 py-1 text-[11px] text-[var(--overdue-red)]"
                  >
                    {entry.entity} ({entry.id}): {entry.reason}
                  </div>
                ))}
              </div>
            )}
            {item.detail && <p className="text-[11px] text-[var(--text-secondary)]">{registryText(item.detail, lang)}</p>}
          </div>
        );

      default:
        return null;
    }
  };

  const renderItem = (item: RegistryItem) => {
    if (item.kind === "pageLink" && item.page) {
      const targetPage = PAGE_BY_ID.get(item.page);
      const Icon = iconFor(item.icon ?? targetPage?.icon);
      const label =
        item.statusKey === "planStatus" && isPro
          ? registryText(tierCard("pro")?.title ?? PLAN_UI.proName, lang)
          : registryText(item.label ?? targetPage?.title ?? item.page, lang);
      const badge = statusText(item.statusKey);
      return (
        <button
          type="button"
          onClick={() => pushPage(item.page!)}
          className="flex w-full items-center gap-2.5 py-2.5 text-left text-xs text-[var(--text-primary)] hover:opacity-80"
        >
          {item.statusKey === "planStatus" ? (
            <PlanMark tier={isPro ? "pro" : "plus"} size={20} />
          ) : (
            <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{label}</span>
            {item.detail && (
              <span className="block text-[11px] text-[var(--text-secondary)]">{registryText(item.detail, lang)}</span>
            )}
          </span>
          {badge && <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">{badge}</span>}
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
        </button>
      );
    }
    if (item.kind === "setting") return renderSettingItem(item);
    if (item.kind === "customSurface") return renderSurface(item);
    return null;
  };

  const renderPageContent = (pageId: string) => {
    const page = PAGE_BY_ID.get(pageId);
    if (!page) return null;
    // Local mode (ADR 0077): agents and devices need the server, so their page is the moment that
    // offers a free account. The account page leads with what local mode is and how to leave it.
    const localPageMoment = localMode ? localMomentForSettingsPage(pageId) : null;
    if (localMode && localPageMoment) {
      return <LocalModeCard moment={localMoment(localPageMoment)} lang={lang} onOpenAccount={(card) => onOpenAccount?.(card)} />;
    }
    return (
      <div className="space-y-5">
        {localMode && pageId === "account" && (
          <LocalModeCard moment={null} lang={lang} onOpenAccount={(card) => onOpenAccount?.(card)} />
        )}
        {page.sections
          .filter((sec) => appliesToWeb(sec.platforms) && sec.presentation !== "sheet")
          // The sync status and sign-out belong to an account.
          .filter((sec) => !(localMode && sec.items.some((i) => i.surface === "sync_account_status")))
          .map((sec) => {
            const visibleItems = sec.items.filter(isItemVisible);
            if (visibleItems.length === 0) return null;
            // Sign-in methods draws its own card (SignInMethodsSection).
            if (visibleItems.length === 1 && visibleItems[0].surface === "sign_in_methods") {
              return <div key={sec.id}>{renderSurface(visibleItems[0])}</div>;
            }
            return (
              <section key={sec.id}>
                  {sec.header && (
                    <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                      {registryText(sec.header, lang)}
                    </h3>
                  )}
                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] px-3.5">
                    {visibleItems.map((item, idx) => (
                      <div key={item.key ?? item.page ?? item.surface ?? idx}>{renderItem(item)}</div>
                    ))}
                  </div>
                  {sectionFooter(sec) && (
                    <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">{registryText(sectionFooter(sec) ?? "", lang)}</p>
                  )}
              </section>
            );
          })}
      </div>
    );
  };

  const shownTabs = betaTester ? DESKTOP_TABS : NON_TESTER_TABS;
  const identityTabs = shownTabs.filter((t) => t.group === "identity");
  const mainTabs = shownTabs.filter((t) => t.group === "main");
  const aboutTabs = shownTabs.filter((t) => t.group === "about");
  // A non-tester who lands on the Beta tab (an old link) sees General.
  const shownTab: SettingsTab = tab === "beta" && !betaTester ? "general" : tab;

  const currentTabTitle = registryText(TAB_BY_ID.get(shownTab)?.title ?? "Settings", lang);
  // A sheet section shows as an add button in the header (`presentation: sheet`).
  const sheetSections = (PAGE_BY_ID.get(activePageId ?? shownTab)?.sections ?? []).filter(
    (sec) => sec.presentation === "sheet" && appliesToWeb(sec.platforms),
  );
  const openSheet = sheetSections.find((sec) => sec.id === openSheetId) ?? null;
  const currentHeaderTitle = activePageId
    ? activePageId === "plus" && isPro
      ? registryText(tierCard("pro")?.title ?? PLAN_UI.proName, lang)
      : registryText(PAGE_BY_ID.get(activePageId)?.title ?? activePageId, lang)
    : currentTabTitle;
  const backLabel =
    pageStack.length > 1
      ? registryText(PAGE_BY_ID.get(pageStack[pageStack.length - 2])?.title ?? currentTabTitle, lang)
      : currentTabTitle;

  return (
    <>
    <ChangelogModal open={changelogOpen} language={lang} onClose={() => setChangelogOpen(false)} />
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[84vh] max-h-[680px] w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Settings Sidebar generated from registry/settings.json desktopTabs */}
        <aside className="hidden w-52 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5 sm:flex">
          {identityTabs.map((t) => {
            const active = shownTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                className={`mb-2.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <AccountAvatar api={api} state={accountAvatar.state} name={welcomeName} isDark={isDark} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {welcomeName || settingsCopy("account_profile_card", "yourProfile", lang)}
                  </p>
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[var(--text-secondary)]">
                    {planBadge && (
                      <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.25 font-medium text-[var(--text-secondary)]">
                        {planBadge}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}

          <nav className="space-y-0.5">
            {mainTabs.map((t) => {
              const Icon = iconFor(t.icon);
              const active = shownTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTab(t.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">{registryText(t.title, lang)}</span>
                </button>
              );
            })}
          </nav>

          {aboutTabs.length > 0 && (
            <nav className="mt-3 border-t border-[var(--border-subtle)] pt-3 space-y-0.5">
              {aboutTabs.map((t) => {
                const Icon = iconFor(t.icon);
                const active = shownTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => selectTab(t.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      active
                        ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <span className="truncate">{registryText(t.title, lang)}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </aside>

        {/* Right content column with subpage stack */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-2">
              {pageStack.length > 0 && (
                <button
                  type="button"
                  onClick={popPage}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{backLabel}</span>
                </button>
              )}
              <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">
                {currentHeaderTitle}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
            {sheetSections.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setOpenSheetId(sec.id)}
                className="rounded-lg p-1 text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                aria-label={registryText(sec.addLabel ?? "", lang)}
                title={registryText(sec.addLabel ?? "", lang)}
              >
                <Plus className="h-4 w-4" />
              </button>
            ))}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-label={registryText("Close", lang)}
            >
              <X className="h-4 w-4" />
            </button>
            </div>
          </div>

          {/* Compact tab strip on narrow screens */}
          <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-2 text-xs sm:hidden">
            {shownTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                className={`shrink-0 rounded-lg px-2.5 py-1 font-medium ${
                  shownTab === t.id
                    ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                {registryText(t.title, lang)}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 text-sm">
            {copyFailedId && (
              <p role="alert" className="mb-3 rounded-lg bg-[var(--bg-sidebar)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                {settingsCopy("claude_connector", "copyFailed", lang)}
              </p>
            )}
            {/* Each desktop tab is the depth-1 page with its id (registry/settings.json). */}
            {renderPageContent(activePageId ?? shownTab)}
          </div>
        </div>
      </div>
      {avatarEditorOpen && (
        <AvatarEditor
          api={api}
          controller={accountAvatar}
          name={welcomeName}
          isDark={isDark}
          lang={lang}
          onClose={() => setAvatarEditorOpen(false)}
        />
      )}
      {openSheet && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={closeSheet}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={registryText(openSheet.header ?? "", lang)}
            className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {registryText(openSheet.header ?? "", lang)}
              </h3>
              <button
                type="button"
                onClick={closeSheet}
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                aria-label={registryText("Close", lang)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-4 text-sm">
              {copyFailedId && (
                <p role="alert" className="mb-3 rounded-lg bg-[var(--bg-sidebar)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                  {settingsCopy("claude_connector", "copyFailed", lang)}
                </p>
              )}
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] px-3.5">
                {openSheet.items.filter(isItemVisible).map((item, idx) => (
                  <div key={item.key ?? item.page ?? item.surface ?? idx}>{renderItem(item)}</div>
                ))}
              </div>
              {sectionFooter(openSheet) && (
                <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">{registryText(sectionFooter(openSheet) ?? "", lang)}</p>
              )}
            </div>
          </div>
        </div>
      )}
      <PlanSheet
        open={planSheet !== null}
        onClose={() => setPlanSheet(null)}
        plan={plan}
        upsellId={planSheet?.upsellId ?? null}
        initialTier={planSheet?.tier ?? null}
        lang={lang}
        onCheckout={planPreview ? undefined : (priceId) => startWebCheckout(api, priceId)}
        isDark={isDark}
        brandHex={brandHex}
      />
    </div>
    </>
  );
}
